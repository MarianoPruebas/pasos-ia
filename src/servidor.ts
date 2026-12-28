// Servidor MCP por stdio (JSON-RPC, un mensaje por línea). Se ejecuta desde <proyecto>/.pasos/bin.
// Cada sesión de Claude arranca el suyo. El hook añade "_sesion" a los argumentos para identificarla.
import * as path from 'node:path';
import * as readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import {
  EJECUTORES, Guia, Paso, Plan, anunciado, atendido, bloqueos, conCerrojo, dentro, enMarcha, enRevision, esDeHumano, guardarPlan, latir, leerPlan, leerReglas, pasoDeSesion, reiniciar, terminado,
} from './nucleo';
import { calcularCambios, estadoGit, prepararCopias } from './copias';
import { archivar, esBorrador, podar } from './historial';
import { antecesores, choques } from './edicion';

const RAIZ = path.resolve(__dirname, '..', '..');
// Claude Code corta las llamadas MCP sin actividad a los 30 min; respondemos antes.
const ESPERA_MS = 20 * 60_000;

const INSTRUCCIONES = `Este proyecto usa Pasos IA: el usuario ve el plan como un diagrama, aprueba cada paso y elige quién lo hace.

Si el usuario te pide TOMAR un paso, llama a tomar_paso con su id, desarrolla solo ese paso, haz su comprobación, llama a completar_paso y termina. No presentes otro plan.

Si te pide CONTINUAR el plan, llama a continuar_plan en lugar de presentar otro y sigue desde el punto 2.

En cualquier otro desarrollo que modifique archivos o ejecute comandos:
1. Llama a ver_reglas e investiga con Read, Grep y Glob. Divide el trabajo con los criterios de abajo y llama a presentar_plan. Cualquier paso puede acabar en manos de otra sesión o del usuario, así que cada descripción debe entenderse sin haber leído esta conversación.
2. Antes de cada paso llama a solicitar_aprobacion y espera el resultado. No pidas la aprobación por chat.
3. Actúa según la respuesta:
   - APROBADO: desarrolla SOLO ese paso, haz su comprobación y llama a completar_paso.
   - DELEGADO o LO HACE EL USUARIO: no lo hagas tú. Sigue con otro paso disponible o llama a esperar_avances.
   - GUÍA PEDIDA: no edites archivos. Llama a entregar_guia con el código completo y las instrucciones.
   - CAMBIOS PEDIDOS: usa revisar_paso y vuelve a solicitar la aprobación.
   - OMITIDO: no lo hagas.
4. completar_paso puede esperar a que el usuario revise el resultado. Si responde CORRECCIONES, hazlas, repite la comprobación y vuelve a llamarla.
5. El usuario puede editar el plan en el diagrama. Cuando una respuesta diga PLAN EDITADO, sigue la versión nueva y no deshagas sus cambios.
6. Repite hasta que el plan termine. Antes de continuar sobre el trabajo de otros, lee los archivos que cambiaron.

CRITERIOS PARA DIVIDIR
Un buen paso cumple los cuatro:
- Un solo resultado: se resume en una frase sin "y además".
- Comprobable por sí mismo: una prueba, un comando o algo visible dice si está terminado.
- No rompe nada: al acabarlo el proyecto sigue funcionando aunque no se haga el siguiente.
- Revisable de una vez: el usuario puede entenderlo y aceptarlo sin estudiarlo por partes.
No separes cambios que solo tienen sentido juntos (una función y sus pruebas) ni pasos que cueste más explicar que hacer.
Dos pasos son independientes solo si se cumplen los tres:
- Ninguno necesita el resultado del otro.
- No tocan los mismos archivos ni recursos comunes: dependencias, migraciones, configuración.
- El contrato entre ambos (nombres, tipos, formato de datos) ya está fijado. Si no lo está, crea antes un paso corto que lo defina y haz que ambos dependan de él.
Si dudas, declara la dependencia y explica el motivo.

Anuncia en cada paso todos los archivos que tocará, también los de pruebas, configuración y dependencias. Si al desarrollarlo necesitas otro, llama a pedir_archivos antes de tocarlo, aunque sea con un comando.

Un hook bloquea ediciones y comandos a las sesiones sin un paso aprobado. No intentes eludirlo ni toques la carpeta .pasos.`;

const texto = { type: 'string', minLength: 1 };
const lista = { type: 'array', items: { type: 'string' } };
const objeto = (properties: object, required: string[]) => ({ type: 'object', properties, required });

const comprobacion = { ...texto, description: 'Cómo se sabe que está terminado: prueba, comando o resultado visible, y qué debe salir' };
const sugerencia = {
  type: 'string', enum: [...EJECUTORES],
  description: 'Quién conviene que lo haga, solo si lo dicen el usuario o las reglas del proyecto. agente: tú; sesion: otra sesión; humano: el usuario; guia: el usuario con tu código y guía',
};
const dependencias = {
  type: 'array', description: 'Pasos que deben terminar antes. Dos pasos que tocan el mismo archivo necesitan un orden',
  items: objeto({
    id: texto,
    motivo: { ...texto, description: 'Qué necesita de ese paso, en pocas palabras, p. ej. "necesita la tabla de usuarios"' },
  }, ['id', 'motivo']),
};

