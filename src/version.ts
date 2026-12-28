// Busca y descarga versiones nuevas publicadas en GitHub Releases. No envía ningún dato del usuario ni del proyecto.
import { createHash } from 'node:crypto';
import { AGENTE } from '#agente/agente';

/** Repositorio donde se publican las versiones. Tiene que ser público: se consulta sin iniciar sesión. */
export const REPO = AGENTE.repo;

export interface Version { version: string; notas: string; url: string; sha256: string }

const numeros = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);

export function esMayor(a: string, b: string): boolean {
  const x = numeros(a), y = numeros(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, j) => n !== y[j]);
  return i >= 0 && x[i] > y[i];
}

async function pedir(url: string, ms: number): Promise<Response> {
  const r = await fetch(url, { headers: { 'User-Agent': 'vscode-extension' }, signal: AbortSignal.timeout(ms) });
  if (r.status === 404) throw new Error('no hay ninguna versión publicada o el repositorio no es público.');
  if (!r.ok) throw new Error(`GitHub respondió ${r.status}.`);
  return r;
}

/** La última versión publicada, si es posterior a la instalada. */
export async function buscarVersion(actual: string): Promise<Version | undefined> {
  const d = await (await pedir(`https://api.github.com/repos/${REPO}/releases/latest`, 20_000)).json() as {
    tag_name: string; html_url: string; assets: { name: string; browser_download_url: string; digest?: string | null }[];
  };
  if (!numeros(d.tag_name)) throw new Error(`la etiqueta publicada, "${d.tag_name}", no es un número de versión como v1.2.3.`);
  if (!esMayor(d.tag_name, actual)) return undefined;
  const a = d.assets.find(x => x.name.endsWith('.vsix'));
  if (!a) throw new Error(`la versión ${d.tag_name} no tiene ningún .vsix adjunto.`);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1];
  if (!sha256 || !a.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`)) {
    throw new Error(`no se puede comprobar el archivo de la versión ${d.tag_name}.`);
  }
  return { version: d.tag_name.replace(/^v/, ''), notas: d.html_url, url: a.browser_download_url, sha256 };
}

/** Descarga el .vsix y comprueba que es exactamente el que se publicó. */
export async function descargar(v: Version): Promise<Buffer> {
  const datos = Buffer.from(await (await pedir(v.url, 120_000)).arrayBuffer());
  if (createHash('sha256').update(datos).digest('hex') !== v.sha256) throw new Error('la descarga está dañada. Vuelve a intentarlo.');
  return datos;
}
