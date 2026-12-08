/**
 * Intake: interpreta el texto del mensaje entrante.
 *
 * Funciones puras de reconocimiento (sin estado ni I/O): detectar saludos y
 * resolver a qué servicio se refiere el cliente (por nombre, palabra clave o
 * número de menú). El `responder` usa estas piezas para decidir la respuesta.
 *
 * Comprensión de "español de chat": los clientes reales escriben rápido y
 * mal ("k pasa si?", "kiero info d uñas", "mñn a las 3"). `normalizeMessage`
 * expande esas abreviaturas (ver `chat-spanish.ts`) ANTES de reconocer
 * saludos/servicios/confirmaciones — se aplica SOLO al texto del cliente,
 * nunca a nombres de servicio ni keywords que configuró el negocio.
 */

import type { QuickRule, Service } from "@/core/types";
import { foldAccents } from "@/core/engine/text-normalize";
import { expandChatSpanish } from "@/core/engine/chat-spanish";

const GREETING_WORDS = [
  "hola",
  "holi",
  "buenas",
  "buenos dias",
  "buenas tardes",
  "buenas noches",
  "hey",
  "que tal",
  "saludos",
  "buen dia",
];

/** Minúsculas, sin tildes y sin espacios sobrantes, para comparar de forma robusta. */
export function normalize(text: string): string {
  return foldAccents(text.trim());
}

/**
 * Expande el español de chat del cliente y lo deja listo para comparar
 * (minúsculas, sin tildes). Es lo que deben usar todas las funciones de
 * reconocimiento sobre el TEXTO DEL CLIENTE (nunca sobre config del negocio).
 */
export function normalizeMessage(text: string): string {
  return normalize(expandChatSpanish(text));
}

/** ¿El mensaje contiene un saludo? */
export function isGreeting(text: string): boolean {
  const n = normalizeMessage(text);
  return GREETING_WORDS.some((w) => n.includes(w));
}

/**
 * Afirmaciones inequívocas: en español no significan otra cosa, así que
 * alcanza con que aparezcan como palabra completa en cualquier parte del
 * mensaje ("dale, el viernes entonces").
 */
const AFFIRMATIVE_STRONG = [
  "si",
  "sip",
  "claro",
  "dale",
  "ok",
  "oka",
  "okay",
  "listo",
  "confirmo",
  "confirmar",
  "confirmado",
  "perfecto",
  "de una",
  "correcto",
  "obvio",
  // Variantes regionales sin otro significado (Venezuela, Colombia, México).
  "simon",
  "sisas",
];

/**
 * Afirmaciones que TAMBIÉN son palabras de uso diario, y por eso solo cuentan
 * cuando son todo lo que dijo el cliente:
 *   - "sale" y "vale" son la forma normal de preguntar el precio en media
 *     Latinoamérica ("¿cuánto sale?", "¿cuánto vale?");
 *   - "va" es el verbo ir ("¿va a estar disponible el sábado?");
 *   - "hecho" es un participio ("hecho un lío, no entiendo").
 *
 * Tomarlas como un "sí" en cualquier posición hacía que una pregunta de precio
 * confirmara la cita. El costo de equivocarse es asimétrico: confirmar escribe
 * `confirmedAt`, crea el evento de calendario y le manda el aviso a la dueña
 * (ver `handleIncoming`), mientras que no reconocer un "sí" solo cuesta un
 * turno más de conversación. Ante la duda, no se confirma.
 */
const AFFIRMATIVE_WEAK = ["vale", "va", "sale", "hecho"];

/**
 * Cortesía que puede acompañar a una afirmación pelada sin cambiarle el
 * sentido ("vale, gracias"). Se descarta antes de decidir si la palabra
 * ambigua era TODO lo que dijo el cliente.
 */
const AFFIRMATIVE_FILLER = ["por favor", "gracias", "pues", "entonces"];

