import { DEMO_PUBLICA } from "@/app/landing-config";
import type { MetadataRoute } from "next";
import { urlDelSitio } from "@/lib/sitio";

/** T-71: solo las páginas públicas; todo lo demás pide login. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const sitio = await urlDelSitio();
  return [
    { url: `${sitio}/`, changeFrequency: "monthly", priority: 1 },
    // T-192: /demo solo entra al mapa si la demo pública está encendida.
    ...(DEMO_PUBLICA ? [{ url: `${sitio}/demo`, changeFrequency: "monthly" as const, priority: 0.7 }] : []),
    { url: `${sitio}/login`, changeFrequency: "yearly", priority: 0.3 },
    // T-70: Meta revisa que estas URLs existan y respondan.
    { url: `${sitio}/privacidad`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${sitio}/terminos`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${sitio}/eliminar-datos`, changeFrequency: "yearly", priority: 0.2 },
  ];
}
