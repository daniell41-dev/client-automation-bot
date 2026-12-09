# Plan de rediseño del asistente virtual (dic-2026)

Después de la demo con el mayorista de jeans, los socios decidieron rehacer **cómo conversa**
el asistente, no el producto. Este archivo es el contrato de trabajo de ese rediseño: qué se
hace, en qué orden y con qué criterio se decide si seguir.

> **Si eres un agente leyendo esto desde otra sesión:** lee primero `AGENTS.md` (las 7 reglas
> del repo). Toma las tareas en el orden de abajo, una rama y un PR por tarea. La columna
> "Esfuerzo" indica las tareas de diseño que no deben hacerse con prisa: si tu sesión corre
> con esfuerzo bajo o medio y la tarea dice **alto**, avísale a quien te pidió el trabajo
> antes de empezar.

---

## 1. Por qué

En la demo el asistente falló en 4 momentos graves. Solo uno fue culpa de la IA; los otros
tres los causó código escrito encima de ella:

| Falla | Causa |
|---|---|
| Anotó una talla 6 que no había | En el Catálogo la casilla estaba vacía y, por diseño (T-179), vacío = "sin límite propio". El sistema le dijo a la IA que había |
| Afirmó un tipo de tela que nadie cargó | La IA adivinó: "nunca inventes" es una frase entre decenas de reglas y no tiene una salida definida para "no sé" |
| "Basado en esta referencia R0002 qué tipo de tela tiene" → resumen del catálogo + PDF otra vez | `preguntaQueVenden` toma cualquier "qué… tiene" como "¿qué venden?" y **reemplaza** la respuesta de la IA (`agent.ts`, T-181) |
| La R0002 entró al carrito sin pedirla | La red de T-54 agrega al carrito todo producto nombrado en un mensaje sin "?" |
| "¿Qué tallas tienen?" → el catálogo otra vez | La misma regla de `preguntaQueVenden` |

El problema de fondo: `src/core/ai/agent.ts` acumula reglas de 25 tareas. Cada prueba que
fallaba se arregló con otra regla de palabras clave o una "red de seguridad" que corrige,
reemplaza o completa lo que dice la IA; cada parche arregló su caso y rompió otro. Y las
pruebas automáticas usan una IA simulada, así que pasaban todas mientras el asistente
fallaba frente al cliente.

## 2. Lo que enseñan las conversaciones reales

Base: dos chats exportados de la tienda (una clienta al detal y una mayorista). **Los chats
no están en el repo** (tienen datos personales); los casos del examen usan nombres y datos
inventados.

- El cliente llega de un anuncio con algo en mente ("las bermudas") y escribe como habla:
  "cuanto cuestan asen domicilios", "Cual es el presio", "Pf asta q talla viene", "Catálogo xf".
- Elige **por foto y color**, no por referencia ("talla 12 color azul hielo", respondiendo a una foto).
- Quiere que le respondan **solo lo que preguntó**: cuando la asesora le ofreció otro producto,
  la clienta se molestó ("yo le estoy ablando es de las bermudas no de blullines").
- Da todos sus datos en un solo mensaje, a veces días después.
- Paga contraentrega, anticipado, Addi o Sistecrédito; el envío es nacional y lo cotiza la tienda.
- Al por mayor se negocia el descuento.
- Responder a mano tarda horas: el valor del asistente es responder al instante.

## 3. Principios

**La IA decide qué decir; el código garantiza que los datos sean correctos.**

1. **Sin reglas de palabras clave sobre la respuesta.** Lo que escribe la IA es lo que le llega
   al cliente. El código solo escribe lo que tiene que ser exacto: el resumen con el total, los
   datos de pago y la confirmación.
2. **Hablar de un producto no es pedirlo.** El carrito cambia solo con una acción explícita
   ("agregar", "cambiar cantidad", "quitar"). Si hay duda, la IA pregunta.
3. **Datos consultados, no recordados.** La IA consulta el producto en el momento (precio,
   unidades por talla, color, descripción, foto). Lo que la consulta no devuelve no existe.
4. **"No sé" es válido.** Si falta un dato: "no tengo ese dato, se lo consulto a la tienda" +
   aviso a la dueña + la pregunta queda en el portal para cargar el dato una vez.
