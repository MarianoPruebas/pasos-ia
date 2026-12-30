// Estado compartido entre la extensión, el hook y los servidores MCP (uno por sesión del agente).
// Toda modificación de plan.json se hace dentro de conCerrojo.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AGENTE } from '#agente/agente';

export type Estado = 'pendiente' | 'aceptado' | 'preparando_guia' | 'en_desarrollo' | 'comprobando' | 'revision' | 'cambios' | 'hecho' | 'omitido';
/** agente: la sesión que hizo el plan. sesion: otra sesión. humano: el usuario solo. guia: el usuario con código y guía. */
export type Ejecutor = 'agente' | 'sesion' | 'humano' | 'guia';
export const EJECUTORES: readonly string[] = ['agente', 'sesion', 'humano', 'guia'];

export interface Fragmento { archivo: string; descripcion: string; codigo: string }
/** Un archivo que cambió durante un paso. visible: hay copias para comparar. */
export interface Cambio { archivo: string; tipo: 'nuevo' | 'modificado' | 'borrado'; anunciado: boolean; visible: boolean }
/** Lo que dio el comando que comprueba el paso. Lo ejecuta la extensión, no el agente. */
export interface Prueba {
  comando: string;
  estado: 'bien' | 'mal' | 'tiempo' | 'parada' | 'error';
  codigo?: number;
  segundos: number;
  /** El final de lo que escribió. */
  salida: string;
  cuando: number;
}
/** Algo que el usuario mira por sí mismo. */
export interface Punto { texto: string; bien?: boolean }
/** Lo que opina de la entrega una sesión que no la hizo. */
export interface Hallazgo { gravedad: 'grave' | 'leve'; texto: string; archivo?: string; linea?: number }
export interface Opinion {
  /** pedida: falta que el usuario envíe el encargo. */
  estado: 'pedida' | 'en_curso' | 'dada';
  /** Entrega a la que se refiere. */
  ronda?: number;
  sesion?: string;
  veredicto?: 'bien' | 'con_reparos' | 'mal';
  resumen?: string;
  hallazgos?: Hallazgo[];
}
/** Por qué un error en el paso costaría caro o sería difícil de deshacer. Sin riesgo: lo marcó el usuario. */
export const RIESGOS = { datos: 'puede perder o alterar datos', seguridad: 'afecta a la seguridad', dinero: 'mueve dinero', irreversible: 'no se puede deshacer o sale del proyecto', rompe: 'puede romper algo que ya se usa' };
export interface Critico { riesgo?: keyof typeof RIESGOS; motivo: string }
export interface Guia { texto: string; fragmentos: Fragmento[] }
/** Un apartado numerado de la SPEC, como estaba al hacer el plan. "huella" cambia si cambia su texto. */
export interface Requisito { id: string; titulo: string; huella: string }
export interface Paso {
  id: string;
  titulo: string;
  descripcion: string;
  archivos: string[];
  depende_de: string[];
  /** Por qué espera a cada paso de depende_de. Los planes anteriores a la 0.4 no lo tienen, ni comprobacion. */
  motivos?: Record<string, string>;
  comprobacion?: string;
  /** Comando que lo comprueba: bien si termina con código 0. El usuario lo ve y puede cambiarlo antes de aceptar. */
  comando?: string;
  manual?: Punto[];
  prueba?: Prueba;
  opinion?: Opinion;
  critico?: Critico;
  /** El usuario ha puesto o quitado la marca de crítico: el agente ya no la cambia. */
  criticoElegido?: boolean;
  commit?: { hash: string; rama: string };
  estado: Estado;
  revision: number;
  esperando: boolean;
  ejecutor?: Ejecutor;
  /** Sesión del agente que lo está desarrollando. */
  sesion?: string;
  comentario?: string;
  /** Requisitos de la SPEC que ayuda a cumplir. */
  cubre?: string[];
  resumen?: string;
  /** Lo que el usuario pidió al aceptar el paso. */
  indicaciones?: string;
  /** El usuario quiere ver el resultado antes de dar el paso por hecho. */
  revisar?: boolean;
  /** Qué dio la comprobación, según quien hizo el paso. */
  resultado?: string;
  cambios?: Cambio[];
  /** Veces que se ha entregado el resultado. */
  ronda?: number;
  correcciones?: string;
  /** Quien hace el paso aún no ha recibido las correcciones. */
  porCorregir?: boolean;
  /** El hook exige que los archivos estén anunciados. Falta en los pasos empezados antes de la 0.8. */
  vigilado?: boolean;
  peticion?: { archivos: string[]; motivo: string };
  /** El usuario lo deshizo: sus archivos volvieron a como estaban antes de empezar. */
  deshecho?: boolean;
  /** Quién conviene que lo haga, según las reglas del proyecto. Decide el usuario. */
  sugerido?: Ejecutor;
  /** El agente ya sabe que el usuario pidió cambios o una guía. */
  recogido?: boolean;
  /** Lo añadió el usuario desde el diagrama. */
  anadido?: boolean;
  /** El usuario dejó en blanco la comprobación o los archivos: los completal agente. */
  porCompletar?: boolean;
  denegado?: { archivos: string[]; comentario: string };
  guia?: Guia;
}
/** Lo que habría que cambiar en un paso para que el orden nuevo funcione, según el agente. */
export interface Ajuste { id: string; depende_de?: string[]; motivos?: Record<string, string>; descripcion?: string; comprobacion?: string; archivos?: string[] }
export interface Propuesta {
  n: number;
  /** Último movimiento. */
  cuando: number;
  /** A quién esperaría cada paso que cambia. */
  conexiones: Record<string, string[]>;
  /** Cómo estaba el paso al proponerlo: si cambia, la propuesta caduca. */
  revisiones: Record<string, number>;
  estado: 'pendiente' | 'evaluando' | 'evaluada';
  /** Cuándo la recibió el agente, y cuántas veces se le ha pedido. */
  recogida?: number;
  veces?: number;
  veredicto?: 'viable' | 'con_cambios' | 'no_recomendable';
  explicacion?: string;
  ajustes?: Ajuste[];
}
export interface UltimoCambio {
  cuando: number;
  /** Para el usuario: 'editar «Título»'. */
  que: string;
  /** Ya se ha deshecho: ahora se puede rehacer. */
  rehacer?: boolean;
  /** Los pasos cambiados o quitados, como estaban antes. */
  antes: Paso[];
  /** Los pasos cambiados o nuevos, como quedaron. Si ya no están así, no se puede deshacer. */
  despues: Paso[];
  orden: string[];
}
export interface Plan {
  id: string; titulo: string; contexto?: string; autor?: string; pasos: Paso[];
  /** Lo creó el usuario: el agente completa los pasos, pero no cambia el reparto ni lo sustituye. */
  manual?: boolean;
  /** Por qué el agente presentó todo el trabajo en un solo paso. */
  unPaso?: string;
  /** Markdown del proyecto con la especificación de la que parte. */
  spec?: string;
  /** Lo que decía la SPEC cuando se hizo el plan, para saber si ha cambiado. "restoSpec": lo que no es un requisito. */
  requisitos?: Requisito[];
  restoSpec?: string;
  /** Requisitos que el plan no hace a propósito, con el motivo. */
  fuera?: Record<string, string>;
  /** Cambio de la SPEC que el agente aún no sabe: no debe seguir esperando sin leerlo. */
  avisoSpec?: string;
  /** Sesiones que no están en VS Code, sino en una terminal. */
  terminales?: string[];
  /** El usuario cambió el plan en el diagrama. ediciones: lo que el agente aún no sabe. */
  editado?: boolean;
  ediciones?: string[];
  /** Orden nuevo que el usuario está probando en el diagrama. El plan no cambia hasta que lo aplica. */
  propuesta?: Propuesta;
  numPropuesta?: number;
  /** Lo necesario para deshacer la última edición del usuario, o para rehacerla. */
  ultimoCambio?: UltimoCambio;
  /** Ids que ya no existen y no se pueden volver a usar. */
  retirados?: string[];
}

