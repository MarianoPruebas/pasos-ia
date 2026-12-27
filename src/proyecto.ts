// Conecta y desconecta Claude Code en un proyecto, respetando la configuración existente.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARPETA } from './nucleo';

const MARCA = `${CARPETA}/bin/hook.cjs`;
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
  fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
}
const rutas = (raiz: string) => ({
  mcp: path.join(raiz, '.mcp.json'),
  ajustes: path.join(raiz, '.claude', 'settings.local.json'),
});
const esNuestro = (grupo: Json) => JSON.stringify(grupo).includes(MARCA);

function ponerHook(aj: Json) {
  aj.hooks ??= {};
  aj.hooks.PreToolUse = [
    ...(aj.hooks.PreToolUse ?? []).filter((g: Json) => !esNuestro(g)),
    {
      matcher: '^(Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell|mcp__pasos__.*)$',
      hooks: [{ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/${MARCA}`] }],
    },
  ];
}

export const estaActivo = (raiz: string) => fs.existsSync(path.join(raiz, CARPETA, 'bin', 'servidor.cjs'));

export function copiarScripts(raiz: string, dist: string) {
  const bin = path.join(raiz, CARPETA, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(raiz, CARPETA, '.gitignore'), '*\n');
  for (const f of ['servidor.cjs', 'hook.cjs']) fs.copyFileSync(path.join(dist, f), path.join(bin, f));
}

/** Pone al día un proyecto activado con una versión anterior de la extensión. */
export function actualizar(raiz: string, dist: string) {
  copiarScripts(raiz, dist);
  const { ajustes } = rutas(raiz);
  const aj = leerJson(ajustes);
  if (!aj.hooks?.PreToolUse?.some(esNuestro)) return; // el usuario lo quitó a mano
  const antes = JSON.stringify(aj);
  ponerHook(aj);
  if (JSON.stringify(aj) !== antes) guardarJson(ajustes, aj);
}

export function conectar(raiz: string, dist: string) {
  const r = rutas(raiz);
  // Se leen los dos antes de escribir, para no dejarlo a medias si uno es inválido.
  const mcp = leerJson(r.mcp), aj = leerJson(r.ajustes);
  copiarScripts(raiz, dist);

  (mcp.mcpServers ??= {}).pasos = { command: 'node', args: [`\${CLAUDE_PROJECT_DIR:-.}/${CARPETA}/bin/servidor.cjs`] };

  ponerHook(aj);
  aj.enabledMcpjsonServers = [...new Set([...(aj.enabledMcpjsonServers ?? []), 'pasos'])];
  aj.permissions ??= {};
  aj.permissions.allow = [...new Set([...(aj.permissions.allow ?? []), 'mcp__pasos'])];

  guardarJson(r.ajustes, aj);
  guardarJson(r.mcp, mcp);
}

export function desconectar(raiz: string) {
  const r = rutas(raiz);
  const mcp = leerJson(r.mcp), aj = leerJson(r.ajustes);
  if (mcp.mcpServers?.pasos) {
    delete mcp.mcpServers.pasos;
    guardarJson(r.mcp, mcp);
  }
  if (aj.hooks?.PreToolUse) aj.hooks.PreToolUse = aj.hooks.PreToolUse.filter((g: Json) => !esNuestro(g));
  if (aj.enabledMcpjsonServers) aj.enabledMcpjsonServers = aj.enabledMcpjsonServers.filter((x: string) => x !== 'pasos');
  if (aj.permissions?.allow) aj.permissions.allow = aj.permissions.allow.filter((x: string) => x !== 'mcp__pasos');
  if (fs.existsSync(r.ajustes)) guardarJson(r.ajustes, aj);
  fs.rmSync(path.join(raiz, CARPETA), { recursive: true, force: true });
}
