import * as vscode from 'vscode';

/** Abre un chat de Copilot con el encargo escrito, sin enviarlo. Devuelve false si no se puede. */
export async function abrirConversacion(encargo: string): Promise<boolean> {
  try {
    // La pestaña nueva recibe el foco, y el texto va al chat enfocado. La conversación anterior sigue abierta.
    await vscode.commands.executeCommand('workbench.action.openChat');
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: encargo, isPartialQuery: true });
    return true;
  } catch { return false; }
}
