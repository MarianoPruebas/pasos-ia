// Reorganizar el plan moviendo cajas. El cambio queda como propuesta hasta que el usuario lo aplica;
// mientras tanto, la sesión que lleva el plan evalúa si es viable. Aquí está lo que no necesita IA.
import type { Ajuste, Paso, Plan, Propuesta } from './nucleo.ts';
import { conCerrojo, estadoSesion, guardarPlan, leerPlan } from './nucleo.ts';
import { antecesores, choques, recordar, soltarEsperas } from './edicion.ts';

export type Gesto =
  /** Deja su sitio y pasa a ir después de otro paso, o entre dos conectados. */
  | { tipo: 'mover'; id: string; tras: string; antes_de?: string }
  | { tipo: 'conectar'; de: string; a: string }
  | { tipo: 'desconectar'; de: string; a: string };

const ELEGIDO = 'orden elegido por el usuario';
/** Tiempo sin mover nada para dar la propuesta por acabada. */
export const REPOSO_MS = 3000;
/** Lo que puede tardar una evaluación antes de darla por perdida. */
const EVALUAR_MS = 5 * 60_000;
const MAX_AVISOS = 3;

const buscar = (pasos: Paso[], id: string) => {
  const p = pasos.find(x => x.id === id);
  if (!p) throw new Error('Ese paso ya no existe.');
  return p;
};
function movible(pasos: Paso[], id: string) {
  const p = buscar(pasos, id);
  if (p.estado !== 'pendiente') throw new Error(`"${p.titulo}" ya no se puede mover: solo se reorganizan los pasos sin empezar.`);
  return p;
}
function poner(p: Paso, id: string, motivo = ELEGIDO) {
  if (p.depende_de.includes(id)) return;
  p.depende_de.push(id);
  (p.motivos ??= {})[id] = motivo;
}
function quitar(p: Paso, id: string) {
  p.depende_de = p.depende_de.filter(d => d !== id);
  if (p.motivos) delete p.motivos[id];
}
/** Los antecesores de cada paso; falla si alguno acabaría esperándose a sí mismo. */
function ordenDe(pasos: Paso[]) {
  const antes = antecesores(pasos);
  if (!antes) throw new Error('Con ese orden, unos pasos esperarían a otros en círculo y ninguno podría empezar.');
  return antes;
}

/** Cambia las conexiones de "pasos" según lo que el usuario ha hecho en el diagrama. */
function aplicarGesto(pasos: Paso[], g: Gesto) {
  if (g.tipo === 'conectar') {
    buscar(pasos, g.de);
    if (g.de === g.a) throw new Error('Un paso no puede esperar a sí mismo.');
    poner(movible(pasos, g.a), g.de);
  } else if (g.tipo === 'desconectar') quitar(movible(pasos, g.a), g.de);
  else {
    const p = movible(pasos, g.id), tras = buscar(pasos, g.tras), despues = g.antes_de === undefined ? undefined : movible(pasos, g.antes_de);
    if (tras === p || despues === p) throw new Error('Elige otro sitio para ese paso.');
    if (!despues && p.depende_de.includes(tras.id)) throw new Error(`"${p.titulo}" ya va después de "${tras.titulo}".`);
    if (despues && !despues.depende_de.includes(tras.id)) throw new Error('Esa conexión ya no existe.');
    // Lo que iba detrás de él pasa a esperar a lo que él esperaba, para no perder el orden que había.
    for (const q of pasos) if (q.depende_de.includes(p.id)) {
      movible(pasos, q.id);
      const motivo = q.motivos?.[p.id];
      quitar(q, p.id);
      const antes = ordenDe(pasos).get(q.id)!;
      for (const d of p.depende_de) if (!antes.has(d)) poner(q, d, motivo);
    }
    for (const d of [...p.depende_de]) if (d !== tras.id) quitar(p, d);
    poner(p, tras.id);
    if (despues) { quitar(despues, tras.id); poner(despues, p.id); }
  }
  ordenDe(pasos);
}

const iguales = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x));

