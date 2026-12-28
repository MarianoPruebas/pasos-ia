// Planes anteriores del proyecto. Sus copias de archivos siguen en CARPETA/copias mientras estén aquí.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Plan } from './nucleo.ts';
import { CARPETA, conCerrojo, enMarcha, esDeHumano, guardarPlan, leerPlan, reiniciar, terminado } from './nucleo.ts';
import { huella, limpiarCopias } from './copias.ts';

export interface Archivado { cuando: string; plan: Plan }

const MAXIMO = 20;
const carpeta = (raiz: string) => path.join(raiz, CARPETA, 'historial');
const ruta = (raiz: string, id: string) => path.join(carpeta(raiz), `${huella(id)}.json`);

function leer(archivo: string): Archivado | undefined {
  try {
    const a = JSON.parse(fs.readFileSync(archivo, 'utf8')) as Archivado;
    return a.plan?.id && Array.isArray(a.plan.pasos) ? a : undefined;
  } catch { return undefined; } // dañado o recién borrado: no debe impedir ver los demás
}

export const leerArchivado = (raiz: string, id: string) => leer(ruta(raiz, id));

/** Del más reciente al más antiguo. */
export function leerHistorial(raiz: string): Archivado[] {
  if (!fs.existsSync(carpeta(raiz))) return [];
  return fs.readdirSync(carpeta(raiz)).filter(f => f.endsWith('.json')).map(f => leer(path.join(carpeta(raiz), f)))
    .filter(a => a !== undefined).sort((a, b) => b.cuando.localeCompare(a.cuando));
}

export function archivar(raiz: string, plan: Plan) {
  for (const p of plan.pasos) { p.esperando = false; delete p.peticion; delete p.denegado; if (p.opinion?.estado !== 'dada') delete p.opinion; }
  delete plan.propuesta;
  delete plan.ultimoCambio;
  fs.mkdirSync(carpeta(raiz), { recursive: true });
  const destino = ruta(raiz, plan.id), tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ cuando: new Date().toISOString(), plan } satisfies Archivado));
  fs.renameSync(tmp, destino);
}

/** Conserva los planes más recientes y las copias que todavía sirven. */
export function podar(raiz: string, actual?: string) {
  const todos = leerHistorial(raiz);
  for (const a of todos.slice(MAXIMO)) fs.rmSync(ruta(raiz, a.plan.id), { force: true });
  limpiarCopias(raiz, [...(actual ? [actual] : []), ...todos.slice(0, MAXIMO).map(a => a.plan.id)]);
}

/** El plan se volvió a presentar corregido, sin haber empezado nada: guardar los dos solo estorbaría. */
export const esBorrador = (viejo: Plan, nuevo: Plan) =>
  !viejo.editado && viejo.titulo === nuevo.titulo && viejo.pasos.every(p => (p.estado === 'pendiente' || p.estado === 'cambios') && !p.deshecho);

/** Vuelve a poner un plan anterior como plan actual. El que había pasa al historial. */
export function retomar(raiz: string, id: string): Plan {
  return conCerrojo(raiz, () => {
    const plan = leerArchivado(raiz, id)?.plan, hoy = leerPlan(raiz);
    if (!plan) throw new Error('ese plan ya no está en el historial.');
    if (plan.pasos.every(terminado)) throw new Error('ese plan ya está terminado.');
    const ajenos = hoy?.pasos.filter(p => enMarcha(p) && p.ejecutor && p.ejecutor !== 'agente') ?? [];
    if (ajenos.length) throw new Error(`en el plan actual hay pasos delegados en marcha: ${ajenos.map(p => p.titulo).join(', ')}. Termínalos o reasígnalos antes.`);
    // Quien lo llevaba puede no existir ya: lo continuará la conversación que lo pida.
    delete plan.autor;
    for (const p of plan.pasos) {
      // Un comando a medias no se vuelve a ejecutar solo: lo decide el usuario al revisarlo.
      if (p.estado === 'comprobando') p.estado = 'revision';
      if (p.estado === 'revision') delete p.sesion;
      else if (enMarcha(p) && !(p.estado === 'en_desarrollo' && esDeHumano(p))) reiniciar(p);
    }
    if (hoy) archivar(raiz, hoy);
    guardarPlan(raiz, plan);
    fs.rmSync(ruta(raiz, id), { force: true });
    podar(raiz, plan.id);
    return plan;
  });
}

export const borrarArchivado = (raiz: string, id: string) => conCerrojo(raiz, () => {
  fs.rmSync(ruta(raiz, id), { force: true });
  podar(raiz, leerPlan(raiz)?.id);
});