export type Orden = { plan: string; id: string; revision: number } & (
  | { accion: 'aceptar'; ejecutor: Ejecutor; indicaciones?: string; revisar?: boolean; /** Vacío: sin comando. */ comando?: string; manual?: string[] }
  | { accion: 'aprobar'; /** Puntos de "manual" que el usuario ha visto bien. */ marcados?: number[] }
  | { accion: 'comprobar'; comando: string }
  | { accion: 'corregir'; comentario: string }
  /** Pide una segunda opinión de la entrega. */
  | { accion: 'opinar' }
  | { accion: 'permitir' }
  | { accion: 'denegar'; comentario: string }
  | { accion: 'cambios'; comentario: string }
  | { accion: 'omitir' }
  | { accion: 'reasignar' }
  | { accion: 'terminar'; comentario: string; marcados?: number[] }
);

export const CARPETA = AGENTE.carpeta;
const ruta = (raiz: string, f: string) => path.join(raiz, CARPETA, f);

function dormir(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Exclusión entre procesos: crear una carpeta es atómico. */
export function conCerrojo<T>(raiz: string, f: () => T): T {
  const c = ruta(raiz, 'cerrojo');
  const limite = Date.now() + 8000;
  for (;;) {
    try { fs.mkdirSync(c); break; } catch (e) {
      const codigo = (e as NodeJS.ErrnoException).code;
      if (codigo === 'ENOENT') throw new Error(`${AGENTE.marca} no está activado en este proyecto.`);
      // En Windows, EPERM aparece un instante mientras otro proceso la borra.
      if (codigo !== 'EEXIST' && codigo !== 'EPERM') throw e;
      if (Date.now() > limite) throw new Error('El plan está ocupado. Vuelve a intentarlo.');
      try {
        // Lo dejó un proceso que se cerró a medias: las operaciones duran milisegundos.
        if (Date.now() - fs.statSync(c).mtimeMs > 5000) fs.rmdirSync(c);
      } catch { /* otro proceso lo liberó */ }
      dormir(10);
    }
  }
  try { return f(); } finally {
    try { fs.rmdirSync(c); } catch { /* caduca solo */ }
  }
}

export function leerPlan(raiz: string): Plan | undefined {
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(fs.readFileSync(ruta(raiz, 'plan.json'), 'utf8')) as Plan;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      if (i >= 10) throw e;
      dormir(15);
    }
  }
}