const HERRAMIENTAS = [
  {
    name: 'ver_reglas',
    description: 'Devuelve las reglas del usuario para los planes de este proyecto. Llámala antes de presentar un plan.',
    inputSchema: objeto({}, []),
  },
  {
    name: 'presentar_plan',
    description: 'Muestra al usuario el plan de desarrollo como un diagrama de pasos. Llámala antes de modificar nada. Reemplaza el plan anterior.',
    inputSchema: objeto({
      titulo: texto,
      contexto: { ...texto, description: 'Objetivo, decisiones y convenciones que necesita saber quien haga un paso sin haber leído esta conversación' },
      pasos: {
        type: 'array', minItems: 1,
        items: objeto({
          id: { ...texto, pattern: '^[A-Za-z0-9_.-]+$', description: 'Identificador corto y único, sin espacios ni acentos, p. ej. "modelo-usuario"' },
          titulo: { ...texto, description: 'Máximo unas 6 palabras' },
          descripcion: { ...texto, description: 'Qué se hará y por qué' },
          comprobacion,
          archivos: { ...lista, description: 'Todos los archivos que se crearán o modificarán: ruta relativa, carpeta ("src/icons/") o comodín ("docs/*.md")' },
          depende_de: dependencias,
          ejecutor_sugerido: sugerencia,
        }, ['id', 'titulo', 'descripcion', 'comprobacion', 'archivos', 'depende_de']),
      },
    }, ['titulo', 'contexto', 'pasos']),
  },
  {
    name: 'solicitar_aprobacion',
    description: 'Pide al usuario que apruebe un paso y elija quién lo hace, y espera su decisión. Puede tardar muchos minutos.',
    inputSchema: objeto({ id: texto }, ['id']),
  },
  {
    name: 'revisar_paso',
    description: 'Modifica un paso no empezado, por ejemplo cuando el usuario pide cambios. Después hay que volver a solicitar su aprobación.',
    inputSchema: objeto({ id: texto, titulo: texto, descripcion: texto, comprobacion, archivos: lista, depende_de: dependencias }, ['id']),
  },
  {
    name: 'completar_paso',
    description: 'Entrega el paso que está desarrollando esta sesión. Si el usuario quiso revisarlo, espera su respuesta. Puede tardar muchos minutos.',
    inputSchema: objeto({
      id: texto,
      resumen: { ...texto, description: 'Qué se hizo y qué debe saber quien continúe, en pocas frases' },
      resultado: { ...texto, description: 'Qué comprobación hiciste de verdad y qué salió. Si no pudiste hacerla o algo falló, dilo' },
    }, ['id', 'resumen', 'resultado']),
  },
  {
    name: 'pedir_archivos',
    description: 'Pide permiso al usuario para tocar archivos que el paso en desarrollo no anunció, y espera su respuesta. Puede tardar muchos minutos.',
    inputSchema: objeto({ id: texto, archivos: { ...lista, minItems: 1 }, motivo: { ...texto, description: 'Por qué hacen falta en este paso' } }, ['id', 'archivos', 'motivo']),
  },
  {
    name: 'entregar_guia',
    description: 'Entrega al usuario el código y la guía de un paso que hará él mismo. Úsala solo cuando la respuesta sea GUÍA PEDIDA.',
    inputSchema: objeto({
      id: texto,
      guia: { ...texto, description: 'Instrucciones en Markdown, numeradas y en orden: qué hacer, dónde, por qué, y cómo comprobar que funciona' },
      fragmentos: {
        type: 'array', description: 'Todo el código fuente necesario, sin omitir partes',
        items: objeto({
          archivo: { ...texto, description: 'Ruta relativa al proyecto' },
          descripcion: { ...texto, description: 'Dónde va el código: archivo nuevo completo, o en qué punto se inserta o qué reemplaza' },
          codigo: texto,
        }, ['archivo', 'descripcion', 'codigo']),
      },
    }, ['id', 'guia', 'fragmentos']),
  },
  {
    name: 'esperar_avances',
    description: 'Espera a que otras sesiones o el usuario terminen pasos y devuelve qué puedes hacer a continuación. Puede tardar muchos minutos.',
    inputSchema: objeto({}, []),
  },
  {
    name: 'continuar_plan',
    description: 'Devuelve el plan actual completo, con lo ya hecho, para continuarlo en esta conversación. Úsala solo si el usuario te pide continuar o retomar el plan.',
    inputSchema: objeto({}, []),
  },
  {
    name: 'tomar_paso',
    description: 'Empieza un paso que el usuario delegó en esta sesión y devuelve todo su contexto. Úsala solo si el usuario te pide tomar ese paso.',
    inputSchema: objeto({ id: texto }, ['id']),
  },
];

type Args = Record<string, unknown>;
type Llamada = { a: Args; sesion?: string; cancelada: () => boolean };

