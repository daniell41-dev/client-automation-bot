"use client";

/**
 * T-203: la foto de un producto. Se reduce en el navegador (1080 px, JPEG) y
 * sube directo al bucket `productos` con un permiso firmado (mismo esquema
 * que el catálogo en PDF, T-158). El link queda en el producto y se guarda
 * con el resto del catálogo, que pasa por Zod.
 */

import { useState } from "react";
import { ImagePlus, X } from "lucide-react";

import { prepararSubidaFoto } from "@/app/portal/actions";
import { reducirImagen } from "@/lib/reducir-imagen";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { textos } from "@/textos";

const tt = textos.portal.catalogo;

export function FotoProducto({
  slug,
  foto,
  nombre,
  onCambio,
}: {
  slug: string;
  foto?: string;
  nombre: string;
  onCambio: (foto: string | undefined) => void;
}) {
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function subir(archivo: File) {
    setError(null);
    setSubiendo(true);
    try {
      const reducida = await reducirImagen(archivo);
      const permiso = await prepararSubidaFoto(slug, reducida.size);
      if ("error" in permiso) {
        setError(permiso.error);
        return;
      }
      const supabase = createBrowserSupabase();
      const subida = supabase
        ? await supabase.storage.from("productos").uploadToSignedUrl(permiso.ruta, permiso.token, reducida, { contentType: "image/jpeg" })
        : { error: new Error("sin supabase") };
      if (subida.error) {
        setError(tt.fotoErrorSubida);
        return;
      }
      onCambio(permiso.url);
    } catch {
      setError(tt.fotoErrorSubida);
    } finally {
      setSubiendo(false);
    }
  }

  return (
    <div>
      <span className="mb-1.5 block text-sm font-semibold text-ink">{tt.fotoOpcional}</span>
      <div className="flex items-center gap-3">
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto pública del bucket, sin optimizador de Next
          <img src={foto} alt={nombre} className="h-20 w-20 rounded-lg border border-line object-cover" />
        ) : (
          <div className="flex h-20 w-20 items-center justify-center rounded-lg border border-dashed border-line text-ink-soft">
            <ImagePlus size={22} aria-hidden />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <label className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-2">
            {subiendo ? tt.fotoSubiendo : foto ? tt.fotoCambiar : tt.fotoSubir}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={subiendo}
              onChange={(e) => {
                const archivo = e.target.files?.[0];
                e.target.value = "";
                if (archivo) void subir(archivo);
              }}
            />
          </label>
          {foto && !subiendo && (
            <button type="button" onClick={() => onCambio(undefined)} className="inline-flex items-center gap-1 text-xs text-ink-mid hover:text-ink">
              <X size={12} aria-hidden /> {tt.fotoQuitar}
            </button>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-ink-mid">{tt.fotoAyuda}</p>
      {error && <p className="mt-1 text-xs text-warn-ink">{error}</p>}
    </div>
  );
}
