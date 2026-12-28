// Ejecuta el comando que comprueba un paso. No sabe nada de lenguajes: solo mira si termina bien.
import { execFile, spawn } from 'node:child_process';
import { Prueba } from './nucleo';

const MAXIMO = 64 * 1024, MOSTRAR = 4000;

/** Las consolas de Windows no siempre escriben en UTF-8. */
function descifrar(b: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

/** El final de la salida, sin colores y empezando en una línea entera. */
function final(trozos: Buffer[]): string {
  let b = Buffer.concat(trozos);
  // Al recortar no se empieza en mitad de un carácter.
  if (b.length > MAXIMO) { b = b.subarray(-MAXIMO); b = b.subarray(b.indexOf(10) + 1); }
  const t = descifrar(b).replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').replace(/\r\n/g, '\n').replace(/[^\n]*\r/g, '').trim();
  if (t.length <= MOSTRAR) return t;
  const corte = t.slice(-MOSTRAR);
  return `[...]\n${corte.slice(corte.indexOf('\n') + 1)}`;
}

export function ejecutar(comando: string, raiz: string, minutos: number, alEscribir: (t: string) => void): { fin: Promise<Prueba>; parar: () => void } {
  const inicio = Date.now(), trozos: Buffer[] = [];
  let total = 0, motivo: 'tiempo' | 'parada' | undefined;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // es de VS Code: con ella, otros programas basados en Electron no arrancan
  const h = spawn(comando, { cwd: raiz, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env, detached: process.platform !== 'win32' });
  const matar = (m: 'tiempo' | 'parada') => {
    if (motivo || h.pid === undefined || h.exitCode !== null) return;
    motivo = m;
    // Con los programas que haya lanzado, no solo la consola.
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(h.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else try { process.kill(-h.pid, 'SIGKILL'); } catch { /* ya terminó */ }
  };
  const reloj = setTimeout(() => matar('tiempo'), minutos * 60_000);
  for (const s of [h.stdout, h.stderr]) s.on('data', (d: Buffer) => {
    trozos.push(d);
    total += d.length;
    while (total - trozos[0].length > MAXIMO) total -= trozos.shift()!.length;
    alEscribir(descifrar(d));
  });
  const fin = new Promise<Prueba>(ok => {
    const acabar = (estado: Prueba['estado'], codigo?: number, error?: string) => {
      clearTimeout(reloj);
      ok({ comando, estado, codigo, segundos: Math.round((Date.now() - inicio) / 100) / 10, salida: error ?? final(trozos), cuando: Date.now() });
    };
    h.on('error', e => acabar('error', undefined, e.message));
    // "close" espera también a lo que el comando deje en marcha: se le da poco margen.
    h.on('exit', codigo => {
      const listo = () => acabar(motivo ?? (codigo === 0 ? 'bien' : 'mal'), codigo ?? undefined);
      const margen = setTimeout(listo, 2000);
      h.on('close', () => { clearTimeout(margen); listo(); });
    });
  });
  return { fin, parar: () => matar('parada') };
}
