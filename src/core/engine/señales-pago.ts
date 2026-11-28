/**
 * Motor de señales de riesgo de un comprobante de pago (T-24.3, §1.7 del
 * plan). Función PURA, sin IA y sin I/O: recibe lo que ya se leyó del
 * comprobante (T-24.2), el pedido y los datos de pago del negocio, y
 * devuelve las señales que encuentra. Quien llama es responsable de traer
 * los comprobantes previos del negocio (esta función no consulta nada).
 *
 * Ninguna señal rechaza por sí sola (§1.7: "el bot nunca rechaza solo,
 * porque un falso positivo le cuesta un cliente real") — el resultado se
 * guarda en `comprobantes.señales` y se le muestra a la dueña (T-24.4), que
 * es quien decide.
 */

import type { PaymentReceiptDescription } from "@/core/ai/payment-receipt-schema";
import { normalizarReferencia, normalizarTelefono } from "@/core/engine/datos-pago";
import { cuentaDelPago } from "@/core/engine/cuenta-del-pago";
import { formatoPrecio, monedasEquivalentes } from "@/core/moneda";
import type { CuentaPago } from "@/core/types";

export type NivelSeñal = "alta" | "media" | "baja";

export type TipoSeñal =
  | "referencia_repetida"
  | "monto_distinto"
  | "moneda_distinta"
  | "destino_no_coincide"
  | "fecha_vieja"
  | "fecha_futura"
  | "rafaga";

export interface Señal {
  tipo: TipoSeñal;
  nivel: NivelSeñal;
  /** Texto listo para mostrarle a la dueña, con los datos concretos que dispararon la señal. */
  detalle: string;
}

/** Un comprobante previo del negocio, lo mínimo para detectar referencia repetida y ráfaga. */
export interface ComprobantePrevio {
  referencia?: string;
  /** Mismo identificador que `IncomingMessage.from` — para detectar ráfaga del mismo cliente. */
  contacto: string;
  /** ISO 8601 de cuándo se RECIBIÓ este comprobante (no la fecha que dice el comprobante). */
  creadoEn: string;
}

export interface DatosPagoNegocio {
  /** Cuenta/teléfono que el negocio declaró como destino real de sus pagos. */
  telefonoDestino?: string;
  /**
   * T-45: todas las cuentas del negocio. El comprobante coincide si el pago
   * fue a CUALQUIERA de ellas — con varias cuentas, pagarle a la otra no es
   * fraude.
   */
  destinos?: string[];
  /** T-153: las cuentas completas, para comparar el número de cuenta de destino (que puede venir enmascarado). */
  cuentas?: CuentaPago[];
  comprobantesPrevios?: ComprobantePrevio[];
}

export interface PedidoEsperado {
  total: number;
  /**
   * T-66: lo que ya dijeron comprobantes anteriores de este mismo pedido (el
   * cliente pagó una parte y la dueña le pidió el resto). El comprobante
   * nuevo se compara contra lo que FALTA, no contra el total: si no, el
   * segundo pago de $300 de un pedido de $400 saldría como "monto distinto".
   */
  pagadoAntes?: number;
  /**
   * T-165: la moneda en que el cliente quedó de pagar, solo en negocios que
   * aceptan varias monedas. Sin ella no se compara la moneda (como antes):
   * en un negocio de una sola moneda, un Nequi con "$" leído como dólares
   * sería una alarma falsa.
   */
  moneda?: string;
}

/** T-165: centavos sin errores de coma flotante (0,1 + 0,2 no da 0,3 exacto). */
export function redondearCentavos(monto: number): number {
  return Math.round(monto * 100) / 100;
}

/** Un comprobante con más de esto se marca "fecha vieja". */
const HORAS_COMPROBANTE_VIEJO = 24;
/** Tolerancia de reloj antes de marcar una fecha como "futura". */
const MINUTOS_TOLERANCIA_FUTURO = 5;
/** Ventana para contar comprobantes del mismo cliente como ráfaga. */
const MINUTOS_VENTANA_RAFAGA = 10;
/** Con esta cantidad de comprobantes previos del mismo cliente en la ventana, ya es ráfaga. */
const RAFAGA_MINIMO_PREVIOS = 2;

