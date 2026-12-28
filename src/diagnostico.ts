// "Revisar instalación": comprueba lo que hace falta para que el control funcione. Aquí no se cambia nada.
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AGENTE } from '#agente/agente';
import { incompatible, revisarConexion } from '#agente/conexion';
import { estaActivo, leerJson } from './archivos';
import { CARPETA, enPausa, leerPlan } from './nucleo';

export type Arreglo = 'activar' | 'conectar' | 'quitarRestos' | 'reanudar' | 'actualizar';
export interface Punto { estado: 'bien' | 'aviso' | 'mal'; texto: string; /** Qué hacer. */ como?: string; arreglo?: Arreglo }

const bien = (texto: string): Punto => ({ estado: 'bien', texto });
const mal = (texto: string, como: string, arreglo?: Arreglo): Punto => ({ estado: 'mal', texto, como, arreglo });
const aviso = (texto: string, como: string, arreglo?: Arreglo): Punto => ({ estado: 'aviso', texto, como, arreglo });

const NODE_MIN = 18, ESPERA_MS = 10_000;

export function versionNode(): Promise<string | undefined> {
  return new Promise(ok => execFile('node', ['--version'], { timeout: ESPERA_MS, windowsHide: true }, (e, s) => ok(e ? undefined : s.trim())));
}

/** Ejecuta un script del proyecto con Node, le da "entrada" y espera a que termine. */
function ejecutar(raiz: string, script: string, entrada: string): Promise<{ codigo: number | null; salida: string }> {
  return new Promise(ok => {
    const h = spawn('node', [path.join(raiz, CARPETA, 'bin', script)], { cwd: raiz, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let salida = '';
    const fin = (codigo: number | null) => { clearTimeout(reloj); ok({ codigo, salida }); };
    const reloj = setTimeout(() => { h.kill(); fin(null); }, ESPERA_MS);
    h.stdout.setEncoding('utf8').on('data', d => { salida += d; });
    h.stdin.on('error', () => { /* se cerró antes de leer: lo dirá el código */ });
    h.on('error', () => fin(null));
    h.on('close', fin);
    h.stdin.end(entrada);
  });
}

async function servidorResponde(raiz: string): Promise<boolean> {
  const { salida } = await ejecutar(raiz, 'servidor.cjs', [
    { id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }].map(m => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''));
  return salida.includes(`"name":"${AGENTE.servidor}"`) && salida.includes('"presentar_plan"');
}
/** Una conversación desconocida no debe poder editar el proyecto. */
async function hookBloquea(raiz: string): Promise<boolean> {
  const archivo = path.join(raiz, 'revision-de-instalacion.txt');
  const { codigo, salida } = await ejecutar(raiz, 'hook.cjs', JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'revision-de-instalacion', tool_name: 'Edit', cwd: raiz, tool_input: { file_path: archivo, path: archivo } }));
  return codigo === 0 && salida.includes('"deny"');
}

// La versión provisional para Copilot, anterior a Stepnod. Su extensión ya no se publica.
const RESTOS = { carpeta: '.pasos-copilot', hooks: '.github/hooks/pasos-copilot.json', servidor: 'pasos-copilot' };
/** Lo que queda de ella en el proyecto. "archivos" se puede llevar a la papelera entero. */
export function buscarRestos(raiz: string): { archivos: string[]; enMcp: boolean } {
  let enMcp = false;
  try { enMcp = !!leerJson(path.join(raiz, '.mcp.json')).mcpServers?.[RESTOS.servidor]; } catch { /* se avisa aparte */ }
  return { archivos: [RESTOS.carpeta, RESTOS.hooks].filter(f => fs.existsSync(path.join(raiz, f))), enMcp };
}
export const quitarRestosDeMcp = (mcp: ReturnType<typeof leerJson>) => { delete mcp.mcpServers?.[RESTOS.servidor]; return mcp; };

const intactos = (raiz: string, dist: string) => ['servidor.cjs', 'hook.cjs'].every(f => {
  const g = path.join(raiz, CARPETA, 'bin', f);
  return fs.existsSync(g) && fs.readFileSync(g).equals(fs.readFileSync(path.join(dist, f)));
});