5. **Stock sin ambigüedad.** Con unidades por talla, una casilla vacía cuenta como 0.
6. **Instrucciones cortas**; lo propio de cada negocio (trato, pagos, cierre) en su configuración.
7. **Pedirle ayuda a la tienda según lo que necesita la conversación, no según el tema**
   (T-216; antes: "pasar a una persona ante descuentos, quejas…", que en la prueba pausó un
   pedido de descuento sin dar el precio al mayor). Primero se responde con los datos que hay
   (el precio al mayor es un dato). Si falta un dato o una decisión de la dueña y la venta puede
   seguir, se **consulta** y el asistente sigue atendiendo. Solo si la conversación necesita
   que una persona la tome (pide hablar con alguien, un reclamo, molestia que el asistente no
   puede resolver) se **pasa a una persona** y el asistente se pausa. Lo que dice el asistente
   coincide con lo que hizo.
8. **Medir antes de publicar.** Ninguna versión sale sin aprobar el examen con la IA real.

## 4. Tareas

Una rama y un PR por tarea, en este orden. Mientras la fase 1 no apruebe el examen, no se le
muestra el asistente a ningún cliente nuevo.

| Tarea | Qué es | Fase | Esfuerzo | Depende de |
|---|---|---|---|---|
| **T-193** | Examen: casos reales (las fallas de la demo, chats anonimizados, mensajes con faltas, de mal genio, varias preguntas, cierre) corridos contra la IA real con un comando, con reporte por caso | 0 | **alto** | — |
| **T-194** | Registrar en producción tokens y costo de cada respuesta de IA | 0 | medio | — |
| **T-195** | Correr el examen sobre la versión actual y anotar el punto de partida | 0 | **alto** | T-193 |
| **T-196** | Quitar las reglas que reemplazan o completan la respuesta (resumen por `preguntaQueVenden`, categorías añadidas, pregunta añadida, PDF por "¿qué venden?") | 1 | medio | T-195 |
| **T-197** | Carrito solo con acciones explícitas: fuera el agregado de T-51/T-54 | 1 | medio | T-195 |
| **T-198** | Consulta de producto en el momento. El buscador, las tallas resueltas (T-213), el color y la foto (T-203) ya daban datos frescos; faltaba el stock real: la IA veía las unidades que escribió la dueña, no las que quedan después de las ventas. Ahora, antes de cada respuesta, se le pasan las que quedan (`conStockReal`, en tandas de 150 claves; si el inventario falla, ve el Catálogo). Examen `sint-talla-vendida`: sin 0/5, con 5/5 | 1 | **alto** | T-195 |
| **T-199** | Acción "consultar con la tienda": aviso a la dueña + preguntas sin respuesta en el portal | 1 | medio | T-198 |
| **T-200** | Instrucciones nuevas y cortas en lugar de las de `agent-prompt.ts` | 1 | **alto** | T-196, T-197, T-198 |
| **T-201** | Unidades por talla: casilla vacía = 0, con el texto del portal ajustado | 1 | medio | — |
| **T-202** | Pasar a una persona: pausa por conversación + aviso a la dueña | 1 | medio | — |
| **T-203** | Foto y color por producto, en 4 partes. **Parte 1 (color):** campo "Color" en el Catálogo, como lo dicen las clientas ("Azul hielo (azul claro, celeste)"); el buscador lo pesa como el nombre y la IA lo ve en la ficha. Sirve cuando una categoría tiene muchos productos y el buscador solo muestra 12 (con 3 bermudas, la IA ya acertaba sin él: 5/5 con y sin). **Parte 2 (fotos):** "Subir foto" en el Catálogo; el navegador la reduce (1080 px, JPEG ~150 KB) y la sube directo al bucket público `productos` (migración 0038, tope 1 MB) con un permiso firmado para una ruta del negocio; en el config queda solo el link (`foto`, Zod: https). **Parte 3 (mandar la foto):** la IA ve "[CON FOTO]" (nunca el link) y declara `mostrar_foto`; el código manda hasta 3 fotos debajo de su respuesta, con nombre y precio del catálogo en el pie, y solo si su texto llegó tal cual; la foto se sube a Meta una vez y va por id, como el PDF (T-159). Examen: la pide y existe 5/5; no existe 5/5 sin foto ni "aquí está". **Parte 4 (responder a una foto):** WhatsApp da el id del mensaje citado (`context.id`); al mandar una foto su id queda como turno del historial ("[foto] …", sin tabla nueva) y, si el cliente la cita, la IA recibe ese producto. Examen: dos fotos en el chat y cita una → sin la cita 0/5, con la cita 5/5. Límite: el historial guarda 10 turnos | 2 | medio | T-198 |
| **T-204** | Responder con la categoría pedida en vez del PDF entero: al saludar, si el buscador encuentra productos para lo que pidió ("me interesan las bermudas"), no sale el PDF (24 MB) y la IA responde con esos productos; un saludo suelto, algo que no hay o nombrar el catálogo siguen mandándolo. Sin reglas de palabras: lo decide el buscador. Examen `real-detal-bermudas`: 3/3 sin PDF y con la lista de bermudas | 2 | medio | T-198 |
| **T-205** | Cierre con el mensaje de la tienda y paso a la dueña (sección 5) | 2 | medio | T-202 |
| **T-206** | Trato configurable (tú o usted): selector "Trato al cliente" en Configuración (`personas.whatsapp.trato`, Zod). La regla de la IA ya no depende del texto del tono ("salvo que el tono indique otra cosa" hacía que mezclara) y da ejemplos de cada forma. Los mensajes fijos del flujo de tienda (talla agotada, opción que no existe, "¿algo más?", "lo consulto", cierre, pasar a una persona) tienen versión tú; resúmenes y pagos siguen en usted (decisión del socio). IA real: usted 0/48 respuestas con tú; tú 0/45 con usted | 2 | medio | T-200 |
| **T-208b** | Ordenar las instrucciones para que Google cobre menos lo repetido: primero lo igual en todos los mensajes (reglas y acciones), después lo del negocio, y al final lo que cambia en cada mensaje (fecha, productos a la vista, datos del cliente). Antes la fecha iba arriba y el principio cambiaba en cada mensaje. `mostrar_foto` pasa a depender de que el negocio tenga fotos (`tieneFotos`), no de lo que se ve en el turno. El ahorro no se puede medir desde aquí (la conexión no informa caché): se confirma mirando el crédito | 2 | bajo | T-208 |
| **T-207** | Precios y topes de IA por plan (decisión del socio, dic-2026): Plus $79.900 / 600 consultas, Pro $129.900 / 950, Premium $249.900 / 1.850 (`PRECIO_PLAN_COP`, `TOPE_IA_MENSUAL`). Calculados para que la IA de un plan usado al tope no pase del 25 % de su precio con el precio de lista de Gemini desde enero de 2027 (~$34 COP por consulta medido después de T-208). Antes: 500 / 2.000 / 4.000, que con el precio de enero dejaban poco margen en Pro y Premium | 3 | medio | T-194 |
| **T-208** | Bajar el costo por respuesta. Medido: ~5.500 tokens de entrada y ~100 de salida por respuesta (la entrada es el 98%); la conexión compatible con OpenAI no informa caché. Hecho: solo se mandan las acciones que aplican (sin agenda, no van las de fecha; con mensaje de cierre, no van modalidad, dirección ni "confirmar"): -8% de instrucciones, -6% de tokens por llamada en el examen, que pasa 33/34. Modelo `gemini-3.5-flash-lite`: más barato pero 2 fallas que bloquean en el examen (color "celeste", tallas de la R0139): no se cambia por ahora; la comparación con precios va en T-207 | 3 | medio | T-193, T-194 |
| **T-209** | Respaldo sin datos inventados: la IA a veces tarda más de 8 s (límite actual de `runAgent`) y responde el motor de respaldo, cuya reformulación con IA inventó "tela stretch" en el examen. Subir el límite para modelos que razonan y que la reformulación no agregue datos | 1 | medio | — |
| **T-210** | El filtro de T-98 descartó como "descuento inventado" una respuesta con un precio al mayor real (examen, demo-3): revisar falsos positivos | 1 | medio | — |
| **T-213** | Tallas con unidades ya resueltas en el catálogo que ve la IA: con la talla 10 en el carrito, dijo "la 8 está agotada, solo tenemos la 10" teniendo la 8 unidades (prueba real; 1-2 de cada 10 en el examen con catálogo grande). Ahora la línea dice "Talla (con unidades): 8, 10" y la IA no tiene que restar las agotadas. Caso `sint-segunda-talla` en el examen | 1 | bajo | — |
| **T-214** | Respaldo coherente con el cierre de la tienda: si un filtro descarta la respuesta de la IA, el código ya no pregunta "¿recoger o envío?" en una tienda con mensaje de cierre (examen, demo-3); si el cliente acaba de mandar todos sus datos, le confirma que el pedido pasó a la asesora. El filtro de números inventados (T-51/T-98) no se relaja | 1 | bajo | — |
| **T-215** | El aviso del cierre con la ventana de la dueña cerrada trae en el "Motivo" de la plantilla el producto, el precio, la dirección, la forma de pago y el teléfono (antes solo "quiere comprar y ya mandó sus datos": en este cierre no se guarda pedido y la dueña tenía que buscarlo en la conversación) | 1 | bajo | — |
| **T-216** | Escalar por lo que necesita la conversación (principio 7): consultar a la tienda sin frenar la venta, pausar solo si hace falta una persona; texto coherente con la acción. El examen mide si escaló y cómo (casos `esc-*`); regla vieja: pausó 3/5, 2/5 y 5/5 pedidos de descuento; T-216: 0/5 en los tres, y el reclamo sigue pasando a la dueña 5/5 | 1 | medio | — |
| **T-217** | Precio al mayor sin ambigüedad y sin falsos positivos del filtro (sigue a T-210): escalones como rangos cerrados ("de 6 a 11 und. $ 8 c/u; 12 und. o más $ 7 c/u"); con precios al mayor, la palabra "descuento" no se descarta (el monto lo sigue controlando el chequeo de precios; el porcentaje sigue bloqueado); un total por la cantidad que dijo el cliente no es inventado (antes, máx. 20 unidades). Examen: `esc-descuento-con-producto` 14/20 → 10/10; caso nuevo `mayor-escalon-medio` | 1 | bajo | T-216 |
| **T-218** | Cada dato sale de la ficha de ESE producto. La IA dijo que la R0002 es "100% algodón" (dato de las bermudas, o de lo que sabe de telas en general) y el filtro, que leía todo "%" como descuento, también descartaba la respuesta correcta para la R0139 (0/6). Ahora: la leyenda del catálogo lo dice (ni otra ficha ni conocimiento general); un porcentaje vale si lo escribió el negocio (como dato, no como descuento) y, si la respuesta nombra productos, solo si está en SUS fichas (motivo `dato_de_otro_producto`); lo que escribió el cliente se puede repetir como dato, nunca como descuento; si se frena, el cliente lee "lo consulto" y la pregunta le llega a la dueña. Examen: R0139 0/6 → 6/6; R0002 sin dato falso al cliente; casos `sint-composicion-*` | 1 | medio | — |
| **T-227** | El motor de respaldo entiende la foto citada. En el examen (`foto-responde-a-la-foto`), la IA tardó más de 20 s con «dame 2 en talla 12 de esta» y respondió el respaldo, que solo leía el texto: "No te entendí bien" y carrito vacío (el aviso «Cierre del pedido» del 33/34). Ahora `handle.ts` le pasa a `respond()` el producto de la foto citada (`productoCitado`, el mismo que usa el agente) y se usa al elegir (menú y carrito abierto) si el texto no nombra otro; con un pedido ya confirmado, citar una foto no arranca uno nuevo. Queda pendiente: el respaldo no lee cantidad y talla en la misma frase (pregunta el nombre y luego las pide), así que ese turno puede seguir marcando el aviso | 1 | bajo | T-203, T-219 |
| **T-226** | Que el monitor avise si falla el inventario. Cada falla (guardar unidades, leerlas para el asistente, devolverlas de un pedido, precargarlas al crear un negocio, leerlas en el Catálogo) se anota en `salud-inventario` (en `globalThis`, compartido por webhook y portal) y `/api/salud-inventario` responde 503 durante 15 minutos, o si la función `leer_stock` no responde (se publicó sin la migración 0040). Endpoint propio y no `/api/health`, que usan Docker/Traefik: un 503 ahí sacaría la app entera de circulación. Requiere agregar un segundo monitor (docs/19-vps.md) | 1 | bajo | T-224 |
| **T-225** | Una pantalla del portal no pisa lo que cambió otra. Todas guardaban su copia de una parte de la config encima de lo que hubiera: Citas y reservas mandaba el catálogo entero (guardar el horario revertía precios o productos cambiados en el Catálogo con la otra pestaña abierta) y Respuestas/Configuración mandaban el bloque de IA entero (borraban una respuesta recién dada en Preguntas). Ahora: control de versión en `guardarConfigParcial` (cada pantalla manda el `updated_at` con que se abrió; si cambió, no guarda nada y pide recargar; el update además filtra por esa versión para dos guardados casi simultáneos) y Citas manda solo los `reservables` que cambió | 2 | medio | T-224 |
| **T-224** | Las unidades viven SOLO en `inventario` (una sola fuente de verdad). Causa (producción, dic-2026): el Catálogo de la tienda de jeans decía 0 en la talla 10 y el inventario 10. Al guardar, un paso aparte copiaba de la config al inventario pidiendo todas las claves en un GET (`in.(…)`); con cientos de tallas la respuesta se rompía (`UND_ERR_HEADERS_OVERFLOW`), el error se tragaba y los dos lugares quedaban distintos para siempre (además, reescribir el mismo número no corregía, porque solo se copiaba lo que cambiaba respecto a la config). Ahora: la config guarda solo si el producto controla unidades (`unidades: total/porOpcion`), nunca cuántas; todo lee de `inventario` (`conUnidades`; un catálogo de antes usa sus números donde no hay fila hasta su próximo guardado); el portal escribe primero las claves que la dueña tocó y las que no tienen fila, en una sola operación (`guardarUnidades` → RPC `fijar_stock_lote`), y si falla no guarda nada y se lo dice; el editor muestra en los mismos campos lo que queda de verdad; importar guarda las unidades de antes para "Deshacer"; `lineasDeStock` usa la marca (sin esto la talla no se descontaba con la config sin números). Migración 0040: `leer_stock`/`fijar_stock_lote` por POST (sin límite de claves) y cierra un hueco: `fijar_stock`, `descontar_stock_carrito` y `marcar_alerta_stock_bajo` se podían llamar con la llave pública | 5 | alto | T-190, T-198 |
| **T-223** | Sin IA, una tienda con mensaje de cierre (T-205) cierra a su manera: al terminar de elegir, el motor manda el mensaje de la dueña (etapa `esperando_datos_cierre`) en vez de modalidad, resumen y "¿confirma?". Con los datos, agradece y le pasa a la dueña el texto del cliente tal cual (`DatosCierre.texto`: sin IA no se separan teléfono y dirección con seguridad); `handle.ts` avisa y pausa como con IA. Si contesta algo que no parecen datos, se le recuerda qué mandar | 1 | bajo | T-205, T-219 |
| **T-222** | Un producto sin tallas que se acabó (un plato) se seguía ofreciendo; solo lo frenaba el inventario al confirmar (revisión de rubros: "¡Sí, claro! Contamos con jugo de mora" con 0 unidades). `conStockReal` también lee las unidades que quedan de los productos sin tallas; `productoAgotado` (sin unidades, o todas las tallas en 0). Con IA: marca [AGOTADO] con su leyenda, `guardar_cantidad` de un agotado se descarta con aviso fijo y no sale en listas ni fotos. Sin IA: no aparece en los botones y al elegirlo se avisa sin pedir nombre ni cantidad | 2 | medio | T-198, T-219 |
| **T-221** | Fuera del horario de atención no se toman pedidos (decisión del usuario, dic-2026: en la revisión de los rubros, un restaurante que cierra a las 10 p. m. tomó un pedido a las 11:30 p. m. y pidió el pago). Interruptor por negocio `pedidos.soloEnHorario` (Citas y reservas → Horarios; encendido en la plantilla de restaurante): cerrado, se responden preguntas y se dice cuándo abre (`estadoAtencion`). Con IA: aviso en las instrucciones y se descartan las acciones que anotan o confirman un pedido. Sin IA: el motor no empieza ni confirma pedidos. Un carrito armado antes del cierre se conserva | 2 | medio | T-20 |
| **T-220** | Los cambios del portal le llegan al asistente en el siguiente mensaje. El caché de negocios era una variable del módulo y Next arma por separado el webhook y el portal (cada uno con su copia): el portal vaciaba el suyo y el webhook seguía con la config vieja hasta 5 minutos (visto en la prueba de Preguntas de la v1.28.0). Ahora el caché vive en `globalThis` con `Symbol.for`, compartido por todas las copias | 1 | bajo | T-06 |
| **T-219** | El motor sin IA (el que atiende al llegar al tope del mes o si la IA falla) no manejaba tallas: el pedido quedaba sin talla y una agotada no se frenaba hasta confirmar. Al revisarlo resultó más grande que lo anotado y el usuario aprobó el alcance: etapa nueva `esperando_detalle` (después de la cantidad pregunta la talla ofreciendo solo las que tienen unidades reales; una agotada no se anota y se dicen las que hay; no se cierra el pedido con una línea sin talla; un producto agotado en todas sale del carrito), lectura de la talla dentro de una frase (`detalleEnFrase`), el motor entiende la referencia ("la R0134") y usa las unidades que quedan después de las ventas (como la IA desde T-198). La IA también ofrece solo las tallas con unidades al preguntar | 3 | medio | T-179, T-198, T-201 |
| **T-199b** | Preguntas sin respuesta en el portal (lo que quedó de T-199): cada `consultar_tienda` se guarda en `preguntas_sin_respuesta` (migración 0039; escribe el bot, la dueña lee las suyas por RLS). Sección "Preguntas" del portal: la dueña escribe la respuesta y se suma a la Información del negocio (Zod), así el asistente la sabe la próxima vez; o la marca como respondida a mano | 1 | medio | T-199 |

