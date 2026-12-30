// Servidor MCP por stdio (JSON-RPC, un mensaje por línea). Se ejecuta desde CARPETA/bin, en el proyecto.
// Cada sesión del agente arranca el suyo. El hook añade "_sesion" a los argumentos para identificarla.
import * as path from 'node:path';
import * as readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { AGENTE } from '#agente/agente';
import {
  EJECUTORES, RIESGOS, Guia, Paso, Plan, alEntregar, contarPrueba, limpiarComando, limpiarPuntos, anunciado, atendido, bloqueos, conCerrojo, dentro, enMarcha, enRevision, esDeHumano, guardarPlan, latir, leerPlan, leerReglas, pasoDeSesion, reiniciar, terminado,
} from './nucleo';
import { calcularCambios, estadoGit, leerCopia, prepararCopias } from './copias';
import { diferencias } from './diferencias';
import { archivar, esBorrador, podar } from './historial';
import { antecesores, choques } from './edicion';
import { anotarEvaluacion, choquesNuevos, conPropuesta, porEvaluar } from './propuesta';
import { INSTRUCCIONES } from './instrucciones';
import { anotarSpec, comprobarCubre, contarCubre, contarSpec, rutaSpec, sinCubrir } from './spec';

const RAIZ = path.resolve(__dirname, '..', '..');
// Los agentes cortan las llamadas MCP largas; se responde antes de su límite (30 minutos).
const ESPERA_MS = 20 * 60_000;

const texto = { type: 'string', minLength: 1 };
const lista = { type: 'array', items: { type: 'string' } };
const objeto = (properties: object, required: string[]) => ({ type: 'object', properties, required });

const comprobacion = { ...texto, description: 'Cómo se sabe que está terminado: prueba, comando o resultado visible, y qué debe salir' };
const comando = {
  type: 'string',
  description: `Comando que comprueba este paso sin preguntar nada y termina con código 0 solo si está bien, p. ej. "npm test", "pytest tests/api" o "cargo check". No lo ejecutas tú: al entregar el paso lo ejecuta la extensión en la raíz del proyecto, con ${process.platform === 'win32' ? 'cmd.exe' : 'sh'}. El usuario puede cambiarlo. Omítelo si ningún comando sirve; no pongas uno que no compruebe nada`,
};
const manual = { ...lista, description: 'Lo que el usuario debe mirar por sí mismo al revisar, en frases cortas, p. ej. "Abrir Ajustes y guardar un cambio". Solo para lo que un comando no puede comprobar' };
const sugerencia = {
  type: 'string', enum: [...EJECUTORES],
  description: 'Quién conviene que lo haga, solo si lo dicen el usuario o las reglas del proyecto. agente: tú; sesion: otra sesión; humano: el usuario; guia: el usuario con tu código y guía',
};
const critico = (quitar: boolean) => ({
  ...objeto({
    riesgo: { type: 'string', enum: [...Object.keys(RIESGOS), ...(quitar ? ['ninguno'] : [])], description: Object.entries(RIESGOS).map(([k, v]) => `${k}: ${v}`).join('; ') + (quitar ? '; ninguno: quita la marca' : '') },
    motivo: { ...texto, description: 'Qué pasaría si sale mal, en una frase concreta, p. ej. "si falla la migración, se pierden los usuarios"' },
  }, ['riesgo', 'motivo']),
  description: 'Solo si un error en este paso costaría caro o sería difícil de deshacer. El usuario lo verá resaltado. Omítelo en los demás',
});
const cubre = { ...lista, description: 'Solo si el plan parte de una SPEC con requisitos numerados: los que este paso ayuda a cumplir, p. ej. ["R1", "R3"]' };
const dependencias = {
  type: 'array', description: 'Pasos que deben terminar antes. Dos pasos que tocan el mismo archivo necesitan un orden',
  items: objeto({
    id: texto,
    motivo: { ...texto, description: 'Qué necesita de ese paso, en pocas palabras, p. ej. "necesita la tabla de usuarios"' },
  }, ['id', 'motivo']),
};

const OPINIONES = ['bien', 'con_reparos', 'mal'], GRAVEDADES = ['grave', 'leve'];
const VEREDICTOS = ['viable', 'con_cambios', 'no_recomendable'];

