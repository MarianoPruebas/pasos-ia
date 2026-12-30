// Cambios que el usuario hace en el plan desde el diagrama. Solo afectan a pasos sin empezar.
import { AGENTE } from '#agente/agente';
import { comprobarCubre } from './spec.ts';
import type { Paso, Plan, UltimoCambio } from './nucleo.ts';
import { archivosComunes, bloqueos, conCerrojo, dentro, guardarPlan, leerPlan, terminado } from './nucleo.ts';

export interface Textos { titulo: string; descripcion: string; comprobacion: string; archivos: string[]; /** Sin él, no cambian los requisitos del paso. */ cubre?: string[] }
export type Edicion = { plan: string; /** Las que veía el usuario. */ revisiones: Record<string, number> } & (
  | { tipo: 'modificar'; id: string; datos: Textos; depende_de: string[] }
  | { tipo: 'anadir'; datos: Textos; depende_de: string[]; antes_de: string[] }
  | { tipo: 'dividir'; id: string; partes: [Textos, Textos]; /** La segunda parte espera a la primera. */ seguidas: boolean }
  | { tipo: 'unir'; id: string; con: string; datos: Textos }
  | { tipo: 'adelantar'; id: string; /** Paso que ahora irá después. */ a: string }
  | { tipo: 'quitar'; id: string }
  | { tipo: 'marcar'; id: string; critico: boolean; motivo?: string }
);

/** Los antecesores de cada paso; undefined si hay un ciclo. */
export function antecesores(pasos: Paso[]): Map<string, Set<string>> | undefined {
  const antes = new Map<string, Set<string>>();
  while (antes.size < pasos.length) {
    const listos = pasos.filter(p => !antes.has(p.id) && p.depende_de.every(d => antes.has(d)));
    if (!listos.length) return undefined;
    for (const p of listos) antes.set(p.id, new Set(p.depende_de.flatMap(d => [d, ...antes.get(d)!])));
  }
  return antes;
}

/** Pasos sin orden entre sí, que podrían hacerse a la vez, y anuncian los mismos archivos. */
export function choques(raiz: string, pasos: Paso[], antes: Map<string, Set<string>>): { p: Paso; q: Paso; archivos: string[] }[] {
  return pasos.flatMap((p, i) => pasos.slice(i + 1).flatMap(q => {
    if (terminado(p) || terminado(q) || antes.get(p.id)!.has(q.id) || antes.get(q.id)!.has(p.id)) return [];
    const archivos = archivosComunes(raiz, p, q);
    return archivos.length ? [{ p, q, archivos }] : [];
  }));
}

const ELEGIDO = 'orden elegido por el usuario';

/** "soloTitulo": en un plan del usuario, la descripción también se puede dejar en blanco. */
function limpiar(raiz: string, t: Textos, soloTitulo?: boolean): Textos {
  const s = (x: unknown) => typeof x === 'string' ? x.trim() : '';
  const r = { titulo: s(t?.titulo).replace(/\s+/g, ' '), descripcion: s(t?.descripcion), comprobacion: s(t?.comprobacion), archivos: [...new Set((t?.archivos ?? []).map(s).filter(Boolean))],
    ...(Array.isArray(t?.cubre) ? { cubre: [...new Set(t.cubre.map(s).filter(Boolean))] } : {}) };
  if (!r.titulo || (!r.descripcion && !soloTitulo)) throw new Error(soloTitulo ? 'Cada paso necesita un título.' : 'Cada paso necesita un título y una descripción.');
  for (const a of r.archivos) if (!dentro(raiz, a)) throw new Error(`"${a}" no es un archivo de este proyecto.`);
  return r;
}

/** Pone los textos. Lo que el usuario deje en blanco tendrá que completarlo el agente. */
function escribir(p: Paso, t: Textos, nuevo = false) {
  const faltan = !t.descripcion || !t.comprobacion || (!t.archivos.length && (nuevo || p.archivos.length > 0 || !!p.porCompletar));
  Object.assign(p, t);
  if (!t.comprobacion) delete p.comprobacion;
  if (!p.cubre?.length) delete p.cubre;
  if (faltan) p.porCompletar = true; else delete p.porCompletar;
}

export function esperarA(p: Paso, ids: string[], motivo = ELEGIDO, motivos: Record<string, string> = {}) {
  p.motivos ??= {};
  for (const id of ids) if (id !== p.id && !p.depende_de.includes(id)) { p.depende_de.push(id); p.motivos[id] = motivos[id] ?? motivo; }
}
function noEsperarA(p: Paso, id: string) {
  p.depende_de = p.depende_de.filter(d => d !== id);
  if (p.motivos) delete p.motivos[id];
}

