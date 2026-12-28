// Hooks de Copilot: SessionStart da las instrucciones, Stop avisa del final del turno y PreToolUse controla.
import * as fs from 'node:fs';
import { AGENTE } from '#agente/agente';
import { INSTRUCCIONES } from '../../src/instrucciones';
import { latir } from '../../src/nucleo';
import { RAIZ, motivoDeBloqueo, proteger } from '../../src/permiso';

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

function motivoDe(e: Entrada): string | undefined {
  if (MODO_LOCAL.test(e.tool_name)) return `${AGENTE.marca} no funciona con el modo "Local" del chat. Dile al usuario que elija "Copilot" al crear la conversación, y detente.`;
  const comun = { sesion: e.parent_agent_id ?? e.session_id, cwd: e.cwd, subagente: !!e.parent_agent_id };
  if (COMANDOS.test(e.tool_name)) return motivoDeBloqueo({ ...comun, comando: JSON.stringify(e.tool_input ?? '') });
  const archivos = archivosDe(e);
  return archivos.length ? motivoDeBloqueo({ ...comun, archivos }) : `${AGENTE.marca} no ha podido saber qué archivo cambia esa edición. Usa otra herramienta de edición.`;
}

const escribir = (r: object) => process.stdout.write(JSON.stringify(r));
const responder = (r: object) => escribir({ ...r, hookSpecificOutput: { hookEventName: 'PreToolUse', ...r } });

proteger(() => {
  const e: Entrada = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (e.hook_event_name === 'SessionStart') return escribir({ additionalContext: INSTRUCCIONES, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: INSTRUCCIONES } });
  if (e.hook_event_name === 'Stop') return latir(RAIZ, e.session_id, true); // ha terminado de responder: ya no recogerá lo que decida el usuario
  latir(RAIZ, e.parent_agent_id ?? e.session_id);
  if (e.tool_name.startsWith(AGENTE.herramienta(''))) {
    if (e.parent_agent_id) return responder({ permissionDecision: 'deny', permissionDecisionReason: `${AGENTE.marca}: solo la conversación principal maneja el plan. Devuélvele tu resultado.` });
    // El servidor no sabe qué sesión lo llama: se lo decimos aquí, donde el agente no puede falsearlo.
    return responder({ permissionDecision: 'allow', updatedInput: { ...e.tool_input as object, _sesion: e.session_id } });
  }
  const motivo = motivoDe(e);
  if (motivo) responder({ permissionDecision: 'deny', permissionDecisionReason: motivo });
});
