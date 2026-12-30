# Pasos IA

Muestra el plan de Claude Code como un diagrama de cajitas dentro de VS Code. Apruebas cada paso y eliges quién lo hace: el agente, otra sesión de Claude o tú.

## Instalación

Necesitas [Node.js](https://nodejs.org) 18 o posterior, VS Code 1.94 o posterior y una cuenta de Claude de pago o de Anthropic Console.

1. **Claude Code:** en VS Code pulsa `Ctrl+Shift+X`, busca "Claude Code" (de Anthropic) e instálalo. Ábrelo con el icono de Claude, arriba a la derecha del editor, e inicia sesión.
2. **Pasos IA:** descarga `pasos-ia.vsix` de la [última versión](https://github.com/MarianoPruebas/pasos-ia/releases/latest). En la vista de Extensiones abre el menú `...`, elige **Instalar desde VSIX...** y selecciona `pasos-ia.vsix`.

## Actualizar

Desde la versión 0.5, Pasos IA busca versiones nuevas en GitHub cada 6 horas y te avisa. Pulsa **Actualizar**, recarga VS Code y abre conversaciones nuevas de Claude Code. Nunca instala nada sin preguntarte.

- Para buscar en el momento: **Pasos IA: Buscar actualizaciones**.
- Para no buscar automáticamente: desactiva `pasos.buscarActualizaciones` en los ajustes de VS Code.
- A mano: instala el `.vsix` nuevo encima.

## Uso

1. Abre la carpeta de tu proyecto.
2. Pulsa `Ctrl+Shift+P` y ejecuta **Pasos IA: Activar en este proyecto**.
3. Abre una conversación **nueva** de Claude Code y pide un desarrollo.
4. Cuando aparezca el diagrama, pulsa una caja para ver el detalle, elige quién hace el paso y pulsa **Aceptar paso**. También puedes **Pedir cambios** u **Omitir**. El botón **▾** de cada caja ofrece las mismas opciones sin salir del diagrama.

Puedes aceptar varios pasos seguidos: Claude los hace de uno en uno, y los que ya has aceptado van antes que los que todavía no has decidido. Si pediste revisar un paso, espera a tu respuesta antes de seguir con la cola.

### Crear el plan a mano

Si prefieres decidir tú los pasos, pulsa **Crear un plan a mano** en el diagrama vacío o en la barra lateral, o ejecuta **Pasos IA: Crear un plan a mano**. Escribe qué quieres conseguir y los pasos, uno por línea. Puedes pegar una lista: se quitan los números y las viñetas.

Las cajas aparecen conectadas en ese orden, con el texto **Sin completar**. Reorganízalas como en [cualquier plan](#cambiar-el-plan) y sigue de una de estas formas:

- **Que los complete Claude:** se abre una conversación con el encargo escrito, y tienes que enviarlo. Claude lee el proyecto y rellena qué hay que hacer, cómo se comprueba y qué archivos toca cada paso. Después apruebas los pasos uno a uno.
- **Completarlos tú:** usa **Editar paso...** en cada uno.

Un paso sin completar solo lo puedes hacer tú, por tu cuenta o con una guía. En tu plan, Claude no añade, quita, junta ni reordena pasos, y solo cambia un título si se lo pides con **Pedir cambios**. Si ve un problema en el reparto, te lo dirá en el chat. Tampoco puede sustituirlo por otro mientras no esté terminado: para cerrarlo, ejecuta **Pasos IA: Archivar el plan actual** y pasará a **Planes anteriores**.

### Partir de una SPEC

Si tienes la especificación escrita en un archivo Markdown (`.md`) del proyecto, Claude puede crear el plan a partir de ella:

1. Pulsa el archivo con el botón derecho en el explorador y elige **Crear un plan desde una SPEC**. También puedes ejecutar **Pasos IA: Crear un plan desde una SPEC** y elegirlo en la lista.
2. Se abre una conversación con el encargo escrito: pulsa Enter para enviarlo.
3. Si la SPEC tiene dudas o contradicciones, Claude debe preguntarte antes de presentar el plan.

El nombre del archivo aparece bajo el título del plan; púlsalo para abrirlo. Las sesiones que hagan un paso, continúen el plan o den una segunda opinión reciben la indicación de leerlo.

- Vale cualquier Markdown. Para empezar tienes una [plantilla](https://github.com/MarianoPruebas/pasos-ia/blob/main/docs/plantilla-spec.md).
- Para un plan que ya existe, también si lo has creado a mano, usa **Pasos IA: Adjuntar una SPEC al plan actual**. Claude lo sabrá en su siguiente llamada a Pasos IA. Con **Quitar la SPEC del plan actual** deja de usarse; el archivo no se borra.

#### Requisitos

Si la SPEC numera sus requisitos en los títulos, por ejemplo `### R1. Exportar los pedidos`, Pasos IA comprueba que el plan no se deje ninguno. También sirven `RF1`, `RNF1` y `REQ1`. Claude no puede mostrarte el plan mientras falte un requisito: tiene que indicar qué paso lo cubre o por qué queda fuera.

Bajo el título del plan verás cuántos están hechos. Púlsalo para ver qué pasos cubren cada uno. Un requisito está hecho cuando terminan todos sus pasos; si omites el único que lo cubría, queda sin cubrir, y puedes añadir un paso o dejarlo fuera.

Es Claude quien relaciona pasos y requisitos. Pasos IA comprueba que no falte ninguno, no que el trabajo los cumpla: míralo al revisar cada paso.

#### Si la SPEC cambia

Cuando cambia el archivo a mitad del plan, el diagrama avisa de qué requisitos son nuevos o distintos y cuáles ya no están:

- **Avisar a Claude**: vuelve a leer la SPEC y ajusta los pasos sin empezar. Los que ya están hechos no los rehace: te explica qué dejaría de cumplirse.
- **No afecta al plan**: quita el aviso, por ejemplo si solo corregiste una errata.

En los planes creados con una versión anterior, vuelve a adjuntar la misma SPEC para que se lean sus requisitos.

### Revisar el resultado

Al aceptar un paso puedes escribir **indicaciones** para quien lo haga y elegir si quieres **revisar el resultado al terminar**. Pasos IA recuerda tu última elección.

Si lo revisas, al acabar verás el resumen, qué dio la comprobación según Claude y los archivos cambiados. Pulsa uno para ver la diferencia. Después elige **Dar por bueno** o **Pedir correcciones**. Los pasos que dependen de él esperan a tu respuesta.

### Pasos críticos

Un **escudo** señala los pasos donde un error costaría caro o sería difícil de deshacer: los que pueden perder datos, afectan a la seguridad, mueven dinero, salen del proyecto o rompen algo que ya se usa. Claude los propone al crear el plan y debe decir qué pasaría si salen mal. Verás el motivo en el detalle del paso, y en la cabecera, cuántos quedan.

- Al aceptarlos, **revisar el resultado al terminar** está activado, aunque lo tengas quitado en los demás. Puedes desmarcarlo.
- Al revisarlos, Pasos IA te recomienda pedir una segunda opinión. No la pide por su cuenta.
- Con **Marcar como crítico...** o **Quitar la marca de crítico**, en el botón **▾** de un paso sin empezar, decides tú. Claude no cambia lo que elijas en ese plan.

La marca es el juicio de Claude: un paso sin escudo también puede tener riesgos.

### Pedir una segunda opinión

Mientras revisas un paso, pulsa **Segunda opinión** para que otra sesión de Claude, que no lo ha hecho, lea los cambios. Se abre una conversación con el encargo escrito: pulsa Enter para enviarlo. Solo puede leer, no editar ni ejecutar comandos.

En el paso verás su conclusión y los problemas que haya encontrado, con un enlace a cada archivo. **Corregir los hallazgos...** los prepara como petición de correcciones, para que quites los que no compartas antes de enviarla. La decisión sigue siendo tuya: puedes dar el paso por bueno sin esperar. Cada revisión consume uso de tu cuenta.

### Comprobar cada paso

Antes de aceptar un paso eliges cómo se comprobará al terminar. Claude propone una opción y tú puedes cambiarla:

| Opción | Qué ocurre |
| --- | --- |
| **Con un comando** | Pasos IA lo ejecuta en la raíz del proyecto y mira si termina bien (código de salida 0). Sirve cualquiera: `npm test`, `pytest`, `cargo check`, `dotnet build`... |
| **La miro yo** | Verás una lista de puntos para marcar al revisar. |
| **Con un comando y la miro yo** | Las dos cosas. |
| **Sin comprobar** | Solo tendrás lo que diga Claude, y el paso lo indicará. |

Si el comando falla, el paso se detiene y ves el final de su salida, aunque no hubieras pedido revisarlo. Puedes **Enviar el error a Claude**, **Comprobar otra vez** con el mismo comando u otro, o darlo por bueno igualmente. También se comprueban los pasos que haces tú.

- Solo se ejecutan los comandos que hayas visto y aceptado en este equipo. Léelos: se ejecutan con tus permisos, igual que en la terminal.
- Mientras un paso se comprueba, los demás pueden seguir cambiando archivos y afectar al resultado.
- El comando no puede hacer preguntas. Se corta a los 10 minutos; cámbialo con `pasos.minutosComprobacion`.
- Con `pasos.comandoComprobacion` pones un comando para los pasos que no traigan uno.

### Guardar un paso en Git

Si el proyecto usa Git, al revisar un paso puedes elegir **Dar por bueno y hacer commit...**. En un paso ya terminado, **Hacer commit...**. Verás la rama, los archivos y el mensaje, que puedes cambiar.

- Solo se guardan los archivos de ese paso. Lo demás que tengas pendiente o preparado se queda igual.
- Si algún archivo tenía ya otros cambios tuyos, Pasos IA te avisa antes: Git lo guardaría entero.
- Nunca se sube nada: el `push` lo haces tú.
- No está disponible en los pasos que haces tú.

### Deshacer un paso

En el detalle de un paso empezado o terminado, pulsa **Deshacer paso...** para devolver sus archivos a como estaban antes. Verás la lista completa antes de confirmar, y un aviso si alguno cambió después. El paso queda pendiente, y con **Recuperar los cambios** puedes dar marcha atrás hasta que vuelva a empezar.

- Si otros pasos ya se apoyan en él, hay que deshacer primero esos.
- No deshace commits, ni lo que hicieran los comandos fuera de esos archivos, como instalar programas o cambiar una base de datos.
- No está disponible en los pasos que haces tú.

### Cambiar el plan

Puedes cambiar los pasos sin empezar desde el botón **▾** de su caja o desde su detalle:

- **Editar paso...** cambia el título, la descripción, la comprobación, los archivos y a qué pasos espera.
- **Dividir en dos...** reparte el paso entre dos cajas, seguidas o independientes.
- **Unir con otro...** junta dos pasos en uno.
- **Poner antes de...** intercambia el orden con el paso anterior, si tampoco ha empezado.
- **Añadir un paso después...**, o **Añadir paso** bajo el diagrama, crea uno tuyo. Los que añades tú se pueden quitar; los de Claude, omitir.

Si dejas en blanco la comprobación o los archivos de un paso nuevo, Claude los completa antes de pedirte que lo apruebes. Pasos IA rechaza los cambios que dejarían pasos esperándose en círculo, o dos pasos simultáneos sobre el mismo archivo.

Claude recibe tus cambios en su siguiente llamada a Pasos IA, no al instante. Si el plan ya había terminado, pídele "continúa el plan de Pasos IA".

**Deshacer cambio**, bajo el diagrama, devuelve el plan a como estaba antes de tu última edición o reorganización. Si te arrepientes, pulsa **Rehacer cambio**. No toca los archivos del proyecto, solo guarda el último cambio y deja de estar disponible si alguno de esos pasos empieza o Claude lo modifica.

### Reorganizar el plan arrastrando

Mueve los pasos sin empezar en el diagrama y Claude evalúa si el orden nuevo es viable antes de que lo apliques:

- **Suelta una caja sobre otra** para que vaya después de ella. Lo que iba detrás de la caja movida pasa a esperar a lo que ella esperaba.
- **Suéltala sobre una flecha** para ponerla entre esos dos pasos.
- **Tira del círculo del borde** de una caja hasta otra para que la segunda espere a la primera.
- **Pulsa una flecha** para quitar esa conexión.
- Con el teclado: **▾**, **Mover a otro sitio...**. `Escape` anula un arrastre.

El plan no cambia todavía: las conexiones nuevas se ven con línea discontinua. Pasos IA rechaza al momento lo imposible, como dos pasos que se esperan entre sí, y te avisa si dos pasos simultáneos tocarían los mismos archivos. Después la sesión que lleva el plan lee el código y responde **Viable**, **Viable con cambios** (con los ajustes que propone) o **No recomendable**. Tú decides si lo aplicas, con o sin ajustes, o lo descartas.

- Si mueves varios pasos seguidos, se evalúan juntos.
- Si Claude está desarrollando un paso, lo evalúa al acabarlo. Si ya no está atendiendo, el diagrama te ofrece abrirlo. También puedes aplicar el orden sin evaluar.
- La evaluación es la opinión de Claude y consume uso de tu cuenta.
- Si uno de los pasos movidos cambia o empieza entretanto, la propuesta caduca y hay que repetirla.

### Si Claude ya no está atendiendo

Pasos IA no puede despertar una conversación que ya ha respondido. Si decides algo cuando Claude ha terminado, por ejemplo al deshacer un paso y volver a aceptarlo, la caja muestra **Falta que Claude continúe**. Escribe "continúa el plan de Pasos IA" en esa conversación, o pulsa **Abrir Claude** para seguir en una nueva.

Si Claude se detuvo a mitad del plan, puede tardar hasta 45 segundos en aparecer.

### Archivos no anunciados

Durante un paso, Claude solo puede editar los archivos que anunció. Si necesita otro, te pide permiso en el diagrama. Los comandos no se pueden limitar así: si uno cambia un archivo no anunciado, lo verás marcado en la revisión, siempre que el proyecto use Git.

### Planes anteriores

Cuando Claude presenta un plan nuevo, el anterior se guarda en **Planes anteriores**, en la barra lateral de Pasos IA. Pulsa uno para ver su diagrama, sus resultados y sus cambios, sin poder modificarlo.

- **Retomar...** lo convierte otra vez en el plan actual y abre una pestaña de Claude para continuarlo. No cambia los archivos del proyecto. Los pasos que quedaron a medias vuelven a estar pendientes.
- **Borrar...** lo quita del historial junto con sus copias.
- Se guardan los 20 últimos, solo en tu equipo.
- Para deshacer un paso de un plan anterior, retómalo antes. Los planes terminados no se pueden retomar.

También puedes continuar el plan actual en otra conversación: pídele a Claude "continúa el plan de Pasos IA".

### Avisos

Si el diagrama no está a la vista, Pasos IA te avisa dentro de VS Code cuando algo te espera (una aprobación, un permiso, una revisión o una guía lista) y cuando termina un paso o el plan. Con el ajuste `pasos.avisos` puedes dejar solo los importantes o quitarlos todos.

### Exportar el plan

Pulsa **Exportar** en el diagrama para abrir el plan como documento Markdown, con el diagrama, quién hizo cada paso, el resultado y los archivos cambiados. Guárdalo o copia el texto, por ejemplo en una pull request. No incluye tus indicaciones ni las correcciones que pediste. También funciona con los planes anteriores.

### Reglas del proyecto

Ejecuta **Pasos IA: Reglas de este proyecto** y escribe una regla por línea, por ejemplo "Los pasos que tocan la base de datos los hago yo". Claude las recibe antes de presentar un plan. Si una regla dice quién hace un paso, esa opción aparece ya elegida al aceptarlo; decides tú.

- Se guardan en `.pasos-reglas.md`, en la raíz del proyecto. Súbelo a Git si quieres compartirlas.
- Los cambios valen para el siguiente plan, no para el que ya está en marcha.
- Claude no puede modificarlas.
- Son instrucciones para Claude: Pasos IA comprueba que las haya leído, no que cada plan las cumpla.

### Moverse por el diagrama

- La barra **Te toca a ti** cuenta lo que espera algo de ti. **Siguiente** salta de un paso a otro.
- Al pulsar una caja se resaltan los pasos que necesita y los que dependen de ella. Pulsa el fondo o `Esc` para quitarlo.
- Arrastra el fondo para moverte. Haz zoom con los botones o con `Ctrl` y la rueda; **Ajustar** muestra el plan entero.
- **Compacta** deja cada caja en una línea y **Vertical** ordena el diagrama de arriba abajo.
- Arrastra el borde del panel de detalle para cambiar su ancho.

El color indica de quién es el turno: amarillo, tuyo; azul, de Claude; verde, terminado; gris, bloqueado u omitido.

### Ir a la sesión de un paso

Al pulsar la caja de un paso que está haciendo Claude, o que ha entregado y espera tu revisión, se abre también su conversación junto al diagrama. Si ya estaba abierta, va a ella.

- **En los pasos terminados** se abre con el botón **Ver la sesión** del detalle. En los que no han empezado o haces tú no hay sesión que abrir.
- **Si la sesión está en una terminal**, no se abre sola: aparecería la misma conversación en dos sitios. Puedes abrirla con el botón, pero no escribas en los dos a la vez.
- **Para que no se abra sola**, desactiva `pasos.abrirSesionAlPulsar` en los ajustes de VS Code. El botón sigue funcionando.

### Volver a abrir el diagrama

Pulsa el icono de Pasos IA en la barra lateral izquierda: verás la lista de pasos y se abrirá el diagrama. Pulsa un paso de la lista para ir a su caja. Cerrar el diagrama no borra el plan.

### Cómo se divide el trabajo

Claude recibe estos criterios antes de crear el plan:

- **Un buen paso** tiene un solo resultado, se puede comprobar por sí mismo, deja el proyecto funcionando y se revisa de una vez.
- **Dos pasos son independientes** si ninguno necesita el resultado del otro, no tocan los mismos archivos ni recursos comunes, y el contrato entre ambos ya está fijado.

Si Claude presenta todo el trabajo en un solo paso, la extensión le devuelve el plan una vez para que lo divida o explique por qué no conviene. Si se queda en uno, verás el motivo bajo el título del plan. Para que lo reparta, pulsa **Pedir cambios** y dile que lo divida. Los modelos más pequeños suelen dividir peor: si no te convence, prueba con uno superior.

Cada caja muestra cómo se comprueba el paso, y en su detalle verás por qué depende de otros. El plan se rechaza si falta alguno de esos datos o si dos pasos sin orden entre sí anuncian el mismo archivo. Lo demás es criterio de Claude: si un corte no te convence, usa **Pedir cambios** o [cámbialo tú](#cambiar-el-plan).

### Quién hace cada paso

| Opción | Qué ocurre |
| --- | --- |
| **Este agente** | Lo desarrolla la conversación que hizo el plan. |
| **Otra sesión de Claude** | Se abre una pestaña nueva con el encargo escrito. Pulsa Enter para enviarlo. |
| **Yo, por mi cuenta** | Lo desarrollas tú y pulsas **Marcar como terminado**, o **Terminar y comprobar** si tiene un comando. |
| **Yo, con código y guía** | Claude no edita nada: te entrega el código fuente y las instrucciones. Puedes copiar cada fragmento o abrirlo como archivo. |

Los pasos que no dependen entre sí pueden avanzar a la vez. Con **Reasignar**, un paso en marcha vuelve a quedar pendiente; los cambios ya hechos en los archivos se conservan.

Para un cambio rápido sin plan, usa **Pasos IA: Pausar o reanudar el control**. Para quitarlo, **Pasos IA: Desactivar en este proyecto**.

## Si algo no funciona

Ejecuta **Pasos IA: Revisar instalación**. También está en el menú `...` de la barra lateral. Comprueba:

- Node.js, y que Claude Code esté instalado y con los hooks encendidos.
- La conexión con el proyecto: que el servidor del plan arranca y que el control bloquea de verdad una edición sin aprobar.
- Que no haya otra versión activada ni restos de la versión provisional para Copilot, que bloquearían al agente.
- Si el control está en pausa y si hay una versión nueva.

Pulsa un problema para arreglarlo; antes de quitar nada te pregunta. **Copiar el informe** sirve para pedir ayuda: no lleva rutas ni nada de tu proyecto. Si la carpeta no es de confianza, VS Code apaga Pasos IA y este comando no aparece: confía primero en ella.

## Qué cambia en tu proyecto

- `.mcp.json`: añade el servidor local `pasos`.
- `.claude/settings.local.json`: permite ese servidor y añade un hook que bloquea ediciones y comandos a las sesiones sin un paso aprobado.
- `.pasos/`: guarda el plan, tus decisiones y copias de los archivos de cada paso, para mostrarte los cambios. También los 20 últimos planes, con sus copias. Git ignora toda la carpeta.
- `.pasos-reglas.md`: solo si escribes reglas. Al desactivar Pasos IA no se borra.

Cada persona debe activar Pasos IA en su copia del proyecto. Si no todo el equipo lo usa, no subas a Git la entrada `pasos` de `.mcp.json`.

## Límites

- Con un paso aprobado, un comando puede cambiar cualquier archivo, aunque no esté anunciado. Sin Git, la revisión no lo detecta.
- Si dos pasos avanzan a la vez, un cambio hecho con un comando puede aparecer en el paso equivocado.
- La revisión no muestra las diferencias de archivos de más de 5 MB ni de los que ya tenían cambios sin confirmar en Git y se modificaron con un comando.
- El hook cubre las herramientas de edición y de terminal de Claude Code, no las de otros servidores MCP.
- Hay un solo plan activo por proyecto. Las demás sesiones deben tomar pasos de ese plan, no crear otro.
- Todas las sesiones trabajan sobre la misma carpeta. El control de archivos compartidos solo conoce los que Claude anuncia.
- Cada sesión consume uso de tu cuenta de Claude.
- En ventanas con varias carpetas solo se usa la primera.

## Desarrollo

El código es común a Pasos IA (Claude Code) y Stepnod (Copilot). Cómo compilarlo y publicarlo está en el [README del proyecto](https://github.com/MarianoPruebas/pasos-ia#readme).
