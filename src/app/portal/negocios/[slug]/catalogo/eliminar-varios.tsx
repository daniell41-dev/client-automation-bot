"use client";

/**
 * T-146: la barra de "N seleccionados · Eliminar" y su confirmación.
 *
 * La confirmación nombra los primeros productos ("Jean bota, Short 210… y 10
 * más") para que la dueña vea QUÉ va a borrar, no solo cuántos. Si se van
 * todos, pide escribir ELIMINAR: es el único caso que deja al asistente sin
 * nada que vender (queda en pausa). Igual se puede deshacer después.
 */

import { useActionState, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { deshacerImportacion, eliminarProductos, type ActionState } from "@/app/portal/actions";
import { useToast } from "@/components/toast";
import type { Service } from "@/core/types";
import { formato, textos } from "@/textos";

const tt = textos.portal.catalogo.eliminarVarios;
/** Cuántos nombres se muestran en la confirmación antes del "y N más". */
const NOMBRES_VISIBLES = 3;

export function EliminarVarios({
  slug,
  elegidos,
  total,
  onCancelar,
  onListo,
}: {
  slug: string;
  elegidos: Service[];
  /** Productos del catálogo: si se eligen todos, se pide escribir ELIMINAR. */
  total: number;
  onCancelar: () => void;
  onListo: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { notify } = useToast();
  const [state, formAction, pending] = useActionState<ActionState, FormData>(eliminarProductos, {});
  const [palabra, setPalabra] = useState("");
  const wasPending = useRef(false);
  const todos = elegidos.length === total;
  const confirmado = !todos || palabra.trim().toUpperCase() === tt.palabraConfirmacion;

  // Igual que ConfirmDeleteButton: reacciona cuando TERMINA una eliminación.
  useEffect(() => {
    if (wasPending.current && !pending) {
      if (state.error) notify("error", state.error);
      else {
        dialogRef.current?.close();
        notify("success", state.ok ?? textos.comun.confirmarEliminar.listo);
        onListo();
      }
    }
    wasPending.current = pending;
  }, [pending, state, notify, onListo]);

  const nombres = elegidos.slice(0, NOMBRES_VISIBLES).map((s) => s.name || textos.portal.catalogo.sinNombre);
  const resto = elegidos.length - nombres.length;

  return (
    <>
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3 shadow-card">
        <span className="text-sm font-semibold text-ink">
          {elegidos.length === 1 ? tt.seleccionadoUno : formato(tt.seleccionados, { n: elegidos.length })}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancelar}
            className="rounded-[10px] border border-line px-4 py-2 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {textos.comun.confirmarEliminar.cancelar}
          </button>
          <button
            type="button"
            disabled={elegidos.length === 0}
            onClick={() => {
              setPalabra("");
              dialogRef.current?.showModal();
            }}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-warn-ink px-4 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
            {tt.eliminar}
          </button>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        className="m-auto w-[min(90vw,28rem)] rounded-2xl border border-line bg-surface p-5 text-ink shadow-card backdrop:bg-ink/40"
      >
        <form action={formAction}>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="ids" value={JSON.stringify(elegidos.map((s) => s.id))} />
          <h2 className="text-[15px] font-bold text-ink">
            {todos
              ? tt.tituloTodos
              : elegidos.length === 1
                ? tt.tituloUno
                : formato(tt.tituloVarios, { n: elegidos.length })}
          </h2>
          <p className="mt-2 text-sm text-ink-mid">
            {nombres.join(", ")}
            {resto > 0 && formato(tt.yMas, { n: resto })}
          </p>
          {todos && (
            <>
              <p className="mt-3 rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink">{tt.avisoTodos}</p>
              <label className="mt-3 block text-sm font-semibold text-ink" htmlFor="confirmar-eliminar">
                {formato(tt.escribaParaConfirmar, { palabra: tt.palabraConfirmacion })}
              </label>
              <input
                id="confirmar-eliminar"
                value={palabra}
                onChange={(e) => setPalabra(e.target.value)}
                autoComplete="off"
                className="input-nexo mt-1.5 w-full px-3.5 py-2.5 text-sm text-ink"
              />
            </>
          )}
          <p className="mt-3 text-xs text-ink-soft">{tt.sePuedeDeshacer}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-[10px] border border-line px-4 py-2 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {textos.comun.confirmarEliminar.cancelar}
            </button>
            <button
              type="submit"
              disabled={pending || !confirmado}
              className="rounded-[10px] bg-warn-ink px-4 py-2 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {pending ? textos.comun.confirmarEliminar.eliminando : tt.siEliminar}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * T-146: el botón "Deshacer" de la última eliminación. Avisa con un toast y
 * no dentro del recuadro: al deshacer, el recuadro desaparece (ya no hay
 * nada que deshacer) y un mensaje adentro se perdería con él.
 */
export function DeshacerEliminacion({ slug }: { slug: string }) {
  const { notify } = useToast();
  const [state, formAction, pending] = useActionState<ActionState, FormData>(deshacerImportacion, {});
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) {
      if (state.error) notify("error", state.error);
      else if (state.ok) notify("success", state.ok);
    }
    wasPending.current = pending;
  }, [pending, state, notify]);
  return (
    <form action={formAction}>
      <input type="hidden" name="slug" value={slug} />
      <button type="submit" disabled={pending} className="font-bold text-primary hover:underline disabled:opacity-50">
        {pending ? textos.comun.guardando : tt.deshacer}
      </button>
    </form>
  );
}
