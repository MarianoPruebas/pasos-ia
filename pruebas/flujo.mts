// Prueba los servidores MCP (uno por sesión) y el hook reales en un proyecto temporal.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { AGENTE } from '#agente/agente';
import { diferencias } from '../src/diferencias.ts';
import { exportar } from '../src/exportar.ts';
import { anotarPrueba, anunciado, atendido, guardarPlan, ordenar, leerPlan, reiniciar, sesionDelPaso, sinRecoger } from '../src/nucleo.ts';
import { deshacerCambio, editar, verUltimoCambio } from '../src/edicion.ts';
import { archivarActual, crearManual, leerPasos } from '../src/manual.ts';
import { leerHistorial } from '../src/historial.ts';
import { archivoSpec, cambiosSpec, cobertura, dejarFuera, encargoSpec, leerRequisitos, ponerSpec, resolverCambioSpec, rutaSpec } from '../src/spec.ts';
import { proponer, resolverPropuesta, verPropuesta } from '../src/propuesta.ts';

const dist = path.join(import.meta.dirname, '..', 'salida', AGENTE.paquete, 'dist');
const COPILOT = AGENTE.nombre === 'Copilot';
/** Argumentos de una edición, con el nombre que les da cada agente. */
const edita = (archivo: string) => ({ [COPILOT ? 'path' : 'file_path']: archivo });
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pasos ñ '));
const bin = path.join(raiz, AGENTE.carpeta, 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(raiz, 'package.json'), '{"type":"module"}');
for (const f of ['servidor.cjs', 'hook.cjs']) fs.copyFileSync(path.join(dist, f), path.join(bin, f));

const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
const plan = () => leerPlan(raiz)!;
const paso = (id: string) => plan().pasos.find(p => p.id === id)!;
/** Espera a que el paso llegue a ese estado: con el equipo cargado, un tiempo fijo no basta. */
const enEstado = async (id: string, estado: string) => {
  for (let i = 0; i < 150 && paso(id).estado !== estado; i++) await espera(100);
  assert.equal(paso(id).estado, estado);
};
/** Espera a que el agente esté pidiendo la aprobación de ese paso. */
const enEspera = async (id: string) => {
  for (let i = 0; i < 150 && !paso(id).esperando; i++) await espera(100);
  assert.equal(paso(id).esperando, true);
};
const reabrir = (id: string) => { const p = plan(); reiniciar(p.pasos.find(x => x.id === id)!); guardarPlan(raiz, p); };
const orden = (id: string, accion: string, x = {}) => ordenar(raiz, { plan: plan().id, id, revision: paso(id).revision, accion, ...x } as any);
const def = (id: string, depende_de: string[] = [], archivos: string[] = []) => ({ id, titulo: id, descripcion: 'desc ' + id, comprobacion: 'prueba ' + id, archivos, depende_de: depende_de.map(d => ({ id: d, motivo: 'usa ' + d })) });

const hookCrudo = (entrada: string) => new Promise<{ codigo: number | null; s: string }>(ok => {
  const h = spawn('node', [path.join(bin, 'hook.cjs')]);
  let s = '';
  h.stdout.on('data', d => { s += d; });
  h.on('close', codigo => ok({ codigo, s }));
  h.stdin.end(entrada);
});
const hook = async (session_id: string, tool_name: string, tool_input: object) => {
  const { codigo, s } = await hookCrudo(JSON.stringify({ session_id, tool_name, tool_input, cwd: raiz }));
  assert.equal(codigo, 0);
  return s ? JSON.parse(s).hookSpecificOutput : undefined;
};

