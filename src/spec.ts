// La SPEC: el Markdown con la especificación de la que parte un plan. El plan guarda su ruta, no una copia.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { AGENTE } from '#agente/agente';
import { conCerrojo, dentro, enMarcha, guardarPlan, leerPlan, terminado } from './nucleo.ts';
import type { Paso, Plan, Requisito } from './nucleo.ts';

/** Ruta absoluta de la SPEC del plan, si sigue en el proyecto. */
export function archivoSpec(raiz: string, plan?: Plan): string | undefined {
  const abs = plan?.spec ? dentro(raiz, plan.spec) : undefined;
  return abs && fs.statSync(abs, { throwIfNoEntry: false })?.isFile() ? abs : undefined;
}

/** Comprueba que es un Markdown del proyecto y devuelve su ruta relativa, con "/". */
export function rutaSpec(raiz: string, archivo: string): string {
  const abs = dentro(raiz, archivo);
  if (!abs) throw new Error(`"${archivo}" no está dentro de este proyecto.`);
  const rel = path.relative(raiz, abs).split(path.sep).join('/');
  if (!/\.(md|markdown)$/i.test(rel) || /[\x00-\x1f"]/.test(rel)) throw new Error(`La SPEC debe ser un archivo Markdown (.md), y "${archivo}" no lo es.`);
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isFile()) throw new Error(`No existe el archivo "${rel}".`);
  return rel;
}

const huella = (lineas: string[]) => createHash('sha256').update(lineas.map(l => l.trimEnd().replace(/^(\s*[-*+] )\[[xX]\]/, '$1[ ]')).filter(Boolean).join('\n')).digest('hex').slice(0, 16);

/** Requisitos de una SPEC: sus títulos con número (R1, RF-2, REQ3...). No cuenta lo que está en comentarios o en bloques de código. */
export function leerRequisitos(texto: string): { requisitos: (Requisito & { linea: number })[]; resto: string } {
  const partes = new Map<string, { titulo: string; linea: number; lineas: string[] }>(), resto: string[] = [];
  let valla = '', comentario = false, nivel = 0, actual: string[] = resto;
  texto.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((cruda, i) => {
    let l = cruda;
    if (comentario) {
      const fin = l.indexOf('-->');
      if (fin < 0) return;
      comentario = false;
      l = l.slice(fin + 3);
    }
    const marca = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (valla) {
      if (marca && marca[1][0] === valla[0] && marca[1].length >= valla.length && !marca[2].trim()) valla = '';
    } else if (marca) valla = marca[1];
    else {
      l = l.replace(/<!--.*?-->/g, '');
      if (/^\s*<!--/.test(l)) { comentario = true; return; }
      const t = /^ {0,3}(#{1,6})\s+(.*?)[\s#]*$/.exec(l);
      const r = t && /^[*_[]*((?:R|RF|RNF|REQ)-?\d+(?:\.\d+)*)(?![\p{L}\p{N}])(.*)$/u.exec(t[2]);
      if (r) {
        const parte = partes.get(r[1]) ?? { titulo: r[2].replace(/^[\s.:)\]*_–—-]+|[\s*_]+$/g, ''), linea: i, lineas: [] };
        partes.set(r[1], parte); // un número repetido se une: es el mismo requisito
        nivel = t[1].length;
        actual = parte.lineas;
      } else if (t && t[1].length <= nivel) { nivel = 0; actual = resto; }
    }
    actual.push(l);
  });
  return { requisitos: [...partes].map(([id, p]) => ({ id, titulo: p.titulo, huella: huella(p.lineas), linea: p.linea })), resto: huella(resto) };
}

/** Lo que dice ahora la SPEC del plan; undefined si ya no está. */
export function specActual(raiz: string, plan: Plan) {
  const abs = archivoSpec(raiz, plan);
  return abs ? leerRequisitos(fs.readFileSync(abs, 'utf8')) : undefined;
}

/** Guarda en el plan lo que dice ahora la SPEC. */
export function anotarSpec(raiz: string, plan: Plan) {
  const s = specActual(raiz, plan);
  if (!s) return;
  plan.requisitos = s.requisitos.map(({ linea, ...r }) => r);
  plan.restoSpec = s.resto;
}

/** Qué ha cambiado en la SPEC desde que se hizo el plan. "clave" identifica lo que ha visto el usuario. */
export function cambiosSpec(raiz: string, plan: Plan) {
  let s: ReturnType<typeof specActual>;
  try { s = plan.requisitos && specActual(raiz, plan); } catch { /* otro programa la está guardando: se mira en la próxima */ }
  if (!s) return undefined;
  const eran = new Map(plan.requisitos!.map(r => [r.id, r])), son = new Set(s.requisitos.map(r => r.id));
  const c = {
    nuevos: s.requisitos.filter(r => !eran.has(r.id)).map(r => r.id),
    cambiados: s.requisitos.filter(r => eran.has(r.id) && eran.get(r.id)!.huella !== r.huella).map(r => r.id),
    quitados: [...eran.keys()].filter(id => !son.has(id)), resto: s.resto !== plan.restoSpec,
  };
  if (!c.nuevos.length && !c.cambiados.length && !c.quitados.length && !c.resto) return undefined;
  return { ...c, clave: huella([s.resto, ...s.requisitos.map(r => r.id + r.huella)]) };
}
const contarCambios = (c: NonNullable<ReturnType<typeof cambiosSpec>>) => [
  c.cambiados.length ? `modificados: ${c.cambiados.join(', ')}` : '', c.nuevos.length ? `nuevos: ${c.nuevos.join(', ')}` : '',
  c.quitados.length ? `quitados: ${c.quitados.join(', ')}` : '', c.resto ? 'también el texto que no es de ningún requisito' : '',
].filter(Boolean).join('; ');

export type EstadoRequisito = 'hecho' | 'en_marcha' | 'pendiente' | 'sin_cubrir' | 'fuera';
/** Cómo va cada requisito, según los pasos que lo cubren. Los omitidos no cuentan. */
export function cobertura(plan: Plan): { id: string; titulo: string; estado: EstadoRequisito; pasos: string[]; motivo?: string }[] {
  return (plan.requisitos ?? []).map(({ id, titulo }) => {
    const pasos = plan.pasos.filter(p => p.cubre?.includes(id) && p.estado !== 'omitido'), motivo = plan.fuera?.[id];
    const estado = !pasos.length ? motivo === undefined ? 'sin_cubrir' : 'fuera' : pasos.every(terminado) ? 'hecho'
      : pasos.some(p => terminado(p) || enMarcha(p)) ? 'en_marcha' : 'pendiente';
    return { id, titulo, estado, pasos: pasos.map(p => p.id), ...(estado === 'fuera' ? { motivo } : {}) };
  });
}
const conTitulo = (r: { id: string; titulo: string }) => r.titulo ? `${r.id} (${r.titulo})` : r.id;
export const sinCubrir = (plan: Plan) => cobertura(plan).filter(r => r.estado === 'sin_cubrir').map(conTitulo);

/** Comprueba que esos requisitos están en la SPEC. */
export function comprobarCubre(plan: Plan, ids: string[]) {
  const malos = ids.filter(id => !plan.requisitos?.some(r => r.id === id));
  if (malos.length) throw new Error(`La SPEC no tiene ${malos.length === 1 ? 'el requisito' : 'los requisitos'} ${malos.join(', ')}. ${plan.requisitos?.length ? `Tiene: ${plan.requisitos.map(r => r.id).join(', ')}.` : 'No tiene ninguno numerado.'}`);
}

/** Qué requisitos cubre el paso, para quien lo hace o lo revisa. */
export function contarCubre(plan: Plan, p: Paso): string {
  const suyos = (plan.requisitos ?? []).filter(r => p.cubre?.includes(r.id));
  if (!suyos.length) return '';
  const otros = suyos.filter(r => plan.pasos.some(q => q !== p && q.estado !== 'omitido' && q.cubre?.includes(r.id))).map(r => r.id);
  return `Requisitos de la SPEC que cubre: ${suyos.map(conTitulo).join(', ')}. Comprueba lo que pide cada uno.${otros.length ? ` Otros pasos cubren también ${otros.join(', ')}: aquí solo cuenta la parte de este.` : ''}`;
}

const avisar = (plan: Plan, aviso: string) => { (plan.ediciones ??= []).push(aviso); plan.avisoSpec = aviso; };

/** El usuario ha visto que la SPEC ha cambiado: se lo cuenta al agente o decide que no afecta al plan. */
export function resolverCambioSpec(raiz: string, planId: string, clave: string, contarlo: boolean) {
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz), c = plan?.id === planId ? cambiosSpec(raiz, plan) : undefined;
    if (!plan || c?.clave !== clave) throw new Error('La SPEC o el plan han cambiado otra vez. Mira el aviso nuevo.');
    anotarSpec(raiz, plan);
    if (contarlo) {
      const tocados = plan.pasos.filter(p => p.cubre?.some(id => c.cambiados.includes(id) || c.quitados.includes(id)));
      const ids = (pasos: Paso[]) => pasos.map(p => `"${p.id}"`).join(', '), libres = tocados.filter(p => p.estado === 'pendiente' || p.estado === 'cambios'), resto = tocados.filter(p => p.estado !== 'omitido' && !libres.includes(p));
      const faltan = sinCubrir(plan);
      avisar(plan, [`La SPEC "${plan.spec}" ha cambiado (${contarCambios(c)}). Vuelve a leerla entera antes de seguir.`,
        libres.length ? `Ajusta con revisar_paso los pasos sin empezar que lo necesiten: ${ids(libres)} cubren algo de lo que ha cambiado.` : 'Ajusta con revisar_paso los pasos sin empezar que lo necesiten.',
        resto.length ? `Ya empezados o terminados: ${ids(resto)}. No los rehagas por tu cuenta: explica al usuario qué dejaría de cumplirse y que decida él.` : '',
        faltan.length ? `Sin cubrir: ${faltan.join(', ')}. Si encajan en un paso, añádelos a su "cubre"; si hace falta otro paso, dile al usuario que lo añada en el diagrama.` : ''].filter(Boolean).join(' '));
    }
    guardarPlan(raiz, plan);
  });
}

