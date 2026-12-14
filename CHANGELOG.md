# Changelog

Versiones de Aurela (antes Nexo). Formato: [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/);
números: [versionado semántico](https://semver.org/lang/es/) (ver
`docs/01-git-flow.md` → "Versiones y releases").

## [Sin publicar]

### Back office
- **"Conectar con Meta" ya no se queda bloqueado.** Si en la ventana de Meta se elegía "Continuar con opciones anteriores", Meta devolvía el permiso pero no avisaba qué número se conectó, y el botón quedaba deshabilitado sin mensaje hasta recargar la página. Ahora, si a los 20 segundos no llegó el número, el botón se desbloquea y explica qué hacer: volver a conectar y elegir "Editar configuración". Si el aviso de Meta llega tarde, la conexión se completa igual.

## [1.35.0] — 2026-12-13

### Asistente
- **El asistente vuelve a atender cuando la dueña deja de escribir desde la app (T-240).** Con la app WhatsApp Business conectada, cada mensaje de la dueña a un cliente callaba al asistente en ese chat por 12 horas. Si ella mandaba un "ya te confirmo" y se olvidaba, el cliente quedaba medio día sin respuesta, y al vencer la pausa el asistente tampoco contestaba lo que el cliente había escrito mientras tanto. Ahora:
  - La pausa dura mientras ella siga escribiendo y vence cuando lleva **1 hora** sin escribir. Cada negocio lo cambia en Configuración → Asistente (15 min, 30 min, 1 h, 2 h o 12 h).
  - Si al vencer el cliente quedó esperando, el asistente le contesta (en 15 minutos como mucho), todo lo que dejó en una sola respuesta, sin volver a saludar y siguiendo lo que ella le dijo. No contesta un "gracias", un "ok" o un 👍, ni una foto sola.
  - Lo que ella escribe queda marcado como suyo: la IA lo ve como dicho por una persona del negocio y respeta lo que prometió (un precio, una fecha). En Conversaciones aparece como "Usted, desde la app".
  - Si ella escribe mientras la IA está pensando, la respuesta del asistente ya no sale encima de la suya.
  - "Tomar chat" en el portal y "quiero hablar con una persona" siguen siendo de 12 horas; un chat que empezó ella (un proveedor) también, y ahí el asistente no entra solo.
  - El Inicio del portal ya no muestra como "cliente que quiere hablar con una persona" un chat que ella está atendiendo desde la app.
  - Hay que apagar el mensaje de bienvenida y el de ausencia de la app: llegan como si ella escribiera y callarían al asistente con cada cliente nuevo.
  Necesita la migración `0042_atencion_humana_hasta.sql`.

## [1.34.1] — 2026-12-13

### Asistente
- **El aviso de los datos después del pago trae los datos (T-239).** En la prueba de Tienda virtual, a la dueña le llegó "Motivo: ya mandó los datos que se le piden después del pago", pero sin el perfil ni el código. Como no le había escrito al número del negocio en las últimas 24 horas, Meta solo entrega la plantilla de aviso, y su motivo era un texto fijo: los datos iban en el mensaje completo, que en ese caso no llega. Ahora el motivo los lleva en una línea, con el producto una vez por grupo: "ya mandó sus datos del pedido #4: Netflix · Perfil: Carla · Código: 4821".

## [1.34.0] — 2026-12-13

### Asistente
- **La IA recuerda lo que el cliente ya compró (T-238).** El asistente solo recordaba los últimos 10 mensajes, que se borran a las 24 horas sin hablar: un cliente que volvía a la semana era un desconocido, aunque sus pedidos estaban guardados. Ahora la IA ve sus últimos 3 pedidos (sin los rechazados ni los vencidos): la fecha, a nombre de quién, los productos con su talla y cómo los recibió. Si pide "lo mismo de la otra vez", le dice qué llevó y en qué talla, con el precio y las unidades de hoy, y pregunta antes de anotarlo; si pregunta por otra cosa, no se le agrega lo de antes. Cuesta menos de 1 peso de IA por consulta y solo para clientes que ya compraron. El examen suma dos casos con un cliente que vuelve: 6 de 6 aprueban con la IA real.

### Back office
- **Back office → Respuestas: qué respondió el asistente en cada chat (T-237).** Cada mensaje que atiende el asistente por WhatsApp queda registrado: lo que escribió el cliente, lo que se le respondió, si respondió la IA o el motor guiado y por qué, las acciones que propuso la IA, si el filtro frenó un precio o un dato inventado, los tokens y la demora. Arriba, el resumen de los últimos 7 días; abajo, los últimos 100 mensajes, con el atajo "Solo los que tuvieron problemas", que es de donde salen los casos nuevos del examen. Se guarda 30 días, lo ve solo el administrador y no gasta IA extra. Necesita la migración `0041_turnos_ia.sql`.

### Portal
- **El número de avisos tiene que llevar el código del país (T-236).** En la prueba de Tienda virtual, el asistente tomó el nombre del perfil y el código, pero a la dueña no le llegó el aviso: su número estaba guardado como "3138306315", sin el 57, y Meta no entrega a un número sin código de país. El error quedaba en el servidor y nadie se enteraba; tampoco le llegaban los pedidos por aprobar ni los comprobantes. Ahora Configuración → Notificaciones no guarda un número sin código del país y lo dice ("57 en Colombia, 58 en Venezuela"); un número ya guardado así se marca en amarillo al abrir la pantalla, y en el Resumen el paso "WhatsApp para avisos" no aparece como hecho. No se completa solo porque no se sabe el país: Tienda virtual cobra en bolívares y su dueña tiene un celular colombiano.

## [1.33.0] — 2026-12-12

### Asistente
- **Los datos que se piden después del pago dependen de lo que se compró (T-235).** En la tienda de cuentas de streaming, el perfil y el código de 4 números son de Netflix y Disney; para iCloud, Canva o YouTube lo que se necesita es el correo del cliente. Antes las preguntas eran de todo el negocio y a quien compraba iCloud se le pedía un perfil que no existe. Ahora, en Configuración → "Datos que pide después del pago", cada dato tiene:
  - **"Se pide en":** "Todo lo que vende" (como antes, así nada cambia para quien ya los tenía) o "Solo en estos", con la lista del catálogo y buscador. Al aprobar, el asistente pregunta solo lo que toca a los productos de ese pedido; si no toca nada, termina en el mensaje de pedido aceptado.
  - **"Qué respuesta acepta":** cualquier texto, código de 4 números o correo. Un correo que no lo es se vuelve a pedir, y de "es carla@gmail.com, gracias" llega solo el correo.
  - Si el pedido trae dos productos que piden datos (Netflix y Disney), se pregunta por cada uno ("Para Netflix: …") y el aviso a la dueña dice de qué producto es cada respuesta ("• Netflix · Perfil: Carla").
  - Las preguntas de un pedido quedan guardadas al aprobarlo: si la dueña cambia la configuración mientras el cliente contesta, las respuestas no se corren.
- **El cierre de esas preguntas habla como la dueña.** Decía "¡Listo! Ya le pasé sus datos a Tienda virtual 🙌", como un intermediario hablando de una tienda; ahora dice "¡Listo, recibido! 🙌 Ya tengo sus datos." (o "tus datos", según el trato).

### Documentación
- **Guía de alta de clientes (`docs/24-alta-de-clientes.md`).** Paso a paso para dar de alta a una dueña nueva: crear su usuario y su negocio en el back office, conectar su WhatsApp Business con coexistencia desde "Conectar con Meta", dar acceso al usuario del sistema, asociar la tarjeta y crear las plantillas en la cuenta de WhatsApp nueva, la prueba final y los problemas comunes, con los comandos del servidor listos para copiar. Incluye los cobros de Meta vigentes: desde el 1-oct-2026 las respuestas dentro de 24 h se cobran (1.000 gratis al mes por número).

## [1.32.0] — 2026-12-10

### WhatsApp
- **Conectar el número de la dueña con coexistencia desde el back office (T-234).** En el detalle del negocio hay un botón "Conectar con Meta" que abre la ventana oficial de Meta (Embedded Signup) en modo coexistencia: la dueña escanea un QR con su app WhatsApp Business y sigue usándola, con el asistente respondiendo en el mismo número. Aurela termina sola lo que antes era a mano: suscribe la app a la cuenta de WhatsApp, pide a Meta los contactos y hasta 6 meses de historial (Meta da 24 horas), guarda el número en el negocio y avisa si el token del asistente no alcanza al número nuevo. Necesita `META_APP_ID` y `META_ES_CONFIG_ID` en el servidor y que la app de Meta sea Tech Provider (ver `docs/05-whatsapp-setup.md` §10).
- **Coexistencia: si la dueña le escribe a un cliente desde la app WhatsApp Business, el asistente se calla en ese chat (T-233).** Con la coexistencia de Meta el mismo número funciona en la app de la dueña y en el asistente. Antes el asistente no se enteraba de lo que ella escribía desde el celular y le respondía al cliente encima, con dos respuestas distintas en el mismo chat. Ahora Meta avisa cada mensaje suyo (`smb_message_echoes`) y el asistente se pausa en esa conversación por 12 horas, igual que con "Tomar chat" del portal: la pausa se renueva con cada mensaje de ella y se puede devolver antes desde Conversaciones. Si le escribe a alguien que nunca le había escrito al asistente (un proveedor, una clienta de siempre), también queda en pausa, para que el asistente no lo salude como cliente nuevo cuando conteste. Lo que ella escribió queda en el historial, así el asistente tiene el contexto cuando vuelve. En Meta hay que suscribir el campo `smb_message_echoes` del webhook (ver `docs/05-whatsapp-setup.md`).

## [1.31.4] — 2026-12-10

### Asistente
- **El cierre de la tienda siempre pide los datos con el mensaje de la dueña, y el asistente no inventa formas de pago (T-232).** En el ensayo de la demo la IA preguntó "¿A qué nombre te anotamos el pedido?", después la dirección y después el pago, y el mensaje de cierre nunca salió; a "¿qué formas de pago hay?" contestó "Nequi, Daviplata". Ahora:
  - Mientras el mensaje de cierre no haya llegado al cliente, si la IA pide un dato con sus palabras, el sistema quita esa pregunta y manda el mensaje de la dueña. Antes de ese mensaje no va ninguna otra pregunta de la IA.
  - La IA ve el mensaje de cierre y sabe que las formas de pago son solo las que nombra.
  - Un medio de pago que no está en el mensaje de cierre, la información del negocio o sus cuentas no llega al cliente: va el mensaje de la tienda.
  - Si faltan datos, la IA no puede decir que "ya le pasó el pedido a la asesora".

