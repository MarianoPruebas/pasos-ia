// Se ejecuta dentro de un VS Code aislado: comprueba comandos, archivos, panel y decisiones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
exports.run = async () => {
  const res = process.env.PASOS_RESULTADO;
  try {
    const raiz = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const ext = vscode.extensions.getExtension('local.pasos-ia');
    const api = await ext.activate();
    assert.equal(api.vista().activo, false);
    const leer = f => JSON.parse(fs.readFileSync(path.join(raiz, f), 'utf8'));
    const espera = ms => new Promise(r => setTimeout(r, ms));
    const original = [vscode.window.showInformationMessage, vscode.window.showWarningMessage];
    vscode.window.showInformationMessage = async (m, o, b) => b;
    vscode.window.showWarningMessage = async (m, o, b) => b;
    await vscode.commands.executeCommand('pasos.activar');
    await vscode.commands.executeCommand('pasos.activar');
    let aj = leer('.claude/settings.local.json');
    assert.equal(aj.hooks.PreToolUse.length, 2, 'conserva el hook ajeno y no duplica el nuestro');
    assert.deepEqual(aj.permissions.allow, ['Bash(ls)', 'mcp__pasos']);
    assert.ok(leer('.mcp.json').mcpServers.otro && leer('.mcp.json').mcpServers.pasos);
    assert.equal(api.panelAbierto(), true);

    const p = { id: 'a', titulo: 'A', descripcion: 'x', comprobacion: 'npm test pasa', archivos: [], depende_de: [], estado: 'pendiente', revision: 1, esperando: true };
    fs.writeFileSync(path.join(raiz, '.pasos/plan.json'), JSON.stringify({ id: 'P', titulo: 'T', pasos: [p, { ...p, id: 'b', depende_de: ['a'], esperando: false }] }));
    await espera(900);
    const abiertas = [];
    Object.defineProperty(vscode.env, 'openExternal', { value: async u => { abiertas.push(u); return true; }, configurable: true });
    const o = (id, accion, x = {}) => api.mandar({ plan: 'P', id, revision: api.vista().plan.pasos.find(p => p.id === id).revision, accion, ...x });
    const de = id => api.vista().plan.pasos.find(p => p.id === id);
    await o('b', 'aceptar', { ejecutor: 'agente' }); // bloqueado
    assert.equal(de('b').estado, 'pendiente');
    await o('a', 'aceptar', { ejecutor: 'sesion' });
    assert.equal(de('a').estado, 'aceptado');
    await o('a', 'reasignar');
    await o('a', 'aceptar', { ejecutor: 'guia' });
    assert.equal(de('a').estado, 'preparando_guia');
    const plan = leer('.pasos/plan.json');
    Object.assign(plan.pasos[0], { estado: 'en_desarrollo', guia: { texto: '1. Haz esto', fragmentos: [
      { archivo: 'nuevo/x.ts', descripcion: 'nuevo', codigo: 'const a = 1;\n' }, { archivo: '.mcp.json', descripcion: 'ya existe', codigo: 'x' }, { archivo: '../fuera.ts', descripcion: 'no', codigo: 'x' }] } });
    fs.writeFileSync(path.join(raiz, '.pasos/plan.json'), JSON.stringify(plan));
    assert.deepEqual(de('a').guia.fragmentos.map(f => [f.abrible, f.existe]), [[true, false], [true, true], [false, false]]);
    await api.abrirFragmento('a', 0);
    let doc = vscode.window.activeTextEditor.document;
    assert.equal(doc.isUntitled && doc.getText().replace(/\r/g, ''), 'const a = 1;\n');
    assert.equal(fs.existsSync(path.join(raiz, 'nuevo')), false, 'no guarda sin permiso');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await api.abrirFragmento('a', 1);
    assert.match(vscode.window.activeTextEditor.document.getText(), /mcpServers/);
    await assert.rejects(api.abrirFragmento('a', 2), /fuera del proyecto/);
    plan.pasos[0].archivos = ['.mcp.json', 'no-existe.ts', '../fuera.ts', '.claude'];
    fs.writeFileSync(path.join(raiz, '.pasos/plan.json'), JSON.stringify(plan));
    assert.deepEqual(de('a').abribles, [true, false, false, false]);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await api.abrirArchivoPaso('a', 0);
    assert.match(vscode.window.activeTextEditor.document.fileName, /\.mcp\.json$/);
    for (const i of [1, 2, 3, 9]) await assert.rejects(api.abrirArchivoPaso('a', i), /no existe/);
    await api.verGuia('a');
    const guia = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'pasos-guia', path: '/p.md', query: 'a' }));
    assert.match(guia.getText(), /1\. Haz esto[^]*npm test pasa[^]*```ts\nconst a = 1;/);
    {
      const errores = [], e0 = vscode.window.showErrorMessage;
      vscode.window.showErrorMessage = async m => { errores.push(m); };
      fs.writeFileSync(path.join(raiz, 'rev.ts'), 'const v = 1;\n');
      // El servidor real entrega el paso, para comprobar que las copias se ven desde la extensión.
      const p1 = leer('.pasos/plan.json'), copia = JSON.stringify(p1);
      Object.assign(p1.pasos[0], { estado: 'aceptado', ejecutor: 'agente', revisar: true, archivos: ['rev.ts', 'nuevo2.ts'], guia: undefined });
      fs.writeFileSync(path.join(raiz, '.pasos/plan.json'), JSON.stringify(p1));
      const srv = require('node:child_process').spawn('node', [path.join(raiz, '.pasos/bin/servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
      const pedir = (id, name, args) => srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { ...args, _sesion: 'S' } } }) + '\n');
      pedir(1, 'solicitar_aprobacion', { id: 'a' });
      for (let i = 0; i < 40 && de('a').estado !== 'en_desarrollo'; i++) await espera(100);
      fs.writeFileSync(path.join(raiz, 'rev.ts'), 'const v = 2;\n');
      fs.writeFileSync(path.join(raiz, 'nuevo2.ts'), 'const n = 0;\n');
      pedir(2, 'completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' });
      for (let i = 0; i < 60 && de('a').estado !== 'revision'; i++) await espera(100);
      assert.deepEqual(de('a').cambios.map(c => c.archivo), ['nuevo2.ts', 'rev.ts']);
      assert.equal(api.lista()[0][1], 'Espera tu revisión');
      await api.verCambio('a', 1);
      await espera(500);
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      assert.ok(tab.input instanceof vscode.TabInputTextDiff);
      const textos = await Promise.all([tab.input.original, tab.input.modified].map(async u => (await vscode.workspace.openTextDocument(u)).getText()));
      assert.deepEqual(textos, ['const v = 1;\n', 'const v = 2;\n']);
      await api.verCambios('a');
      await espera(500);
      assert.match(vscode.window.tabGroups.activeTabGroup.activeTab.label, /Cambios de/);
      assert.deepEqual(errores, []);
      await o('a', 'corregir', { comentario: 'x' });
      assert.equal(de('a').estado, 'en_desarrollo');
      srv.kill();
      vscode.window.showErrorMessage = e0;
      fs.writeFileSync(path.join(raiz, '.pasos/plan.json'), copia);
    }
    await o('a', 'terminar', { comentario: 'listo' });
    assert.equal(de('a').resumen, 'listo');
    assert.equal(de('b').decidible, true);
    fs.writeFileSync(res + '.uri', abiertas.map(u => u.toString(true)).join('\n') || 'no interceptado');

    // Vista lateral: pulsar el icono recupera el diagrama cerrado
    assert.deepEqual(api.lista(), [['A', 'Hecho'], ['A', 'Listo para revisar']]);
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await espera(2500);
    assert.equal(api.panelAbierto(), false);
    await vscode.commands.executeCommand('workbench.view.extension.pasos');
    await espera(800);
    assert.equal(api.panelAbierto(), true);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await espera(300);
    assert.equal(api.panelAbierto(), false);
    await vscode.commands.executeCommand('pasos.abrir', 'b');
    assert.equal(api.panelAbierto(), true);

    // Actualización: GitHub simulado, instalación real en el perfil aislado.
    const vsix = fs.readFileSync(process.env.PASOS_VSIX), mensajes = [];
    const digest = 'sha256:' + require('node:crypto').createHash('sha256').update(vsix).digest('hex');
    const fetchReal = globalThis.fetch;
    const errores = [];
    vscode.window.showErrorMessage = async m => { errores.push(m); };
    let consultas = 0;
    globalThis.fetch = async u => String(u).startsWith('https://api.github.com/') ? (consultas++, Response.json({ tag_name: 'v9.9.9', html_url: 'https://github.com/x', assets: [
      { name: 'pasos-ia.vsix', browser_download_url: 'https://github.com/MarianoPruebas/pasos-ia/releases/download/v9.9.9/pasos-ia.vsix', digest }] })) : new Response(vsix);
    const instaladas = () => fs.readdirSync(process.env.PASOS_EXT).filter(f => f.startsWith('local.pasos-ia'));
    let respuesta = 'Omitir esta versión';
    vscode.window.showInformationMessage = async m => { mensajes.push(m); return /versión nueva/.test(m) ? respuesta : undefined; };
    api.buscarSiToca();
    await espera(300);
    api.buscarSiToca(); // hace menos de 6 horas: no vuelve a consultar
    await espera(300);
    assert.deepEqual([consultas, mensajes.length, instaladas().length], [1, 1, 0]);
    respuesta = 'Actualizar';
    await vscode.commands.executeCommand('pasos.actualizar');
    assert.deepEqual(errores, []);
    assert.match(mensajes.at(-1), /9\.9\.9 instalado/);
    assert.equal(instaladas().length, 1);
    globalThis.fetch = fetchReal;
    vscode.window.showInformationMessage = async (m, o, b) => b;

    await vscode.commands.executeCommand('pasos.pausa');
    assert.equal(api.vista().pausa, true);
    await vscode.commands.executeCommand('pasos.desactivar');
    aj = leer('.claude/settings.local.json');
    assert.equal(aj.hooks.PreToolUse.length, 1);
    assert.deepEqual(aj.permissions.allow, ['Bash(ls)']);
    assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro']);
    assert.equal(fs.existsSync(path.join(raiz, '.pasos')), false);
    [vscode.window.showInformationMessage, vscode.window.showWarningMessage] = original;
    fs.writeFileSync(res, 'OK');
  } catch (e) { fs.writeFileSync(res, String(e.stack)); throw e; }
};
