// El usuario crea el plan: escribe los pasos y el agente, o él mismo, los completa.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { crear, esperarA } from './edicion.ts';
import { archivar, podar } from './historial.ts';
import { CARPETA, conCerrojo, enMarcha, guardarPlan, leerPlan } from './nucleo.ts';
import type { Plan } from './nucleo.ts';

/** Lo que escribe el usuario. "pasos": un título por línea. */
export interface PlanEscrito { titulo: string; contexto?: string; pasos: string; /** Cada paso espera al anterior. */ seguidos: boolean }
const MAXIMO = 50;

/** Quita la numeración y las viñetas: la lista puede venir pegada de otro sitio. */
export const leerPasos = (texto: unknown) => String(texto ?? '').split('\n')
  .map(l => l.trim().replace(/^(?:[-*+•]\s+|\d+[.)]\s+)/, '').replace(/^\[[ xX]?\]\s+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);

/** Guarda en el historial el plan que hubiera. "visto": el que había cuando el usuario lo decidió. */
function apartar(raiz: string, visto?: string) {
  const hoy = leerPlan(raiz);
  if (hoy?.id !== visto) throw new Error('El plan actual ha cambiado mientras decidías. Vuelve a intentarlo.');
  const ajenos = hoy?.pasos.filter(p => enMarcha(p) && p.ejecutor && p.ejecutor !== 'agente') ?? [];
  if (ajenos.length) throw new Error(`En el plan actual hay pasos delegados en marcha: ${ajenos.map(p => p.titulo).join(', ')}. Termínalos o reasígnalos antes.`);
  if (hoy) archivar(raiz, hoy);
}

export function crearManual(raiz: string, e: PlanEscrito, visto?: string): Plan {
  const titulo = String(e.titulo ?? '').replace(/\s+/g, ' ').trim(), titulos = leerPasos(e.pasos), contexto = String(e.contexto ?? '').trim();
  if (!titulo) throw new Error('Escribe qué quieres conseguir.');
  if (!titulos.length) throw new Error('Escribe al menos un paso.');
  if (titulos.length > MAXIMO) throw new Error(`Son demasiados pasos: el máximo es ${MAXIMO}.`);
  return conCerrojo(raiz, () => {
    const plan: Plan = { id: randomUUID(), titulo, ...(contexto ? { contexto } : {}), manual: true, pasos: [] };
    for (const t of titulos) {
      const p = crear(plan, { titulo: t, descripcion: '', comprobacion: '', archivos: [] }), previo = plan.pasos.at(-1);
      p.anadido = true;
      if (e.seguidos && previo) esperarA(p, [previo.id]);
      plan.pasos.push(p);
    }
    apartar(raiz, visto);
    guardarPlan(raiz, plan);
    podar(raiz, plan.id);
    return plan;
  });
}

/** Cierra el plan actual sin poner otro. */
export const archivarActual = (raiz: string, visto: string) => conCerrojo(raiz, () => {
  apartar(raiz, visto);
  fs.rmSync(path.join(raiz, CARPETA, 'plan.json'));
  podar(raiz);
});
