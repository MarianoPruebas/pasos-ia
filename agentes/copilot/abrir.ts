import * as vscode from 'vscode';
import { idEnVsCode } from './sesiones';

/** Abre un chat de Copilot con el encargo escrito, sin enviarlo. Devuelve false si no se puede. */
export async function abrirConversacion(encargo: string): Promise<boolean> {
  try {
    // La pestaña nueva recibe el foco, y el texto va al chat enfocado. La conversación anterior sigue abierta.
    await vscode.commands.executeCommand('workbench.action.openChat');
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: encargo, isPartialQuery: true });
    return true;
  } catch { return false; }
}

/** Va a la conversación con ese id de Copilot, o la abre en el chat. "almacen": una carpeta dentro de los datos de VS Code. */
export async function abrirSesionExistente(sesion: string, almacen: string): Promise<boolean> {
  try {
    const id = await idEnVsCode(almacen, sesion);
    if (!id) return false;
    // Es el enlace que copia VS Code con "Copiar enlace" en una conversación.
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.from({ scheme: 'agent-host-session', authority: 'copilotcli', path: `/${id}` }));
    return true;
  } catch { return false; }
}

/** VS Code no da un tipo público a las pestañas de chat: son las que no tienen ninguno de los conocidos. */
export const esConversacion = (t?: vscode.Tab) => !!t?.input && ![vscode.TabInputText, vscode.TabInputTextDiff, vscode.TabInputCustom, vscode.TabInputWebview,
  vscode.TabInputNotebook, vscode.TabInputNotebookDiff, vscode.TabInputTerminal].some(c => t.input instanceof c);
