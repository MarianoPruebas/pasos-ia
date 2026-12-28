// Hook de Copilot: una sesión solo edita el proyecto o ejecuta comandos si tiene un paso aprobado.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARPETA, CONTROL, REGLAS, anunciado, enPausa, latir, leerPlan, pasoDeSesion } from './nucleo';
import { guardarCopia } from './copias';
import { INSTRUCCIONES } from './instrucciones';

const RAIZ = path.resolve(__dirname, '..', '..');
const PREFIJO = 'stepnod-copilot-';
interface Entrada { hook_event_name?: string; session_id?: string; /** Solo en subagentes: su conversación. */ parent_agent_id?: string; tool_name: string; cwd?: string; tool_input?: Record<string, unknown> | string }

const COMANDOS = /^(bash|powershell|write_bash|write_powershell)$/i;
/** Herramientas del modo "Local" de VS Code, que se retira y no identifica la sesión igual. */
const MODO_LOCAL = /^(create_file|replace_string_in_file|multi_replace_string_in_file|insert_edit_into_file|edit_notebook_file|run_in_terminal|create_directory)$/;

/** Archivos que toca una edición. Algunos modelos los dan en "path" y otros dentro de un parche. */
function archivosDe(e: Entrada): string[] {
  const t = e.tool_input ?? {};
  if (typeof t === 'object') {
    const uno = t.path ?? t.file_path ?? t.notebook_path;
    if (typeof uno === 'string') return [uno];
  }
  const parche = typeof t === 'string' ? t : Object.values(t).filter(x => typeof x === 'string').join('\n');
  return [...parche.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map(m => m[1]);
}

function motivoDeBloqueo(e: Entrada): string | undefined {
  if (MODO_LOCAL.test(e.tool_name)) return 'Stepnod no funciona con el modo "Local" del chat. Dile al usuario que elija "Copilot" al crear la conversación, y detente.';
  let dentro: string[] = [];
  if (COMANDOS.test(e.tool_name)) {
    if (/\.stepnod\b|stepnod-copilot\.json|copilot[\\/]settings/i.test(JSON.stringify(e.tool_input ?? ''))) return 'Ese comando toca el control de Stepnod, que solo cambia el usuario.';
  } else {
    const archivos = archivosDe(e);
    if (!archivos.length) return 'Stepnod no ha podido saber qué archivo cambia esa edición. Usa otra herramienta de edición.';
    dentro = archivos.map(a => path.resolve(e.cwd ?? RAIZ, a)).filter(a => {
      const rel = path.relative(RAIZ, a);
      return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
    });
    if (!dentro.length) return undefined; // fuera del proyecto
    for (const a of dentro) {
      const n = path.relative(RAIZ, a).split(path.sep).join('/').toLowerCase();
      if (n.split('/')[0] === CARPETA || CONTROL.includes(n) || n === REGLAS) return 'Ese archivo pertenece al control de Stepnod y solo lo cambia el usuario.';
    }
  }
  const plan = leerPlan(RAIZ), paso = pasoDeSesion(plan, e.parent_agent_id ?? e.session_id);
  if (enPausa(RAIZ)) return undefined;
  if (plan && paso) {
    if (paso.vigilado) {
      const ajeno = dentro.find(a => !anunciado(RAIZ, paso, a));
      if (ajeno) {
        return `Stepnod: "${path.relative(RAIZ, ajeno).split(path.sep).join('/')}" no está entre los archivos anunciados en el paso "${paso.id}" (${paso.archivos.join(', ') || 'ninguno'}). Si de verdad hace falta, pide permiso al usuario con ${PREFIJO}pedir_archivos. No lo modifiques con un comando.`;
      }
      for (const a of dentro) guardarCopia(RAIZ, plan.id, paso.id, 'antes', a);
    }
    return undefined;
  }
  if (e.parent_agent_id) return 'Stepnod: la conversación que te ha lanzado no tiene ningún paso aprobado. Limítate a leer y buscar, y devuélvele el resultado.';
  return `Stepnod: esta sesión no tiene ningún paso aprobado. Si el usuario te pidió tomar un paso, llama a ${PREFIJO}tomar_paso. Si no, investiga leyendo y buscando en los archivos, sin comandos; llama a ${PREFIJO}presentar_plan si no hay un plan vigente y después a ${PREFIJO}solicitar_aprobacion. No hagas pasos que el usuario haya delegado en otra sesión o en sí mismo. Si esas herramientas no están disponibles, díselo al usuario y detente.`;
}

const escribir = (r: object) => process.stdout.write(JSON.stringify(r));
const responder = (r: object) => escribir({ ...r, hookSpecificOutput: { hookEventName: 'PreToolUse', ...r } });

try {
  const e: Entrada = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (e.hook_event_name === 'SessionStart') {
    escribir({ additionalContext: INSTRUCCIONES, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: INSTRUCCIONES } });
  } else if (e.hook_event_name === 'Stop') {
    latir(RAIZ, e.session_id, true); // ha terminado de responder: ya no recogerá lo que decida el usuario
  } else {
    latir(RAIZ, e.parent_agent_id ?? e.session_id);
    if (e.tool_name.startsWith(PREFIJO) && e.parent_agent_id) {
      responder({ permissionDecision: 'deny', permissionDecisionReason: 'Stepnod: solo la conversación principal maneja el plan. Devuélvele tu resultado.' });
    } else if (e.tool_name.startsWith(PREFIJO)) {
      // El servidor no sabe qué sesión lo llama: se lo decimos aquí, donde el agente no puede falsearlo.
      responder({ permissionDecision: 'allow', updatedInput: { ...e.tool_input as object, _sesion: e.session_id } });
    } else {
      const motivo = motivoDeBloqueo(e);
      if (motivo) responder({ permissionDecision: 'deny', permissionDecisionReason: motivo });
    }
  }
} catch (e) {
  // Ante un error se bloquea (código 2) en lugar de dejar pasar.
  process.stderr.write(`Stepnod no pudo comprobar la aprobación: ${(e as Error).message}`);
  process.exitCode = 2;
}