## [1.31.3] — 2026-12-10

### Asistente
- **El asistente no inventa colores (T-231).** En el ensayo de la demo preguntaron "Necesito vermudas talla 12, ¿qué más colores hay?" y la IA contestó "azul claro, azul medio, azul oscuro, blanco o negro": las bermudas no tienen color en su ficha. Tenía tres causas y las tres se arreglaron:
  - El buscador no encontraba "vermudas" con v, y solo recordaba el último mensaje del cliente. Ahora entiende palabras escritas como suenan (b/v, s/z/c, y/ll, la h muda) y recuerda de qué producto se habla aunque el cliente no lo repita.
  - El prompt dice que los colores, las tallas y para quién es una categoría salen solo de las fichas de esos productos, no de lo que la IA sabe de ropa ni de la información general de la tienda. Un mensaje antes había dicho tallas "de caballero" para las bermudas, que son solo de dama.
  - Si la respuesta nombra un color que no está en la ficha de lo que se habla, el sistema no la manda: le dice al cliente que lo consulta con la tienda y le avisa a la dueña.

## [1.31.2] — 2026-12-10

### Asistente
- **El asistente no anota más unidades de las que quedan (T-229).** La IA veía qué tallas tenían unidades pero no cuántas: en el ensayo de la demo pidieron 2 en talla 12 de una referencia con 1 unidad y las anotó. Ahora ve cuántas quedan de cada talla (y de cada producto sin tallas), y si el cliente pide más, el sistema no lo anota y le responde "De la talla 12 del Jean Recto solo nos queda 1 unidad. ¿Te la anoto?". El motor sin IA hace lo mismo.
- **El cierre de la tienda descuenta las unidades y deja el pedido en el panel (T-230).** En una tienda con "Mensaje para cerrar la venta", el pedido pasaba a la dueña por WhatsApp sin tocar el inventario: las ventas del asistente nunca descontaban unidades y dos clientas podían cerrar la misma última prenda. Ahora, cuando la clienta manda sus datos, se reservan las unidades (cada talla y el total) y el pedido aparece en Pedidos con su número, que también va en el aviso a la dueña. Si mientras tanto se acabó algo, el asistente le dice a la clienta qué se acabó y no pasa el pedido. Si al final no se concreta, la dueña lo rechaza en Pedidos y las unidades vuelven al inventario.

## [1.31.1] — 2026-12-09

### Asistente
- **Si la IA tarda, «de esta» citando una foto ya no recibe un "no te entendí" (T-227).** Cuando la IA no responde a tiempo contesta el motor de respaldo, que no miraba qué foto citaba el cliente. Ahora usa ese producto (si el texto no nombra otro) y sigue el pedido. Lo encontró el examen del asistente.

### Back office
- **La etiqueta y la Release de cada versión se crean solas (T-228).** Al mergear el PR de versión a `main`, GitHub crea la etiqueta `vX.Y.Z`, publica la Release con la sección del CHANGELOG y despliega. Si la versión trae migraciones nuevas, no despliega hasta que se corran en Supabase y se lance "Desplegar" a mano (ver `docs/01-git-flow.md`).

## [1.31.0] — 2026-12-09

### Back office
- **Alerta si falla el inventario (T-226).** Ruta nueva `/api/salud-inventario` para un segundo monitor: avisa si la función del inventario no responde o si falló algo del inventario en los últimos 15 minutos. Antes una falla así solo quedaba en el registro del servidor. **Hay que agregar el monitor** (ver docs/19-vps.md).

### Portal de la dueña
- **Una pantalla ya no borra lo que cambió otra (T-225).** Si la dueña tenía abiertas dos pantallas del portal (por ejemplo Citas y reservas y el Catálogo, o Respuestas y Preguntas), guardar una podía revertir sin avisar lo que había guardado en la otra: el horario devolvía precios viejos, o Respuestas borraba una respuesta recién dada en Preguntas. Ahora, si el negocio cambió desde que abrió la pantalla, no se guarda nada y se le pide recargar. Citas y reservas además solo envía qué servicios se agendan.
- **Las unidades del Catálogo y las del asistente ya no pueden quedar distintas (T-224).** Antes las unidades estaban en dos lugares (lo que la dueña escribía en el Catálogo y el inventario que descuentan las ventas) y un paso aparte copiaba de uno a otro al guardar. Con catálogos grandes ese paso fallaba sin avisar: el Catálogo decía 0 y el asistente seguía ofreciendo la talla. Ahora las unidades viven en un solo lugar: el Catálogo muestra lo que de verdad queda (ya descontadas las ventas), guardar escribe solo lo que la dueña cambió y, si algo falla, se lo dice en vez de decir "Guardado". **Requiere aplicar la migración `supabase/migrations/0040_inventario_una_fuente.sql`**, que además cierra un hueco de seguridad en las funciones del inventario.

## [1.30.0] — 2026-12-09

### Asistente
- **Sin IA, la tienda cierra con su propio mensaje (T-223).** En una tienda con "Mensaje para cerrar la venta", cuando atiende el asistente sin IA (al llegar al tope del mes o si la IA falla) ahora también manda ese mensaje al terminar de elegir, en vez de preguntar la entrega y pedir confirmación. Cuando el cliente responde con sus datos, le llegan a la dueña tal como los escribió, con el pedido, y el asistente se pausa con ese cliente, igual que con IA.
- **Lo que se acabó no se ofrece (T-222).** Un producto sin tallas que se quedó sin unidades (por ejemplo un plato que se vendió todo) ya no se ofrece ni se anota: el asistente dice que se agotó y ofrece otra cosa, con o sin IA. Usa las unidades que quedan después de las ventas, no las que dice el Catálogo. Antes solo se frenaba al confirmar el pedido.
- **Cerrado, no se toman pedidos (T-221).** Interruptor nuevo en Citas y reservas → Horarios de atención: "No tomar pedidos fuera de este horario". Encendido, si un cliente quiere pedir con el negocio cerrado, el asistente le responde sus preguntas (qué hay, precios) y le dice a qué hora abre ("Abrimos mañana a las 11:00 a. m."), sin anotar el pedido ni pedir el pago. Viene encendido en los restaurantes nuevos; en los que ya existen hay que encenderlo. Apagado (lo normal en una tienda que envía al día siguiente), todo sigue igual.

## [1.29.0] — 2026-12-08

### Asistente
- **Sin IA, el asistente también pide la talla (T-219).** Cuando un negocio llega al tope de IA del mes (o la IA falla), atiende el motor sin IA, que no preguntaba la talla: la dueña recibía pedidos como "2x Bermuda R0134" sin saber en qué talla. Ahora, después de la cantidad, pregunta la talla ofreciendo solo las que tienen unidades; si piden una agotada, dice cuáles hay; y no deja cerrar el pedido sin talla. También entiende cuando le piden por referencia ("la R0134"). Con IA, al preguntar la talla ya no ofrece las agotadas.
- **Lo que se guarda en el portal le llega al asistente de inmediato (T-220).** Antes un cambio (catálogo, precios, horarios, una respuesta en Preguntas) podía tardar hasta 5 minutos en llegarle: el portal y el asistente tenían cada uno su propia copia en memoria de la configuración y el portal solo borraba la suya. Ahora comparten la misma.

## [1.28.0] — 2026-12-08

### Back office
- **Precios y topes de IA por plan (T-207).** Plus $79.900 con 600 consultas a la IA al mes, Pro $129.900 con 950 y Premium $249.900 con 1.850. Están calculados para que, con el precio de Gemini desde el 1 de enero de 2027, la IA de un plan usado al tope no pase del 25 % de su precio. Antes eran 500, 2.000 y 4.000. Al llegar al tope el asistente sigue atendiendo sin IA, como antes.

### Asistente
- **Instrucciones ordenadas para pagar menos lo repetido (T-208b).** Lo que es igual en todos los mensajes va primero y lo que cambia (la fecha, los productos a la vista, los datos del cliente) va al final. Google cobra más barata la parte del principio que se repite entre mensajes; antes la fecha iba arriba y no se repetía nada. El ahorro se confirma mirando el crédito de la IA unos días.
- **Cada respuesta cuesta un poco menos (T-208).** El asistente recibe solo las instrucciones que aplican a cada negocio (una tienda sin agenda no recibe las de fechas; una con mensaje de cierre no recibe las de modalidad y resumen): unos 6% menos de tokens por respuesta, con el examen aprobando 33 de 34.
- **El asistente ofrece solo lo que queda (T-198).** Antes veía las unidades por talla que la dueña escribió en el Catálogo, no las que quedan después de las ventas: una talla agotada por pedidos se seguía ofreciendo y solo se frenaba al confirmar. Ahora ve lo que queda de verdad en cada mensaje.

### Portal de la dueña
- **Preguntas que el asistente no supo responder (T-199b).** Sección nueva "Preguntas" en el portal. Cada vez que el asistente le consulta algo a la tienda, la pregunta queda ahí. La dueña escribe la respuesta una vez y se suma a la Información del negocio, así el asistente la sabe de ahí en adelante; si no es un dato fijo, la marca como respondida a mano. **Requiere aplicar la migración `supabase/migrations/0039_preguntas_sin_respuesta.sql`.**

## [1.27.0] — 2026-12-07

### Asistente
- **Si la clienta llega pidiendo algo concreto, recibe eso y no el catálogo entero (T-204).** Quien escribe desde un anuncio "me interesan las bermudas" ahora recibe las bermudas con su precio, en vez del PDF completo (24 MB). El PDF sigue saliendo al saludar si el mensaje es general, si pide algo que no hay, o cuando pide "el catálogo".
- **El asistente entiende cuando le responden a una foto (T-203, parte 4).** Si la clienta responde citando una foto que le mandó el asistente ("quiero 1 de esta en talla 12"), el asistente sabe de qué producto habla. Antes, con dos fotos en el chat, no sabía cuál era o anotaba la equivocada.
- **El asistente manda la foto del producto (T-203, parte 3).** Si el producto tiene foto en el Catálogo y el cliente pregunta por él o pide verlo, el asistente la manda debajo de su respuesta (hasta 3), con el nombre y el precio del catálogo. Si no tiene foto, lo dice en vez de mandar la de otro producto. La foto se sube a WhatsApp una sola vez, para no gastar tráfico en cada envío.