// Escribe y renombra, para que nadie lea un archivo a medias.
// En Windows el renombrado puede fallar un instante si otro proceso lo está leyendo.
export function guardarPlan(raiz: string, plan: Plan) {
  const destino = ruta(raiz, 'plan.json'), tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(plan, null, 2));
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, destino); } catch (e) {
      if (i >= 20) throw e;
      dormir(15);
    }
  }
}

/** Reglas que el usuario escribe para sus planes. Fuera de CARPETA, para poder compartirlas con Git. */
export const REGLAS = AGENTE.reglas;
const MAXIMO_REGLAS = 8000;
export function leerReglas(raiz: string): string {
  let t: string;
  try { t = fs.readFileSync(path.join(raiz, REGLAS), 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw e;
  }
  t = t.replace(/^\uFEFF/, '').replace(/<!--[^]*?(-->|$)/g, '').trim(); // los comentarios son para el usuario
  return t.length > MAXIMO_REGLAS ? t.slice(0, MAXIMO_REGLAS) + '\n(Las reglas siguen, pero son demasiado largas. Díselo al usuario.)' : t;
}

export const rutaPausa = (raiz: string) => ruta(raiz, 'pausa');
export const enPausa = (raiz: string) => fs.existsSync(rutaPausa(raiz));

export const terminado = (p: Paso) => p.estado === 'hecho' || p.estado === 'omitido';
export const enMarcha = (p: Paso) => p.estado === 'aceptado' || p.estado === 'preparando_guia' || p.estado === 'en_desarrollo' || p.estado === 'comprobando' || p.estado === 'revision';
export const esDeHumano = (p: Paso) => p.ejecutor === 'humano' || p.ejecutor === 'guia';

export function bloqueos(plan: Plan, paso: Paso): string[] {
  return paso.depende_de.filter(id => !plan.pasos.some(p => p.id === id && terminado(p)));
}

/** Ruta absoluta de un archivo del proyecto; undefined si apunta fuera. */
export function dentro(raiz: string, archivo: string): string | undefined {
  const abs = path.resolve(raiz, archivo.replace(/\\/g, '/')), rel = path.relative(raiz, abs);
  return rel && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel) ? abs : undefined;
}

