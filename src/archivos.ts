// Archivos de configuración del proyecto y scripts que la extensión deja en él.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARPETA } from './nucleo';

export type Json = Record<string, any>;

export function leerJson(f: string): Json {
  if (!fs.existsSync(f)) return {};
  const t = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  if (!t.trim()) return {};
  try {
    const v = JSON.parse(t);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* se informa abajo */ }
  throw new Error(`${path.basename(f)} no contiene JSON válido. Corrígelo y vuelve a intentarlo.`);
}
export function guardarJson(f: string, v: Json) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = JSON.stringify(v, null, 2) + '\n';
  if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== t) fs.writeFileSync(f, t);
}

export const estaActivo = (raiz: string) => fs.existsSync(path.join(raiz, CARPETA, 'bin', 'servidor.cjs'));

export function copiarScripts(raiz: string, dist: string) {
  const bin = path.join(raiz, CARPETA, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(raiz, CARPETA, '.gitignore'), '*\n');
  for (const f of ['servidor.cjs', 'hook.cjs']) fs.copyFileSync(path.join(dist, f), path.join(bin, f));
}
