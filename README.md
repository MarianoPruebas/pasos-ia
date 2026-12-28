# Stepnod para Copilot

Muestra el plan de GitHub Copilot como un diagrama de cajitas dentro de VS Code. Apruebas cada paso y eliges quién lo hace: el agente, otra sesión de Copilot o tú.

Es la versión para Copilot de [Pasos IA](https://github.com/MarianoPruebas/pasos-ia), que funciona con Claude Code. Son dos extensiones distintas: puedes tener ambas instaladas, pero en cada proyecto solo se puede activar una.

> **Versión inicial.** Está probada con el motor de Copilot que incluye VS Code 1.151, pero con respuestas simuladas, no con una cuenta y un modelo reales.

## Instalación

Necesitas [Node.js](https://nodejs.org) 18 o posterior, una versión reciente de VS Code y una cuenta de GitHub con acceso a Copilot.

1. **Copilot:** abre el chat de VS Code e inicia sesión con GitHub. Al crear una conversación, elige **Copilot**, no **Local**.
2. **Stepnod para Copilot:** en la vista de Extensiones abre el menú `...`, elige **Instalar desde VSIX...** y selecciona `stepnod-copilot.vsix`.

## Actualizar

Stepnod busca versiones nuevas en GitHub cada 6 horas y te avisa. Pulsa **Actualizar**, recarga VS Code y abre conversaciones nuevas de Copilot. Nunca instala nada sin preguntarte.

- Para buscar en el momento: **Stepnod para Copilot: Buscar actualizaciones**.
- Para no buscar automáticamente: desactiva `stepnodCopilot.buscarActualizaciones` en los ajustes de VS Code.
- A mano: instala el `.vsix` nuevo encima.

## Uso

1. Abre la carpeta de tu proyecto.
2. Confía en la carpeta si VS Code te lo pregunta: en una carpeta sin confianza, Copilot no aplica el control.
3. Pulsa `Ctrl+Shift+P` y ejecuta **Stepnod para Copilot: Activar en este proyecto**.
4. Abre una conversación **nueva** de Copilot y pide un desarrollo.
5. Cuando aparezca el diagrama, pulsa una caja para ver el detalle, elige quién hace el paso y pulsa **Aceptar paso**. También puedes **Pedir cambios** u **Omitir**. El botón **▾** de cada caja ofrece las mismas opciones sin salir del diagrama.

### Revisar el resultado

Al aceptar un paso puedes escribir **indicaciones** para quien lo haga y elegir si quieres **revisar el resultado al terminar**. Stepnod recuerda tu última elección.

Si lo revisas, al acabar verás el resumen, qué dio la comprobación según Copilot y los archivos cambiados. Pulsa uno para ver la diferencia. Después elige **Dar por bueno** o **Pedir correcciones**. Los pasos que dependen de él esperan a tu respuesta.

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
- **Añadir un paso después...**, o **Añadir paso** bajo el diagrama, crea uno tuyo. Los que añades tú se pueden quitar; los de Copilot, omitir.

Si dejas en blanco la comprobación o los archivos de un paso nuevo, Copilot los completa antes de pedirte que lo apruebes. Stepnod rechaza los cambios que dejarían pasos esperándose en círculo, o dos pasos simultáneos sobre el mismo archivo.

Copilot recibe tus cambios en su siguiente llamada a Stepnod, no al instante. Si el plan ya había terminado, pídele "continúa el plan de Stepnod".

### Si Copilot ya no está atendiendo

Stepnod no puede despertar una conversación que ya ha respondido. Si decides algo cuando Copilot ha terminado, por ejemplo al deshacer un paso y volver a aceptarlo, la caja muestra **Falta que Copilot continúe**. Escribe "continúa el plan de Stepnod" en esa conversación, o pulsa **Abrir Copilot** para seguir en una nueva.

### Archivos no anunciados

Durante un paso, Copilot solo puede editar los archivos que anunció. Si necesita otro, te pide permiso en el diagrama. Los comandos no se pueden limitar así: si uno cambia un archivo no anunciado, lo verás marcado en la revisión, siempre que el proyecto use Git.

### Planes anteriores

Cuando Copilot presenta un plan nuevo, el anterior se guarda en **Planes anteriores**, en la barra lateral de Stepnod. Pulsa uno para ver su diagrama, sus resultados y sus cambios, sin poder modificarlo.

- **Retomar...** lo convierte otra vez en el plan actual y abre un chat de Copilot para continuarlo. No cambia los archivos del proyecto. Los pasos que quedaron a medias vuelven a estar pendientes.
- **Borrar...** lo quita del historial junto con sus copias.
- Se guardan los 20 últimos, solo en tu equipo.
- Para deshacer un paso de un plan anterior, retómalo antes. Los planes terminados no se pueden retomar.

También puedes continuar el plan actual en otra conversación: pídele a Copilot "continúa el plan de Stepnod".

### Avisos

Si el diagrama no está a la vista, Stepnod te avisa dentro de VS Code cuando algo te espera (una aprobación, un permiso, una revisión o una guía lista) y cuando termina un paso o el plan. Con el ajuste `stepnodCopilot.avisos` puedes dejar solo los importantes o quitarlos todos.

### Exportar el plan

Pulsa **Exportar** en el diagrama para abrir el plan como documento Markdown, con el diagrama, quién hizo cada paso, el resultado y los archivos cambiados. Guárdalo o copia el texto, por ejemplo en una pull request. No incluye tus indicaciones ni las correcciones que pediste. También funciona con los planes anteriores.

### Reglas del proyecto

Ejecuta **Stepnod para Copilot: Reglas de este proyecto** y escribe una regla por línea, por ejemplo "Los pasos que tocan la base de datos los hago yo". Copilot las recibe antes de presentar un plan. Si una regla dice quién hace un paso, esa opción aparece ya elegida al aceptarlo; decides tú.

- Se guardan en `.stepnod-reglas.md`, en la raíz del proyecto. Súbelo a Git si quieres compartirlas.
- Los cambios valen para el siguiente plan, no para el que ya está en marcha.
- Copilot no puede modificarlas.
- Son instrucciones para Copilot: Stepnod comprueba que las haya leído, no que cada plan las cumpla.

### Moverse por el diagrama

- La barra **Te toca a ti** cuenta lo que espera algo de ti. **Siguiente** salta de un paso a otro.
- Al pulsar una caja se resaltan los pasos que necesita y los que dependen de ella. Pulsa el fondo o `Esc` para quitarlo.
- Arrastra el fondo para moverte. Haz zoom con los botones o con `Ctrl` y la rueda; **Ajustar** muestra el plan entero.
- **Compacta** deja cada caja en una línea y **Vertical** ordena el diagrama de arriba abajo.
- Arrastra el borde del panel de detalle para cambiar su ancho.

El color indica de quién es el turno: amarillo, tuyo; azul, de Copilot; verde, terminado; gris, bloqueado u omitido.

### Volver a abrir el diagrama

Pulsa el icono de Stepnod en la barra lateral izquierda: verás la lista de pasos y se abrirá el diagrama. Pulsa un paso de la lista para ir a su caja. Cerrar el diagrama no borra el plan.

### Cómo se divide el trabajo

Copilot recibe estos criterios antes de crear el plan:

- **Un buen paso** tiene un solo resultado, se puede comprobar por sí mismo, deja el proyecto funcionando y se revisa de una vez.
- **Dos pasos son independientes** si ninguno necesita el resultado del otro, no tocan los mismos archivos ni recursos comunes, y el contrato entre ambos ya está fijado.

Cada caja muestra cómo se comprueba el paso, y en su detalle verás por qué depende de otros. El plan se rechaza si falta alguno de esos datos o si dos pasos sin orden entre sí anuncian el mismo archivo. Lo demás es criterio de Copilot: si un corte no te convence, usa **Pedir cambios** o [cámbialo tú](#cambiar-el-plan).

### Quién hace cada paso

| Opción | Qué ocurre |
| --- | --- |
| **Este agente** | Lo desarrolla la conversación que hizo el plan. |
| **Otra sesión de Copilot** | Se abre un chat nuevo con el encargo escrito. Pulsa Enter para enviarlo. |
| **Yo, por mi cuenta** | Lo desarrollas tú y pulsas **Marcar como terminado**. |
| **Yo, con código y guía** | Copilot no edita nada: te entrega el código fuente y las instrucciones. Puedes copiar cada fragmento o abrirlo como archivo. |

Los pasos que no dependen entre sí pueden avanzar a la vez. Con **Reasignar**, un paso en marcha vuelve a quedar pendiente; los cambios ya hechos en los archivos se conservan.

Para un cambio rápido sin plan, usa **Stepnod para Copilot: Pausar o reanudar el control**. Para quitarlo, **Stepnod para Copilot: Desactivar en este proyecto**.

## Qué cambia en tu proyecto

- `.mcp.json`: añade el servidor local `stepnod-copilot`.
- `.github/hooks/stepnod-copilot.json`: da a Copilot las instrucciones de Stepnod y bloquea ediciones y comandos a las sesiones sin un paso aprobado.
- `.stepnod-copilot/`: guarda el plan, tus decisiones y copias de los archivos de cada paso, para mostrarte los cambios. También los 20 últimos planes, con sus copias. Git ignora toda la carpeta.
- `.stepnod-reglas.md`: solo si escribes reglas. Al desactivar Stepnod no se borra.

Cada persona debe activar Stepnod en su copia del proyecto. Si no todo el equipo lo usa, no subas a Git la entrada `stepnod-copilot` de `.mcp.json`. El archivo de hooks no bloquea nada a quien no tenga Stepnod activado.

## Límites

- Con un paso aprobado, un comando puede cambiar cualquier archivo, aunque no esté anunciado. Sin Git, la revisión no lo detecta.
- Si dos pasos avanzan a la vez, un cambio hecho con un comando puede aparecer en el paso equivocado.
- La revisión no muestra las diferencias de archivos de más de 5 MB ni de los que ya tenían cambios sin confirmar en Git y se modificaron con un comando.
- El hook cubre las herramientas de edición y de terminal de Copilot, no las de otros servidores MCP.
- Los subagentes de Copilot pueden trabajar dentro del paso aprobado a su conversación. Los que estos lancen a su vez quedan bloqueados.
- El control no funciona si desactivas los hooks en VS Code (`chat.useHooks`). El modo **Local** del chat no es compatible.
- Si el hook tardara más de dos minutos en responder, Copilot seguiría sin esperar su decisión.
- Hay un solo plan activo por proyecto. Las demás sesiones deben tomar pasos de ese plan, no crear otro.
- Todas las sesiones trabajan sobre la misma carpeta. El control de archivos compartidos solo conoce los que Copilot anuncia.
- Cada sesión consume uso de tu plan de Copilot.
- En ventanas con varias carpetas solo se usa la primera.

## Desarrollo

Los arreglos de Pasos IA para Claude Code no llegan solos a este proyecto: hay que pasarlos a mano.

Con Node.js 22.18 o posterior: `npm install`, `npm test` y `npm run package` (genera `stepnod-copilot.vsix`).

Para publicar una versión:

1. Sube el número en `package.json`, `package-lock.json` y `src/servidor.ts`, y ejecuta `npm run package`.
2. Crea una Release en el repositorio indicado en `src/version.ts`, que debe ser público. La etiqueta debe ser el mismo número, por ejemplo `v0.1.0`; si no coinciden, el aviso de actualización se repetirá.
3. Adjunta `stepnod-copilot.vsix` y publícala como versión final, no como borrador ni "pre-release".