/**
 * Marcas de duda o negación que desactivan el "si": al doblar el texto se
 * pierde la tilde, así que el "sí" de confirmar y la conjunción condicional
 * quedan idénticos ("no sé si me sale bien"). Se prefiere perder alguna
 * confirmación legítima ocasional ("sí, no hay problema" → se re-pregunta)
 * antes que agendar una cita que el cliente nunca pidió.
 */
const DOUBT_WORDS = ["no", "quizas", "tal vez", "capaz", "depende"];

/** Puntuación que `expandChatSpanish` deja como token suelto ("hola?" → "hola ?"). */
const PUNCTUATION_TOKENS = ["¿", "?", "¡", "!", ".", ",", ";", ":"];

/** ¿Alguna de `needles` está en el mensaje (frase completa o palabra suelta)? */
function hasAny(needles: string[], texto: string, words: string[]): boolean {
  return needles.some((w) => (w.includes(" ") ? texto.includes(w) : words.includes(w)));
}

/**
 * ¿El mensaje es una afirmación/confirmación?
 *
 * Se usa en el paso de confirmación de cita: cualquier cosa que NO sea un "sí"
 * se interpreta como "cambiar fecha" (declinar). Coincide por palabra completa
 * para que "si" no dispare dentro de "siempre" o "sin".
 */
export function isAffirmative(text: string): boolean {
  const n = normalizeMessage(text);
  if (!n) return false;
  const words = n.split(/\s+/).filter(Boolean);

  const hayDuda = hasAny(DOUBT_WORDS, n, words);
  const fuertes = hayDuda ? AFFIRMATIVE_STRONG.filter((w) => w !== "si") : AFFIRMATIVE_STRONG;
  if (hasAny(fuertes, n, words)) return true;

  // Las ambiguas solo valen si son TODO lo que dijo el cliente: se quitan
  // ellas, la puntuación y la cortesía, y no puede quedar nada más. "vale"
  // confirma; "¿cuánto vale?" deja "cuanto" y por lo tanto no confirma.
  if (!words.some((w) => AFFIRMATIVE_WEAK.includes(w))) return false;
  const resto = words
    .filter((w) => !AFFIRMATIVE_WEAK.includes(w) && !PUNCTUATION_TOKENS.includes(w))
    .join(" ");
  return stripFiller(resto) === "";
}

/** Quita la cortesía de `AFFIRMATIVE_FILLER` comparando por palabra completa. */
function stripFiller(texto: string): string {
  let resto = ` ${texto} `;
  for (const filler of AFFIRMATIVE_FILLER) {
    resto = resto.split(` ${filler} `).join(" ");
  }
  return resto.trim();
}

/** Servicios que el bot puede ofrecer (excluye los marcados `disponible: false`). */
export function availableServices(services: Service[]): Service[] {
  return services.filter((s) => s.disponible !== false);
}

/**
 * Palabras que pueden acompañar a un número cuando el cliente está ELIGIENDO
 * de una lista ("la 2", "opción 3", "quiero el 1"). Cualquier otra palabra
 * alrededor del número indica que el número es parte de una frase normal, no
 * una selección.
 */
const SELECTOR_WORDS = [
  "opcion",
  "opciones",
  "numero",
  "nro",
  "n",
  "la",
  "el",
  "me",
  "interesa",
  "quiero",
  "dame",
  "deme",
  "elijo",
  "escojo",
  "prefiero",
];

/** Cortesía que puede cerrar una selección ("la 2 por favor"). */
const SELECTION_TRAILING = ["por", "favor", "gracias"];

/**
 * Índice (0-based) que eligió el cliente por número de lista, o `null` si el
 * mensaje no es una selección.
 *
 * Antes alcanzaba con que apareciera CUALQUIER número de una o dos cifras en
 * cualquier parte del mensaje. Eso hacía que "somos 2 personas, se puede?"
 * eligiera el servicio 2 y arrancara el funnel con algo que el cliente nunca
 * pidió, y que un "gracias, nos vemos el 2" después de agendar se tomara como
 * una reserva nueva, borrándole la fecha a la cita ya confirmada (ver el
 * bloque `datos_completos` de `responder.ts`).
 *
 * Ahora el número tiene que ser el mensaje entero, o venir acompañado solo de
 * palabras de selección. El sesgo es a NO reconocer de más: perder una
 * selección válida cuesta que el bot repita el menú y el cliente reintente;
 * reconocer de más le cambia el servicio sin que se entere.
 */