/** Si el paso anunció ese archivo, por su ruta, por su carpeta ("src/") o con comodines ("src/*.ts"). */
export function anunciado(raiz: string, p: Paso, abs: string): boolean {
  const rel = path.relative(raiz, abs).split(path.sep).join('/').toLowerCase();
  return p.archivos.some(a => {
    const x = path.posix.normalize(a.replace(/\\/g, '/')).toLowerCase();
    if (/[*?]/.test(x)) {
      const patron = x.split(/(\*\*\/|\*\*|\*|\?)/).map(t => t === '**/' ? '(?:.*/)?' : t === '**' ? '.*' : t === '*' ? '[^/]*' : t === '?' ? '[^/]' : t.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('');
      return new RegExp(`^${patron}$`).test(rel);
    }
    const r = path.relative(raiz, path.resolve(raiz, x)).split(path.sep).join('/').toLowerCase();
    return rel === r || (rel.startsWith(r + '/') && (x.endsWith('/') || !!fs.statSync(path.resolve(raiz, a.replace(/\\/g, '/')), { throwIfNoEntry: false })?.isDirectory()));
  });
}

/** Pasos ya empezados que se apoyan en este, directamente o a través de otros. */
export function seApoyanEn(plan: Plan, paso: Paso): Paso[] {
  const ids = new Set([paso.id]);
  for (let n = 0; n !== ids.size;) {
    n = ids.size;
    for (const p of plan.pasos) if (p.depende_de.some(d => ids.has(d))) ids.add(p.id);
  }
  return plan.pasos.filter(p => p !== paso && ids.has(p.id) && (enMarcha(p) || p.estado === 'hecho'));
}

/** Archivos anunciados por los dos pasos, aunque estén escritos de otra forma ("./a.ts", "A.ts", "src\\a.ts"). */
export function archivosComunes(raiz: string, p: Paso, q: Paso): string[] {
  const clave = (a: string) => path.resolve(raiz, a.replace(/\\/g, '/')).toLowerCase();
  const otros = new Set(q.archivos.map(clave));
  return p.archivos.filter(a => otros.has(clave(a)));
}

/** El paso aprobado que esta sesión puede desarrollar ahora. */
export function pasoDeSesion(plan: Plan | undefined, sesion: string | undefined): Paso | undefined {
  return plan?.pasos.find(p => p.estado === 'en_desarrollo' && !esDeHumano(p) && (!p.sesion || p.sesion === sesion));
}

/** El paso que esta sesión ha entregado y sigue comprobándose o esperando la revisión del usuario. */
export const enRevision = (plan: Plan, sesion: string | undefined) =>
  plan.pasos.find(p => (p.estado === 'comprobando' || p.estado === 'revision') && p.sesion === sesion);

export const limpiarComando = (x: unknown) => typeof x === 'string' ? x.replace(/\s*[\r\n]+\s*/g, ' ').trim() : '';
export const limpiarPuntos = (x: unknown): Punto[] => Array.isArray(x) ? x.map(t => String(t).trim()).filter(Boolean).map(texto => ({ texto })) : [];

/** El trabajo del paso está entregado: lo siguiente es comprobarlo, revisarlo o darlo por hecho. */
export function alEntregar(p: Paso) {
  delete p.prueba;
  p.estado = p.comando ? 'comprobando' : p.revisar ? 'revision' : 'hecho';
}

/** Guarda lo que dio la comprobación. Si falla, decide el usuario aunque no quisiera revisar el paso. */
export function anotarPrueba(raiz: string, planId: string, id: string, revision: number, prueba: Prueba): boolean {
  return conCerrojo(raiz, () => {
    const plan = leerPlan(raiz), p = plan?.pasos.find(x => x.id === id);
    if (!plan || !p || plan.id !== planId || p.revision !== revision || p.estado !== 'comprobando' || p.comando !== prueba.comando) return false;
    p.prueba = prueba;
    p.estado = prueba.estado === 'bien' && !p.revisar ? 'hecho' : 'revision';
    guardarPlan(raiz, plan);
    return true;
  });
}

/** La comprobación en una frase. */
export function contarPrueba({ comando, estado, codigo, segundos, salida }: Prueba): string {
  const que = { bien: 'terminó bien', mal: `falló con el código ${codigo}`, tiempo: `se cortó a los ${Math.round(segundos / 60)} minutos sin terminar`, parada: 'la paró el usuario', error: `no se pudo ejecutar: ${salida}` }[estado];
  return `La comprobación "${comando}" ${que}.`;
}

// La sesión que lleva el plan deja aquí una señal mientras espera o trabaja, y la pone a cero al
// terminar de responder. Si es antigua, nadie recogerá lo que decida el usuario.
const ACTIVIDAD = 'actividad';
const VIGENCIA_MS = 45_000;

/** "fin": la sesión ya no tiene motivo para seguir. */
export function latir(raiz: string, sesion: string | undefined, fin = false) {
  const plan = leerPlan(raiz);
  if (!sesion || plan?.autor !== sesion) return;
  const f = ruta(raiz, ACTIVIDAD);
  try {
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== sesion) fs.writeFileSync(f, sesion);
    const t = fin ? new Date(0) : new Date();
    fs.utimesSync(f, t, t);
  } catch { /* solo es informativo */ }
}