export function calcularSeñalesPago(
  comprobante: PaymentReceiptDescription,
  pedido: PedidoEsperado,
  negocio: DatosPagoNegocio,
  contactoCliente: string,
  ahora: Date,
): Señal[] {
  const señales: Señal[] = [];
  const previos = negocio.comprobantesPrevios ?? [];

  // T-33: se compara normalizado de los dos lados — los comprobantes
  // guardados antes de T-33 tienen la referencia tal como la leyó la IA.
  const referencia = normalizarReferencia(comprobante.referencia);
  if (referencia) {
    const repetida = previos.some((p) => normalizarReferencia(p.referencia) === referencia);
    if (repetida) {
      señales.push({
        tipo: "referencia_repetida",
        nivel: "alta",
        detalle: `La referencia "${comprobante.referencia}" ya se usó antes en este negocio.`,
      });
    }
  }

  const pagadoAntes = pedido.pagadoAntes ?? 0;
  const esperado = redondearCentavos(pedido.total - pagadoAntes);
  // T-165: con la moneda del pedido, los montos se escriben con su moneda
  // (y sus centavos); sin ella, como siempre, el número solo.
  const monedaPedido = pedido.moneda;
  const escribir = (monto: number, moneda = monedaPedido) => (moneda ? formatoPrecio(monto, moneda) : String(monto));
  const otraMoneda =
    monedaPedido !== undefined &&
    comprobante.moneda !== undefined &&
    !monedasEquivalentes(comprobante.moneda, monedaPedido);
  if (otraMoneda && comprobante.monto !== undefined) {
    // 3.850 bolívares contra un pedido de 10 dólares no es "monto distinto":
    // compararlos no dice nada. Lo útil para la dueña es saber que le
    // pagaron en otra moneda, con los dos montos a la vista.
    señales.push({
      tipo: "moneda_distinta",
      nivel: "media",
      detalle: `El comprobante está en ${escribir(comprobante.monto, comprobante.moneda)} y el pedido es en ${escribir(esperado)}: revise en qué moneda le pagaron.`,
    });
  } else if (comprobante.monto !== undefined && redondearCentavos(comprobante.monto) !== esperado) {
    const dice = monedaPedido ? escribir(comprobante.monto, comprobante.moneda ?? monedaPedido) : String(comprobante.monto);
    señales.push({
      tipo: "monto_distinto",
      nivel: "media",
      detalle:
        pagadoAntes > 0
          ? `El comprobante dice ${dice}, faltaban ${escribir(esperado)} (ya había pagado ${escribir(pagadoAntes)} de ${escribir(pedido.total)}).`
          : `El comprobante dice ${dice}, el pedido es ${escribir(pedido.total)}.`,
    });
  }

  const destinoComprobante = normalizarTelefono(comprobante.telefonoDestino);
  const destinosNegocio = [negocio.telefonoDestino, ...(negocio.destinos ?? [])]
    .map(normalizarTelefono)
    .filter((d): d is string => d !== undefined);
  if (destinoComprobante && destinosNegocio.length > 0 && !destinosNegocio.includes(destinoComprobante)) {
    señales.push({
      tipo: "destino_no_coincide",
      nivel: "alta",
      detalle: `El comprobante dice que se pagó a ${comprobante.telefonoDestino}, no al número registrado del negocio.`,
    });
  }

  // T-153: el número de cuenta de destino (no solo el celular). Si ya saltó
  // por el celular, no se repite la misma alarma.
  if (
    !señales.some((s) => s.tipo === "destino_no_coincide") &&
    cuentaDelPago(comprobante, negocio.cuentas ?? []).tipo === "no_coincide"
  ) {
    señales.push({
      tipo: "destino_no_coincide",
      nivel: "alta",
      detalle: `El comprobante dice que se pagó a la cuenta ${comprobante.cuentaDestino}, que no es ninguna de las registradas del negocio.`,
    });
  }

  if (comprobante.fechaISO) {
    const fecha = new Date(comprobante.fechaISO);
    if (!Number.isNaN(fecha.getTime())) {
      const diffMs = ahora.getTime() - fecha.getTime();
      if (diffMs < -MINUTOS_TOLERANCIA_FUTURO * 60 * 1000) {
        señales.push({
          tipo: "fecha_futura",
          nivel: "alta",
          detalle: `El comprobante tiene fecha futura (${comprobante.fechaISO}).`,
        });
      } else if (diffMs > HORAS_COMPROBANTE_VIEJO * 60 * 60 * 1000) {
        señales.push({
          tipo: "fecha_vieja",
          nivel: "media",
          detalle: `El comprobante tiene más de ${HORAS_COMPROBANTE_VIEJO}h (${comprobante.fechaISO}).`,
        });
      }
    }
  }

  const ventanaMs = MINUTOS_VENTANA_RAFAGA * 60 * 1000;
  const recientesDelContacto = previos.filter((p) => {
    if (p.contacto !== contactoCliente) return false;
    const creado = new Date(p.creadoEn).getTime();
    if (Number.isNaN(creado)) return false;
    const diff = ahora.getTime() - creado;
    return diff >= 0 && diff <= ventanaMs;
  });
  if (recientesDelContacto.length >= RAFAGA_MINIMO_PREVIOS) {
    señales.push({
      tipo: "rafaga",
      nivel: "media",
      detalle: `${recientesDelContacto.length} comprobantes del mismo cliente en los últimos ${MINUTOS_VENTANA_RAFAGA} minutos.`,
    });
  }

  return señales;
}