export function crear(plan: Plan, t: Textos): Paso {
  const base = t.titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'paso';
  const usados = new Set([...plan.pasos.map(p => p.id), ...plan.retirados ?? []]);
  let id = base;
  for (let i = 2; usados.has(id); i++) id = `${base}-${i}`;
  const p: Paso = { id, titulo: '', descripcion: '', archivos: [], depende_de: [], motivos: {}, estado: 'pendiente', revision: 1, esperando: false };
  escribir(p, t, true);
  return p;
}

function retirar(plan: Plan, p: Paso) {
  plan.pasos.splice(plan.pasos.indexOf(p), 1);
  (plan.retirados ??= []).push(p.id);
}

const firma = (p: Paso) => JSON.stringify({ ...p, esperando: undefined });
/** Guarda cómo estaban los pasos que cambian. Se llama con el plan ya cambiado, justo antes de guardarlo. */
export function recordar(plan: Plan, previos: Paso[], que: string, rehacer = false) {
  const eran = new Map(previos.map(p => [p.id, firma(p)])), son = new Map(plan.pasos.map(p => [p.id, firma(p)]));
  plan.ultimoCambio = structuredClone({
    cuando: Math.max(Date.now(), (plan.ultimoCambio?.cuando ?? 0) + 1), que, ...(rehacer ? { rehacer } : {}), orden: previos.map(p => p.id),
    antes: previos.filter(p => son.get(p.id) !== eran.get(p.id)), despues: plan.pasos.filter(p => son.get(p.id) !== eran.get(p.id)),
  });
}

/** Los pasos como estaban antes del último cambio. Los que ese cambio no tocó siguen como estén ahora. */
function revertir(plan: Plan, x: UltimoCambio): Paso[] {
  for (const d of x.despues) {
    const p = plan.pasos.find(q => q.id === d.id);
    if (!p || firma(p) !== firma(d)) throw new Error(`"${d.titulo}" ha empezado o ha cambiado después, así que ese cambio ya no se puede ${x.rehacer ? 'rehacer' : 'deshacer'}.`);
  }
  const nuevos = new Set(x.despues.map(p => p.id)), vuelven = new Map(x.antes.map(p => [p.id, p]));
  const pasos = [...plan.pasos.filter(p => !nuevos.has(p.id)), ...structuredClone(x.antes)].sort((a, b) => x.orden.indexOf(a.id) - x.orden.indexOf(b.id));
  for (const p of pasos) if (vuelven.has(p.id)) {
    const hoy = plan.pasos.find(q => q.id === p.id);
    // Una revisión nueva: lo que hubiera en pantalla ya no vale.
    p.revision = Math.max(p.revision, hoy?.revision ?? 0) + 1;
    p.esperando = !!hoy?.esperando;
  }
  if (!antecesores(pasos)) throw new Error('El orden de los demás pasos ha cambiado después, así que ese cambio ya no se puede deshacer.');
  return pasos;
}

/** Qué puede deshacer o rehacer el usuario. "motivo": por qué ya no. */
export function verUltimoCambio(plan: Plan) {
  const x = plan.ultimoCambio;
  if (!x) return undefined;
  let motivo: string | undefined;
  try { revertir(plan, x); } catch (e) { motivo = (e as Error).message; }
  return { cuando: x.cuando, que: x.que, rehacer: !!x.rehacer, motivo };
}

/** Quien espere la aprobación de un paso que ya no se puede aprobar debe enterarse. */
export function soltarEsperas(plan: Plan) {
  for (const p of plan.pasos) if (p.esperando && (p.porCompletar || bloqueos(plan, p).length)) p.esperando = false;
}

/** Deshace el último cambio del plan. Repetirlo lo rehace. Devuelve un paso afectado. */
export function deshacerCambio(raiz: string, planId: string, cuando: number): string {
  return conCerrojo(raiz, () => {
    const plan = leerPlan(raiz), x = plan?.ultimoCambio;
    if (!plan || plan.id !== planId || x?.cuando !== cuando) throw new Error('Ese ya no es el último cambio del plan.');
    const previos = structuredClone(plan.pasos);
    plan.pasos = revertir(plan, x);
    const quedan = new Set(plan.pasos.map(p => p.id));
    const retirados = new Set([...plan.retirados ?? [], ...previos.map(p => p.id)].filter(id => !quedan.has(id)));
    if (retirados.size) plan.retirados = [...retirados]; else delete plan.retirados;
    soltarEsperas(plan);
    (plan.ediciones ??= []).push(`Ha ${x.rehacer ? 'rehecho' : 'deshecho'} su último cambio del plan (${x.que}).`);
    plan.editado = true;
    recordar(plan, previos, x.que, !x.rehacer);
    guardarPlan(raiz, plan);
    return x.antes[0]?.id ?? plan.pasos[0].id;
  });
}