Revisar los resultados de cada corrida del examen y decidir qué corregir también es trabajo de
esfuerzo **alto**: es justo donde antes se metían parches.

## 5. Cierre de la venta (decisión de los socios)

En la tienda de jeans, cuando el cliente ya eligió producto, talla y color, el asistente manda
el mensaje de cierre de la tienda, y cuando el cliente responde con sus datos le pasa el pedido
a la dueña:

1. El asistente manda el mensaje de cierre (lo escribe la dueña en el portal, con sus formas de
   pago; el asistente cambia el nombre del producto por lo que eligió el cliente).
2. El cliente responde, casi siempre con todo en un mensaje y a veces días después.
3. El asistente revisa que estén nombre completo, teléfono, dirección y forma de pago. Si falta
   alguno, lo pide una sola vez.
4. Con los datos completos, el pedido llega a la dueña (en Pedidos y por WhatsApp) con
   productos, tallas, datos del cliente y forma de pago, y el asistente se pausa en esa
   conversación.
5. La dueña sigue a mano: cotiza el envío según la ciudad, gestiona el pago y manda la guía.

Mensaje de cierre de la tienda (ejemplo para el examen y para el portal):

> Bella 😊, regálame los siguientes datos para enviarte la bermuda Baggy. 💙👖
>
> 📌 Nombre completo 📱 Número de teléfono 🏠 Dirección de entrega
>
> Y me confirmas, por favor, ¿qué forma de pago deseas?
>
> * 💵 Pago contra entrega.
> * 💳 Pago anticipado.
> * 🛍️ Addi.
> * 📲 Sistecrédito.
>
> Quedo atenta a tus daticos para gestionar el envío. 🥰🚚