/** "fin": terminó de responder. "ausente": hace rato que no da señales. */
export function estadoSesion(raiz: string, plan: Plan): 'atenta' | 'ausente' | 'fin' {
  const f = ruta(raiz, ACTIVIDAD);
  let ultima: number | undefined;
  try { if (fs.readFileSync(f, 'utf8') === plan.autor) ultima = fs.statSync(f).mtimeMs; } catch { return plan.pasos.some(p => p.esperando) ? 'atenta' : 'ausente'; } // aún no ha dejado ninguna
  if (ultima === 0) return 'fin';
  // Si está desarrollando un paso, volverá al terminarlo.
  if (plan.pasos.some(p => p.estado === 'en_desarrollo' && p.ejecutor === 'agente' && p.sesion === plan.autor && !p.porCorregir)) return 'atenta';
  return ultima !== undefined && Date.now() - ultima < VIGENCIA_MS ? 'atenta' : 'ausente';
}
/** Si la sesión que lleva el plan sigue pendiente de él. */
export const atendido = (raiz: string, plan: Plan) => estadoSesion(raiz, plan) === 'atenta';

/** El usuario decidió algo que debe hacer la sesión que lleva el plan, y esta aún no lo sabe. */
export const sinRecoger = (p: Paso) => (p.ejecutor === 'agente' && (p.estado === 'aceptado' || (p.estado === 'en_desarrollo' && !!p.porCorregir)))
  || ((p.estado === 'cambios' || p.estado === 'preparando_guia') && !p.recogido);

/** Devuelve un paso a "pendiente"; al subir la revisión caduca lo que hubiera en pantalla. */
export function reiniciar(p: Paso) {
  p.estado = 'pendiente';
  p.revision++;
  p.esperando = false;
  delete p.ejecutor;
  delete p.sesion;
  delete p.comentario;
  delete p.guia;
  delete p.indicaciones;
  delete p.revisar;
  delete p.resultado;
  delete p.resumen;
  delete p.cambios;
  delete p.correcciones;
  delete p.porCorregir;
  delete p.vigilado;
  delete p.peticion;
  delete p.denegado;
  delete p.deshecho;
  delete p.recogido;
  delete p.prueba;
  delete p.opinion;
  delete p.commit;
  if (p.manual) p.manual = p.manual.map(({ texto }) => ({ texto }));
}

/** Conversación en la que se hace o se hizo el paso. viva: el agente todavía se encarga de él. */
export function sesionDelPaso(plan: Plan, p: Paso): { sesion: string; viva: boolean } | undefined {
  if (p.estado === 'preparando_guia') return plan.autor ? { sesion: plan.autor, viva: true } : undefined;
  if (!p.sesion || esDeHumano(p)) return undefined;
  if (p.estado === 'hecho') return { sesion: p.sesion, viva: false };
  return p.estado === 'en_desarrollo' || p.estado === 'comprobando' || p.estado === 'revision' ? { sesion: p.sesion, viva: true } : undefined;
}

