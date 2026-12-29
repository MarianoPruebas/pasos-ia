# Pasos IA y Stepnod

Dos extensiones de VS Code que muestran el plan de un agente de IA como un diagrama de cajas. Apruebas cada paso, eliges quién lo hace y cómo se comprueba.

| Extensión | Agente | Guía de uso | Descarga |
| --- | --- | --- | --- |
| **Pasos IA** | Claude Code | [Guía](agentes/claude/README.md) | [pasos-ia.vsix](https://github.com/MarianoPruebas/pasos-ia/releases/latest) |
| **Stepnod para Copilot** | GitHub Copilot | [Guía](agentes/copilot/README.md) | [stepnod-copilot.vsix](https://github.com/MarianoPruebas/stepnod-copilot/releases/latest) |

Las dos salen de este mismo código, que está en ambos repositorios. En un proyecto solo puede estar activa una de ellas.

## Desarrollo

Con Node.js 22.18 o posterior: `npm install`, `npm test` y `npm run package`, que genera los dos `.vsix`.

- `src/` y `media/`: todo lo común.
- `agentes/claude/` y `agentes/copilot/`: lo propio de cada una (nombre, versión, hook, cómo se activa y cómo se abre el chat). El código común lo importa como `#agente/...`.
- `manifiesto.ts` y `construir.mts`: generan cada extensión en `salida/`.
- `npm run test:vscode`: ejecuta `pruebas/vscode.cjs` con las dos extensiones, cada una en un VS Code aislado de tu configuración. Tarda algo más de un minuto, sobrescribe el portapapeles y no forma parte de `npm test`. Para probar solo una, añade `claude` o `copilot`. Si no encuentra VS Code, indica su ejecutable en la variable `VSCODE_EJECUTABLE`.

## Publicar una versión

1. Sube el número `version` en `agentes/claude/agente.ts` o `agentes/copilot/agente.ts`, y ejecuta `npm run package`.
2. Crea una Release en el repositorio de esa extensión. La etiqueta debe ser el mismo número, por ejemplo `v0.13.0`; si no coinciden, el aviso de actualización se repetirá.
3. Adjunta su `.vsix` y publícala como versión final, no como borrador ni "pre-release".

Sube el mismo código a los dos repositorios.
