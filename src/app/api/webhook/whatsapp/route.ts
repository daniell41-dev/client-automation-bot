/**
 * Webhook de WhatsApp Cloud API.
 *
 *  GET  → verificación del webhook (devuelve `hub.challenge`).
 *  POST → valida la firma y responde 200 DE INMEDIATO — Meta reintenta el
 *         mismo mensaje si el ACK tarda, lo que hacía que el bot respondiera
 *         dos veces. El procesamiento real (resolver negocio, llamar IA,
 *         guardar lead, enviar respuesta) corre DESPUÉS, dentro de `after()`
 *         (`next/server`), sin bloquear la respuesta. Si igual llega un
 *         reintento, `processWebhookPayload` lo deduplica por `message.id`.
 *
 * La capa Next solo traduce HTTP ↔ tipos del core; la lógica vive en `core/`.
 */

import { after } from "next/server";
import {
  verifyChallenge,
  verifySignature,
} from "@/core/channels/whatsapp/verify";
import { esVentanaCerradaEnEstado, parseEcosApp, parseEnviosFallidos, parseInbound } from "@/core/channels/whatsapp/parse";
import { WhatsAppChannel } from "@/core/channels/whatsapp/send";
import { downloadWhatsAppMedia } from "@/core/channels/whatsapp/media";
import { resolveBusinessByPhoneNumberId } from "@/businesses/resolve";
import {
  createAiUsageRepository,
  createCalendar,
  createComprobanteRepository,
  createPedidoRepository,
  createPreguntaRepository,
  createInventoryRepository,
  createLeadRepository,
  createMessageDedupeRepository,
  createPaymentGateway,
  createSessionRepository,
  createTurnoRepository,
  createVentanaDuenaRepository,
  createWhatsAppUsageRepository,
} from "@/core/storage/factory";
import { ventanaAbierta } from "@/core/storage/ventana-duena-repository";
import { armarTurno, medirUso } from "@/core/storage/turno-repository";
import { createLLMProvider } from "@/core/ai/factory";
import { consultarTopeIa } from "@/core/ia/tope";
import { handleIncoming, handleOwnerApproval } from "@/core/handle";
import type { ConversationTurn, IncomingMessage } from "@/core/types";
import { anotarFotos } from "@/core/engine/fotos-enviadas";
import { esLaDuena } from "@/core/engine/telefono-duena";
import { registrarEcoDeLaApp } from "@/core/engine/eco-app";
import { pausaNuevaDuranteElTurno } from "@/core/engine/atencion-humana";
import { RELEVO_MIN_DEFAULT } from "@/core/engine/relevo-opciones";
import { LimitadorMensajes, MENSAJE_LIMITE } from "@/core/engine/limite-mensajes";

// T-99: un solo limitador por proceso (memoria compartida entre requests).
// La dueña no pasa por acá: su camino sale antes, en el bloque de aprobación.
const limitador = new LimitadorMensajes();
let ultimaLimpieza = 0;

// Necesitamos el runtime de Node (módulo crypto para la firma HMAC).
export const runtime = "nodejs";