const HERRAMIENTAS = [
  {
    name: 'ver_reglas',
    description: 'Devuelve las reglas del usuario para los planes de este proyecto. Llámala antes de presentar un plan.',
    inputSchema: objeto({}, []),
  },
  {
    name: 'presentar_plan',
    description: 'Muestra al usuario el plan de desarrollo como un diagrama de pasos. Llámala antes de modificar nada. Reemplaza el plan anterior.\n\nDivide el trabajo en varios pasos. Cada uno tiene un solo resultado, se comprueba por sí mismo, deja el proyecto funcionando y se revisa de una vez. Una aplicación, un juego o una función completa son varios pasos, aunque quepan en un archivo: un buscaminas serían tablero y minas, descubrir casillas, banderas y final de la partida, e interfaz. No separes una función de sus pruebas. Un solo paso vale únicamente para un cambio pequeño.',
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
          comando,
          comprobacion_manual: manual,
          cubre,
          archivos: { ...lista, description: 'Todos los archivos que se crearán o modificarán: ruta relativa, carpeta ("src/icons/") o comodín ("docs/*.md")' },
          depende_de: dependencias,
          ejecutor_sugerido: sugerencia,
          critico: critico(false),
        }, ['id', 'titulo', 'descripcion', 'comprobacion', 'archivos', 'depende_de']),
      },
      spec: { ...texto, description: 'Ruta del Markdown con la especificación, si el usuario te pide partir de una. Antes de presentar el plan, léela entera y resuelve con el usuario sus preguntas abiertas y contradicciones. Si numera sus requisitos (títulos como "### R1. ..."), indica en "cubre" los de cada paso: cada requisito debe estar en algún paso o en "sin_cubrir". No modifiques ese archivo' },
      sin_cubrir: {
        type: 'array', description: 'Requisitos de la SPEC que este plan no hace, porque lo dicen la SPEC o el usuario. El usuario lo verá',
        items: objeto({ requisito: texto, motivo: texto }, ['requisito', 'motivo']),
      },
      motivo_un_paso: { ...texto, description: 'Solo si una respuesta anterior te lo pidió: por qué no conviene dividir el trabajo, en una frase. El usuario la verá' },
    }, ['titulo', 'contexto', 'pasos']),
  },
  {
    name: 'solicitar_aprobacion',
    description: 'Pide al usuario que apruebe un paso y elija quién lo hace, y espera su decisión. Puede tardar muchos minutos.',
    inputSchema: objeto({ id: texto }, ['id']),
  },
  {
    name: 'revisar_paso',
    description: 'Modifica un paso no empezado, por ejemplo cuando el usuario pide cambios. Después hay que volver a solicitar su aprobación. Con solo "id" y "cubre" anota los requisitos de cualquier paso, sin volver a pedirla.',
    inputSchema: objeto({ id: texto, titulo: texto, descripcion: texto, comprobacion, comando, comprobacion_manual: manual, archivos: lista, cubre, depende_de: dependencias, critico: critico(true) }, ['id']),
  },
  {
    name: 'completar_paso',
    description: 'Entrega el paso que está desarrollando esta sesión. Espera a que la extensión lo compruebe y a que el usuario lo revise, si hace falta. Puede tardar muchos minutos.',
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
    name: 'evaluar_reorganizacion',
    description: 'Dice al usuario si es viable el orden nuevo que ha propuesto en el diagrama. Úsala solo cuando una respuesta incluya REORGANIZACIÓN PROPUESTA.',
    inputSchema: objeto({
      propuesta: { type: 'integer', description: 'Su número' },
      veredicto: { type: 'string', enum: VEREDICTOS, description: 'viable: funciona tal cual. con_cambios: funciona si se ajustan pasos. no_recomendable: rompe algo o cuesta más de lo que aporta' },
      explicacion: { ...texto, description: 'Por qué, en pocas frases y con lo que has visto en el código: qué se rompe, qué falta o qué se gana' },
      ajustes: {
        type: 'array', description: 'Solo con con_cambios: qué cambiar en cada paso sin empezar, además de lo que movió el usuario. Omite lo que no cambie',
        items: objeto({ id: texto, depende_de: { ...dependencias, description: 'Lista completa de pasos que debe esperar' }, descripcion: texto, comprobacion, archivos: lista }, ['id']),
      },
    }, ['propuesta', 'veredicto', 'explicacion']),
  },
  {
    name: 'leer_entrega',
    description: 'Devuelve un paso ya entregado por otra sesión, con sus cambios, para que des una segunda opinión. Úsala solo si el usuario te pide revisar ese paso.',
    inputSchema: objeto({ id: texto }, ['id']),
  },
  {
    name: 'dar_opinion',
    description: 'Muestra al usuario tu opinión sobre el paso que has leído con leer_entrega.',
    inputSchema: objeto({
      id: texto,
      veredicto: { type: 'string', enum: OPINIONES, description: 'bien: no has encontrado nada que corregir. con_reparos: sirve, pero convendría corregir algo. mal: no hace lo que se pidió o rompe algo' },
      resumen: { ...texto, description: 'Tu conclusión en una o dos frases, y qué no has podido comprobar' },
      hallazgos: {
        type: 'array', description: 'Un problema concreto en cada uno, lo más grave primero. Vacío si no hay ninguno',
        items: objeto({
          gravedad: { type: 'string', enum: GRAVEDADES, description: 'grave: falla, pierde datos, es inseguro o no cumple el paso. leve: lo demás' },
          texto: { ...texto, description: 'Qué pasa, en qué caso, y cómo corregirlo' },
          archivo: { ...texto, description: 'Ruta relativa al proyecto' }, linea: { type: 'integer', minimum: 1, description: 'En la versión actual' },
        }, ['gravedad', 'texto']),
      },
    }, ['id', 'veredicto', 'resumen', 'hallazgos']),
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

/** Pasos en los que el usuario ya ha respondido y falta que actúe la sesión que lleva el plan: van antes que los que aún no ha decidido. */
const respondidos = (plan: Plan) => plan.pasos.filter(p => p.estado === 'preparando_guia'
  || ((p.estado === 'cambios' || (p.estado === 'aceptado' && p.ejecutor === 'agente')) && !bloqueos(plan, p).length));

/** Lo que la SPEC pide y ningún paso hace. */
const faltaCubrir = (plan: Plan) => { const f = sinCubrir(plan); return f.length ? ` Ningún paso cubre estos requisitos de la SPEC: ${f.join(', ')}. Díselo al usuario.` : ''; };

/** Qué le toca a la sesión que lleva el plan. "esperar" indica que todo depende de otros. */
function siguiente(plan: Plan, sesion?: string): { t: string; esperar: boolean } {
  const ajenos = plan.pasos.filter(p => p.estado === 'hecho' && p.ejecutor && p.ejecutor !== 'agente');
  const hechos = ajenos.length
    ? `\nTerminados por otros (lee sus archivos antes de continuar):\n${ajenos.map(p => `- ${p.id}: ${p.resumen}`).join('\n')}` : '';
  if (plan.pasos.every(terminado)) return { t: `No quedan pasos: el plan ha terminado.${faltaCubrir(plan)}${hechos}`, esperar: false };
  const propio = plan.pasos.find(p => p === pasoDeSesion(plan, sesion));
  if (propio) return { t: `Tienes "${propio.id}" en desarrollo. Termínalo con completar_paso.${hechos}`, esperar: false };
  const revisando = enRevision(plan, sesion);
  if (revisando) return { t: `"${revisando.id}" está entregado y falta su comprobación o la revisión del usuario. Llama a completar_paso con ese id para esperar su respuesta.${hechos}`, esperar: false };
  const listos = respondidos(plan), guias = listos.filter(p => p.estado === 'preparando_guia').map(p => p.id), cola = listos.filter(p => p.estado !== 'preparando_guia').map(p => p.id);
  const incompletos = plan.manual ? plan.pasos.filter(p => p.estado === 'pendiente' && p.porCompletar).map(p => p.id) : [];
  if (!listos.length && incompletos.length) return { esperar: false, t: `El usuario ha escrito estos pasos sin todos sus datos: ${incompletos.join(', ')}. Investiga el proyecto y complétalos todos con revisar_paso (descripcion, comprobacion y archivos) antes de solicitar ninguna aprobación, para que vea el plan entero.${hechos}` };
  const libres = [...cola, ...plan.pasos.filter(p => p.estado === 'pendiente' && !bloqueos(plan, p).length).map(p => p.id)];
  if (guias.length || libres.length) {
    for (const id of guias) contados.add(id);
    return { esperar: false, t: [
      guias.length ? `El usuario espera la guía de: ${guias.join(', ')}. Usa entregar_guia.` : '',
      libres.length ? `Pasos disponibles: ${libres.join(', ')}. Usa solicitar_aprobacion con ${cola.length ? `"${cola[0]}": el usuario ya ha respondido en ese paso` : 'el siguiente'}.` : '',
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

/** Comprueba que las dependencias existen y no forman un ciclo. */
function comprobarOrden(pasos: Paso[]) {
  for (const p of pasos) for (const d of p.depende_de) {
    if (!pasos.some(q => q.id === d)) throw new Error(`"${p.id}" depende de "${d}", que no existe.`);
  }
  if (!antecesores(pasos)) throw new Error('Las dependencias forman un ciclo.');
}

/** Dos pasos sin orden entre sí podrían hacerse a la vez: no pueden anunciar el mismo archivo. "previos": los que ya se cruzaban antes, porque el usuario lo quiso así. */
function comprobarArchivos(pasos: Paso[], previos?: Paso[]) {
  comprobarOrden(pasos);
  const lista = (previos ? choquesNuevos(RAIZ, previos, pasos) : choques(RAIZ, pasos, antecesores(pasos)!))
    .map(c => `"${c.p.id}" y "${c.q.id}" tocan ${c.archivos.join(', ')}`);
  if (lista.length) throw new Error(`Hay pasos sin orden entre sí que tocan los mismos archivos: ${lista.join('; ')}. Haz que uno dependa del otro, únelos o reparte los archivos.`);
}

/** Con "a" vacío no cambia nada; un texto o una lista vacíos quitan lo que hubiera. */
function leerPrueba(p: Paso, a: Args) {
  if (a.comando !== undefined) {
    if (typeof a.comando !== 'string') throw new Error('"comando" debe ser un texto.');
    p.comando = limpiarComando(a.comando);
  }
  if (a.comprobacion_manual !== undefined) p.manual = limpiarPuntos(cadenas(a, 'comprobacion_manual'));
  if (!p.comando) delete p.comando;
  if (!p.manual?.length) delete p.manual;
  return p;
}

function leerSugerencia(a: Args): Pick<Paso, 'sugerido'> {
  if (a.ejecutor_sugerido === undefined) return {};
  const v = cadena(a, 'ejecutor_sugerido');
  if (!EJECUTORES.includes(v)) throw new Error(`"ejecutor_sugerido" debe ser uno de: ${EJECUTORES.join(', ')}.`);
  return { sugerido: v as Paso['sugerido'] };
}

/** Pone o quita la marca de crítico. Si el usuario ya decidió, se respeta. */
function leerCritico(p: Paso, a: Args) {
  if (a.critico === undefined || p.criticoElegido) return p;
  const c = a.critico as Args;
  if (!c || typeof c !== 'object') throw new Error('"critico" debe ser { riesgo, motivo }.');
  const riesgo = cadena(c, 'riesgo');
  if (riesgo === 'ninguno') delete p.critico;
  else if (Object.hasOwn(RIESGOS, riesgo)) p.critico = { riesgo: riesgo as keyof typeof RIESGOS, motivo: cadena(c, 'motivo') };
  else throw new Error(`"riesgo" debe ser uno de: ${Object.keys(RIESGOS).join(', ')}.`);
  return p;
}
const contarCritico = (p: Paso) => p.critico ? `Paso CRÍTICO: ${p.critico.motivo || 'lo ha marcado el usuario'}` : '';

/** Las reglas que esta sesión ya conoce. */
let reglasVistas = '';
function verReglas(): string {
  reglasVistas = leerReglas(RAIZ);
  return reglasVistas ? `REGLAS DEL USUARIO para los planes de este proyecto. Cúmplelas; si una impide lo que pide, díselo antes de presentar el plan:\n\n${reglasVistas}` : 'Este proyecto no tiene reglas propias.';
}
const reglasDelProyecto = () => { const r = leerReglas(RAIZ); return r ? `# Reglas del usuario en este proyecto\n${r}` : ''; };

/** Ya se le ha pedido a esta sesión que reconsidere un plan de un solo paso. */
let unPasoAvisado = false;
/** La primera vez se devuelve siempre: así el agente lo piensa con los criterios delante, y no basta con rellenar el motivo. */
function leerUnPaso(a: Args, pasos: Paso[]): Pick<Plan, 'unPaso'> {
  if (pasos.length > 1) return {};
  const motivo = a.motivo_un_paso === undefined ? '' : cadena(a, 'motivo_un_paso');
  if (unPasoAvisado && motivo) return { unPaso: motivo };
  unPasoAvisado = true;
  throw new Error(`El plan NO se ha mostrado, porque tiene un solo paso y el usuario no podría revisar el trabajo por partes. Divídelo en pasos con un solo resultado, que se comprueben por sí mismos y dejen el proyecto funcionando, y vuelve a llamar a presentar_plan. Que quepa en un archivo o que el usuario lo pidiera en una frase no es motivo para juntarlo. Si de verdad es un cambio pequeño, o el usuario pidió un solo paso, repite la llamada con "motivo_un_paso".`);
}

const leerCubre = (a: Args): Pick<Paso, 'cubre'> => {
  const ids = a.cubre === undefined ? [] : [...new Set(cadenas(a, 'cubre').map(x => x.trim()).filter(Boolean))];
  return ids.length ? { cubre: ids } : {};
};
/** Cada requisito de la SPEC debe estar en un paso o quedar fuera con un motivo. */
function comprobarRequisitos(plan: Plan, a: Args) {
  if (!plan.requisitos?.length) { for (const p of plan.pasos) delete p.cubre; return; }
  const fuera = a.sin_cubrir ?? [];
  if (!Array.isArray(fuera) || fuera.some(x => !x || typeof x !== 'object')) throw new Error('"sin_cubrir" debe ser una lista de { requisito, motivo }.');
  plan.fuera = Object.fromEntries((fuera as Args[]).map(x => [cadena(x, 'requisito'), cadena(x, 'motivo')]));
  comprobarCubre(plan, [...new Set([...plan.pasos.flatMap(p => p.cubre ?? []), ...Object.keys(plan.fuera)])]);
  if (!Object.keys(plan.fuera).length) delete plan.fuera;
  const faltan = sinCubrir(plan);
  if (faltan.length) throw new Error(`El plan NO se ha mostrado, porque ningún paso cubre estos requisitos de la SPEC "${plan.spec}": ${faltan.join(', ')}. Añade el trabajo que falte e indica en "cubre" los requisitos de cada paso. Si alguno queda fuera porque lo dicen la SPEC o el usuario, ponlo en "sin_cubrir" con el motivo; si no lo dicen, pregunta al usuario.`);
}

function presentar({ a, sesion }: Llamada): string {
  if (leerReglas(RAIZ) !== reglasVistas) {
    throw new Error(`El plan NO se ha mostrado, porque no conocías las reglas actuales del proyecto. Ajústalo si hace falta y vuelve a llamar a presentar_plan.\n\n${verReglas()}`);
  }
  if (!Array.isArray(a.pasos) || !a.pasos.length) throw new Error('El plan necesita al menos un paso.');
  const pasos: Paso[] = (a.pasos as Args[]).map(p => leerCritico(leerPrueba({
    id: cadena(p, 'id'), titulo: cadena(p, 'titulo'), descripcion: cadena(p, 'descripcion'),
    comprobacion: cadena(p, 'comprobacion'), archivos: cadenas(p, 'archivos'), ...leerDependencias(p), ...leerSugerencia(p), ...leerCubre(p),
    estado: 'pendiente', revision: 1, esperando: false,
  }, p), p));
  const ids = new Set(pasos.map(p => p.id));
  if (ids.size !== pasos.length) throw new Error('Hay ids de paso repetidos.');
  for (const p of pasos) {
    if (!/^[A-Za-z0-9_.-]+$/.test(p.id)) throw new Error(`El id "${p.id}" solo puede tener letras sin acento, números, ".", "_" y "-".`);
  }
  comprobarArchivos(pasos);
  const plan: Plan = {
    ...leerUnPaso(a, pasos),
    id: randomUUID(), titulo: cadena(a, 'titulo'), autor: sesion, pasos,
    contexto: a.contexto === undefined ? undefined : cadena(a, 'contexto'),
    ...(a.spec === undefined ? {} : { spec: rutaSpec(RAIZ, cadena(a, 'spec')) }),
  };
  anotarLugar(plan, sesion);
  return conCerrojo(RAIZ, () => {
    const viejo = leerPlan(RAIZ);
    if (viejo) comprobarNovedades(viejo, sesion);
    if (viejo?.manual && !viejo.pasos.every(terminado)) {
      throw new Error(`No se puede reemplazar el plan: "${viejo.titulo}" lo ha creado el usuario y no está terminado. Si lo que pide forma parte de él, llama a continuar_plan. Si es otro desarrollo, pídele que ejecute "${AGENTE.producto}: Archivar el plan actual" y espera a que te confirme.`);
    }
    const ajenos = viejo?.pasos.filter(p => enMarcha(p) && p.ejecutor && p.ejecutor !== 'agente') ?? [];
    if (ajenos.length) {
      throw new Error(`No se puede reemplazar el plan: otros están haciendo ${ajenos.map(p => p.id).join(', ')}. Si ya no es así, pide al usuario que pulse "Reasignar" en esos pasos.`);
    }
    // El mismo plan corregido: no se pierde la SPEC que adjuntó el usuario.
    if (viejo?.spec && !plan.spec && viejo.titulo === plan.titulo && !viejo.pasos.every(terminado)) plan.spec = viejo.spec;
    anotarSpec(RAIZ, plan);
    comprobarRequisitos(plan, a);
    if (viejo && !esBorrador(viejo, plan)) archivar(RAIZ, viejo);
    guardarPlan(RAIZ, plan);
    unPasoAvisado = false;
    podar(RAIZ, plan.id);
    return `Plan mostrado al usuario. ${siguiente(plan, sesion).t}`;
  });
}

const ESTADOS: Record<Paso['estado'], string> = {
  pendiente: 'pendiente', cambios: 'el usuario pidió cambios', aceptado: 'aceptado', preparando_guia: 'espera tu guía',
  en_desarrollo: 'en desarrollo', comprobando: 'comprobándose', revision: 'lo revisa el usuario', hecho: 'hecho', omitido: 'omitido, no lo hagas',
};
const describir = (p: Paso) => [
  `## ${p.id}: ${p.titulo} (${ESTADOS[p.estado]})`, p.descripcion, contarCritico(p),
  p.comprobacion ? `Cómo se comprueba: ${p.comprobacion}` : '', p.comando ? `Comando de comprobación: ${p.comando}` : '',
  p.manual ? `El usuario mirará: ${p.manual.map(m => m.texto).join('; ')}` : '', p.archivos.length ? `Archivos: ${p.archivos.join(', ')}` : '', p.cubre?.length ? `Cubre: ${p.cubre.join(', ')}` : '',
  p.depende_de.length ? `Depende de: ${p.depende_de.join(', ')}` : '', p.resumen ? `Resultado: ${p.resumen}` : '',
  p.estado === 'pendiente' && p.porCompletar ? 'INCOMPLETO: complétalo con revisar_paso (descripcion, comprobacion y archivos) antes de solicitar su aprobación.' : '',
].filter(Boolean).join('\n');

const hayNovedades = (plan: Plan | undefined, sesion?: string): plan is Plan => !!plan?.ediciones?.length && plan.autor === sesion;
/** El agente no debe cambiar un plan sin saber lo que el usuario acaba de editar. La respuesta lleva detrás los cambios. */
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
    delete plan.avisoSpec;
    guardarPlan(RAIZ, plan);
    return ['\n\n# PLAN EDITADO por el usuario en el diagrama', cambios.map(c => `- ${c}`).join('\n'),
      'Así quedan los pasos sin terminar. Sustituyen a los que conocías: respeta el reparto y el orden que ha elegido. Si por el orden nuevo una descripción ya no encaja, ajústala con revisar_paso.',
      ...plan.pasos.filter(p => !terminado(p)).map(describir)].join('\n\n');
  });
}

/** El orden nuevo que el usuario quiere probar, con lo necesario para evaluarlo. */
function reorganizacion(sesion?: string): string {
  if (!porEvaluar(leerPlan(RAIZ), sesion)) return '';
  return conCerrojo(RAIZ, () => {
    const plan = leerPlan(RAIZ), x = porEvaluar(plan, sesion);
    if (!plan || !x) return '';
    Object.assign(x, { estado: 'evaluando', recogida: Date.now(), veces: (x.veces ?? 0) + 1 });
    guardarPlan(RAIZ, plan);
    const lista = (ids: string[], p?: Paso) => ids.map(d => `"${d}"${p?.motivos?.[d] ? ` (${p.motivos[d]})` : ''}`).join(', ') || 'ninguno';
    const juntos = choquesNuevos(RAIZ, plan.pasos, conPropuesta(plan, x));
    return ['\n\n# REORGANIZACIÓN PROPUESTA por el usuario en el diagrama (propuesta ' + x.n + ')',
      'Quiere saber si este orden es viable antes de aplicarlo. El plan todavía NO ha cambiado.',
      Object.entries(x.conexiones).map(([id, ids]) => { const p = plan.pasos.find(q => q.id === id)!; return `- "${id}" espera ahora a: ${lista(p.depende_de, p)}. Esperaría a: ${lista(ids)}.`; }).join('\n'),
      juntos.length ? `Podrían hacerse a la vez y tocan los mismos archivos: ${juntos.map(c => `"${c.p.id}" y "${c.q.id}" (${c.archivos.join(', ')})`).join('; ')}.` : '',
      'Antes de seguir, evalúalo como desarrollador: lee el código que haga falta y mira si cada paso tendría lo que necesita al empezar, si el proyecto seguiría funcionando tras cada uno y si los que irían a la vez se estorban. No des por bueno un orden solo porque lo proponga el usuario, ni lo rechaces solo por ser distinto del tuyo.',
      `No edites archivos ni cambies el plan. Llama a evaluar_reorganizacion con propuesta ${x.n} y después vuelve a lo que estabas haciendo.`,
      '## Pasos sin terminar, con el orden actual', ...plan.pasos.filter(p => !terminado(p)).map(describir)].filter(Boolean).join('\n\n');
  });
}

const evaluar = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const plan = leerPlan(RAIZ);
  if (!plan) throw new Error('Todavía no hay plan.');
  if (plan.autor !== sesion) throw new Error('Solo evalúa los cambios de orden la sesión que lleva el plan.');
  if (plan.propuesta?.n !== a.propuesta) return `El usuario ha cambiado, aplicado o descartado esa propuesta: tu evaluación ya no hace falta. ${siguiente(plan, sesion).t}`;
  const veredicto = cadena(a, 'veredicto'), ajustes = (a.ajustes ?? []) as Args[];
  if (!VEREDICTOS.includes(veredicto)) throw new Error(`"veredicto" debe ser uno de: ${VEREDICTOS.join(', ')}.`);
  if (!Array.isArray(ajustes) || ajustes.some(x => !x || typeof x !== 'object')) throw new Error('"ajustes" debe ser una lista.');
  anotarEvaluacion(RAIZ, plan, {
    veredicto: veredicto as 'viable', explicacion: cadena(a, 'explicacion'),
    ajustes: ajustes.map(x => {
      const archivos = x.archivos === undefined ? undefined : cadenas(x, 'archivos').filter(Boolean);
      for (const f of archivos ?? []) if (!dentro(RAIZ, f)) throw new Error(`"${f}" no es un archivo de este proyecto.`);
      return { id: cadena(x, 'id'), ...(x.depende_de === undefined ? {} : leerDependencias(x)), ...(archivos ? { archivos } : {}),
        ...(x.descripcion === undefined ? {} : { descripcion: cadena(x, 'descripcion') }), ...(x.comprobacion === undefined ? {} : { comprobacion: cadena(x, 'comprobacion') }) };
    }),
  });
  guardarPlan(RAIZ, plan);
  return `Evaluación mostrada al usuario, que decidirá si aplica el orden nuevo. No lo apliques tú. ${siguiente(plan, sesion).t}`;
});
/** Por qué hay que cortar una espera, si hace falta. El encargo va detrás de la respuesta. */
const corta = (plan: Plan, sesion?: string) => porEvaluar(plan, sesion) ? 'Antes de seguir esperando, evalúa la reorganización que propone el usuario.'
  : plan.avisoSpec && hayNovedades(plan, sesion) ? 'Antes de seguir esperando, lee lo que ha cambiado el usuario sobre la SPEC y ajusta el plan.' : '';
