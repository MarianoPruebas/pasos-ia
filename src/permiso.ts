// Lo que decide el hook de cada agente: una sesión solo edita el proyecto o ejecuta comandos si tiene un paso aprobado.
import * as path from 'node:path';
import { AGENTE } from '#agente/agente';
import { CARPETA, REGLAS, anunciado, enPausa, leerPlan, pasoDeSesion } from './nucleo';
import { guardarCopia } from './copias';

export const RAIZ = path.resolve(__dirname, '..', '..');

/** Lo que el agente quiere hacer: un comando, o editar unos archivos. */
export interface Intento { sesion?: string; cwd?: string; comando?: string; archivos?: string[]; subagente?: boolean }

export function motivoDeBloqueo({ sesion, cwd, comando, archivos = [], subagente }: Intento): string | undefined {
  if (comando !== undefined && AGENTE.comandoProhibido.test(comando)) return `Ese comando toca el control de ${AGENTE.marca}, que solo cambia el usuario.`;
  const relativa = (a: string) => path.relative(RAIZ, a).split(path.sep).join('/');
  const dentro = archivos.map(a => path.resolve(cwd ?? RAIZ, a)).filter(a => {
    const rel = path.relative(RAIZ, a);
    return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
  });
  if (archivos.length && !dentro.length) return undefined; // fuera del proyecto
  for (const a of dentro) {
    const n = relativa(a).toLowerCase();
    if (n.split('/')[0] === CARPETA || AGENTE.control.includes(n) || n === REGLAS) return `Ese archivo pertenece al control de ${AGENTE.marca} y solo lo cambia el usuario.`;
  }
  const plan = leerPlan(RAIZ), paso = pasoDeSesion(plan, sesion);
  if (enPausa(RAIZ)) return undefined;
  if (plan && paso) {
    if (paso.vigilado) {
      const ajeno = dentro.find(a => !anunciado(RAIZ, paso, a));
      if (ajeno) {
        return `${AGENTE.marca}: "${relativa(ajeno)}" no está entre los archivos anunciados en el paso "${paso.id}" (${paso.archivos.join(', ') || 'ninguno'}). Si de verdad hace falta, pide permiso al usuario con ${AGENTE.herramienta('pedir_archivos')}. No lo modifiques con un comando.`;
      }
      for (const a of dentro) guardarCopia(RAIZ, plan.id, paso.id, 'antes', a);
    }
    return undefined;
  }
  if (subagente) return `${AGENTE.marca}: la conversación que te ha lanzado no tiene ningún paso aprobado. Limítate a leer y buscar, y devuélvele el resultado.`;
  return `${AGENTE.marca}: esta sesión no tiene ningún paso aprobado. Si el usuario te pidió tomar un paso, llama a ${AGENTE.herramienta('tomar_paso')}. Si no, investiga ${AGENTE.investigar}; llama a ${AGENTE.herramienta('presentar_plan')} si no hay un plan vigente y después a ${AGENTE.herramienta('solicitar_aprobacion')}. No hagas pasos que el usuario haya delegado en otra sesión o en sí mismo. Si esas herramientas no están disponibles, díselo al usuario y detente.`;
}

/** Ejecuta el hook. Ante un error bloquea (código 2) en lugar de dejar pasar. */
export function proteger(f: () => void) {
  try { f(); } catch (e) {
    process.stderr.write(`${AGENTE.marca} no pudo comprobar la aprobación: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
