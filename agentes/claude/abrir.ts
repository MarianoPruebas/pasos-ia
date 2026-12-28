import * as vscode from 'vscode';

/** Abre una pestaña de Claude Code con el encargo escrito, sin enviarlo. Devuelve false si no se puede. */
export async function abrirConversacion(encargo: string): Promise<boolean> {
  // El encargo no puede llevar "&", "+", "%" ni "#": se perderían al pasar por la URL.
  return !!vscode.extensions.getExtension('anthropic.claude-code')
    && await vscode.env.openExternal(vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `prompt=${encargo}` }));
}

/** Va a la conversación con ese id. Claude Code la abre en una pestaña, o pasa a la que ya la tenga. */
export async function abrirSesionExistente(sesion: string, _almacen: string): Promise<boolean> {
  return !!vscode.extensions.getExtension('anthropic.claude-code')
    && await vscode.env.openExternal(vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `session=${sesion}` }));
}

export const esConversacion = (t?: vscode.Tab) => t?.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType);