const servidores: ReturnType<typeof spawn>[] = [];
function sesion(id: string) {
  const srv = spawn('node', [path.join(bin, 'servidor.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
  servidores.push(srv);
  const pend = new Map<number, (m: any) => void>();
  let n = 0;
  readline.createInterface({ input: srv.stdout! }).on('line', l => { const m = JSON.parse(l); pend.get(m.id)?.(m); });
  const mandar = (m: object) => srv.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const rpc = (method: string, params?: object) => new Promise<any>(ok => { pend.set(++n, ok); mandar({ id: n, method, params }); });
  const llamar = async (name: string, args: object = {}) => {
    const h = await hook(id, AGENTE.herramienta(name), { ...args, _sesion: 'falsa' });
    const r = (await rpc('tools/call', { name, arguments: h.updatedInput })).result;
    return { t: r.content[0].text as string, e: r.isError as boolean };
  };
  return {
    rpc, cancelar: () => mandar({ method: 'notifications/cancelled', params: { requestId: n } }),
    /** Como el agente: pasa por el hook y llama con los argumentos que este devuelve. */
    usar: async (name: string, args: any = {}): Promise<{ t: string; e: boolean }> => {
      if (name === 'presentar_plan' && args.pasos?.length === 1 && !('motivo_un_paso' in args)) {
        await llamar(name, args);
        args = { ...args, motivo_un_paso: 'es pequeño' };
      }
      return llamar(name, args);
    },
    llamar,
    puede: async (tool = 'Edit', input: object = edita(path.join(raiz, 'src/a.ts'))) => {
      // Aquí solo importa si la sesión tiene un paso; los archivos no anunciados se prueban aparte.
      const h = await hook(id, tool, input);
      return h?.permissionDecision !== 'deny' || /no está entre los archivos/.test(h.permissionDecisionReason);
    },
    motivo: async (archivo: string) => (await hook(id, 'Write', edita(path.join(raiz, archivo))))?.permissionDecisionReason as string | undefined,
  };
}

try {
  const A = sesion('A'), B = sesion('B');
  assert.equal((await A.rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  if (!COPILOT) {
    const { instructions } = (await A.rpc('initialize')).result;
    assert.ok(instructions.length < 4096, `Claude Code cortaría las instrucciones: ${instructions.length}`);
    assert.match(instructions, /llama a presentar_plan/);
  } else {
  const inicio = JSON.parse((await hookCrudo(JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'A', cwd: raiz }))).s);
  assert.match(inicio.additionalContext, /llama a presentar_plan/);
  }
  assert.equal((await A.rpc('tools/list')).result.tools.length, 13);

  if (COPILOT) { // Los modelos que editan con parches no dan "path"
  const parche = (...l: string[]) => hook('A', 'Edit', ['*** Begin Patch', ...l, '+x', '*** End Patch'].join('\n') as any);
  assert.match((await parche('*** Add File: x.ts')).permissionDecisionReason, /ningún paso aprobado/);
  assert.match((await parche('*** Update File: a.ts', '*** Move to: .stepnod-copilot/plan.json')).permissionDecisionReason, /solo lo cambia el usuario/);
  assert.match((await parche('*** Update File: .github\\copilot\\settings.json')).permissionDecisionReason, /solo lo cambia el usuario/);
  assert.equal(await parche('*** Add File: ' + path.join(os.tmpdir(), 'x')), undefined, 'fuera del proyecto');
  assert.match((await hook('A', 'Edit', {})).permissionDecisionReason, /qué archivo/);
  assert.match((await hook('A', 'create_file', { filePath: 'a' })).permissionDecisionReason, /modo "Local"/);
  }

  // Sin plan
  assert.deepEqual(await Promise.all([A.puede(), A.puede('Bash', { command: 'ls' }), A.puede('Write', edita(path.join(os.tmpdir(), 'x')))]), [false, false, true]);
  assert.equal((await hookCrudo('no es json')).codigo, 2);
  const mal = async (pasos: object[]) => (await A.usar('presentar_plan', { titulo: 't', contexto: 'c', pasos })).t;
  assert.match(await mal([def('a', ['b']), def('b', ['a'])]), /ciclo/);
  assert.match(await mal([def('a', ['z'])]), /no existe/);
  assert.match(await mal([def('a'), def('a')]), /repetidos/);
  assert.match(await mal([def('a&b')]), /solo puede tener/);

  assert.match(await mal([{ ...def('a'), comprobacion: ' ' }]), /comprobacion/);
  assert.match(await mal([def('a'), { ...def('b'), depende_de: ['a'] }]), /id, motivo/);
  assert.match(await mal([def('a'), { ...def('b'), depende_de: [{ id: 'a' }] }]), /motivo/);
  // Mismo archivo escrito de tres formas, sin orden entre los pasos
  assert.match(await mal([def('a', [], ['src/x.ts']), def('b', [], ['./src/X.ts']), def('c', [], ['src\\x.ts'])]), /"a" y "b"[^]*"a" y "c"[^]*"b" y "c"/);
  assert.equal(leerPlan(raiz), undefined, 'un plan rechazado no se guarda');

  // Los criterios van también en la herramienta. 1024: lo máximo que admiten algunos modelos.
  const { tools } = (await A.rpc('tools/list')).result, deCrear = tools.find((t: any) => t.name === 'presentar_plan').description;
  assert.match(deCrear, /varios pasos[^]*buscaminas/);
  for (const t of tools) assert.ok(t.description.length <= 1024, t.name + ': ' + t.description.length);
  // Un solo paso: se devuelve siempre la primera vez, aunque ya traiga el motivo, y después lo exige
  {
    const S = sesion('S1'), uno = { titulo: 'buscaminas', contexto: 'c', pasos: [def('todo')] }, motivo_un_paso = 'solo cambia un color';
    assert.match((await S.llamar('presentar_plan', { ...uno, motivo_un_paso })).t, /NO se ha mostrado[^]*Divídelo/);
    assert.equal((await S.llamar('presentar_plan', uno)).e, true, 'sin motivo sigue sin valer');
    assert.equal((await S.llamar('presentar_plan', { ...uno, motivo_un_paso: ' ' })).e, true);
    assert.equal(leerPlan(raiz), undefined);
    assert.equal((await S.llamar('presentar_plan', { ...uno, motivo_un_paso })).e, false);
    assert.equal(plan().unPaso, motivo_un_paso);
    assert.match(exportar(plan()), /Por qué es un solo paso:\*\* solo cambia un color/);
    orden('todo', 'cambios', { comentario: 'divídelo' });
    assert.match((await S.llamar('solicitar_aprobacion', { id: 'todo' })).t, /CAMBIOS PEDIDOS[^]*divídelo[^]*presentar_plan/);
    assert.equal((await S.llamar('presentar_plan', { ...uno, pasos: [def('p1'), def('p2', ['p1'])] })).e, false, 'dividido, entra a la primera');
    assert.equal(plan().unPaso, undefined);
    assert.equal((await S.llamar('presentar_plan', { ...uno, motivo_un_paso })).e, true, 'otro plan de un paso se vuelve a pensar');
    fs.rmSync(path.join(raiz, AGENTE.carpeta, 'plan.json'));
  }
  // Con orden, aunque sea indirecto, sí se permite
  assert.match(await mal([def('a', [], ['x.ts']), def('b', ['a']), def('c', ['b'], ['x.ts'])]), /Plan mostrado/);

  const nuevo = await A.usar('presentar_plan', { titulo: 't', contexto: 'usa sqlite', pasos: [
    def('a'), def('b', ['a'], ['b.ts']), def('c', ['a'], ['c.ts']), def('d', ['a']), def('e', ['b', 'c', 'd']), def('f', ['e'])] });
  assert.equal(nuevo.e, false);
  assert.equal(plan().autor, 'A', 'el hook impone la sesión real');
  assert.match((await A.usar('solicitar_aprobacion', { id: 'b' })).t, /Antes deben terminar: a/);
  assert.equal(orden('b', 'aceptar', { ejecutor: 'agente' }), false, 'un paso bloqueado no se acepta');

  // Al revisar se aplican las mismas reglas, y un rechazo no cambia nada
  assert.match((await A.usar('revisar_paso', { id: 'c', archivos: ['b.ts'] })).t, /"b" y "c" tocan b\.ts/);
  assert.match((await A.usar('revisar_paso', { id: 'a', depende_de: [{ id: 'f', motivo: 'm' }] })).t, /ciclo/);
  assert.deepEqual([paso('c').archivos, paso('a').depende_de, paso('c').motivos], [['c.ts'], [], { a: 'usa a' }]);

  // Cambios, revisión y aceptación por este agente
  let r = A.usar('solicitar_aprobacion', { id: 'a' });
  await espera(600);
  assert.equal(paso('a').esperando, true);
  assert.equal(await A.puede(), false);
  assert.equal(orden('a', 'cambios', { comentario: 'más simple' }), true);
  assert.match((await r).t, /más simple/);
  await A.usar('revisar_paso', { id: 'a', descripcion: 'simple' });
  assert.equal(ordenar(raiz, { plan: plan().id, id: 'a', revision: 1, accion: 'aceptar', ejecutor: 'agente' }), false, 'revisión antigua');
  // Cancelar no debe aprobar nada después
  void A.usar('solicitar_aprobacion', { id: 'a' });
  await espera(600);
  A.cancelar();
  await espera(600);
  assert.equal(paso('a').esperando, false);
  orden('a', 'aceptar', { ejecutor: 'agente' });
  await espera(400);
  assert.equal(paso('a').estado, 'aceptado');
  assert.equal(await A.puede(), false, 'aceptado pero aún sin empezar');
  assert.match((await A.usar('solicitar_aprobacion', { id: 'a' })).t, /^APROBADO[^]*prueba a/);
  assert.deepEqual(await Promise.all([A.puede(), B.puede(), A.puede('Bash', { command: 'npm test' }), A.puede('Bash', { command: `echo > ${AGENTE.carpeta}/pausa` }),
    A.puede('Edit', edita(path.join(raiz, AGENTE.carpeta + '/plan.json'))), A.puede('Edit', edita(path.join(raiz, AGENTE.control[0])))]),
  [true, false, true, false, false, false]);
  assert.equal((await B.usar('completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' })).e, true, 'otra sesión no completa mi paso');
  await A.usar('completar_paso', { id: 'a', resumen: 'hecho a', resultado: 'pasa' });

  // b: otra sesión. c: el usuario solo. d: el usuario con guía. Todos a la vez.
  r = A.usar('solicitar_aprobacion', { id: 'b' });
  await espera(500);
  orden('b', 'aceptar', { ejecutor: 'sesion' });
  assert.match((await r).t, /^DELEGADO[^]*c, d/);
  assert.match((await A.usar('tomar_paso', { id: 'b' })).t, /otra sesión, no esta/);
  const enc = (await B.usar('tomar_paso', { id: 'b' })).t;
  for (const x of [/usa sqlite/, /desc b/, /hecho a/, /prueba b/, /usa a/]) assert.match(enc, x);
  assert.deepEqual(await Promise.all([A.puede(), B.puede()]), [false, true]);

  orden('c', 'aceptar', { ejecutor: 'humano' });
  assert.match((await A.usar('solicitar_aprobacion', { id: 'c' })).t, /^LO HACE EL USUARIO/);
  assert.equal((await A.usar('completar_paso', { id: 'c', resumen: 'r', resultado: 'pasa' })).e, true, 'el agente no completa el paso del usuario');
  assert.match((await A.usar('presentar_plan', { titulo: 't', contexto: 'c', pasos: [def('x')] })).t, /No se puede reemplazar/);

  orden('d', 'aceptar', { ejecutor: 'guia' });
  assert.match((await A.usar('solicitar_aprobacion', { id: 'd' })).t, /^GUÍA PEDIDA/);
  assert.equal(orden('d', 'terminar', { comentario: '' }), false, 'aún no hay guía');
  assert.equal(await A.puede(), false, 'preparar la guía no da permiso para editar');
  const codigo = '  const x = 1;\n\n';
  assert.match((await A.usar('entregar_guia', { id: 'd', guia: '1. Haz', fragmentos: [{ archivo: 'd.ts', descripcion: 'nuevo', codigo }] })).t, /esperar_avances/);
  assert.equal(paso('d').guia!.fragmentos[0].codigo, codigo);

  // A espera hasta que todos terminan; dos terminan a la vez sin pisarse.
  let libre = false;
  r = A.usar('esperar_avances').then(x => { libre = true; return x; });
  await espera(500);
  orden('d', 'terminar', { comentario: '' });
  await espera(500);
  assert.equal(libre, false);
  const fin = B.usar('completar_paso', { id: 'b', resumen: 'hecho b', resultado: 'pasa' });
  orden('c', 'terminar', { comentario: 'usé zod' });
  assert.match((await fin).t, /termina aquí/);
  const av = (await r).t;
  for (const x of [/disponibles: e/, /usé zod/, /hecho b/]) assert.match(av, x);
  assert.equal(await B.puede(), false, 'la sesión delegada vuelve a quedar bloqueada');

  // Reasignar retira el permiso al momento
  orden('e', 'aceptar', { ejecutor: 'sesion' });
  await B.usar('tomar_paso', { id: 'e' });
  assert.equal(await B.puede(), true);
  assert.equal(orden('e', 'reasignar'), true);
  assert.equal(await B.puede(), false);
  assert.match((await B.usar('completar_paso', { id: 'e', resumen: 'r', resultado: 'pasa' })).t, /reasignado/);
  orden('e', 'omitir');
  assert.match((await A.usar('solicitar_aprobacion', { id: 'e' })).t, /^OMITIDO/);

  // Muchas escrituras simultáneas desde varios procesos: no se pierde ninguna.
  const rev = paso('f').revision;
  await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? A : B).rpc('tools/call', { name: 'revisar_paso', arguments: { id: 'f' } })));
  assert.equal(paso('f').revision, rev + 40);
  orden('f', 'omitir');
  assert.match((await A.usar('esperar_avances')).t, /plan ha terminado/);

  // Un plan de la versión 0.1, sin los campos nuevos, sigue funcionando.
  const viejo = plan();
  delete viejo.autor;
  for (const p of viejo.pasos) { delete p.motivos; delete p.comprobacion; }
  Object.assign(viejo.pasos[0], { estado: 'en_desarrollo', ejecutor: undefined, sesion: undefined });
  fs.writeFileSync(path.join(raiz, AGENTE.carpeta, 'plan.json'), JSON.stringify(viejo));
  assert.equal(await A.puede(), true);
  assert.equal((await A.usar('completar_paso', { id: 'a', resumen: 'r', resultado: 'pasa' })).e, false);
  fs.writeFileSync(path.join(raiz, AGENTE.carpeta, 'pausa'), '');
  assert.equal(await A.puede(), true);
  fs.rmSync(path.join(raiz, AGENTE.carpeta, 'pausa'));

  // Cómo se anuncian los archivos
  const an = (a: string, f: string) => anunciado(raiz, { archivos: [a] } as any, path.join(raiz, f));
  fs.mkdirSync(path.join(raiz, 'carpeta'));
  assert.deepEqual([an('./src/A.ts', 'src/a.ts'), an('src\\a.ts', 'src/a.ts'), an('src/', 'src/x/y.ts'), an('carpeta', 'carpeta/x'), an('src/*.ts', 'src/a.ts'), an('src/**/*.ts', 'src/a.ts'), an('src/**', 'src/x/a.ts')], Array(7).fill(true));
  assert.deepEqual([an('src/a.ts', 'src/a.tsx'), an('src', 'src2/a.ts'), an('src/*.ts', 'src/x/a.ts'), an('src/*.ts', 'src/aXts'), an('a(b).ts', 'ab.ts')], Array(5).fill(false));

  // Indicaciones, permiso para más archivos, revisión y correcciones, en un proyecto con Git
  const git = (...x: string[]) => execFileSync('git', ['-c', 'user.name=p', '-c', 'user.email=p@p', '-c', 'core.autocrlf=false', ...x], { cwd: raiz, stdio: 'pipe' });
  const f = (n: string) => path.join(raiz, n);
  fs.writeFileSync(f('uno.txt'), 'uno\n'); fs.writeFileSync(f('orden.txt'), 'original\n'); fs.writeFileSync(f('sucio.txt'), 'a\n'); fs.writeFileSync(f('borrame.txt'), 'x\n');
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'i');
  fs.writeFileSync(f('sucio.txt'), 'ya cambiado\n');
  await A.usar('presentar_plan', { titulo: 't', contexto: 'c', pasos: [def('uno', [], ['uno.txt', 'nuevo.txt', 'igual.txt']), def('dos', ['uno'], ['dos.txt'])] });
  orden('uno', 'aceptar', { ejecutor: 'agente', revisar: true, indicaciones: ' usa zod ' });
  assert.match((await A.usar('solicitar_aprobacion', { id: 'uno' })).t, /^APROBADO[^]*INDICACIONES[^]*usa zod/);
  assert.equal(await A.motivo('uno.txt'), undefined);
  assert.match((await A.motivo('extra.txt'))!, /"extra\.txt" no está entre los archivos[^]*pedir_archivos/);
  assert.match((await A.usar('pedir_archivos', { id: 'uno', archivos: ['../x'], motivo: 'm' })).t, /no es un archivo de este proyecto/);
  assert.equal((await B.usar('pedir_archivos', { id: 'uno', archivos: ['x'], motivo: 'm' })).e, true);
  r = A.usar('pedir_archivos', { id: 'uno', archivos: ['extra.txt', 'uno.txt'], motivo: 'hace falta' });
  await espera(500);
  assert.deepEqual(paso('uno').peticion, { archivos: ['extra.txt'], motivo: 'hace falta' });
  orden('uno', 'denegar', { comentario: 'usa otro' });
  assert.match((await r).t, /^NO PERMITIDO[^]*usa otro/);
  assert.ok(await A.motivo('extra.txt'));
  r = A.usar('pedir_archivos', { id: 'uno', archivos: ['extra.txt'], motivo: 'de verdad' });
  await espera(500);
  orden('uno', 'permitir');
  assert.match((await r).t, /^PERMITIDO/);
  assert.equal(await A.motivo('extra.txt'), undefined);

  fs.writeFileSync(f('uno.txt'), 'uno cambiado\n'); fs.writeFileSync(f('nuevo.txt'), 'n\n'); fs.writeFileSync(f('extra.txt'), 'e\n');
  // Con un comando: el hook no lo ve, pero Git sí.
  fs.writeFileSync(f('orden.txt'), 'por comando\n'); fs.writeFileSync(f('sucio.txt'), 'otra vez, más largo\n'); fs.rmSync(f('borrame.txt'));
  r = A.usar('completar_paso', { id: 'uno', resumen: 'r1', resultado: '3 pruebas pasan' });
  await espera(1500);
  assert.equal(paso('uno').estado, 'revision');
  assert.deepEqual(paso('uno').cambios!.map(c => [c.archivo, c.tipo, c.anunciado, c.visible]), [
    ['borrame.txt', 'borrado', false, true], ['orden.txt', 'modificado', false, true], ['sucio.txt', 'modificado', false, false],
    ['extra.txt', 'nuevo', true, true], ['nuevo.txt', 'nuevo', true, true], ['uno.txt', 'modificado', true, true]]);
  assert.equal(await A.puede(), false, 'en revisión no se edita');
  assert.equal(orden('dos', 'aceptar', { ejecutor: 'agente' }), false, 'lo que depende espera a la revisión');
  assert.match((await A.usar('esperar_avances')).t, /"uno" está entregado/);
  assert.equal(orden('uno', 'corregir', { comentario: ' ' }), false);
  orden('uno', 'corregir', { comentario: 'falta el caso vacío' });
  assert.match((await r).t, /^CORRECCIONES[^]*caso vacío/);
  assert.equal(await A.motivo('uno.txt'), undefined);
  fs.writeFileSync(f('uno.txt'), 'uno\n'); // vuelve a como estaba: deja de contar como cambio
  r = A.usar('completar_paso', { id: 'uno', resumen: 'r2', resultado: 'pasa' });
  await espera(1500);
  // Se interrumpe la espera, se piden correcciones y la siguiente llamada las entrega sin dar el paso por terminado.
  A.cancelar();
  await espera(500);
  assert.deepEqual([paso('uno').estado, paso('uno').ronda, paso('uno').cambios!.some(c => c.archivo === 'uno.txt')], ['revision', 2, false]);
  orden('uno', 'corregir', { comentario: 'otra cosa' });
  assert.match((await A.usar('completar_paso', { id: 'uno', resumen: 'r2', resultado: 'pasa' })).t, /^CORRECCIONES[^]*otra cosa/);
  r = A.usar('completar_paso', { id: 'uno', resumen: 'r3', resultado: 'pasa' });
  await espera(1500);
  orden('uno', 'aprobar');
  assert.match((await r).t, /por bueno[^]*disponibles: dos/);
  assert.equal((await A.usar('completar_paso', { id: 'dos', resumen: 'r' })).e, true);

  // Sin revisión, el paso de otra sesión se cierra solo
  orden('dos', 'aceptar', { ejecutor: 'sesion', revisar: false, indicaciones: 'corto' });
  assert.match((await B.usar('tomar_paso', { id: 'dos' })).t, /INDICACIONES[^]*corto/);
  assert.equal((await B.usar('completar_paso', { id: 'dos', resumen: 'r' })).e, true, 'falta el resultado de la comprobación');
  assert.match((await B.usar('completar_paso', { id: 'dos', resumen: 'r', resultado: 'x' })).t, /^Paso completado[^]*termina aquí/);
  assert.deepEqual(paso('dos').cambios, [], 'lo que cambió otro paso no se le atribuye');
  await A.usar('presentar_plan', { titulo: 't', contexto: 'c', pasos: [def('z')] });
  // El plan anterior pasa al historial con sus copias.
  assert.equal(fs.readdirSync(path.join(raiz, AGENTE.carpeta, 'copias')).length, 2);
  assert.match((await B.usar('continuar_plan', {})).t, /# Plan: t[^]*z \(pendiente\)[^]*disponibles: z/);

  // Reglas del proyecto: hay que conocerlas antes de presentar un plan, y el agente no las cambia
  const plan1 = { titulo: 'con reglas', contexto: 'c', pasos: [{ ...def('bd'), ejecutor_sugerido: 'humano' }, def('otro')] };
  assert.match((await B.usar('ver_reglas', {})).t, /no tiene reglas/);
  fs.writeFileSync(f(AGENTE.reglas), '<!-- solo un ejemplo -->\n');
  assert.equal((await B.usar('presentar_plan', { ...plan1, titulo: 'x' })).e, false, 'un archivo sin reglas no estorba');
  fs.writeFileSync(f(AGENTE.reglas), '<!-- ejemplo oculto -->\n- La base de datos la toco yo.\n');
  r = B.usar('presentar_plan', plan1);
  assert.match((await r).t, /NO se ha mostrado[^]*La base de datos la toco yo/);
  assert.doesNotMatch((await r).t, /ejemplo oculto/);
  assert.equal(leerPlan(raiz)!.titulo, 'x');
  assert.equal((await B.usar('presentar_plan', plan1)).e, false);
  assert.deepEqual([paso('bd').sugerido, paso('otro').sugerido], ['humano', undefined]);
  assert.match((await A.usar('ver_reglas', {})).t, /REGLAS DEL USUARIO/);
  assert.equal((await A.usar('presentar_plan', { ...plan1, pasos: [{ ...def('a'), ejecutor_sugerido: 'nadie' }] })).e, true);
  orden('otro', 'aceptar', { ejecutor: 'sesion' });
  assert.match((await A.usar('tomar_paso', { id: 'otro' })).t, /La base de datos la toco yo/);
  assert.match((await A.motivo(AGENTE.reglas))!, /solo lo cambia el usuario/);

  // Editar el plan desde el diagrama
  const E = sesion('E');
  fs.rmSync(f(AGENTE.reglas));
  const revisiones = () => Object.fromEntries(plan().pasos.map(p => [p.id, p.revision]));
  const ed = (e: object, revs = revisiones()) => editar(raiz, { plan: plan().id, revisiones: revs, ...e } as any);
  const tx = (titulo: string, x = {}) => ({ titulo, descripcion: 'haz ' + titulo, comprobacion: 'prueba', archivos: [titulo + '.ts'], ...x });
  const forma = () => plan().pasos.map(p => `${p.id}<${p.depende_de.join(',')}`).join(' ');
  const cadenaABC = { titulo: 'edición', contexto: 'c', pasos: [def('a', [], ['a.ts']), def('b', ['a'], ['b.ts']), def('c', ['b'], ['c.ts'])] };
  if (paso('otro').estado === 'en_desarrollo') orden('otro', 'reasignar');
  assert.equal((await E.usar('presentar_plan', cadenaABC)).e, false);

  // Reordenar: b pasa delante de a, y c sigue yendo detrás de los dos
  ed({ tipo: 'adelantar', id: 'b', a: 'a' });
  assert.equal(forma(), 'b< a<b c<b,a');
  assert.throws(() => ed({ tipo: 'adelantar', id: 'c', a: 'b' }), /círculo/);
  assert.equal(forma(), 'b< a<b c<b,a', 'un cambio no válido no toca nada');
  ed({ tipo: 'adelantar', id: 'a', a: 'b' });
  assert.deepEqual([paso('a').depende_de, paso('b').depende_de], [[], ['a']]);

  // el agente no cambia nada sin conocer las ediciones; las recibe una sola vez y solo quien lleva el plan
  assert.doesNotMatch((await B.usar('esperar_avances')).t, /PLAN EDITADO/);
  r = await E.usar('revisar_paso', { id: 'a', titulo: 'pisado' }) as any;
  assert.ok((r as any).e);
  assert.match((r as any).t, /No se ha hecho nada[^]*PLAN EDITADO[^]*Ha puesto "b" antes de "a"[^]*## a: a \(pendiente\)/);
  assert.equal(paso('a').titulo, 'a');
  assert.doesNotMatch((await E.usar('esperar_avances')).t, /PLAN EDITADO/);

  // Modificar el paso que el agente está solicitando: sigue esperando y se entera al aprobarlo
  r = E.usar('solicitar_aprobacion', { id: 'a' });
  await espera(600);
  const viejas = revisiones();
  ed({ tipo: 'modificar', id: 'a', datos: tx('Nuevo a', { archivos: ['a.ts', 'a2.ts'] }), depende_de: [] });
  assert.throws(() => ed({ tipo: 'modificar', id: 'a', datos: tx('x'), depende_de: [] }, viejas), /ha cambiado mientras/);
  assert.equal(paso('a').esperando, true);
  await espera(500);
  assert.equal(ordenar(raiz, { plan: plan().id, id: 'a', revision: viejas.a, accion: 'aceptar', ejecutor: 'agente' }), false, 'no se acepta lo que ya no se ve');
  orden('a', 'aceptar', { ejecutor: 'agente' });
  assert.match((await r).t, /^APROBADO[^]*Nuevo a[^]*PLAN EDITADO[^]*haz Nuevo a[^]*a2\.ts/);
  assert.throws(() => ed({ tipo: 'modificar', id: 'a', datos: tx('x'), depende_de: [] }), /ya no se puede editar/);

  // Validación
  assert.throws(() => ed({ tipo: 'anadir', datos: tx(' '), depende_de: [], antes_de: [] }), /título/);
  assert.throws(() => ed({ tipo: 'anadir', datos: tx('f', { archivos: ['../f.ts'] }), depende_de: [], antes_de: [] }), /no es un archivo/);
  assert.throws(() => ed({ tipo: 'anadir', datos: tx('f', { archivos: ['a.ts'] }), depende_de: [], antes_de: [] }), /podrían hacerse a la vez/);
  assert.throws(() => ed({ tipo: 'anadir', datos: tx('f'), depende_de: ['c'], antes_de: ['b'] }), /círculo/);
  assert.throws(() => editar(raiz, { plan: 'otro', revisiones: {}, tipo: 'quitar', id: 'c' }), /ya no es el actual/);

  // Añadir entre dos, sin todos los datos: el agente lo completa antes de pedir la aprobación
  assert.deepEqual(ed({ tipo: 'anadir', datos: tx('Revisión ñ', { comprobacion: '', archivos: ['', ' '] }), depende_de: ['b'], antes_de: ['c'] }), { id: 'revision-n', terminado: false });
  assert.equal(plan().pasos.map(p => p.id).join(), 'a,b,revision-n,c');
  assert.deepEqual([paso('revision-n').porCompletar, paso('c').depende_de], [true, ['b', 'a', 'revision-n']]);
  assert.match((await E.usar('completar_paso', { id: 'a', resumen: 'r', resultado: 'ok' })).t, /^Paso completado[^]*Ha añadido "revision-n"[^]*INCOMPLETO/);
  orden('b', 'omitir');
  assert.match((await E.usar('solicitar_aprobacion', { id: 'revision-n' })).t, /Complétalo con revisar_paso/);
  assert.equal((await E.usar('revisar_paso', { id: 'revision-n', comprobacion: 'se ve', archivos: [] })).e, false);
  assert.equal(paso('revision-n').porCompletar, undefined);

  // Dividir: lo que venía detrás espera a la segunda parte. Unir lo devuelve a uno.
  ed({ tipo: 'dividir', id: 'revision-n', partes: [tx('Uno'), tx('Dos')], seguidas: true });
  assert.deepEqual([paso('dos').depende_de, paso('c').depende_de], [['b', 'revision-n'], ['b', 'a', 'dos']]);
  assert.throws(() => ed({ tipo: 'unir', id: 'revision-n', con: 'c', datos: tx('x') }), /círculo/);
  ed({ tipo: 'unir', id: 'dos', con: 'revision-n', datos: tx('Junto') });
  assert.deepEqual([paso('dos').depende_de, paso('c').depende_de, plan().pasos.length], [['b'], ['b', 'a', 'dos'], 4]);
  assert.match((await E.usar('solicitar_aprobacion', { id: 'revision-n' })).t, /No existe el paso[^]*Ha unido "revision-n" con "dos"/);
  // En paralelo no pueden compartir archivos, y quien venía detrás espera a las dos
  assert.throws(() => ed({ tipo: 'dividir', id: 'dos', partes: [tx('Uno'), tx('Uno')], seguidas: false }), /podrían hacerse a la vez/);
  ed({ tipo: 'dividir', id: 'dos', partes: [tx('Uno'), tx('Revision n')], seguidas: false });
  assert.deepEqual(plan().pasos.map(p => p.id), ['a', 'b', 'dos', 'revision-n-2', 'c'], 'no se reutiliza un id retirado');
  assert.deepEqual(paso('c').depende_de, ['b', 'a', 'dos', 'revision-n-2']);

  // Quitar: solo los pasos del usuario. Lo que el agente esperaba y ha quedado bloqueado se le devuelve.
  assert.throws(() => ed({ tipo: 'quitar', id: 'c' }), /añadiste tú/);
  ed({ tipo: 'quitar', id: 'revision-n-2' });
  assert.deepEqual(paso('c').depende_de, ['b', 'a', 'dos']);
  r = E.usar('solicitar_aprobacion', { id: 'dos' });
  await espera(600);
  ed({ tipo: 'anadir', datos: tx('Previo'), depende_de: [], antes_de: ['dos'] });
  assert.match((await r).t, /Antes deben terminar: previo[^]*PLAN EDITADO/);

  // Un plan nuevo no se lleva por delante lo que el usuario acaba de editar, y el editado queda en el historial
  ed({ tipo: 'quitar', id: 'previo' });
  assert.match((await E.usar('presentar_plan', cadenaABC)).t, /No se ha hecho nada[^]*Ha quitado "previo"/);
  const antesHist = fs.readdirSync(f(AGENTE.carpeta + '/historial')).length;
  assert.equal((await E.usar('presentar_plan', cadenaABC)).e, false);
  ed({ tipo: 'modificar', id: 'a', datos: tx('A'), depende_de: [] });
  await E.usar('esperar_avances');
  assert.equal((await E.usar('presentar_plan', cadenaABC)).e, false);
  assert.equal(fs.readdirSync(f(AGENTE.carpeta + '/historial')).length, antesHist + 2);

  // Plan terminado: se avisa de que el agente puede no estar atento, y otra conversación ve el paso nuevo
  const acabado = plan();
  for (const p of acabado.pasos) p.estado = 'hecho';
  guardarPlan(raiz, acabado);
  assert.equal(ed({ tipo: 'anadir', datos: tx('Extra'), depende_de: ['c'], antes_de: [] }).terminado, true);
  const cont = (await B.usar('continuar_plan')).t;
  assert.match(cont, /## extra: Extra \(pendiente\)/);
  assert.doesNotMatch(cont, /PLAN EDITADO/);
  assert.equal(plan().ediciones, undefined);

  // Decisiones tomadas cuando el agente ya ha respondido: hay que saber que nadie las recogerá
  const F = sesion('F'), G = sesion('G');
  const atiende = () => atendido(raiz, plan()), repetir = () => { const q = plan(); reiniciar(q.pasos[0]); guardarPlan(raiz, q); };
  const caduca = () => fs.utimesSync(f(AGENTE.carpeta + '/actividad'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  assert.equal((await F.usar('presentar_plan', { titulo: 'atención', contexto: 'c', pasos: [def('p'), def('q')] })).e, false);
  assert.equal(atiende(), true);
  caduca();
  r = F.usar('solicitar_aprobacion', { id: 'p' });
  await espera(600);
  assert.equal(atiende(), true, 'mientras espera, atiende');
  orden('p', 'aceptar', { ejecutor: 'agente', revisar: true });
  await r;
  caduca();
  orden('q', 'aceptar', { ejecutor: 'agente' });
  assert.deepEqual([atiende(), sinRecoger(paso('q'))], [true, true], 'mientras desarrolla otro paso, volverá');
  assert.equal(await F.puede('Bash', { command: 'ls' }), true);
  assert.ok(Date.now() - fs.statSync(f(AGENTE.carpeta + '/actividad')).mtimeMs < 20_000, 'sus comandos también cuentan');
  if (COPILOT) { // Los subagentes trabajan dentro del paso de su conversación, con las mismas reglas, y no manejan el plan
  const crudo = async (x: object) => { const { codigo, s } = await hookCrudo(JSON.stringify({ hook_event_name: 'PreToolUse', cwd: raiz, ...x })); assert.equal(codigo, 0); return s ? JSON.parse(s) : {}; };
  const hijo = (madre: string, tool_name: string, tool_input: object) => crudo({ session_id: 'hijo', agent_id: 'hijo', parent_agent_id: madre, tool_name, tool_input });
  assert.equal((await hijo('F', 'Bash', { command: 'ls' })).permissionDecision, undefined);
  assert.match((await hijo('G', 'Bash', { command: 'ls' })).permissionDecisionReason, /devuélvele el resultado/);
  assert.match((await hijo('F', 'stepnod-copilot-presentar_plan', {})).permissionDecisionReason, /solo la conversación principal/);
  // Al acabar el turno se sabe al momento, aunque deje un paso a medias
  await crudo({ hook_event_name: 'Stop', session_id: 'hijo', parent_agent_id: 'F' });
  assert.equal(atiende(), true);
  await crudo({ hook_event_name: 'Stop', session_id: 'F' });
  assert.equal(atiende(), false);
  }
  // Se interrumpe la espera de la revisión y después se piden correcciones
  F.usar('completar_paso', { id: 'p', resumen: 'r', resultado: 'ok' });
  await espera(1500);
  F.cancelar();
  await espera(700);
  assert.equal(atiende(), false, 'al interrumpir, deja de atender');
  orden('p', 'corregir', { comentario: 'falta x' });
  assert.deepEqual([atiende(), sinRecoger(paso('p'))], [false, true]);
  // Otra conversación lo continúa y se lleva las correcciones
  assert.match((await G.usar('continuar_plan')).t, /Tienes "p" en desarrollo/);
  assert.equal(atiende(), true);
  assert.match((await G.usar('solicitar_aprobacion', { id: 'p' })).t, /CORRECCIONES[^]*falta x/);
  r = G.usar('completar_paso', { id: 'p', resumen: 'r', resultado: 'ok' });
  await espera(1200);
  orden('p', 'aprobar');
  await r;
  await G.usar('solicitar_aprobacion', { id: 'q' });
  assert.match((await G.usar('completar_paso', { id: 'q', resumen: 'r', resultado: 'ok' })).t, /el plan ha terminado/);
  assert.equal(atiende(), false, 'plan terminado');
  // Deshacer y volver a decidir
  for (const [accion, x, dice] of [['aceptar', { ejecutor: 'agente' }, /^APROBADO/], ['aceptar', { ejecutor: 'guia' }, /^GUÍA PEDIDA/], ['cambios', { comentario: 'más corto' }, /^CAMBIOS PEDIDOS/]] as const) {
    repetir();
    orden('p', accion, x);
    caduca();
    assert.deepEqual([atiende(), sinRecoger(paso('p'))], [false, true], accion);
    assert.match((await G.usar('continuar_plan')).t, /p/);
    assert.match((await G.usar('solicitar_aprobacion', { id: 'p' })).t, dice);
    assert.equal(sinRecoger(paso('p')), false, 'ya lo sabe');
  }
  assert.equal((await A.usar('esperar_avances')).e, false);
  caduca();
  await A.usar('esperar_avances');
  assert.equal(atiende(), false, 'lo que hagan otras sesiones no cuenta');
  // Comprobación: el agente propone, el usuario decide y el resultado lo pone la extensión
  const K = sesion('K');
  assert.equal((await K.usar('presentar_plan', { titulo: 'comprobar', contexto: 'c', pasos: [
    { ...def('k1'), comando: ' npm test \n k1 ' }, { ...def('k2'), comprobacion_manual: ['Mirar x', ' '] }, def('k3'), { ...def('k4'), comando: 'viejo' }, def('k5')] })).e, false);
  assert.deepEqual([paso('k1').comando, paso('k2').manual, paso('k3').comando, paso('k3').manual], ['npm test k1', [{ texto: 'Mirar x' }], undefined, undefined]);
  const prueba = (id: string, estado: string, x = {}) => anotarPrueba(raiz, plan().id, id, paso(id).revision, { comando: paso(id).comando!, estado, segundos: 1, salida: 'detalle del fallo', cuando: 1, ...x } as any);
  const empezar = async (id: string, x = {}) => { orden(id, 'aceptar', { ejecutor: 'agente', ...x }); return (await K.usar('solicitar_aprobacion', { id })).t; };
  assert.match(await empezar('k1', { comando: 'npm test k1' }), /^APROBADO[^]*ejecutará: npm test k1/);
  r = K.usar('completar_paso', { id: 'k1', resumen: 'r', resultado: 'ok' });
  await espera(1200);
  assert.deepEqual([paso('k1').estado, await K.puede()], ['comprobando', false], 'mientras se comprueba no se edita');
  assert.equal(orden('k1', 'aprobar'), false);
  assert.equal(prueba('k1', 'bien', { comando: 'otro' }), false, 'el resultado de otro comando no vale');
  assert.equal(prueba('k1', 'mal', { codigo: 1 }), true);
  assert.equal(paso('k1').estado, 'revision', 'si falla decide el usuario, aunque no pidiera revisar');
  assert.equal(orden('k1', 'comprobar', { comando: ' ' }), false);
  orden('k1', 'comprobar', { comando: 'npm test k1 --todo' });
  assert.deepEqual([paso('k1').estado, paso('k1').comando, paso('k1').prueba], ['comprobando', 'npm test k1 --todo', undefined]);
  prueba('k1', 'mal', { codigo: 7 });
  assert.equal(orden('k1', 'corregir', { comentario: '' }), true, 'basta con el error');
  assert.match((await r).t, /^CORRECCIONES[^]*falló con el código 7[^]*detalle del fallo/);
  r = K.usar('completar_paso', { id: 'k1', resumen: 'r', resultado: 'ok' });
  await espera(1200);
  assert.equal(paso('k1').prueba, undefined, 'la entrega nueva se comprueba de nuevo');
  prueba('k1', 'bien', { codigo: 0 });
  assert.match((await r).t, /^Paso completado\. La comprobación "npm test k1 --todo" terminó bien/);
  // Manual: obliga a revisar y guarda lo que el usuario marcó
  await empezar('k2', { revisar: false, comando: '', manual: ['Mirar x', 'Mirar y'] });
  r = K.usar('completar_paso', { id: 'k2', resumen: 'r', resultado: 'ok' });
  await espera(1200);
  assert.equal(paso('k2').estado, 'revision');
  assert.equal(orden('k2', 'corregir', { comentario: '' }), false, 'sin error hay que decir qué corregir');
  orden('k2', 'aprobar', { marcados: [1] });
  assert.match((await r).t, /por bueno/);
  assert.deepEqual(paso('k2').manual!.map(m => m.bien), [false, true]);
  // Dar por bueno un fallo; quitar el comando; y el usuario que hace el paso también lo comprueba
  await empezar('k3', { comando: 'x' });
  r = K.usar('completar_paso', { id: 'k3', resumen: 'r', resultado: 'ok' });
  await espera(1200);
  prueba('k3', 'tiempo', { segundos: 600 });
  orden('k3', 'aprobar');
  assert.match((await r).t, /por bueno[^]*se cortó a los 10 minutos/);
  await empezar('k4', { comando: '' });
  assert.equal(paso('k4').comando, undefined);
  assert.match((await K.usar('completar_paso', { id: 'k4', resumen: 'r', resultado: 'ok' })).t, /^Paso completado/);
  orden('k5', 'aceptar', { ejecutor: 'humano', comando: 'c5', revisar: true });
  orden('k5', 'terminar', { comentario: 'mío' });
  assert.equal(paso('k5').estado, 'comprobando');
  prueba('k5', 'mal', { codigo: 1 });
  orden('k5', 'corregir', { comentario: '' });
  assert.deepEqual([paso('k5').estado, paso('k5').porCorregir], ['en_desarrollo', undefined], 'sigue el usuario, no el agente');
  orden('k5', 'terminar', { comentario: 'mío' });
  prueba('k5', 'bien', { codigo: 0 });
  assert.deepEqual([paso('k5').estado, paso('k5').resumen], ['hecho', 'mío']);
  // Dividir pasa la comprobación a la segunda parte y unir las junta
  assert.equal((await K.usar('presentar_plan', { titulo: 'partes', contexto: 'c', pasos: [{ ...def('m1'), comando: 'a', comprobacion_manual: ['v'] }, { ...def('m2', ['m1']), comando: 'b' }] })).e, false);
  ed({ tipo: 'dividir', id: 'm1', partes: [tx('Uno'), tx('Dos')], seguidas: true });
  assert.deepEqual([paso('m1').comando, paso('m1').manual, paso('dos').comando, paso('dos').manual], [undefined, undefined, 'a', [{ texto: 'v' }]]);
  ed({ tipo: 'unir', id: 'dos', con: 'm2', datos: tx('Junto') });
  assert.equal(paso('dos').comando, 'a && b');
  // La conversación de cada paso
  {
    const S = sesion('de-paso'), leer = () => leerPlan(raiz)!, suya = (id: string) => sesionDelPaso(leer(), leer().pasos.find(p => p.id === id)!);
    const antes = process.env.CLAUDE_CODE_ENTRYPOINT;
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';
    try {
      assert.equal((await S.usar('presentar_plan', { titulo: 'sesiones', contexto: 'c', pasos: [def('s1'), def('s2'), def('s3')] })).e, false);
      assert.equal(suya('s1'), undefined, 'sin empezar');
      orden('s1', 'aceptar', { ejecutor: 'agente', revisar: true, comando: '' });
      await S.usar('solicitar_aprobacion', { id: 's1' });
      assert.deepEqual(suya('s1'), { sesion: 'de-paso', viva: true });
      assert.deepEqual(leer().terminales, AGENTE.nombre === 'Claude' ? ['de-paso'] : undefined, 'solo el hook de Claude distingue la terminal');
      process.env.CLAUDE_CODE_ENTRYPOINT = 'claude-vscode';
      const r = S.usar('completar_paso', { id: 's1', resumen: 'r', resultado: 'ok' });
      await espera(1200);
      assert.deepEqual([paso('s1').estado, suya('s1')], ['revision', { sesion: 'de-paso', viva: true }]);
      orden('s1', 'aprobar');
      await r;
      assert.deepEqual(suya('s1'), { sesion: 'de-paso', viva: false });
      await S.usar('continuar_plan');
      assert.equal(leer().terminales, undefined, 'la misma conversación, ahora en VS Code');
      orden('s2', 'aceptar', { ejecutor: 'humano' });
      assert.equal(suya('s2'), undefined, 'lo hace el usuario');
      orden('s3', 'aceptar', { ejecutor: 'guia' });
      assert.deepEqual(suya('s3'), { sesion: 'de-paso', viva: true }, 'escribe la guía quien hizo el plan');
    } finally { if (antes === undefined) delete process.env.CLAUDE_CODE_ENTRYPOINT; else process.env.CLAUDE_CODE_ENTRYPOINT = antes; }
  }
  { // Reorganizar el plan moviendo cajas
    const M = sesion('M'), Z = sesion('Z');
    const mueve = (g: object) => proponer(raiz, plan().id, g as any), ver = () => verPropuesta(raiz, plan())!;
    const decide = (accion: string) => resolverPropuesta(raiz, plan().id, plan().propuesta!.n, accion as any);
    const orden4 = { titulo: 'orden', contexto: 'c', pasos: [def('a', [], ['a.ts']), def('b', ['a'], ['b.ts']), def('c', ['b'], ['c.ts']), def('d', ['c'], ['b.ts'])] };
    const propuesta = () => Object.entries(ver().conexiones).map(([k, v]) => `${k}<${v}`).join(' ');
    for (const p of plan().pasos) if (p.estado === 'en_desarrollo' || p.estado === 'preparando_guia') orden(p.id, 'reasignar');
    assert.equal((await M.usar('presentar_plan', orden4)).e, false);
    const real = forma();
    // Sobre otra caja: b sale de su sitio, c pasa a esperar a "a" y b espera a c
    mueve({ tipo: 'mover', id: 'b', tras: 'c' });
    assert.equal(propuesta(), 'b<c c<a');
    assert.equal(forma(), real, 'el plan no cambia');
    assert.match(ver().avisos[0], /b\.ts/, 'b y d irían a la vez y comparten archivo');
    // Los movimientos se suman; volver a dejarlo igual retira la propuesta
    mueve({ tipo: 'mover', id: 'b', tras: 'a', antes_de: 'c' });
    assert.equal(plan().propuesta, undefined);
    // Lo imposible no se propone
    assert.throws(() => mueve({ tipo: 'conectar', de: 'd', a: 'a' }), /círculo/);
    assert.throws(() => mueve({ tipo: 'conectar', de: 'a', a: 'a' }), /sí mismo/);
    assert.throws(() => mueve({ tipo: 'mover', id: 'b', tras: 'a' }), /ya va después/);
    assert.throws(() => mueve({ tipo: 'mover', id: 'a', tras: 'b', antes_de: 'd' }), /ya no existe/);
    assert.equal(plan().propuesta, undefined);
    mueve({ tipo: 'conectar', de: 'a', a: 'd' });
    assert.equal(propuesta(), 'd<c,a');
    mueve({ tipo: 'desconectar', de: 'a', a: 'd' });
    assert.equal(plan().propuesta, undefined);

    // El agente espera una aprobación: lo deja, evalúa y vuelve
    const pide = M.usar('solicitar_aprobacion', { id: 'a' });
    await espera(500);
    mueve({ tipo: 'mover', id: 'b', tras: 'c' });
    assert.equal(ver().atendida, true);
    const encargo = (await pide).t;
    assert.match(encargo, /^Antes de seguir esperando[^]*REORGANIZACIÓN PROPUESTA[^]*"b" espera ahora a: "a" \(usa a\)\. Esperaría a: "c"[^]*mismos archivos: "b" y "d"/);
    assert.deepEqual([ver().estado, paso('a').esperando], ['evaluando', true]);
    const n = plan().propuesta!.n, evalua = (x: object, s = M) => s.usar('evaluar_reorganizacion', { propuesta: n, veredicto: 'viable', explicacion: 'e', ...x });
    assert.match((await evalua({}, Z)).t, /sesión que lleva el plan/);
    assert.match((await evalua({})).t, /mismos archivos/, 'no da por viable lo que choca');
    assert.match((await evalua({ veredicto: 'con_cambios' })).t, /ajustes/);
    assert.match((await evalua({ veredicto: 'con_cambios', ajustes: [{ id: 'd', descripcion: 'x' }] })).t, /Corrige los ajustes/);
    assert.match((await evalua({ veredicto: 'con_cambios', ajustes: [{ id: 'd', depende_de: [{ id: 'nada', motivo: 'm' }] }] })).t, /no existe/);
    assert.match((await evalua({ veredicto: 'con_cambios', ajustes: [{ id: 'd', depende_de: [{ id: 'd', motivo: 'm' }] }] })).t, /círculo/);
    assert.equal(ver().estado, 'evaluando');
    const bien = await evalua({ veredicto: 'con_cambios', explicacion: 'd usa b', ajustes: [{ id: 'd', depende_de: [{ id: 'b', motivo: 'usa lo de b' }], descripcion: 'nueva d' }] });
    assert.equal(bien.e, false, bien.t);
    assert.doesNotMatch(bien.t, /REORGANIZACIÓN PROPUESTA/);
    assert.deepEqual([ver().veredicto, ver().ajustes[0].esperaA, forma()], ['con_cambios', [{ titulo: 'b', motivo: 'usa lo de b' }], real]);
    // Se aplica con los ajustes, y el agente se entera
    decide('ajustada');
    assert.equal(forma(), 'a< c<a b<c d<b');
    assert.deepEqual([paso('d').descripcion, paso('d').motivos, paso('b').revision, plan().propuesta], ['nueva d', { b: 'usa lo de b' }, 2, undefined]);
    assert.match((await M.usar('revisar_paso', { id: 'a', titulo: 'x' })).t, /PLAN EDITADO[^]*ajustes que propusiste/);

    // Si se aplica o se mueve algo más mientras evalúa, la evaluación vieja no vale
    mueve({ tipo: 'mover', id: 'd', tras: 'a' });
    await espera(3100);
    assert.match((await M.usar('esperar_avances')).t, /REORGANIZACIÓN PROPUESTA/);
    const vieja = plan().propuesta!.n;
    mueve({ tipo: 'conectar', de: 'c', a: 'd' });
    assert.match((await M.usar('evaluar_reorganizacion', { propuesta: vieja, veredicto: 'viable', explicacion: 'e' })).t, /ya no hace falta/);
    assert.equal(ver().estado, 'pendiente');
    // Aplicar sin evaluar aunque compartan archivos: decide el usuario, y después el agente puede seguir ajustando esos pasos
    decide('aplicar');
    assert.equal(paso('d').depende_de.join(), 'a,c');
    await M.usar('esperar_avances');
    assert.equal((await M.usar('revisar_paso', { id: 'd', archivos: ['b.ts', 'e.ts'] })).e, false);
    // Caduca si uno de sus pasos cambia o empieza
    mueve({ tipo: 'desconectar', de: 'c', a: 'd' });
    orden('a', 'aceptar', { ejecutor: 'humano' });
    assert.equal(ver().caducada, undefined, 'empezar otro paso no la estropea');
    orden('a', 'terminar', { comentario: '' });
    orden('d', 'aceptar', { ejecutor: 'humano' });
    assert.equal(paso('d').estado, 'pendiente', 'sigue esperando a c hasta que se aplique');
    ed({ tipo: 'modificar', id: 'd', datos: tx('otra'), depende_de: ['a', 'c'] });
    assert.match(ver().caducada!, /ya no encaja/);
    assert.throws(() => decide('aplicar'), /ya no encaja/);
    assert.throws(() => mueve({ tipo: 'mover', id: 'a', tras: 'c' }), /ya no/);
    decide('descartar');
    assert.throws(() => mueve({ tipo: 'mover', id: 'a', tras: 'c' }), /ya no se puede mover/);
    // Otra conversación que continúa el plan recibe la propuesta pendiente
    mueve({ tipo: 'mover', id: 'd', tras: 'b' });
    await espera(3100);
    assert.match((await Z.usar('continuar_plan')).t, /REORGANIZACIÓN PROPUESTA/);
    assert.equal((await Z.usar('evaluar_reorganizacion', { propuesta: plan().propuesta!.n, veredicto: 'no_recomendable', explicacion: 'mal' })).e, false);
    assert.equal(ver().veredicto, 'no_recomendable');
    decide('descartar');
  }
  { // Deshacer y rehacer el último cambio del plan
    const U = sesion('U'), deshaz = () => deshacerCambio(raiz, plan().id, plan().ultimoCambio!.cuando), ver = () => verUltimoCambio(plan());
    // Lo que el usuario ve de cada paso, sin revisiones ni avisos
    const foto = () => JSON.stringify(plan().pasos.map(({ revision, esperando, ...p }) => p));
    for (const p of plan().pasos) if (p.estado === 'en_desarrollo') orden(p.id, 'reasignar');
    assert.equal((await U.usar('presentar_plan', { titulo: 'deshacer', contexto: 'c', pasos: [def('a', [], ['a.ts']), { ...def('b', ['a'], ['b.ts']), comando: 'x' }, def('c', ['b'], ['c.ts'])] })).e, false);
    assert.equal(ver(), undefined);
    ed({ tipo: 'anadir', datos: tx('Mío'), depende_de: ['c'], antes_de: [] });
    // Cada tipo de cambio se deshace y se rehace sin perder nada
    for (const e of [{ tipo: 'modificar', id: 'b', datos: tx('B2'), depende_de: [] }, { tipo: 'anadir', datos: tx('Otro'), depende_de: ['a'], antes_de: ['b'] }, { tipo: 'dividir', id: 'b', partes: [tx('Uno'), tx('Dos')], seguidas: true },
      { tipo: 'unir', id: 'b', con: 'c', datos: tx('BC') }, { tipo: 'adelantar', id: 'c', a: 'b' }, { tipo: 'quitar', id: 'mio' }]) {
      const antes = foto(), rev = paso('b').revision;
      ed(e);
      const despues = foto();
      assert.notEqual(antes, despues);
      deshaz();
      assert.deepEqual([foto(), ver()!.rehacer, ver()!.motivo], [antes, true, undefined], e.tipo);
      deshaz();
      assert.deepEqual([foto(), ver()!.rehacer], [despues, false], e.tipo);
      deshaz();
      assert.equal(foto(), antes, e.tipo);
      assert.ok(paso('b').revision >= rev);
    }
    assert.ok(!plan().retirados?.includes('mio'), 'un paso recuperado no está retirado');
    // Una reorganización aplicada también, y el agente recibe el plan bueno
    const antes = foto();
    proponer(raiz, plan().id, { tipo: 'mover', id: 'b', tras: 'c' });
    resolverPropuesta(raiz, plan().id, plan().propuesta!.n, 'aplicar');
    const vieja = plan().ultimoCambio!.cuando;
    assert.match(ver()!.que, /reorganizar/);
    deshaz();
    assert.equal(foto(), antes);
    assert.throws(() => deshacerCambio(raiz, plan().id, vieja), /ya no es el último/);
    assert.match((await U.usar('esperar_avances')).t, /PLAN EDITADO[^]*Ha deshecho su último cambio del plan \(reorganizar los pasos\)/);
    // El paso cuya aprobación se espera sigue esperándola si el cambio no lo bloquea
    const pide = U.usar('solicitar_aprobacion', { id: 'a' });
    await espera(500);
    ed({ tipo: 'modificar', id: 'a', datos: tx('A2'), depende_de: [] });
    deshaz();
    assert.equal(paso('a').esperando, true);
    // Que avance otro paso no lo impide; que empiece uno de los suyos, sí
    ed({ tipo: 'modificar', id: 'c', datos: tx('C2'), depende_de: ['b'] });
    orden('a', 'aceptar', { ejecutor: 'agente' });
    assert.match((await pide).t, /^APROBADO/);
    deshaz();
    assert.deepEqual([paso('a').estado, paso('c').titulo], ['en_desarrollo', 'c']);
    await U.usar('completar_paso', { id: 'a', resumen: 'r', resultado: 'ok' });
    ed({ tipo: 'modificar', id: 'b', datos: tx('B3'), depende_de: ['a'] });
    orden('b', 'aceptar', { ejecutor: 'humano' });
    assert.match(ver()!.motivo!, /ha empezado o ha cambiado/);
    assert.throws(deshaz, /ya no se puede deshacer/);
    assert.equal(paso('b').estado, 'en_desarrollo');
    // Y si lo modifica el agente, tampoco
    ed({ tipo: 'modificar', id: 'c', datos: tx('C3'), depende_de: ['b'] });
    assert.match((await U.usar('revisar_paso', { id: 'c', titulo: 'C4' })).t, /PLAN EDITADO/); // antes se entera del cambio
    assert.equal((await U.usar('revisar_paso', { id: 'c', titulo: 'C4' })).e, false);
    assert.throws(deshaz, /ya no se puede deshacer/);
  }
  { // Segunda opinión
    assert.equal(diferencias('a\r\nb\n', 'a\nb\n'), '');
    assert.equal(diferencias('', 'x'), '@@ antes línea 1, ahora línea 1 @@\n+x');
    const mil = Array.from({ length: 1000 }, (_, i) => 'l' + i), otras = [...mil];
    otras[10] = 'X'; otras.splice(900, 1);
    assert.equal(diferencias(mil.join('\n'), otras.join('\n')), '@@ antes línea 8, ahora línea 8 @@\n l7\n l8\n l9\n-l10\n+X\n l11\n l12\n l13\n@@ antes línea 898, ahora línea 898 @@\n l897\n l898\n l899\n-l900\n l901\n l902\n l903');
    const O = sesion('O'), P = sesion('P'), Q = sesion('Q');
    for (const p of plan().pasos) if (p.estado === 'en_desarrollo') orden(p.id, 'reasignar');
    fs.writeFileSync(path.join(raiz, 'op.ts'), 'uno\ndos\n');
    assert.equal((await O.usar('presentar_plan', { titulo: 'opinión', contexto: 'usa sqlite', pasos: [def('o1', [], ['op.ts', 'op2.ts']), def('o2', ['o1'])] })).e, false);
    assert.equal(orden('o1', 'opinar'), false, 'todavía no hay nada que revisar');
    orden('o1', 'aceptar', { ejecutor: 'agente', revisar: true, comando: '' });
    await O.usar('solicitar_aprobacion', { id: 'o1' });
    fs.writeFileSync(path.join(raiz, 'op.ts'), 'uno\ntres\n');
    fs.writeFileSync(path.join(raiz, 'op2.ts'), 'nuevo');
    const primera = O.usar('completar_paso', { id: 'o1', resumen: 'hecho o1', resultado: 'ok' });
    await enEstado('o1', 'revision');
    assert.match((await P.usar('leer_entrega', { id: 'o1' })).t, /ya no espera/, 'solo si el usuario la pide');
    assert.equal(orden('o1', 'opinar'), true);
    assert.match((await O.usar('leer_entrega', { id: 'o1' })).t, /lo has hecho tú/);
    assert.match((await P.usar('dar_opinion', { id: 'o1', veredicto: 'bien', resumen: 'r', hallazgos: [] })).t, /Antes lee/);
    const leida = await P.usar('leer_entrega', { id: 'o1' });
    assert.equal(leida.e, false, leida.t);
    assert.match(leida.t, /usa sqlite[^]*desc o1[^]*hecho o1[^]*op\.ts \(modificado\)[^]*-dos\n\+tres[^]*op2\.ts \(nuevo\)\nLéelo entero[^]*- o2: desc o2/);
    assert.deepEqual([paso('o1').opinion!.estado, paso('o1').opinion!.sesion], ['en_curso', 'P']);
    assert.deepEqual([await P.puede(), await P.puede('Bash', { command: 'ls' })], [false, false], 'quien revisa no toca nada');
    assert.match((await Q.usar('leer_entrega', { id: 'o1' })).t, /Otra conversación/);
    const opina = (x: object) => P.usar('dar_opinion', { id: 'o1', veredicto: 'mal', resumen: 'falta algo', hallazgos: [{ gravedad: 'grave', texto: 'no guarda', archivo: 'op.ts', linea: 2 }], ...x });
    assert.match((await opina({ veredicto: 'bien' })).t, /grave/);
    assert.match((await opina({ hallazgos: [] })).t, /indicar los hallazgos/);
    assert.match((await opina({ hallazgos: [{ gravedad: 'grave', texto: 'x', archivo: '../fuera.ts' }] })).t, /no es un archivo/);
    assert.equal((await opina({})).e, false);
    assert.deepEqual([paso('o1').estado, paso('o1').opinion!.veredicto, paso('o1').opinion!.hallazgos], ['revision', 'mal', [{ gravedad: 'grave', texto: 'no guarda', archivo: 'op.ts', linea: 2 }]]);
    assert.match(exportar(plan()), /Segunda opinión:\*\* falta algo[^]*`op\.ts:2`: no guarda/);
    // Al corregir, la opinión anterior ya no vale, y se puede pedir otra
    orden('o1', 'corregir', { comentario: 'guarda' });
    assert.match((await primera).t, /CORRECCIONES/);
    assert.equal(paso('o1').opinion, undefined);
    assert.match((await opina({})).t, /ya no espera/);
    const segunda = O.usar('completar_paso', { id: 'o1', resumen: 'corregido', resultado: 'ok' });
    await espera(900);
    orden('o1', 'opinar');
    assert.equal((await Q.usar('leer_entrega', { id: 'o1' })).e, false);
    // El usuario no tiene por qué esperarla
    orden('o1', 'aprobar');
    assert.match((await segunda).t, /por bueno/);
    assert.match((await Q.usar('dar_opinion', { id: 'o1', veredicto: 'bien', resumen: 'r', hallazgos: [] })).t, /ya no espera/);
  }
  { // Pasos críticos
    const K = sesion('K'), T = sesion('T'), c = (riesgo: string, motivo = 'se pierden los pedidos') => ({ critico: { riesgo, motivo } });
    const mio = (e: object) => editar(raiz, { plan: plan().id, revisiones: Object.fromEntries(plan().pasos.map(p => [p.id, p.revision])), ...e } as any);
    const presenta = (x: object) => K.usar('presentar_plan', { titulo: 'críticos', contexto: 'c', pasos: [{ ...def('k1'), ...x }, def('k2'), { ...def('k3'), ...c('dinero', 'cobra dos veces') }] });
    assert.match((await presenta(c('susto'))).t, /"riesgo" debe ser uno de/);
    assert.match((await presenta(c('ninguno'))).t, /Plan mostrado/);
    assert.equal(paso('k1').critico, undefined);
    assert.equal((await presenta({ critico: { riesgo: 'datos' } })).e, true, 'el motivo es obligatorio');
    assert.equal((await presenta(c('datos'))).e, false);
    assert.deepEqual([paso('k1').critico, paso('k2').critico], [{ riesgo: 'datos', motivo: 'se pierden los pedidos' }, undefined]);
    // El agente puede cambiarla hasta que el usuario decide
    await K.usar('revisar_paso', { id: 'k1', ...c('ninguno', 'ya no toca datos') });
    assert.equal(paso('k1').critico, undefined);
    await K.usar('revisar_paso', { id: 'k1', ...c('seguridad', 'expone claves') });
    mio({ tipo: 'marcar', id: 'k2', critico: true, motivo: ' lo usa  todo el mundo ' });
    mio({ tipo: 'marcar', id: 'k1', critico: false });
    assert.deepEqual([paso('k1').critico, paso('k2').critico], [undefined, { motivo: 'lo usa todo el mundo' }]);
    const t = (await K.usar('revisar_paso', { id: 'k1', ...c('datos') })).t;
    assert.match(t, /PLAN EDITADO[^]*"k2" como crítico: lo usa todo el mundo[^]*"k1" no es crítico[^]*Paso CRÍTICO: lo usa todo el mundo/);
    assert.match((await K.usar('revisar_paso', { id: 'k1', ...c('datos') })).t, /la ha decidido el usuario/);
    assert.equal(paso('k1').critico, undefined);
    assert.match(exportar(plan()), /k2 \(crítico\)[^]*\*\*Paso crítico\*\*: lo usa todo el mundo/);
    // Unir junta los motivos y dividir marca las dos partes; deshacer lo devuelve
    const datos = { titulo: 'Junto', descripcion: 'd', comprobacion: 'c', archivos: ['junto.ts'] };
    mio({ tipo: 'unir', id: 'k3', con: 'k2', datos });
    assert.deepEqual(paso('k3').critico, { riesgo: 'dinero', motivo: 'cobra dos veces; lo usa todo el mundo' });
    mio({ tipo: 'dividir', id: 'k3', partes: [datos, { ...datos, titulo: 'Resto' }], seguidas: true });
    assert.deepEqual(paso('resto').critico, paso('k3').critico);
    mio({ tipo: 'marcar', id: 'k3', critico: false });
    deshacerCambio(raiz, plan().id, plan().ultimoCambio!.cuando);
    assert.ok(paso('k3').critico);
    // Quien lo hace y quien lo revisa saben cuál es el riesgo
    await K.usar('esperar_avances').catch(() => 0);
    orden('k3', 'aceptar', { ejecutor: 'sesion', revisar: true, comando: '' });
    assert.match((await T.usar('tomar_paso', { id: 'k3' })).t, /CRÍTICO: cobra dos veces/);
    assert.throws(() => mio({ tipo: 'marcar', id: 'k3', critico: false }), /ya no se puede editar/);
    const fin = T.usar('completar_paso', { id: 'k3', resumen: 'r', resultado: 'ok' });
    await espera(900);
    orden('k3', 'opinar');
    assert.match((await K.usar('leer_entrega', { id: 'k3' })).t, /CRÍTICO: cobra dos veces[^]*Mira primero ese riesgo/);
    orden('k3', 'aprobar');
    await fin;
  }
  // Plan que escribe el usuario
  {
    const M = sesion('MA'), N = sesion('MB'), lista = '1. Tablero y minas\n\n- [ ] Descubrir  casillas\n* Banderas\n  2) Banderas\r\n';
    assert.deepEqual(leerPasos(lista), ['Tablero y minas', 'Descubrir casillas', 'Banderas', 'Banderas']);
    assert.deepEqual(leerPasos('3 en raya\n-1 vida\n2.5 puntos'), ['3 en raya', '-1 vida', '2.5 puntos'], 'no confunde un número con una lista');
    const escrito = { titulo: ' Buscaminas ', contexto: 'sin librerías', pasos: lista, seguidos: true }, visto = plan().id;
    assert.throws(() => crearManual(raiz, { ...escrito, titulo: ' ' }, visto), /qué quieres/);
    assert.throws(() => crearManual(raiz, { ...escrito, pasos: '\n - \n' }, 'x'), /ha cambiado|al menos un paso/);
    assert.throws(() => crearManual(raiz, { ...escrito, pasos: 'x\n'.repeat(51) }, visto), /máximo es 50/);
    assert.throws(() => crearManual(raiz, escrito, 'otro'), /ha cambiado/);
    assert.equal(plan().id, visto, 'si falla, sigue el plan que había');
    crearManual(raiz, escrito, visto);
    assert.ok(leerHistorial(raiz).some(a => a.plan.id === visto));
    assert.deepEqual([plan().titulo, plan().manual, plan().pasos.map(p => [p.id, p.depende_de, p.porCompletar])],
      ['Buscaminas', true, [['tablero-y-minas', [], true], ['descubrir-casillas', ['tablero-y-minas'], true], ['banderas', ['descubrir-casillas'], true], ['banderas-2', ['banderas'], true]]]);
    assert.equal(await M.puede(), false, 'un plan sin aprobar no da permiso para editar');
    assert.equal(atendido(raiz, plan()), false);
    // Sin completar solo lo puede hacer el usuario, y no hace falta el agente
    assert.equal(orden('tablero-y-minas', 'aceptar', { ejecutor: 'agente' }), false);
    assert.equal(orden('tablero-y-minas', 'aceptar', { ejecutor: 'sesion' }), false);
    assert.equal(orden('tablero-y-minas', 'aceptar', { ejecutor: 'humano' }), true);
    assert.equal(orden('tablero-y-minas', 'terminar', { comentario: 'hecho a mano' }), true);
    // La descripción se puede dejar en blanco, pero el título no
    const mio = (e: object) => editar(raiz, { plan: plan().id, revisiones: Object.fromEntries(plan().pasos.map(p => [p.id, p.revision])), ...e } as any);
    const vacio = { titulo: 'Interfaz', descripcion: '', comprobacion: '', archivos: [] };
    mio({ tipo: 'modificar', id: 'banderas-2', datos: vacio, depende_de: ['descubrir-casillas'] });
    assert.throws(() => mio({ tipo: 'modificar', id: 'banderas-2', datos: { ...vacio, titulo: '' }, depende_de: [] }), /necesita un título/);
    mio({ tipo: 'anadir', datos: { ...vacio, titulo: 'Sobra' }, depende_de: ['banderas'], antes_de: [] });
    mio({ tipo: 'quitar', id: 'sobra' });
    // El agente no lo sustituye
    const otro = { titulo: 'mejor', contexto: 'c', pasos: [def('x'), def('y')] };
    assert.match((await M.usar('presentar_plan', otro)).t, /lo ha creado el usuario[^]*continuar_plan[^]*Archivar el plan actual/);
    assert.equal(plan().titulo, 'Buscaminas');
    const c = (await M.usar('continuar_plan')).t;
    assert.match(c, /sin librerías[^]*no añadas, quites, juntes[^]*INCOMPLETO[^]*sin todos sus datos: descubrir-casillas, banderas, banderas-2/);
    assert.equal(atendido(raiz, plan()), true);
    assert.equal((await M.usar('solicitar_aprobacion', { id: 'descubrir-casillas' })).e, true, 'antes hay que completarlo');
    // Completa, pero no cambia el reparto
    const datos = (a: string) => ({ descripcion: 'd', comprobacion: 'c', archivos: [a] });
    for (const x of [{ titulo: 'Otro' }, { depende_de: [] }]) assert.match((await M.usar('revisar_paso', { id: 'banderas', ...datos('b.ts'), ...x })).t, /No se ha cambiado nada/);
    assert.equal(paso('banderas').descripcion, '');
    assert.match((await M.usar('revisar_paso', { id: 'descubrir-casillas', comprobacion: 'c', archivos: ['a.ts'] })).t, /descubrir-casillas, banderas, banderas-2/, 'sin descripción sigue incompleto');
    assert.match((await M.usar('revisar_paso', { id: 'descubrir-casillas', ...datos('a.ts'), titulo: 'Descubrir casillas', depende_de: [{ id: 'tablero-y-minas', motivo: 'usa el tablero' }] })).t, /sin todos sus datos: banderas, banderas-2/);
    await M.usar('revisar_paso', { id: 'banderas', ...datos('juego.ts') });
    // Dos pasos a la vez sobre el mismo archivo: el orden es del usuario, así que solo avisa
    assert.match((await M.usar('revisar_paso', { id: 'banderas-2', ...datos('juego.ts') })).t, /^Paso revisado[^]*tocan los mismos archivos[^]*juego\.ts[^]*Díselo al usuario[^]*disponibles: descubrir-casillas/);
    assert.ok(plan().pasos.every(p => p.estado === 'hecho' || !p.porCompletar));
    // A partir de aquí funciona como cualquier otro plan
    const s = M.usar('solicitar_aprobacion', { id: 'descubrir-casillas' });
    await espera(900);
    orden('descubrir-casillas', 'aceptar', { ejecutor: 'agente' });
    assert.match((await s).t, /APROBADO/);
    assert.equal(await M.puede(), true);
    // Al pedirle cambios sí puede tocar el paso, pero el reparto lo sigue haciendo el usuario
    await M.usar('completar_paso', { id: 'descubrir-casillas', resumen: 'r', resultado: 'ok' });
    orden('banderas', 'cambios', { comentario: 'cámbiale el nombre' });
    assert.match((await M.usar('solicitar_aprobacion', { id: 'banderas' })).t, /CAMBIOS PEDIDOS[^]*en el diagrama/);
    assert.equal((await M.usar('revisar_paso', { id: 'banderas', titulo: 'Marcas' })).e, false);
    assert.equal(paso('banderas').titulo, 'Marcas');
    // Archivar: no con trabajo delegado en marcha. Después el agente ya puede presentar otro
    orden('banderas', 'aceptar', { ejecutor: 'humano' });
    assert.throws(() => archivarActual(raiz, plan().id), /delegados en marcha: Marcas/);
    orden('banderas', 'reasignar');
    const id = plan().id;
    archivarActual(raiz, id);
    assert.equal(leerPlan(raiz), undefined);
    assert.equal(leerHistorial(raiz)[0].plan.manual, true);
    assert.equal(await M.puede(), false);
    assert.equal((await N.usar('presentar_plan', otro)).e, false);
    // Sin conexiones, y terminado: entonces sí se puede reemplazar
    crearManual(raiz, { titulo: 'Suelto', pasos: 'uno\ndos', seguidos: false }, plan().id);
    assert.deepEqual(plan().pasos.map(p => p.depende_de), [[], []]);
    for (const p of plan().pasos) orden(p.id, 'omitir');
    assert.equal((await N.usar('presentar_plan', otro)).e, false);
  }
  { // Partir de una SPEC: el plan guarda su ruta, y la recibe quien hace, revisa o continúa un paso
    const S = sesion('SP1'), T = sesion('SP2'), O = sesion('SP3');
    fs.mkdirSync(path.join(raiz, 'docs'), { recursive: true });
    for (const f of ['docs/spec ñ.md', 'docs/otra.MD', 'docs/nota.txt']) fs.writeFileSync(path.join(raiz, f), '# x');
    fs.mkdirSync(path.join(raiz, 'docs/carpeta.md'));
    assert.equal(rutaSpec(raiz, path.join(raiz, 'docs', 'spec ñ.md')), 'docs/spec ñ.md');
    assert.equal(rutaSpec(raiz, 'docs\\otra.MD'), 'docs/otra.MD');
    for (const [f, error] of [['../fuera.md', /no está dentro/], ['docs/nota.txt', /debe ser un archivo Markdown/], ['docs/no.md', /No existe/], ['docs/carpeta.md', /No existe/]] as const) assert.throws(() => rutaSpec(raiz, f), error);
    assert.ok(encargoSpec('docs/spec ñ.md').includes(AGENTE.herramienta('presentar_plan')) && encargoSpec('docs/spec ñ.md').includes('"docs/spec ñ.md"'));

    const deSpec = { titulo: 'Con SPEC', contexto: 'c', pasos: [def('s1', [], ['s1.ts']), def('s2', [], ['s2.ts']), def('s3', ['s1'], ['s3.ts'])] };
    const antes = plan().id;
    await S.usar('ver_reglas');
    assert.match((await S.usar('presentar_plan', { ...deSpec, spec: 'docs/no.md' })).t, /No existe/);
    assert.equal(plan().id, antes, 'con una SPEC que no existe no se cambia el plan');
    assert.equal((await S.usar('presentar_plan', { ...deSpec, spec: './docs/spec ñ.md' })).e, false);
    assert.equal(plan().spec, 'docs/spec ñ.md');
    assert.match(exportar(plan()), /\*\*SPEC:\*\* `docs\/spec ñ\.md`/);
    // Presentar el mismo plan corregido no la pierde; otro plan distinto no la hereda
    assert.equal((await S.usar('presentar_plan', deSpec)).e, false);
    assert.equal(plan().spec, 'docs/spec ñ.md');
    assert.equal((await S.usar('presentar_plan', { ...deSpec, titulo: 'Otro' })).e, false);
    assert.equal(plan().spec, undefined);

    // Adjuntarla después: se entera quien lleva el plan, una sola vez
    assert.doesNotMatch((await S.usar('continuar_plan')).t, /# SPEC/);
    assert.throws(() => ponerSpec(raiz, 'x', 'docs/otra.MD'), /ha cambiado/);
    ponerSpec(raiz, plan().id, 'docs/spec ñ.md');
    ponerSpec(raiz, plan().id, 'docs/spec ñ.md'); // repetirlo no avisa otra vez
    assert.equal(plan().ediciones!.length, 1);
    assert.match((await S.usar('revisar_paso', { id: 's2', descripcion: 'd' })).t, /No se ha hecho nada[^]*Ha adjuntado la SPEC "docs\/spec ñ\.md"/);
    assert.equal((await S.usar('revisar_paso', { id: 's2', descripcion: 'd' })).e, false);

    const manda = /# SPEC\nEl plan parte de la SPEC "docs\/spec ñ\.md"\. Léela entera/;
    assert.match((await S.usar('continuar_plan')).t, manda);
    orden('s1', 'aceptar', { ejecutor: 'sesion', revisar: true });
    assert.match((await T.usar('tomar_paso', { id: 's1' })).t, manda);
    const entrega = T.usar('completar_paso', { id: 's1', resumen: 'r', resultado: 'pasa' });
    await enEstado('s1', 'revision');
    orden('s1', 'opinar');
    assert.match((await O.usar('leer_entrega', { id: 's1' })).t, manda);
    orden('s1', 'aprobar');
    await entrega;

    // Si desaparece, se dice; y se puede quitar
    fs.rmSync(path.join(raiz, 'docs/spec ñ.md'));
    assert.equal(archivoSpec(raiz, plan()), undefined);
    assert.match((await S.usar('continuar_plan')).t, /# SPEC\n[^\n]*ya no está en el proyecto/);
    assert.equal(archivoSpec(raiz, { ...plan(), spec: '../../fuera.md' }), undefined, 'un plan ajeno no apunta fuera del proyecto');
    ponerSpec(raiz, plan().id);
    assert.equal('spec' in plan(), false);
    assert.match((await S.usar('esperar_avances')).t, /Ha quitado la SPEC "docs\/spec ñ\.md"/);
    orden('s2', 'omitir'); orden('s3', 'omitir');
    assert.throws(() => ponerSpec(raiz, plan().id, 'docs/otra.MD'), /ya está terminado/);
  }
  { // Requisitos de la SPEC: qué se lee, que no falte ninguno y qué pasa si cambian
    const lee = (t: string) => leerRequisitos(t).requisitos.map(r => [r.id, r.titulo, r.linea]);
    assert.deepEqual(lee('# T\n<!--\n### R9. Ejemplo\n-->\n## Requisitos <!-- x -->\n### R1. Uno\ntexto\n```md\n### R8. No\n```\n### **RF-2:** Dos ##\n#### R2.1 - Tres\n### R3\n### R10pt\n### Riesgos\n### REQ7) Á'),
      [['R1', 'Uno', 5], ['RF-2', 'Dos', 10], ['R2.1', 'Tres', 11], ['R3', '', 12], ['REQ7', 'Á', 15]]);
    const base = '# T\n\n## Requisitos\n\n### R1. Uno\n\n- [ ] a\n\n### R2. Dos\n\nb\n\n### R3. Tres\n\nc\n\n## Límites\n\nz\n';
    assert.deepEqual(leerRequisitos(base), { ...leerRequisitos(base.replace(/\n/g, '\r\n').replace('[ ]', '[x]').replace('b\r', 'b  \r')), }, 'los finales de línea, los espacios y las casillas marcadas no cuentan como cambios');
    assert.deepEqual(leerRequisitos('# Sin números\n## Requisitos\n- algo').requisitos, []);

    const A = sesion('RQ1'), B = sesion('RQ2'), C = sesion('RQ3'), f = path.join(raiz, 'docs/req.md'), pon = (t: string) => fs.writeFileSync(f, t);
    const con = (id: string, cubre?: string[], deps: string[] = []) => ({ ...def(id, deps, [id + '.ts']), ...(cubre ? { cubre } : {}) });
    const manda = (pasos: object[], x = {}) => A.usar('presentar_plan', { titulo: 'Requisitos', contexto: 'c', spec: 'docs/req.md', pasos, ...x });
    const estados = () => Object.fromEntries(cobertura(plan()).map(r => [r.id, r.estado]));
    pon(base);
    await A.usar('ver_reglas');
    const antes = plan().id;
    assert.match((await manda([con('a1', ['R1']), con('a2')])).t, /NO se ha mostrado[^]*R2 \(Dos\), R3 \(Tres\)[^]*sin_cubrir/);
    assert.match((await manda([con('a1', ['R1', 'R7']), con('a2')])).t, /no tiene el requisito R7\. Tiene: R1, R2, R3/);
    assert.equal(plan().id, antes, 'si falta un requisito, el plan anterior sigue');
    assert.equal((await manda([con('a1', ['R1']), con('a2', ['R1', 'R2'])], { sin_cubrir: [{ requisito: 'R3', motivo: 'otra versión' }] })).e, false);
    assert.deepEqual(estados(), { R1: 'pendiente', R2: 'pendiente', R3: 'fuera' });
    assert.match(exportar(plan()), /- \*\*R1\*\* Uno: pendiente\. Pasos 1, 2\n[^]*- \*\*R3\*\* Tres: fuera del plan \(otra versión\)[^]*\*\*Cubre:\*\* R1, R2/);

    // Quien hace el paso sabe qué requisitos cubre; terminado un paso, el requisito que comparte sigue a medias
    orden('a1', 'aceptar', { ejecutor: 'agente' });
    assert.match((await A.usar('solicitar_aprobacion', { id: 'a1' })).t, /^APROBADO[^]*cubre: R1 \(Uno\)[^]*Otros pasos cubren también R1/);
    await A.usar('completar_paso', { id: 'a1', resumen: 'r', resultado: 'ok' });
    assert.equal(estados().R1, 'en_marcha');
    assert.equal((await A.usar('revisar_paso', { id: 'a1', titulo: 'no' })).e, true);
    // Anotar solo los requisitos vale en un paso terminado, y no lo reabre
    const { revision } = paso('a1');
    assert.match((await A.usar('revisar_paso', { id: 'a1', cubre: ['R1', 'R3'] })).t, /anotados/);
    assert.deepEqual([paso('a1').estado, paso('a1').revision, estados().R3], ['hecho', revision, 'hecho']);
    assert.match((await A.usar('revisar_paso', { id: 'a2', cubre: ['R9'] })).t, /no tiene el requisito R9/);
    assert.match((await A.usar('revisar_paso', { id: 'a2', cubre: ['R1'] })).t, /Ningún paso cubre[^]*R2 \(Dos\)/);
    await A.usar('revisar_paso', { id: 'a2', cubre: ['R1', 'R2'], descripcion: 'otra' });
    assert.deepEqual([paso('a2').cubre, paso('a2').descripcion], [['R1', 'R2'], 'otra']);

    // Cambia la SPEC mientras el agente espera: el usuario decide si se le avisa, y entonces deja de esperar
    assert.equal(cambiosSpec(raiz, plan()), undefined);
    let r = A.usar('solicitar_aprobacion', { id: 'a2' });
    await enEspera('a2');
    pon(base.replace('- [ ] a', '- [ ] a\n- [ ] mas').replace('### R3. Tres\n\nc', '### R4. Cuatro\n\nd'));
    const c = cambiosSpec(raiz, plan())!;
    assert.deepEqual([c.cambiados, c.nuevos, c.quitados, c.resto], [['R1'], ['R4'], ['R3'], false]);
    assert.throws(() => resolverCambioSpec(raiz, plan().id, 'otra', true), /otra vez/);
    resolverCambioSpec(raiz, plan().id, c.clave, true);
    assert.equal(cambiosSpec(raiz, plan()), undefined);
    const aviso = (await Promise.race([r, espera(6000).then(() => ({ t: 'sigue esperando' }))])).t;
    assert.match(aviso, /^Antes de seguir esperando[^]*solicitar_aprobacion[^]*PLAN EDITADO[^]*modificados: R1; nuevos: R4; quitados: R3[^]*"a2" cubren[^]*"a1"\. No los rehagas[^]*Sin cubrir: R4 \(Cuatro\)/);
    assert.equal(plan().avisoSpec, undefined);
    // Leído el aviso, vuelve a esperar con normalidad
    r = A.usar('solicitar_aprobacion', { id: 'a2' });
    await espera(900);
    orden('a2', 'aceptar', { ejecutor: 'sesion', revisar: true });
    await r;

    // Si no afecta al plan, el agente no se entera
    pon(fs.readFileSync(f, 'utf8').replace('z', 'zz'));
    assert.match((await B.usar('tomar_paso', { id: 'a2' })).t, /# SPEC\n[^\n]*Ha cambiado desde que se hizo el plan \(también el texto[^]*cubre: R1 \(Uno\), R2 \(Dos\)/);
    resolverCambioSpec(raiz, plan().id, cambiosSpec(raiz, plan())!.clave, false);
    assert.deepEqual([cambiosSpec(raiz, plan()), plan().avisoSpec, plan().ediciones], [undefined, undefined, undefined]);

    // El usuario deja un requisito fuera, lo recupera y añade un paso que lo cubra
    dejarFuera(raiz, plan().id, 'R4', true);
    assert.equal(estados().R4, 'fuera');
    assert.throws(() => dejarFuera(raiz, plan().id, 'R4', true), /ha cambiado/);
    dejarFuera(raiz, plan().id, 'R4', false);
    const edit = (e: object) => editar(raiz, { plan: plan().id, revisiones: Object.fromEntries(plan().pasos.map(p => [p.id, p.revision])), ...e } as any);
    const tx = (titulo: string, cubre?: string[]) => ({ titulo, descripcion: 'd', comprobacion: 'c', archivos: [titulo + '.ts'], cubre });
    assert.throws(() => edit({ tipo: 'anadir', datos: tx('n', ['R99']), depende_de: ['a2'], antes_de: [] }), /no tiene el requisito R99/);
    const n = edit({ tipo: 'anadir', datos: tx('n', ['R4']), depende_de: ['a2'], antes_de: [] }).id;
    assert.equal(estados().R4, 'pendiente');
    edit({ tipo: 'dividir', id: n, partes: [tx('n1'), tx('n2')], seguidas: true });
    const partes = plan().pasos.filter(p => p.cubre?.includes('R4')).map(p => p.id);
    assert.equal(partes.length, 2, 'al dividir, las dos partes siguen cubriendo el requisito');
    edit({ tipo: 'modificar', id: partes[1], datos: tx('n2', ['R2']), depende_de: [partes[0]] });
    edit({ tipo: 'unir', id: partes[0], con: partes[1], datos: tx('n') });
    assert.deepEqual(paso(partes[0]).cubre, ['R4', 'R2']);
    edit({ tipo: 'modificar', id: partes[0], datos: tx('n', []), depende_de: ['a2'] });
    assert.equal('cubre' in paso(partes[0]), false);
    // Omitir el único paso que lo cubre lo deja sin cubrir, y al final se dice
    orden(partes[0], 'omitir');
    const entrega = B.usar('completar_paso', { id: 'a2', resumen: 'r', resultado: 'ok' });
    await enEstado('a2', 'revision');
    orden('a2', 'opinar');
    assert.match((await C.usar('leer_entrega', { id: 'a2' })).t, /# Paso "a2"[^]*Requisitos de la SPEC que cubre: R1/);
    orden('a2', 'aprobar');
    await entrega;
    assert.match((await A.usar('continuar_plan')).t, /Ningún paso cubre estos requisitos de la SPEC: R4 \(Cuatro\)/);

    // Un cambio avisado cuando nadie atiende lo recibe quien continúe el plan
    crearManual(raiz, { titulo: 'A mano', pasos: 'uno\ndos', seguidos: false }, plan().id);
    ponerSpec(raiz, plan().id, 'docs/req.md');
    assert.match((await C.usar('continuar_plan')).t, /Tiene estos requisitos: R1 \(Uno\)[^]*solo con "id" y "cubre"/);
    assert.equal((await C.usar('revisar_paso', { id: 'uno', cubre: ['R1', 'R2', 'R4'] })).e, false);
    assert.equal(paso('uno').porCompletar, true, 'anotar los requisitos no completa el paso');
    // Un plan anterior a esta versión no los tiene guardados: se anotan al volver a adjuntar la SPEC
    const viejo = plan();
    delete viejo.requisitos;
    delete viejo.restoSpec;
    guardarPlan(raiz, viejo);
    assert.deepEqual([cobertura(plan()), cambiosSpec(raiz, plan())], [[], undefined]);
    ponerSpec(raiz, plan().id, 'docs/req.md');
    assert.deepEqual(estados(), { R1: 'pendiente', R2: 'pendiente', R4: 'pendiente' });
    ponerSpec(raiz, plan().id);
    assert.deepEqual(['requisitos' in plan(), 'cubre' in paso('uno')], [false, false]);
    archivarActual(raiz, plan().id);
  }
  { // Pasos en cola: el agente no se queda esperando por uno sin decidir si el usuario ya ha respondido en otro
    const C = sesion('COLA'), D = sesion('COLA2');
    /** Lo que responde, o "sigue esperando" si no lo hace en un tiempo prudencial. */
    const pronto = (r: Promise<{ t: string }>) => Promise.race([r.then(x => x.t), espera(6000).then(() => 'sigue esperando')]);
    await C.usar('ver_reglas');
    assert.equal((await C.usar('presentar_plan', { titulo: 'Cola', contexto: 'c', pasos: ['q1', 'q2', 'q3', 'q4', 'q5'].map(x => def(x, [], [x + '.ts'])) })).e, false);
    orden('q1', 'aceptar', { ejecutor: 'agente' });
    await C.usar('solicitar_aprobacion', { id: 'q1' });
    // Se acepta q3 mientras hace q1: al acabar, es lo primero que se le ofrece
    orden('q3', 'aceptar', { ejecutor: 'agente' });
    assert.match((await C.usar('completar_paso', { id: 'q1', resumen: 'r', resultado: 'ok' })).t, /disponibles: q3, q2, q4, q5\. Usa solicitar_aprobacion con "q3"/);
    // Aunque pida otro, no se queda esperando por él
    assert.match(await pronto(C.usar('solicitar_aprobacion', { id: 'q2' })), /TODAVÍA SIN DECIDIR[^]*con "q3"/);
    assert.deepEqual([paso('q2').estado, paso('q2').esperando], ['pendiente', false], 'no parece que el agente espere por él');
    assert.match((await C.usar('solicitar_aprobacion', { id: 'q3' })).t, /^APROBADO/);
    await C.usar('completar_paso', { id: 'q3', resumen: 'r', resultado: 'ok' });
    // Se acepta otro cuando ya estaba esperando
    let r = C.usar('solicitar_aprobacion', { id: 'q2' });
    await enEspera('q2');
    orden('q4', 'aceptar', { ejecutor: 'agente' });
    assert.match(await pronto(r), /TODAVÍA SIN DECIDIR[^]*con "q4"/);
    assert.equal(paso('q2').esperando, false);
    // Si acepta los dos, se hace el que se pidió y el otro sigue en cola
    orden('q2', 'aceptar', { ejecutor: 'agente' });
    assert.match(await pronto(C.usar('solicitar_aprobacion', { id: 'q2' })), /^APROBADO[^]*"q2"/);
    assert.match((await C.usar('completar_paso', { id: 'q2', resumen: 'r', resultado: 'ok' })).t, /disponibles: q4, q5\. Usa solicitar_aprobacion con "q4"/);
    await C.usar('solicitar_aprobacion', { id: 'q4' });
    await C.usar('completar_paso', { id: 'q4', resumen: 'r', resultado: 'ok' });
    // Lo mismo si pide cambios o una guía en otro paso
    assert.equal((await C.usar('presentar_plan', { titulo: 'Cola 2', contexto: 'c', pasos: [def('w1', [], ['w1.ts']), def('w2', [], ['w2.ts']), def('w3', [], ['w3.ts'])] })).e, false);
    r = C.usar('solicitar_aprobacion', { id: 'w1' });
    await enEspera('w1');
    orden('w2', 'cambios', { comentario: 'más corto' });
    assert.match(await pronto(r), /TODAVÍA SIN DECIDIR[^]*con "w2"/);
    assert.match((await C.usar('solicitar_aprobacion', { id: 'w2' })).t, /CAMBIOS PEDIDOS[^]*más corto/);
    await C.usar('revisar_paso', { id: 'w2', descripcion: 'corto' });
    r = C.usar('solicitar_aprobacion', { id: 'w1' });
    await enEspera('w1');
    orden('w3', 'aceptar', { ejecutor: 'guia' });
    assert.match(await pronto(r), /TODAVÍA SIN DECIDIR[^]*la guía de: w3/);
    await C.usar('entregar_guia', { id: 'w3', guia: 'g', fragmentos: [] });
    // Lo que se delega en otros no interrumpe, y otra sesión no se lleva la cola de quien lleva el plan
    r = C.usar('solicitar_aprobacion', { id: 'w1' });
    await enEspera('w1');
    orden('w2', 'aceptar', { ejecutor: 'sesion' });
    await espera(900);
    assert.equal(paso('w1').esperando, true);
    orden('w2', 'reasignar');
    orden('w1', 'omitir');
    assert.match(await pronto(r), /OMITIDO/);
    orden('w2', 'aceptar', { ejecutor: 'agente' });
    reabrir('w1');
    const ajena = D.usar('solicitar_aprobacion', { id: 'w1' });
    await enEspera('w1');
    await espera(900);
    assert.equal(paso('w1').esperando, true);
    orden('w1', 'omitir');
    assert.doesNotMatch(await pronto(ajena), /TODAVÍA SIN DECIDIR|sigue esperando/);
  }
  console.log('OK: servidores y hook de ' + AGENTE.producto);
} finally {
  await Promise.all(servidores.map(s => new Promise(ok => { s.on('exit', ok); s.kill(); })));
  fs.rmSync(raiz, { recursive: true, force: true });
}
