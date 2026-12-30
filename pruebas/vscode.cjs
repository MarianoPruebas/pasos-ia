// Se ejecuta dentro de un VS Code aislado: comprueba comandos, archivos, panel y decisiones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
exports.run = async () => {
  const res = process.env.PASOS_RESULTADO;
  try {
    const raiz = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const ext = vscode.extensions.all.find(e => e.extensionPath.toLowerCase() === process.env.PASOS_EXTENSION.toLowerCase());
    const api = await ext.activate(), { agente: AGENTE } = api, COPILOT = AGENTE.nombre === 'Copilot', C = AGENTE.carpeta;
    const orden = (id, ...x) => vscode.commands.executeCommand(`${AGENTE.prefijo}.${id}`, ...x);
    assert.equal(api.vista().activo, false);
    const leer = f => JSON.parse(fs.readFileSync(path.join(raiz, f), 'utf8'));
    const espera = ms => new Promise(r => setTimeout(r, ms));
    const original = [vscode.window.showInformationMessage, vscode.window.showWarningMessage];
    vscode.window.showInformationMessage = async (m, o, b) => b;
    vscode.window.showWarningMessage = async (m, o, b) => b;
    const deClaude = fs.readFileSync(path.join(raiz, '.claude/settings.local.json'), 'utf8');
    { // Si el proyecto usa la versión para el otro agente, no se activa
      const er = vscode.window.showErrorMessage, m = [], otra = COPILOT ? '.pasos' : '.stepnod-copilot', b = path.join(raiz, otra, 'bin');
      fs.mkdirSync(b, { recursive: true }); fs.writeFileSync(path.join(b, 'hook.cjs'), '');
      vscode.window.showErrorMessage = async x => { m.push(x); };
      await orden('activar');
      vscode.window.showErrorMessage = er;
      fs.rmSync(path.join(raiz, otra), { recursive: true });
      assert.match(m[0], /las dos versiones a la vez/);
      assert.equal(fs.existsSync(path.join(raiz, C)), false);
    }
    await orden('activar');
    await orden('activar');
    if (COPILOT) {
      assert.equal(fs.readFileSync(path.join(raiz, '.claude/settings.local.json'), 'utf8'), deClaude, 'no toca la configuración de Claude');
      assert.deepEqual(Object.keys(leer('.github/hooks/stepnod-copilot.json').hooks), ['SessionStart', 'Stop', 'PreToolUse']);
    } else {
      const aj = leer('.claude/settings.local.json');
      assert.equal(aj.hooks.PreToolUse.length, 2, 'conserva el hook ajeno y no duplica el nuestro');
      assert.deepEqual(aj.permissions.allow, ['Bash(ls)', 'mcp__pasos']);
    }
    assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro', AGENTE.servidor]);
    assert.equal(api.panelAbierto(), true);

    const p = { id: 'a', titulo: 'A', descripcion: 'x', comprobacion: 'npm test pasa', archivos: [], depende_de: [], estado: 'pendiente', revision: 1, esperando: true };
    fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify({ id: 'P', titulo: 'T', pasos: [p, { ...p, id: 'b', depende_de: ['a'], esperando: false }] }));
    await espera(900);
    const abiertas = [];
    // En Copilot el chat se abre de verdad; solo se apunta con qué encargo. En Claude se intercepta la URL, o se copia el texto si no está instalado.
    Object.defineProperty(vscode.env, 'openExternal', { value: async u => { abiertas.push({ query: u.query, isPartialQuery: true }); return true; }, configurable: true });
    const encargo = async i => COPILOT || vscode.extensions.getExtension('anthropic.claude-code') ? abiertas[i].query : vscode.env.clipboard.readText();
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
    const plan = leer(C + '/plan.json');
    Object.assign(plan.pasos[0], { estado: 'en_desarrollo', guia: { texto: '1. Haz esto', fragmentos: [
      { archivo: 'nuevo/x.ts', descripcion: 'nuevo', codigo: 'const a = 1;\n' }, { archivo: '.mcp.json', descripcion: 'ya existe', codigo: 'x' }, { archivo: '../fuera.ts', descripcion: 'no', codigo: 'x' }] } });
    fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify(plan));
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
    fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify(plan));
    assert.deepEqual(de('a').abribles, [true, false, false, false]);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await api.abrirArchivoPaso('a', 0);
    assert.match(vscode.window.activeTextEditor.document.fileName, /\.mcp\.json$/);
    for (const i of [1, 2, 3, 9]) await assert.rejects(api.abrirArchivoPaso('a', i), /no existe/);
    await api.verGuia('a');
    const guia = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: AGENTE.paquete + '-guia', path: '/p.md', query: JSON.stringify({ plan: 'P', paso: 'a' }) }));
    assert.match(guia.getText(), /1\. Haz esto[^]*npm test pasa[^]*```ts\nconst a = 1;/);
    {
      const errores = [], e0 = vscode.window.showErrorMessage;
      vscode.window.showErrorMessage = async m => { errores.push(m); };
      fs.writeFileSync(path.join(raiz, 'rev.ts'), 'const v = 1;\n');
      // El servidor real entrega el paso, para comprobar que las copias se ven desde la extensión.
      const p1 = leer(C + '/plan.json'), copia = JSON.stringify(p1);
      Object.assign(p1.pasos[0], { estado: 'aceptado', ejecutor: 'agente', revisar: true, archivos: ['rev.ts', 'nuevo2.ts'], guia: undefined });
      fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify(p1));
      const srv = require('node:child_process').spawn('node', [path.join(raiz, C + '/bin/servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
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
      const p2 = leer(C + '/plan.json');
      p2.pasos[1].estado = 'hecho';
      fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify(p2));
      await assert.rejects(deshacer(), /se apoya en él: A/);
      elegido = 'Deshacer';
      p2.pasos[1].estado = 'pendiente';
      p2.pasos[1].esperando = true;
      fs.writeFileSync(path.join(raiz, C + '/plan.json'), JSON.stringify(p2));
      await deshacer();
      assert.deepEqual([de('a').estado, de('b').esperando, lee('nuevo2.ts')], ['pendiente', false, null]);
      vscode.window.showWarningMessage = aviso;
      srv.kill();
      vscode.window.showErrorMessage = e0;
      fs.writeFileSync(path.join(raiz, C + '/plan.json'), copia);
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
    await vscode.commands.executeCommand('workbench.view.extension.' + AGENTE.prefijo);
    await espera(800);
    assert.equal(api.panelAbierto(), true);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await espera(300);
    assert.equal(api.panelAbierto(), false);
    await orden('abrir', 'b');
    assert.equal(api.panelAbierto(), true);

    // Historial: ver, retomar y borrar planes anteriores
    {
      const cp = require('node:child_process').spawn('node', [path.join(raiz, C + '/bin/servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
      const pend = new Map();
      require('node:readline').createInterface({ input: cp.stdout }).on('line', l => { const m = JSON.parse(l); pend.get(m.id)?.(m.result.content[0].text); });
      let n = 0;
      const llamar = (sesion, name, args) => new Promise(ok => { pend.set(++n, ok); cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: { ...args, _sesion: sesion } } }) + '\n'); });
      const usar = async (sesion, name, args = {}) => {
        if (name !== 'presentar_plan' || args.pasos.length > 1) return llamar(sesion, name, args);
        await llamar(sesion, name, args); // un plan de un solo paso se devuelve la primera vez
        return llamar(sesion, name, { ...args, motivo_un_paso: 'es pequeño' });
      };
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
      await orden('verPlan', viejo);
      const v = api.paraPanel();
      assert.deepEqual([v.plan.titulo, v.archivado.terminado, v.archivado.hayActual, v.plan.pasos.some(p => p.decidible || p.deshacible || p.abreSesion)], ['Viejo', false, true, false]);
      assert.equal(api.vista().plan.titulo, 'Nuevo', 'el plan actual no cambia');
      await api.verCambio('h1', 0);
      await espera(400);
      const t = vscode.window.tabGroups.activeTabGroup.activeTab.input;
      assert.equal((await vscode.workspace.openTextDocument(t.modified)).getText(), 'uno');
      await orden('abrir');
      assert.equal(api.paraPanel().archivado, undefined);

      // Con pasos delegados en marcha no se puede cambiar de plan
      const fallos = [], ee = vscode.window.showErrorMessage;
      vscode.window.showErrorMessage = async m => { fallos.push(m); };
      await decide('n1', 'aceptar', { ejecutor: 'humano' });
      await orden('retomarPlan', viejo);
      assert.match(fallos.pop(), /delegados en marcha: n1/);
      await decide('n1', 'reasignar');
      const antes = abiertas.length;
      await orden('retomarPlan', viejo);
      vscode.window.showErrorMessage = ee;
      assert.deepEqual(fallos, []);
      assert.deepEqual([api.vista().plan.id, de('h1').estado, de('h2').estado, de('h1').seApoyan], [viejo, 'hecho', 'revision', ['h2']]);
      assert.deepEqual(api.planes().map(x => x[1]), ['Nuevo', 'T']);
      assert.match(await encargo(antes), /continuar_plan/);
      if (COPILOT) assert.equal(abiertas[antes].isPartialQuery, true, 'escrito, sin enviar');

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

      const copias = () => fs.readdirSync(path.join(raiz, C + '/copias')).length;
      const c0 = copias();
      await orden('borrarPlan', 'P');
      assert.deepEqual(api.planes().map(x => x[1]), ['Nuevo']);
      assert.ok(copias() <= c0);
      // Solo se conservan los 20 últimos, y un archivo dañado no molesta
      for (let i = 0; i < 23; i++) await usar('H2', 'presentar_plan', { titulo: 'v' + i, contexto: 'c', pasos: [def('x')] });
      assert.deepEqual([api.planes().length, api.planes()[0][1]], [20, 'v21']);
      assert.equal(fs.existsSync(path.join(raiz, C + '/copias')) ? copias() : 0, 0, 'sin plan no quedan copias');
      // Avisos: con el diagrama cerrado, una vez cada uno y según el ajuste
      const dichos = [], i0 = vscode.window.showInformationMessage;
      vscode.window.showInformationMessage = async m => { dichos.push(m); };
      const cfg = v => vscode.workspace.getConfiguration(AGENTE.prefijo).update('avisos', v, vscode.ConfigurationTarget.Global);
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
      assert.deepEqual(dichos, [AGENTE.nombre + ' espera tu aprobación: x', 'Paso terminado: x']);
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

      await orden('exportar');
      const ex = vscode.window.activeTextEditor.document;
      assert.ok(ex.isUntitled && ex.languageId === 'markdown');
      assert.match(ex.getText(), /# Avisos[^]*3 de 3[^]*p0 --> p2[^]*Lo hizo (Claude|Copilot)/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await orden('exportar', api.planes()[0][0]);
      assert.match(vscode.window.activeTextEditor.document.getText(), /^# v22/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await orden('reglas');
      const rg = vscode.window.activeTextEditor.document;
      assert.ok(rg.isUntitled && /base de datos/.test(rg.getText()) && rg.fileName.endsWith(AGENTE.reglas));
      assert.equal(fs.existsSync(path.join(raiz, AGENTE.reglas)), false);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      // Ir a la conversación de un paso. H2 no existe de verdad: se mira qué se pide abrir. Entre tanto, el diagrama sigue a la vista.
      {
        await orden('abrir', 'z');
        await espera(500);
        assert.deepEqual([de('z').conSesion, de('z').abreSesion], [true, false], 'terminado: solo con el botón');
        const avisos = [], w1 = vscode.window.showWarningMessage, id = '00000000-0000-4000-8000-000000000001', pedidas = [];
        vscode.window.showWarningMessage = async m => { avisos.push(m); };
        await api.verSesion('z', true);
        assert.deepEqual(avisos, [], 'al pulsar la caja no molesta si no la encuentra');
        await api.verSesion('z');
        assert.match(avisos.pop(), /No se encuentra la conversación de "z"/);
        let alAbrir;
        const g1 = vscode.extensions.getExtension, x1 = vscode.env.openExternal;
        if (COPILOT) {
          const { DatabaseSync } = require('node:sqlite'), d = path.join(process.env.PASOS_DATOS, 'agentSessionData', id);
          fs.mkdirSync(d, { recursive: true });
          const db = new DatabaseSync(path.join(d, 'session.db'));
          db.exec('CREATE TABLE session_metadata (key TEXT, value TEXT, turn_id TEXT)');
          db.prepare('INSERT INTO session_metadata VALUES (?, ?, NULL)').run('defaultChatProviderData', '{"sdkSessionId":"H2"}');
          db.close();
          const con = vscode.commands.executeCommand;
          Object.defineProperty(vscode.commands, 'executeCommand', { configurable: true, value: async (c, ...x) => {
            if (c !== 'vscode.open' || x[0].scheme !== 'agent-host-session') return con.call(vscode.commands, c, ...x);
            pedidas.push(x[0].toString()); await alAbrir?.();
          } });
        } else {
          Object.defineProperty(vscode.extensions, 'getExtension', { configurable: true, value: () => ({}) });
          Object.defineProperty(vscode.env, 'openExternal', { configurable: true, value: async u => { pedidas.push(u.path + '?' + u.query); await alAbrir?.(); return true; } });
        }
        await api.verSesion('z');
        assert.deepEqual(pedidas, [COPILOT ? 'agent-host-session://copilotcli/' + id : '/open?session=H2']);
        const grupos = () => vscode.window.tabGroups.all.map(g => g.tabs.map(t => t.label + (t.isActive ? '*' : '')).join());
        const juntos = async () => { await orden('abrir', 'z'); await espera(300); return vscode.window.tabGroups.all.find(g => g.tabs.some(t => t.label === AGENTE.producto)).viewColumn; };
        if (!COPILOT) {
          let c;
          alAbrir = async () => { c = vscode.window.createWebviewPanel('claudeVSCodePanel', 'Conversación', { viewColumn: await juntos() }); };
          await api.verSesion('z');
          await espera(500);
          assert.deepEqual(grupos().sort(), ['Conversación*', AGENTE.producto + '*'], 'la conversación queda al lado');
          c.dispose();
          await espera(300);
        }
        // Otra pestaña que se ponga delante no es la conversación: no se mueve
        const col = await juntos();
        alAbrir = () => vscode.window.showTextDocument(vscode.Uri.file(path.join(raiz, '.mcp.json')), { viewColumn: col });
        await api.verSesion('z');
        await espera(300);
        assert.ok(grupos().some(g => g.includes(AGENTE.producto) && g.includes('.mcp.json*')));
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        vscode.window.showWarningMessage = w1;
        Object.defineProperty(vscode.extensions, 'getExtension', { configurable: true, value: g1 });
        Object.defineProperty(vscode.env, 'openExternal', { configurable: true, value: x1 });
        const ajuste = v => vscode.workspace.getConfiguration(AGENTE.prefijo).update('abrirSesionAlPulsar', v, vscode.ConfigurationTarget.Global);
        await usar('H2', 'presentar_plan', { titulo: 'Vivo', contexto: 'c', pasos: [def('w')] });
        await hace('w');
        assert.deepEqual([de('w').conSesion, de('w').abreSesion], [true, true]);
        await ajuste(false);
        assert.deepEqual([de('w').conSesion, de('w').abreSesion], [true, false]);
        await ajuste(undefined);
        await usar('H2', 'completar_paso', { id: 'w', resumen: 'r', resultado: 'pasa' });
      }
      { // Reorganizar moviendo cajas: propuesta, evaluación, aviso y aplicación
        await usar('H2', 'presentar_plan', { titulo: 'Reordenable', contexto: 'c', pasos: [def('r1'), def('r2', ['r1']), def('r3', ['r2'])] });
        const pl = api.vista().plan.id, x = () => api.vista().plan.nuevoOrden;
        api.moverPasos(pl, { tipo: 'mover', id: 'r2', tras: 'r3' });
        assert.deepEqual([x().estado, x().conexiones, de('r2').depende_de], ['pendiente', { r2: ['r3'], r3: ['r1'] }, ['r1']]);
        assert.equal(api.vista().plan.propuesta, undefined);
        assert.throws(() => api.moverPasos(pl, { tipo: 'conectar', de: 'r2', a: 'r1' }), /círculo/);
        await espera(3100);
        await usar('H2', 'esperar_avances');
        assert.equal(x().estado, 'evaluando');
        await usar('H2', 'evaluar_reorganizacion', { propuesta: x().n, veredicto: 'viable', explicacion: 'son independientes' });
        assert.deepEqual([x().veredicto, x().explicacion], ['viable', 'son independientes']);
        api.decidirPropuesta(pl, x().n, 'aplicar');
        assert.deepEqual([x(), api.vista().plan.pasos.map(p => p.id + '<' + p.depende_de)], [undefined, ['r1<', 'r3<r1', 'r2<r3']]);
        await usar('H2', 'esperar_avances'); // recoge el cambio
        // Segunda opinión: abre otra conversación con el encargo, y su sesión y sus hallazgos se pueden abrir
        await decide('r1', 'aceptar', { ejecutor: 'agente', revisar: true, comando: '' });
        await usar('H2', 'solicitar_aprobacion', { id: 'r1' });
        fs.writeFileSync(path.join(raiz, 'r1.ts'), 'a\nb\nc');
        const entregada = usar('H2', 'completar_paso', { id: 'r1', resumen: 'r', resultado: 'pasa' });
        await espera(900);
        const n = abiertas.length;
        await decide('r1', 'opinar');
        assert.equal(de('r1').opinion.estado, 'pedida');
        const texto = await encargo(n);
        assert.ok(texto.includes(AGENTE.herramienta('leer_entrega')) && texto.includes('r1'), texto);
        await assert.rejects(api.verSesion('r1', false, true), /no tiene una conversación/);
        await usar('OTRA', 'leer_entrega', { id: 'r1' });
        await usar('OTRA', 'dar_opinion', { id: 'r1', veredicto: 'con_reparos', resumen: 'casi', hallazgos: [{ gravedad: 'leve', texto: 'x', archivo: 'r1.ts', linea: 3 }, { gravedad: 'leve', texto: 'y' }] });
        assert.deepEqual([de('r1').opinion.estado, de('r1').opinion.sesion], ['dada', 'OTRA']);
        await api.verHallazgo('r1', 0);
        assert.deepEqual([path.basename(vscode.window.activeTextEditor.document.fileName), vscode.window.activeTextEditor.selection.active.line], ['r1.ts', 2]);
        await assert.rejects(api.verHallazgo('r1', 1), /no existe/);
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        await decide('r1', 'aprobar');
        await entregada;
      }
      // Editar el plan
      await usar('H2', 'presentar_plan', { titulo: 'Editable', contexto: 'c', pasos: [def('e1'), def('e2', ['e1'])] });
      await espera(700);
      const rev = () => Object.fromEntries(api.vista().plan.pasos.map(p => [p.id, p.revision]));
      const edita = (e, n) => api.editarPlan({ plan: api.vista().plan.id, revisiones: rev(), ...e }, n);
      { // Marcar un paso como crítico desde el menú
        const libre = api.vista().plan.pasos.find(p => p.editable).id, pide = vscode.window.showInputBox;
        const marca = async v => { vscode.window.showInputBox = async () => v; await api.marcarPaso(libre); return de(libre).critico; };
        assert.equal(await marca(undefined), undefined, 'Escape no marca nada');
        assert.deepEqual(await marca('se pierde todo'), { motivo: 'se pierde todo' });
        assert.equal(await marca('no se pregunta al quitarla'), undefined);
        assert.deepEqual(await marca(''), { motivo: '' });
        await marca();
        vscode.window.showInputBox = pide;
        await usar('H2', 'esperar_avances'); // recoge los cambios
      }
      const datos = { titulo: 'E1 nuevo', descripcion: 'd', comprobacion: 'c', archivos: ['e1.ts'] };
      await edita({ tipo: 'modificar', id: 'e1', datos, depende_de: [] }, 1);
      assert.deepEqual([de('e1').titulo, de('e1').editable, api.vista().plan.ediciones.length], ['E1 nuevo', true, 1]);
      await edita({ tipo: 'modificar', id: 'e1', datos: { ...datos, titulo: '' }, depende_de: [] }, 2); // el fallo sale en el formulario
      await assert.rejects(edita({ tipo: 'adelantar', id: 'e1', a: 'e2' }), /ya no va justo después/);
      await edita({ tipo: 'anadir', datos: { ...datos, titulo: 'Mío', archivos: ['m.ts'] }, depende_de: ['e2'], antes_de: [] }, 3);
      assert.equal(de('mio').anadido, true);
      const cambio = () => api.vista().plan.cambioPlan;
      assert.deepEqual([cambio().que, cambio().rehacer, api.vista().plan.ultimoCambio], ['añadir «Mío»', false, undefined]);
      api.revertirCambio(api.vista().plan.id, cambio().cuando);
      assert.deepEqual([de('mio'), cambio().rehacer], [undefined, true]);
      api.revertirCambio(api.vista().plan.id, cambio().cuando);
      assert.ok(de('mio'), 'se puede rehacer');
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
      // Deshacer cuando el agente ya terminó y volver a aceptar: nadie lo recoge, y hay que decirlo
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
      vscode.window.showInformationMessage = async (m, ...b) => { vistos.push([m, b[0]]); return b[0] === 'Abrir ' + AGENTE.nombre ? b[0] : undefined; };
      await decide('s1', 'aceptar', { ejecutor: 'agente' });
      assert.equal(de('s1').sinAtender, false, 'un instante de margen');
      await espera(3300);
      assert.deepEqual([de('s1').sinAtender, api.lista()[0][1]], [true, `Falta que ${AGENTE.nombre} continúe`]);
      assert.equal(vistos.filter(x => /ya no está atendiendo/.test(x[0]) && x[1] === 'Abrir ' + AGENTE.nombre).length, 1);
      assert.match(await encargo(n0), /continuar_plan/);
      vscode.window.showInformationMessage = ii;
      assert.match(await usar('H3', 'continuar_plan'), /disponibles: s1/);
      assert.match(await usar('H3', 'solicitar_aprobacion', { id: 's1' }), /^APROBADO/);
      assert.deepEqual([de('s1').sinAtender, api.lista()[0][1]], [false, 'En desarrollo']);
      // Comprobación: la ejecuta la extensión, solo si el usuario aprobó ese comando
      fs.writeFileSync(path.join(raiz, 'bien.cjs'), "require('fs').appendFileSync('veces', 'x'); console.log('todo bien')");
      fs.writeFileSync(path.join(raiz, 'mal.cjs'), "console.log('esto falla'); process.exit(4)");
      fs.writeFileSync(path.join(raiz, 'lento.cjs'), 'setInterval(() => {}, 1000)');
      const git = (...x) => require('node:child_process').execFileSync('git', x, { cwd: raiz, stdio: 'pipe' }).toString();
      git('init', '-q', '-b', 'principal'); git('config', 'user.name', 'p'); git('config', 'user.email', 'p@p'); git('config', 'commit.gpgsign', 'false');
      git('add', 'bien.cjs'); git('commit', '-qm', 'inicio');
      await usar('H3', 'presentar_plan', { titulo: 'Comprobar', contexto: 'c', pasos: [{ ...def('c1'), comando: 'node bien.cjs' }, { ...def('c2'), comando: 'node mal.cjs' }, { ...def('c3'), comando: 'node bien.cjs' }, def('c4')] });
      const veces = () => fs.existsSync(path.join(raiz, 'veces')) ? fs.readFileSync(path.join(raiz, 'veces'), 'utf8').length : 0;
      const entregar = async (id, x) => {
        await decide(id, 'aceptar', { ejecutor: 'agente', ...x });
        await usar('H3', 'solicitar_aprobacion', { id });
        fs.writeFileSync(path.join(raiz, id + '.ts'), id);
        return { r: usar('H3', 'completar_paso', { id, resumen: 'r', resultado: 'pasa' }) };
      };
      // Sin haberlo visto en este equipo (así llegaría con un plan.json ajeno) no se ejecuta
      let e = await entregar('c1');
      await hasta(() => de('c1').estado === 'revision');
      assert.match(de('c1').prueba.salida, /no has aprobado este comando/);
      assert.equal(veces(), 0);
      await decide('c1', 'comprobar', { comando: 'node bien.cjs' });
      await hasta(() => de('c1').estado === 'hecho');
      assert.deepEqual([veces(), de('c1').prueba.estado, de('c1').prueba.salida], [1, 'bien', 'todo bien']);
      assert.match(await e.r, /terminó bien/);
      // Falla: va a revisión sin haberla pedido, y el error llega al agente
      e = await entregar('c2', { comando: 'node mal.cjs' });
      await hasta(() => de('c2').estado === 'revision');
      assert.deepEqual([de('c2').prueba.codigo, api.lista()[1][1]], [4, 'La comprobación no salió bien']);
      await decide('c2', 'corregir', { comentario: '' });
      assert.match(await e.r, /CORRECCIONES[^]*código 4[^]*esto falla/);
      // Reasignar o parar corta el comando en marcha
      await decide('c2', 'reasignar');
      e = await entregar('c2', { comando: 'node lento.cjs' });
      await hasta(() => de('c2').estado === 'comprobando');
      await espera(1200);
      api.pararPrueba();
      await hasta(() => de('c2').estado === 'revision');
      assert.equal(de('c2').prueba.estado, 'parada');
      await decide('c2', 'aprobar');
      await e.r;

      // Commit: solo los archivos del paso, y cancelar no aprueba nada
      const caja = vscode.window.showInputBox;
      let propuesta;
      vscode.window.showInputBox = async op => { propuesta = op; return undefined; };
      git('add', 'mal.cjs');
      e = await entregar('c3', { comando: '', manual: ['Verlo'], revisar: true });
      await hasta(() => de('c3').estado === 'revision');
      await hasta(() => de('c3').paraCommit);
      await api.commitPaso('c3', de('c3').revision, [0]);
      assert.deepEqual([propuesta.value, de('c3').estado], ['c3', 'revision']);
      assert.match(propuesta.title + propuesta.prompt, /principal[^]*1 archivo: c3\.ts[^]*No se sube nada/);
      vscode.window.showInputBox = async () => 'Paso c3 hecho';
      await api.commitPaso('c3', de('c3').revision, [0]);
      assert.deepEqual([de('c3').estado, de('c3').manual[0].bien, de('c3').paraCommit], ['hecho', true, false]);
      assert.equal(git('log', '-1', '--format=%h %s').trim(), de('c3').commit.hash + ' Paso c3 hecho');
      assert.deepEqual([git('show', '--name-only', '--format=', 'HEAD').trim(), git('diff', '--cached', '--name-only').trim()], ['c3.ts', 'mal.cjs']);
      await e.r;
      // Un paso ya hecho también se puede guardar después; el commit de otro no cuenta como suyo
      e = await entregar('c4', { comando: '' });
      await e.r;
      assert.deepEqual(de('c4').cambios.map(c => c.archivo), ['c4.ts']);
      vscode.window.showInputBox = caja;
      fs.writeFileSync(path.join(raiz, C + '/historial/roto.json'), '{');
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
      { name: AGENTE.paquete + '.vsix', browser_download_url: `https://github.com/${AGENTE.repo}/releases/download/v9.9.9/${AGENTE.paquete}.vsix`, digest }] })) : new Response(vsix);
    const instaladas = () => fs.readdirSync(process.env.PASOS_EXT).filter(f => f.startsWith('local.' + AGENTE.paquete));
    let respuesta = 'Omitir esta versión';
    vscode.window.showInformationMessage = async m => { mensajes.push(m); return /versión nueva/.test(m) ? respuesta : undefined; };
    api.buscarSiToca();
    await espera(300);
    api.buscarSiToca(); // hace menos de 6 horas: no vuelve a consultar
    await espera(300);
    assert.deepEqual([consultas, mensajes.length, instaladas().length], [1, 1, 0]);
    respuesta = 'Actualizar';
    await orden('actualizar');
    assert.deepEqual(errores, []);
    assert.match(mensajes.at(-1), /9\.9\.9 instalado/);
    assert.equal(instaladas().length, 1);
    globalThis.fetch = fetchReal;
    vscode.window.showInformationMessage = async (m, o, b) => b;

    { // Revisar instalación
      const malos = async () => (await api.puntosDe(raiz)).filter(p => p.estado === 'mal').map(p => p.arreglo ?? p.texto);
      const conf = COPILOT ? '.github/hooks/stepnod-copilot.json' : '.claude/settings.local.json', abs = f => path.join(raiz, f);
      globalThis.fetch = async () => Response.json({ tag_name: 'v0.0.1', html_url: '', assets: [] });
      const sano = await api.puntosDe(raiz);
      assert.deepEqual(await malos(), [], JSON.stringify(sano));
      for (const t of [/^Node\.js v/, /servidor del plan arranca/, /control bloquea/]) assert.ok(sano.some(p => p.estado === 'bien' && t.test(p.texto)), String(t));
      assert.ok(!api.informe(sano).toLowerCase().includes(raiz.toLowerCase()) && !/[a-z]:[\\/]/i.test(api.informe(sano)), 'el informe no identifica el proyecto');
      const elegir = vscode.window.showQuickPick, vistos = [];
      // Pulsa el arreglo pedido la primera vez y cierra la segunda
      const arregla = async cual => {
        let n = 0;
        vscode.window.showQuickPick = async (filas, o) => { vistos.push(o.title); return n++ ? undefined : filas.find(f => f.punto?.arreglo === cual); };
        await orden('revisar');
        vscode.window.showQuickPick = elegir;
        assert.equal(n, 2, 'vuelve a revisar');
      };
      // Configuración borrada a mano y programas cambiados
      if (COPILOT) fs.rmSync(abs(conf));
      else { const aj = leer(conf); aj.hooks.PreToolUse.length = 1; aj.disabledMcpjsonServers = ['pasos', 'ajeno']; fs.writeFileSync(abs(conf), JSON.stringify(aj)); }
      const m = leer('.mcp.json'); delete m.mcpServers[AGENTE.servidor]; fs.writeFileSync(abs('.mcp.json'), JSON.stringify(m));
      fs.writeFileSync(abs(C + '/bin/hook.cjs'), '');
      assert.deepEqual(await malos(), ['conectar', 'conectar']);
      await arregla('conectar');
      assert.deepEqual([await malos(), vistos], [[], [AGENTE.producto + ': 2 problemas', AGENTE.producto + ': todo lo necesario funciona']]);
      assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro', AGENTE.servidor]);
      if (!COPILOT) assert.deepEqual([leer(conf).hooks.PreToolUse.length, leer(conf).disabledMcpjsonServers], [2, ['ajeno']], 'conserva lo ajeno');
      // JSON roto: se dice, y nada más falla
      const bueno = fs.readFileSync(abs('.mcp.json'));
      fs.writeFileSync(abs('.mcp.json'), '{');
      assert.deepEqual(await malos(), ['.mcp.json no contiene JSON válido. Corrígelo y vuelve a intentarlo.']);
      fs.writeFileSync(abs('.mcp.json'), bueno);
      // Restos de la versión provisional
      const conRestos = leer('.mcp.json'); conRestos.mcpServers['pasos-copilot'] = { command: 'node' };
      fs.writeFileSync(abs('.mcp.json'), JSON.stringify(conRestos));
      fs.mkdirSync(abs('.pasos-copilot/bin'), { recursive: true }); fs.writeFileSync(abs('.pasos-copilot/bin/hook.cjs'), '');
      fs.mkdirSync(abs('.github/hooks'), { recursive: true }); fs.writeFileSync(abs('.github/hooks/pasos-copilot.json'), '{}');
      assert.deepEqual(await malos(), ['quitarRestos']);
      const w = vscode.window.showWarningMessage, detalle = [];
      vscode.window.showWarningMessage = async (t, o) => { detalle.push(o.detail); };
      vscode.window.showQuickPick = async filas => filas.find(f => f.punto?.arreglo === 'quitarRestos');
      await orden('revisar');
      assert.match(detalle[0], /papelera[^]*\.pasos-copilot[^]*\.mcp\.json/);
      assert.ok(fs.existsSync(abs('.pasos-copilot')), 'cancelar no quita nada');
      vscode.window.showWarningMessage = async () => 'Quitar';
      await arregla('quitarRestos');
      vscode.window.showWarningMessage = w;
      assert.deepEqual([await malos(), fs.existsSync(abs('.pasos-copilot')), fs.existsSync(abs('.github/hooks/pasos-copilot.json')), Object.keys(leer('.mcp.json').mcpServers)], [[], false, false, ['otro', AGENTE.servidor]]);
      if (!COPILOT) { try { fs.rmdirSync(abs('.github/hooks')); fs.rmdirSync(abs('.github')); } catch { /* no estaba vacía */ } }
      // La otra versión, y el control en pausa
      const otra = COPILOT ? '.pasos' : '.stepnod-copilot';
      fs.mkdirSync(abs(otra + '/bin'), { recursive: true }); fs.writeFileSync(abs(otra + '/bin/hook.cjs'), '');
      assert.match((await malos())[0], /también tiene activado/);
      fs.rmSync(abs(otra), { recursive: true });
      await orden('pausa');
      assert.ok((await api.puntosDe(raiz)).some(p => p.arreglo === 'reanudar'));
      await arregla('reanudar');
      assert.equal(api.vista().pausa, false);
      if (!COPILOT) {
        const aj = leer(conf); fs.writeFileSync(abs(conf), JSON.stringify({ ...aj, disableAllHooks: true }));
        assert.match((await malos())[0], /hooks de Claude Code están apagados/);
        fs.writeFileSync(abs(conf), JSON.stringify(aj));
      }
      globalThis.fetch = fetchReal;
    }

    { // Plan escrito por el usuario
      const w = vscode.window.showWarningMessage, dichos = [], contesta = x => { vscode.window.showWarningMessage = async (t, o) => { dichos.push(t + ' ' + o.detail); return x; }; };
      const antes = api.vista().plan?.id, escrito = { titulo: 'A mano', contexto: '', pasos: 'Primero\nSegundo', seguidos: true };
      await orden('crear');
      assert.equal(api.panelAbierto(), true);
      if (antes) {
        contesta(undefined);
        const sinTerminar = api.vista().plan.pasos.some(p => p.estado !== 'hecho' && p.estado !== 'omitido');
        if (sinTerminar) { await api.crearPlan(escrito, 1); assert.equal(api.vista().plan.id, antes, 'cancelar no cambia el plan'); assert.match(dichos[0], /Sustituir[^]*historial/); }
      }
      contesta('Sustituir');
      await api.crearPlan(escrito, 2);
      assert.deepEqual(api.vista().plan.pasos.map(p => [p.titulo, p.sinCompletar]), [['Primero', true], ['Segundo', true]]);
      assert.equal(api.vista().plan.atendido, false);
      assert.deepEqual(api.lista(), [['Primero', 'Sin completar'], ['Segundo', 'Bloqueado']]);
      dichos.length = 0; contesta(undefined);
      await orden('archivar');
      assert.match(dichos[0], /Archivar "A mano"/);
      assert.equal(api.vista().plan.titulo, 'A mano');
      contesta('Archivar');
      await orden('archivar');
      assert.equal(api.vista().plan, undefined);
      assert.equal(api.planes()[0][1], 'A mano');
      vscode.window.showWarningMessage = w;
    }

    { // Partir de una SPEC
      const e0 = vscode.window.showErrorMessage, q0 = vscode.window.showQuickPick, i0 = vscode.window.showInformationMessage, w0 = vscode.window.showWarningMessage, fallos = [];
      const uri = f => vscode.Uri.file(path.join(raiz, f)), ultimo = async f => { const n = abiertas.length; await f(); return encargo(n); };
      vscode.window.showErrorMessage = async m => { fallos.push(m); };
      vscode.window.showInformationMessage = async () => undefined;
      vscode.window.showWarningMessage = async (m, o, b) => b;
      await orden('adjuntarSpec', uri('docs/a.md'));
      assert.match(fallos.pop(), /todavía no hay ningún plan/);
      vscode.window.showQuickPick = async filas => { throw new Error('no debe preguntar: ' + filas); };
      await orden('desdeSpec');
      assert.match(fallos.pop(), /no tiene ningún archivo Markdown/);
      fs.mkdirSync(path.join(raiz, 'docs')); fs.mkdirSync(path.join(raiz, 'node_modules/x'), { recursive: true });
      for (const f of ['docs/a.md', 'docs/spec-pedidos.md', 'node_modules/x/README.md', 'nota.txt']) fs.writeFileSync(path.join(raiz, f), '# ' + f);
      // Desde el explorador, sin preguntar
      assert.match(await ultimo(() => orden('desdeSpec', uri('docs/a.md'))), /SPEC "docs\/a\.md"[^]*presentar_plan/);
      await orden('desdeSpec', uri('nota.txt'));
      assert.match(fallos.pop(), /debe ser un archivo Markdown/);
      // Desde la paleta: solo los del proyecto, con las SPEC delante
      let ofrecidas;
      vscode.window.showQuickPick = async filas => { ofrecidas = filas; return filas[0]; };
      assert.match(await ultimo(() => orden('desdeSpec')), /SPEC "docs\/spec-pedidos\.md"/);
      assert.deepEqual(ofrecidas, ['docs/spec-pedidos.md', 'docs/a.md']);
      vscode.window.showQuickPick = async () => undefined;
      const n = abiertas.length;
      await orden('desdeSpec');
      assert.equal(abiertas.length, n, 'cancelar no abre nada');
      // Con cambios sin guardar, el agente leería otra cosa
      const ed = await vscode.window.showTextDocument(uri('docs/a.md'));
      await ed.edit(e => e.insert(new vscode.Position(0, 0), 'x'));
      await orden('desdeSpec', uri('docs/a.md'));
      assert.match(fallos.pop(), /sin guardar en a\.md/);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      // Adjuntarla, abrirla y quitarla
      await api.crearPlan({ titulo: 'Mío', contexto: '', pasos: 'Uno\nDos', seguidos: true }, 3);
      await orden('desdeSpec', uri('docs/a.md'));
      assert.match(fallos.pop(), /lo has creado tú y no está terminado/);
      await orden('adjuntarSpec', uri('docs/a.md'));
      assert.deepEqual([api.vista().plan.spec, api.vista().plan.specExiste], ['docs/a.md', true]);
      await api.verSpec();
      assert.match(vscode.window.activeTextEditor.document.fileName, /a\.md$/);
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      { // Sus requisitos, y qué pasa si cambia
        const id = api.vista().plan.id, escribir = t => fs.writeFileSync(path.join(raiz, 'docs/a.md'), t);
        assert.equal(api.vista().plan.cambioSpec, undefined);
        escribir('# a\n\n### R1. Uno\n\nx\n');
        const { clave, nuevos } = api.vista().plan.cambioSpec;
        assert.deepEqual(nuevos, ['R1']);
        await api.decidirCambioSpec(id, clave, false);
        assert.deepEqual([api.vista().plan.cambioSpec, api.vista().plan.cobertura.map(r => r.estado)], [undefined, ['sin_cubrir']]);
        api.decidirRequisito(id, 'R1', true);
        assert.equal(api.vista().plan.cobertura[0].estado, 'fuera');
        await api.verSpec('R1');
        assert.equal(vscode.window.activeTextEditor.selection.start.line, 2);
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        // Nadie atiende el plan: al avisar se abre una conversación que lo continúe
        escribir('# a\n\n### R1. Uno\n\ny\n');
        assert.match(await ultimo(() => api.decidirCambioSpec(id, api.vista().plan.cambioSpec.clave, true)), /contin/i);
        assert.equal(api.vista().plan.cambioSpec, undefined);
        await assert.rejects(api.decidirCambioSpec(id, clave, true), /otra vez/);
      }
      fs.rmSync(path.join(raiz, 'docs/a.md'));
      assert.equal(api.vista().plan.specExiste, false);
      await assert.rejects(api.verSpec(), /ya no está/);
      await orden('quitarSpec');
      assert.equal(api.vista().plan.spec, undefined);
      await orden('quitarSpec');
      assert.match(fallos.pop(), /no tiene ninguna SPEC/);
      await orden('archivar');
      assert.deepEqual(fallos, []);
      Object.assign(vscode.window, { showErrorMessage: e0, showQuickPick: q0, showInformationMessage: i0, showWarningMessage: w0 });
    }

    await orden('pausa');
    assert.equal(api.vista().pausa, true);
    await orden('desactivar');
    assert.ok((await api.puntosDe(raiz)).some(p => p.arreglo === 'activar'));
    assert.equal(fs.existsSync(path.join(raiz, '.github')), false, 'no deja carpetas vacías');
    assert.deepEqual([leer('.claude/settings.local.json').hooks.PreToolUse.length, leer('.claude/settings.local.json').permissions.allow], [1, ['Bash(ls)']]);
    assert.deepEqual(Object.keys(leer('.mcp.json').mcpServers), ['otro']);
    assert.equal(fs.existsSync(path.join(raiz, C)), false);
    [vscode.window.showInformationMessage, vscode.window.showWarningMessage] = original;
    fs.writeFileSync(res, 'OK');
  } catch (e) { fs.writeFileSync(res, String(e.stack)); throw e; }
};