function cadena(a: Args, k: string): string {
  const v = a[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Falta el texto "${k}".`);
  return v.trim();
}
function cadenas(a: Args, k: string): string[] {
  const v = a[k] ?? [];
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw new Error(`"${k}" debe ser una lista de textos.`);
  return [...new Set((v as string[]).map(x => x.trim()))];
}
let ultimoLatido = 0;
/** Pausa entre consultas de una llamada que espera al usuario. Deja señal de que la sesión sigue atenta. */
function pausa(sesion?: string) {
  if (Date.now() - ultimoLatido > 5000) { ultimoLatido = Date.now(); latir(RAIZ, sesion); }
  return new Promise(r => setTimeout(r, 300));
}

/** Pasos con cambios o guía pedidos de los que habla la respuesta en curso. */
const contados = new Set<string>();
/** Anota que la sesión que lleva el plan ya sabe lo que el usuario pidió en ellos. */
function recoger(sesion?: string) {
  const ids = [...contados];
  contados.clear();
  const falta = (plan?: Plan) => plan?.autor === sesion ? plan!.pasos.filter(p => ids.includes(p.id) && !p.recogido && (p.estado === 'cambios' || p.estado === 'preparando_guia')) : [];
  if (!ids.length || !falta(leerPlan(RAIZ)).length) return;
  conCerrojo(RAIZ, () => {
    const plan = leerPlan(RAIZ), pasos = falta(plan);
    for (const p of pasos) p.recogido = true;
    if (pasos.length) guardarPlan(RAIZ, plan!);
  });
}

function buscar(id: string): { plan: Plan; paso: Paso } {
  const plan = leerPlan(RAIZ);
  if (!plan) throw new Error('Todavía no hay plan. Usa presentar_plan.');
  const paso = plan.pasos.find(p => p.id === id);
  if (!paso) throw new Error(`No existe el paso "${id}". Pasos: ${plan.pasos.map(p => p.id).join(', ')}`);
  return { plan, paso };
}

/** Qué le toca a la sesión que lleva el plan. "esperar" indica que todo depende de otros. */
function siguiente(plan: Plan, sesion?: string): { t: string; esperar: boolean } {
  const ajenos = plan.pasos.filter(p => p.estado === 'hecho' && p.ejecutor && p.ejecutor !== 'agente');
  const hechos = ajenos.length
    ? `\nTerminados por otros (lee sus archivos antes de continuar):\n${ajenos.map(p => `- ${p.id}: ${p.resumen}`).join('\n')}` : '';
  if (plan.pasos.every(terminado)) return { t: `No quedan pasos: el plan ha terminado.${hechos}`, esperar: false };
  const propio = plan.pasos.find(p => p === pasoDeSesion(plan, sesion));
  if (propio) return { t: `Tienes "${propio.id}" en desarrollo. Termínalo con completar_paso.${hechos}`, esperar: false };
  const revisando = enRevision(plan, sesion);
  if (revisando) return { t: `El usuario está revisando "${revisando.id}". Llama a completar_paso con ese id para esperar su respuesta.${hechos}`, esperar: false };
  const guias = plan.pasos.filter(p => p.estado === 'preparando_guia').map(p => p.id);
  const libres = plan.pasos.filter(p => !bloqueos(plan, p).length
    && (p.estado === 'pendiente' || p.estado === 'cambios' || (p.estado === 'aceptado' && p.ejecutor === 'agente'))).map(p => p.id);
  if (guias.length || libres.length) {
    for (const id of guias) contados.add(id);
    return { esperar: false, t: [
      guias.length ? `El usuario espera la guía de: ${guias.join(', ')}. Usa entregar_guia.` : '',
      libres.length ? `Pasos disponibles: ${libres.join(', ')}. Usa solicitar_aprobacion con el siguiente.` : '',
    ].filter(Boolean).join(' ') + hechos };
  }
  return { t: `El resto depende de pasos que hacen otros (${plan.pasos.filter(enMarcha).map(p => p.id).join(', ')}). Llama a esperar_avances.`, esperar: true };
}

function leerDependencias(a: Args): Pick<Paso, 'depende_de' | 'motivos'> {
  const v = a.depende_de ?? [];
  if (!Array.isArray(v) || v.some(d => !d || typeof d !== 'object')) throw new Error('"depende_de" debe ser una lista de { id, motivo }.');
  const motivos = Object.fromEntries((v as Args[]).map(d => [cadena(d, 'id'), cadena(d, 'motivo')]));
  return { depende_de: Object.keys(motivos), motivos };
}

/** Comprueba que las dependencias existen y no forman un ciclo. Devuelve los antecesores de cada paso. */
function comprobarOrden(pasos: Paso[]): Map<string, Set<string>> {
  for (const p of pasos) for (const d of p.depende_de) {
    if (!pasos.some(q => q.id === d)) throw new Error(`"${p.id}" depende de "${d}", que no existe.`);
  }
  const antes = antecesores(pasos);
  if (!antes) throw new Error('Las dependencias forman un ciclo.');
  return antes;
}

/** Dos pasos sin orden entre sí podrían hacerse a la vez: no pueden anunciar el mismo archivo. */
function comprobarArchivos(pasos: Paso[], solo?: Paso) {
  const lista = choques(RAIZ, pasos, comprobarOrden(pasos)).filter(c => !solo || c.p === solo || c.q === solo)
    .map(c => `"${c.p.id}" y "${c.q.id}" tocan ${c.archivos.join(', ')}`);
  if (lista.length) throw new Error(`Hay pasos sin orden entre sí que tocan los mismos archivos: ${lista.join('; ')}. Haz que uno dependa del otro, únelos o reparte los archivos.`);
}

function leerSugerencia(a: Args): Pick<Paso, 'sugerido'> {
  if (a.ejecutor_sugerido === undefined) return {};
  const v = cadena(a, 'ejecutor_sugerido');
  if (!EJECUTORES.includes(v)) throw new Error(`"ejecutor_sugerido" debe ser uno de: ${EJECUTORES.join(', ')}.`);
  return { sugerido: v as Paso['sugerido'] };
}

/** Las reglas que esta sesión ya conoce. */
let reglasVistas = '';
function verReglas(): string {
  reglasVistas = leerReglas(RAIZ);
  return reglasVistas ? `REGLAS DEL USUARIO para los planes de este proyecto. Cúmplelas; si una impide lo que pide, díselo antes de presentar el plan:\n\n${reglasVistas}` : 'Este proyecto no tiene reglas propias.';
}
const reglasDelProyecto = () => { const r = leerReglas(RAIZ); return r ? `# Reglas del usuario en este proyecto\n${r}` : ''; };

function presentar({ a, sesion }: Llamada): string {
  if (leerReglas(RAIZ) !== reglasVistas) {
    throw new Error(`El plan NO se ha mostrado, porque no conocías las reglas actuales del proyecto. Ajústalo si hace falta y vuelve a llamar a presentar_plan.\n\n${verReglas()}`);
  }
  if (!Array.isArray(a.pasos) || !a.pasos.length) throw new Error('El plan necesita al menos un paso.');
  const pasos: Paso[] = (a.pasos as Args[]).map(p => ({
    id: cadena(p, 'id'), titulo: cadena(p, 'titulo'), descripcion: cadena(p, 'descripcion'),
    comprobacion: cadena(p, 'comprobacion'), archivos: cadenas(p, 'archivos'), ...leerDependencias(p), ...leerSugerencia(p),
    estado: 'pendiente', revision: 1, esperando: false,
  }));
  const ids = new Set(pasos.map(p => p.id));
  if (ids.size !== pasos.length) throw new Error('Hay ids de paso repetidos.');
  for (const p of pasos) {
    if (!/^[A-Za-z0-9_.-]+$/.test(p.id)) throw new Error(`El id "${p.id}" solo puede tener letras sin acento, números, ".", "_" y "-".`);
  }
  comprobarArchivos(pasos);
  const plan: Plan = {
    id: randomUUID(), titulo: cadena(a, 'titulo'), autor: sesion, pasos,
    contexto: a.contexto === undefined ? undefined : cadena(a, 'contexto'),
  };
  return conCerrojo(RAIZ, () => {
    const viejo = leerPlan(RAIZ);
    if (viejo) comprobarNovedades(viejo, sesion);
    const ajenos = viejo?.pasos.filter(p => enMarcha(p) && p.ejecutor && p.ejecutor !== 'agente') ?? [];
    if (ajenos.length) {
      throw new Error(`No se puede reemplazar el plan: otros están haciendo ${ajenos.map(p => p.id).join(', ')}. Si ya no es así, pide al usuario que pulse "Reasignar" en esos pasos.`);
    }
    if (viejo && !esBorrador(viejo, plan)) archivar(RAIZ, viejo);
    guardarPlan(RAIZ, plan);
    podar(RAIZ, plan.id);
    return `Plan mostrado al usuario. ${siguiente(plan, sesion).t}`;
  });
}

const ESTADOS: Record<Paso['estado'], string> = {
  pendiente: 'pendiente', cambios: 'el usuario pidió cambios', aceptado: 'aceptado', preparando_guia: 'espera tu guía',
  en_desarrollo: 'en desarrollo', revision: 'lo revisa el usuario', hecho: 'hecho', omitido: 'omitido, no lo hagas',
};
const describir = (p: Paso) => [
  `## ${p.id}: ${p.titulo} (${ESTADOS[p.estado]})`, p.descripcion,
  p.comprobacion ? `Cómo se comprueba: ${p.comprobacion}` : '', p.archivos.length ? `Archivos: ${p.archivos.join(', ')}` : '',
  p.depende_de.length ? `Depende de: ${p.depende_de.join(', ')}` : '', p.resumen ? `Resultado: ${p.resumen}` : '',
  p.estado === 'pendiente' && p.porCompletar ? 'INCOMPLETO: complétalo con revisar_paso (comprobacion y archivos) antes de solicitar su aprobación.' : '',
].filter(Boolean).join('\n');

const hayNovedades = (plan: Plan | undefined, sesion?: string): plan is Plan => !!plan?.ediciones?.length && plan.autor === sesion;
/** Claude no debe cambiar un plan sin saber lo que el usuario acaba de editar. La respuesta lleva detrás los cambios. */
function comprobarNovedades(plan: Plan, sesion?: string) {
  if (hayNovedades(plan, sesion)) throw new Error('No se ha hecho nada, porque el usuario acaba de editar el plan. Lee sus cambios y vuelve a llamar si todavía hace falta.');
}
/** Lo que el usuario editó y la sesión que lleva el plan todavía no sabe. */
function novedades(sesion?: string): string {
  if (!hayNovedades(leerPlan(RAIZ), sesion)) return '';
  return conCerrojo(RAIZ, () => {
    const plan = leerPlan(RAIZ);
    if (!hayNovedades(plan, sesion)) return '';
    const cambios = plan.ediciones!;
    delete plan.ediciones;
    guardarPlan(RAIZ, plan);
    return ['\n\n# PLAN EDITADO por el usuario en el diagrama', cambios.map(c => `- ${c}`).join('\n'),
      'Así quedan los pasos sin terminar. Sustituyen a los que conocías: respeta el reparto y el orden que ha elegido. Si por el orden nuevo una descripción ya no encaja, ajústala con revisar_paso.',
      ...plan.pasos.filter(p => !terminado(p)).map(describir)].join('\n\n');
  });
}

const indicaciones = (p: Paso) => p.indicaciones ? `\nINDICACIONES DEL USUARIO para este paso (mandan sobre la descripción): ${p.indicaciones}` : '';

/** Las copias pueden tardar: se hacen antes de tomar el cerrojo, y dentro solo se completa lo que falte. */
function prepararAntes(id: string, puede: (plan: Plan, p: Paso) => boolean) {
  const plan = leerPlan(RAIZ), p = plan?.pasos.find(x => x.id === id);
  if (plan && p?.estado === 'aceptado' && puede(plan, p)) prepararCopias(RAIZ, plan, p);
}

const vueltaAtras = (p: Paso) => p.deshecho ? '\nEl usuario deshizo un intento anterior de este paso: los archivos volvieron a como estaban. Léelos de nuevo antes de editar.' : '';

function empezar(plan: Plan, p: Paso, sesion?: string) {
  p.estado = 'en_desarrollo';
  p.sesion = sesion;
  p.vigilado = true;
  prepararCopias(RAIZ, plan, p);
  guardarPlan(RAIZ, plan);
}

/** Correcciones que esta sesión todavía no ha recibido. */
function recogerCorrecciones(plan: Plan, p: Paso): string {
  if (!p.porCorregir) return '';
  delete p.porCorregir;
  guardarPlan(RAIZ, plan);
  return `CORRECCIONES pedidas por el usuario en "${p.id}": ${p.correcciones}\nHazlas, repite la comprobación y vuelve a llamar a completar_paso.`;
}

/** Respuesta para quien solicita un paso ya decidido; undefined si el usuario aún no ha decidido. */
function resolver(plan: Plan, p: Paso, sesion?: string): string | undefined {
  const sigue = () => siguiente(plan, sesion).t;
  if (p.estado === 'cambios' || p.estado === 'preparando_guia') contados.add(p.id);
  switch (p.estado) {
    case 'pendiente': return undefined;
    case 'hecho': return `HECHO: ${p.resumen}. ${sigue()}`;
    case 'omitido': return `OMITIDO. No hagas este paso. ${sigue()}`;
    case 'cambios': return `CAMBIOS PEDIDOS por el usuario: ${p.comentario}\nAjusta el paso con revisar_paso y vuelve a solicitar la aprobación.`;
    case 'preparando_guia': return `GUÍA PEDIDA. El usuario hará "${p.titulo}" con tu ayuda. No edites archivos: lee lo que necesites y llama a entregar_guia con todo el código y las instrucciones.${indicaciones(p)}`;
  }
  if (p.ejecutor === 'sesion') return `DELEGADO en otra sesión de Claude. No hagas este paso. ${sigue()}`;
  if (esDeHumano(p)) return `LO HACE EL USUARIO. No hagas este paso. ${sigue()}`;
  if (p.estado === 'aceptado') empezar(plan, p, sesion);
  else if (p.sesion && p.sesion !== sesion) {
    throw new Error('Ese paso lo tiene otra conversación. Si ya no existe, pide al usuario que pulse "Reasignar".');
  }
  if (p.estado === 'revision') return `El usuario está revisando este paso. Llama a completar_paso con el id "${p.id}" para esperar su respuesta.`;
  const correcciones = recogerCorrecciones(plan, p);
  if (correcciones) return correcciones;
  return `APROBADO. Desarrolla solo "${p.titulo}".${p.comprobacion ? ` Antes de darlo por terminado, comprueba: ${p.comprobacion}` : ''}${indicaciones(p)}${vueltaAtras(p)}\nDespués llama a completar_paso.`;
}

async function solicitar({ a, sesion, cancelada }: Llamada): Promise<string> {
  const id = cadena(a, 'id');
  const intento = (planId?: string) => prepararAntes(id, (_, p) => p.ejecutor === 'agente') ?? conCerrojo(RAIZ, () => {
    const { plan, paso } = buscar(id);
    if (planId && plan.id !== planId) throw new Error('El plan se ha reemplazado por otro.');
    const propio = pasoDeSesion(plan, sesion);
    if (propio && propio !== paso) throw new Error(`Antes termina "${propio.id}" con completar_paso.`);
    const revisando = enRevision(plan, sesion);
    if (revisando && revisando !== paso) throw new Error(`El usuario está revisando "${revisando.id}". Llama a completar_paso con ese id y espera su respuesta.`);
    if (cancelada()) {
      paso.esperando = false;
      guardarPlan(RAIZ, plan);
      return { planId: plan.id, r: 'Cancelado.' };
    }
    const r = resolver(plan, paso, sesion);
    if (r === undefined) {
      const faltan = bloqueos(plan, paso);
      if (faltan.length) throw new Error(`Antes deben terminar: ${faltan.join(', ')}. ${siguiente(plan, sesion).t}`);
      if (paso.porCompletar) throw new Error(`El usuario ha escrito "${paso.id}" sin todos sus datos. Complétalo con revisar_paso (comprobacion y archivos), sin cambiar lo que pide, y vuelve a solicitar su aprobación.`);
      if (!paso.esperando) { paso.esperando = true; guardarPlan(RAIZ, plan); }
    }
    return { planId: plan.id, r };
  });
  const limite = Date.now() + ESPERA_MS;
  let { planId, r } = intento();
  while (r === undefined) {
    if (Date.now() > limite) return 'El usuario aún no ha decidido. Vuelve a llamar a solicitar_aprobacion con el mismo id.';
    await pausa(sesion);
    const { plan, paso } = buscar(id); // lectura sin cerrojo: solo se bloquea cuando hay novedades
    if (cancelada() || plan.id !== planId || paso.estado !== 'pendiente' || !paso.esperando) r = intento(planId).r;
  }
  return r;
}

async function esperar({ sesion, cancelada }: Llamada): Promise<string> {
  const limite = Date.now() + ESPERA_MS;
  for (;;) {
    const plan = leerPlan(RAIZ);
    if (!plan) throw new Error('Todavía no hay plan. Usa presentar_plan.');
    const s = siguiente(plan, sesion);
    if (!s.esperar) return s.t;
    if (cancelada()) return 'Cancelado.';
    if (Date.now() > limite) return 'Sin novedades todavía. Vuelve a llamar a esperar_avances.';
    await pausa(sesion);
  }
}

const revisar = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const { plan, paso } = buscar(cadena(a, 'id'));
  comprobarNovedades(plan, sesion);
  if (paso.estado !== 'pendiente' && paso.estado !== 'cambios') throw new Error(`No se puede revisar un paso en estado "${paso.estado}".`);
  if (a.titulo !== undefined) paso.titulo = cadena(a, 'titulo');
  if (a.descripcion !== undefined) paso.descripcion = cadena(a, 'descripcion');
  if (a.archivos !== undefined) paso.archivos = cadenas(a, 'archivos');
  if (a.comprobacion !== undefined) paso.comprobacion = cadena(a, 'comprobacion');
  if (a.depende_de !== undefined) Object.assign(paso, leerDependencias(a));
  Object.assign(paso, leerSugerencia(a));
  if (a.archivos !== undefined || a.depende_de !== undefined) comprobarArchivos(plan.pasos, paso);
  if (paso.comprobacion && (paso.archivos.length || a.archivos !== undefined)) delete paso.porCompletar;
  reiniciar(paso);
  guardarPlan(RAIZ, plan);
  return 'Paso revisado. Vuelve a llamar a solicitar_aprobacion.';
});

