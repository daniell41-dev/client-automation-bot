/**
 * Esquema (Zod) de lo que un modelo con visión devuelve al leer un
 * comprobante de pago (T-24.2, `docs/15-plan-vision-tienda.md` §1.6/§4).
 *
 * TODOS los campos son opcionales a propósito: una captura borrosa o
 * recortada es el caso NORMAL, no la excepción. `legible` es lo único
 * obligatorio, para que el motor sepa si hay algo aprovechable o hay que
 * pedir una foto más clara.
 *
 * A propósito NO tiene un campo de validez/confianza sobre si el pago es
 * real — eso es exactamente lo que la decisión §1.6 prohíbe. Este esquema
 * es transcripción, nunca verificación: lo que decide si un pago se acepta
 * es la dueña (T-24.4) o un webhook firmado (T-24.5), nunca este método.
 */

import { z } from "zod";
import { leerMonedaComprobante, MONEDAS_EXTRA } from "@/core/moneda";

export const paymentReceiptSchema = z.object({
  banco: z.string().optional(),
  /** Tal cual aparece en la captura, sin normalizar (eso es responsabilidad de quien llama). */
  referencia: z.string().optional(),
  monto: z.number().optional(),
  /**
   * T-165: también dólares y USDT (Zelle, Binance). Pasa por
   * `leerMonedaComprobante`: una moneda que no se reconoce queda vacía y el
   * resto del comprobante se aprovecha igual.
   */
  moneda: z.preprocess(leerMonedaComprobante, z.enum(MONEDAS_EXTRA).optional()),
  /** ISO 8601 de la fecha/hora que TRAE la captura, no de cuándo se procesó. */
  fechaISO: z.string().optional(),
  telefonoDestino: z.string().optional(),
  nombreDestino: z.string().optional(),
  /**
   * T-153: a qué cuenta del negocio llegó la plata. `banco` suele ser el
   * banco DEL CLIENTE (la app desde donde pagó); estos son los datos del
   * destino, tal cual aparecen (el número puede venir enmascarado).
   */
  bancoDestino: z.string().optional(),
  cuentaDestino: z.string().optional(),
  documentoDestino: z.string().optional(),
  /**
   * `"ilegible"` significa que no hay nada aprovechable — el motor le pide
   * al cliente que reenvíe una foto más clara, nunca adivina los campos que
   * faltan.
   */
  legible: z.enum(["completo", "parcial", "ilegible"]),
});

export type PaymentReceiptDescription = z.infer<typeof paymentReceiptSchema>;
