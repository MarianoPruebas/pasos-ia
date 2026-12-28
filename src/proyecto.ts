// Conecta y desconecta Copilot en un proyecto, respetando la configuración existente.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARPETA, HOOKS } from './nucleo';

const SERVIDOR = 'stepnod-copilot';
type Json = Record<string, any>;

function leerJson(f: string): Json {
  if (!fs.existsSync(f)) return {};
  const t = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  if (!t.trim()) return {};
  try {
    const v = JSON.parse(t);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* se informa abajo */ }
  throw new Error(`${path.basename(f)} no contiene JSON válido. Corrígelo y vuelve a intentarlo.`);
}
function guardarJson(f: string, v: Json) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = JSON.stringify(v, null, 2) + '\n';
  if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== t) fs.writeFileSync(f, t);
}
const rutaMcp = (raiz: string) => path.join(raiz, '.mcp.json');
const rutaHooks = (raiz: string) => path.join(raiz, ...HOOKS.split('/'));

// Copilot deja pasar la herramienta si el hook agota su tiempo, así que se le da margen de sobra.
// Si este archivo llega por Git a quien no usa Stepnod, el script no existe y no se bloquea nada.
const lanzar = (extra: Json = {}) => [{
  type: 'command',
  bash: `if [ -f ${CARPETA}/bin/hook.cjs ]; then node ${CARPETA}/bin/hook.cjs; fi`,
  powershell: `if (Test-Path ${CARPETA}/bin/hook.cjs) { node ${CARPETA}/bin/hook.cjs; exit $LASTEXITCODE }`,
  timeoutSec: 120,
  ...extra,
}];
const NUESTROS: Json = {
  version: 1,
  hooks: {
    SessionStart: lanzar(),
    Stop: lanzar(),
    // Copilot da a los hooks los nombres de Claude (Edit, Bash); se incluyen también los suyos.
    PreToolUse: lanzar({ matcher: `Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell|create|edit|str_replace_editor|apply_patch|bash|powershell|write_bash|write_powershell|${SERVIDOR}-.*` }),
  },
};

export const estaActivo = (raiz: string) => fs.existsSync(path.join(raiz, CARPETA, 'bin', 'servidor.cjs'));
/** La versión para Claude Code también la obedecería Copilot: las dos a la vez se bloquean entre sí. */
export const usaVersionClaude = (raiz: string) => fs.existsSync(path.join(raiz, '.pasos', 'bin', 'hook.cjs'));

export function copiarScripts(raiz: string, dist: string) {
  const bin = path.join(raiz, CARPETA, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(raiz, CARPETA, '.gitignore'), '*\n');
  for (const f of ['servidor.cjs', 'hook.cjs']) fs.copyFileSync(path.join(dist, f), path.join(bin, f));
}

/** Pone al día un proyecto activado con una versión anterior de la extensión. */
export function actualizar(raiz: string, dist: string) {
  copiarScripts(raiz, dist);
  if (fs.existsSync(rutaHooks(raiz))) guardarJson(rutaHooks(raiz), NUESTROS); // si no está, el usuario lo quitó a mano
}

export function conectar(raiz: string, dist: string) {
  const mcp = leerJson(rutaMcp(raiz)); // antes de escribir nada, por si es inválido
  copiarScripts(raiz, dist);
  (mcp.mcpServers ??= {})[SERVIDOR] = { type: 'stdio', command: 'node', args: [`${CARPETA}/bin/servidor.cjs`], tools: ['*'], deferTools: 'never', timeout: 30 * 60_000 };
  guardarJson(rutaHooks(raiz), NUESTROS);
  guardarJson(rutaMcp(raiz), mcp);
}

export function desconectar(raiz: string) {
  const mcp = leerJson(rutaMcp(raiz));
  if (mcp.mcpServers?.[SERVIDOR]) {
    delete mcp.mcpServers[SERVIDOR];
    guardarJson(rutaMcp(raiz), mcp);
  }
  fs.rmSync(rutaHooks(raiz), { force: true });
  for (const d of ['.github/hooks', '.github']) try { fs.rmdirSync(path.join(raiz, d)); } catch { break; } // solo si han quedado vacías
  fs.rmSync(path.join(raiz, CARPETA), { recursive: true, force: true });
}