/** Cómo quedarían los pasos. Falla si el plan ha cambiado y la propuesta ya no encaja. */
export function conPropuesta(plan: Plan, x: Pick<Propuesta, 'conexiones' | 'revisiones' | 'ajustes'>, ajustada = false): Paso[] {
  const pasos = structuredClone(plan.pasos);
  const vigente = (id: string) => {
    const p = pasos.find(q => q.id === id);
    if (!p || p.estado !== 'pendiente' || (x.revisiones[id] !== undefined && p.revision !== x.revisiones[id])) throw new Error('El plan ha cambiado y esta reorganización ya no encaja. Descártala y vuelve a mover los pasos.');
    return p;
  };
  const conectar = (p: Paso, ids: string[], motivos: Record<string, string> = {}) => {
    for (const d of ids) if (!pasos.some(q => q.id === d)) throw new Error('La reorganización espera a un paso que ya no existe. Descártala y vuelve a mover los pasos.');
    for (const d of [...p.depende_de]) if (!ids.includes(d)) quitar(p, d);
    for (const d of ids) { poner(p, d, motivos[d]); if (motivos[d]) p.motivos![d] = motivos[d]; }
  };
  for (const [id, ids] of Object.entries(x.conexiones)) conectar(vigente(id), ids);
  if (ajustada) for (const { id, depende_de, motivos, ...textos } of x.ajustes ?? []) {
    const p = vigente(id);
    if (depende_de) conectar(p, depende_de, motivos);
    Object.assign(p, textos);
  }
  ordenDe(pasos);
  return pasos;
}

/** Pasos que con el orden nuevo podrían hacerse a la vez sobre los mismos archivos, y antes no. */
export function choquesNuevos(raiz: string, antes: Paso[], ahora: Paso[]) {
  const viejos = antecesores(antes), previos = new Set(viejos ? choques(raiz, antes, viejos).map(c => `${c.p.id}|${c.q.id}`) : []);
  return choques(raiz, ahora, ordenDe(ahora)).filter(c => !previos.has(`${c.p.id}|${c.q.id}`) && !previos.has(`${c.q.id}|${c.p.id}`));
}

/** Suma un movimiento a la propuesta. Si todo vuelve a estar como al principio, no queda ninguna. */
export function proponer(raiz: string, planId: string, g: Gesto): void {
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    if (!plan || plan.id !== planId) throw new Error('Este plan ya no es el actual.');
    const pasos = plan.propuesta ? conPropuesta(plan, plan.propuesta) : structuredClone(plan.pasos);
    aplicarGesto(pasos, g);
    const conexiones: Propuesta['conexiones'] = {}, revisiones: Propuesta['revisiones'] = {};
    for (const p of pasos) {
      const real = buscar(plan.pasos, p.id);
      if (!iguales(p.depende_de, real.depende_de)) { conexiones[p.id] = p.depende_de; revisiones[p.id] = real.revision; }
    }
    if (Object.keys(conexiones).length) {
      plan.numPropuesta = (plan.numPropuesta ?? 0) + 1;
      plan.propuesta = { n: plan.numPropuesta, cuando: Date.now(), conexiones, revisiones, estado: 'pendiente' };
    } else delete plan.propuesta;
    guardarPlan(raiz, plan);
  });
}

/** Lo que decide el usuario. "ajustada": con lo que propuso el agente. */
export function resolverPropuesta(raiz: string, planId: string, n: number, accion: 'aplicar' | 'ajustada' | 'descartar'): void {
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz), x = plan?.propuesta;
    if (!plan || plan.id !== planId || x?.n !== n) throw new Error('Esa reorganización ya no es la actual.');
    if (accion !== 'descartar') {
      if (accion === 'ajustada' && !x.ajustes) throw new Error('Esa evaluación no propone ajustes.');
      const pasos = conPropuesta(plan, x, accion === 'ajustada'), previos = plan.pasos;
      const tocados = new Set([...Object.keys(x.conexiones), ...(accion === 'ajustada' ? x.ajustes!.map(a => a.id) : [])]);
      for (const p of pasos) if (tocados.has(p.id)) p.revision++;
      // En la lista, cada paso va detrás de los que espera; el resto conserva su sitio.
      const orden: Paso[] = [];
      while (orden.length < pasos.length) orden.push(pasos.find(p => !orden.includes(p) && p.depende_de.every(d => orden.some(o => o.id === d)))!);
      plan.pasos = orden;
      soltarEsperas(plan);
      (plan.ediciones ??= []).push(`Ha reorganizado el plan${accion === 'ajustada' ? ' con los ajustes que propusiste' : x.estado !== 'evaluada' ? ' sin esperar a tu evaluación' : x.veredicto === 'viable' ? '' : ' tal como lo movió, sin tus ajustes ni objeciones'}. Cambian: ${[...tocados].map(id => `"${id}"`).join(', ')}.`);
      plan.editado = true;
      recordar(plan, previos, 'reorganizar los pasos');
    }
    delete plan.propuesta;
    guardarPlan(raiz, plan);
  });
}