const repetir = (herramienta: string) => ` Después vuelve a llamar a ${herramienta} con los mismos datos.`;

const indicaciones = (p: Paso) => (p.critico ? `\n${contarCritico(p)}. Comprueba ese riesgo antes de entregarlo y cuenta en el resultado cómo lo has hecho.` : '') + (p.indicaciones ? `\nINDICACIONES DEL USUARIO para este paso (mandan sobre la descripción): ${p.indicaciones}` : '');

/** Las copias pueden tardar: se hacen antes de tomar el cerrojo, y dentro solo se completa lo que falte. */
function prepararAntes(id: string, puede: (plan: Plan, p: Paso) => boolean) {
  const plan = leerPlan(RAIZ), p = plan?.pasos.find(x => x.id === id);
  if (plan && p?.estado === 'aceptado' && puede(plan, p)) prepararCopias(RAIZ, plan, p);
}

const alAcabar = (p: Paso) => p.comando ? ` Al entregarlo, la extensión ejecutará: ${p.comando}` : '';
const vueltaAtras = (p: Paso) => p.deshecho ? '\nEl usuario deshizo un intento anterior de este paso: los archivos volvieron a como estaban. Léelos de nuevo antes de editar.' : '';

/** Lo dice el hook en cada llamada. El diagrama no abre solo las conversaciones que ya están en una terminal. */
let enTerminal = false;
function anotarLugar(plan: Plan, sesion?: string) {
  const otras = (plan.terminales ?? []).filter(x => x !== sesion);
  if (enTerminal && sesion) otras.push(sesion);
  if (otras.length) plan.terminales = otras; else delete plan.terminales;
}