/** GET: handshake de verificación del webhook. */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const challenge = verifyChallenge({
    mode: searchParams.get("hub.mode"),
    token: searchParams.get("hub.verify_token"),
    challenge: searchParams.get("hub.challenge"),
    expectedToken: process.env.WHATSAPP_VERIFY_TOKEN ?? "",
  });

  if (challenge !== null) {
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

/** POST: valida y responde 200 de inmediato; el procesamiento corre en `after()`. */
export async function POST(request: Request): Promise<Response> {
  const appSecret = process.env.WHATSAPP_APP_SECRET;

  // Falla CERRADO: sin App Secret no hay forma de saber si el evento lo mandó
  // Meta, y la URL del webhook es pública por definición. Antes la validación
  // vivía dentro de un `if (appSecret)`, así que un despliegue al que le
  // faltara la variable procesaba cualquier POST: bastaba con un
  // `phone_number_id` registrado para crear leads falsos, agotar la cuota de
  // IA del negocio y hacer que el bot le mandara WhatsApps a números
  // arbitrarios desde la cuenta del cliente.
  //
  // Para probar sin Meta está `/api/dev/simulate` (y `pnpm sim`);
  // `WHATSAPP_ALLOW_UNSIGNED=true` queda como salida explícita para quien
  // necesite postear al webhook real a mano en desarrollo.
  if (!appSecret) {
    if (process.env.WHATSAPP_ALLOW_UNSIGNED !== "true") {
      console.error(
        "[Webhook] WHATSAPP_APP_SECRET no está configurado: no se puede validar la firma " +
          "del evento, se rechaza. En desarrollo, WHATSAPP_ALLOW_UNSIGNED=true lo permite.",
      );
      return new Response("Webhook not configured", { status: 503 });
    }
    console.warn(
      "[Webhook] WHATSAPP_ALLOW_UNSIGNED=true: procesando un evento SIN validar la firma.",
    );
  }

  // El raw body es necesario para validar la firma antes de parsear. Esto es
  // síncrono/local (sin I/O de red) — corre antes del ACK sin costo real.
  const rawBody = await request.text();

  if (appSecret) {
    const signature = request.headers.get("x-hub-signature-256");
    if (!verifySignature(rawBody, signature, appSecret)) {
      return new Response("Invalid signature", { status: 401 });
    }
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  // Todo lo que hace I/O (resolver negocio, llamar IA, guardar lead, mandar
  // la respuesta) corre DESPUÉS de este punto — nunca bloquea el ACK a Meta.
  after(() => processWebhookPayload(payload));

  return new Response("OK", { status: 200 });
}

/**
 * Procesa los mensajes de un payload ya validado (firma + JSON). Corre
 * dentro de `after()` — ver `POST` — nunca bloquea el ACK a Meta. Exportada
 * aparte para poder testearla directamente, sin depender del runtime de
 * `after()` de Next (que solo existe dentro de una request real).
 */
export async function processWebhookPayload(
  payload: unknown,
  opciones: {
    /**
     * T-240: el mensaje lo arma el cron del relevo con lo que el cliente
     * escribió mientras atendía la dueña (`core/engine/relevo.ts`). Esos
     * mensajes ya se contaron al llegar: no se vuelven a contar como
     * recibidos ni pasan por el límite por número.
     */
    relevo?: boolean;
  } = {},
): Promise<void> {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const dedupe = createMessageDedupeRepository();

  // T-25: plantilla aprobada en Meta para el aviso a la dueña cuando la
  // ventana de 24h está cerrada. Es config de la cuenta de Meta (una sola para
  // todos los negocios), no del negocio — por eso va por env y no por
  // `BusinessConfig`. Sin ella, el aviso sigue siendo solo texto libre.
  const plantillaAviso = process.env.WHATSAPP_TEMPLATE_APROBACION
    ? {
        nombre: process.env.WHATSAPP_TEMPLATE_APROBACION,
        idioma: process.env.WHATSAPP_TEMPLATE_IDIOMA ?? "es",
        conBotones: process.env.WHATSAPP_TEMPLATE_BOTONES === "true",
      }
    : undefined;
  // T-212: plantilla general para los demás avisos a la dueña (consulta,
  // pasar a una persona, cierre, cuenta de devolución). Ver docs/05 §7.
  const plantillaAvisoGeneral = process.env.WHATSAPP_TEMPLATE_AVISO
    ? { nombre: process.env.WHATSAPP_TEMPLATE_AVISO, idioma: process.env.WHATSAPP_TEMPLATE_IDIOMA ?? "es" }
    : undefined;

  // T-58: Meta avisa DESPUÉS, por este mismo webhook, cuando no pudo
  // entregar algo que el bot mandó. Sin este log, un aviso a la dueña
  // perdido por la ventana de 24h no dejaba ningún rastro.
  for (const fallido of parseEnviosFallidos(payload)) {
    console.error(
      `[WhatsApp] Meta NO entregó un mensaje a ${fallido.destinatario} (código ${fallido.codigo ?? "?"}): ${fallido.detalle}` +
        (esVentanaCerradaEnEstado(fallido.codigo)
          ? " → esa persona no le escribió al número del negocio en las últimas 24h. Hace falta que escriba primero, o la plantilla aprobada (docs/05 §7)."
          : ""),
    );
  }

  // T-233: coexistencia. Lo que la dueña escribe desde la app WhatsApp
  // Business llega como eco: se pausa el asistente en ese chat ANTES de mirar
  // los mensajes entrantes, para que si el mismo payload trae la respuesta
  // del cliente el asistente ya no le conteste encima a la dueña.
  for (const eco of parseEcosApp(payload)) {
    try {
      if (eco.messageId && !(await dedupe.claim(eco.messageId))) continue;
      const resolved = await resolveBusinessByPhoneNumberId(eco.phoneNumberId);
      if (!resolved) continue;
      const business = resolved.config;
      const resultado = await registrarEcoDeLaApp(
        eco,
        business,
        createLeadRepository(business, resolved.negocioId),
        new Date(),
        createSessionRepository(business, resolved.negocioId),
      );
      if (resultado === "pausado") {
        console.log(
          `[WhatsApp] ${business.slug}: la dueña le escribió a un cliente desde la app; el asistente se calla en ese chat hasta que ella lleve ${business.relevoMinutos ?? RELEVO_MIN_DEFAULT} min sin escribir (o 12 h si ella había tomado el chat)`,
        );
      }
    } catch (err) {
      // Un eco que falla no debe hacer perder los mensajes de clientes del
      // mismo payload: se deja el rastro y se sigue.
      console.error("[WhatsApp] no se pudo registrar un mensaje de la dueña desde la app:", err);
    }
  }

  try {
    for (const parsed of parseInbound(payload)) {
      // Idempotencia: un reintento de Meta trae el MISMO message.id. Si ya
      // se reclamó, no se reprocesa — evita que el cliente reciba la
      // respuesta duplicada. Sin `messageId` (payload atípico) se procesa
      // igual: perder la protección de UN mensaje es mejor que perderlo del todo.
      if (parsed.messageId && !(await dedupe.claim(parsed.messageId))) {
        continue;
      }

      const resolved = await resolveBusinessByPhoneNumberId(parsed.phoneNumberId);
      // T-169: estos dos casos no contestan a propósito, pero dejan una línea:
      // en la prueba de "Tienda virtual" el asistente no respondía y los
      // registros no decían nada, así que hubo que adivinar la causa.
      if (!resolved) {
        console.warn(`[WhatsApp] mensaje ignorado: ningún negocio tiene el número ${parsed.phoneNumberId} (revise "WhatsApp phone number id" en el back office)`);
        continue;
      }
      const business = resolved.config;
      if (business.botActivo === false) {
        console.warn(`[WhatsApp] ${business.slug}: mensaje ignorado, asistente en pausa (actívelo en el portal o el back office)`);
        continue;
      }

      // T-43: se cuenta lo que entra además de lo que sale — cada mensaje
      // del cliente abre (o renueva) la ventana de 24h en la que responder
      // es gratis, así que la relación entre ambos es lo que explica la
      // factura de Meta. Nunca rompe el mensaje si la medición falla.
      const negocioUso = resolved.negocioId ?? business.slug;
      const usoWhatsapp = createWhatsAppUsageRepository();
      if (!opciones.relevo) {
        await usoWhatsapp.registrar({ negocio: negocioUso, recibidos: 1 }).catch((err) => {
          console.error("[WhatsApp] no se pudo registrar el uso en uso_whatsapp:", err);
        });
      }

      // Un payload puede traer mensajes de negocios distintos (batch de
      // Meta) — el provider se arma POR MENSAJE para que T-07 atribuya el
      // consumo al negocio correcto en `uso_ia`. `negocioId` (UUID real) si
      // el negocio vive en Supabase; si no, el slug (fallback JSON local).
      // T-147: con la IA paga, cada negocio tiene un tope de consultas al mes
      // según su plan. Al llegar, atiende con el motor guiado (sin IA, sin
      // costo) hasta el mes siguiente; el portal se lo avisa a la dueña.
      const usoIa = createAiUsageRepository();
      const tope = await consultarTopeIa(usoIa, negocioUso, resolved.plan, new Date(), business.timezone);
      if (tope.agotado) {
        console.warn(`[IA] ${business.slug}: tope del mes alcanzado (${tope.usadas}/${tope.tope}); responde sin IA`);
      }
      // T-237: el gasto de IA de ESTE turno, para el registro (sigue sumando en uso_ia igual).
      const medidor = medirUso(usoIa);
      const llm = tope.agotado ? null : createLLMProvider({ repo: medidor.repo, negocio: negocioUso });

      const repo = createLeadRepository(business, resolved.negocioId);
      const sessionRepo = llm
        ? createSessionRepository(business, resolved.negocioId)
        : undefined;
      const calendar = createCalendar(business) ?? undefined;
      const inventory = createInventoryRepository();
      const comprobantes = createComprobanteRepository();
      const pedidos = createPedidoRepository();
      const paymentGateway = (await createPaymentGateway(resolved.negocioId)) ?? undefined;

      // Mismo canal para responderle al cliente y para avisarle a la dueña
      // (es el número de WhatsApp Business del negocio en ambos casos).
      const channel = accessToken
        ? new WhatsAppChannel({
            phoneNumberId: parsed.phoneNumberId,
            accessToken,
            plantilla: plantillaAviso,
            medidor: { negocio: negocioUso, repo: usoWhatsapp },
            // T-159: el catálogo en PDF se sube a Meta una vez y se manda por id.
            subirDocumentos: true,
          })
        : undefined;

      // T-21/PR5: si quien escribe es la dueña (el número que carga en
      // "Configuración → Aviso por WhatsApp"), el mensaje NUNCA entra al
      // funnel de cliente — es su sí/no a un pedido pendiente.
      // T-59: dónde se anota cuándo escribió la dueña (para saber si su
      // ventana de 24h está abierta al avisarle de un pedido).
      const ventanaDuena = createVentanaDuenaRepository();
      const negocioVentana = resolved.negocioId ?? business.slug;

      // T-173: por los dígitos, no por el texto exacto ("+57 300…" vs "57300…").
      if (esLaDuena(parsed.from, business.notifyPhoneNumber)) {
        // Cualquier mensaje suyo (texto, botón o audio) reabre la ventana.
        await ventanaDuena.registrarMensaje(negocioVentana, new Date()).catch((err) => {
          console.error("[WhatsApp] no se pudo anotar el mensaje de la dueña:", err);
        });
        // T-46: un audio de la dueña NO se transcribe para aprobar: un "sí"
        // mal escuchado liberaría un pedido sin pagar. Se le pide el botón o
        // el texto, que no tienen ambigüedad.
        if (parsed.audio) {
          await channel?.send({
            to: parsed.from,
            text: "Para aprobar o rechazar un pedido toque los botones del aviso, o escriba SÍ 12 / NO 12 con el número del pedido.",
          });
          continue;
        }
        const ownerMessage: IncomingMessage = {
          channel: "whatsapp",
          businessSlug: business.slug,
          from: parsed.from,
          text: parsed.text,
          timestamp: parsed.timestamp,
          botonId: parsed.botonId,
        };
        const { ownerReply, customerReply } = await handleOwnerApproval(
          ownerMessage,
          business,
          repo,
          new Date(),
          pedidos,
          resolved.negocioId ?? business.slug,
          comprobantes,
          inventory,
        );
        if (channel) {
          await channel.send(ownerReply);
          if (customerReply) await channel.send(customerReply);
        }
        continue;
      }

      // T-99: antes de cualquier llamada a la IA (transcribir, leer foto,
      // agente). Fuera del tope se avisa una vez y después no se contesta.
      const ahoraLimite = new Date();
      if (ahoraLimite.getTime() - ultimaLimpieza > 10 * 60_000) {
        limitador.limpiar(ahoraLimite);
        ultimaLimpieza = ahoraLimite.getTime();
      }
      const decisionLimite = opciones.relevo ? "ok" : limitador.registrar(business.slug, parsed.from, ahoraLimite);
      if (decisionLimite !== "ok") {
        console.warn(`[WhatsApp] ${business.slug}: límite de mensajes alcanzado por un contacto (${decisionLimite})`);
        if (decisionLimite === "avisar") await channel?.send({ to: parsed.from, text: MENSAJE_LIMITE });
        continue;
      }

      const message: IncomingMessage = {
        channel: "whatsapp",
        businessSlug: business.slug,
        from: parsed.from,
        text: parsed.text,
        timestamp: parsed.timestamp,
        contactName: parsed.contactName,
        image: parsed.image
          ? { mediaId: parsed.image.mediaId, mimeType: parsed.image.mimeType }
          : undefined,
        audio: parsed.audio,
        origen: parsed.origen,
        respondeA: parsed.respondeA,
      };

      // T-23.5: mismo token/versión de Graph API que usa `channel` para
      // enviar — `handle.ts` no sabe nada de WhatsApp, solo recibe esta
      // función ya armada.
      const mediaDownloader = accessToken
        ? (mediaId: string, tipo?: "imagen" | "audio") =>
            downloadWhatsAppMedia(mediaId, { accessToken, tipo })
        : undefined;

      // T-59: el aviso a la dueña sale con plantilla si su ventana de 24h
      // está cerrada (o nunca escribió). Si está abierta, va el aviso
      // completo en texto libre, que además no tiene costo.
      const ultimoDuena = await ventanaDuena.ultimoMensaje(negocioVentana).catch(() => undefined);
      const notificadorDuena =
        accessToken && (plantillaAviso || plantillaAvisoGeneral) && !ventanaAbierta(ultimoDuena, new Date())
          ? new WhatsAppChannel({
              phoneNumberId: parsed.phoneNumberId,
              accessToken,
              plantilla: plantillaAviso,
              plantillaAviso: plantillaAvisoGeneral,
              forzarPlantilla: true,
              medidor: { negocio: negocioUso, repo: usoWhatsapp },
            })
          : channel;

      const inicioTurno = Date.now();
      // T-240: la misma hora para el turno y para la revisión de abajo: una
      // pausa que pone este turno (el cliente pidió una persona) empieza
      // exactamente aquí y no debe confundirse con una de la dueña.
      const ahoraTurno = new Date(inicioTurno);
      const resultado = await handleIncoming(
        message,
        business,
        repo,
        ahoraTurno,
        llm ?? undefined,
        sessionRepo,
        calendar,
        notificadorDuena,
        inventory,
        resolved.negocioId ?? business.slug,
        mediaDownloader,
        comprobantes,
        paymentGateway,
        pedidos,
      );
      const { messages: respuestas, consultasTienda } = resultado;
      const msTurno = Date.now() - inicioTurno;

      // T-240: mientras la IA pensaba (unos segundos), la dueña pudo escribirle
      // a este cliente desde la app. Si su eco ya pausó el chat, la respuesta
      // del asistente no sale: el cliente leería dos respuestas distintas.
      let replies = respuestas;
      if (replies.length > 0) {
        const leadAhora = await repo.findByContact(business.slug, message.from).catch(() => null);
        if (pausaNuevaDuranteElTurno(leadAhora, ahoraTurno, new Date())) {
          console.log(`[WhatsApp] ${business.slug}: la dueña escribió desde la app mientras el asistente respondía; no se envía la respuesta`);
          replies = [];
        }
      }

      // T-199b: lo que el asistente no supo responder queda en Preguntas del
      // portal. Si falla, solo se pierde la lista: la dueña ya recibió el aviso.
      if (consultasTienda?.length && resolved.negocioId) {
        const preguntas = createPreguntaRepository();
        for (const c of consultasTienda) {
          await preguntas.registrar(resolved.negocioId, c).catch((err: unknown) => console.error("[Consulta] no se pudo guardar la pregunta:", err));
        }
      }

      if (channel) {
        // T-203: el id de cada foto de producto queda en la conversación, para
        // entender después "talla 12 de esta" si el cliente responde citándola.
        const fotos: ConversationTurn[] = [];
        for (const reply of replies) {
          const id = await channel.send(reply);
          if (reply.servicioFoto && id) {
            fotos.push({ role: "assistant", text: `[foto] ${reply.text}`, timestamp: new Date().toISOString(), fotoId: id, servicioFoto: reply.servicioFoto });
          }
        }
        if (fotos.length > 0 && sessionRepo) {
          await anotarFotos(sessionRepo, message, fotos).catch((err: unknown) => console.error("[WhatsApp] no se pudo anotar las fotos enviadas:", err));
        }
      }

      // T-237: el registro del turno, DESPUÉS de mandar la respuesta: el
      // cliente no espera por esta escritura. Solo con negocio en Supabase
      // (la tabla pide su UUID), y si falla solo se pierde el registro.
      if (resolved.negocioId) {
        await createTurnoRepository()
          .registrar(
            armarTurno({
              negocio: resolved.negocioId,
              mensaje: message,
              resultado,
              modelo: llm?.model,
              uso: medidor.total,
              ms: msTurno,
            }),
          )
          .catch((err: unknown) => console.error("[Turnos] no se pudo guardar el turno (¿falta la migración 0041?):", err));
      }
    }
  } catch (err) {
    // Nunca dejamos caer el proceso por un evento; a Meta ya se le respondió
    // 200 (el ACK ya salió en POST), así que no reintentará por esto — solo
    // queda el log.
    console.error("Error procesando webhook de WhatsApp:", err);
  }
}