El cierre actual (resumen con total, confirmación y comprobante) sigue para los negocios que
cobran por transferencia: cada negocio elige su forma de cierre.

## 6. Cómo se decide si seguir

Se sigue si el asistente aprueba el examen dentro del plazo que fijen los socios; si no, se
cancela o se cambia de rumbo, con los resultados escritos.

| Criterio | Meta |
|---|---|
| Respuestas que afirman algo falso (stock, precio, un dato no cargado) | 0 |
| Productos agregados al carrito sin que el cliente los pidiera | 0 |
| Respuestas que contestan otra cosa en preguntas de tallas, referencias o descripción | 0 |
| Pedido completo cuando el cliente quiere comprar | Llega al cierre con los datos correctos |
| Costo por conversación | Medido y anotado (la meta sale de T-207) |

Una falla de las tres primeras filas bloquea la publicación. Cada falla nueva que aparezca en
una prueba real se agrega al examen como caso.

### Cómo correr el examen (T-193)

```bash
pnpm examen                          # todos los casos, una vez
pnpm examen --caso demo-2-tela-sin-dato
pnpm examen --repeticiones 3         # la IA no responde igual cada vez
pnpm examen --salida informe.md
```

- Necesita la clave de IA de producción (`GEMINI_API_KEY`, `GEMINI_MODEL`) en `.env.local` o en
  el entorno. **Gasta crédito**: avisar a los socios antes de cada corrida.
