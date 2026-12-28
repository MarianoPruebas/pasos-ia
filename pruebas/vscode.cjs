// Se ejecuta dentro de un VS Code aislado: comprueba comandos, archivos, panel y decisiones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
exports.run = async () => {
  const res = process.env.PASOS_RESULTADO;
  try {
    const raiz = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const ext = vscode.extensions.getExtension('local.stepnod-copilot');
    const api = await ext.activate();
    assert.equal(api.vista().activo, false);
    const leer = f => JSON.parse(fs.readFileSync(path.join(raiz, f), 'utf8'));
    const espera = ms => new Promise(r => setTimeout(r, ms));
    const original = [vscode.window.showInformationMessage, vscode.window.showWarningMessage];
    vscode.window.showInformationMessage = async (m, o, b) => b;
    vscode.window.showWarningMessage = async (m, o, b) => b;
    const deClaude = fs.readFileSync(path.join(raiz, '.claude/settings.local.json'), 'utf8');
    { // Si el proyecto usa la versión para Claude, no se activa
      const er = vscode.window.showErrorMessage, m = [], b = path.join(raiz, '.pasos/bin');
      fs.mkdirSync(b, { recursive: true }); fs.writeFileSync(path.join(b, 'hook.cjs'), '');
      vscode.window.showErrorMessage = async x => { m.push(x); };
      await vscode.commands.executeCommand('stepnodCopilot.activar');
      vscode.window.showErrorMessage = er;
      fs.rmSync(path.join(raiz, '.pasos'), { recursive: true });
      assert.match(m[0], /versión|versiones/);
      assert.equal(fs.existsSync(path.join(raiz, '.stepnod-copilot')), false);
    }
    await vscode.commands.executeCommand('stepnodCopilot.activar');
    await vscode.commands.executeCommand('stepnodCopilot.activar');
    assert.equal(fs.readFileSync(path.join(raiz, '.claude/settings.local.json'), 'utf8'), deClaude, 'no toca la configuración de Claude');
    assert.deepEqual(Object.keys(leer('.github/hooks/stepnod-copilot.json').hooks), ['SessionStart', 'Stop', 'PreToolUse']);
    assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro', 'stepnod-copilot']);
    assert.equal(api.panelAbierto(), true);

    const p = { id: 'a', titulo: 'A', descripcion: 'x', comprobacion: 'npm test pasa', archivos: [], depende_de: [], estado: 'pendiente', revision: 1, esperando: true };
    fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify({ id: 'P', titulo: 'T', pasos: [p, { ...p, id: 'b', depende_de: ['a'], esperando: false }] }));
    await espera(900);
    const abiertas = [];
    // El chat se abre de verdad; solo se apunta con qué encargo.
    const ejecutar = vscode.commands.executeCommand, chats = [];
    Object.defineProperty(vscode.commands, 'executeCommand', { configurable: true, value: async (id, ...x) => {
      if (id === 'workbench.action.chat.open') abiertas.push(x[0]);
      const r = await ejecutar.call(vscode.commands, id, ...x);
      if (/chat/i.test(id)) chats.push([id, vscode.window.tabGroups.all.flatMap(g => g.tabs.map(t => t.label + (t.isActive ? '*' : ''))), vscode.workspace.textDocuments.filter(d => d.uri.scheme !== 'file').map(d => [d.uri.scheme, d.getText().slice(0, 90)])]);
      return r;
    } });
    const o = (id, accion, x = {}) => api.mandar({ plan: 'P', id, revision: api.vista().plan.pasos.find(p => p.id === id).revision, accion, ...x });
    const de = id => api.vista().plan.pasos.find(p => p.id === id);
    await o('b', 'aceptar', { ejecutor: 'agente' }); // bloqueado
    assert.equal(de('b').estado, 'pendiente');
    await o('a', 'aceptar', { ejecutor: 'sesion' });
    assert.equal(de('a').estado, 'aceptado');
    await o('a', 'reasignar');
    await o('a', 'aceptar', { ejecutor: 'guia' });
    assert.equal(de('a').estado, 'preparando_guia');
    const plan = leer('.stepnod-copilot/plan.json');
    Object.assign(plan.pasos[0], { estado: 'en_desarrollo', guia: { texto: '1. Haz esto', fragmentos: [
      { archivo: 'nuevo/x.ts', descripcion: 'nuevo', codigo: 'const a = 1;\n' }, { archivo: '.mcp.json', descripcion: 'ya existe', codigo: 'x' }, { archivo: '../fuera.ts', descripcion: 'no', codigo: 'x' }] } });
    fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify(plan));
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
    fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify(plan));
    assert.deepEqual(de('a').abribles, [true, false, false, false]);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await api.abrirArchivoPaso('a', 0);
    assert.match(vscode.window.activeTextEditor.document.fileName, /\.mcp\.json$/);
    for (const i of [1, 2, 3, 9]) await assert.rejects(api.abrirArchivoPaso('a', i), /no existe/);
    await api.verGuia('a');
    const guia = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'stepnod-copilot-guia', path: '/p.md', query: JSON.stringify({ plan: 'P', paso: 'a' }) }));
    assert.match(guia.getText(), /1\. Haz esto[^]*npm test pasa[^]*```ts\nconst a = 1;/);
    {
      const errores = [], e0 = vscode.window.showErrorMessage;
      vscode.window.showErrorMessage = async m => { errores.push(m); };
      fs.writeFileSync(path.join(raiz, 'rev.ts'), 'const v = 1;\n');
      // El servidor real entrega el paso, para comprobar que las copias se ven desde la extensión.
      const p1 = leer('.stepnod-copilot/plan.json'), copia = JSON.stringify(p1);
      Object.assign(p1.pasos[0], { estado: 'aceptado', ejecutor: 'agente', revisar: true, archivos: ['rev.ts', 'nuevo2.ts'], guia: undefined });
      fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify(p1));
      const srv = require('node:child_process').spawn('node', [path.join(raiz, '.stepnod-copilot/bin/servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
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

      // Deshacer y recuperar
      const f = n => path.join(raiz, n), lee = n => fs.existsSync(f(n)) ? fs.readFileSync(f(n), 'utf8') : null;
      let pregunta, elegido = 'Deshacer', extra;
      const aviso = vscode.window.showWarningMessage;
      vscode.window.showWarningMessage = async (m, op, ...b) => { pregunta = op.detail; extra?.(); return b.includes(elegido) ? elegido : undefined; };
      const deshacer = () => api.deshacer('a', de('a').revision), recuperar = () => api.recuperar('a', de('a').revision);
      fs.writeFileSync(f('rev.ts'), 'v3');
      await deshacer(); // a medias
      assert.match(pregunta, /nuevo2\.ts \(se borrará\)[^]*rev\.ts[^]*dejará de trabajar/);
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts'), de('a').estado, de('a').recuperable, de('a').deshacible], ['const v = 1;\n', null, 'pendiente', true, false]);
      const respuestas = [];
      srv.stdout.on('data', d => respuestas.push(String(d)));
      pedir(3, 'completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' });
      await espera(900);
      assert.match(respuestas.join(''), /DESHECHO/);
      await recuperar();
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts'), de('a').estado, de('a').deshecho], ['v3', 'const n = 0;\n', 'en_desarrollo', undefined]);
      pedir(4, 'completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' }); // recoge las correcciones
      await espera(900);
      pedir(5, 'completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' });
      for (let i = 0; i < 60 && de('a').estado !== 'revision'; i++) await espera(100);
      fs.writeFileSync(f('rev.ts'), 'del usuario');
      elegido = 'Cancelar';
      await deshacer();
      assert.match(pregunta, /cambiaron después[^]*rev\.ts/);
      assert.deepEqual([lee('rev.ts'), de('a').estado], ['del usuario', 'revision'], 'cancelar no toca nada');
      elegido = 'Conservar los cambiados después';
      await deshacer();
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts')], ['del usuario', null]);
      await recuperar();
      assert.deepEqual([lee('nuevo2.ts'), de('a').estado], ['const n = 0;\n', 'revision']);
      elegido = 'Deshacer todo';
      extra = () => { extra = undefined; fs.writeFileSync(f('nuevo2.ts'), 'cambia con el aviso abierto'); };
      await assert.rejects(deshacer(), /ha cambiado mientras decidías/);
      assert.equal(lee('rev.ts'), 'del usuario');
      await deshacer();
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts')], ['const v = 1;\n', null]);
      fs.writeFileSync(f('rev.ts'), 'otra cosa');
      await assert.rejects(recuperar(), /recuperarlo borraría/);
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts'), de('a').recuperable], ['otra cosa', null, true]);
      fs.writeFileSync(f('rev.ts'), 'const v = 1;\n');
      await recuperar();
      assert.deepEqual([lee('rev.ts'), lee('nuevo2.ts')], ['del usuario', 'cambia con el aviso abierto']);
      // Con cambios sin guardar, o con otro paso apoyado encima, no se deshace
      const ed = await vscode.window.showTextDocument(vscode.Uri.file(f('rev.ts')));
      await ed.edit(e => e.insert(new vscode.Position(0, 0), 'x'));
      await assert.rejects(deshacer(), /sin guardar en rev\.ts/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await o('a', 'aprobar');
      const p2 = leer('.stepnod-copilot/plan.json');
      p2.pasos[1].estado = 'hecho';
      fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify(p2));
      await assert.rejects(deshacer(), /se apoya en él: A/);
      elegido = 'Deshacer';
      p2.pasos[1].estado = 'pendiente';
      p2.pasos[1].esperando = true;
      fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), JSON.stringify(p2));
      await deshacer();
      assert.deepEqual([de('a').estado, de('b').esperando, lee('nuevo2.ts')], ['pendiente', false, null]);
      vscode.window.showWarningMessage = aviso;
      srv.kill();
      vscode.window.showErrorMessage = e0;
      fs.writeFileSync(path.join(raiz, '.stepnod-copilot/plan.json'), copia);
    }
    await o('a', 'terminar', { comentario: 'listo' });
    assert.equal(de('a').resumen, 'listo');
    assert.equal(de('b').decidible, true);
    fs.writeFileSync(res + '.uri', JSON.stringify([abiertas, chats], null, 1));

    // Vista lateral: pulsar el icono recupera el diagrama cerrado
    assert.deepEqual(api.lista(), [['A', 'Hecho'], ['A', 'Listo para revisar']]);
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await espera(2500);
    assert.equal(api.panelAbierto(), false);
    await vscode.commands.executeCommand('workbench.view.extension.stepnodCopilot');
    await espera(800);
    assert.equal(api.panelAbierto(), true);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await espera(300);
    assert.equal(api.panelAbierto(), false);
    await vscode.commands.executeCommand('stepnodCopilot.abrir', 'b');
    assert.equal(api.panelAbierto(), true);

    // Historial: ver, retomar y borrar planes anteriores
    {
      const cp = require('node:child_process').spawn('node', [path.join(raiz, '.stepnod-copilot/bin/servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
      const pend = new Map();
      require('node:readline').createInterface({ input: cp.stdout }).on('line', l => { const m = JSON.parse(l); pend.get(m.id)?.(m.result.content[0].text); });
      let n = 0;
      const usar = (sesion, name, args = {}) => new Promise(ok => { pend.set(++n, ok); cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: { ...args, _sesion: sesion } } }) + '\n'); });
      const def = (id, dep = []) => ({ id, titulo: id, descripcion: 'desc ' + id, comprobacion: 'c', archivos: [id + '.ts'], depende_de: dep.map(d => ({ id: d, motivo: 'm' })) });
      const decide = (id, accion, x = {}) => api.mandar({ plan: api.vista().plan.id, id, revision: de(id).revision, accion, ...x });
      const hasta = async f => { for (let i = 0; i < 60 && !f(); i++) await espera(100); assert.ok(f()); };
      await usar('H1', 'presentar_plan', { titulo: 'Viejo', contexto: 'ctx viejo', pasos: [def('h1'), def('h2', ['h1']), def('h3', ['h2'])] });
      assert.deepEqual(api.planes().map(x => x[0]), ['P']);
      const viejo = api.vista().plan.id;
      await decide('h1', 'aceptar', { ejecutor: 'agente', revisar: true });
      await usar('H1', 'solicitar_aprobacion', { id: 'h1' });
      fs.writeFileSync(path.join(raiz, 'h1.ts'), 'uno');
      let r = usar('H1', 'completar_paso', { id: 'h1', resumen: 'hice h1', resultado: 'pasa' });
      await hasta(() => de('h1').estado === 'revision');
      await decide('h1', 'aprobar');
      await r;
      await decide('h2', 'aceptar', { ejecutor: 'agente', revisar: true });
      await usar('H1', 'solicitar_aprobacion', { id: 'h2' });
      fs.writeFileSync(path.join(raiz, 'h2.ts'), 'dos');
      usar('H1', 'completar_paso', { id: 'h2', resumen: 'hice h2', resultado: 'pasa' }).catch(() => {});
      await hasta(() => de('h2').estado === 'revision');
      // Volver a presentar un plan sin empezar y con el mismo título no llena el historial
      await usar('H1', 'presentar_plan', { titulo: 'Nuevo', contexto: 'c', pasos: [def('n1')] });
      await usar('H1', 'presentar_plan', { titulo: 'Nuevo', contexto: 'c', pasos: [def('n1'), def('n2')] });
      assert.deepEqual(api.planes().map(x => x[1]), ['Viejo', 'T']);

      await espera(700); // el plan nuevo se abre solo
      await vscode.commands.executeCommand('stepnodCopilot.verPlan', viejo);
      const v = api.paraPanel();
      assert.deepEqual([v.plan.titulo, v.archivado.terminado, v.archivado.hayActual, v.plan.pasos.some(p => p.decidible || p.deshacible)], ['Viejo', false, true, false]);
      assert.equal(api.vista().plan.titulo, 'Nuevo', 'el plan actual no cambia');
      await api.verCambio('h1', 0);
      await espera(400);
      const t = vscode.window.tabGroups.activeTabGroup.activeTab.input;
      assert.equal((await vscode.workspace.openTextDocument(t.modified)).getText(), 'uno');
      await vscode.commands.executeCommand('stepnodCopilot.abrir');
      assert.equal(api.paraPanel().archivado, undefined);

      // Con pasos delegados en marcha no se puede cambiar de plan
      const fallos = [], ee = vscode.window.showErrorMessage;
      vscode.window.showErrorMessage = async m => { fallos.push(m); };
      await decide('n1', 'aceptar', { ejecutor: 'humano' });
      await vscode.commands.executeCommand('stepnodCopilot.retomarPlan', viejo);
      assert.match(fallos.pop(), /delegados en marcha: n1/);
      await decide('n1', 'reasignar');
      const antes = abiertas.length;
      await vscode.commands.executeCommand('stepnodCopilot.retomarPlan', viejo);
      vscode.window.showErrorMessage = ee;
      assert.deepEqual(fallos, []);
      assert.deepEqual([api.vista().plan.id, de('h1').estado, de('h2').estado, de('h1').seApoyan], [viejo, 'hecho', 'revision', ['h2']]);
      assert.deepEqual(api.planes().map(x => x[1]), ['Nuevo', 'T']);
      assert.deepEqual([/continuar_plan/.test(abiertas[antes].query), abiertas[antes].isPartialQuery], [true, true], 'escrito, sin enviar');

      // Otra conversación lo continúa, y recoge las correcciones del paso que quedó en revisión
      assert.match(await usar('H2', 'continuar_plan'), /ctx viejo[^]*h1 \(hecho\)[^]*hice h1[^]*h2 \(lo revisa el usuario\)[^]*esperar_avances/);
      await decide('h2', 'corregir', { comentario: 'falta algo' });
      assert.match(await usar('H2', 'solicitar_aprobacion', { id: 'h2' }), /CORRECCIONES[^]*falta algo/);
      r = usar('H2', 'completar_paso', { id: 'h2', resumen: 'ahora sí', resultado: 'pasa' });
      await hasta(() => de('h2').estado === 'revision');
      await decide('h2', 'aprobar');
      assert.match(await r, /por bueno[^]*disponibles: h3/);
      const w0 = vscode.window.showWarningMessage;
      vscode.window.showWarningMessage = async () => 'Deshacer';
      await api.deshacer('h2', de('h2').revision);
      assert.equal(fs.existsSync(path.join(raiz, 'h2.ts')), false, 'se puede deshacer en un plan retomado');
      vscode.window.showWarningMessage = w0;

      const copias = () => fs.readdirSync(path.join(raiz, '.stepnod-copilot/copias')).length;
      const c0 = copias();
      await vscode.commands.executeCommand('stepnodCopilot.borrarPlan', 'P');
      assert.deepEqual(api.planes().map(x => x[1]), ['Nuevo']);
      assert.ok(copias() <= c0);
      // Solo se conservan los 20 últimos, y un archivo dañado no molesta
      for (let i = 0; i < 23; i++) await usar('H2', 'presentar_plan', { titulo: 'v' + i, contexto: 'c', pasos: [def('x')] });
      assert.deepEqual([api.planes().length, api.planes()[0][1]], [20, 'v21']);
      assert.equal(fs.existsSync(path.join(raiz, '.stepnod-copilot/copias')) ? copias() : 0, 0, 'sin plan no quedan copias');
      // Avisos: con el diagrama cerrado, una vez cada uno y según el ajuste
      const dichos = [], i0 = vscode.window.showInformationMessage;
      vscode.window.showInformationMessage = async m => { dichos.push(m); };
      const cfg = v => vscode.workspace.getConfiguration('stepnodCopilot').update('avisos', v, vscode.ConfigurationTarget.Global);
      const cerrar = async () => { await vscode.commands.executeCommand('workbench.action.closeAllEditors'); await espera(700); dichos.length = 0; };
      await usar('H2', 'presentar_plan', { titulo: 'Avisos', contexto: 'c', pasos: [def('x'), def('y'), def('z', ['x', 'y'])] });
      await espera(700);
      await cerrar();
      const hace = async (id, extra) => { await decide(id, 'aceptar', { ejecutor: 'agente', ...extra }); await usar('H2', 'solicitar_aprobacion', { id }); };
      usar('H2', 'solicitar_aprobacion', { id: 'x' });
      await espera(900);
      await hace('x');
      await usar('H2', 'completar_paso', { id: 'x', resumen: 'r', resultado: 'pasa' });
      await espera(1100);
      assert.deepEqual(dichos, ['Copilot espera tu aprobación: x', 'Paso terminado: x']);
      dichos.length = 0;
      await cfg('importantes');
      await hace('y');
      await usar('H2', 'completar_paso', { id: 'y', resumen: 'r', resultado: 'pasa' });
      await espera(900);
      assert.deepEqual(dichos, []);
      await cfg('todos');
      await hace('z');
      await usar('H2', 'completar_paso', { id: 'z', resumen: 'r', resultado: 'pasa' });
      await espera(900);
      assert.deepEqual(dichos, ['Plan terminado: Avisos']);
      await cfg(undefined);
      vscode.window.showInformationMessage = i0;

      await vscode.commands.executeCommand('stepnodCopilot.exportar');
      const ex = vscode.window.activeTextEditor.document;
      assert.ok(ex.isUntitled && ex.languageId === 'markdown');
      assert.match(ex.getText(), /# Avisos[^]*3 de 3[^]*p0 --> p2[^]*Lo hizo Copilot/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await vscode.commands.executeCommand('stepnodCopilot.exportar', api.planes()[0][0]);
      assert.match(vscode.window.activeTextEditor.document.getText(), /^# v22/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await vscode.commands.executeCommand('stepnodCopilot.reglas');
      const rg = vscode.window.activeTextEditor.document;
      assert.ok(rg.isUntitled && /base de datos/.test(rg.getText()) && /\.stepnod-reglas\.md$/.test(rg.fileName));
      assert.equal(fs.existsSync(path.join(raiz, '.stepnod-reglas.md')), false);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      // Editar el plan
      await usar('H2', 'presentar_plan', { titulo: 'Editable', contexto: 'c', pasos: [def('e1'), def('e2', ['e1'])] });
      await espera(700);
      const rev = () => Object.fromEntries(api.vista().plan.pasos.map(p => [p.id, p.revision]));
      const edita = (e, n) => api.editarPlan({ plan: api.vista().plan.id, revisiones: rev(), ...e }, n);
      const datos = { titulo: 'E1 nuevo', descripcion: 'd', comprobacion: 'c', archivos: ['e1.ts'] };
      await edita({ tipo: 'modificar', id: 'e1', datos, depende_de: [] }, 1);
      assert.deepEqual([de('e1').titulo, de('e1').editable, api.vista().plan.ediciones.length], ['E1 nuevo', true, 1]);
      await edita({ tipo: 'modificar', id: 'e1', datos: { ...datos, titulo: '' }, depende_de: [] }, 2); // el fallo sale en el formulario
      await assert.rejects(edita({ tipo: 'adelantar', id: 'e1', a: 'e2' }), /ya no va justo después/);
      await edita({ tipo: 'anadir', datos: { ...datos, titulo: 'Mío', archivos: ['m.ts'] }, depende_de: ['e2'], antes_de: [] }, 3);
      assert.equal(de('mio').anadido, true);
      const wq = vscode.window.showWarningMessage;
      vscode.window.showWarningMessage = async () => undefined;
      await edita({ tipo: 'quitar', id: 'mio' });
      assert.ok(de('mio'), 'cancelar no lo quita');
      vscode.window.showWarningMessage = async () => 'Quitar';
      await edita({ tipo: 'quitar', id: 'mio' });
      assert.equal(de('mio'), undefined);
      vscode.window.showWarningMessage = wq;
      // Un paso deshecho y editado conserva el orden nuevo al recuperarlo
      await usar('H2', 'esperar_avances');
      await decide('e1', 'aceptar', { ejecutor: 'agente' });
      await usar('H2', 'solicitar_aprobacion', { id: 'e1' });
      fs.writeFileSync(path.join(raiz, 'e1.ts'), 'e');
      await usar('H2', 'completar_paso', { id: 'e1', resumen: 'r', resultado: 'pasa' });
      vscode.window.showWarningMessage = async () => 'Deshacer';
      await api.deshacer('e1', de('e1').revision);
      vscode.window.showWarningMessage = wq;
      await edita({ tipo: 'adelantar', id: 'e2', a: 'e1' }, 4);
      assert.deepEqual([de('e1').depende_de, de('e1').recuperable], [['e2'], false], 'primero debe terminar lo que va delante');
      await decide('e2', 'omitir');
      await api.recuperar('e1', de('e1').revision);
      assert.deepEqual([de('e1').estado, de('e1').depende_de], ['hecho', ['e2']]);
      // Deshacer cuando Copilot ya terminó y volver a aceptar: nadie lo recoge, y hay que decirlo
      await usar('H2', 'esperar_avances');
      await usar('H2', 'presentar_plan', { titulo: 'Parado', contexto: 'c', pasos: [def('s1')] });
      await decide('s1', 'aceptar', { ejecutor: 'agente' });
      await usar('H2', 'solicitar_aprobacion', { id: 's1' });
      fs.writeFileSync(path.join(raiz, 's1.ts'), 's');
      await usar('H2', 'completar_paso', { id: 's1', resumen: 'r', resultado: 'pasa' });
      vscode.window.showWarningMessage = async () => 'Deshacer';
      await api.deshacer('s1', de('s1').revision);
      vscode.window.showWarningMessage = wq;
      await espera(700);
      const vistos = [], ii = vscode.window.showInformationMessage, n0 = abiertas.length;
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      vscode.window.showInformationMessage = async (m, ...b) => { vistos.push([m, b[0]]); return b[0] === 'Abrir Copilot' ? b[0] : undefined; };
      await decide('s1', 'aceptar', { ejecutor: 'agente' });
      assert.equal(de('s1').sinCopilot, false, 'un instante de margen');
      await espera(3300);
      assert.deepEqual([de('s1').sinCopilot, api.lista()[0][1]], [true, 'Falta que Copilot continúe']);
      assert.equal(vistos.filter(x => /ya no está atendiendo/.test(x[0]) && x[1] === 'Abrir Copilot').length, 1);
      assert.match(abiertas[n0].query, /continuar_plan/);
      vscode.window.showInformationMessage = ii;
      assert.match(await usar('H3', 'continuar_plan'), /disponibles: s1/);
      assert.match(await usar('H3', 'solicitar_aprobacion', { id: 's1' }), /^APROBADO/);
      assert.deepEqual([de('s1').sinCopilot, api.lista()[0][1]], [false, 'En desarrollo']);
      fs.writeFileSync(path.join(raiz, '.stepnod-copilot/historial/roto.json'), '{');
      assert.equal(api.planes().length, 20);
      cp.kill();
    }

    // Actualización: GitHub simulado, instalación real en el perfil aislado.
    const vsix = fs.readFileSync(process.env.PASOS_VSIX), mensajes = [];
    const digest = 'sha256:' + require('node:crypto').createHash('sha256').update(vsix).digest('hex');
    const fetchReal = globalThis.fetch;
    const errores = [];
    vscode.window.showErrorMessage = async m => { errores.push(m); };
    let consultas = 0;
    globalThis.fetch = async u => String(u).startsWith('https://api.github.com/') ? (consultas++, Response.json({ tag_name: 'v9.9.9', html_url: 'https://github.com/x', assets: [
      { name: 'stepnod-copilot.vsix', browser_download_url: 'https://github.com/MarianoPruebas/stepnod-copilot/releases/download/v9.9.9/stepnod-copilot.vsix', digest }] })) : new Response(vsix);
    const instaladas = () => fs.readdirSync(process.env.PASOS_EXT).filter(f => f.startsWith('local.stepnod-copilot'));
    let respuesta = 'Omitir esta versión';
    vscode.window.showInformationMessage = async m => { mensajes.push(m); return /versión nueva/.test(m) ? respuesta : undefined; };
    api.buscarSiToca();
    await espera(300);
    api.buscarSiToca(); // hace menos de 6 horas: no vuelve a consultar
    await espera(300);
    assert.deepEqual([consultas, mensajes.length, instaladas().length], [1, 1, 0]);
    respuesta = 'Actualizar';
    await vscode.commands.executeCommand('stepnodCopilot.actualizar');
    assert.deepEqual(errores, []);
    assert.match(mensajes.at(-1), /9\.9\.9 instalado/);
    assert.equal(instaladas().length, 1);
    globalThis.fetch = fetchReal;
    vscode.window.showInformationMessage = async (m, o, b) => b;

    await vscode.commands.executeCommand('stepnodCopilot.pausa');
    assert.equal(api.vista().pausa, true);
    await vscode.commands.executeCommand('stepnodCopilot.desactivar');
    assert.equal(fs.existsSync(path.join(raiz, '.github')), false, 'no deja carpetas vacías');
    assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro']);
    assert.equal(fs.existsSync(path.join(raiz, '.stepnod-copilot')), false);
    [vscode.window.showInformationMessage, vscode.window.showWarningMessage] = original;
    fs.writeFileSync(res, 'OK');
  } catch (e) { fs.writeFileSync(res, String(e.stack)); throw e; }
};
