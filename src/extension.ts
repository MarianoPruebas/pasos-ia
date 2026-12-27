import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Orden, Paso, Plan, archivosComunes, bloqueos, enMarcha, enPausa, esDeHumano, leerPlan, ordenar, rutaPausa, terminado } from './nucleo';
import { actualizar, conectar, desconectar, estaActivo } from './proyecto';

/** Ruta absoluta de un archivo del proyecto; undefined si apunta fuera. */
function dentro(raiz: string, archivo: string): string | undefined {
  const abs = path.resolve(raiz, archivo), rel = path.relative(raiz, abs);
  return rel && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel) ? abs : undefined;
}

function guiaMarkdown(p: Paso): string {
  const partes = [`# ${p.titulo}`, p.guia!.texto];
  if (p.comprobacion) partes.push('## Cómo se comprueba', p.comprobacion);
  if (p.guia!.fragmentos.length) partes.push('## Código');
  for (const f of p.guia!.fragmentos) {
    // La valla debe ser más larga que cualquier serie de comillas invertidas del código.
    const valla = '`'.repeat(Math.max(3, ...[...f.codigo.matchAll(/`+/g)].map(m => m[0].length + 1)));
    partes.push(`### ${f.archivo}`, f.descripcion, `${valla}${path.extname(f.archivo).slice(1)}\n${f.codigo}\n${valla}`);
  }
  return partes.join('\n\n');
}

export function activate(ctx: vscode.ExtensionContext) {
  const dist = path.join(ctx.extensionPath, 'dist');
  const raiz = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  let panel: vscode.WebviewPanel | undefined;
  let anterior = '';
  let planVisto: string | undefined;
  let avisado = '';

  const barra = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  barra.command = 'pasos.abrir';
  ctx.subscriptions.push(barra);

  /** Lo que necesita el panel: el plan y qué se puede decidir en cada paso. */
  function vista() {
    const r = raiz();
    if (!r || !estaActivo(r)) return { activo: false, pausa: false };
    const plan = leerPlan(r);
    if (!plan) return { activo: true, pausa: enPausa(r) };
    return {
      activo: true, pausa: enPausa(r),
      plan: { ...plan, pasos: plan.pasos.map(p => {
        const faltan = bloqueos(plan, p);
        const decidible = p.estado === 'pendiente' && !faltan.length;
        return {
          ...p, faltan, decidible, deHumano: esDeHumano(p),
          // Dos trabajos a la vez sobre el mismo archivo se pisarían.
          choca: decidible ? plan.pasos.filter(o => o !== p && enMarcha(o) && archivosComunes(r, p, o).length).map(o => o.titulo) : [],
          guia: p.guia && { ...p.guia, fragmentos: p.guia.fragmentos.map(f => {
            const abs = dentro(r, f.archivo);
            return { ...f, abrible: !!abs, existe: !!abs && fs.existsSync(abs) };
          }) },
        };
      }) },
    };
  }

  async function intentar(f: () => unknown) {
    try { await f(); } catch (e) { void vscode.window.showErrorMessage(`Pasos IA: ${(e as Error).message}`); }
  }

  function pasoActual(id: string): { r: string; plan: Plan; paso: Paso } {
    const r = raiz();
    const plan = r ? leerPlan(r) : undefined;
    const paso = plan?.pasos.find(p => p.id === id);
    if (!r || !plan || !paso) throw new Error('ese paso ya no existe.');
    return { r, plan, paso };
  }

  async function mandar(o: Orden) {
    const r = raiz();
    if (!r) return;
    const aplicada = ordenar(r, { ...o, comentario: String((o as { comentario?: string }).comentario ?? '') } as Orden);
    refrescar(true);
    if (aplicada && o.accion === 'aceptar' && o.ejecutor === 'sesion') await abrirSesion(o.id);
  }

  /** Abre una pestaña nueva de Claude Code con el encargo escrito. El usuario tiene que enviarlo. */
  async function abrirSesion(id: string) {
    const { paso } = pasoActual(id);
    // Sin "&", "+", "%" ni "#": se perderían al pasar por la URL.
    const encargo = `Toma el paso ${paso.id} del plan de Pasos IA: llama a la herramienta mcp__pasos__tomar_paso con el id ${paso.id} y sigue sus indicaciones.`;
    const abierta = !!vscode.extensions.getExtension('anthropic.claude-code')
      && await vscode.env.openExternal(vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: `prompt=${encargo}` }));
    if (abierta) {
      void vscode.window.showInformationMessage(`Pulsa Enter en la nueva pestaña de Claude para que empiece "${paso.titulo}".`);
    } else {
      await vscode.env.clipboard.writeText(encargo);
      void vscode.window.showWarningMessage('No se pudo abrir Claude Code. El encargo está copiado: pégalo en una conversación nueva.');
    }
  }

  function fragmento(id: string, i: number) {
    const { r, paso } = pasoActual(id);
    const f = paso.guia?.fragmentos[i];
    if (!f) throw new Error('ese código ya no está disponible.');
    return { r, f };
  }
  async function copiar(id: string, i: number) {
    await vscode.env.clipboard.writeText(fragmento(id, i).f.codigo);
    vscode.window.setStatusBarMessage('Código copiado', 2000);
  }
  /** Abre el archivo; si no existe, lo prepara sin guardar para que el usuario lo revise. */
  async function abrirFragmento(id: string, i: number) {
    const { r, f } = fragmento(id, i);
    const abs = dentro(r, f.archivo);
    if (!abs) throw new Error('ese archivo está fuera del proyecto.');
    const existe = fs.existsSync(abs);
    const doc = await vscode.workspace.openTextDocument(existe ? vscode.Uri.file(abs) : vscode.Uri.file(abs).with({ scheme: 'untitled' }));
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false });
    if (!existe && !doc.getText()) await editor.edit(e => e.insert(new vscode.Position(0, 0), f.codigo));
  }

  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('pasos-guia', {
    provideTextDocumentContent: uri => {
      const { paso } = pasoActual(uri.query);
      return paso.guia ? guiaMarkdown(paso) : 'Esta guía ya no está disponible.';
    },
  }));
  async function verGuia(id: string) {
    const { plan, paso } = pasoActual(id);
    await vscode.commands.executeCommand('markdown.showPreview',
      vscode.Uri.from({ scheme: 'pasos-guia', path: `/${plan.id}-${paso.revision}/Guía de ${paso.id}.md`, query: paso.id }));
  }

  function abrir() {
    if (panel) return panel.reveal(undefined, true);
    panel = vscode.window.createWebviewPanel('pasos', 'Pasos IA',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')] });
    const w = panel.webview;
    const uri = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', f));
    const nonce = randomBytes(16).toString('hex');
    panel.onDidDispose(() => { panel = undefined; });
    w.onDidReceiveMessage(m => {
      if (m.tipo === 'listo') refrescar(true);
      if (m.tipo === 'activar') void vscode.commands.executeCommand('pasos.activar');
      if (m.tipo === 'orden') void intentar(() => mandar(m.orden));
      if (m.tipo === 'abrirSesion') void intentar(() => abrirSesion(m.id));
      if (m.tipo === 'verGuia') void intentar(() => verGuia(m.id));
      if (m.tipo === 'copiar') void intentar(() => copiar(m.id, m.i));
      if (m.tipo === 'abrirArchivo') void intentar(() => abrirFragmento(m.id, m.i));
    });
    w.html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${w.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${uri('panel.css')}"></head>
<body><div id="app"></div><script nonce="${nonce}" src="${uri('panel.js')}"></script></body></html>`;
  }

  function refrescar(forzar = false) {
    let v: ReturnType<typeof vista>;
    try { v = vista(); } catch (e) {
      barra.text = '$(error) Pasos IA';
      barra.tooltip = (e as Error).message;
      barra.show();
      return;
    }
    const json = JSON.stringify(v);
    if (json === anterior && !forzar) return;
    const inicial = anterior === '';
    anterior = json;
    void panel?.webview.postMessage(v);

    if (!v.activo) { barra.hide(); return; }
    const pasos = v.plan?.pasos ?? [];
    const espera = pasos.find(p => p.esperando && p.decidible);
    const tuyo = pasos.find(p => p.deHumano && p.estado === 'en_desarrollo');
    const hechos = pasos.filter(terminado).length;
    barra.text = v.pausa ? '$(debug-pause) Pasos IA en pausa'
      : espera ? '$(bell-dot) Pasos IA: aprobar paso' : tuyo ? `$(person) Pasos IA: te toca "${tuyo.titulo}"` : `$(type-hierarchy) Pasos IA ${hechos}/${pasos.length}`;
    barra.tooltip = v.plan?.titulo ?? 'Sin plan todavía';
    barra.backgroundColor = v.pausa || espera ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    barra.show();

    if (v.plan && v.plan.id !== planVisto) {
      planVisto = v.plan.id;
      if (!inicial) abrir();
    }
    const clave = espera && v.plan ? `${v.plan.id}/${espera.id}/${espera.revision}` : '';
    if (espera && clave !== avisado && !panel?.visible) {
      void vscode.window.showInformationMessage(`Claude espera tu aprobación: ${espera.titulo}`, 'Ver paso').then(x => { if (x) abrir(); });
    }
    if (clave) avisado = clave;
  }

  const comando = (id: string, f: (r: string) => unknown) =>
    ctx.subscriptions.push(vscode.commands.registerCommand(id, async () => {
      const r = raiz();
      if (!r) return void vscode.window.showWarningMessage('Abre primero la carpeta de un proyecto.');
      await intentar(() => f(r));
      refrescar(true);
    }));

  comando('pasos.abrir', abrir);
  comando('pasos.activar', async r => {
    const hayNode = await new Promise<boolean>(ok => execFile('node', ['--version'], e => ok(!e)));
    if (!hayNode) throw new Error('hace falta Node.js 18 o posterior. Instálalo desde nodejs.org y reinicia VS Code.');
    const si = await vscode.window.showInformationMessage('¿Activar Pasos IA en este proyecto?', {
      modal: true,
      detail: 'Se añadirá a .mcp.json y .claude/settings.local.json un servidor local (con sus herramientas ya permitidas) y un hook que impide a Claude editar archivos o ejecutar comandos sin un paso aprobado.',
    }, 'Activar');
    if (!si) return;
    conectar(r, dist);
    abrir();
    void vscode.window.showInformationMessage('Pasos IA activado. Abre una conversación nueva de Claude Code para que lo detecte.');
  });
  comando('pasos.pausa', r => {
    if (!estaActivo(r)) throw new Error('no está activado en este proyecto.');
    if (enPausa(r)) fs.rmSync(rutaPausa(r)); else fs.writeFileSync(rutaPausa(r), '');
  });
  comando('pasos.desactivar', async r => {
    const si = await vscode.window.showWarningMessage('¿Desactivar Pasos IA en este proyecto?', {
      modal: true, detail: 'Se borrará el plan actual y Claude podrá editar sin tu aprobación por pasos.',
    }, 'Desactivar');
    if (si) desconectar(r);
  });

  const r = raiz();
  if (r && estaActivo(r)) {
    try { actualizar(r, dist); } catch (e) { void vscode.window.showErrorMessage(`Pasos IA: ${(e as Error).message}`); }
  }
  refrescar();
  const reloj = setInterval(refrescar, 500);
  ctx.subscriptions.push({ dispose: () => clearInterval(reloj) });

  return { vista, mandar, abrirSesion, abrirFragmento, verGuia, panelAbierto: () => !!panel };
}
