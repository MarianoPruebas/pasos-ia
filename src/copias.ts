// Copias de los archivos antes y después de cada paso, para que el usuario vea qué cambió.
// Viven en .pasos/copias (Git la ignora) y se borran al presentar otro plan.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { CARPETA, Cambio, Paso, Plan, anunciado, dentro } from './nucleo';

export type Lado = 'antes' | 'despues';
interface Ficha { archivo: string; existe: boolean; /** Demasiado grande para copiarlo: solo se sabe si cambió. */ sello?: string }
const MAXIMO = 5 * 1024 * 1024;

const huella = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 20);
const carpeta = (raiz: string, plan: string, paso: string) => path.join(raiz, CARPETA, 'copias', huella(plan), huella(paso));
const relativa = (raiz: string, abs: string) => path.relative(raiz, abs).split(path.sep).join('/');
const base = (raiz: string, plan: string, paso: string, lado: Lado, rel: string) =>
  path.join(carpeta(raiz, plan, paso), lado, huella(process.platform === 'linux' ? rel : rel.toLowerCase()));
const sello = (s: fs.Stats) => `${s.mtimeMs}:${s.size}`;

function escribir(raiz: string, plan: string, paso: string, lado: Lado, rel: string, ficha: Ficha, datos?: Buffer) {
  const b = base(raiz, plan, paso, lado, rel);
  fs.mkdirSync(path.dirname(b), { recursive: true });
  // "antes" es siempre la primera copia: lo que había al empezar el paso.
  const flag = lado === 'antes' ? 'wx' : 'w';
  try {
    if (datos) fs.writeFileSync(b + '.bin', datos, { flag });
    fs.writeFileSync(b + '.json', JSON.stringify(ficha), { flag });
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
}

export function guardarCopia(raiz: string, plan: string, paso: string, lado: Lado, abs: string) {
  const rel = relativa(raiz, abs);
  if (lado === 'antes' && fs.existsSync(base(raiz, plan, paso, lado, rel) + '.json')) return;
  const s = fs.statSync(abs, { throwIfNoEntry: false });
  if (s && !s.isFile()) return;
  if (s && s.size > MAXIMO) return escribir(raiz, plan, paso, lado, rel, { archivo: rel, existe: true, sello: sello(s) });
  escribir(raiz, plan, paso, lado, rel, { archivo: rel, existe: !!s }, s ? fs.readFileSync(abs) : undefined);
}

export function leerCopia(raiz: string, plan: string, paso: string, lado: Lado, rel: string): (Ficha & { datos?: Buffer }) | undefined {
  const b = base(raiz, plan, paso, lado, rel);
  try {
    const f = JSON.parse(fs.readFileSync(b + '.json', 'utf8')) as Ficha;
    return { ...f, datos: f.existe && !f.sello ? fs.readFileSync(b + '.bin') : undefined };
  } catch { return undefined; }
}

function fichas(raiz: string, plan: string, paso: string): Ficha[] {
  const d = path.join(carpeta(raiz, plan, paso), 'antes');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')) as Ficha);
}

export const borrarCopias = (raiz: string) => fs.rmSync(path.join(raiz, CARPETA, 'copias'), { recursive: true, force: true });

/** Archivos con cambios según Git. Descubre lo que se modificó con comandos, que el hook no ve. */
export interface EstadoGit { cabeza: string; prefijo: string; archivos: Record<string, string> }

const git = (raiz: string, ...args: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args], {
  cwd: raiz, timeout: 2500, maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
});