/** Aplica el cambio y lo anota para contárselo al agente. Falla sin tocar nada si el resultado no es válido. */
export function editar(raiz: string, e: Edicion): { id: string; /** El plan ya había terminado: puede que el agente no esté atento. */ terminado: boolean } {
  return conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    if (!plan || plan.id !== e.plan) throw new Error('Este plan ya no es el actual.');
    const antesDe = structuredClone(plan.pasos);
    const estabaTerminado = plan.pasos.every(terminado);
    const claves = (pasos: Paso[]) => { const a = antecesores(pasos); return new Set(a ? choques(raiz, pasos, a).map(c => `${c.p.id}|${c.q.id}`) : []); };
    const previos = claves(plan.pasos);
    const buscar = (id: string) => {
      const p = plan.pasos.find(x => x.id === id);
      if (!p) throw new Error('Ese paso ya no existe.');
      return p;
    };
    const editable = (id: string) => {
      const p = buscar(id);
      if (p.estado !== 'pendiente') throw new Error(`"${p.titulo}" ya no se puede editar: solo se cambian los pasos sin empezar.`);
      if (p.revision !== e.revisiones[id]) throw new Error(`"${p.titulo}" ha cambiado mientras lo editabas. Copia lo que quieras conservar, descarta la edición y vuelve a empezar.`);
      return p;
    };
    for (const t of 'partes' in e ? e.partes : 'datos' in e ? [e.datos] : []) if (t?.cubre?.length) comprobarCubre(plan, t.cubre);
    let foco: Paso, nota: string;
    switch (e.tipo) {
      case 'modificar': {
        foco = editable(e.id);
        escribir(foco, limpiar(raiz, e.datos, plan.manual));
        e.depende_de.forEach(buscar);
        for (const d of [...foco.depende_de]) if (!e.depende_de.includes(d)) noEsperarA(foco, d);
        esperarA(foco, e.depende_de);
        nota = `Ha modificado "${foco.id}".`;
        break;
      }
      case 'anadir': {
        const despues = e.antes_de.map(editable);
        foco = crear(plan, limpiar(raiz, e.datos, plan.manual));
        foco.anadido = true;
        esperarA(foco, e.depende_de.map(d => buscar(d).id));
        for (const p of despues) esperarA(p, [foco.id]);
        const ultima = Math.max(-1, ...foco.depende_de.map(d => plan.pasos.findIndex(p => p.id === d)));
        plan.pasos.splice(ultima < 0 ? despues.length ? plan.pasos.indexOf(despues[0]) : plan.pasos.length : ultima + 1, 0, foco);
        nota = `Ha añadido "${foco.id}".`;
        break;
      }
      case 'dividir': {
        foco = editable(e.id);
        const [una, otra] = e.partes.map(t => limpiar(raiz, t, plan.manual));
        const segunda = crear(plan, otra);
        if (!otra.cubre && foco.cubre) segunda.cubre = [...foco.cubre];
        esperarA(segunda, foco.depende_de, ELEGIDO, foco.motivos);
        for (const p of plan.pasos) if (p.depende_de.includes(foco.id)) {
          // Lo que esperaba al paso entero espera ahora a las dos partes.
          esperarA(p, [segunda.id], p.motivos?.[foco.id]);
          if (e.seguidas) noEsperarA(p, foco.id);
        }
        if (e.seguidas) esperarA(segunda, [foco.id], 'es la continuación de ese paso');
        if (foco.sugerido) segunda.sugerido = foco.sugerido;
        // No se sabe en qué parte queda el riesgo.
        if (foco.critico) segunda.critico = { ...foco.critico };
        if (foco.criticoElegido) segunda.criticoElegido = true;
        // La comprobación original pasa a la segunda parte, igual que en el formulario.
        Object.assign(segunda, { ...(foco.comando ? { comando: foco.comando } : {}), ...(foco.manual ? { manual: foco.manual } : {}) });
        delete foco.comando;
        delete foco.manual;
        if (foco.anadido) segunda.anadido = true;
        escribir(foco, una, true);
        delete foco.deshecho;
        plan.pasos.splice(plan.pasos.indexOf(foco) + 1, 0, segunda);
        nota = `Ha dividido "${foco.id}" en dos: "${foco.id}" y "${segunda.id}".`;
        break;
      }
      case 'unir': {
        foco = editable(e.id);
        const otro = editable(e.con);
        if (otro === foco) throw new Error('Elige otro paso.');
        if (otro.comando && otro.comando !== foco.comando) foco.comando = foco.comando ? `${foco.comando} && ${otro.comando}` : otro.comando;
        if (otro.manual) foco.manual = [...foco.manual ?? [], ...otro.manual];
        if (!foco.archivos.length) foco.archivos = otro.archivos;
        if (otro.cubre) foco.cubre = [...new Set([...foco.cubre ?? [], ...otro.cubre])];
        if (otro.porCompletar) foco.porCompletar = true;
        escribir(foco, limpiar(raiz, e.datos, plan.manual));
        esperarA(foco, otro.depende_de, ELEGIDO, otro.motivos);
        noEsperarA(foco, otro.id);
        for (const p of plan.pasos) if (p !== foco && p.depende_de.includes(otro.id)) {
          esperarA(p, [foco.id], p.motivos?.[otro.id]);
          noEsperarA(p, otro.id);
        }
        if (foco.sugerido !== otro.sugerido) delete foco.sugerido;
        if (otro.critico) foco.critico = foco.critico ? { ...foco.critico, motivo: [...new Set([foco.critico.motivo, otro.critico.motivo])].filter(Boolean).join('; ') } : otro.critico;
        if (otro.criticoElegido) foco.criticoElegido = true;
        if (!otro.anadido) delete foco.anadido;
        delete foco.deshecho;
        retirar(plan, otro);
        nota = `Ha unido "${otro.id}" con "${foco.id}". "${otro.id}" ya no existe.`;
        break;
      }
      case 'adelantar': {
        foco = editable(e.id);
        const otro = editable(e.a);
        if (!foco.depende_de.includes(otro.id)) throw new Error(`"${foco.titulo}" ya no va justo después de "${otro.titulo}".`);
        // Lo que esperaba al paso adelantado sigue yendo después de los dos.
        for (const p of plan.pasos) if (p !== otro && p.depende_de.includes(foco.id)) esperarA(p, [otro.id]);
        noEsperarA(foco, otro.id);
        esperarA(foco, otro.depende_de, ELEGIDO, otro.motivos);
        esperarA(otro, [foco.id]);
        plan.pasos.splice(plan.pasos.indexOf(foco), 1);
        plan.pasos.splice(plan.pasos.indexOf(otro), 0, foco);
        nota = `Ha puesto "${foco.id}" antes de "${otro.id}".`;
        break;
      }
      case 'quitar': {
        foco = editable(e.id);
        if (!foco.anadido) throw new Error(`Solo se quitan los pasos que añadiste tú. Los de ${AGENTE.nombre} puedes omitirlos.`);
        for (const p of plan.pasos) if (p.depende_de.includes(foco.id)) {
          esperarA(p, foco.depende_de);
          noEsperarA(p, foco.id);
        }
        retirar(plan, foco);
        nota = `Ha quitado "${foco.id}".`;
        break;
      }
      case 'marcar': {
        foco = editable(e.id);
        const motivo = (e.motivo ?? '').replace(/\s+/g, ' ').trim();
        if (e.critico) foco.critico = { motivo }; else delete foco.critico;
        foco.criticoElegido = true;
        nota = e.critico ? `Ha marcado "${foco.id}" como crítico${motivo ? `: ${motivo}` : ''}.` : `Ha decidido que "${foco.id}" no es crítico.`;
        break;
      }
      default: throw new Error('Edición desconocida.');
    }
    if (!plan.pasos.length) throw new Error('El plan necesita al menos un paso.');
    const antes = antecesores(plan.pasos);
    if (!antes) throw new Error('Con ese orden, unos pasos esperarían a otros en círculo y ninguno podría empezar.');
    const nuevos = choques(raiz, plan.pasos, antes).filter(c => !previos.has(`${c.p.id}|${c.q.id}`));
    if (nuevos.length) {
      const { p, q, archivos } = nuevos[0];
      throw new Error(`"${p.titulo}" y "${q.titulo}" podrían hacerse a la vez y los dos tocan ${archivos.join(', ')}. Haz que uno espere al otro o quita el archivo de uno de los dos.`);
    }
    foco.revision++;
    soltarEsperas(plan);
    (plan.ediciones ??= []).push(nota);
    plan.editado = true;
    const titulo = antesDe.find(p => p.id === foco.id)?.titulo ?? foco.titulo;
    recordar(plan, antesDe, `${{ modificar: 'editar', anadir: 'añadir', dividir: 'dividir', unir: 'unir', adelantar: 'adelantar', quitar: 'quitar', marcar: 'cambiar la marca de' }[e.tipo]} «${titulo}»`);
    guardarPlan(raiz, plan);
    return { id: plan.pasos.includes(foco) ? foco.id : plan.pasos[0].id, terminado: estabaTerminado };
  });
}