### Portal de la dueña
- **Foto por producto en el Catálogo (T-203, parte 2).** Cada producto tiene "Subir foto": el portal la reduce sola a tamaño de celular (~150 KB) y la guarda en el almacenamiento de archivos (no en la base de datos). **Requiere aplicar la migración `supabase/migrations/0038_productos_fotos.sql` en el SQL Editor de Supabase** antes de usarlo.

### Asistente
- **Color por producto (T-203, parte 1).** En el Catálogo hay un campo nuevo, "Color", para escribirlo como lo dicen las clientas, con otros nombres entre paréntesis: "Azul hielo (azul claro, celeste)". El asistente lo usa para encontrar el producto cuando le piden "la celeste", sobre todo en catálogos con muchos productos de la misma categoría.
- **Cada negocio elige si el asistente trata al cliente de tú o de usted (T-206).** En Configuración → El asistente virtual hay un selector nuevo, "Trato al cliente". Antes el asistente trataba de usted y a veces se le escapaba un "te agrego"; para una tienda que tutea, como la de jeans ("Bella, regálame tus datos"), la conversación quedaba mezclada. Los mensajes fijos de una tienda (talla agotada, "¿algo más?", "lo consulto", cierre, pasar a una persona) también siguen el trato elegido; los resúmenes y los pagos siguen en usted por ahora.
- **Cada dato de un producto sale de su propia ficha (T-218).** El asistente decía, por ejemplo, que un jean era "100% algodón" cuando eso lo decía la descripción de otro producto (o lo suponía por ser tela rígida). Y al revés: si la descripción de un producto sí decía "100% algodón", el filtro descartaba la respuesta correcta porque leía el "%" como un descuento. Ahora el asistente usa solo la ficha del producto del que habla; si da un dato que no está ahí, el sistema lo frena, le dice al cliente que lo consulta con la tienda y le avisa a la dueña.

## [1.26.4] — 2026-12-07

### Asistente
- **El precio al mayor sale bien y ya no se descarta (T-217).** El filtro de seguridad descartaba respuestas correctas como "por ser al mayor le hacemos un descuento: $46.000 c/u" o un total de más de 20 unidades, y el cliente recibía "¿Qué le gustaría pedir?". Además, la IA a veces mezclaba los escalones ("desde 12 unidades a $8"). Ahora ve los escalones como rangos ("de 6 a 11 und.", "12 und. o más"), y el filtro acepta el precio al mayor y los totales por la cantidad que dijo el cliente. Sigue bloqueando precios que no están en el catálogo y porcentajes que el negocio no cargó.
- **El asistente pide ayuda a la tienda según lo que necesita la conversación, no según el tema (T-216).** Antes, cualquier pedido de descuento pausaba la conversación y pasaba a la dueña, sin dar el precio al mayor que estaba en el catálogo; el cliente quedaba sin respuesta. Ahora el asistente responde primero con los datos que tiene (el precio al mayor), consulta a la tienda lo que solo ella decide (una rebaja mayor) sin dejar de atender, y pausa la conversación solo cuando hace falta una persona (un reclamo, el cliente pide hablar con alguien). Lo que le dice al cliente coincide con lo que hizo. El aviso de consulta a la dueña ahora dice "necesita una respuesta de la tienda". El examen mide si escaló y cómo.

## [1.26.3] — 2026-12-06

### Arreglos
- **El aviso del cierre de la tienda trae el pedido completo aunque la dueña no haya escrito ese día (T-215).** Con la plantilla, el aviso decía solo que un cliente quería comprar; ahora dice qué producto y talla, el precio, la dirección, la forma de pago y el teléfono, para que la dueña pueda despachar sin abrir el portal.
- **En una tienda con mensaje de cierre, el asistente ya no sale con "¿recoger en bodega o envío?" (T-214).** Cuando un filtro de seguridad descartaba la respuesta de la IA, el código ponía esa pregunta aunque la tienda pida esos datos con su propio mensaje de cierre. Ahora pregunta si desea agregar algo más o cerrar el pedido, y si el cliente acaba de mandar todos sus datos le confirma que su pedido pasó a la asesora (el aviso a la dueña sale igual). El filtro que impide que el asistente escriba números de cuenta que el negocio no cargó sigue igual de estricto.
- **El asistente ya no da por agotada una talla que sí hay (T-213).** En la prueba, con la talla 10 en el pedido, el cliente pidió también la 8 (con 2 unidades) y el asistente respondió que estaba agotada y que solo había la 10. La IA recibía todas las tallas y aparte las agotadas, y a veces hacía mal la resta (1 o 2 de cada 10 veces con un catálogo grande). Ahora recibe directamente las tallas con unidades; en 20 intentos medidos no volvió a pasar. El examen suma este caso y reconoce "solo la manejamos hasta la talla 16" como una forma correcta de decir que una talla no existe.

## [1.26.2] — 2026-12-06

### Arreglos
- **Todos los avisos a la dueña llegan aunque no haya escrito ese día (T-212).** WhatsApp solo entrega mensajes libres a quien le escribió al negocio en las últimas 24 horas; fuera de eso hace falta una plantilla aprobada por Meta. Solo el aviso de pedido para aprobar la usaba: los de "no sé, lo consulto con la tienda", pasar a una persona, cierre de la tienda, cita confirmada, cuenta de devolución y Wompi se perdían si la dueña no había escrito (en la prueba, el aviso de la consulta nunca llegó). Ahora todos pasan por un solo lugar que arma el texto completo y la plantilla, y una prueba impide agregar un aviso que no lo haga. La plantilla dice qué cliente es (nombre y número, para escribirle desde la notificación) y por qué necesita a la dueña, con la misma forma que la de aprobación que Meta ya aceptó como Servicio (una primera versión con un texto libre adentro la marcaba como Marketing). Hace falta crear en Meta la plantilla general de aviso (`docs/05` §7.1) y poner su nombre en `WHATSAPP_TEMPLATE_AVISO`.

## [1.26.1] — 2026-12-06

### Portal de la dueña
- **Citas y reservas sin bajar por todo el catálogo (T-211).** En una tienda, la página listaba cada producto con "Se pide, no se reserva" (136 filas en el mayorista de jeans) antes de llegar a la modalidad de pedido y al mensaje de cierre. Ahora solo se listan los servicios que se pueden agendar, el resto se resume en una línea, y si el negocio no tiene nada para reservar, la modalidad de pedido y el mensaje de cierre van primero. El texto de ayuda ya no habla solo de restaurantes.

## [1.26.0] — 2026-12-06

### Back office
- **Cuánto gasta cada negocio en IA, de verdad (T-194).** Cada llamada a la IA ahora registra los tokens que usó (entrada y salida) en el uso de IA del negocio; antes esas columnas quedaban en 0 y el costo solo se podía estimar con el saldo de Google. El examen también informa cuánto gastó cada corrida.

### Arreglos
- **Cierre de venta a la manera de la tienda (T-205).** En Configuración, la dueña puede escribir su propio mensaje para cerrar la venta (el que pide nombre, teléfono, dirección y forma de pago). Con ese mensaje, cuando el cliente ya eligió, el asistente le confirma lo que eligió con su precio y le manda ese texto; cuando el cliente responde con sus datos, a la dueña le llega por WhatsApp el pedido con producto, talla, precio y los datos para despachar, y el asistente deja de responderle a ese cliente para que ella cotice el envío. No se crea pedido en el portal. Sin ese mensaje, el cierre sigue como siempre (resumen, confirmación y comprobante).
- **El filtro de seguridad ya no bloquea respuestas que solo nombran un descuento (T-210).** Bastaba la palabra "descuento" para descartar la respuesta de la IA: a "¿me haces descuento si llevo 30?", el cliente recibía "en eso no le puedo ayudar" aunque la IA le había dado el precio al mayor y le pasaba la consulta a la dueña. Ahora solo se bloquea un descuento ofrecido (un porcentaje, "descuento de $5.000", "le hago un descuento").
- **El asistente le pasa la conversación a la dueña cuando no debe resolver solo (T-202).** Si el cliente pide un descuento o negociar, se queja o necesita algo que el asistente no puede resolver con el catálogo, le dice que ya le pasa su mensaje al equipo, le avisa a la dueña por WhatsApp con el motivo y deja de responderle a ese cliente por unas horas (igual que cuando el cliente pide hablar con una persona). Sin número de Notificaciones no se pausa, para no dejar al cliente sin nadie.
- **Cuando la IA falla, el cliente recibe la respuesta del sistema sin datos inventados (T-209).** Si la IA tardaba más de 8 segundos, respondía el motor de respaldo y otra llamada a la IA "reformulaba" su mensaje: en el examen, esa reformulación leyó la pregunta del cliente y agregó "la tela es stretch", un dato que no existe. Ahora, si el asistente con IA falla en un turno, el mensaje del sistema sale tal cual. Además, la espera máxima de la IA sube de 8 a 20 segundos, porque el modelo actual razona antes de responder.
- **Instrucciones de la IA más cortas y más claras (T-200).** Cada producto del catálogo repetía las mismas instrucciones (cómo pedir la talla, cuándo dar el precio al mayor, qué hacer con una talla agotada); ahora van una sola vez y cada producto lleva solo su etiqueta, lo que con catálogos grandes ahorra miles de palabras por mensaje. Se agregaron dos reglas que el examen pedía: responder todo lo que el cliente preguntó (precio y domicilios, no solo uno) sin ofrecer otras categorías, y terminar pidiendo el dato que falta cuando el pedido está a medias.
- **Si no sabe algo, lo dice y le avisa a la dueña (T-199).** En la demo, sin descripción cargada, el asistente afirmó que el jean era "de tela rígida". Ahora, ante un dato que no está en el catálogo ni en la información del negocio (la tela, una medida, cuándo llega algo), le responde al cliente que lo consulta con la tienda y a la dueña le llega por WhatsApp la pregunta, con el link para responderle y la sugerencia de cargar ese dato para la próxima vez.
- **Una talla vacía en el Catálogo cuenta como agotada (T-201).** Antes, dejar en blanco las unidades de una talla quería decir "sin límite", y en la demo el asistente ofreció y anotó una talla 6 que la dueña había dejado vacía porque no había. Ahora vacía o en 0 es agotada: el asistente no la ofrece y, si intenta anotarla, el sistema no la acepta y le dice al cliente qué tallas hay. Para no controlar por talla, se borran todas las casillas.
- **Preguntar por un producto ya no lo agrega al pedido (T-197).** Dos reglas metían al carrito cualquier producto que el cliente nombrara o por el que preguntara: en la demo, "¿La referencia R0002 la tienen?" y "qué tipo de tela tiene la R0002" terminaron con la R0002 en el pedido. Ahora el pedido cambia solo cuando el cliente pide algo y el asistente lo anota; si no está claro, le pregunta si se lo agrega.
- **El asistente responde lo que le preguntaron, no el catálogo (T-196).** Una regla de palabras clave tomaba cualquier mensaje con "qué… tiene" como "¿qué venden?": a "¿Qué tallas tiene la R0133?" o "¿qué tipo de tela tiene?" el cliente recibía el resumen del catálogo y, a veces, el PDF otra vez. Se quitaron esa regla y los textos que el sistema le pegaba al final a la respuesta de la IA (categorías, la pregunta de lo que faltaba). Lo que escribe la IA es lo que le llega al cliente; el código solo agrega la lista con precios de los productos que ella decide mostrar. El PDF sale al saludar o cuando el cliente nombra el catálogo.

