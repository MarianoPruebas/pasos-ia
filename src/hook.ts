// Hook PreToolUse: una sesión solo edita el proyecto o ejecuta comandos si tiene un paso aprobado.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CARPETA, REGLAS, anunciado, enPausa, latir, leerPlan, pasoDeSesion } from './nucleo';
import { guardarCopia } from './copias';

const RAIZ = path.resolve(__dirname, '..', '..');
interface Entrada { session_id?: string; tool_name: string; cwd?: string; tool_input?: Record<string, unknown> }

function motivoDeBloqueo(e: Entrada): string | undefined {
  const t = e.tool_input ?? {};
  const archivo = t.file_path ?? t.notebook_path;
  if (typeof archivo === 'string') {
    const rel = path.relative(RAIZ, path.resolve(e.cwd ?? RAIZ, archivo));
    if (rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) return undefined; // fuera del proyecto
    const n = rel.split(path.sep).join('/').toLowerCase();
    if (n.split('/')[0] === CARPETA || n === '.claude/settings.local.json' || n === REGLAS) {
      return 'Ese archivo pertenece al control de Pasos IA y solo lo cambia el usuario.';
    }
  } else if (typeof t.command === 'string' && /\.pasos\b|settings\.local\.json/i.test(t.command)) {
    return 'Ese comando toca el control de Pasos IA, que solo cambia el usuario.';
  }
  const plan = leerPlan(RAIZ), paso = pasoDeSesion(plan, e.session_id);
  if (enPausa(RAIZ)) return undefined;
  if (plan && paso) {
    if (paso.vigilado && typeof archivo === 'string') {
      const abs = path.resolve(e.cwd ?? RAIZ, archivo);
      if (!anunciado(RAIZ, paso, abs)) {
        return `Pasos IA: "${path.relative(RAIZ, abs).split(path.sep).join('/')}" no está entre los archivos anunciados en el paso "${paso.id}" (${paso.archivos.join(', ') || 'ninguno'}). Si de verdad hace falta, pide permiso al usuario con mcp__pasos__pedir_archivos. No lo modifiques con un comando.`;
      }
      guardarCopia(RAIZ, plan.id, paso.id, 'antes', abs);
    }
    return undefined;
  }
  return 'Pasos IA: esta sesión no tiene ningún paso aprobado. Si el usuario te pidió tomar un paso, llama a mcp__pasos__tomar_paso. Si no, investiga con Read, Grep y Glob; llama a mcp__pasos__presentar_plan si no hay un plan vigente y después a mcp__pasos__solicitar_aprobacion. No hagas pasos que el usuario haya delegado en otra sesión o en sí mismo. Si esas herramientas no están disponibles, díselo al usuario y detente.';
}

const responder = (r: object) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...r } }));

try {
  const e: Entrada = JSON.parse(fs.readFileSync(0, 'utf8'));
  latir(RAIZ, e.session_id);
  if (e.tool_name.startsWith('mcp__pasos__')) {
    // El servidor no sabe qué sesión lo llama: se lo decimos aquí, donde el agente no puede falsearlo.
    responder({ permissionDecision: 'allow', updatedInput: { ...e.tool_input, _sesion: e.session_id } });
  } else {
    const motivo = motivoDeBloqueo(e);
    if (motivo) responder({ permissionDecision: 'deny', permissionDecisionReason: motivo });
  }
} catch (e) {
  // Ante un error se bloquea (código 2) en lugar de dejar pasar.
  process.stderr.write(`Pasos IA no pudo comprobar la aprobación: ${(e as Error).message}`);
  process.exitCode = 2;
}