function empezar(plan: Plan, p: Paso, sesion?: string) {
  anotarLugar(plan, sesion);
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
  const prueba = p.prueba && p.prueba.estado !== 'bien' ? `\n${contarPrueba(p.prueba)}${p.prueba.salida && p.prueba.estado !== 'error' ? ` Final de su salida:\n${p.prueba.salida}\n` : ''}` : '';
  return `CORRECCIONES pedidas por el usuario en "${p.id}": ${p.correcciones}${prueba}\nHazlas, repite la comprobación y vuelve a llamar a completar_paso.`;
}

/** Respuesta para quien solicita un paso ya decidido; undefined si el usuario aún no ha decidido. */
function resolver(plan: Plan, p: Paso, sesion?: string): string | undefined {
  const sigue = () => siguiente(plan, sesion).t;
  if (p.estado === 'cambios' || p.estado === 'preparando_guia') contados.add(p.id);
  switch (p.estado) {
    case 'pendiente': return undefined;
    case 'hecho': return `HECHO: ${p.resumen}. ${sigue()}`;
    case 'omitido': return `OMITIDO. No hagas este paso. ${sigue()}`;
    case 'cambios': return `CAMBIOS PEDIDOS por el usuario: ${p.comentario}\nAjusta el paso con revisar_paso y vuelve a solicitar la aprobación.${plan.manual ? ' Si pide dividirlo o añadir pasos, dile que lo haga en el diagrama: el reparto es suyo.' : plan.pasos.length === 1 ? ' Si pide dividirlo, llama a presentar_plan con los pasos nuevos.' : ''}`;
    case 'preparando_guia': return `GUÍA PEDIDA. El usuario hará "${p.titulo}" con tu ayuda. No edites archivos: lee lo que necesites y llama a entregar_guia con todo el código y las instrucciones.${indicaciones(p)}`;
  }
  if (p.ejecutor === 'sesion') return `DELEGADO en otra sesión de ${AGENTE.nombre}. No hagas este paso. ${sigue()}`;
  if (esDeHumano(p)) return `LO HACE EL USUARIO. No hagas este paso. ${sigue()}`;
  if (p.estado === 'aceptado') empezar(plan, p, sesion);
  else if (p.sesion && p.sesion !== sesion) {
    throw new Error('Ese paso lo tiene otra conversación. Si ya no existe, pide al usuario que pulse "Reasignar".');
  }
  if (p.estado === 'comprobando' || p.estado === 'revision') return `Este paso ya está entregado y falta su comprobación o la revisión del usuario. Llama a completar_paso con el id "${p.id}" para esperar su respuesta.`;
  const correcciones = recogerCorrecciones(plan, p);
  if (correcciones) return correcciones;
  return `APROBADO. Desarrolla solo "${p.titulo}".${p.comprobacion ? ` Antes de darlo por terminado, comprueba: ${p.comprobacion}` : ''}${alAcabar(p)}${contarCubre(plan, p) && `\n${contarCubre(plan, p)}`}${indicaciones(p)}${vueltaAtras(p)}\nDespués llama a completar_paso.`;
}