### Operación
- **Primera corrida del examen: el punto de partida (T-195).** El asistente actual no aprueba: 12 de 20 conversaciones sin fallas y 13 fallas que bloquean, casi todas causadas por reglas de palabras clave, el agregado automático al carrito y las tallas vacías tomadas como "sin límite"; solo una es la IA inventando. Se corrigieron tres errores del propio examen que marcaban como falla respuestas correctas. El detalle está en `docs/23-plan-rediseno-asistente.md`.
- **Examen del asistente con la IA real (T-193).** `pnpm examen` corre 20 conversaciones (las 4 fallas de la demo con el mayorista, mensajes de chats reales con los datos cambiados y casos de agotados, envío y clientes molestos) contra una tienda de jeans inventada, por el mismo motor que usa WhatsApp, y escribe un informe con cada conversación y sus fallas. Una respuesta que afirma algo falso, que agrega al pedido algo que no pidieron o que contesta otra cosa bloquea la publicación. Gasta crédito de IA, así que no corre en las pruebas automáticas: se corre a mano, avisando antes. Es el primer paso del rediseño (`docs/23-plan-rediseno-asistente.md`).

## [1.25.9] — 2026-12-04

### Cambios
- **La demo pública queda apagada (T-192).** Ahora que la IA se paga por consulta, cualquier visitante de la portada podía chatear con el asistente de prueba y cada mensaje costaba. Se quitaron los botones "Ver la demo" y "Pruebe la demo", `/demo` y `/demo/chat` responden "no encontrado", la API del simulador vuelve a estar cerrada en producción y la demo sale del mapa del sitio. Los botones de WhatsApp de ventas siguen igual; sin número configurado se quedan en la portada en vez de llevar a la demo. Para volver a abrirla basta con poner `DEMO_PUBLICA = true` en `src/app/landing-config.ts`.

## [1.25.8] — 2026-12-03

### Arreglos
- **El seguimiento automático también le escribe al cliente que ya compró y deja un pedido nuevo a medias (T-191).** Un cliente con una compra aprobada queda como "pagado"; si después armaba otro pedido y no lo confirmaba, el seguimiento lo descartaba: no le llegaba el mensaje automático y no aparecía en "Probar con un cliente" (en la prueba, el número de la dueña ya tenía un pedido aprobado). Ahora, si tiene productos en el carrito y una etapa pendiente, se le escribe igual. Un cliente marcado como perdido sigue sin recibirlo.

## [1.25.7] — 2026-12-03

### Arreglos
- **El Catálogo muestra las unidades que quedan de verdad, y guardar ya no borra lo vendido (T-190).** En la prueba, el Catálogo decía "talla 8: 20" mientras el inventario real ya estaba en 0 (las ventas y los pedidos por aprobar se descuentan en otra tabla), y el asistente respondió "se nos acabó" con razón, pero la pantalla no lo mostraba. Peor: guardar cualquier cambio del catálogo (un precio) volvía a fijar todas las unidades a lo escrito y borraba lo vendido. Ahora debajo del total y de cada talla dice "Quedan X" con el inventario real, y al guardar solo se actualizan las unidades que la dueña cambió (o las que todavía no existían en el inventario).

## [1.25.6] — 2026-12-03

### Arreglos
- **Todas las funciones de IA funcionan con el modelo nuevo, no solo los comprobantes (T-189).** El mismo problema de T-188 estaba en otras llamadas: el modelo nuevo (`gemini-3.6-flash`) razona antes de responder y gasta ese razonamiento del mismo espacio que la respuesta. Con los topes pensados para el modelo anterior (30 tokens para entender qué opción eligió el cliente, 40 para una fecha, 512 para reformular un mensaje, 1.600 para la conversación) la respuesta podía llegar vacía o cortada y el asistente caía al modo guiado. Ahora cada tipo de llamada tiene margen de sobra; es un techo, no un gasto, porque se cobra solo lo que el modelo usa.
- **Los comprobantes se vuelven a leer con el modelo nuevo de IA (T-188).** Al pasar a `gemini-3.6-flash`, el asistente contestaba "No pude leer bien el comprobante" a capturas claras: el modelo razona antes de responder y ese razonamiento se comía el espacio de la respuesta, así que el JSON con la lectura llegaba cortado ("JSON inválido" en los registros). Ahora la lectura de imágenes (comprobantes y fotos de productos) pide razonamiento bajo, tiene más margen y exige JSON al proveedor; además se acepta un JSON con una frase antes o después.

## [1.25.5] — 2026-12-03

### Mejorado
- **El tope de IA lo ve solo el admin, y el Pro trae 2.000 consultas (T-187).** Decisión del usuario: las dueñas no ven nada del tope de consultas a la IA; se quita el aviso del portal (al 80 % y al agotarse). El consumo sigue en Back office → Negocios ("IA (mes)"). El plan Pro sube de 1.500 a 2.000 consultas al mes (~US$20 de costo máximo): con 10 a 20 mensajes por pedido, 1.500 alcanzaban para 75 a 150 conversaciones y un mayorista se quedaba corto en temporada.

### Arreglos
- **La conversación ya no queda colgada a mitad del pedido (T-186).** En la prueba, con el jean y la entrega ya anotados, el asistente respondió "¡Muy bien! Ya casi terminamos su pedido" y no preguntó nada más: faltaba el nombre y el cliente no sabía qué escribir. Ahora, si el cliente ya venía pidiendo, al pedido le falta algo y la respuesta de la IA no pregunta nada, el sistema agrega la pregunta de lo que falta (talla, entrega, dirección o nombre), con los datos reales del pedido.

## [1.25.4] — 2026-12-03

### Arreglos
- **El asistente ya no pierde el nombre que el cliente le da (T-185).** En la prueba, el asistente pidió el nombre, el cliente contestó "Valero" y la IA no lo guardó: le pareció un apellido y pidió "su nombre real"; después del "Sí" volvió a preguntar "¿A nombre de quién va el pedido?". Ahora la IA tiene la instrucción de tomar como nombre lo que el cliente conteste a esa pregunta (aunque parezca apellido o apodo), y si aun así no lo guarda, el sistema lo guarda: si el asistente acababa de pedir el nombre y la respuesta es claramente un nombre (de 1 a 4 palabras, solo letras, no un "sí" ni un saludo). Además, con productos en el carrito ya no se pega la lista de categorías debajo de una respuesta del pedido.

## [1.25.3] — 2026-12-03

### Arreglos
- **Ya no sale "Lo que manejamos: Jeans>Skinny…" debajo de una respuesta que no lo pedía (T-184).** En la prueba, el cliente escribió "Perdón, me equivoqué, quiero 3 de la talla 10": la IA lo entendió y lo anotó, pero como "perdón" y "equivoqué" no son productos, el sistema creyó que buscaba algo que no hay y agregó la lista de categorías, escrita tal cual venía del archivo ("Jeans>Skinny, Jeans>Recto…"). Ahora las categorías se agregan solo cuando la IA no entendió el mensaje como parte del pedido, y se escriben agrupadas: "Jeans (skinny, recto y bota campana) y Shorts (short)".

### Nuevo
- **Tope mensual de consultas a la IA por plan (T-147).** Para pasar a la IA paga sin perder margen: Plus (el plan de $79.900) trae 500 consultas al mes (~US$5 con Gemini 3.6 Flash); Pro 1.500 y Premium 4.000, provisionales. Al llegar al tope el asistente sigue atendiendo con el motor guiado, sin IA, hasta el mes siguiente. La dueña ve un aviso en el portal desde el 80 % y el admin ve "IA (mes)" en Back office → Negocios. La demo pública también tiene tope. Paso a paso para activar la IA paga en `docs/22-ia-paga.md`.

## [1.25.2] — 2026-12-03

### Arreglos
- **"Quiero ver los rectos" muestra los rectos, y el asistente atiende con el estilo que pidió la dueña (T-183).** En la prueba, el cliente pidió ver los jeans rectos y la IA preguntó de una vez talla y cantidad, sin mostrar ningún producto (la búsqueda sí los encontraba). Ahora, cuando el cliente quiere ver un estilo, categoría o color, la IA muestra hasta 8 opciones con referencia y precio, y pregunta talla y cantidad después de que elija. Y lo que la dueña escribe en "Información del negocio" sobre cómo atender ("sé cariñoso, con muchos stickers") se sigue en cada respuesta: manda sobre el tono elegido; los stickers se traducen a emojis porque el asistente no puede mandar stickers.

## [1.25.1] — 2026-12-03

### Arreglos
- **El catálogo en PDF no se repite, y el "desde" ya no dice $1 (T-182).** En la prueba, el PDF de 24 MB llegó dos veces seguidas: al "empecemos de nuevo" y un minuto después con "¿qué venden?". Ahora sale una sola vez por conversación; se repite solo si el cliente lo vuelve a pedir ("¿me pasas el catálogo?"). Y "Precios desde $ 1" salía por un producto cargado a $1: el "desde" ignora los precios que no llegan al 10 % del precio típico del catálogo.

## [1.25.0] — 2026-12-03

