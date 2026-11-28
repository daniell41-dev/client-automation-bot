"use client";

/**
 * Back office · Form "Nuevo negocio" (14-modal-nuevo-negocio.png, recreado
 * como card inline — mismo patrón que "Nueva plantilla" en /backoffice/rubros
 * y "Invitar usuario" en /backoffice/usuarios, no un modal-overlay nuevo).
 *
 * El bloque "Campos que hereda este negocio" es la única parte que necesita
 * estado en cliente: se recalcula al cambiar de rubro, sin ida y vuelta al
 * servidor.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { crearNegocio } from "@/app/backoffice/actions";
import { crearNegocioSchema } from "@/app/backoffice/negocio-schema";
import { NOMBRE_PLAN, PLAN_POR_DEFECTO, PLANES, type PlanId } from "@/core/planes";
import { ActionForm } from "@/components/action-form";
import { Segmented } from "@/components/ui";
import { textos } from "@/textos";
import { MONEDAS_PRINCIPALES } from "@/core/moneda";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (backoffice.nuevoNegocio). */
const tt = textos.backoffice.nuevoNegocio;

const labelCls = "mb-1.5 block text-sm font-semibold text-ink";
const inputCls =
  "input-nexo w-full px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-soft";

export interface RubroOption {
  id: string;
  nombre: string;
  /** Chips ya calculados server-side con `camposDelNegocio()` (evita repetir Zod en el cliente). */
  campos: string[];
}

export interface ClienteOption {
  id: string;
  email: string;
}

export function NuevoNegocioForm({
  rubros,
  clientes,
}: {
  rubros: RubroOption[];
  clientes: ClienteOption[];
}) {
  const [rubroId, setRubroId] = useState(rubros[0]?.id ?? "");
  const [plan, setPlan] = useState<PlanId>(PLAN_POR_DEFECTO);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const rubroSeleccionado = rubros.find((r) => r.id === rubroId);

  /**
   * Mismo schema que valida `crearNegocio` en el servidor (T-12): el error
   * por campo aparece al toque, sin ida y vuelta.
   */
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const result = crearNegocioSchema.safeParse(data);
    if (result.success) {
      setFieldErrors({});
      return;
    }
    e.preventDefault();
    const errors: Record<string, string> = {};
    for (const [field, messages] of Object.entries(result.error.flatten().fieldErrors)) {
      if (messages?.[0]) errors[field] = messages[0];
    }
    setFieldErrors(errors);
  };

  return (
    <ActionForm action={crearNegocio} submitLabel={tt.crearNegocio} onSubmit={handleSubmit}>
      <input type="hidden" name="plan" value={plan} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>{tt.nombreDelNegocio}</label>
          <input
            name="nombre"
            className={`${inputCls} ${fieldErrors.nombre ? "border-warn-ink" : ""}`}
            placeholder={tt.esteticaBella}
          />
          {fieldErrors.nombre && (
            <p className="mt-1 text-xs text-warn-ink">{fieldErrors.nombre}</p>
          )}
        </div>
        <div>
          <label className={labelCls}>{tt.slugIdentificadorKebabCase}</label>
          <input
            name="slug"
            className={`${inputCls} ${fieldErrors.slug ? "border-warn-ink" : ""}`}
            placeholder={tt.esteticaBella2}
          />
          {fieldErrors.slug && (
            <p className="mt-1 text-xs text-warn-ink">{fieldErrors.slug}</p>
          )}
        </div>

        <div>
          <label className={labelCls}>{tt.clienteDueno}</label>
          {clientes.length === 0 ? (
            <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-xs text-warn-ink">{tt.noHayNingunCliente}</p>
          ) : (
            <select
              name="owner_id"
              className={`${inputCls} ${fieldErrors.owner_id ? "border-warn-ink" : ""}`}
              defaultValue=""
            >
              <option value="" disabled>{tt.elijaUnCliente}</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.email}
                </option>
              ))}
            </select>
          )}
          {fieldErrors.owner_id && (
            <p className="mt-1 text-xs text-warn-ink">{fieldErrors.owner_id}</p>
          )}
        </div>
        <div>
          <label className={labelCls}>{tt.rubroPlantillaBase}</label>
          {rubros.length === 0 ? (
            <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-xs text-warn-ink">{tt.noHayNingunRubro}</p>
          ) : (
            <select
              name="rubro_id"
              className={`${inputCls} ${fieldErrors.rubro_id ? "border-warn-ink" : ""}`}
              value={rubroId}
              onChange={(e) => setRubroId(e.target.value)}
            >
              {rubros.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre}
                </option>
              ))}
            </select>
          )}
          {fieldErrors.rubro_id && (
            <p className="mt-1 text-xs text-warn-ink">{fieldErrors.rubro_id}</p>
          )}
        </div>

        <div>
          <label className={labelCls}>{tt.whatsappOpcional}</label>
          <input
            name="whatsapp_phone_number_id"
            className={inputCls}
            placeholder={tt.phoneNumberIdDe}
          />
        </div>
        <div>
          {/* T-162: antes todos los negocios nacían en pesos. */}
          <label className={labelCls}>{textos.comun.moneda}</label>
          <select name="moneda" defaultValue="COP" className={inputCls}>
            {MONEDAS_PRINCIPALES.map((m) => (
              <option key={m} value={m}>
                {textos.comun.monedas[m]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>{tt.plan}</label>
          <Segmented
            options={PLANES.map((p) => ({ value: p, label: NOMBRE_PLAN[p] }))}
            value={plan}
            onChange={setPlan}
          />
        </div>
      </div>

      {rubroSeleccionado && (
        <div className="rounded-[10px] bg-primary-tint p-3">
          <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-primary">{tt.camposQueHeredaEste}</p>
          <div className="flex flex-wrap gap-1.5">
            {rubroSeleccionado.campos.map((campo) => (
              <span
                key={campo}
                className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-ink-mid"
              >
                {campo}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="text-xs text-ink-soft">{tt.elNegocioNaceEn}</p>
    </ActionForm>
  );
}
