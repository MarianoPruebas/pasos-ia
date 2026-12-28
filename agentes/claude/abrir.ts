import * as os from 'node:os';
import * as vscode from 'vscode';
import type { Punto } from '../../src/diagnostico';
import { hooksApagados } from './conexion';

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

/** Lo que "Revisar instalación" mira de Claude Code. */
export async function revisarAgente(raiz: string): Promise<Punto[]> {
  const e = vscode.extensions.getExtension('anthropic.claude-code'), apagados = hooksApagados(raiz, os.homedir());
  return [
    e ? { estado: 'bien', texto: `Claude Code ${e.packageJSON.version}` }
      : { estado: 'aviso', texto: 'La extensión Claude Code no está instalada en este VS Code', como: 'Instálala desde la vista de Extensiones. Si usas Claude Code en una terminal, el control funciona igual, pero no se podrán abrir sus conversaciones desde el diagrama.' },
    ...(apagados ? [{ estado: 'mal', texto: 'Los hooks de Claude Code están apagados', como: `Sin ellos no se bloquea nada. Quita "disableAllHooks" de ${apagados}.` } as const] : []),
  ];
}