### Arreglos
- **"¿Qué venden?" en un catálogo grande muestra todo lo que maneja el negocio, y manda el PDF (T-181).** En la prueba con 136 jeans, el asistente volvió a saludar ("¡Hola! Vendemos jeans hermosos…") y mostró 5 skinny al azar, y el catálogo en PDF no llegó aunque estaba "al saludar". Ahora, con más de 8 productos, "¿qué venden?" se contesta con las categorías agrupadas ("• Jeans: skinny, recto y bota campana", "• Shorts", "• Overoles"…), el precio más bajo y la pregunta de qué estilo busca. El PDF sale también cuando el cliente pregunta qué venden, y al "empezar de nuevo" si la dueña lo tiene al saludar. "Empecemos de nuevo" (y "comencemos de nuevo") ahora reinicia la conversación como "empezar de nuevo".

## [1.24.0] — 2026-12-03

### Mejorado
- **Importar productos acepta el Excel tal cual (T-180).** Antes, al subir un .xlsx, la pantalla pedía abrirlo en Excel y guardarlo como CSV: una dueña lo intentó con su inventario y se encontró con instrucciones en vez de sus productos. Ahora el portal lee el Excel directamente (la primera hoja; si la tabla no empieza en la primera fila o columna, igual la encuentra) y sigue con la misma vista previa, el mismo reconocimiento de columnas y las mismas reglas que un CSV. Se lee en el navegador, sin librerías nuevas y sin subir el archivo a ningún lado. Solo el Excel antiguo (.xls) o un .ods piden guardarse como .xlsx.

## [1.23.0] — 2026-12-03

### Nuevo
- **Unidades por talla (T-179).** Un producto con un solo detalle (la talla) puede llevar las unidades de cada talla: el importador las toma del inventario de Tienda Nube (una fila por talla) y en el Catálogo se editan en "Unidades por talla" (0 = agotada; el total se calcula solo). Al confirmar un pedido se descuentan el total y la talla en un solo paso: si la talla no alcanza, no se descuenta nada y el cliente lee "se nos acabó el stock de: Jean recto (talla 6)", aunque el producto tenga unidades en otras tallas. Al rechazarse o vencer el pedido, las unidades vuelven a su talla. La IA ve las tallas agotadas y no las ofrece. El aviso de stock bajo a la dueña sigue siendo por producto (por talla avisaría en cada venta). Con talla Y color el stock sigue siendo por producto. Sin migración: cada talla es otra fila de la tabla de inventario.

## [1.22.0] — 2026-12-03

### Arreglos
- **El inventario de Tienda Nube con una fila por talla entra bien (T-178).** Con el inventario real de un mayorista de jeans (137 referencias, 829 tallas), 70 productos quedaban en $0 y sin unidades: el precio y el stock se tomaban solo de la primera talla, y Tienda Nube deja en 0 las tallas agotadas. Ahora el precio sale de las tallas que lo tienen, las unidades son la suma de todas las tallas, y un 0 de talla agotada ya no se avisa como "otro precio". Las columnas que el mayorista agrega a mano ("Precio al Mayor 1 (6 a 11 unidades)", "Precio al Mayor 2 (12 a más)") se reconocen solas si el negocio tiene esos escalones. Un producto sin precio ni unidades en ninguna talla entra como no disponible (la IA no lo ofrece a $0), y las filas con un error de Excel ("#N/A") se saltan con un aviso en vez de crear un producto llamado "#N/A". El stock sigue siendo por producto, no por talla.

## [1.21.0] — 2026-12-02

### Nuevo
- **Tasa del día (T-177).** En un negocio que no cobra en dólares pero acepta dólares, Configuración → Datos del negocio tiene "Tasa del día: 1 US$ = Bs. ___". Los productos con precio en dólares calculan solos su precio en la moneda principal (redondeado a la unidad): Netflix a US$ 10 con tasa 385 sale a Bs. 3.850, y si mañana la tasa es 400, todo pasa a Bs. 4.000 sin tocar producto por producto. En el Catálogo, ese precio aparece calculado y no se edita. La tasa la pone la dueña; el sistema nunca la busca. Los productos sin precio en dólares conservan su precio, el USDT conserva el suyo y un pedido confirmado no cambia con la tasa.

### Mejorado
- **Las monedas se eligen de una lista con buscador (T-176).** En Configuración → Datos del negocio, "Otras monedas que acepta" ya no son casillas: se escribe ("pesos", "dólares"), se elige de la lista y la moneda queda debajo como píldora, que se quita con la ✕. La lista está en el código y crece con cada país nuevo sin llenar la pantalla de casillas.

## [1.20.0] — 2026-12-02

### Arreglos
- **El sistema reconoce a la dueña aunque su número esté escrito con formato (T-173).** Antes comparaba el número de avisos letra por letra: si se guardó con espacios o con "+" y WhatsApp manda solo dígitos, el aviso le llegaba, pero al tocar "Aprobar" el sistema la atendía como a una clienta nueva ("¿qué servicio le gustaría llevar hoy?"). Pasó en una demo. Ahora compara solo los dígitos, acepta el número guardado sin el código del país, y el portal lo guarda limpio. La guía de la plantilla del aviso (docs/05) queda en usted ("Tiene un pedido nuevo… Toque Aprobar…").
- **"¿Qué venden?" muestra todo el catálogo chico (T-174).** En una demo, la IA nombró solo uno de los dos productos y el cliente tuvo que preguntar "¿no tienen más cosas?". Ahora, si el negocio tiene hasta 8 productos y la respuesta no los nombra a todos, va la lista completa con los precios en cada moneda ("1. Netflix · Bs. 3.850 · US$ 10").

### Mejorado
- **Totales ordenados por moneda (T-175).** El resumen del pedido ya no amontona el total en una línea ("Total: Bs. 3.850 · US$ 10 · 12 USDT · $ 1"): va una moneda por línea con su nombre ("• Bolívares: Bs. 3.850", "• Dólares: US$ 10", "• Pesos: $ 1 COP"). Y el aviso a la dueña, cuando el cliente pagó en pesos en un negocio de otra moneda, dice "$ 1 COP" en el pedido y en el comprobante, no un "$ 1" que parece un dólar.

## [1.19.1] — 2026-12-01

### Arreglos
- **Los pesos ya no se confunden con dólares (T-172).** En un negocio en bolívares con pesos como otra moneda, el precio en pesos salía "$ 1": la IA lo tomaba por dólares y le decía al cliente "no recibimos pesos", aunque la dueña los aceptaba y tenían precio. Ahora, cuando la moneda principal no es el peso, se escribe "$ 1 COP" en la lista y en el total, y la IA ve cada precio con el nombre de su moneda ("pesos colombianos", "dólares"). En un negocio en pesos no cambia nada.

## [1.19.0] — 2026-12-01

### Mejorado
- **La página de inicio sirve para cualquier país (T-170).** Ya no dice "Cúcuta" (hero, título, pie de página, login), y la pregunta de pagos es genérica: cada negocio registra sus propias cuentas y, si quiere, sus precios en otras monedas (T-171). Quien abre la página fuera de Colombia ve el precio en dólares ("Desde US$ 20 al mes"); en Colombia sigue en pesos. El país se toma de la zona horaria del navegador: sin servicios externos ni datos del visitante. Los documentos legales (privacidad y términos) no cambian.

## [1.18.0] — 2026-11-30

### Nuevo
- **Eliminar varios productos a la vez (T-146).** En el Catálogo, "Seleccionar" muestra casillas; "Seleccionar todos" respeta el buscador (con "short" escrito marca solo los shorts). La confirmación nombra los productos y, si se eliminan todos, pide escribir ELIMINAR. Se puede deshacer desde el Catálogo mientras no se vuelva a guardar. Con el catálogo vacío el asistente queda en pausa, no se puede activar y todas las pantallas del negocio lo avisan.
- **Cuatro rubros en vez de seis (T-145).** Belleza (junta Estética, Peluquería/Barbería y Masajes/Spa), Restaurante, Tienda / Mayorista (antes Ropa / Mayorista) y Servicios. Es la base para que el portal le hable a cada uno con su lenguaje. **Para aplicarlo en la base:** `pnpm rubros:unificar` (muestra qué haría) y luego `pnpm rubros:unificar --aplicar`; los negocios conservan su configuración, solo cambian de rubro. Después, `pnpm rubros:nuevos --aplicar` crea los que falten.

### Arreglos
- Las confirmaciones de eliminar (portal y back office) se abrían pegadas a la esquina de arriba a la izquierda; ahora salen centradas (T-146).

## [1.17.0] — 2026-11-29

### Nuevo
- **La dueña elige si sus productos se venden o se agendan (T-167).** En Configuración, la tarjeta "¿Sus productos se venden o se agendan?" cambia lo que hace el asistente: armar un pedido con su total o pedir fecha y hora. Antes solo se elegía en la plantilla del rubro desde el back office, y en la prueba un negocio de cuentas de streaming le preguntaba "¿qué fecha le queda bien?" a quien pedía una pantalla de Netflix. Al cambiarlo se aplica a todos los productos.
- **Datos que se piden después del pago (T-154).** En Configuración, la tarjeta "Datos que pide después del pago" deja escribir hasta 4 preguntas (por ejemplo "Envíeme el nombre para su perfil" y "Dígame un código de 4 números"). Cuando la dueña aprueba el pedido, el asistente hace la primera pregunta al final de la confirmación y las demás una por una. Un dato marcado "Solo un código de 4 números" se vuelve a pedir si no lo es. Al terminar, la dueña recibe por WhatsApp "📲 el pedido #12 de Carla mandó sus datos: Perfil: Carla · Código: 4821". Si el cliente no contesta en 48 horas, la conversación sigue normal. Requiere la migración `0037_datos_post_pago.sql`.

### Arreglos
- **Los mensajes ignorados dejan rastro y la base rechaza slugs inválidos (T-169).** Cuando el asistente no contesta a propósito (el número no está asignado a ningún negocio, o el asistente está en pausa), ahora queda una línea en los registros que dice por qué. Antes no quedaba nada y había que adivinar. Además, la base de datos rechaza un rubro o negocio con un slug que no sea minúsculas, números y guiones, aunque se edite a mano en Supabase: un rubro así llenaba los registros de avisos. Requiere la migración `0036_slug_valido.sql`.

## [1.16.0] — 2026-11-29

