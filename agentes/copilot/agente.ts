// Todo lo que distingue a la versión para GitHub Copilot. El código común lo importa como #agente/agente.
export const AGENTE = {
  /** Al publicar una versión solo hay que cambiar el número aquí. */
  version: '0.7.0',
  paquete: 'stepnod-copilot',
  repo: 'MarianoPruebas/stepnod-copilot',
  /** Nombre completo de la extensión, y el que se usa dentro de una frase. */
  producto: 'Stepnod para Copilot',
  marca: 'Stepnod',
  nombre: 'Copilot',
  programa: 'Copilot',
  unChat: 'un chat nuevo',
  elChat: 'el chat nuevo de Copilot',
  /** De los comandos, los ajustes y las vistas de VS Code. */
  prefijo: 'stepnodCopilot',
  carpeta: '.stepnod-copilot',
  reglas: '.stepnod-reglas.md',
  servidor: 'stepnod-copilot',
  /** Copilot no entrega al modelo las instrucciones del servidor MCP: las añade el hook al empezar la sesión. */
  instruccionesEnMcp: false,
  /** Archivos con los que se podría apagar el control. En minúsculas. */
  control: ['.github/hooks/stepnod-copilot.json', '.github/copilot/settings.json', '.github/copilot/settings.local.json'],
  comandoProhibido: /\.stepnod\b|stepnod-copilot\.json|copilot[\\/]settings/i,
  herramienta: (nombre: string) => `stepnod-copilot-${nombre}`,
  presentacion: 'Stepnod (herramientas "stepnod-copilot")',
  investigar: 'leyendo y buscando en los archivos, sin comandos',
  notaSubagentes: 'Los subagentes solo pueden editar dentro del paso que tengas aprobado, y no manejan el plan.\n\n',
};
