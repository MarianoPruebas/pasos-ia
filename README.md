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

### Revisar el resultado

Al aceptar un paso puedes escribir **indicaciones** para quien lo haga y elegir si quieres **revisar el resultado al terminar**. Pasos IA recuerda tu última elección.

Si lo revisas, al acabar verás el resumen, qué dio la comprobación según Claude y los archivos cambiados. Pulsa uno para ver la diferencia. Después elige **Dar por bueno** o **Pedir correcciones**. Los pasos que dependen de él esperan a tu respuesta.

### Archivos no anunciados

Durante un paso, Claude solo puede editar los archivos que anunció. Si necesita otro, te pide permiso en el diagrama. Los comandos no se pueden limitar así: si uno cambia un archivo no anunciado, lo verás marcado en la revisión, siempre que el proyecto use Git.

### Moverse por el diagrama

- La barra **Te toca a ti** cuenta lo que espera algo de ti. **Siguiente** salta de un paso a otro.
- Al pulsar una caja se resaltan los pasos que necesita y los que dependen de ella. Pulsa el fondo o `Esc` para quitarlo.
- Arrastra el fondo para moverte. Haz zoom con los botones o con `Ctrl` y la rueda; **Ajustar** muestra el plan entero.
- **Compacta** deja cada caja en una línea y **Vertical** ordena el diagrama de arriba abajo.
- Arrastra el borde del panel de detalle para cambiar su ancho.

El color indica de quién es el turno: amarillo, tuyo; azul, de Claude; verde, terminado; gris, bloqueado u omitido.

### Volver a abrir el diagrama

Pulsa el icono de Pasos IA en la barra lateral izquierda: verás la lista de pasos y se abrirá el diagrama. Pulsa un paso de la lista para ir a su caja. Cerrar el diagrama no borra el plan.

### Cómo se divide el trabajo

Claude recibe estos criterios antes de crear el plan:

- **Un buen paso** tiene un solo resultado, se puede comprobar por sí mismo, deja el proyecto funcionando y se revisa de una vez.
- **Dos pasos son independientes** si ninguno necesita el resultado del otro, no tocan los mismos archivos ni recursos comunes, y el contrato entre ambos ya está fijado.

Cada caja muestra cómo se comprueba el paso, y en su detalle verás por qué depende de otros. El plan se rechaza si falta alguno de esos datos o si dos pasos sin orden entre sí anuncian el mismo archivo. Lo demás es criterio de Claude: si un corte no te convence, usa **Pedir cambios**.

### Quién hace cada paso

| Opción | Qué ocurre |
| --- | --- |
| **Este agente** | Lo desarrolla la conversación que hizo el plan. |
| **Otra sesión de Claude** | Se abre una pestaña nueva con el encargo escrito. Pulsa Enter para enviarlo. |
| **Yo, por mi cuenta** | Lo desarrollas tú y pulsas **Marcar como terminado**. |
| **Yo, con código y guía** | Claude no edita nada: te entrega el código fuente y las instrucciones. Puedes copiar cada fragmento o abrirlo como archivo. |

Los pasos que no dependen entre sí pueden avanzar a la vez. Con **Reasignar**, un paso en marcha vuelve a quedar pendiente; los cambios ya hechos en los archivos se conservan.

Para un cambio rápido sin plan, usa **Pasos IA: Pausar o reanudar el control**. Para quitarlo, **Pasos IA: Desactivar en este proyecto**.

## Qué cambia en tu proyecto

- `.mcp.json`: añade el servidor local `pasos`.
- `.claude/settings.local.json`: permite ese servidor y añade un hook que bloquea ediciones y comandos a las sesiones sin un paso aprobado.
- `.pasos/`: guarda el plan, tus decisiones y copias de los archivos de cada paso, para mostrarte los cambios. Las copias se borran al crear otro plan. Git ignora toda la carpeta.

Cada persona debe activar Pasos IA en su copia del proyecto. Si no todo el equipo lo usa, no subas a Git la entrada `pasos` de `.mcp.json`.

## Límites

- Con un paso aprobado, un comando puede cambiar cualquier archivo, aunque no esté anunciado. Sin Git, la revisión no lo detecta.
- Si dos pasos avanzan a la vez, un cambio hecho con un comando puede aparecer en el paso equivocado.
- La revisión no muestra las diferencias de archivos de más de 5 MB ni de los que ya tenían cambios sin confirmar en Git y se modificaron con un comando.
- El hook cubre las herramientas de edición y de terminal de Claude Code, no las de otros servidores MCP.
- Hay un solo plan por proyecto. Las demás sesiones deben tomar pasos de ese plan, no crear otro.
- Todas las sesiones trabajan sobre la misma carpeta. El control de archivos compartidos solo conoce los que Claude anuncia.
- Cada sesión consume uso de tu cuenta de Claude.
- En ventanas con varias carpetas solo se usa la primera.

## Desarrollo

Con Node.js 22.18 o posterior: `npm install`, `npm test` y `npm run package` (genera `pasos-ia.vsix`).

Para publicar una versión:

1. Sube el número en `package.json`, `package-lock.json` y `src/servidor.ts`, y ejecuta `npm run package`.
2. Crea una Release en el repositorio indicado en `src/version.ts`, que debe ser público. La etiqueta debe ser el mismo número, por ejemplo `v0.5.0`; si no coinciden, el aviso de actualización se repetirá.
3. Adjunta `pasos-ia.vsix` y publícala como versión final, no como borrador ni "pre-release".