/** Entrega el resultado. Si el usuario quiso revisarlo, espera a que lo apruebe o pida correcciones. */
async function completar({ a, sesion, cancelada }: Llamada): Promise<string> {
  const id = cadena(a, 'id');
  const intento = () => {
    // Comparar archivos puede tardar: se hace fuera del cerrojo.
    const previo = buscar(id);
    const cambios = previo.paso.vigilado && !previo.paso.porCorregir && pasoDeSesion(previo.plan, sesion) === previo.paso
      ? calcularCambios(RAIZ, previo.plan, previo.paso, estadoGit(RAIZ)) : undefined;
    return conCerrojo(RAIZ, () => {
      const { plan, paso } = buscar(id);
      const entregado = paso.sesion === sesion && paso.ronda !== undefined;
      if (!(entregado && (paso.estado === 'revision' || paso.estado === 'hecho'))) {
        if (paso.deshecho && paso.estado !== 'en_desarrollo') throw new Error('El usuario ha DESHECHO este paso: sus archivos han vuelto a como estaban antes de empezarlo. No lo repitas por tu cuenta: pregúntale qué quiere cambiar.');
        if (pasoDeSesion(plan, sesion) !== paso) throw new Error('Esta sesión no tiene ese paso aprobado y en desarrollo. Es posible que el usuario lo haya reasignado: detente y consulta con él.');
        const correcciones = recogerCorrecciones(plan, paso);
        if (correcciones) return correcciones;
        paso.sesion = sesion; // en un plan retomado puede no tener dueño
        paso.resumen = cadena(a, 'resumen');
        paso.resultado = cadena(a, 'resultado');
        if (cambios) paso.cambios = cambios;
        paso.ronda = (paso.ronda ?? 0) + 1;
        paso.estado = paso.revisar ? 'revision' : 'hecho';
        delete paso.peticion;
        guardarPlan(RAIZ, plan);
      }
      if (paso.estado === 'revision') return undefined;
      const bien = paso.revisar ? 'El usuario ha dado el paso por bueno.' : 'Paso completado.';
      return paso.ejecutor === 'sesion'
        ? `${bien} Tu trabajo termina aquí: resume al usuario lo que hiciste y no sigas con otros pasos.`
        : `${bien} ${siguiente(plan, sesion).t}`;
    });
  };
  const limite = Date.now() + ESPERA_MS;
  let r = intento();
  while (r === undefined) {
    // Si se cancela, el resultado sigue esperando la revisión.
    if (cancelada()) return 'Cancelado.';
    if (Date.now() > limite) return 'El usuario aún no ha revisado el resultado. Vuelve a llamar a completar_paso con los mismos datos.';
    await pausa(sesion);
    if (buscar(id).paso.estado !== 'revision') r = intento();
  }
  return r;
}