### Nuevo
- **El cliente paga en la moneda que quiera (T-164, T-166).** En un negocio que acepta varias monedas, el resumen del pedido trae el total en cada una ("Total: Bs. 3.850 · US$ 10 · 10 USDT") y, al confirmar, el cliente recibe todas las cuentas agrupadas por moneda, cada grupo con su total, para pagar como le quede mejor (cada cuenta tiene ahora el campo "Moneda que recibe" en Configuración; una cuenta sin moneda va en la principal). No se le pregunta en qué moneda va a pagar: la moneda sale de su comprobante, y el pedido pasa a esa moneda con los precios que puso la dueña, así el aviso y el portal muestran lo que de verdad pagó. Si el cliente la dice por su cuenta ("pago en dólares"), el resumen y las cuentas salen solo en esa. Solo se ofrecen las monedas en que todos los productos del pedido tienen precio; a domicilio con costo, solo la principal. Requiere la migración `0035_moneda_pago.sql`.
- **Comprobantes en dólares y USDT (T-165).** El lector de comprobantes ahora entiende pagos de Zelle (dólares) y Binance (USDT); antes, un comprobante en dólares no se podía leer y al cliente le llegaba "no pude leer bien el comprobante". En un negocio de varias monedas, la revisión compara contra el total en la moneda en que pagó el cliente; si paga en una que el pedido no admite (pesos en un negocio de bolívares y dólares), o el resto en otra moneda que el primer pago, la dueña recibe el aviso "El comprobante está en $ 50.000 y el pedido es en Bs. 3.850" y ese pago no se suma como abonado. Dólares y USDT cuentan como la misma moneda. Los montos con centavos se muestran con centavos (US$ 9,99).

## [1.15.0] — 2026-11-28

### Nuevo
- **Precios en otras monedas (T-163).** En Configuración → Datos del negocio, la dueña marca qué otras monedas acepta (pesos, bolívares, dólares o USDT), y en el Catálogo pone a cada producto su precio en esas monedas: el sistema nunca convierte. El asistente dice esos precios tal cual y la lista de productos los muestra al lado ("Bs. 3.850 · US$ 10 · 10 USDT"). El filtro de seguridad ahora también revisa montos en bolívares, dólares y USDT: un precio inventado en otra moneda se bloquea. Los precios al mayor quedan solo en la moneda principal.
- **Moneda del negocio (T-162).** Antes todos los negocios nacían en pesos colombianos y no había dónde cambiarlo. Ahora se elige pesos, bolívares o dólares al crear el negocio en el back office, y se puede cambiar después ahí o en Configuración → Datos del negocio. Cambiar la moneda no convierte los precios (el sistema nunca calcula tasas): la dueña los revisa en el Catálogo, y el portal se lo recuerda.

## [1.14.1] — 2026-11-28

### Arreglos
- **La respuesta a una foto dice qué referencia leyó (T-161).** Si la foto trae una referencia que no es del catálogo (en la prueba, "REF:0134" de un PDF de otra colección), el asistente respondía "No alcanzo a ver la referencia", con la referencia bien visible. Ahora dice "Veo la referencia 0134 en la imagen, pero no la encuentro en nuestro catálogo" y ofrece lo más parecido, o pide confirmar la referencia.

## [1.14.0] — 2026-11-28

### Nuevo
- **Precios al mayor en la carga masiva (T-144).** La plantilla trae una columna "Precio desde N" por escalón del negocio; en archivos propios se reconocen "Precio 6", "Mayor 12"… y se pueden emparejar a mano. La vista previa muestra los precios al mayor. Si el archivo no trae esas columnas, los precios al mayor ya cargados no se tocan.

## [1.13.1] — 2026-11-28

### Arreglos
- **Una foto ya no deja al cliente sin respuesta (T-160).** En la prueba con el catálogo de jeans, la IA leyó la marca de la etiqueta ("Carus"); como 113 de los 116 productos la nombran, la respuesta listaba 113 jeans, pasaba el máximo de 4.096 caracteres de WhatsApp y Meta la rechazaba entera: el cliente no recibía nada. Ahora una coincidencia que abarca casi todo el catálogo no cuenta y se ofrecen hasta 5 parecidos. Además, cualquier mensaje de más de 4.096 caracteres se manda en varias partes en vez de perderse.

## [1.13.0] — 2026-11-28

### Nuevo
- **Precios al mayor en el portal (T-143).** En Configuración, la tarjeta "Precios al mayor" prende la venta por cantidad y define los escalones (por defecto desde 6 y desde 12 unidades). En el Catálogo, cada producto tiene un precio por escalón; vacío = se cobra al detal.
- **Precios al mayor por cantidad (T-142, motor).** Cada producto puede tener precios por escalón (p. ej. de 6 a 11 y de 12 en adelante), iguales para todo el catálogo. Se cuentan las unidades de todo el pedido, de cualquier referencia; el resumen y el total los aplican solos y avisan "Precio al mayor". El asistente solo dice los precios al mayor a quien los pregunta. La dueña los podrá cargar desde el portal con T-143.

### Mejorado
- **Catálogo en PDF de hasta 30 MB (T-158).** Antes el tope era 10 MB y el catálogo de un mayorista (24 MB) no se podía subir. Ahora el PDF va directo del navegador al almacenamiento, sin pasar por el servidor. Por encima de 30 MB el portal no lo deja subir y explica cómo achicarlo; entre 10 y 30 MB lo sube pero avisa que a los clientes les tardará en descargar. Requiere la migración `0034_catalogo_30mb.sql`.
- **El catálogo en PDF se sube a Meta una sola vez (T-159).** Antes Meta podía descargar el PDF del almacenamiento en cada envío; con un catálogo pesado y "mandar al saludar", esa transferencia crece con cada cliente nuevo. Ahora se sube a WhatsApp una vez (se renueva cada 29 días) y se manda por su identificador. Si algo falla, se manda con el link como antes.

### Arreglos
- **Subir un catálogo en PDF muy pesado ya no rompe la pantalla (T-157).** Con un PDF de más de 11 MB (el catálogo de un mayorista con fotos de todos sus productos), la petición no llegaba al servidor y Configuración mostraba "Algo salió mal". Ahora el portal revisa el tamaño al elegir el archivo y, si pasa el máximo (el del PDF o los 2 MB del QR), dice cuánto pesa y cómo achicarlo, sin enviarlo.

## [1.12.0] — 2026-11-27

### Nuevo
- Rubro base "Servicios" (T-141): para técnicos, asesorías, reparaciones o clases que agendan con cita. Aparece en la lista de tipos de negocio después de correr `pnpm rubros:nuevos --aplicar` contra Supabase.

### Mejorado
- **Reconoce capturas del catálogo (T-156).** Si el cliente le toma captura al catálogo y pregunta "¿tienes este?", el asistente lee la referencia de la imagen ("REF 1167", "B203") y responde con ese producto, su precio y lo que falta para pedirlo ("¿cuántas unidades y en qué talla y color?"). Si la captura muestra varios productos, los lista y pregunta cuál. Si no se ve la referencia, ofrece hasta 5 parecidos (por corte, color y detalles) y pide confirmar: nunca da uno por hecho. Los precios, la fecha y la hora de la captura no se confunden con referencias. La IA solo lee la imagen y el catálogo lo cruza el código, así que el costo por foto no cambia con el tamaño del catálogo. Los negocios sin referencias (repuestos, farmacia) responden igual que antes.

## [1.11.0] — 2026-11-27

### Nuevo
- **El cliente puede pedir hablar con una persona (T-155).** Si escribe "quiero hablar con una persona", "con un asesor", "con la dueña" o "no quiero hablar con un bot", el asistente le responde que en breve le escribe alguien, le avisa a la dueña por WhatsApp con el link para escribirle, y deja de responder **solo en esa conversación** por 12 horas o hasta que la dueña lo reactive. En Conversaciones del portal ya funciona el botón **Tomar chat** (y **Reactivar asistente**), y el pedido aparece primero en "Le toca a usted". Mientras la dueña atiende, no salen seguimientos automáticos. Requiere la migración `0033_atencion_humana.sql`.
- Mensajes de las acciones en `src/textos/es.json` (T-139): los avisos de éxito y error que muestran el portal, el back office, el login y la contraseña al guardar, y los de las validaciones de formularios. Lo que se ve no cambia.
- Últimos textos sueltos en `src/textos/es.json` (T-138): los botones y mensajes de WhatsApp de la landing, los encabezados de la tabla de la demo, el error del chat de la demo, los nombres por defecto ("Sin nombre", "Negocio") y los títulos de pestaña de Admin y Portal. Lo que se ve no cambia.
- Textos de las páginas legales en `src/textos/es.json` (T-137): privacidad, términos, eliminar mis datos y el bloque del responsable. Los datos de contacto siguen en `src/lib/legal.ts`. Lo que se ve no cambia.
- Textos de la landing en `src/textos/es.json` (T-136): todas sus secciones, las conversaciones de ejemplo, la imagen para compartir y el título y la descripción del sitio. Lo que se ve no cambia.
- Textos de login, recuperar y definir contraseña, la demo, las pantallas de error y los componentes comunes (guardar, eliminar, tabla vacía) en `src/textos/es.json` (T-135). Lo que se ve no cambia.
- Textos de Citas y Pedidos en `src/textos/es.json` (T-133): el editor de Citas (servicios, modalidad de entrega, horarios, reservas, vista previa) y el panel de Pedidos. Lo que se ve no cambia.
- Textos del back office en `src/textos/es.json` (T-134): menú, negocios, usuarios, rubros, asignaciones, leads, el formulario de configuración y los títulos de pestaña. Lo que se ve no cambia.
- Textos del Catálogo en `src/textos/es.json` (T-132): el editor del Catálogo, Importar productos y las etiquetas que cambian según el rubro (Menú/Servicios/Catálogo). Lo que se ve no cambia.
- Textos del portal en `src/textos/es.json` (T-131): Inicio, Mis negocios, Conversaciones, Respuestas, "Le toca a usted" y los títulos de las pestañas. Lo que se ve no cambia.