function encaja(plan: Plan, x: Propuesta) {
  try { conPropuesta(plan, x); return true; } catch { return false; }
}
/** La propuesta que esta sesión tiene que evaluar ahora. */
export function porEvaluar(plan: Plan | undefined, sesion?: string): Propuesta | undefined {
  const x = plan?.propuesta;
  if (!plan || !x || plan.autor !== sesion || x.estado === 'evaluada' || (x.veces ?? 0) >= MAX_AVISOS || Date.now() - x.cuando < REPOSO_MS) return undefined;
  return encaja(plan, x) ? x : undefined;
}

/** Anota lo que opina el agente. Falla si sus ajustes no arreglan lo que se puede comprobar sin él. */
export function anotarEvaluacion(raiz: string, plan: Plan, e: { veredicto: NonNullable<Propuesta['veredicto']>; explicacion: string; ajustes: Ajuste[] }) {
  const x = plan.propuesta!, ajustada = e.veredicto === 'con_cambios';
  if (ajustada !== !!e.ajustes.length) throw new Error(ajustada ? 'Con "con_cambios" hay que indicar los ajustes.' : 'Los ajustes solo van con "con_cambios".');
  for (const a of e.ajustes) for (const d of a.depende_de ?? []) if (!plan.pasos.some(p => p.id === d)) throw new Error(`"${a.id}" depende de "${d}", que no existe.`);
  for (const a of e.ajustes) if (plan.pasos.find(p => p.id === a.id)?.estado !== 'pendiente') throw new Error(`"${a.id}" no es un paso sin empezar.`);
  if (e.veredicto !== 'no_recomendable') {
    const lista = choquesNuevos(raiz, plan.pasos, conPropuesta(plan, { ...x, ajustes: e.ajustes }, ajustada));
    if (lista.length) throw new Error(`Con ese orden${ajustada ? ' y esos ajustes' : ''} podrían hacerse a la vez pasos que tocan los mismos archivos: ${lista.map(c => `"${c.p.id}" y "${c.q.id}" (${c.archivos.join(', ')})`).join('; ')}. ${ajustada ? 'Corrige los ajustes.' : 'Usa "con_cambios" o "no_recomendable".'}`);
  }
  for (const a of e.ajustes) x.revisiones[a.id] ??= plan.pasos.find(p => p.id === a.id)!.revision;
  Object.assign(x, { estado: 'evaluada', veredicto: e.veredicto, explicacion: e.explicacion, ...(ajustada ? { ajustes: e.ajustes } : {}) });
}

/** La propuesta como la necesita el diagrama. */
export function verPropuesta(raiz: string, plan: Plan) {
  const x = plan.propuesta;
  if (!x) return undefined;
  const nombre = (id: string) => plan.pasos.find(p => p.id === id)?.titulo ?? id;
  const comun = { n: x.n, estado: x.estado, veredicto: x.veredicto, explicacion: x.explicacion };
  let pasos: Paso[];
  try {
    pasos = conPropuesta(plan, x);
    if (x.ajustes) conPropuesta(plan, x, true);
  } catch (e) { return { ...comun, caducada: (e as Error).message as string | undefined, conexiones: {}, cambios: [], avisos: [], ajustes: [], atendida: true, ocupada: false }; }
  const senal = estadoSesion(raiz, plan);
  return {
    ...comun, caducada: undefined, conexiones: x.conexiones,
    cambios: Object.entries(x.conexiones).map(([id, ahora]) => ({ titulo: nombre(id), antes: buscar(plan.pasos, id).depende_de.map(nombre), ahora: ahora.map(nombre) })),
    avisos: choquesNuevos(raiz, plan.pasos, pasos).map(c => `«${c.p.titulo}» y «${c.q.titulo}» podrían hacerse a la vez y los dos tocan ${c.archivos.join(', ')}.`),
    ajustes: (x.ajustes ?? []).map(({ id, depende_de, motivos, ...textos }) => ({ titulo: nombre(id), ...textos, ...(depende_de ? { esperaA: depende_de.map(d => ({ titulo: nombre(d), motivo: motivos?.[d] })) } : {}) })),
    // Mientras evalúa solo lee, y leer no deja senal.
    atendida: x.estado === 'evaluando' ? senal !== 'fin' && Date.now() - (x.recogida ?? 0) < EVALUAR_MS : senal === 'atenta',
    ocupada: x.estado === 'pendiente' && plan.pasos.some(p => p.estado === 'en_desarrollo' && !!plan.autor && p.sesion === plan.autor),
  };
}

