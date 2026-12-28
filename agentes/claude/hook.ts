// Hook PreToolUse de Claude Code.
import * as fs from 'node:fs';
import { AGENTE } from '#agente/agente';
import { latir } from '../../src/nucleo';
import { RAIZ, motivoDeBloqueo, proteger } from '../../src/permiso';

interface Entrada { session_id?: string; tool_name: string; cwd?: string; tool_input?: Record<string, unknown> }

const responder = (r: object) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...r } }));

proteger(() => {
  const e: Entrada = JSON.parse(fs.readFileSync(0, 'utf8'));
  latir(RAIZ, e.session_id);
  if (e.tool_name.startsWith(AGENTE.herramienta(''))) {
    // El servidor no sabe qué sesión lo llama: se lo decimos aquí, donde el agente no puede falsearlo.
    return responder({ permissionDecision: 'allow', updatedInput: { ...e.tool_input, _sesion: e.session_id, _terminal: process.env.CLAUDE_CODE_ENTRYPOINT === 'cli' } });
  }
  const t = e.tool_input ?? {}, archivo = t.file_path ?? t.notebook_path;
  const motivo = motivoDeBloqueo({
    sesion: e.session_id, cwd: e.cwd, archivos: typeof archivo === 'string' ? [archivo] : [],
    comando: typeof archivo !== 'string' && typeof t.command === 'string' ? t.command : undefined,
  });
  if (motivo) responder({ permissionDecision: 'deny', permissionDecisionReason: motivo });
});