### Mejorado
- **A qué cuenta llegó el pago (T-153).** Un negocio con varias cuentas (por ejemplo Banco de Venezuela, Provincial, Banesco y Pago Móvil) ve en el aviso del comprobante "🏦 Llegó a: Banesco · Luis Rojas (…1234)". La IA lee los datos de destino de la captura (número de cuenta aunque venga con asteriscos, celular, cédula, banco que recibe) y el sistema los compara con las cuentas cargadas; si no alcanza a saberlo, se lo dice para que revise. Un número de cuenta de destino que no es de ninguna de sus cuentas dispara la alerta "destino no coincide". Nuevo tipo de cuenta "Pago Móvil (Venezuela)", y los precios en bolívares se escriben "Bs. 3.850".
- **Lista corta de productos en WhatsApp (T-152).** Cuando el asistente ofrece varias opciones, el sistema arma una lista numerada, una línea por producto ("1. B1167 · Skinny 2 pinzas moldeador azul claro · $ 129.900"), en vez del párrafo largo que escribía la IA. El precio sale del catálogo y el nombre se acorta quitando lo que se repite en casi todos los productos ("dama jean stretch tiro alto… tono"), sin perder lo que distingue a cada uno ("tiro medio", "jean rígido"). Hasta 8 opciones.
- **Lo que no está en el catálogo (T-152).** Si el cliente pide algo que no hay (en la prueba, "chaquetas"), el asistente ya no le ofrece un producto que no pidió: le muestra las categorías que maneja el negocio.


## [1.10.0] — 2026-11-26

### Nuevo
- Textos de pantalla en un solo archivo (T-130): `src/textos/es.json` reúne los textos del menú del portal y de Configuración (las demás pantallas se pasan en las próximas tareas). Lo que se ve no cambia, salvo el grupo del menú "Gestión del bot", que ahora dice "Gestión del asistente".
- Planes Plus, Pro y Premium (T-127): cada negocio tiene su plan en una columna propia (migración `0032_planes.sql`), que solo el admin puede cambiar desde el back office; todos empiezan en Plus. Todavía no limitan ninguna función: queda la base para asignarlas (`src/core/planes.ts`).

### Arreglos
- "Asistente virtual" en vez de "bot" (T-129): el portal, el back office, la demo y la landing hablan del asistente ("Asistente activo", "Nombre del asistente", "El asistente virtual"…). No cambia nada del código interno ni de lo que responde el asistente.
- Configuración (T-128): se esconde la tarjeta "Pagos con Wompi" mientras no se use. Las llaves guardadas no se borran y se puede volver a mostrar cambiando `MOSTRAR_WOMPI` en `src/config/portal-scope.ts`.

## [1.9.0] — 2026-11-26

### Nuevo
- Ventas del día y resumen al cierre (T-151): el Inicio y el Resumen de cada negocio muestran «Vendido hoy» contando solo los pedidos aprobados, listos o entregados (antes sumaba también los que esperaban respuesta), con lo más pedido y cuántos faltan por aprobar. Si la dueña lo enciende en Configuración → Notificaciones, al cierre de su horario le llega por WhatsApp el resumen del día (una vez por día, nunca en días sin pedidos). Requiere la migración `0028_resumenes_diarios.sql`; con la plantilla `WHATSAPP_TEMPLATE_RESUMEN` llega aunque no haya escrito en 24 h.
- El «hoy» del portal ahora es el día de Colombia: antes empezaba a las 7 p. m. del día anterior (hora del servidor).
- Menú con muchos productos (T-150): la lista tiene su propio scroll (barra en el morado de Aurela) y el editor queda siempre debajo, a la vista; al tocar un producto la página baja sola hasta él. Cada fila muestra la referencia ("B536 · Overol Mono · $143.000"), el buscador también encuentra por referencia y arriba se ve cuántos productos hay.

## [1.8.1] — 2026-11-26

### Arreglos
- El asistente tampoco dice «se lo reservamos», «le apartamos» ni «le estaremos esperando» antes de que el cliente confirme (T-115b).
- Nunca escribe «don/doña» ni «señor(a)» adivinando el género: llama al cliente solo por su nombre.
- Una pregunta a la vez: si el asistente iba a preguntar algo más junto al resumen del pedido, sale solo el resumen con «¿Confirma su pedido?».
- Botones de guardar (T-126): en el portal y el back office, "Guardar cambios" y los botones de los formularios (Guardar conexión, Guardar credenciales, Subir QR, Guardar catálogo…) quedan a la derecha del recuadro. En el celular el "Guardar cambios" sigue ocupando todo el ancho.
- Portal (T-125): se quita la campana de notificaciones de arriba a la derecha. Tenía un punto naranja fijo y no abría nada, así que parecía que había avisos sin leer.

## [1.8.0] — 2026-11-25

### Nuevo
- Pantalla «Importar productos» (T-117): desde Menú → Importar, la dueña sube la exportación de Tienda Nube, la plantilla de Aurela (descargable ahí mismo) o su propio CSV (con emparejamiento de columnas). Ve una vista previa (nuevos, actualizados, sin cambios y filas con error) antes de guardar, elige si usar el precio promocional, y puede deshacer la última importación.
- Importador de productos en el core (T-116): lee CSV de Excel o de Tienda Nube (formato reconocido solo), junta las filas de cada talla en un producto, actualiza por referencia sin duplicar, informa errores por número de fila y nunca carga columnas no mapeadas (como el Costo). La pantalla para usarlo llega en la T-117.
- Buscador de productos antes de la IA para catálogos grandes (T-118): con más de 40 productos, el asistente ya no recibe el catálogo entero en cada mensaje sino solo lo que coincide con lo que pidió el cliente (por referencia, categoría, color o palabras), más su carrito y lo que acaba de mostrarle, y la lista de categorías. Con los 116 jeans del primer mayorista, cada mensaje baja de ~23.000 a 2.200–3.600 tokens. Si no encuentra nada, el asistente no niega que exista: pide la referencia o la categoría, y la búsqueda queda en el registro.

## [1.7.4] — 2026-11-24

### Arreglos
- El bot ya no dice «su pedido está listo para recoger» (ni «ya quedó confirmado», «va en camino») antes de que el cliente confirme (T-115): ese texto se descarta y se muestra el resumen con «¿Confirma su pedido?».

## [1.7.3] — 2026-11-24

### Cambiado
- Probar el seguimiento con un cliente (T-114, temporal para las demostraciones): «Enviarme una prueba» se reemplaza por «Enviar ahora», que le manda ya el primer mensaje a un cliente con un pedido a medias de las últimas 24 h (con el texto del cuadro), queda en su conversación y el automático no lo repite.
- El pedido en el mensaje de seguimiento se agrupa por producto: «Jean Ref 102 (2 en Talla 30 y 1 en Talla 32)» en vez de repetir el nombre en cada línea.

## [1.7.2] — 2026-11-24

### Nuevo
- Tiempos del seguimiento automático (T-113): la dueña elige en Configuración cuándo sale el primer mensaje (30 min, 1, 2 o 4 horas) y el segundo (8, 12, 20 o 23 horas, o ninguno), y qué días no se escribe. Todo dentro de la ventana gratis de 24 h de WhatsApp; sin elegir nada sigue igual (2 h y 20 h).

## [1.7.1] — 2026-11-24

### Nuevo
- Probar el seguimiento automático (T-112): botón «Enviarme una prueba» en Configuración que manda ya el primer mensaje al WhatsApp de Notificaciones de la dueña (con su pedido a medias o uno de ejemplo), sin esperar 2 horas ni escribirle a un cliente.

## [1.7.0] — 2026-11-24

### Nuevo
- Referencias y tallas según el rubro (T-110): el restaurante y los rubros de citas ya no ven «Referencia» ni «Detalles del producto» en el menú; el rubro nuevo **Ropa / Mayorista** los trae encendidos, y la dueña puede activarlos en Configuración → «Referencias, tallas y colores». Un producto que ya tenía tallas o referencia las conserva. Para crear el rubro en la base: `pnpm rubros:nuevos --aplicar`.
- Editar los detalles de un producto (T-124): cada talla, color o estilo agregado tiene un lápiz que carga sus opciones en el formulario para cambiarlas y guardarlas con ✓ (o cancelar).

### Arreglos
- Seguimiento automático (T-111): encenderlo en Configuración ahora sí se guarda; antes el portal decía "guardada" pero el cambio se descartaba.
- Pedido con talla y color (T-109): si el cliente dice "y 1 de la 32" sin color, el bot ya no copia el color de la línea anterior; pregunta solo el color que falta.
- Selects del portal y del back office (T-124): flecha propia y borde suave al pasar el mouse, en vez de la flecha del sistema con el cuadro azul de Windows.

## [1.6.0] — 2026-11-23

### Nuevo
- Inicio del portal (T-140): al iniciar sesión, la dueña ve primero "Le toca a usted", con los pendientes de todos sus negocios (comprobantes que no cuadran, pedidos por aprobar y devoluciones), cada uno con su botón para resolverlo. Debajo, el resumen del día (mensajes, pedidos con el total vendido, cosas por revisar) y tarjetas de negocio con sus cifras de hoy y el último mensaje de un cliente. Con un solo negocio se entra directo a su Resumen, que muestra los mismos pendientes arriba.

## [1.5.2] — 2026-11-23

### Arreglos
- Webhook de Instagram (T-108): registra qué pasó con cada comentario (sin palabra clave, propio, en hilo, ya respondido, DM enviado) y la forma de los avisos que no reconoce, sin datos personales, para diagnosticar.

## [1.5.1] — 2026-11-22

### Arreglos
- Webhook de Instagram (T-108): acepta la firma de Meta con la clave de Instagram o con la clave general de la app (en la primera prueba real Meta firmó con la que no esperábamos) y tolera espacios al pegar la clave.

## [1.5.0] — 2026-11-22

### Nuevo
- Detalles del producto (T-123): en el Catálogo, "Detalles del producto" permite agregar talla, color y estilo a la vez (un selector, las opciones y el botón +), con la lista de lo agregado debajo. El bot pregunta cada detalle, anota la combinación ("Talla 30, Color Blanco") y, si el cliente dice solo la talla, le pide solo el color. Los productos que ya tenían tallas siguen funcionando igual.

## [1.4.0] — 2026-11-22

### Nuevo
- Comentario → DM en el Instagram de Aurela (T-108): quien comenta ALMUERZO o CITA en un Reel recibe un DM con el enlace a soyaurela.com y una respuesta pública "¡Le escribí por DM!". Un DM por persona cada 24 h, nunca a la propia cuenta ni dentro de hilos. Webhook nuevo `/api/webhook/instagram` con firma obligatoria. Configuración en `docs/21-instagram.md`.

### Arreglos
- Manito al pasar el mouse (T-122): botones, interruptores, casillas, selectores y el botón de subir archivo muestran la mano en vez de la flecha, para que se note qué se puede tocar; lo deshabilitado muestra que no se puede usar.

## [1.3.1] — 2026-11-22

