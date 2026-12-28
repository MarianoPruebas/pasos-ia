// VS Code y Copilot dan ids distintos a la misma conversación. VS Code guarda la relación en su carpeta de datos,
// en agentSessionData/<id de VS Code>/session.db. Aquí solo se lee ese dato, nunca los mensajes.
import * as fs from 'node:fs';
import * as path from 'node:path';

const CARPETA = 'agentSessionData', UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const conocidas = new Map<string, string>();

function carpetaDeSesiones(desde: string): string | undefined {
  for (let d = desde; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, CARPETA))) return path.join(d, CARPETA);
    if (path.dirname(d) === d) return undefined;
  }
}
const fecha = (f: string) => Math.max(...[f, f + '-wal'].map(x => fs.statSync(x, { throwIfNoEntry: false })?.mtimeMs ?? 0));

/** Id que da VS Code a una conversación de Copilot. "almacen": una carpeta dentro de los datos de VS Code. */
export async function idEnVsCode(almacen: string, sesion: string): Promise<string | undefined> {
  if (conocidas.has(sesion)) return conocidas.get(sesion);
  const raiz = carpetaDeSesiones(almacen);
  if (!raiz) return undefined;
  const { DatabaseSync } = await import('node:sqlite'); // los VS Code antiguos no lo tienen
  const bases = fs.readdirSync(raiz).filter(d => UUID.test(d)).map(d => ({ d, f: path.join(raiz, d, 'session.db') }))
    .map(b => ({ ...b, cuando: fecha(b.f) })).filter(b => b.cuando).sort((a, b) => b.cuando - a.cuando);
  for (const { d, f } of bases) {
    try {
      const db = new DatabaseSync(f, { readOnly: true });
      try {
        const x = db.prepare("SELECT value FROM session_metadata WHERE key = 'defaultChatProviderData'").get() as { value?: unknown } | undefined;
        if (typeof x?.value === 'string' && JSON.parse(x.value).sdkSessionId === sesion) { conocidas.set(sesion, d); return d; }
      } finally { db.close(); }
    } catch { /* de otro agente, o de otra versión de VS Code */ }
  }
  return undefined;
}
