/**
 * Ruta de simulación del bot.
 *
 * Permite probar el bot desde el navegador / un fetch, sin Meta. Persiste el
 * lead en el backend configurado (Supabase / Sheets / JSON).
 *
 * En desarrollo acepta cualquier negocio. En producción SOLO los negocios de
 * demostración (`es_demo = true`): es lo que usa el chat público de /demo.
 *
 * Ejemplo:
 *   curl -X POST http://localhost:3000/api/dev/simulate \
 *     -H 'Content-Type: application/json' \
 *     -d '{"message":"Hola, quiero info de limpieza facial"}'
 */

import { resolveBusinessBySlug } from "@/businesses/resolve";
import {
  createAiUsageRepository,
  createCalendar,
  createInventoryRepository,
  createLeadRepository,
  createSessionRepository,
} from "@/core/storage/factory";
import { createLLMProvider } from "@/core/ai/factory";
import { consultarTopeIa } from "@/core/ia/tope";
import { handleIncoming } from "@/core/handle";
import { DEMO_PUBLICA } from "@/app/landing-config";
import type { Channel, IncomingMessage } from "@/core/types";

export const runtime = "nodejs";

interface SimulateBody {
  message?: string;
  business?: string;
  from?: string;
  channel?: Channel;
}

export async function POST(request: Request): Promise<Response> {
  let body: SimulateBody;
  try {
    body = (await request.json()) as SimulateBody;
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }

  const slug = body.business ?? "estetica-bella";
  const from = body.from ?? "sim-user";
  if (!body.message) {
    return Response.json({ error: "Falta 'message'" }, { status: 400 });
  }

  const resolved = await resolveBusinessBySlug(slug);
  if (!resolved) {
    return Response.json(
      { error: `Negocio "${slug}" no encontrado` },
      { status: 400 },
    );
  }

  // En producción solo se permite chatear con negocios de demostración, y
  // solo si la demo pública está encendida (T-192: cada mensaje gasta IA paga).
  if (process.env.NODE_ENV === "production" && (!DEMO_PUBLICA || !resolved.esDemo)) {
    return new Response("Not found", { status: 404 });
  }
  const business = resolved.config;

  // Bot en pausa → no procesa el mensaje (igual que el webhook real).
  if (business.botActivo === false) {
    return Response.json({
      replies: [],
      lead: null,
      _debug: { bot_paused: true },
    });
  }

  // T-07/T-08: negocioId (UUID real) si el negocio vive en Supabase; si no,
  // el slug (fallback JSON local) — igual criterio que el webhook real.
  const repo = createLeadRepository(business, resolved.negocioId);
  // T-147: la demo es pública y con la IA paga cada mensaje cuesta: mismo
  // tope mensual que cualquier negocio, para que nadie pueda inflar la factura.
  const usoIa = createAiUsageRepository();
  const negocioUso = resolved.negocioId ?? business.slug;
  const tope = await consultarTopeIa(usoIa, negocioUso, resolved.plan, new Date(), business.timezone);
  const llm = tope.agotado ? null : createLLMProvider({ repo: usoIa, negocio: negocioUso });
  const sessionRepo = llm
    ? createSessionRepository(business, resolved.negocioId)
    : undefined;
  const calendar = createCalendar(business) ?? undefined;
  const inventory = createInventoryRepository();

  const message: IncomingMessage = {
    channel: body.channel ?? "whatsapp",
    businessSlug: slug,
    from,
    text: body.message,
    timestamp: new Date().toISOString(),
  };

  const { messages: replies, modo, motivoFallback } = await handleIncoming(
    message,
    business,
    repo,
    new Date(),
    llm ?? undefined,
    sessionRepo,
    calendar,
    undefined,
    inventory,
    resolved.negocioId ?? business.slug,
  );
  const lead = await repo.findByContact(slug, from);

  return Response.json({
    replies,
    lead,
    _debug: { ai_active: !!llm, model: llm?.model ?? null, modo, motivoFallback },
  });
}
