// Prueba los servidores MCP (uno por sesión) y el hook reales en un proyecto temporal.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { ordenar, leerPlan } from '../src/nucleo.ts';

const dist = path.join(import.meta.dirname, '..', 'dist');
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pasos ñ '));
const bin = path.join(raiz, '.pasos', 'bin');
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
    /** Como Claude Code: pasa por el hook y llama con los argumentos que este devuelve. */
    usar: async (name: string, args: object = {}) => {
      const h = await hook(id, `mcp__pasos__${name}`, { ...args, _sesion: 'falsa' });
      const r = (await rpc('tools/call', { name, arguments: h.updatedInput })).result;
      return { t: r.content[0].text as string, e: r.isError as boolean };
    },
    puede: async (tool = 'Edit', input: object = { file_path: path.join(raiz, 'src/a.ts') }) => (await hook(id, tool, input))?.permissionDecision !== 'deny',
  };
}

try {
  const A = sesion('A'), B = sesion('B');
  assert.equal((await A.rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  const { instructions } = (await A.rpc('initialize')).result;
  assert.ok(instructions.length < 4096, `Claude Code cortaría las instrucciones: ${instructions.length}`);
  assert.equal((await A.rpc('tools/list')).result.tools.length, 7);

  // Sin plan
  assert.deepEqual(await Promise.all([A.puede(), A.puede('Bash', { command: 'ls' }), A.puede('Write', { file_path: path.join(os.tmpdir(), 'x') })]), [false, false, true]);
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
  assert.deepEqual(await Promise.all([A.puede(), B.puede(), A.puede('Bash', { command: 'npm test' }), A.puede('Bash', { command: 'echo > .pasos/pausa' }),
    A.puede('Edit', { file_path: path.join(raiz, '.pasos/plan.json') }), A.puede('Edit', { file_path: path.join(raiz, '.claude/settings.local.json') })]),
  [true, false, true, false, false, false]);
  assert.equal((await B.usar('completar_paso', { id: 'a', resumen: 'r' })).e, true, 'otra sesión no completa mi paso');
  await A.usar('completar_paso', { id: 'a', resumen: 'hecho a' });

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
  assert.equal((await A.usar('completar_paso', { id: 'c', resumen: 'r' })).e, true, 'el agente no completa el paso del usuario');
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
  const fin = B.usar('completar_paso', { id: 'b', resumen: 'hecho b' });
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
  assert.match((await B.usar('completar_paso', { id: 'e', resumen: 'r' })).t, /reasignado/);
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
  fs.writeFileSync(path.join(raiz, '.pasos', 'plan.json'), JSON.stringify(viejo));
  assert.equal(await A.puede(), true);
  assert.equal((await A.usar('completar_paso', { id: 'a', resumen: 'r' })).e, false);
  fs.writeFileSync(path.join(raiz, '.pasos', 'pausa'), '');
  assert.equal(await A.puede(), true);
  console.log('OK: servidores y hook');
} finally {
  await Promise.all(servidores.map(s => new Promise(ok => { s.on('exit', ok); s.kill(); })));
  fs.rmSync(raiz, { recursive: true, force: true });
}
