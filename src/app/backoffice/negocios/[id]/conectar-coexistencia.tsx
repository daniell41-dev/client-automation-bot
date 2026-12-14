"use client";

/**
 * T-234: botón "Conectar con Meta" del detalle del negocio. Abre la ventana
 * de Embedded Signup de Meta en modo coexistencia y, cuando Meta devuelve el
 * código y la cuenta de WhatsApp, le pasa los dos a la Server Action, que
 * termina la conexión del lado del servidor (el secreto de la app nunca llega
 * al navegador).
 *
 * Por qué esperar a tener las DOS cosas: Meta las manda por caminos distintos
 * (el código en el callback de `FB.login`, la cuenta por `postMessage`) y no
 * garantiza el orden. Se guarda cada una en un ref y se sigue cuando están
 * ambas.
 */

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { conectarWhatsappCoexistencia } from "@/app/backoffice/coexistencia-actions";
import { leerEventoEmbeddedSignup } from "@/core/channels/whatsapp/coexistencia";
import { formato, textos } from "@/textos";

const tt = textos.backoffice.coexistencia;

/**
 * Cuánto esperar la cuenta de WhatsApp después de que Meta ya devolvió el
 * código. Pasa en la vida real: si en la ventana de Meta se elige
 * "Continuar con opciones anteriores", Meta cierra devolviendo el código pero
 * nunca manda el evento FINISH con la cuenta, y el botón quedaba bloqueado
 * para siempre. 20 s sobra: cuando el flujo termina bien, el FINISH llega
 * antes o a la vez que el código.
 */
const ESPERA_CUENTA_MS = 20_000;

interface FacebookSdk {
  init(opciones: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(
    callback: (respuesta: { authResponse?: { code?: string } | null }) => void,
    opciones: Record<string, unknown>,
  ): void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
  }
}

type Estado =
  | { tipo: "inicial" }
  | { tipo: "esperandoMeta" }
  | { tipo: "conectando" }
  | { tipo: "ok"; mensaje: string; avisos: string[] }
  | { tipo: "error"; mensaje: string };

export function ConectarCoexistencia({
  negocioId,
  appId,
  configId,
  version,
  numeroActual,
}: {
  negocioId: string;
  appId?: string;
  configId?: string;
  version: string;
  numeroActual?: string;
}) {
  const [sdkListo, setSdkListo] = useState(false);
  const [estado, setEstado] = useState<Estado>({ tipo: "inicial" });
  const codigo = useRef<string | null>(null);
  const cuenta = useRef<{ wabaId: string; phoneNumberId?: string } | null>(null);
  const enviado = useRef(false);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelarEspera = useCallback(() => {
    if (espera.current) clearTimeout(espera.current);
    espera.current = null;
  }, []);

  const terminarSiHayTodo = useCallback(async () => {
    if (enviado.current || !codigo.current || !cuenta.current) return;
    enviado.current = true;
    cancelarEspera();
    setEstado({ tipo: "conectando" });
    const r = await conectarWhatsappCoexistencia({ negocioId, codigo: codigo.current, ...cuenta.current });
    setEstado("error" in r ? { tipo: "error", mensaje: r.error } : { tipo: "ok", mensaje: r.ok, avisos: r.avisos });
  }, [negocioId, cancelarEspera]);

  useEffect(() => {
    const escuchar = (evento: MessageEvent) => {
      const e = leerEventoEmbeddedSignup(evento.origin, evento.data);
      if (!e) return;
      if (e.tipo === "terminado") {
        cuenta.current = { wabaId: e.wabaId, ...(e.phoneNumberId && { phoneNumberId: e.phoneNumberId }) };
        void terminarSiHayTodo();
      } else if (e.tipo === "cancelado") {
        setEstado({ tipo: "error", mensaje: tt.cancelado });
      } else {
        setEstado({ tipo: "error", mensaje: formato(tt.errorMeta, { detalle: e.detalle }) });
      }
    };
    window.addEventListener("message", escuchar);
    return () => {
      window.removeEventListener("message", escuchar);
      cancelarEspera();
    };
  }, [terminarSiHayTodo, cancelarEspera]);

  if (!appId || !configId) {
    return <p className="text-sm text-ink-mid">{tt.faltaConfig}</p>;
  }

  const abrirMeta = () => {
    if (!window.FB) return;
    cancelarEspera();
    codigo.current = null;
    cuenta.current = null;
    enviado.current = false;
    setEstado({ tipo: "esperandoMeta" });
    // El callback de FB.login no puede ser async: el SDK lo rechaza.
    window.FB.login(
      (respuesta) => {
        const c = respuesta.authResponse?.code;
        if (!c) {
          // Sin código: la persona cerró la ventana. Si ya llegó un CANCEL
          // por postMessage, ese mensaje es más preciso y se deja.
          setEstado((prev) => (prev.tipo === "esperandoMeta" ? { tipo: "error", mensaje: tt.sinCodigo } : prev));
          return;
        }
        codigo.current = c;
        if (!cuenta.current) {
          // Se desbloquea el botón con un mensaje que dice qué hacer. Si el
          // FINISH llega tarde, terminarSiHayTodo igual completa la conexión.
          espera.current = setTimeout(() => {
            if (!enviado.current && !cuenta.current) setEstado({ tipo: "error", mensaje: tt.sinCuenta });
          }, ESPERA_CUENTA_MS);
        }
        void terminarSiHayTodo();
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: {},
          // Lo que activa el modo coexistencia (número de la app WhatsApp Business).
          featureType: "whatsapp_business_app_onboarding",
          sessionInfoVersion: "3",
        },
      },
    );
  };

  const ocupado = !sdkListo || estado.tipo === "esperandoMeta" || estado.tipo === "conectando";

  return (
    <div className="space-y-3">
      <Script
        src="https://connect.facebook.net/en_US/sdk.js"
        strategy="afterInteractive"
        crossOrigin="anonymous"
        onReady={() => {
          window.FB?.init({ appId, autoLogAppEvents: true, xfbml: false, version });
          setSdkListo(Boolean(window.FB));
        }}
      />
      <p className="text-sm text-ink-mid">{tt.explicacion}</p>
      <p className="text-sm text-ink-mid">{tt.requisitos}</p>
      {numeroActual && <p className="text-sm font-semibold text-ink">{formato(tt.yaConectado, { numero: numeroActual })}</p>}
      <button
        type="button"
        onClick={abrirMeta}
        disabled={ocupado}
        className="rounded-[10px] bg-primary px-4 py-2 text-sm font-bold text-white hover:bg-primary-hover disabled:opacity-50"
      >
        {!sdkListo ? tt.cargandoMeta : estado.tipo === "conectando" ? tt.conectando : tt.boton}
      </button>
      {estado.tipo === "error" && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{estado.mensaje}</p>}
      {estado.tipo === "ok" && (
        <div className="space-y-1 text-sm">
          <p className="font-semibold text-success">{estado.mensaje}</p>
          {estado.avisos.length > 0 && (
            <>
              <p className="font-semibold text-ink">{tt.avisos}</p>
              <ul className="list-disc pl-5 text-ink-mid">
                {estado.avisos.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