function menuSelectionIndex(normalizedText: string, count: number): number | null {
  const tokens = normalizedText
    .split(/\s+/)
    .filter((t) => t && !PUNCTUATION_TOKENS.includes(t));

  while (tokens.length > 0 && SELECTION_TRAILING.includes(tokens[tokens.length - 1])) {
    tokens.pop();
  }

  const numero = tokens.pop();
  if (!numero || !/^\d{1,2}$/.test(numero)) return null;
  if (!tokens.every((t) => SELECTOR_WORDS.includes(t))) return null;

  const index = Number.parseInt(numero, 10) - 1;
  return index >= 0 && index < count ? index : null;
}

/**
 * Resuelve el servicio al que se refiere el cliente.
 *
 * Prioridad: nombre del servicio o palabra clave (más específico) y, si no hay
 * coincidencia, selección por número de menú ("1", "opción 2", …). Solo
 * considera los servicios disponibles (el menú y la selección coinciden).
 */
export function matchService(
  text: string,
  services: Service[],
): Service | undefined {
  const offered = availableServices(services);
  const n = normalizeMessage(text);

  // 1) Por nombre o palabra clave, con puntaje (T-88). Antes ganaba el
  // PRIMER servicio con alguna palabra clave en el texto: con "Corte dama" y
  // "Corte caballero" (las dos con "corte"), escribir o tocar "Corte
  // caballero" agendaba "Corte dama". Ahora:
  // - el nombre completo gana siempre (es lo que manda el botón del menú);
  // - si no, gana el que más palabras clave coinciden (y más largas);
  // - en empate se queda el primero, como antes.
  let mejor: { service: Service; puntaje: number } | undefined;
  for (const service of offered) {
    const nombre = normalize(service.name);
    let puntaje = nombre && n.includes(nombre) ? 1000 + nombre.length : 0;
    // T-219: en ropa al por mayor se pide por referencia ("2 de la R0134").
    // Va como palabra completa: "R013" no debe calzar dentro de "R0134".
    const ref = service.referencia ? normalize(service.referencia) : "";
    if (ref && new RegExp(`(^|[^a-z0-9])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(n)) {
      puntaje += 500 + ref.length;
    }
    for (const keyword of service.keywords ?? []) {
      const kw = normalize(keyword);
      if (kw && n.includes(kw)) puntaje += 10 + kw.length;
    }
    if (puntaje > 0 && (!mejor || puntaje > mejor.puntaje)) mejor = { service, puntaje };
  }
  if (mejor) return mejor.service;

  // 2) Por número de menú (1-based), solo si el mensaje ES una selección y no
  // una frase que casualmente trae un número (ver `menuSelectionIndex`).
  const index = menuSelectionIndex(n, offered.length);
  return index === null ? undefined : offered[index];
}

/**
 * Resuelve la modalidad de entrega elegida (p. ej. "Retirar en el local" vs
 * "Comer en el restaurante"). El cliente rara vez repite la opción completa
 * ("prefiero retirar", "en el local"), así que además de la coincidencia
 * directa se compara por palabra significativa (≥4 letras, para no matchear
 * con "en"/"el"/"la") y, si no, por número de la lista (1-based).
 */
export function matchEntrega(
  text: string,
  opciones: string[],
): string | undefined {
  const n = normalizeMessage(text);
  const words = n.split(/\s+/);

  // 1) La opción completa aparece en el mensaje.
  for (const opcion of opciones) {
    if (n.includes(normalize(opcion))) return opcion;
  }

  // 2) Alguna palabra significativa de la opción aparece en el mensaje.
  for (const opcion of opciones) {
    const opcionWords = normalize(opcion)
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    if (opcionWords.some((w) => words.includes(w))) return opcion;
  }

  // 3) Por número de la lista (1-based). Mismo criterio que `matchService`:
  // el número tiene que ser una selección, no una cifra suelta en una frase.
  const index = menuSelectionIndex(n, opciones.length);
  return index === null ? undefined : opciones[index];
}

/**
 * Busca la primera regla rápida cuya keyword aparezca en el mensaje.
 * Las reglas tienen prioridad sobre la IA (respuesta exacta del negocio).
 */
export function matchRule(
  text: string,
  reglas: QuickRule[] | undefined,
): QuickRule | undefined {
  if (!reglas?.length) return undefined;
  const n = normalizeMessage(text);
  return reglas.find((rule) =>
    rule.keywords.some((kw) => kw.trim() && n.includes(normalize(kw))),
  );
}

/** ¿`needle` aparece en `haystack` como palabra/frase completa (no substring)? */
function containsWord(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`).test(haystack);
}

/**
 * Palabras/expresiones que indican que el texto SÍ habla de una fecha/hora.
 * Se comparan por PALABRA COMPLETA (no substring): "ya" sería una señal
 * demasiado débil y ambigua además de riesgosa por substring (aparece
 * dentro de "vaya", "mayo", etc.), así que no está en la lista.
 */
const DATE_SIGNAL_WORDS = [
  "hoy",
  "manana", // sin tilde: ya viene "doblado" por normalizeMessage()
  "pasado manana",
  "ahorita",
  "ahora",
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
  "domingo",
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "setiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/**
 * ¿El texto parece hablar de una fecha/hora? Es la guarda que evita que
 * `esperando_fecha`/`esperando_confirmacion` acepten CUALQUIER cosa como si
 * fuera la fecha — sin esto, una pregunta del cliente ("me repites las
 * opciones?") quedaba guardada tal cual como `tentativeDate`.
 *
 * Reconoce: días/meses, "hoy"/"mañana"/"ahorita", horas ("3 pm", "a las 3",
 * "15:00"), duraciones relativas ("en 20 minutos"), fechas numéricas
 * ("15/12") y un número suelto (día del mes, p. ej. "el 20" → "20").
 */
export function looksLikeDate(text: string): boolean {
  const n = normalizeMessage(text);
  if (!n) return false;
  if (DATE_SIGNAL_WORDS.some((w) => containsWord(n, w))) return true;
  if (/\b\d{1,2}(:\d{2})?\s*(am|pm|hrs?|horas?)\b/.test(n)) return true;
  if (/\ba las?\b/.test(n)) return true;
  if (/\ben\s+\d+\s*(minutos?|horas?|dias?|semanas?)\b/.test(n)) return true;
  if (/\b\d{1,2}\/\d{1,2}\b/.test(n)) return true;
  if (/^\d{1,2}$/.test(n)) return true;
  return false;
}

/**
 * Dónde empieza a hablar de fecha/hora una frase (ya doblada). Más estricto
 * que `looksLikeDate` a propósito: "buenas tardes" no es una fecha, ni un
 * número suelto ("1" es elegir del menú).
 */
const ANCLA_FECHA = new RegExp(
  [
    "\\bpasado manana\\b",
    "\\b(?:el |este |esta |el proximo |la proxima )?(?:hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\\b",
    "\\bel \\d{1,2}\\b",
    "\\ba las? \\d{1,2}\\b",
    "\\b\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)\\b",
    "\\b\\d{1,2}:\\d{2}\\b",
    "\\b\\d{1,2}/\\d{1,2}\\b",
  ].join("|"),
);

/**
 * T-88: la fecha/hora que viene DENTRO de otra frase ("Quiero un corte
 * caballero hoy a las 5", "¿Tiene turno hoy a las 5?"), lista para guardar
 * como `tentativeDate`: desde la primera señal de fecha hasta el final, con
 * las abreviaturas expandidas ("mñn" → "mañana") y sin la puntuación de los
 * bordes. `undefined` si la frase no trae fecha: nunca se guarda la frase
 * entera como si fuera la fecha.
 */
export function extraerFechaDeFrase(text: string): string | undefined {
  const limpio = normalizeDateText(text);
  if (!limpio) return undefined;
  // `foldAccents` conserva la longitud de un texto con tildes compuestas, así
  // que el índice en la versión doblada sirve para cortar la original.
  const indice = foldAccents(limpio).search(ANCLA_FECHA);
  if (indice < 0) return undefined;
  const fecha = limpio.slice(indice).replace(/[¿?¡!.,;:\s]+$/, "");
  return fecha && looksLikeDate(fecha) ? fecha : undefined;
}

/**
 * ¿El cliente está pidiendo el menú/las opciones ("me repites las
 * opciones?", "qué servicios tienen?") en vez de responder lo que se le
 * preguntó? Se usa para no confundir esto con la respuesta esperada.
 */
const MENU_REQUEST_KEYWORDS = [
  "opciones",
  "que hay",
  "que tienes",
  "que tienen",
  "que ofreces",
  "que ofrecen",
  "menu",
  "servicios",
  "repite",
  "repites",
  "repetir",
  "cuales son",
];

export function isMenuRequest(text: string): boolean {
  const n = normalizeMessage(text);
  return MENU_REQUEST_KEYWORDS.some((k) => n.includes(k));
}

/**
 * ¿El cliente pide arrancar de cero? ("reiniciar", "cancelar",
 * "empezar de nuevo"). Funciona en cualquier etapa: es la vía de escape si
 * la conversación quedó en un estado confuso.
 */
const RESET_KEYWORDS = [
  "reiniciar",
  "reinicia",
  "empezar de nuevo",
  "empezar de cero",
  // T-181: así lo escribió la dueña en la prueba y no se reconocía.
  "empecemos de nuevo",
  "empecemos de cero",
  "comenzar de nuevo",
  "comencemos de nuevo",
  "volver a empezar",
  "cancelar",
  "cancela",
  "olvida todo",
  "borra todo",
];

export function isResetRequest(text: string): boolean {
  const n = normalizeMessage(text);
  return RESET_KEYWORDS.some((k) => n.includes(k));
}

/**
 * Palabras número de uso común al pedir pocas unidades (T-21): "dos harinas",
 * "una", "quiero cinco". A partir de un dígito suelto ("15") ya alcanza con
 * el regex de abajo, así que la lista solo cubre lo chico.
 */
const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
};

/**
 * Cantidad que pide el cliente para UN producto del carrito (T-21): "2",
 * "dame 3", "una", "quiero cinco". `undefined` si el mensaje no trae ninguna
 * — el llamador vuelve a preguntar en vez de guardar cualquier cosa como si
 * fuera la cantidad (mismo criterio que `looksLikeDate`).
 *
 * Prioriza el dígito sobre la palabra: si el cliente escribe "quiero 2 o 3",
 * mejor quedarse con el primer número explícito que con adivinar cuál de las
 * dos palabras cuenta.
 */
export function parseCantidad(text: string): number | undefined {
  const n = normalizeMessage(text);
  if (!n) return undefined;
  const digitos = n.match(/\b\d{1,3}\b/);
  if (digitos) {
    const value = Number.parseInt(digitos[0], 10);
    return value > 0 ? value : undefined;
  }
  const words = n.split(/\s+/).filter(Boolean);
  for (const word of words) {
    if (word in NUMBER_WORDS) return NUMBER_WORDS[word];
  }
  return undefined;
}

/**
 * Señales de que el cliente terminó de agregar productos al pedido ("no",
 * "nada más", "eso es todo") en respuesta a "¿algo más?". Es la inversa de
 * `isAffirmative`: acá un "no" cierra el carrito, no lo confirma.
 */
const DONE_KEYWORDS = [
  "no",
  "nada mas",
  "nada por ahora",
  "eso es todo",
  "eso seria todo",
  "solo eso",
  "solamente eso",
  "ya esta",
  "ya no",
  "asi esta bien",
  "es todo",
];

export function looksLikeDone(text: string): boolean {
  const n = normalizeMessage(text);
  if (!n) return false;
  const words = n.split(/\s+/).filter(Boolean);
  return hasAny(DONE_KEYWORDS, n, words);
}

/**
 * ¿Es un rechazo explícito? Se usa para que la DUEÑA responda "no"/"rechazo"
 * a un aviso de pedido pendiente (T-21/PR5) — a diferencia de `isAffirmative`
 * (que interpreta cualquier cosa que no sea un "sí" como negativa dentro del
 * funnel de CLIENTE), acá el "no reconocido" tiene que quedar como `null`
 * explícito (ver `interpretarRespuestaDueña`): un mensaje ambiguo de la
 * dueña no debe rechazar un pedido por accidente.
 */
const NEGATIVE_WORDS = [
  "no",
  "nel",
  "rechazo",
  "rechazar",
  "rechazado",
  "no acepto",
  "cancelalo",
  "cancelar ese",
];

export function isNegative(text: string): boolean {
  const n = normalizeMessage(text);
  if (!n) return false;
  const words = n.split(/\s+/).filter(Boolean);
  return hasAny(NEGATIVE_WORDS, n, words);
}

/**
 * Frases de relleno al INICIO de una fecha ("Puede ser hoy", "Creo que el
 * viernes"). Ya están "dobladas" (sin tildes): se comparan contra una copia
 * doblada del texto, pero el recorte se aplica sobre el texto ORIGINAL (con
 * tildes), porque doblar no cambia la cantidad de caracteres letra por letra.
 */
const DATE_FILLERS = [
  "puede ser",
  "podria ser",
  "seria",
  "me gustaria",
  "quisiera",
  "quiero",
  "mejor",
  "tal vez",
  "quizas",
  "creo que",
  "de pronto",
  "si se puede",
  "para",
  "el dia",
];

/** Quita muletillas iniciales, una o varias veces ("Creo que quiero mañana" → "mañana"). */
function stripLeadingFillers(text: string): string {
  let result = text.trim();
  let changed = true;
  while (changed) {
    changed = false;
    const folded = normalize(result);
    for (const filler of DATE_FILLERS) {
      if (folded === filler || folded.startsWith(`${filler} `)) {
        result = result.slice(filler.length).trim();
        changed = true;
        break;
      }
    }
  }
  return result;
}

/**
 * Limpia el texto libre de fecha/hora que da el cliente para que se lea
 * natural dentro de las plantillas ("¿Te confirmo … para {{fecha}}?").
 *
 * A diferencia de `normalizeMessage`, NO pierde tildes/mayúsculas de las
 * palabras que no son abreviaturas: "Creo que el sábado en la tarde." se
 * convierte en "el sábado en la tarde" (con tilde), no en una versión
 * doblada. Devuelve "" si no queda nada útil (solo puntuación/muletillas):
 * el llamador debe re-preguntar la fecha en ese caso.
 *
 * Ejemplos:
 *   "Puede ser hoy ?"              -> "hoy"
 *   "Podría ser mñn a las 3 pm!"   -> "mañana a las 3 pm"
 *   "Creo que el sábado en la tarde." -> "el sábado en la tarde"
 *   "el viernes"                   -> "el viernes"
 *   "???"                          -> ""
 */
export function normalizeDateText(text: string): string {
  const expanded = expandChatSpanish(text);
  // Quita puntuación/espacios sueltos al inicio y al final.
  const trimmed = expanded.replace(/^[¿?¡!.,;:\s]+|[¿?¡!.,;:\s]+$/g, "");
  if (!trimmed) return "";
  const withoutFillers = stripLeadingFillers(trimmed);
  if (!withoutFillers) return "";
  return withoutFillers.charAt(0).toLowerCase() + withoutFillers.slice(1);
}
