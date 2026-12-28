import * as vscode from 'vscode';

/** Abre una pestaña de Claude Code con el encargo escrito, sin enviarlo. Devuelve false si no se puede. */
export async function abrirConversacion(encargo: string): Promise<boolean> {
  // El encargo no puede llevar "&", "+", "%" ni "#": se perderían al pasar por la URL.
  return !!vscode.extensions.getExtension('anthropic.claude-code')
    && await vscode.env.openExternal(vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `prompt=${encargo}` }));
}