### Arreglos
- Menú/Catálogo del portal (T-107): el bloque de tallas u opciones de un producto se veía mal (el campo de las opciones quedaba como un cuadrito donde no se leía lo escrito). Ahora es un bloque a lo ancho con "¿Qué elige el cliente?" y "Opciones disponibles", y muestra la pregunta que va a hacer el bot.

## [1.3.0] — 2026-11-22

### Nuevo
- Seguimiento automático de pedidos a medias (T-106): si un cliente deja un pedido sin cerrar, el bot le escribe para retomarlo a las 2 horas y, si sigue sin responder, al día siguiente. Nunca más de dos veces por silencio, solo en el horario del negocio (o de 8 a. m. a 8 p. m.), solo dentro de las 24 h gratis de WhatsApp y nunca a quien pidió "no me escriban". Se enciende en Configuración, con los dos mensajes editables. Necesita la migración `0027` y un cron en el VPS (`docs/19-vps.md`).
- Cambios a un producto (T-105): el cliente puede pedir "sin arroz" o "sin salsa" y el bot lo anota en esa línea del pedido; la dueña lo ve en el resumen, en el aviso y resaltado en el panel. No cambia el precio. Si pide agregar algo ("doble queso"), se anota y se le avisa que el negocio confirma si tiene costo. Se puede apagar en Configuración → "Aceptar cambios en los productos".
- Referencias y tallas en los productos (T-104): en el catálogo cada producto puede tener una referencia ("102") y opciones con el nombre que elija el negocio (tallas, colores, tamaños). El bot pregunta la talla antes de cerrar el pedido, entiende "6 de la 30 y 6 de la 32", no acepta una talla que no existe y reconoce "mándeme la 102". La talla aparece en el resumen, en el aviso a la dueña y en el panel de pedidos; el inventario suma las tallas del mismo producto.
- Catálogo en PDF (T-121): en Configuración la dueña sube el PDF de su catálogo (hasta 10 MB), elige el nombre que ve el cliente y si se envía al saludar. El bot lo manda por WhatsApp como documento al saludar (si está activado) o cuando el cliente pide "el catálogo". El PDF queda público. Requiere la migración `0031_catalogos_pdf.sql`.
- De qué anuncio viene cada cliente (T-120): cuando alguien escribe desde un anuncio o publicación de Facebook/Instagram (Click-to-WhatsApp), el bot lo guarda en el lead la primera vez, la IA lo tiene como contexto, el aviso a la dueña y el panel de pedidos dicen "Llegó por: anuncio «…»" y el Inicio del portal cuenta clientes por anuncio. Requiere la migración `0030_leads_origen.sql`.
- Respaldo diario de la base desde el VPS (T-101): `deploy/respaldo-db.sh` saca una copia con `pg_dump` cada noche y guarda las últimas 14. El despliegue copia el script; la configuración (una sola vez) está en `docs/19-vps.md`.

### Arreglos
- `/api/health` responde 503 si en producción faltan las variables de Supabase (T-100): antes respondía 200 con "sin configurar" mientras la app guardaba en un archivo que se borra en cada despliegue, y el monitor no avisaba.

## [1.2.0] — 2026-11-18

### Seguridad
- Límite de mensajes por número (T-99): si un mismo contacto manda más de 15 mensajes en un minuto o 120 en una hora, se le avisa una vez que espere y no se gasta IA en el resto hasta que baje el ritmo. La dueña no tiene límite.
- Defensa contra inyección de prompt (T-98): antes de mandarle al cliente lo que escribió la IA, se revisa que no prometa precios, descuentos o regalos que el negocio no tiene ni deje ver sus instrucciones; si pasa, se manda una respuesta segura. En el modo guiado, la versión reformulada por la IA solo se usa si no cambia montos ni números de cuenta. Los prompts del agente, de comprobantes y de fotos tratan lo que manda el cliente como datos, nunca como órdenes. Batería de ataques en `src/core/ai/inyeccion.test.ts`.
- Cabeceras de seguridad en todo el sitio (T-97): ninguna otra página puede mostrar la app dentro de un marco, HTTPS obligatorio, sin adivinar tipos de archivo, sin filtrar rutas al salir, cámara/micrófono/ubicación apagados y sin anunciar la versión de Next.

## [1.1.1] — 2026-11-16

### Arreglos
- Landing: la línea de escaneo del comprobante se dibuja como un escáner (estela suave, línea corta y la etiqueta "Revisando…"), pasa por detrás del texto y solo se muestra en escritorio; en el celular parecía una raya de error. Los checks de cada dato siguen apareciendo en los dos.

## [1.1.0] — 2026-11-15

### Nuevo
- Marca Aurela: el producto pasa a llamarse Aurela en toda la app (landing, login, portal,
  back office, páginas legales, SEO y mensajes del bot), con paleta ciruela y oro, logo de la
  burbuja con corona y favicons nuevos.
- Landing de venta en la portada (T-80 a T-87): qué hace Aurela, cómo funciona, para qué
  negocios, instalación, precio (desde $79.900 al mes, instalación gratis, 14 días de prueba,
  sin permanencia) y preguntas frecuentes. La sección "Quién está detrás" solo aparece cuando
  se configuran el nombre y la foto del responsable.
- Animaciones de la landing (T-91 a T-95), solo con CSS y quietas con "reducir movimiento":
  - el teléfono del hero cuenta un pedido con final feliz (nota de voz, resumen, comprobante,
    "Pago verificado", la dueña aprueba y el cliente recibe su código de retiro);
  - una línea de escaneo recorre el comprobante de ejemplo y marca cada dato (la fecha, en
    ámbar: "Hace 12 días");
  - "Así funciona" se llena al bajar y cada paso se enciende;
  - el precio es un ticket "Su cuenta" que se imprime línea por línea;
  - talones del pedido #128 entre secciones.
- SEO (T-89): título "Aurela · Pedidos, citas y pagos por WhatsApp en Cúcuta", imagen para
  redes generada con código y datos estructurados con la oferta en COP.

### Cambios
- El bot y todas las pantallas le hablan de usted al cliente y a la dueña, en español de
  Colombia (T-78, T-79). `pnpm quitar:voseo --aplicar` corrige lo que ya está guardado en la
  base: correrlo el día de esta release.
- Cada botón de WhatsApp de la landing dice qué va a pasar ("Probarlo en mi negocio", "Pedir
  instalación gratis"…); solo la barra fija del celular dice "Escríbanos por WhatsApp".
- Los chats de ejemplo muestran todas las respuestas reales del bot, sin saltos ni notas de
  "conversación de ejemplo".

### Arreglos
- Citas (T-88): "Corte caballero" ya no agenda "Corte dama" cuando dos servicios comparten una
  palabra clave; la hora del primer mensaje ("¿tiene turno hoy a las 5?") se recuerda; y
  "p. m." llega bien a la confirmación.
- Login: "Volver al inicio" y el logo llevan a la página principal (antes solo se podía volver
  con el botón atrás del navegador).
- Páginas legales: el contacto del responsable muestra un solo teléfono.

## [1.0.2] — 2026-11-15

### Cambios
- Dominio propio (T-96): la app responde en `soyaurela.com`, y `www.soyaurela.com` lleva
  ahí. Durante el cambio también sigue respondiendo en la dirección anterior
  (`DOMINIO_ANTERIOR`), para que el webhook de Meta y los links de Supabase no se corten.

### Arreglos
- Las fuentes (Plus Jakarta Sans y Sora) quedan dentro del proyecto (T-77): el build ya no
  las descarga de Google, que empezó a responder en un formato que tumbaba el build.
- Panel de pedidos (T-76): se refresca al volver a la pestaña, al reconectarse y cada
  30 s mientras está a la vista; antes una devolución podía no aparecer hasta recargar.
- Traefik pasa de v3.1 a v3.6 (T-75): con Docker 29 la v3.1 no veía la app y no sacaba
  el certificado HTTPS.

## [1.0.1] — 2026-11-09

### Operación
- Despliegue automático (T-74): al publicar una release, GitHub Actions construye la
  imagen, la manda al VPS y la levanta; también se puede desplegar a mano una versión
  anterior. El servidor ya no compila (1 GB de RAM alcanza).

## [1.0.0] — 2026-11-08

Primera versión de producción: el circuito completo de un pedido por WhatsApp, probado
de punta a punta con un negocio real (Sabores del Sur, Cúcuta).

### El bot por WhatsApp
- Agente con IA (Gemini, con respaldo en Groq) sobre un motor determinista: entiende
  lenguaje natural, pero el pedido siempre pasa por un resumen con total que el cliente
  confirma.
- Pedidos de varios productos con stock atómico, domicilio con costo configurable o
  recoger en el local, y código de retiro al aprobar.
- Citas y reservas para negocios de servicios.
- Notas de voz: el cliente puede pedir por audio (T-46).
- Datos de pago: varias cuentas y QR que el bot le manda al cliente (T-45).

### Pagos y fraude
- Lectura del comprobante con IA y señales de riesgo: monto distinto, cuenta que no es
  del negocio, referencia repetida, fecha vieja o futura, ráfaga.
- La dueña aprueba o rechaza cada pedido con botones de WhatsApp (plantilla de Meta
  cuando su ventana de 24 h está cerrada).
- Pagó de menos: "Pedir el resto" y suma de comprobantes (T-66).
- Devoluciones: el bot pide la cuenta al cliente y el panel lleva la cuenta (T-67).
- Wompi como pasarela opcional.

### Portal de la dueña
- Catálogo, horarios, respuestas, configuración y conversaciones.
- Panel de pedidos en vivo: por verificar, en preparación, listo, entregado; foto del
  comprobante y señales; sección de devoluciones.
- Invitación por correo, "olvidé mi contraseña" y asistente de primer ingreso.
- Revisado en celular a 320 px (T-73); más rápido (T-69).

### Back office
- Negocios, rubros, usuarios y asignaciones; medidores de uso de IA y de WhatsApp.

### Sitio público
- Landing, demo, login con marca (T-68), favicon e imagen para compartir (T-71),
  páginas de error en español (T-72).
- Política de privacidad, términos y borrado de datos (T-70).

### Operación
- Imagen Docker y despliegue en VPS con Traefik y HTTPS automático (T-61).
- `/api/health` para el monitor de caídas (T-65).

[1.0.1]: https://github.com/daniell41-dev/client-automation-bot/releases/tag/v1.0.1
[1.0.0]: https://github.com/daniell41-dev/client-automation-bot/releases/tag/v1.0.0
