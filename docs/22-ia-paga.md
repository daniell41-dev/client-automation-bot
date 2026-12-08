# 22 · Pasar la IA a la versión paga (Gemini)

Paso a paso para dejar de usar la capa gratis de Gemini, pagar la IA y ponerla en el
asistente. No hace falta tocar código: es la cuenta de Google y dos líneas del
`.env.production` del servidor. El tope de consultas por plan (T-147) ya cuida el costo
(ver "Cuánto cuesta y el tope" al final).

## 1. Activar la facturación en Google AI Studio

1. Entrar a <https://aistudio.google.com> con la cuenta de Google del proyecto.
2. Ir a **Get API key** (Obtener clave de API).
3. En la lista de claves, al lado del proyecto, tocar **Set up billing** (Configurar
   facturación). Abre Google Cloud.
4. Crear una **cuenta de facturación** y cargar una tarjeta. Si la cuenta es nueva,
   Google a veces da un crédito de prueba.
5. Volver a AI Studio: el proyecto tiene que decir **Paid tier** / **Tier 1**
   (antes decía *Free*). Puede tardar unos minutos.

> Con facturación activa, Google deja de usar las conversaciones para entrenar sus
> modelos (en la capa gratis sí las usa) y sube los límites de uso.
>
> Antes de empezar, confirmar que la tarjeta se puede asociar: la API está disponible en
> Venezuela y Colombia, pero la facturación la maneja Google Cloud.

## 2. Poner un presupuesto con alerta (recomendado)

Para que una sorpresa nunca pase de cierto monto:

1. En Google Cloud: **Facturación → Presupuestos y alertas → Crear presupuesto**.
2. Monto: por ejemplo **US$20 al mes** (con el tope de T-147, cada negocio Plus gasta
   como mucho unos US$5).
3. Alertas al 50 %, 90 % y 100 %, al correo del dueño del proyecto.

El presupuesto **avisa, no corta**. El corte lo hace el tope por plan del asistente.

## 3. La clave de API

- Si la clave que ya usa el servidor es de **ese mismo proyecto**, no hay que cambiarla:
  al activar la facturación, esa clave pasa a ser paga.
- Si no, crear una en **Get API key → Create API key**, elegir el proyecto con
  facturación y copiarla. **No pegarla en chats ni en el repositorio.**

## 4. Ponerla en el servidor y elegir el modelo

```bash
ssh <usuario>@<ip-del-servidor>
nano /opt/nexo/.env.production
```

Cambiar o agregar estas líneas:

```
GEMINI_API_KEY=la-clave-del-paso-3
GEMINI_MODEL=gemini-3.6-flash
```

- `gemini-3.6-flash` es el modelo que **mejor entiende** (el que se recomendó para que el
  asistente analice mejor). Si se quiere gastar menos con el mismo modelo de antes, poner
  `gemini-3.5-flash-lite`.
- No cambiar `AI_REASONING_EFFORT`: el asistente ya pide "razonamiento bajo", que es lo
  que mantiene el costo por consulta en lo calculado. Con razonamiento alto, cada
  respuesta puede costar varias veces más.

Guardar (**Ctrl+O**, Enter, **Ctrl+X**) y reiniciar solo la app:

```bash
cd /opt/nexo && docker compose --env-file .env.production up -d app
```

## 5. Probar que quedó funcionando

1. Escribirle al WhatsApp de un negocio de prueba algo que necesite IA (por ejemplo
   "¿tienen skinny azul claro en talla 10?").
2. Ver los registros:
   ```bash
   cd /opt/nexo && docker compose --env-file .env.production logs -f app
   ```
   No tiene que aparecer `[AI] gemini-… falló`. Si aparece un error 404 del modelo, el
   nombre de `GEMINI_MODEL` está mal escrito o Google lo cambió: revisar el nombre
   exacto en <https://ai.google.dev/gemini-api/docs/models>.
3. En AI Studio → **Usage** se ve el consumo del día (tarda unos minutos en aparecer).

## Cuánto cuesta y el tope (T-147)

Medido con el catálogo del mayorista de jeans (116 productos): cada consulta a la IA
manda unos **3.500 tokens** y recibe unos **600**. Con Gemini 3.6 Flash a precio de
lista (US$1,50 entrada / US$7,50 salida por millón de tokens, desde el 1 de enero de
2027) son **~US$0,01 por consulta**.

**T-207 (dic-2026):** medido de nuevo después de T-208, cada consulta manda ~5.200 tokens y
recibe ~100 (los ~600 de salida de antes incluían más razonamiento). A precio de lista desde
enero son **~US$0,0086 ≈ $34 COP por consulta**. Los topes se fijaron para que la IA de un plan
usado al tope no pase del 25 % de su precio:

| Plan | Precio | Consultas a la IA por mes | Costo máximo aprox. (~$34) |
|---|---|---|---|
| Plus | $79.900 | 600 | ~$20.400 (25 %) |
| Pro | $129.900 | 950 | ~$32.300 (25 %) |
| Premium | $249.900 | 1.850 | ~$62.900 (25 %) |

En el crédito de Google se veían ~$10 COP por consulta en dic-2026 (precio de antes de enero y,
probablemente, el descuento por la parte repetida de las instrucciones). Si en enero el costo real
resulta menor que $34, los topes se pueden subir.

- Los topes están en `src/core/ia/tope.ts` (`TOPE_IA_MENSUAL`).
- Se cuentan **consultas**, no mensajes: una foto o una nota de voz también son una
  consulta.
- **Al llegar al tope el asistente no se apaga**: sigue atendiendo con el motor guiado
  (menú, pedidos, citas, comprobantes), que no usa IA. Lo que se pierde hasta el 1 del
  mes siguiente es la conversación libre.
- Solo el admin ve el consumo: "IA (mes)" en Back office → Negocios. La dueña no ve
  nada del tope (decisión del usuario, T-187).
- La demo pública también tiene tope: nadie puede inflar la factura escribiéndole.

Precios: <https://ai.google.dev/gemini-api/docs/pricing>. Revisarlos cuando Google
anuncie cambios: si suben, bajar los topes en `TOPE_IA_MENSUAL`.