/** El usuario deja un requisito fuera del plan, o lo vuelve a incluir. */
export function dejarFuera(raiz: string, planId: string, id: string, fuera: boolean) {
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    if (plan?.id !== planId) throw new Error('Este plan ya no es el actual.');
    const r = cobertura(plan).find(x => x.id === id);
    if (r?.estado !== (fuera ? 'sin_cubrir' : 'fuera')) throw new Error('Ese requisito ha cambiado mientras decidías. Vuelve a mirarlo.');
    if (fuera) (plan.fuera ??= {})[id] = 'lo ha decidido el usuario'; else delete plan.fuera![id];
    (plan.ediciones ??= []).push(fuera ? `Ha dejado el requisito ${id} fuera de este plan. No lo hagas.` : `Quiere que este plan cubra también el requisito ${id}. Si encaja en un paso, añádelo a su "cubre"; si hace falta otro paso, díselo.`);
    guardarPlan(raiz, plan);
  });
}

/** Adjunta una SPEC al plan actual, o la quita. Quien lleva el plan lo sabrá en su próxima llamada. */
export function ponerSpec(raiz: string, planId: string, archivo?: string) {
  const spec = archivo === undefined ? undefined : rutaSpec(raiz, archivo);
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    if (plan?.id !== planId) throw new Error('El plan actual ha cambiado mientras decidías. Vuelve a intentarlo.');
    if (plan.pasos.every(terminado)) throw new Error('El plan ya está terminado.');
    // La misma: solo hace falta si el plan es anterior a que se guardaran sus requisitos.
    if (plan.spec === spec && (!spec || plan.requisitos)) return;
    const previa = plan.spec;
    for (const k of ['spec', 'requisitos', 'restoSpec', 'fuera', 'avisoSpec'] as const) delete plan[k];
    if (spec !== previa) for (const p of plan.pasos) delete p.cubre;
    if (spec) {
      plan.spec = spec;
      anotarSpec(raiz, plan);
      avisar(plan, `Ha adjuntado la SPEC "${spec}". Léela entera y no la modifiques. Si un paso sin empezar no encaja con ella, ajústalo con revisar_paso; si falta trabajo o algo la contradice, díselo en el chat.`
        + (plan.requisitos?.length ? ` Tiene estos requisitos: ${plan.requisitos.map(conTitulo).join(', ')}. Indica en cada paso, también en los empezados o terminados, cuáles cubre: llama a revisar_paso solo con "id" y "cubre".` : ''));
    } else (plan.ediciones ??= []).push(`Ha quitado la SPEC "${previa}": el plan ya no se guía por ella.`);
    guardarPlan(raiz, plan);
  });
}

