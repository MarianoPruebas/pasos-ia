// Guarda en Git los archivos de un paso, y solo esos. Nunca sube nada.
import { execFile, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { estadoGit, prepararDeshacer, suciosAntes } from './copias';
import { Paso, Plan } from './nucleo';

export interface Preparado {
  rama: string;
  archivos: string[];
  /** De esos, los que llevan también cambios que no son del paso. */
  mezclados: string[];
}

const consultas = new Map<string, { cuando: number; hay: boolean }>();
/** Si el proyecto usa Git y ya tiene algún commit. Se recuerda un rato: se pregunta en cada repintado. */
export function hayGit(raiz: string): boolean {
  const c = consultas.get(raiz);
  if (c && Date.now() - c.cuando < (c.hay ? 30_000 : 5000)) return c.hay;
  let hay = true;
  try { execFileSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { cwd: raiz, timeout: 2500, windowsHide: true, stdio: 'ignore' }); } catch { hay = false; }
  consultas.set(raiz, { cuando: Date.now(), hay });
  return hay;
}

/** Los textos van por la entrada estándar: una lista larga de archivos no cabe en la línea de comandos. */
const git = (raiz: string, args: string[], entrada?: string) => new Promise<string>((ok, mal) => {
  const h = execFile('git', ['--literal-pathspecs', '-c', 'core.quotepath=false', ...args], {
    cwd: raiz, timeout: 120_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }, (e, salida, error) => e ? mal(new Error((error.trim() || salida.trim() || e.message).split('\n').slice(-12).join('\n'))) : ok(salida));
  h.stdin!.on('error', () => { /* terminó sin leerla */ });
  h.stdin!.end(entrada ?? '');
});
const POR_ENTRADA = ['--pathspec-from-file=-', '--pathspec-file-nul'];

export async function prepararCommit(raiz: string, plan: Plan, p: Paso): Promise<Preparado> {
  const hoy = estadoGit(raiz);
  if (!hoy) throw new Error('Git no responde en este proyecto o todavía no tiene ningún commit.');
  const archivos = (p.cambios ?? []).map(c => c.archivo).filter(a => hoy.archivos[a] !== undefined);
  if (!archivos.length) throw new Error('los archivos de este paso no tienen cambios pendientes: ya están guardados en Git, o Git los ignora.');
  const otros = new Set([...suciosAntes(raiz, plan, p), ...prepararDeshacer(raiz, plan, p).tocados]);
  const rama = (await git(raiz, ['branch', '--show-current'])).trim() || 'ninguna (HEAD suelta)';
  return { rama, archivos, mezclados: archivos.filter(a => otros.has(a)) };
}

/** Hace el commit y devuelve su identificador. Lo que el usuario tuviera preparado de otros archivos se queda igual. */
export async function hacerCommit(raiz: string, mensaje: string, archivos: string[]): Promise<string> {
  const lista = (x: string[]) => x.join('\0') + '\0';
  const sinSeguir = new Set((await git(raiz, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0'));
  const nuevos = archivos.filter(a => sinSeguir.has(a) && fs.existsSync(path.join(raiz, a)));
  if (nuevos.length) await git(raiz, ['add', '--intent-to-add', ...POR_ENTRADA], lista(nuevos));
  try {
    await git(raiz, ['commit', '-q', '--only', '-m', mensaje, ...POR_ENTRADA], lista(archivos));
  } catch (e) {
    if (nuevos.length) await git(raiz, ['reset', '-q', ...POR_ENTRADA], lista(nuevos)).catch(() => {});
    throw e;
  }
  return (await git(raiz, ['rev-parse', '--short', 'HEAD'])).trim();
}