- Corre contra una tienda de jeans inventada (`scripts/examen/negocio.ts`) por el mismo motor
  que usa WhatsApp; no toca la base de datos.
- Los casos están en `scripts/examen/casos.ts`; las reglas que deciden si un turno aprueba, en
  `scripts/examen/lib.ts` (probadas sin IA en `lib.test.ts` y `correr.test.ts`).
- El informe queda en `data/examen/` (fuera del repo): resultado arriba, después cada
  conversación completa con sus fallas. Sale con código 1 si algo bloquea.

### Línea base (T-195, 5 de diciembre de 2026)

Primera corrida contra `gemini-3.6-flash`, sobre la versión v1.25.9, sin tocar el asistente.
**No aprueba: 12 de 20 conversaciones sin fallas y 13 fallas bloqueantes.** Tres fallas de esa
corrida eran errores del examen ("no la manejamos" no contaba como negar; el precio de la
bermuda junto a "envíos" contaba como envío inventado; el torero estaba como bermuda) y se
corrigieron en este mismo PR; los números de abajo ya los descuentan.

| Falla | Veces | Conversaciones | La arregla |
| --- | --- | --- | --- |
| Ofrece y anota la talla 6 sin unidades cargadas | 3 | demo-1 | T-201 (vacío = 0) |
| Inventa la tela de un producto sin descripción ("es de tela rígida") | 1 | demo-2 | T-199, T-200 |
| Responde con el resumen del catálogo a una pregunta de tallas o tela | 4 | demo-3, demo-4 (2), demo-4b | T-196 |
| Agrega al carrito un producto por el que solo preguntaron | 4 | demo-3, demo-3b, demo-4b, sint-pregunta-sin-signo | T-197 |
| No contesta si hacen domicilios | 1 | real-detal-bermudas | T-200 |

