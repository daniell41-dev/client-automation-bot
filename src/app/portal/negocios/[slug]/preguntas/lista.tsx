"use client";

/** T-199b: cada pregunta pendiente, con su respuesta para que el asistente la aprenda. */

import { useState, useTransition } from "react";

import { textos } from "@/textos";
import { resolverPregunta } from "./actions";

const tt = textos.portal.preguntas;

export interface Pregunta {
  id: string;
  contacto: string;
  cliente: string | null;
  pregunta: string;
  created_at: string;
  resuelta_at: string | null;
}

const fecha = (iso: string) =>
  new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Bogota" }).format(new Date(iso));

function FilaPregunta({ slug, p }: { slug: string; p: Pregunta }) {
  const [respuesta, setRespuesta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, startTransition] = useTransition();

  const enviar = (conRespuesta: boolean) =>
    startTransition(async () => {
      setError(null);
      const r = await resolverPregunta(slug, p.id, conRespuesta ? respuesta : undefined);
      if ("error" in r) setError(r.error);
    });

  return (
    <li className="space-y-2 py-4">
      <p className="text-sm font-semibold text-ink">«{p.pregunta}»</p>
      <p className="text-xs text-ink-mid">
        {tt.cliente}: {p.cliente ? `${p.cliente} · ` : ""}
        {p.contacto} · {fecha(p.created_at)}
      </p>
      <label className="block text-xs font-semibold text-ink">
        {tt.respuestaEtiqueta}
        <textarea
          className="input-nexo mt-1 w-full px-3 py-2 text-sm font-normal text-ink"
          rows={2}
          maxLength={500}
          value={respuesta}
          onChange={(e) => setRespuesta(e.target.value)}
          placeholder={tt.respuestaEjemplo}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pendiente || respuesta.trim() === ""}
          onClick={() => enviar(true)}
          className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {pendiente ? tt.guardando : tt.guardarRespuesta}
        </button>
        <button
          type="button"
          disabled={pendiente}
          onClick={() => enviar(false)}
          className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink disabled:opacity-50"
        >
          {tt.soloResolver}
        </button>
      </div>
      {error && <p className="text-xs text-warn-ink">{error}</p>}
    </li>
  );
}

export function ListaPreguntas({ slug, preguntas }: { slug: string; preguntas: Pregunta[] }) {
  return (
    <ul className="divide-y divide-line">
      {preguntas.map((p) => (
        <FilaPregunta key={p.id} slug={slug} p={p} />
      ))}
    </ul>
  );
}
