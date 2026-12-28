// Copias de los archivos antes y después de cada paso, para que el usuario vea qué cambió.
// Viven en CARPETA/copias (Git la ignora) y se borran al presentar otro plan.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { AGENTE } from '#agente/agente';
import type { Cambio, Paso, Plan } from './nucleo.ts';
import { CARPETA, anunciado, bloqueos, dentro } from './nucleo.ts';

export type Lado = 'antes' | 'despues';
interface Ficha { archivo: string; existe: boolean; /** Demasiado grande para copiarlo: solo se sabe si cambió. */ sello?: string }
const MAXIMO = 5 * 1024 * 1024;

export const huella = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 20);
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

/** Borra las copias de los planes que no se indican. */
export function limpiarCopias(raiz: string, planes: string[]) {
  const dir = path.join(raiz, CARPETA, 'copias'), quedan = new Set(planes.map(huella));
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) if (!quedan.has(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
}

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
    // Al guardar otro paso en Git, sus archivos no son de este.
    const ajenos = new Set(plan.pasos.filter(q => q !== p).flatMap(q => q.cambios?.map(c => c.archivo) ?? []));
    try {
      for (const f of git(raiz, 'diff', '--name-only', '-z', '--no-renames', '--relative', cabeza, ahora.cabeza).toString().split('\0')) if (f && !ajenos.has(f)) candidatos.add(f);
    } catch { /* la cabeza anterior ya no existe */ }
  }
  // Lo que ya tiene copia, aquí o en otro paso, tiene dueño conocido.
  const conocidos = new Set(plan.pasos.flatMap(q => fichas(raiz, plan.id, q.id).map(f => f.archivo.toLowerCase())));
  const sinCopia: Cambio[] = [];
  for (const rel of [...candidatos].slice(0, 200)) {
    if (conocidos.has(rel.toLowerCase()) || rel.startsWith(`${CARPETA}/`) || (AGENTE.control as readonly string[]).includes(rel.toLowerCase())) continue;
    if (plan.pasos.some(q => q !== p && q.estado !== 'pendiente' && anunciado(raiz, q, path.join(raiz, rel)))) continue;
    if (archivos[rel] !== undefined) { // ya tenía cambios sin confirmar: no se sabe cómo era
      sinCopia.push({ archivo: rel, tipo: fs.existsSync(path.join(raiz, rel)) ? 'modificado' : 'borrado', anunciado: anunciado(raiz, p, path.join(raiz, rel)), visible: false });
      continue;
    }
    let datos: Buffer | undefined;
    // --filters: con los mismos finales de línea que en la carpeta de trabajo.
    try { datos = git(raiz, 'cat-file', '--filters', `${cabeza}:${prefijo}${rel}`); } catch { /* es nuevo */ }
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

/** Archivos que ya tenían cambios sin confirmar en Git al empezar el paso. */
export function suciosAntes(raiz: string, plan: Plan, p: Paso): string[] {
  try { return Object.keys((JSON.parse(fs.readFileSync(rutaGit(raiz, plan.id, p.id), 'utf8')) as EstadoGit | null)?.archivos ?? {}); } catch { return []; }
}

// --- Deshacer un paso -------------------------------------------------------

export interface Deshacer {
  /** Archivos que volverán a como estaban. */
  vuelven: Cambio[];
  /** De esos, los que alguien cambió después de terminar el paso. */
  tocados: string[];
  /** Cambiaron, pero no hay copia para devolverlos. */
  sinCopia: string[];
}

const apartada = (raiz: string, plan: string, paso: string) => carpeta(raiz, plan, paso) + '-deshecho';
const contenido = (abs: string) => fs.statSync(abs, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(abs) : undefined;
const iguales = (a?: Buffer, b?: Buffer) => a && b ? a.equals(b) : a === b;

export const sePuedeDeshacer = (raiz: string, plan: Plan, p: Paso) =>
  !!p.vigilado && (p.estado === 'revision' || p.estado === 'hecho' || p.estado === 'en_desarrollo') && fs.existsSync(carpeta(raiz, plan.id, p.id));

export function prepararDeshacer(raiz: string, plan: Plan, p: Paso): Deshacer {
  // Un paso a medias todavía no tiene la lista de cambios.
  const cambios = p.estado === 'en_desarrollo' ? calcularCambios(raiz, plan, p, estadoGit(raiz)) : p.cambios ?? [];
  const vuelven = cambios.filter(c => c.visible);
  const tocados = vuelven.filter(c => {
    const hoy = contenido(path.join(raiz, c.archivo));
    return !iguales(hoy, leerCopia(raiz, plan.id, p.id, 'despues', c.archivo)?.datos) && !iguales(hoy, leerCopia(raiz, plan.id, p.id, 'antes', c.archivo)?.datos);
  }).map(c => c.archivo);
  return { vuelven, tocados, sinCopia: cambios.filter(c => !c.visible).map(c => c.archivo) };
}

function poner(abs: string, datos: Buffer | undefined) {
  if (datos) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, datos); }
  else fs.rmSync(abs, { force: true });
}

