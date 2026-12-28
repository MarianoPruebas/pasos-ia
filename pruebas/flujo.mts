// Prueba los servidores MCP (uno por sesión) y el hook reales en un proyecto temporal.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { AGENTE } from '#agente/agente';
import { anotarPrueba, anunciado, atendido, guardarPlan, ordenar, leerPlan, reiniciar, sinRecoger } from '../src/nucleo.ts';
import { editar } from '../src/edicion.ts';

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
  return {
    rpc, cancelar: () => mandar({ method: 'notifications/cancelled', params: { requestId: n } }),
    /** Como el agente: pasa por el hook y llama con los argumentos que este devuelve. */
    usar: async (name: string, args: object = {}) => {
      const h = await hook(id, AGENTE.herramienta(name), { ...args, _sesion: 'falsa' });
      const r = (await rpc('tools/call', { name, arguments: h.updatedInput })).result;
      return { t: r.content[0].text as string, e: r.isError as boolean };
    },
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
  assert.equal((await A.rpc('tools/list')).result.tools.length, 10);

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
  console.log('OK: servidores y hook de ' + AGENTE.producto);
} finally {
  await Promise.all(servidores.map(s => new Promise(ok => { s.on('exit', ok); s.kill(); })));
  fs.rmSync(raiz, { recursive: true, force: true });
}
