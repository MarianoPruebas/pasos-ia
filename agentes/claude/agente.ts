// Todo lo que distingue a la versión para Claude Code. El código común lo importa como #agente/agente.
export const AGENTE = {
  /** Al publicar una versión solo hay que cambiar el número aquí. */
  version: '0.17.1',
  paquete: 'pasos-ia',
  repo: 'MarianoPruebas/pasos-ia',
  /** Nombre completo de la extensión, y el que se usa dentro de una frase. */
  producto: 'Pasos IA',
  marca: 'Pasos IA',
  nombre: 'Claude',
  programa: 'Claude Code',
  unChat: 'una pestaña nueva',
  elChat: 'la pestaña nueva de Claude',
  /** De los comandos, los ajustes y las vistas de VS Code. */
  prefijo: 'pasos',
  carpeta: '.pasos',
  reglas: '.pasos-reglas.md',
  servidor: 'pasos',
  instruccionesEnMcp: true,
  /** Archivos con los que se podría apagar el control. En minúsculas. */
  control: ['.claude/settings.local.json'],
  comandoProhibido: /\.pasos\b|settings\.local\.json/i,
  herramienta: (nombre: string) => `mcp__pasos__${nombre}`,
  presentacion: 'Pasos IA',
  investigar: 'con Read, Grep y Glob',
  notaSubagentes: '',
};