/** Escribe todos los archivos o ninguno. */
function ponerTodos(raiz: string, lista: { archivo: string; datos?: Buffer }[]) {
  const previos = lista.map(x => ({ archivo: x.archivo, datos: contenido(path.join(raiz, x.archivo)) }));
  try { for (const x of lista) poner(path.join(raiz, x.archivo), x.datos); } catch (e) {
    for (const x of previos) try { poner(path.join(raiz, x.archivo), x.datos); } catch { /* se informa del primer fallo */ }
    throw new Error(`no se han podido cambiar los archivos (${(e as Error).message}). Todo sigue como estaba.`);
  }
}

/** Devuelve los archivos a como estaban y aparta las copias, por si el usuario se arrepiente. */
export function deshacerArchivos(raiz: string, plan: Plan, p: Paso, archivos: string[]) {
  const lista = archivos.map(archivo => {
    const antes = leerCopia(raiz, plan.id, p.id, 'antes', archivo);
    if (!antes || antes.sello) throw new Error(`falta la copia de ${archivo}.`);
    guardarCopia(raiz, plan.id, p.id, 'despues', path.join(raiz, archivo)); // incluye lo que se cambió después
    return { archivo, datos: antes.datos };
  });
  fs.writeFileSync(path.join(carpeta(raiz, plan.id, p.id), 'paso.json'), JSON.stringify({ paso: p, archivos }));
  ponerTodos(raiz, lista);
  fs.rmSync(apartada(raiz, plan.id, p.id), { recursive: true, force: true });
  fs.renameSync(carpeta(raiz, plan.id, p.id), apartada(raiz, plan.id, p.id));
}

export const sePuedeRecuperar = (raiz: string, plan: Plan, p: Paso) =>
  !!p.deshecho && p.estado === 'pendiente' && !bloqueos(plan, p).length && fs.existsSync(path.join(apartada(raiz, plan.id, p.id), 'paso.json')) && !fs.existsSync(carpeta(raiz, plan.id, p.id));

/** Lo contrario de deshacerArchivos. Devuelve el paso tal como estaba. */
export function recuperarArchivos(raiz: string, plan: Plan, p: Paso): Paso {
  const dir = apartada(raiz, plan.id, p.id), suya = carpeta(raiz, plan.id, p.id);
  const { paso, archivos } = JSON.parse(fs.readFileSync(path.join(dir, 'paso.json'), 'utf8')) as { paso: Paso; archivos: string[] };
  fs.renameSync(dir, suya);
  try {
    const lista = archivos.map(archivo => {
      if (!iguales(contenido(path.join(raiz, archivo)), leerCopia(raiz, plan.id, p.id, 'antes', archivo)?.datos)) {
        throw new Error(`${archivo} ha cambiado desde que deshiciste el paso, y recuperarlo borraría ese cambio.`);
      }
      return { archivo, datos: leerCopia(raiz, plan.id, p.id, 'despues', archivo)?.datos };
    });
    ponerTodos(raiz, lista);
  } catch (e) { fs.renameSync(suya, dir); throw e; }
  return paso;
}
