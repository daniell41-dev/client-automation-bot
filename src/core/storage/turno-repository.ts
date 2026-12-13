/**
 * T-237: registro de cada turno del asistente (tabla `turnos_ia`, migración 0041).
 *
 * Por qué existe: el examen (`pnpm examen`) mide la IA contra una tienda
 * inventada, pero lo que pasa en los chats reales solo quedaba en los logs
 * del servidor, que se pierden con cada reinicio del contenedor. Sin esto no
 * hay forma de saber qué tan seguido la IA cae al motor guiado, qué respuestas
 * frena el filtro o qué acciones propone que el motor descarta — y por lo
 * tanto tampoco de qué chats sacar los casos nuevos del examen.
 *
 * Se guarda 30 días y lo ve solo el admin (RLS): son datos personales de los
 * clientes de los negocios, y para revisar la calidad no hace falta más.
 */

import type { AiUsageEntry, AiUsageRepository } from "@/core/storage/usage-repository";

/** Días que se conserva un turno: lo que se acordó con el dueño del producto (T-237). */
export const DIAS_REGISTRO_TURNOS = 30;

/** Topes de las columnas de texto: un mensaje largo se corta, no se pierde el turno. */
export const MAX_MENSAJE = 1000;
export const MAX_RESPUESTA = 2000;

/**
 * Lo que el agente hizo en el turno y que no se ve en el texto final: qué
 * acciones propuso la IA y si el código cambió o descartó su respuesta. Lo
 * arma `runAgentTurn` (solo el modo agente lo tiene).
 */
export interface DiagnosticoTurno {
  /** Los `tipo` de las acciones que devolvió la IA, en su orden, antes de validarlas. */
  acciones: string[];
  /** Motivos del filtro de respuesta (`filtro-respuesta.ts`) cuando la descartó. */
  bloqueos: string[];
  /** `true` si el texto que le llegó al cliente no es el que escribió la IA (lo reemplazó o completó el código). */
  reemplazada: boolean;
}

export interface TurnoIA {
  /** UUID de `negocios.id` (o el slug en desarrollo local). */
  negocio: string;
  contacto: string;
  canal: string;
  /** Lo que escribió el cliente ("[foto]" si mandó solo una imagen). */
  mensaje: string;
  /** Los textos que salieron, unidos por saltos de línea; vacío si el asistente no respondió. */
  respuesta: string;
  modo: "agente" | "guiado";
  motivoFallback?: string;
  /** Modelo (o cadena de modelos) que se usó; vacío si el negocio no tenía IA en este turno. */
  modelo?: string;
  diagnostico?: DiagnosticoTurno;
  /** Suma de todas las llamadas a la IA del turno (agente, intérprete, fotos, audio). */
  llamadas: number;
  tokensIn: number;
  tokensOut: number;
  /** Cuánto tardó el turno entero, de que llegó el mensaje a que se armó la respuesta. */
  ms: number;
}

export interface TurnoRepository {
  /** Guarda un turno. Nunca debe romper la conversación: quien llama ignora el error. */
  registrar(turno: TurnoIA): Promise<void>;
}

/** Corta un texto al tope de su columna, sin dejar espacios de sobra. */
export function recortarTexto(texto: string, max: number): string {
  const t = texto.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Envuelve el repositorio de uso de IA para sumar lo que gasta UN turno.
 *
 * Por qué así y no preguntándole al proveedor: el proveedor ya le reporta
 * cada llamada a `uso_ia` (para el tope del plan), con los tokens incluidos.
 * Escuchar esas mismas entradas da el gasto del turno sin tocar la cadena de
 * respaldo ni los adaptadores, y cuenta también las llamadas que fallaron y
 * pasaron al siguiente proveedor.
 */
export function medirUso(repo: AiUsageRepository): {
  repo: AiUsageRepository;
  total: { llamadas: number; tokensIn: number; tokensOut: number };
} {
  const total = { llamadas: 0, tokensIn: 0, tokensOut: 0 };
  return {
    total,
    repo: {
      async registrar(entry: AiUsageEntry) {
        total.llamadas += entry.llamadas ?? 0;
        total.tokensIn += entry.tokensIn ?? 0;
        total.tokensOut += entry.tokensOut ?? 0;
        await repo.registrar(entry);
      },
      consultasDesde: (negocio, desde) => repo.consultasDesde(negocio, desde),
    },
  };
}

/** Lo mínimo del mensaje entrante que hace falta para el registro. */
interface MensajeDelTurno {
  from: string;
  channel: string;
  text: string;
  image?: unknown;
  audio?: unknown;
}

/** Lo mínimo del resultado de `handleIncoming` que hace falta para el registro. */
interface ResultadoDelTurno {
  messages: { text: string }[];
  modo: "agente" | "guiado";
  motivoFallback?: string;
  diagnostico?: DiagnosticoTurno;
}

/**
 * Arma el turno a guardar a partir de lo que ya tiene el canal. Puro, para
 * que los dos webhooks (WhatsApp e Instagram) guarden exactamente lo mismo.
 */
export function armarTurno(datos: {
  negocio: string;
  mensaje: MensajeDelTurno;
  resultado: ResultadoDelTurno;
  modelo?: string;
  uso: { llamadas: number; tokensIn: number; tokensOut: number };
  ms: number;
}): TurnoIA {
  const { mensaje, resultado } = datos;
  // Una foto o una nota de voz sin texto igual tienen que leerse en la lista.
  const texto =
    mensaje.text.trim() ||
    (mensaje.audio ? "[nota de voz]" : mensaje.image ? "[foto]" : "");
  return {
    negocio: datos.negocio,
    contacto: mensaje.from,
    canal: mensaje.channel,
    mensaje: texto,
    respuesta: resultado.messages.map((m) => m.text).filter(Boolean).join("\n"),
    modo: resultado.modo,
    ...(resultado.motivoFallback && { motivoFallback: resultado.motivoFallback }),
    ...(datos.modelo && { modelo: datos.modelo }),
    ...(resultado.diagnostico && { diagnostico: resultado.diagnostico }),
    llamadas: datos.uso.llamadas,
    tokensIn: datos.uso.tokensIn,
    tokensOut: datos.uso.tokensOut,
    ms: datos.ms,
  };
}