/** "agente": lo que solo se puede saber dentro de VS Code. */
export async function revisar(raiz: string, dist: string, agente: Punto[]): Promise<Punto[]> {
  const r: Punto[] = [];
  const node = await versionNode(), mayor = Number(/^v(\d+)/.exec(node ?? '')?.[1]);
  const hayNode = mayor >= NODE_MIN;
  r.push(hayNode ? bien(`Node.js ${node}`) : mal(node ? `Node.js ${node} es demasiado antiguo` : 'No se encuentra Node.js', `Instala la versión ${NODE_MIN} o una posterior desde nodejs.org, cierra VS Code del todo y vuelve a abrirlo.`));
  r.push(...agente);

  const otra = incompatible(raiz);
  if (otra) r.push(mal(`Este proyecto también tiene activado ${otra}`, `Las dos versiones se bloquean entre sí. Ejecuta "${otra}: Desactivar en este proyecto", o el mismo comando en ${AGENTE.producto} si prefieres la otra.`));
  const restos = buscarRestos(raiz);
  if (restos.archivos.length || restos.enMcp) r.push(mal('Quedan restos de la versión provisional para Copilot', `Pueden bloquear al agente aunque apruebes los pasos. Están en: ${[...restos.archivos, ...(restos.enMcp ? ['.mcp.json'] : [])].join(', ')}.`, 'quitarRestos'));

  if (!estaActivo(raiz)) {
    r.push(aviso(`${AGENTE.marca} no está activado en este proyecto`, 'Actívalo para que los pasos esperen tu aprobación.', 'activar'));
    return r;
  }
  let problemas: string[] | undefined;
  try { problemas = revisarConexion(raiz); } catch (e) { r.push(mal((e as Error).message, 'Hasta entonces no se puede comprobar la conexión.')); }
  if (problemas?.length) r.push(mal(`${AGENTE.programa} no está bien conectado: ${problemas.join('; ')}`, 'Se puede volver a conectar sin perder el plan ni el resto de tu configuración.', 'conectar'));
  else if (problemas) r.push(bien(`${AGENTE.programa} está conectado al proyecto`));

  if (!intactos(raiz, dist)) r.push(mal('Los programas de control de este proyecto no son los de esta versión', 'Vuelve a conectar para copiarlos de nuevo.', 'conectar'));
  else if (hayNode) {
    const pausa = enPausa(raiz);
    // Un paso retomado sin dueño lo puede hacer cualquier conversación: ahí no bloquear es lo correcto.
    let libre = false;
    try { libre = !!leerPlan(raiz)?.pasos.some(p => p.estado === 'en_desarrollo' && !p.sesion); } catch { /* se avisa abajo */ }
    const [servidor, hook] = await Promise.all([servidorResponde(raiz), pausa || libre ? undefined : hookBloquea(raiz)]);
    r.push(servidor ? bien('El servidor del plan arranca y responde') : mal('El servidor del plan no responde', `${AGENTE.nombre} no podrá mostrarte el plan. Vuelve a conectar; si sigue igual, revisa si un antivirus bloquea Node.js.`, 'conectar'));
    if (hook !== undefined) r.push(hook ? bien('El control bloquea las ediciones sin aprobar') : mal('El control no bloquea las ediciones sin aprobar', 'Vuelve a conectar; si sigue igual, revisa si un antivirus bloquea Node.js.', 'conectar'));
    if (pausa) r.push(aviso('El control está en pausa', `${AGENTE.nombre} puede editar sin tu aprobación hasta que lo reanudes.`, 'reanudar'));
  }
  try { leerPlan(raiz); } catch { r.push(mal('El plan guardado está dañado', `Borra el archivo ${CARPETA}/plan.json y pide un plan nuevo. Los planes anteriores no se pierden.`)); }
  return r;
}

const SIGNO = { bien: 'OK', aviso: 'AVISO', mal: 'FALLO' };
/** Para pedir ayuda. No incluye rutas del equipo ni nada del proyecto. */
export const informe = (puntos: Punto[]) => [`${AGENTE.producto} ${AGENTE.version}, ${process.platform} ${process.arch}`, ...puntos.map(p => `[${SIGNO[p.estado]}] ${p.texto}`)].join('\n');
