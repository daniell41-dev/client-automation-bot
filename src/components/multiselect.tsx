"use client";

import { useId, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { filtrarOpciones, type OpcionMultiselect } from "@/lib/multiselect";

/**
 * T-176: lista con buscador para elegir varias opciones; lo elegido queda
 * debajo como píldoras que se quitan con la ✕. Nació para las monedas que
 * acepta el negocio: con casillas, cada moneda nueva era una casilla más en
 * la pantalla; con la lista, se busca ("pesos") y se marca.
 */
export function Multiselect({
  opciones,
  seleccionadas,
  onChange,
  placeholder,
  sinResultados,
  quitar,
  ninguna,
}: {
  opciones: OpcionMultiselect[];
  seleccionadas: string[];
  onChange: (valores: string[]) => void;
  placeholder: string;
  /** "No hay monedas con ese nombre". */
  sinResultados: string;
  /** Texto para lectores de pantalla en la ✕ de cada píldora ("Quitar"). */
  quitar: string;
  /** Qué se ve cuando no hay ninguna elegida. */
  ninguna: string;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [abierta, setAbierta] = useState(false);
  const idLista = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const visibles = filtrarOpciones(opciones, busqueda);
  const elegidas = opciones.filter((o) => seleccionadas.includes(o.valor));

  const alternar = (valor: string) =>
    onChange(seleccionadas.includes(valor) ? seleccionadas.filter((v) => v !== valor) : [...seleccionadas, valor]);

  return (
    <div
      ref={contenedor}
      className="relative"
      // Se cierra al salir del componente, no al tocar una opción dentro.
      onBlur={(e) => {
        if (!contenedor.current?.contains(e.relatedTarget as Node | null)) setAbierta(false);
      }}
    >
      <input
        type="text"
        role="combobox"
        aria-expanded={abierta}
        aria-controls={idLista}
        value={busqueda}
        placeholder={placeholder}
        onFocus={() => setAbierta(true)}
        onChange={(e) => {
          setBusqueda(e.target.value);
          setAbierta(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setAbierta(false);
          // Enter marca la única opción que quedó con la búsqueda.
          if (e.key === "Enter") {
            e.preventDefault();
            if (visibles.length === 1) {
              alternar(visibles[0].valor);
              setBusqueda("");
            }
          }
        }}
        className="input-nexo w-full px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-soft"
      />
      {abierta && (
        <ul
          id={idLista}
          role="listbox"
          aria-multiselectable="true"
          className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-[10px] border border-line bg-surface py-1 shadow-lift"
        >
          {visibles.length === 0 && <li className="px-3.5 py-2 text-sm text-ink-soft">{sinResultados}</li>}
          {visibles.map((o) => {
            const marcada = seleccionadas.includes(o.valor);
            return (
              <li key={o.valor} role="option" aria-selected={marcada}>
                <button
                  type="button"
                  onClick={() => alternar(o.valor)}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm text-ink hover:bg-surface-3"
                >
                  {o.etiqueta}
                  {marcada && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {elegidas.length === 0 && <span className="text-xs text-ink-soft">{ninguna}</span>}
        {elegidas.map((o) => (
          <span
            key={o.valor}
            className="inline-flex items-center gap-1 rounded-full bg-surface-3 py-1 pl-3 pr-1.5 text-sm font-semibold text-ink"
          >
            {o.etiqueta}
            <button
              type="button"
              onClick={() => alternar(o.valor)}
              aria-label={`${quitar} ${o.etiqueta}`}
              className="rounded-full p-0.5 text-ink-mid hover:bg-line hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