const entregar = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const { plan, paso } = buscar(cadena(a, 'id'));
  if (paso.estado !== 'preparando_guia') throw new Error('El usuario no ha pedido una guía para ese paso.');
  if (!Array.isArray(a.fragmentos)) throw new Error('Falta la lista "fragmentos".');
  const guia: Guia = {
    texto: cadena(a, 'guia'),
    // El código conserva sus espacios y saltos de línea.
    fragmentos: (a.fragmentos as Args[]).map(f => {
      cadena(f, 'codigo');
      return { archivo: cadena(f, 'archivo'), descripcion: cadena(f, 'descripcion'), codigo: f.codigo as string };
    }),
  };
  paso.guia = guia;
  paso.estado = 'en_desarrollo';
  guardarPlan(RAIZ, plan);
  return `Guía entregada: el usuario hará el paso. ${siguiente(plan, sesion).t}`;
});

const tomar = ({ a, sesion }: Llamada) => prepararAntes(cadena(a, 'id'), (plan, p) => p.ejecutor === 'sesion' && plan.autor !== sesion) ?? conCerrojo(RAIZ, () => {
  const { plan, paso } = buscar(cadena(a, 'id'));
  if (paso.ejecutor !== 'sesion' || !enMarcha(paso)) throw new Error('El usuario no ha delegado ese paso en otra sesión.');
  if (plan.autor && plan.autor === sesion) throw new Error('El usuario quiere que este paso lo haga otra sesión, no esta.');
  const propio = pasoDeSesion(plan, sesion);
  if (propio && propio !== paso) throw new Error(`Antes termina "${propio.id}" con completar_paso.`);
  if (enRevision(plan, sesion)) throw new Error(`El usuario está revisando "${enRevision(plan, sesion)!.id}". Llama a completar_paso con ese id y espera su respuesta.`);
  if (paso.estado === 'revision') throw new Error('El usuario está revisando ese paso.');
  if (paso.estado === 'en_desarrollo' && paso.sesion !== sesion) throw new Error('Ese paso ya lo está haciendo otra sesión.');
  const correcciones = recogerCorrecciones(plan, paso);
  if (paso.estado === 'aceptado') empezar(plan, paso, sesion);
  const previos = plan.pasos.filter(p => paso.depende_de.includes(p.id));
  const otros = plan.pasos.filter(p => p !== paso && enMarcha(p) && p.archivos.length);
  return [
    `Paso asignado a esta sesión. Desarrolla SOLO este paso y después llama a completar_paso con id "${paso.id}".`,
    `# Plan: ${plan.titulo}`, plan.contexto ?? '', reglasDelProyecto(),
    `# Tu paso: ${paso.titulo}`, paso.descripcion, indicaciones(paso).trim(), vueltaAtras(paso).trim(), correcciones,
    paso.comprobacion ? `Cómo se comprueba: ${paso.comprobacion}` : '',
    paso.archivos.length ? `Archivos previstos: ${paso.archivos.join(', ')}` : '',
    previos.length ? `# Pasos previos\n${previos.map(p => `- ${p.titulo} (${p.estado}): ${p.resumen ?? 'sin resumen'}.${paso.motivos?.[p.id] ? ` Motivo de la dependencia: ${paso.motivos[p.id]}.` : ''} Archivos: ${p.archivos.join(', ') || 'no indicados'}`).join('\n')}` : '',
    otros.length ? `# Otros están trabajando ahora en estos archivos; no los modifiques\n${otros.map(p => `- ${p.titulo}: ${p.archivos.join(', ')}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
});

/** El usuario quiere seguir el plan en esta conversación, que quizá no lo conoce. */
const continuar = ({ sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const plan = leerPlan(RAIZ);
  if (!plan) throw new Error('Todavía no hay plan. Usa presentar_plan.');
  // Si nadie va a recoger las correcciones de un paso, las hace esta sesión.
  if (!atendido(RAIZ, plan)) for (const p of plan.pasos) if (p.ejecutor === 'agente' && p.estado === 'en_desarrollo' && p.porCorregir) p.sesion = sesion;
  const propio = pasoDeSesion(plan, sesion) ?? enRevision(plan, sesion);
  if (propio?.ejecutor === 'sesion') throw new Error(`Esta sesión solo se encarga de "${propio.id}". Termínalo con completar_paso.`);
  plan.autor = sesion;
  delete plan.ediciones; // las verá en el plan completo
  guardarPlan(RAIZ, plan);
  return [
    `# Plan: ${plan.titulo}`, plan.contexto ?? '', reglasDelProyecto(),
    ...plan.pasos.map(describir),
    `El proyecto puede haber cambiado desde que se hizo el plan: lee los archivos antes de continuar y, si un paso ya no encaja, ajústalo con revisar_paso.\n${siguiente(plan, sesion).t}`,
  ].filter(Boolean).join('\n\n');
});

/** Pide al usuario tocar archivos no anunciados y espera su respuesta. */
async function pedirArchivos({ a, sesion, cancelada }: Llamada): Promise<string> {
  const id = cadena(a, 'id'), motivo = cadena(a, 'motivo');
  const archivos = cadenas(a, 'archivos').filter(Boolean);
  if (!archivos.length) throw new Error('Indica al menos un archivo.');
  for (const f of archivos) if (!dentro(RAIZ, f)) throw new Error(`"${f}" no es un archivo de este proyecto.`);
  const intento = (primera: boolean) => conCerrojo(RAIZ, () => {
    const { plan, paso } = buscar(id);
    if (pasoDeSesion(plan, sesion) !== paso) throw new Error('Esta sesión ya no tiene ese paso en desarrollo. Detente y consulta con el usuario.');
    if (cancelada()) {
      delete paso.peticion;
      guardarPlan(RAIZ, plan);
      return 'Cancelado.';
    }
    const faltan = archivos.filter(f => !paso.archivos.includes(f) && !anunciado(RAIZ, paso, dentro(RAIZ, f)!));
    if (!faltan.length) return 'PERMITIDO. Ya puedes tocar esos archivos en este paso.';
    const negado = paso.denegado?.archivos.some(f => faltan.includes(f));
    if (paso.denegado && !negado) delete paso.denegado; // era de otra petición
    if (paso.denegado) {
      const { comentario } = paso.denegado;
      delete paso.denegado;
      guardarPlan(RAIZ, plan);
      return `NO PERMITIDO por el usuario${comentario ? `: ${comentario}` : ''}. Termina el paso sin tocar ${faltan.join(', ')} o explica al usuario por qué no es posible.`;
    }
    if (primera || !paso.peticion) { paso.peticion = { archivos: faltan, motivo }; guardarPlan(RAIZ, plan); }
    return undefined;
  });
  const limite = Date.now() + ESPERA_MS;
  let r = intento(true);
  while (r === undefined) {
    if (Date.now() > limite) return 'El usuario aún no ha respondido. Vuelve a llamar a pedir_archivos con los mismos datos.';
    await pausa(sesion);
    const { paso } = buscar(id);
    if (cancelada() || paso.estado !== 'en_desarrollo' || !paso.peticion) r = intento(false);
  }
  return r;
}

const ACCIONES: Record<string, (l: Llamada) => string | Promise<string>> = {
  presentar_plan: presentar, solicitar_aprobacion: solicitar, revisar_paso: revisar, completar_paso: completar,
  pedir_archivos: pedirArchivos, entregar_guia: entregar, esperar_avances: esperar, tomar_paso: tomar,
  continuar_plan: continuar, ver_reglas: verReglas,
};

const enviar = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const canceladas = new Set<unknown>();

async function atender(m: { id?: unknown; method?: string; params?: any }) {
  if (m.method === 'notifications/cancelled') { canceladas.add(m.params?.requestId); return; }
  if (m.id === undefined || !m.method) return;
  switch (m.method) {
    case 'initialize':
      return enviar({ id: m.id, result: {
        protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} }, serverInfo: { name: 'pasos', version: '0.12.1' }, instructions: INSTRUCCIONES,
      } });
    case 'ping': return enviar({ id: m.id, result: {} });
    case 'tools/list': return enviar({ id: m.id, result: { tools: HERRAMIENTAS } });
    case 'tools/call': {
      const { _sesion, ...a } = (m.params?.arguments ?? {}) as Args;
      const nombre = String(m.params?.name);
      const s = typeof _sesion === 'string' ? _sesion : undefined;
      let salida: string, isError = false;
      latir(RAIZ, s);
      try {
        if (!Object.hasOwn(ACCIONES, nombre)) throw new Error(`Herramienta desconocida: ${nombre}`);
        salida = await ACCIONES[nombre]({ a, sesion: s, cancelada: () => canceladas.has(m.id) });
      } catch (e) { salida = (e as Error).message; isError = true; }
      // Al cancelar, el usuario ha interrumpido el turno.
      if (canceladas.delete(m.id)) return latir(RAIZ, s, true);
      try {
        salida += novedades(s);
        recoger(s);
        latir(RAIZ, s, !!leerPlan(RAIZ)?.pasos.every(terminado));
      } catch { /* se entregarán en la próxima llamada */ }
      return enviar({ id: m.id, result: { content: [{ type: 'text', text: salida }], isError } });
    }
    default: return enviar({ id: m.id, error: { code: -32601, message: 'Método no disponible' } });
  }
}

readline.createInterface({ input: process.stdin })
  .on('line', l => {
    if (!l.trim()) return;
    let m;
    try { m = JSON.parse(l); } catch { return enviar({ id: null, error: { code: -32700, message: 'JSON no válido' } }); }
    void atender(m);
  })
  .on('close', () => process.exit(0));
