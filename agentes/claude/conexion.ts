// Conecta y desconecta Claude Code en un proyecto, respetando la configuración existente.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Json, copiarScripts, guardarJson, leerJson } from '../../src/archivos';
import { CARPETA } from '../../src/nucleo';

const MARCA = `${CARPETA}/bin/hook.cjs`;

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

export const DETALLE_ACTIVAR = 'Se añadirá a .mcp.json y .claude/settings.local.json un servidor local (con sus herramientas ya permitidas) y un hook que impide a Claude editar archivos o ejecutar comandos sin un paso aprobado.';
/** Copilot también obedecería el hook de Claude: las dos versiones a la vez se bloquean entre sí. */
export const incompatible = (raiz: string) => fs.existsSync(path.join(raiz, '.stepnod-copilot', 'bin', 'hook.cjs')) ? 'Stepnod para Copilot' : undefined;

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

/** Qué falta o sobra en la configuración para que Claude Code use el control. */
export function revisarConexion(raiz: string): string[] {
  const r = rutas(raiz), mcp = leerJson(r.mcp), aj = leerJson(r.ajustes), bueno: Json = {}, faltan: string[] = [];
  ponerHook(bueno);
  if (!mcp.mcpServers?.pasos) faltan.push('falta el servidor en .mcp.json');
  if (JSON.stringify(aj.hooks?.PreToolUse?.filter(esNuestro)) !== JSON.stringify(bueno.hooks.PreToolUse)) faltan.push('falta el control en .claude/settings.local.json');
  if (!aj.enabledMcpjsonServers?.includes('pasos') || aj.disabledMcpjsonServers?.includes('pasos')) faltan.push('el servidor no está permitido');
  return faltan;
}
/** Claude Code admite apagar todos los hooks. Volver a conectar no lo arregla: es una decisión del usuario. */
export function hooksApagados(raiz: string, personal: string): string | undefined {
  return ([['.claude/settings.local.json', rutas(raiz).ajustes], ['.claude/settings.json', path.join(raiz, '.claude', 'settings.json')], ['tus ajustes personales de Claude Code', path.join(personal, '.claude', 'settings.json')]] as const)
    .find(([, f]) => { try { return leerJson(f).disableAllHooks === true; } catch { return false; } })?.[0];
}

export function conectar(raiz: string, dist: string) {
  const r = rutas(raiz);
  // Se leen los dos antes de escribir, para no dejarlo a medias si uno es inválido.
  const mcp = leerJson(r.mcp), aj = leerJson(r.ajustes);
  copiarScripts(raiz, dist);

  (mcp.mcpServers ??= {}).pasos = { command: 'node', args: [`\${CLAUDE_PROJECT_DIR:-.}/${CARPETA}/bin/servidor.cjs`] };

  ponerHook(aj);
  aj.enabledMcpjsonServers = [...new Set([...(aj.enabledMcpjsonServers ?? []), 'pasos'])];
  if (aj.disabledMcpjsonServers) aj.disabledMcpjsonServers = aj.disabledMcpjsonServers.filter((x: string) => x !== 'pasos');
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
