/**
 * Adaptador de pedidos por archivo JSON (fallback sin credenciales, mismo
 * criterio que el resto de adaptadores JSON del repo). El número correlativo
 * se calcula leyendo-y-sumando, así que NO es atómico bajo concurrencia —
 * alcanza para desarrollo de un solo proceso; la garantía real vive en la
 * función `crear_pedido` de la migración 0015.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pedidoCerrado, pedidoPendienteDeDecision } from "@/core/engine/pedido-estado";
import type {
  EstadoPedido,
  NuevoPedido,
  Pedido,
  PedidoRepository,
} from "@/core/storage/pedido-repository";

/** Ruta por defecto del archivo (gitignorado, igual que `data/leads.json`). */
export function defaultPedidosFile(): string {
  return process.env.PEDIDOS_FILE ?? join(process.cwd(), "data", "pedidos.json");
}

export class JsonPedidoRepository implements PedidoRepository {
  constructor(private readonly filePath: string = defaultPedidosFile()) {}

  private async readAll(): Promise<Pedido[]> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as Pedido[]) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  private async writeAll(pedidos: Pedido[]): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(pedidos, null, 2), "utf8");
  }

  async crear(nuevo: NuevoPedido): Promise<Pedido> {
    const todos = await this.readAll();
    const ultimo = todos
      .filter((p) => p.negocio === nuevo.negocio)
      .reduce((max, p) => Math.max(max, p.numero), 0);
    const ahora = new Date().toISOString();
    const pedido: Pedido = {
      ...nuevo,
      id: randomUUID(),
      numero: ultimo + 1,
      creadoEn: ahora,
      actualizadoEn: ahora,
    };
    todos.push(pedido);
    await this.writeAll(todos);
    return pedido;
  }

  async actualizarEstado(id: string, estado: EstadoPedido): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    pedido.estado = estado;
    pedido.actualizadoEn = new Date().toISOString();
    await this.writeAll(todos);
  }

  async abiertoDeLead(leadId: string): Promise<Pedido | null> {
    const abiertos = (await this.readAll())
      .filter((p) => p.leadId === leadId && !pedidoCerrado(p.estado))
      .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
    return abiertos[0] ?? null;
  }

  async ultimosDeLead(leadId: string, limite: number): Promise<Pedido[]> {
    return (await this.readAll())
      .filter((p) => p.leadId === leadId)
      .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))
      .slice(0, limite);
  }

  async obtener(id: string): Promise<Pedido | null> {
    return (await this.readAll()).find((p) => p.id === id) ?? null;
  }

  async porNumero(negocio: string, numero: number): Promise<Pedido | null> {
    return (await this.readAll()).find((p) => p.negocio === negocio && p.numero === numero) ?? null;
  }

  async pendientesDeDecision(negocio: string): Promise<Pedido[]> {
    return (await this.readAll())
      .filter((p) => p.negocio === negocio && pedidoPendienteDeDecision(p.estado))
      .sort((a, b) => a.numero - b.numero);
  }

  private ultimoResumen = new Map<string, number>();

  /** En memoria (fallback de desarrollo): no sobrevive a un reinicio, y no hace falta. */
  async reclamarAvisoResumen(negocio: string, minutos: number): Promise<boolean> {
    const ahora = Date.now();
    const ultimo = this.ultimoResumen.get(negocio);
    if (ultimo !== undefined && ahora - ultimo < minutos * 60_000) return false;
    this.ultimoResumen.set(negocio, ahora);
    return true;
  }

  async asignarCodigoRetiro(id: string, codigo: string): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    pedido.codigoRetiro = codigo;
    pedido.actualizadoEn = new Date().toISOString();
    await this.writeAll(todos);
  }

  async cambiarMoneda(id: string, cambio: Pick<Pedido, "moneda" | "total" | "items">): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    Object.assign(pedido, cambio, { actualizadoEn: new Date().toISOString() });
    await this.writeAll(todos);
  }

  async registrarPago(id: string, montoPagado: number): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    pedido.montoPagado = montoPagado;
    pedido.actualizadoEn = new Date().toISOString();
    await this.writeAll(todos);
  }

  private async modificar(id: string, cambio: (pedido: Pedido) => void): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    cambio(pedido);
    pedido.actualizadoEn = new Date().toISOString();
    await this.writeAll(todos);
  }

  async pedirCuentaDevolucion(id: string): Promise<void> {
    await this.modificar(id, (p) => {
      p.devolucion = { estado: "pidiendo_cuenta" };
    });
  }

  async esperandoCuentaDeLead(leadId: string): Promise<Pedido | null> {
    const esperando = (await this.readAll())
      .filter((p) => p.leadId === leadId && p.devolucion?.estado === "pidiendo_cuenta")
      .sort((a, b) => b.numero - a.numero);
    return esperando[0] ?? null;
  }

  async guardarCuentaDevolucion(id: string, cuenta: string): Promise<void> {
    await this.modificar(id, (p) => {
      p.devolucion = { estado: "pendiente", cuenta };
    });
  }

  async marcarDevuelto(id: string, cuandoISO: string): Promise<void> {
    await this.modificar(id, (p) => {
      p.devolucion = { ...p.devolucion, estado: "devuelta", devueltaEn: cuandoISO };
    });
  }

  async vincularComprobante(id: string, comprobanteId: string): Promise<void> {
    const todos = await this.readAll();
    const pedido = todos.find((p) => p.id === id);
    if (!pedido) throw new Error(`No existe el pedido ${id}`);
    pedido.comprobanteId = comprobanteId;
    pedido.actualizadoEn = new Date().toISOString();
    await this.writeAll(todos);
  }
}