async function solicitar({ a, sesion, cancelada }: Llamada): Promise<string> {
  const id = cadena(a, 'id');
  const intento = (planId?: string) => prepararAntes(id, (_, p) => p.ejecutor === 'agente') ?? conCerrojo(RAIZ, () => {
    const { plan, paso } = buscar(id);
    if (planId && plan.id !== planId) throw new Error('El plan se ha reemplazado por otro.');
    const propio = pasoDeSesion(plan, sesion);
    if (propio && propio !== paso) throw new Error(`Antes termina "${propio.id}" con completar_paso.`);
    const revisando = enRevision(plan, sesion);
    if (revisando && revisando !== paso) throw new Error(`"${revisando.id}" está entregado, pendiente de comprobar o revisar. Llama a completar_paso con ese id y espera la respuesta.`);
    if (cancelada()) {
      paso.esperando = false;
      guardarPlan(RAIZ, plan);
      return { planId: plan.id, r: 'Cancelado.' };
    }
    const r = resolver(plan, paso, sesion);
    if (r === undefined) {
      const faltan = bloqueos(plan, paso);
      if (faltan.length) throw new Error(`Antes deben terminar: ${faltan.join(', ')}. ${siguiente(plan, sesion).t}`);
      if (paso.porCompletar) throw new Error(`El usuario ha escrito "${paso.id}" sin todos sus datos. Complétalo con revisar_paso (descripcion, comprobacion y archivos), sin cambiar lo que pide, y vuelve a solicitar su aprobación.`);
      // No se espera por un paso sin decidir mientras haya otro en el que el usuario ya ha respondido.
      if (plan.autor === sesion && respondidos(plan).length) {
        if (paso.esperando) { paso.esperando = false; guardarPlan(RAIZ, plan); }
        return { planId: plan.id, r: `"${paso.id}" está TODAVÍA SIN DECIDIR: no lo hagas aún. ${siguiente(plan, sesion).t} Vuelve a "${paso.id}" después.` };
      }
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
    if (cancelada() || plan.id !== planId || paso.estado !== 'pendiente' || !paso.esperando || (plan.autor === sesion && respondidos(plan).length)) r = intento(planId).r;
    else if (corta(plan, sesion)) return corta(plan, sesion) + repetir('solicitar_aprobacion');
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
    if (corta(plan, sesion)) return corta(plan, sesion) + repetir('esperar_avances');
    if (cancelada()) return 'Cancelado.';
    if (Date.now() > limite) return 'Sin novedades todavía. Vuelve a llamar a esperar_avances.';
    await pausa(sesion);
  }
}

const revisar = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const { plan, paso } = buscar(cadena(a, 'id')), previos = structuredClone(plan.pasos);
  comprobarNovedades(plan, sesion);
  if (a.cubre !== undefined) {
    const nuevos = leerCubre(a).cubre ?? [];
    comprobarCubre(plan, nuevos);
    // Solo se anota qué cubre: el trabajo del paso no cambia, así que vale en cualquier estado y no hay que aprobarlo otra vez.
    if (Object.keys(a).every(k => k === 'id' || k === 'cubre')) {
      if (nuevos.length) paso.cubre = nuevos; else delete paso.cubre;
      guardarPlan(RAIZ, plan);
      return `Requisitos de "${paso.id}" anotados.${faltaCubrir(plan)} ${siguiente(plan, sesion).t}`;
    }
  }
  if (paso.estado !== 'pendiente' && paso.estado !== 'cambios') throw new Error(`No se puede revisar un paso en estado "${paso.estado}".`);
  if (plan.manual && paso.estado === 'pendiente') {
    const pide = a.depende_de === undefined ? paso.depende_de : leerDependencias(a).depende_de;
    if ((a.titulo !== undefined && cadena(a, 'titulo') !== paso.titulo) || String([...pide].sort()) !== String([...paso.depende_de].sort())) {
      throw new Error('No se ha cambiado nada: el plan lo ha creado el usuario, y tú no cambias sus títulos ni su orden. Repite la llamada sin "titulo" ni "depende_de". Si ves un problema en el reparto, explícaselo en el chat y que decida él.');
    }
  }
  if (a.titulo !== undefined) paso.titulo = cadena(a, 'titulo');
  if (a.descripcion !== undefined) paso.descripcion = cadena(a, 'descripcion');
  if (a.archivos !== undefined) paso.archivos = cadenas(a, 'archivos');
  if (a.comprobacion !== undefined) paso.comprobacion = cadena(a, 'comprobacion');
  if (a.cubre !== undefined) { delete paso.cubre; Object.assign(paso, leerCubre(a)); }
  leerPrueba(paso, a);
  const respetado = a.critico !== undefined && paso.criticoElegido;
  leerCritico(paso, a);
  if (a.depende_de !== undefined) Object.assign(paso, leerDependencias(a));
  Object.assign(paso, leerSugerencia(a));
  let juntos: string[] = [];
  if (plan.manual) {
    // El orden es del usuario: el agente no puede arreglarlo, solo avisar.
    comprobarOrden(plan.pasos);
    juntos = choques(RAIZ, plan.pasos, antecesores(plan.pasos)!).filter(c => c.p === paso || c.q === paso).map(c => `"${c.p.id}" y "${c.q.id}" (${c.archivos.join(', ')})`);
  } else if (a.archivos !== undefined || a.depende_de !== undefined) comprobarArchivos(plan.pasos, previos);
  if (paso.descripcion && paso.comprobacion && (paso.archivos.length || a.archivos !== undefined)) delete paso.porCompletar;
  reiniciar(paso);
  guardarPlan(RAIZ, plan);
  return `Paso revisado.${a.cubre === undefined ? '' : faltaCubrir(plan)}${respetado ? ' La marca de crítico no cambia, porque la ha decidido el usuario.' : ''}${juntos.length ? ` Podrían hacerse a la vez y tocan los mismos archivos: ${juntos.join('; ')}. Díselo al usuario en el chat, por si quiere que uno espere al otro.` : ''} ${plan.manual ? siguiente(plan, sesion).t : 'Vuelve a llamar a solicitar_aprobacion.'}`;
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
      if (!(entregado && (paso.estado === 'comprobando' || paso.estado === 'revision' || paso.estado === 'hecho'))) {
        if (paso.deshecho && paso.estado !== 'en_desarrollo') throw new Error('El usuario ha DESHECHO este paso: sus archivos han vuelto a como estaban antes de empezarlo. No lo repitas por tu cuenta: pregúntale qué quiere cambiar.');
        if (pasoDeSesion(plan, sesion) !== paso) throw new Error('Esta sesión no tiene ese paso aprobado y en desarrollo. Es posible que el usuario lo haya reasignado: detente y consulta con él.');
        const correcciones = recogerCorrecciones(plan, paso);
        if (correcciones) return correcciones;
        paso.sesion = sesion; // en un plan retomado puede no tener dueño
        paso.resumen = cadena(a, 'resumen');
        paso.resultado = cadena(a, 'resultado');
        if (cambios) paso.cambios = cambios;
        paso.ronda = (paso.ronda ?? 0) + 1;
        alEntregar(paso);
        delete paso.peticion;
        guardarPlan(RAIZ, plan);
      }
      if (paso.estado === 'comprobando' || paso.estado === 'revision') return undefined;
      const bien = `${paso.revisar || (paso.prueba && paso.prueba.estado !== 'bien') ? 'El usuario ha dado el paso por bueno.' : 'Paso completado.'}${paso.prueba ? ` ${contarPrueba(paso.prueba)}` : ''}`;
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
    if (Date.now() > limite) return 'El paso sigue pendiente de comprobar o de que el usuario lo revise. Vuelve a llamar a completar_paso con los mismos datos.';
    await pausa(sesion);
    const { plan, paso: { estado } } = buscar(id);
    if (estado !== 'comprobando' && estado !== 'revision') r = intento();
    else if (corta(plan, sesion)) return corta(plan, sesion) + repetir('completar_paso');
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
  if (enRevision(plan, sesion)) throw new Error(`"${enRevision(plan, sesion)!.id}" está entregado, pendiente de comprobar o revisar. Llama a completar_paso con ese id y espera la respuesta.`);
  if (paso.estado === 'comprobando' || paso.estado === 'revision') throw new Error('Ese paso ya está entregado: se está comprobando o lo revisa el usuario.');
  if (paso.estado === 'en_desarrollo' && paso.sesion !== sesion) throw new Error('Ese paso ya lo está haciendo otra sesión.');
  const correcciones = recogerCorrecciones(plan, paso);
  if (paso.estado === 'aceptado') empezar(plan, paso, sesion);
  const previos = plan.pasos.filter(p => paso.depende_de.includes(p.id));
  const otros = plan.pasos.filter(p => p !== paso && enMarcha(p) && p.archivos.length);
  return [
    `Paso asignado a esta sesión. Desarrolla SOLO este paso y después llama a completar_paso con id "${paso.id}".`,
    `# Plan: ${plan.titulo}`, plan.contexto ?? '', contarSpec(RAIZ, plan), reglasDelProyecto(),
    `# Tu paso: ${paso.titulo}`, paso.descripcion, contarCubre(plan, paso), indicaciones(paso).trim(), vueltaAtras(paso).trim(), correcciones,
    paso.comprobacion ? `Cómo se comprueba: ${paso.comprobacion}${alAcabar(paso)}` : '',
    paso.archivos.length ? `Archivos previstos: ${paso.archivos.join(', ')}` : '',
    previos.length ? `# Pasos previos\n${previos.map(p => `- ${p.titulo} (${p.estado}): ${p.resumen ?? 'sin resumen'}.${paso.motivos?.[p.id] ? ` Motivo de la dependencia: ${paso.motivos[p.id]}.` : ''} Archivos: ${p.archivos.join(', ') || 'no indicados'}`).join('\n')}` : '',
    otros.length ? `# Otros están trabajando ahora en estos archivos; no los modifiques\n${otros.map(p => `- ${p.titulo}: ${p.archivos.join(', ')}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
});

const MAX_DIFERENCIAS = 40_000;
/** Los cambios del paso, hasta un tamaño razonable. Lo que no cabe se puede leer en el proyecto. */
function contarCambios(plan: Plan, p: Paso): string {
  if (!p.cambios) return `No hay registro de los archivos cambiados. Lee los previstos: ${p.archivos.join(', ') || 'no indicados'}`;
  if (!p.cambios.length) return 'No se ha detectado ningún cambio en los archivos.';
  let queda = MAX_DIFERENCIAS;
  return p.cambios.map(c => {
    const titulo = `## ${c.archivo} (${c.tipo}${c.anunciado ? '' : ', no estaba anunciado'})`;
    if (c.tipo === 'nuevo') return `${titulo}\nLéelo entero.`;
    if (c.tipo === 'borrado') return titulo;
    const [antes, despues] = (['antes', 'despues'] as const).map(l => c.visible ? leerCopia(RAIZ, plan.id, p.id, l, c.archivo)?.datos : undefined);
    if (!antes || !despues) return `${titulo}\nNo se guardó cómo era antes. Lee la versión actual.`;
    if (antes.includes(0) || despues.includes(0)) return `${titulo}\nArchivo binario.`;
    const d = diferencias(antes.toString('utf8'), despues.toString('utf8')) || 'Solo cambian los finales de línea.';
    if (d.length > queda) return `${titulo}\nHay demasiados cambios para mostrarlos. Lee la versión actual.`;
    queda -= d.length;
    // La valla debe ser más larga que cualquier serie de comillas invertidas del código.
    const valla = '`'.repeat(Math.max(3, ...[...d.matchAll(/`+/g)].map(m => m[0].length + 1)));
    return `${titulo}\n${valla}diff\n${d}\n${valla}`;
  }).join('\n\n');
}

/** La entrega de la que esta sesión puede opinar. */
function entregaPara(id: string, sesion?: string): { plan: Plan; paso: Paso } {
  const { plan, paso } = buscar(id);
  if (paso.estado !== 'revision' || !paso.opinion || paso.opinion.ronda !== paso.ronda) throw new Error('El usuario ya no espera una segunda opinión de ese paso. Díselo y termina.');
  if (paso.sesion && paso.sesion === sesion) throw new Error('Ese paso lo has hecho tú: la segunda opinión tiene que darla otra conversación.');
  if (paso.opinion.estado !== 'pedida' && paso.opinion.sesion !== sesion) throw new Error('Otra conversación ya está revisando ese paso.');
  return { plan, paso };
}

const leerEntrega = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const { plan, paso } = entregaPara(cadena(a, 'id'), sesion);
  Object.assign(paso.opinion!, { estado: 'en_curso', sesion });
  anotarLugar(plan, sesion);
  guardarPlan(RAIZ, plan);
  return [
    `Da una segunda opinión sobre este paso, que ha hecho ${esDeHumano(paso) ? 'el usuario' : 'otra sesión'}. El usuario decidirá con ella si lo da por bueno.`,
    'Busca errores de verdad: casos que fallan, lo que se pidió y no está, cosas que se han roto en otras partes del proyecto, datos que se pierden y problemas de seguridad. Lee también el código que usa lo que ha cambiado. No te fíes del resumen de quien lo hizo: compruébalo en el código.',
    'No señales gustos ni supuestos que no puedas demostrar. Si no encuentras nada, dilo: es una respuesta válida. No edites archivos ni ejecutes comandos: solo lee. Al acabar llama a dar_opinion y termina.',
    `# Plan: ${plan.titulo}`, plan.contexto ?? '', contarSpec(RAIZ, plan), reglasDelProyecto(),
    `# Paso "${paso.id}": ${paso.titulo}`, paso.descripcion, contarCubre(plan, paso), paso.critico ? `${contarCritico(paso)}. Mira primero ese riesgo.` : '', paso.indicaciones ? `Indicaciones del usuario: ${paso.indicaciones}` : '', paso.correcciones ? `Correcciones que pidió el usuario: ${paso.correcciones}` : '',
    paso.comprobacion ? `Cómo se comprueba: ${paso.comprobacion}` : '',
    `# Lo que dice quien lo hizo\n${paso.resumen ?? 'Nada.'}${paso.resultado ? `\nComprobación: ${paso.resultado}` : ''}`,
    paso.prueba ? `# Comprobación automática\n${contarPrueba(paso.prueba)}${paso.prueba.estado !== 'bien' && paso.prueba.salida ? `\nFinal de su salida:\n${paso.prueba.salida}` : ''}` : '',
    `# Cambios\n${contarCambios(plan, paso)}`,
    plan.pasos.some(p => !terminado(p) && p !== paso) ? `# Lo que harán otros pasos; no lo eches en falta en este\n${plan.pasos.filter(p => !terminado(p) && p !== paso).map(p => `- ${p.titulo}: ${p.descripcion}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
});

const opinar = ({ a, sesion }: Llamada) => conCerrojo(RAIZ, () => {
  const { plan, paso } = entregaPara(cadena(a, 'id'), sesion);
  if (paso.opinion!.estado === 'pedida') throw new Error('Antes lee la entrega con leer_entrega.');
  const veredicto = cadena(a, 'veredicto'), lista = (a.hallazgos ?? []) as Args[];
  if (!OPINIONES.includes(veredicto)) throw new Error(`"veredicto" debe ser uno de: ${OPINIONES.join(', ')}.`);
  if (!Array.isArray(lista) || lista.some(h => !h || typeof h !== 'object')) throw new Error('"hallazgos" debe ser una lista.');
  const hallazgos = lista.map(h => {
    const gravedad = cadena(h, 'gravedad');
    if (!GRAVEDADES.includes(gravedad)) throw new Error(`"gravedad" debe ser uno de: ${GRAVEDADES.join(', ')}.`);
    const archivo = h.archivo === undefined ? undefined : cadena(h, 'archivo');
    if (archivo && !dentro(RAIZ, archivo)) throw new Error(`"${archivo}" no es un archivo de este proyecto.`);
    return { gravedad: gravedad as 'grave', texto: cadena(h, 'texto'), ...(archivo ? { archivo } : {}), ...(archivo && Number.isInteger(h.linea) && (h.linea as number) > 0 ? { linea: h.linea as number } : {}) };
  });
  // Un veredicto que no cuadra con la lista confundiría al usuario.
  if (veredicto === 'bien' ? hallazgos.some(h => h.gravedad === 'grave') : !hallazgos.length) throw new Error(veredicto === 'bien' ? 'Con un hallazgo grave, el veredicto no puede ser "bien".' : `Con "${veredicto}" hay que indicar los hallazgos.`);
  Object.assign(paso.opinion!, { estado: 'dada', veredicto, resumen: cadena(a, 'resumen'), hallazgos });
  guardarPlan(RAIZ, plan);
  return 'Opinión mostrada al usuario. Tu trabajo termina aquí: resúmela en el chat y no corrijas nada, aunque sepas cómo.';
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
  anotarLugar(plan, sesion);
  const aviso = plan.avisoSpec ?? '';
  delete plan.ediciones; // las verá en el plan completo
  delete plan.avisoSpec;
  if (plan.propuesta) delete plan.propuesta.veces;
  guardarPlan(RAIZ, plan);
  return [
    `# Plan: ${plan.titulo}`, plan.contexto ?? '', contarSpec(RAIZ, plan), reglasDelProyecto(),
    plan.manual ? 'Este plan lo ha creado el usuario. Completa los datos que falten y respeta lo que haya escrito, pero no añadas, quites, juntes, renombres ni reordenes pasos, ni presentes otro plan. Si el reparto tiene un problema, explícaselo en el chat y que decida él.' : '',
    ...plan.pasos.map(describir), aviso, faltaCubrir(plan).trim(),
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
    const { plan, paso } = buscar(id);
    if (cancelada() || paso.estado !== 'en_desarrollo' || !paso.peticion) r = intento(false);
    else if (corta(plan, sesion)) return corta(plan, sesion) + repetir('pedir_archivos');
  }
  return r;
}

const ACCIONES: Record<string, (l: Llamada) => string | Promise<string>> = {
  presentar_plan: presentar, solicitar_aprobacion: solicitar, revisar_paso: revisar, completar_paso: completar,
  pedir_archivos: pedirArchivos, entregar_guia: entregar, esperar_avances: esperar, tomar_paso: tomar,
  continuar_plan: continuar, ver_reglas: verReglas, evaluar_reorganizacion: evaluar, leer_entrega: leerEntrega, dar_opinion: opinar,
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
        capabilities: { tools: {} }, serverInfo: { name: AGENTE.servidor, version: AGENTE.version },
        ...(AGENTE.instruccionesEnMcp ? { instructions: INSTRUCCIONES } : {}),
      } });
    case 'ping': return enviar({ id: m.id, result: {} });
    case 'tools/list': return enviar({ id: m.id, result: { tools: HERRAMIENTAS } });
    case 'tools/call': {
      const { _sesion, _terminal, ...a } = (m.params?.arguments ?? {}) as Args;
      const nombre = String(m.params?.name);
      const s = typeof _sesion === 'string' ? _sesion : undefined;
      enTerminal = _terminal === true;
      let salida: string, isError = false;
      latir(RAIZ, s);
      try {
        if (!Object.hasOwn(ACCIONES, nombre)) throw new Error(`Herramienta desconocida: ${nombre}`);
        salida = await ACCIONES[nombre]({ a, sesion: s, cancelada: () => canceladas.has(m.id) });
      } catch (e) { salida = (e as Error).message; isError = true; }
      // Al cancelar, el usuario ha interrumpido el turno.
      if (canceladas.delete(m.id)) return latir(RAIZ, s, true);
      try {
        salida += novedades(s) + reorganizacion(s);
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