/** Aplica una orden del usuario. Devuelve false si ya no corresponde a lo que veía en pantalla. */
export function ordenar(raiz: string, o: Orden): boolean {
  return conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    const p = plan?.pasos.find(x => x.id === o.id);
    if (!plan || !p || plan.id !== o.plan || p.revision !== o.revision) return false;
    const marcar = (cuales?: number[]) => p.manual?.forEach((m, i) => { m.bien = !!cuales?.includes(i); });
    const decidible = p.estado === 'pendiente' && !bloqueos(plan, p).length;
    switch (o.accion) {
      case 'aceptar':
        if (!decidible || !EJECUTORES.includes(o.ejecutor)) return false;
        // Un paso con solo el título no dice a qué da permiso el usuario.
        if (plan.manual && p.porCompletar && (o.ejecutor === 'agente' || o.ejecutor === 'sesion')) return false;
        p.ejecutor = o.ejecutor;
        if (o.indicaciones?.trim()) p.indicaciones = o.indicaciones.trim();
        if (o.comando !== undefined) p.comando = limpiarComando(o.comando);
        if (o.manual !== undefined) p.manual = limpiarPuntos(o.manual);
        if (!p.comando) delete p.comando;
        if (!p.manual?.length) delete p.manual;
        // Lo que hay que mirar a mano solo lo puede dar por bueno el usuario.
        p.revisar = (!!o.revisar || !!p.manual) && !esDeHumano(p);
        p.estado = o.ejecutor === 'humano' ? 'en_desarrollo' : o.ejecutor === 'guia' ? 'preparando_guia' : 'aceptado';
        break;
      case 'cambios':
        if (!decidible || !o.comentario.trim()) return false;
        p.estado = 'cambios';
        p.comentario = o.comentario.trim();
        break;
      case 'omitir':
        if (!decidible) return false;
        p.estado = 'omitido';
        break;
      case 'aprobar':
        if (p.estado !== 'revision') return false;
        marcar(o.marcados);
        p.estado = 'hecho';
        break;
      case 'corregir':
        // Si la comprobación falló, el error ya dice qué hay que corregir.
        if (p.estado !== 'revision' || (!o.comentario.trim() && (!p.prueba || p.prueba.estado === 'bien'))) return false;
        p.estado = 'en_desarrollo';
        delete p.opinion; // era de la entrega anterior
        if (esDeHumano(p)) break; // sigue el usuario
        p.correcciones = o.comentario.trim() || 'La comprobación no ha salido bien. Corrige la causa.';
        p.porCorregir = true;
        break;
      case 'comprobar': {
        const comando = limpiarComando(o.comando);
        if (p.estado !== 'revision' || !comando) return false;
        p.comando = comando;
        delete p.prueba;
        p.estado = 'comprobando';
        break;
      }
      case 'opinar':
        if (p.estado !== 'revision') return false;
        p.opinion = { estado: 'pedida', ronda: p.ronda };
        break;
      case 'permitir':
        if (p.estado !== 'en_desarrollo' || !p.peticion) return false;
        p.archivos = [...new Set([...p.archivos, ...p.peticion.archivos])];
        delete p.peticion;
        break;
      case 'denegar':
        if (p.estado !== 'en_desarrollo' || !p.peticion) return false;
        p.denegado = { archivos: p.peticion.archivos, comentario: o.comentario.trim() };
        delete p.peticion;
        break;
      case 'reasignar':
        if (!enMarcha(p)) return false;
        reiniciar(p);
        break;
      case 'terminar':
        if (p.estado !== 'en_desarrollo' || !esDeHumano(p)) return false;
        marcar(o.marcados);
        p.resumen = o.comentario.trim() || 'Lo hizo el usuario.';
        alEntregar(p);
        break;
      default: return false;
    }
    p.esperando = false;
    guardarPlan(raiz, plan);
    return true;
  });
}