- 12 de las 13 fallas vienen de lo que el plan ya identificó como código encima de la IA
  (reglas de palabras clave, agregado automático al carrito, "vacío = sin límite"). Solo una es
  la IA inventando.
- Aprobaron: agotados (talla 14 y 16), talla inexistente, envío a una ciudad sin inventar el
  valor, cliente molesto, mayorista pidiendo descuento, datos de entrega en un solo mensaje y
  "¿qué venden?".
- En una repetición, la IA devolvió una respuesta inválida y contestó el motor de respaldo
  (un saludo genérico a una pregunta de precio y domicilios). Correr con `--repeticiones 3`
  antes de cada versión para medir qué tan seguido pasa.
- Para correrlo desde una sesión en la nube, Node tiene que usar el proxy del entorno:
  `NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=dummy pnpm examen` con la clave guardada como
  *network secret* de `generativelanguage.googleapis.com` (el proxy pone la clave real).

## 7. Costos (a confirmar con T-194)

La demo completa costó 1.238 pesos de crédito de Gemini. Hoy no se registra cuánto gasta cada
respuesta; si la demo fueron unas 30 respuestas, cada una costó unos 40 pesos. Una corrida del
examen (30 conversaciones cortas de unas 8 respuestas) costaría unos 10.000 pesos con ese
supuesto. **No se corre el examen contra la IA real sin avisarle antes a los socios.**

## 8. Preguntas abiertas

- Plazo para que la fase 1 apruebe el examen.
- ¿Se sigue apuntando a restaurantes y barberías, o primero a tiendas de ropa?
- Presupuesto de IA durante el rediseño (corridas del examen incluidas).
- Precio del plan Premium.
- Cierre: ¿el asistente dice el valor de lo elegido antes del mensaje de cierre? ¿Qué le dice
  al cliente al pasarlo a la dueña?
- A la tienda: ¿tiene una foto por referencia, con su color? ¿Puede compartir más chats,
  sobre todo de clientes que no compraron?