/** Lo que debe saber de la SPEC quien hace, continúa o revisa un paso. */
export function contarSpec(raiz: string, plan: Plan): string {
  if (!plan.spec) return '';
  const c = cambiosSpec(raiz, plan);
  return `# SPEC\n${archivoSpec(raiz, plan)
    ? `El plan parte de la SPEC "${plan.spec}". Léela entera antes de empezar. No la modifiques. Si contradice al paso, díselo al usuario en lugar de elegir tú.`
    : `El plan parte de la SPEC "${plan.spec}", pero ese archivo ya no está en el proyecto. Díselo al usuario.`}${c ? ` Ha cambiado desde que se hizo el plan (${contarCambios(c)}): si afecta a lo que haces, díselo al usuario.` : ''}`;
}

/** Para una conversación nueva que cree el plan. */
export const encargoSpec = (spec: string) => `Crea el plan de ${AGENTE.marca} a partir de la SPEC "${spec}". Léela entera e investiga el proyecto. `
  + 'Si tiene preguntas abiertas, contradicciones o requisitos que no se pueden comprobar, pregúntame antes de presentar el plan. '
  + `Después llama a la herramienta ${AGENTE.herramienta('presentar_plan')} con "${spec}" en "spec", e indica en "cubre" qué requisitos cubre cada paso. No modifiques la SPEC.`;
