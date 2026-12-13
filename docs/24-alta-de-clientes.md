# 24 - Alta de un cliente nuevo: negocio + WhatsApp con coexistencia

Guía paso a paso para dar de alta a una dueña nueva en Aurela: crear su usuario, crear su
negocio en el back office y conectar el WhatsApp Business que ya usa, **sin que deje de
usar la app en su celular** (coexistencia de Meta).

Está escrita para hacerse en orden, de arriba abajo, con la dueña presente en la parte 4.
Los comandos son para copiar y pegar tal cual.

> **Dónde corre cada comando.** Los comandos de esta guía son del **servidor** (VPS de
> Lightsail) y se pegan en la **terminal web de Lightsail** (Lightsail → la instancia →
> **Conectar mediante SSH**). Esa terminal es Linux (bash): ahí `&&` funciona. No son
> comandos de PowerShell; esta guía no necesita ninguno en tu computador.

Contenido:

0. [Resumen de una página](#0-resumen-de-una-página)
1. [Configuración única (ya hecha): solo comprobar](#1-configuración-única-ya-hecha-solo-comprobar)
2. [Antes de la cita con la dueña](#2-antes-de-la-cita-con-la-dueña)
3. [Crear el usuario y el negocio en el back office](#3-crear-el-usuario-y-el-negocio-en-el-back-office)
4. [Conectar el WhatsApp de la dueña (con ella presente)](#4-conectar-el-whatsapp-de-la-dueña-con-ella-presente)
5. [Después de conectar: token, pago y plantillas](#5-después-de-conectar-token-pago-y-plantillas)
6. [Dejar el negocio listo y activarlo](#6-dejar-el-negocio-listo-y-activarlo)
7. [Prueba final](#7-prueba-final)
8. [Lo que la dueña tiene que saber](#8-lo-que-la-dueña-tiene-que-saber)
9. [Cuánto cobra Meta y quién paga](#9-cuánto-cobra-meta-y-quién-paga)
10. [Problemas comunes](#10-problemas-comunes)
11. [Comandos de referencia](#11-comandos-de-referencia)
12. [Lo que no está confirmado](#12-lo-que-no-está-confirmado)

---

## 0. Resumen de una página

| # | Paso | Quién | Dónde |
|---|------|-------|-------|
| 1 | Comprobar que el servidor tiene `META_APP_ID` y `META_ES_CONFIG_ID` (una vez) | Valero | Terminal de Lightsail |
| 2 | Crear el usuario de la dueña (rol **Cliente**) | Valero | Back office → Usuarios |
| 3 | Crear el negocio (WhatsApp **vacío**) | Valero | Back office → Negocios → Nuevo negocio |
| 4 | **Conectar con Meta**: tu Facebook, tu portafolio, el número de ella, ella escanea el QR | Valero + dueña | Back office → el negocio |
| 5 | Si sale el aviso del token: dar **control total** al usuario del sistema sobre la cuenta nueva | Valero | business.facebook.com |
| 6 | Asignar tu tarjeta a la cuenta de WhatsApp nueva | Valero | business.facebook.com → Facturación y pagos |
| 7 | Crear las plantillas de aviso en la cuenta nueva (mismos nombres) | Valero | WhatsApp Manager |
| 8 | Número de avisos = WhatsApp **personal** de la dueña | Dueña (o Valero) | Portal → Configuración → Notificaciones |
| 9 | Activar el asistente | Valero | Back office → el negocio |
| 10 | Prueba final: responde el asistente; la dueña contesta desde la app y el asistente se calla | Valero + dueña | Dos celulares |

---

## 1. Configuración única (ya hecha): solo comprobar

Todo lo de esta sección **ya quedó hecho** (12-dic-2026). No hay que repetirlo con cada
cliente. Está aquí para saber qué existe y para comprobarlo si algo falla.

### 1.1 Lo que ya está hecho en Meta

| Qué | Estado | Dónde está |
|-----|--------|------------|
| Verificación de la empresa (portafolio) | ✅ Verificada | business.facebook.com → Centro de seguridad |
| App de Meta | App ID **`1078581858493205`** | developers.facebook.com → la app |
| Facebook Login para empresas → Configuración | ✅ **"Iniciar sesión con el SDK de JavaScript"** activado y dominio **`https://soyaurela.com`** en "Dominios permitidos para el SDK de JavaScript" | Panel nuevo de la app → **Casos de uso** → Facebook Login para empresas → Configuración |
| Configuración de Embedded Signup | ✅ Config ID **`2178039349752748`** | Facebook Login para empresas → **Plantillas** → "Configuración de registro insertado en WhatsApp con token de caducidad de 60" → *Crear desde una plantilla* |
| Campos del webhook para coexistencia | ✅ `smb_message_echoes`, `account_update`, `history`, `smb_app_state_sync` (además de `messages`) | **Casos de uso** → *Conecta con los clientes a través de WhatsApp* → **Paso 2: Configuración de producción** |
| Usuario del sistema con token permanente | ✅ (ver [docs/05 §9](./05-whatsapp-setup.md#9-token-permanente-usuario-del-sistema)) | business.facebook.com → Configuración → Usuarios del sistema |

> **Sobre los nombres de Meta.** El panel nuevo de Meta está organizado por **"casos de
> uso"** y traduce *Embedded Signup* como **"registro insertado"**. Si en otra guía (o en
> la de Meta en inglés) dice *Embedded Signup*, es lo mismo.

> **El campo `smb_message_echoes` es el más importante.** Es el que avisa cuando la dueña
> escribe desde su app. **Sin él, el asistente le contesta encima a la dueña.**

### 1.2 Comprobar el servidor

En la terminal de Lightsail:

```bash
sudo grep -E '^META_' /opt/nexo/.env.production
```

Tiene que mostrar exactamente estas dos líneas:

```
META_APP_ID=1078581858493205
META_ES_CONFIG_ID=2178039349752748
```

Si **falta alguna**, agregarla (copiar solo la línea que falte) y reiniciar la app:

```bash
echo 'META_APP_ID=1078581858493205' | sudo tee -a /opt/nexo/.env.production
```

```bash
echo 'META_ES_CONFIG_ID=2178039349752748' | sudo tee -a /opt/nexo/.env.production
```

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production up -d --force-recreate app
```

Y mirar que arrancó bien:

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs --tail 50 app
```

> Ojo: si una línea aparece **dos veces** (por pegar el `echo` dos veces), no rompe nada,
> pero queda feo. Para corregirlo: `sudo nano /opt/nexo/.env.production`, borrar la línea
> repetida, guardar con **Ctrl+O**, Enter, **Ctrl+X**, y reiniciar con el comando de arriba.

Estos dos valores **no son secretos** (Meta los pone dentro de la página). El secreto de la
app es `WHATSAPP_APP_SECRET`, que ya estaba en el servidor desde antes y **nunca** se pega
en chats ni capturas.

Comprobar también que el token del asistente esté cargado (muestra solo si existe, no el
valor):

```bash
sudo grep -c '^WHATSAPP_ACCESS_TOKEN=.\+' /opt/nexo/.env.production
```

Tiene que responder `1`.

### 1.3 Una cosa a revisar una vez: la app en modo "Activo" (Live)

Meta dice en su guía de webhooks: *"Make sure your app is in Live mode; some webhooks will
not be sent if your app is in Dev mode"*. En developers.facebook.com → la app, arriba hay
un interruptor **Modo de la app: Desarrollo / Activo**. Si dice **Desarrollo**, puede que
los mensajes de clientes reales no lleguen. Para pasarla a **Activo** Meta pide ícono
(1024×1024), URL de política de privacidad (`https://soyaurela.com/privacidad`) y categoría.

Mientras la app siga en desarrollo, la ventana de "Conectar con Meta" solo la puede
completar alguien con **rol en la app**: tú. Como en esta guía siempre la haces tú con tu
Facebook, eso no bloquea el alta.

---

## 2. Antes de la cita con la dueña

Pedirle a la dueña (por WhatsApp, un día antes):

1. **Que actualice la app WhatsApp Business** a la última versión (tiene que ser la
   **2.24.17 o más**). En el celular: Play Store / App Store → buscar *WhatsApp Business* →
   **Actualizar**. Para ver la versión: WhatsApp Business → **Configuración → Ayuda →
   Información de la app**.
   - Tiene que ser **WhatsApp Business**, no WhatsApp normal. Si el número del negocio está
     en WhatsApp normal, primero hay que pasarlo a WhatsApp Business y usarlo unos días
     (ver §12, "días de uso").
2. **Que el número del negocio tenga tiempo de uso real** en WhatsApp Business (chats de
   verdad, no un número recién creado). Meta rechaza números nuevos o sin actividad.
3. **Su WhatsApp personal**: un **número distinto** al del negocio, donde le van a llegar
   los avisos de pedidos. Si solo tiene un número, no se puede: el asistente no distingue
   a la dueña de un cliente cuando le escribe desde el mismo número.
4. **Que esté presente** el día de la conexión, con el celular del negocio en la mano,
   desbloqueado, con batería y con internet. Tiene que escanear un código QR.
5. **Su correo** para crearle el usuario del portal.

Tú necesitas tener a mano:

- Un **computador** (la ventana de Meta abre mejor en computador que en celular), con la
  sesión del back office abierta en `https://soyaurela.com/backoffice`.
- Tu **Facebook** (el que administra el portafolio verificado y la app).

> ⚠️ **Avísale a la dueña que conectar cambia algunas cosas de su app** (lista completa en
> §8): las listas de difusión quedan de solo lectura, se desactivan los mensajes
> temporales y la ubicación en tiempo real, y se desvinculan sus dispositivos vinculados
> (WhatsApp Web, etc.), que puede volver a vincular. Mejor que lo sepa **antes**.

---

## 3. Crear el usuario y el negocio en el back office

### 3.1 Crear el usuario de la dueña

`https://soyaurela.com/backoffice/usuarios`

Hay dos formas. **Usa la A** salvo que tengas el correo (SMTP) de Supabase configurado y
quieras que ella defina su propia contraseña.

**A. Crear usuario con contraseña (recomendada, acceso inmediato)** — tarjeta
*"Crear usuario con contraseña"*:

| Campo | Qué poner |
|-------|-----------|
| Correo | El correo de la dueña |
| Contraseña (mín. 8) | Una contraseña temporal de 8 caracteres o más. Pásasela a ella en persona y que la cambie después |
| Rol | **Cliente** (no Administrador) |

Botón **Invitar usuario** (así se llama, aunque crea el usuario al instante). Sale
"Usuario … creado."

**B. Invitar dueña (por correo)** — tarjeta *"Invitar dueña"*: correo + marcar los
**tipos de negocio** que puede elegir → **Enviar invitación**. Le llega un correo para
definir su contraseña. Si falla con *"¿Está configurado el correo (SMTP) en Supabase?"*,
usa la forma A.

> Con la forma B, si la dueña entra **antes** de que crees su negocio, el portal le pide
> que arme el suyo eligiendo el tipo. Si ya lo hizo, **no crees otro**: busca el suyo en
> Negocios y sigue desde la parte 4.

### 3.2 Crear el negocio

`https://soyaurela.com/backoffice/negocios` → tarjeta **Nuevo negocio**:

| Campo | Qué poner | Detalle |
|-------|-----------|---------|
| **Nombre del negocio** | El nombre como lo ven los clientes, ej. `Estética Bella` | Obligatorio. Se puede cambiar después |
| **Slug (identificador, kebab-case)** | Minúsculas, números y guiones, sin tildes ni espacios, ej. `estetica-bella` | Obligatorio y **único**. **No se puede cambiar después** (no hay campo para editarlo) |
| **Cliente dueño** | El correo de la dueña (el usuario de 3.1) | Solo aparecen usuarios con rol Cliente. Si dice "No hay ningún cliente todavía", falta el paso 3.1 |
| **Rubro (plantilla base)** | El tipo de negocio | Se copia su plantilla (catálogo, mensajes, campos). Abajo se ven los "Campos que hereda este negocio" |
| **WhatsApp (opcional)** | **Déjalo vacío** | Lo llena solo el botón *Conectar con Meta* (parte 4). Ver la nota de abajo |
| **Moneda** | COP, VES o USD | Por defecto COP |
| **Plan** | Plus, Pro o Premium | Por defecto Plus. Se puede cambiar después |

Botón **Crear negocio**. Te lleva al detalle del negocio.

- El negocio **nace en pausa** (el asistente no responde) hasta que lo actives en la parte 6.
- El rubro queda asignado a la dueña automáticamente.
- Si sale *"Ya existe un negocio con ese slug o ese WhatsApp; elija otro."*: el slug ya
  está usado. Prueba con otro (ej. `estetica-bella-cucuta`).

> **¿Por qué dejar el WhatsApp vacío?** El campo espera el `phone_number_id` de Meta (un
> número largo como `123456789012345`, **no** el teléfono). Con coexistencia ese id no
> existe hasta que se conecta el número, y el botón *Conectar con Meta* lo guarda solo. El
> campo queda en el formulario solo para cargarlo a mano en casos raros (§10).

---

## 4. Conectar el WhatsApp de la dueña (con ella presente)

### 4.1 Lo que vas a ver en el detalle del negocio

`https://soyaurela.com/backoffice/negocios` → clic en el negocio → tarjeta
**"Conectar WhatsApp con coexistencia"**, con el botón **Conectar con Meta**.

- Si en vez del botón dice *"Falta configurar META_APP_ID y META_ES_CONFIG_ID en el
  servidor"*, vuelve a §1.2.
- Si el botón dice *"Cargando Meta…"* por más de unos segundos, recarga la página. Si
  sigue, desactiva bloqueadores de anuncios / extensiones para `soyaurela.com` (bloquean
  el SDK de Facebook).
- Si dice *"Este negocio ya tiene el número … Conectar otro lo reemplaza."*: **ojo**, ver
  el aviso de abajo.

> ⚠️ **Conectar reemplaza el número que ya tenga el negocio.** Si el negocio ya tenía un
> número conectado y vuelves a conectar, el negocio pasa a responder **solo** en el número
> nuevo; el anterior deja de estar en Aurela. Hazlo solo si eso es lo que quieres.

### 4.2 La ventana de Meta, paso a paso

1. Clic en **Conectar con Meta**. Se abre una ventana emergente de Facebook (si el
   navegador la bloquea, permitir ventanas emergentes para `soyaurela.com` y volver a
   hacer clic).
2. **Inicia sesión con TU Facebook** (el tuyo, no el de la dueña). Así la cuenta de
   WhatsApp queda en **tu** portafolio, donde está tu usuario del sistema y tu tarjeta.
3. **Elige TU portafolio** (el verificado). No crees uno nuevo.
4. Si Meta pregunta por la **cuenta de WhatsApp**, elige **crear una nueva** con el nombre
   del negocio. Una cuenta por cliente mantiene separados sus cobros, plantillas y
   límites. (Ver §12: no está confirmado que Meta pregunte esto en coexistencia.)
5. Elige la opción de **conectar la app WhatsApp Business existente** (no "agregar un
   número nuevo"). Es la que activa la coexistencia.
6. **Escribe el número del negocio** con el código de país (ej. Colombia `+57 300 123 4567`).
7. Meta muestra un **código QR** en tu pantalla. La dueña, en el celular del negocio:
   - Abre **WhatsApp Business**. Normalmente le llega un mensaje de *Facebook Business*
     con un botón para conectar; si no, en Android: **⋮ → Plataforma empresarial**
     (*Business platform*); en iPhone: **Configuración → Plataforma empresarial**.
   - **Escanea el QR** de tu pantalla.
   - Elige si **comparte el historial de chats** (hasta 6 meses). Recomendado: **sí**.
     Puede tardar; que deje el celular desbloqueado y con la app abierta.
8. Termina la ventana de Meta (botones **Continuar / Finalizar**) hasta que se cierre sola.

### 4.3 Lo que hace Aurela al cerrarse la ventana

El botón cambia a *"Terminando la conexión con Meta…"* y Aurela, del lado del servidor:

1. Canjea el permiso que devolvió Meta.
2. Averigua el `phone_number_id` del número.
3. **Suscribe la app a la cuenta de WhatsApp** (sin esto no llega ningún mensaje).
4. Pide a Meta los **contactos** y el **historial** (Meta da **24 horas y una sola vez**).
5. Comprueba que el **token del asistente** (`WHATSAPP_ACCESS_TOKEN`) alcance al número.
6. **Guarda el `phone_number_id` en el negocio.**

**No** registra el número (`/register`): en coexistencia ya está registrado y Meta pide
saltarse ese paso.

### 4.4 Leer el resultado

- ✅ *"Listo: el número +57 … quedó conectado a este negocio."* → conectado.
- Debajo puede salir **"Para revisar:"** con avisos. La conexión **ya está hecha**; los
  avisos son cosas a completar:

| Aviso | Qué hacer |
|-------|-----------|
| *"El token del asistente (WHATSAPP_ACCESS_TOKEN) no tiene acceso a este número…"* | **Obligatorio**: §5.1. Sin esto el asistente no puede responder |
| *"Meta dice que el número no quedó en la app WhatsApp Business: la conexión fue normal, sin coexistencia."* | Se eligió "agregar número nuevo" en vez de "conectar la app". La dueña ya no puede usar la app con ese número. Ver §10 |
| *"No se pudieron sincronizar los contactos…"* / *"No se pudo pedir el historial…"* | No impide nada: el asistente hoy no usa el historial viejo. Se puede reintentar dentro de las 24 h (§11.4) |

- Si sale un error en rojo, ver §10.

Comprobar en el servidor (deja el `phone_number_id`, la cuenta de WhatsApp y el
`request_id` del historial, útiles para soporte):

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs --since 30m app | grep Coexistencia
```

Debe aparecer una línea como:

```
[Coexistencia] estetica-bella: conectado WABA 1234567890, número 109876543210 (en la app: true, historial request_id: …)
```

- `WABA 1234567890` = el id de la **cuenta de WhatsApp** nueva. Anótalo.
- `número 109876543210` = el `phone_number_id`. Anótalo.
- `en la app: true` = coexistencia activa. Si dice `false`, ver §10.

En el detalle del negocio, **Datos del negocio → WhatsApp (phone_number_id)** ya muestra
ese número.

---

## 5. Después de conectar: token, pago y plantillas

### 5.1 Dar acceso al usuario del sistema (si salió el aviso del token)

El asistente responde con el token permanente del **usuario del sistema**, no con el del
canje. Ese usuario necesita **control total** sobre la cuenta de WhatsApp nueva.

1. Abrir `https://business.facebook.com` → elegir **tu portafolio** → **Configuración**
   (⚙️, abajo a la izquierda).
2. **Cuentas → Cuentas de WhatsApp** → clic en la cuenta nueva (la del nombre del negocio;
   el id es el `WABA` del log).
3. **Asignar personas** (o *Añadir personas*) → pestaña **Usuarios del sistema** → elegir
   el usuario del sistema (ej. `nexo-bot`) → **Control total** (activa todos los permisos,
   incluido **Mensajes**) → **Asignar**.

No hace falta generar un token nuevo ni tocar el servidor: el mismo token gana acceso a la
cuenta nueva en cuanto se asigna. Para comprobarlo, §11.2.

> Si no sabes si salió el aviso, haz el paso igual: asignar dos veces no rompe nada.

### 5.2 Tu tarjeta en la cuenta de WhatsApp nueva

La tarjeta es **la tuya**, no la de la dueña. Se carga **una sola vez** en tu portafolio,
pero **cada cuenta de WhatsApp nueva hay que asociarla** a esa tarjeta (Meta cobra a la
cuenta de WhatsApp que manda cada mensaje):

1. `https://business.facebook.com` → tu portafolio → **Facturación y pagos**
   (*Billing and payments*) → **Métodos de pago**.
2. Si tu tarjeta ya está (de un cliente anterior), no la agregues otra vez. Si no:
   **Agregar** → tarjeta de crédito o débito (Meta **no acepta** tarjetas prepago,
   virtuales ni de regalo).
3. Pestaña **Cuentas de WhatsApp Business** → elegir la **cuenta nueva** → **Agregar
   método de pago** → tu tarjeta.

Otra entrada al mismo lugar: **WhatsApp Manager** → la cuenta nueva → **Configuración de
pagos**.

> **Sin método de pago, Meta deja de entregar** los mensajes del asistente cuando se
> acaban los 1.000 gratis del mes, y las plantillas no salen nunca. Ver §9.

### 5.3 Las plantillas de aviso en la cuenta nueva

Las plantillas de Meta **son de cada cuenta de WhatsApp**. El asistente manda los avisos a
la dueña desde el **número del negocio**, así que las plantillas tienen que existir y estar
**aprobadas en la cuenta nueva**, con **el mismo nombre** que tiene el servidor.

Ver qué nombres usa el servidor:

```bash
sudo grep -E '^WHATSAPP_TEMPLATE' /opt/nexo/.env.production
```

Por cada nombre que aparezca, crear la plantilla en **WhatsApp Manager** → elegir la
**cuenta nueva** arriba → **Plantillas de mensajes → Crear plantilla**, con el texto exacto
de:

| Variable del servidor | Nombre típico | Texto, categoría y ejemplos |
|----------------------|---------------|-----------------------------|
| `WHATSAPP_TEMPLATE_APROBACION` | `aviso_pedido_aprobacion` | [docs/05 §7](./05-whatsapp-setup.md#7-plantilla-para-el-aviso-a-la-dueña-t-25) (con botones `Aprobar` y `Rechazar` si `WHATSAPP_TEMPLATE_BOTONES=true`) |
| `WHATSAPP_TEMPLATE_AVISO` | `aviso_duena` | [docs/05 §7.1](./05-whatsapp-setup.md#71-plantilla-general-de-aviso-t-212) |
| `WHATSAPP_TEMPLATE_RESUMEN` | `resumen_diario` | [docs/05 §8 "Resumen del día"](./05-whatsapp-setup.md#8-resumen-del-día-a-la-dueña-opcional) |

- El **nombre** tiene que ser idéntico (minúsculas y guiones bajos), y el **idioma** el
  mismo de `WHATSAPP_TEMPLATE_IDIOMA` (por defecto Español, `es`).
- La aprobación tarda de minutos a un día. Mientras no esté aprobada, los avisos solo
  llegan si la dueña le escribió al número del negocio en las últimas 24 h.
- Si una variable no aparece en el `grep`, esa plantilla no se usa: no hace falta crearla.

---

## 6. Dejar el negocio listo y activarlo

### 6.1 Número de avisos de la dueña

En el **portal** del negocio (`https://soyaurela.com/portal`, con el usuario de la dueña):
**Configuración → Notificaciones → "Su número de WhatsApp"**:

- Su WhatsApp **personal**, **no** el del negocio.
- Formato internacional, sin espacios ni `+`: `573001234567` (Colombia),
  `584121234567` (Venezuela).
- Guardar con el botón de la página.

> Si pone el número del negocio, los avisos le llegan a su propia app como si fuera un
> cliente, y sus respuestas "SÍ/NO" el asistente las toma como mensajes de un cliente.

En el inicio del portal hay una lista **"Complete su asistente virtual"**: ahí se ve qué
le falta (catálogo, horarios, respuestas, *Su WhatsApp para avisos*, WhatsApp conectado).

### 6.2 Activar el asistente

Cuando el catálogo y lo básico estén cargados: back office → el negocio → botón
**Activar asistente** (arriba a la derecha). El estado cambia de **Pausado** a **Activo**.
La dueña también puede pausarlo/activarlo desde su portal.

---

## 7. Prueba final

Necesitas **otro celular** (el tuyo, que no sea el del negocio ni el personal de la dueña).

Deja los registros abiertos en la terminal de Lightsail mientras pruebas (**Ctrl+C** para
salir; la app sigue corriendo):

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs -f --tail 20 app
```

**Prueba 1 — el asistente responde:**

1. Desde tu celular, escríbele al número del negocio: `Hola, ¿qué tienen disponible?`
2. ✅ Responde el asistente en unos segundos.
3. En el celular de la dueña, la conversación aparece en su app WhatsApp Business con la
   respuesta del asistente.

**Prueba 2 — el asistente se calla cuando la dueña escribe:**

1. La dueña, **desde la app WhatsApp Business**, le contesta a tu chat: `Hola, soy la dueña`.
2. En los registros aparece:
   ```
   [WhatsApp] <slug>: la dueña le escribió a un cliente desde la app; el asistente se calla en ese chat hasta que ella lleve 60 min sin escribir (o 12 h si ella había tomado el chat)
   ```
3. Escribe otra vez desde tu celular: `¿Y el precio?`
4. ✅ El asistente **no** contesta. Le toca a la dueña.

**Prueba 2b (opcional) — el asistente retoma cuando la dueña deja de escribir:** en
Portal → Configuración → Asistente, poner la espera en **15 minutos** y guardar. Repetir
la prueba 2 y que la dueña no conteste. Entre 15 y 30 minutos después (el cron corre cada
15), el asistente te contesta `¿Y el precio?` sin volver a saludar, y en los registros
aparece `[Relevo] <slug>: la dueña dejó de escribir y el cliente esperaba`. Volver a
dejar la espera en 1 hora al terminar.

**Devolverle el chat al asistente** (para seguir probando o porque la dueña terminó): en
el portal → **Conversaciones** → ese chat → **Reactivar asistente**. Si nadie lo devuelve,
vuelve solo cuando la dueña lleva 1 hora sin escribir (o 12 horas si ella había tomado el
chat en el portal).

**Prueba 3 (opcional) — aviso a la dueña:** haz un pedido de prueba desde tu celular hasta
el final. A la dueña le tiene que llegar el aviso a su **WhatsApp personal**.

Si algo de esto falla, §10.

---

## 8. Lo que la dueña tiene que saber

Explicárselo al terminar (o mandárselo por escrito):

1. **Sigue usando su app WhatsApp Business normal.** El asistente responde en el mismo
   número. Cuando ella le escribe a un cliente, el asistente se calla en ese chat
   mientras ella siga escribiendo. Si pasa **1 hora** sin que ella escriba (lo cambia en
   Portal → Configuración → Asistente) y el cliente quedó esperando, el asistente le
   contesta siguiendo lo que ella le dijo. Para atender un chat más tiempo, que lo tome
   en **Conversaciones → Tomar chat** (12 horas).
2. **Apagar el mensaje de bienvenida y el de ausencia de la app** (WhatsApp Business →
   Herramientas para la empresa). El asistente ya saluda y avisa fuera de horario, y esos
   mensajes automáticos le llegan al asistente como si ella hubiera escrito: lo callarían
   con cada cliente nuevo.
3. ⚠️ **Tiene que abrir la app WhatsApp Business al menos cada 13 días.** Si el celular
   pasa unos 14 días sin abrirla, Meta desconecta el número del asistente y hay que volver
   a conectarlo (repetir la parte 4).
4. **No desinstalar la app ni cambiar de número.** Si cambia de celular, que pase la app
   con su copia de seguridad normal y avise.
5. **Lo que cambia en su app** (reglas de Meta para la coexistencia):
   - Las **listas de difusión** quedan de solo lectura.
   - Se desactivan los **mensajes temporales**, los de **ver una vez** y la **ubicación en
     tiempo real** en chats individuales.
   - Los **dispositivos vinculados** se desvinculan; puede volver a vincular hasta 4
     (WhatsApp Web y WhatsApp para Mac sí; **WhatsApp para Windows no**).
   - Los **grupos** siguen en la app pero el asistente no los ve ni responde en ellos.
6. **Los avisos de pedidos le llegan a su WhatsApp personal**, no al del negocio.
7. **Si quiere desconectar el asistente**: en la app, **Configuración → Cuenta →
   Plataforma empresarial → Desconectar**. **No** desinstalar la app.

---

## 9. Cuánto cobra Meta y quién paga

Consultado en la documentación de Meta el **12-dic-2026**
([precios](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing),
[mensajes sin plantilla](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages/),
[coexistencia](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)).

### Quién paga

- **Paga quien tenga la tarjeta en la cuenta de WhatsApp.** Meta cobra *"a la cuenta que
  manda cada mensaje"*, y cada cuenta tiene su propio método de pago. Como la cuenta queda
  en **tu portafolio** con **tu tarjeta** (§5.2), **pagas tú**, no la dueña. Cóbraselo en
  el plan.
- La dueña **no** necesita tarjeta ni cuenta de Meta.

### Qué es gratis y qué se cobra

| Mensaje | ¿Se cobra? |
|---------|-----------|
| Lo que **la dueña** escribe desde su app WhatsApp Business | **Gratis** (Meta: *"messages sent by the business via the WhatsApp Business app will continue to be free"*) |
| Lo que **los clientes** le escriben al negocio | **Gratis** (Meta solo cobra mensajes del negocio al cliente) |
| **Respuestas del asistente** dentro de las 24 h desde el último mensaje del cliente (mensajes "de servicio") | ⚠️ **Se cobran desde el 1-oct-2026**, por mensaje entregado. Cada número de negocio tiene **1.000 gratis al mes**; no se acumulan |
| **Plantillas** (avisos a la dueña fuera de las 24 h, resumen del día) | **Se cobran** siempre, por mensaje entregado. Las de *Utilidad* también dentro de la ventana de 24 h desde el 1-oct-2026 |
| Mensajes dentro de la ventana que abre un **anuncio "clic a WhatsApp"** | Gratis hasta 7 días (punto de entrada gratuito) |

> **Esto cambió hace poco.** Entre nov-2024 y sep-2026 las respuestas dentro de 24 h eran
> gratis; si lees eso en otra guía (o en docs viejos de este repo), está desactualizado.

- Meta cobra solo lo **entregado**, no lo enviado.
- **Sin método de pago**, Meta entrega los 1.000 gratis del mes y después **deja de
  entregar** las respuestas del asistente. Por eso §5.2 no es opcional.
- El **precio por mensaje** depende del país del cliente y de la categoría; está en la
  tabla de tarifas de Meta (enlazada desde la página de precios). Esta guía no copia
  precios porque Meta los cambia.

---

## 10. Problemas comunes

### En la ventana de Meta

| Lo que dice | Por qué | Qué hacer |
|-------------|---------|-----------|
| La ventana no abre | Bloqueador de ventanas emergentes o extensión | Permitir ventanas emergentes para `soyaurela.com`; probar en ventana de incógnito sin extensiones |
| Error de dominio / "URL bloqueada" / la ventana se cierra en blanco | Falta el dominio en *Dominios permitidos para el SDK de JavaScript* | Revisar §1.1 (Facebook Login para empresas → Configuración). Debe estar `https://soyaurela.com`, sin barra al final |
| *"Se cerró la ventana de Meta antes de terminar. No se conectó nada."* | Se cerró antes de **Finalizar** | Volver a hacer clic en *Conectar con Meta* |
| *"Meta no devolvió el permiso. Intente de nuevo."* | Igual, o se canceló el inicio de sesión | Reintentar |
| *Your phone number isn't eligible…* / número no elegible | Número sin suficiente uso real en WhatsApp Business, o recién registrado | Que la dueña lo use normalmente unas semanas y reintentar |
| *Please update your WhatsApp Business App…* | Versión vieja | Actualizar la app (≥ 2.24.17) y reintentar |
| *This feature isn't available for phone numbers from this region* (3441042) | Meta no ofrece coexistencia en ese país | No hay arreglo con ese número. Ver §12 |
| *This number is registered to an existing WhatsApp account* / ya está en la API | El número ya está conectado a otro proveedor (otra plataforma de bots) | La dueña lo desconecta en ese proveedor, y reintentar |
| *Phone number not associated with the business you selected* (3441041) | El número ya pertenece a otro portafolio de Meta | Desvincularlo de ese portafolio, o elegir el portafolio correcto |
| *Phone number already linked to a Facebook Page* (2655082) | El número está en una página de Facebook de otro portafolio | Quitarlo de esa página en Meta Business Suite |
| No aparece el QR en el celular | — | En WhatsApp Business: abrir el mensaje de *Facebook Business* → Conectar; o **⋮ → Plataforma empresarial** (Android) / **Configuración → Plataforma empresarial** (iPhone) |
| El QR no escanea | Cámara o luz | Limpiar la cámara, más luz, acercar/alejar |
| El historial se queda cargando | Historial grande | Celular desbloqueado, app abierta, buena conexión. Puede tardar horas; el asistente funciona igual |

### En el back office, después de la ventana

| Lo que dice | Qué hacer |
|-------------|-----------|
| *"Falta configurar META_APP_ID y META_ES_CONFIG_ID en el servidor"* | §1.2 |
| *"Meta no aceptó el permiso (puede haber vencido: vuelva a conectar)"* | El permiso vence en minutos. Repetir *Conectar con Meta* sin esperar |
| *"No se pudo saber qué número conectar: … tiene N números…"* | Se eligió una cuenta de WhatsApp existente con varios números. Repetir y elegir **crear una cuenta nueva** |
| *"El número no quedó suscrito a la app…"* | Repetir *Conectar con Meta*. Si se repite, comprobar con §11.3 |
| *"Ese número ya está conectado a otro negocio."* | Ese `phone_number_id` ya está en otro negocio de Aurela. Quitarlo de ese negocio (Datos del negocio → vaciar WhatsApp → Guardar) y reintentar |
| *"Meta conectó el número …, pero no se pudo guardar en el negocio…"* | Copiar el número que muestra y pegarlo a mano en **Datos del negocio → WhatsApp (phone_number_id)** → Guardar cambios |
| Aviso *"…la conexión fue normal, sin coexistencia"* | En la ventana se eligió "número nuevo". El número quedó solo en la API y la app de la dueña deja de funcionar con él. Para volver: en business.facebook.com eliminar el número de la cuenta de WhatsApp, que la dueña lo vuelva a registrar en WhatsApp Business y lo use unos días, y repetir la parte 4 eligiendo **conectar la app existente** |

### Después de conectar

| Síntoma | Cómo verlo | Qué hacer |
|---------|-----------|-----------|
| El asistente no responde nada | ¿El negocio está **Activo**? | Back office → el negocio → **Activar asistente** |
| Sigue sin responder | Registros: `mensaje ignorado: ningún negocio tiene el número …` | El `phone_number_id` del negocio no coincide. Copiar el número del log en **Datos del negocio → WhatsApp** |
| No aparece **nada** en los registros al escribirle | Meta no está mandando los mensajes | §11.3 (suscripción) y §1.3 (app en modo Activo) |
| En los registros aparece un error de permisos al responder (código 200, 10 o 190) | El token no alcanza al número | §5.1, y comprobar con §11.2 |
| El asistente le contesta encima a la dueña | No llegan los ecos | Revisar que el campo **`smb_message_echoes`** del webhook esté suscrito (§1.1) |
| El asistente no le contesta a ningún cliente nuevo, y en los registros sale `la dueña le escribió a un cliente desde la app` sin que ella escribiera | El mensaje de bienvenida o de ausencia de la app llega como si ella escribiera | Apagarlos en la app WhatsApp Business (§8) |
| El cliente quedó esperando y el asistente no retomó | ¿Corre el cron cada 15 min? (`/var/log/aurela-seguimientos.log` debe mostrar `"retomados"`) | docs/19-vps.md → Seguimiento automático. No retoma si el cliente solo dijo "gracias"/"ok", si solo mandó una foto o si el chat lo empezó la dueña |
| A la dueña no le llegan los avisos | Registros: `Meta NO entregó un mensaje … (código 131047)` | Falta la plantilla aprobada en la cuenta nueva (§5.3) o el método de pago (§5.2) |
| Registros: código **131042** | Problema de pago | Revisar la tarjeta de la cuenta de WhatsApp (§5.2) |
| De repente el asistente dejó de responder después de semanas | La dueña no abrió la app en ~14 días, o desconectó la plataforma | Repetir la parte 4 con ella |

---

## 11. Comandos de referencia

Todos en la **terminal web de Lightsail**.

### 11.1 Reiniciar y ver registros

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production up -d --force-recreate app
```

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs --tail 50 app
```

En vivo (Ctrl+C para salir):

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs -f --tail 20 app
```

Solo lo de coexistencia de la última hora:

```bash
cd /opt/nexo && sudo docker compose --env-file .env.production logs --since 1h app | grep -E 'Coexistencia|dueña le escribió|ningún negocio tiene'
```

### 11.2 Comprobar que el token del asistente ve el número

La primera línea lee el token del servidor sin mostrarlo en pantalla (se pega tal cual).
En la segunda, reemplaza `PHONE_NUMBER_ID` por el número del log (§4.4):

```bash
TOKEN=$(sudo grep '^WHATSAPP_ACCESS_TOKEN=' /opt/nexo/.env.production | cut -d= -f2-)
```

```bash
curl -s "https://graph.facebook.com/v24.0/PHONE_NUMBER_ID?fields=display_phone_number,verified_name,is_on_biz_app,platform_type" -H "Authorization: Bearer $TOKEN"; echo
```

- ✅ Responde con `display_phone_number`, `verified_name` y `"is_on_biz_app": true`.
- ❌ Responde `"error"` con *"does not exist, cannot be loaded due to missing permissions"*:
  falta §5.1.

### 11.3 Comprobar que la cuenta de WhatsApp está suscrita a la app

Con el `TOKEN` de arriba cargado en la misma terminal, reemplazar `WABA_ID` por el id de
la cuenta de WhatsApp (el `WABA` del log):

```bash
curl -s "https://graph.facebook.com/v24.0/WABA_ID/subscribed_apps" -H "Authorization: Bearer $TOKEN"; echo
```

- ✅ La lista `data` trae la app con id `1078581858493205`.
- ❌ `data` vacía: suscribirla a mano:

```bash
curl -s -X POST "https://graph.facebook.com/v24.0/WABA_ID/subscribed_apps" -H "Authorization: Bearer $TOKEN"; echo
```

Tiene que responder `{"success":true}`.

### 11.4 Reintentar la sincronización del historial (solo dentro de las 24 h)

Meta da **24 horas desde la conexión y una sola vez**. Solo si el back office avisó que no
se pudo; primero contactos, después historial:

```bash
curl -s -X POST "https://graph.facebook.com/v24.0/PHONE_NUMBER_ID/smb_app_data" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"messaging_product":"whatsapp","sync_type":"smb_app_state_sync"}'; echo
```

```bash
curl -s -X POST "https://graph.facebook.com/v24.0/PHONE_NUMBER_ID/smb_app_data" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"messaging_product":"whatsapp","sync_type":"history"}'; echo
```

Si Meta lo rechaza, no pasa nada grave: el asistente hoy no usa el historial viejo.

### 11.5 Borrar el token de la terminal al terminar

```bash
unset TOKEN
```

---

## 12. Lo que no está confirmado

Revisado en la documentación de Meta el 12-dic-2026. Lo siguiente **no** se pudo
confirmar ahí:

- **Cuántos días de uso necesita el número.** Meta no da una cifra. Proveedores como Wati
  hablan de **al menos 7 días** de uso real, idealmente 30 a 60. Si Meta dice que el
  número no es elegible, esperar y reintentar.
- **Qué países no tienen coexistencia.** Meta no publica la lista en su guía. Si sale el
  error *"This feature isn't available for phone numbers from this region"* (3441042),
  ese número no se puede conectar con coexistencia.
- **Si la ventana de Meta pregunta por la cuenta de WhatsApp** en coexistencia (crear una
  nueva o elegir una existente). Meta dice que en coexistencia *"no crea una cuenta
  específica del socio"* y convierte la cuenta que ya tiene el número. Si pregunta, elegir
  crear una nueva (§4.2, paso 4).
- **El precio exacto por mensaje** en Colombia y Venezuela: está en la tabla de tarifas de
  Meta y cambia; no se copia aquí.
- **Si la app de Meta debe estar en modo Activo** para recibir mensajes de clientes reales
  con un número de producción: Meta solo dice que *"algunos webhooks no se envían en modo
  desarrollo"* (§1.3). Si los mensajes no llegan, es lo primero a revisar.
- **Las rutas exactas de los menús** de business.facebook.com cambian seguido y Meta las
  traduce distinto según la cuenta. Si un menú no aparece con ese nombre, buscar el
  equivalente en inglés (*Settings → Accounts → WhatsApp accounts → Assign people*,
  *Billing and payments → Payment methods*).

---

Ver también: [05-whatsapp-setup.md](./05-whatsapp-setup.md) (§9 usuario del sistema, §10
coexistencia), [19-vps.md](./19-vps.md) (servidor).