export function estadoGit(raiz: string): EstadoGit | undefined {
  try {
    const prefijo = git(raiz, 'rev-parse', '--show-prefix').toString().trim();
    const cabeza = git(raiz, 'rev-parse', 'HEAD').toString().trim();
    const archivos: Record<string, string> = {};
    // --no-renames: cada entrada es "XY ruta", con la ruta desde la raíz del repositorio.
    for (const l of git(raiz, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', '.').toString().split('\0')) {
      const rel = l.slice(3 + prefijo.length);
      if (!rel) continue;
      const s = fs.statSync(path.join(raiz, rel), { throwIfNoEntry: false });
      if (!s || s.isFile()) archivos[rel] = s ? sello(s) : 'borrado';
    }
    return { cabeza, prefijo, archivos };
  } catch { return undefined; } // sin Git, sin commits o demasiado lento
}

const rutaGit = (raiz: string, plan: string, paso: string) => path.join(carpeta(raiz, plan, paso), 'git.json');

/** Al empezar: copia lo anunciado y anota cómo estaba Git. Si el paso ya se había empezado, conserva lo primero. */
export function prepararCopias(raiz: string, plan: Plan, p: Paso) {
  fs.mkdirSync(carpeta(raiz, plan.id, p.id), { recursive: true });
  for (const a of p.archivos) {
    const abs = dentro(raiz, a);
    if (abs && !/[*?]/.test(a)) guardarCopia(raiz, plan.id, p.id, 'antes', abs);
  }
  if (!fs.existsSync(rutaGit(raiz, plan.id, p.id))) fs.writeFileSync(rutaGit(raiz, plan.id, p.id), JSON.stringify(estadoGit(raiz) ?? null));
}

/** Lo que Git ve cambiado desde que empezó el paso y no pasó por el hook. */
function anadirDeGit(raiz: string, plan: Plan, p: Paso, ahora: EstadoGit | undefined): Cambio[] {
  let antes: EstadoGit | null = null;
  try { antes = JSON.parse(fs.readFileSync(rutaGit(raiz, plan.id, p.id), 'utf8')); } catch { /* sin datos */ }
  if (!antes || !ahora) return [];
  const { cabeza, prefijo, archivos } = antes;
  const candidatos = new Set(Object.keys({ ...archivos, ...ahora.archivos }).filter(f => archivos[f] !== ahora.archivos[f]));
  if (ahora.cabeza !== cabeza) { // hubo commits
    try {
      for (const f of git(raiz, 'diff', '--name-only', '-z', '--no-renames', '--relative', cabeza, ahora.cabeza).toString().split('\0')) if (f) candidatos.add(f);
    } catch { /* la cabeza anterior ya no existe */ }
  }
  // Lo que ya tiene copia, aquí o en otro paso, tiene dueño conocido.
  const conocidos = new Set(plan.pasos.flatMap(q => fichas(raiz, plan.id, q.id).map(f => f.archivo.toLowerCase())));
  const sinCopia: Cambio[] = [];
  for (const rel of [...candidatos].slice(0, 200)) {
    if (conocidos.has(rel.toLowerCase()) || rel.startsWith(`${CARPETA}/`) || rel === '.claude/settings.local.json') continue;
    if (plan.pasos.some(q => q !== p && q.estado !== 'pendiente' && anunciado(raiz, q, path.join(raiz, rel)))) continue;
    if (archivos[rel] !== undefined) { // ya tenía cambios sin confirmar: no se sabe cómo era
      sinCopia.push({ archivo: rel, tipo: fs.existsSync(path.join(raiz, rel)) ? 'modificado' : 'borrado', anunciado: anunciado(raiz, p, path.join(raiz, rel)), visible: false });
      continue;
    }
    let datos: Buffer | undefined;
    try { datos = git(raiz, 'show', `${cabeza}:${prefijo}${rel}`); } catch { /* es nuevo */ }
    escribir(raiz, plan.id, p.id, 'antes', rel, { archivo: rel, existe: !!datos }, datos);
  }
  return sinCopia;
}

/** Compara el proyecto con las copias iniciales y guarda cómo ha quedado. */
export function calcularCambios(raiz: string, plan: Plan, p: Paso, ahora: EstadoGit | undefined): Cambio[] {
  const cambios = anadirDeGit(raiz, plan, p, ahora);
  for (const f of fichas(raiz, plan.id, p.id)) {
    const abs = path.join(raiz, f.archivo);
    guardarCopia(raiz, plan.id, p.id, 'despues', abs);
    const a = leerCopia(raiz, plan.id, p.id, 'antes', f.archivo), d = leerCopia(raiz, plan.id, p.id, 'despues', f.archivo);
    if (!a || !d || (!a.existe && !d.existe)) continue;
    if (a.existe && d.existe && (a.datos && d.datos ? a.datos.equals(d.datos) : a.sello === d.sello)) continue;
    cambios.push({
      archivo: f.archivo, tipo: !a.existe ? 'nuevo' : !d.existe ? 'borrado' : 'modificado',
      anunciado: anunciado(raiz, p, abs), visible: !a.sello && !d.sello,
    });
  }
  return cambios.sort((x, y) => Number(x.anunciado) - Number(y.anunciado) || x.archivo.localeCompare(y.archivo));
}
