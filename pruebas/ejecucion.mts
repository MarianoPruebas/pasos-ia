// Prueba la ejecución de comandos y los commits con programas reales, en un proyecto temporal con Git.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { build } from 'esbuild';

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pasos ñ ')), f = (n: string) => path.join(raiz, n);
try {
  // Los módulos se empaquetan como en la extensión.
  const js = path.join(raiz, '..', path.basename(raiz) + '.cjs');
  await build({ stdin: { contents: "export * from './src/comprobar'; export * from './src/commit'; export * from './src/copias'; export * from './src/nucleo';", resolveDir: path.join(import.meta.dirname, '..') }, bundle: true, platform: 'node', format: 'cjs', outfile: js, conditions: ['claude'] });
  const m = createRequire(import.meta.url)(js);
  fs.rmSync(js);
  const probar = (comando: string, minutos = 1) => m.ejecutar(comando, raiz, minutos, () => {});
  const nodo = `"${process.execPath}"`;
  const script = (n: string, t: string) => { fs.writeFileSync(f(n), t); return `${nodo} ${n}`; };

  // A la vez, para tardar menos
  const largo = script('largo.cjs', "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => require(\"fs\").writeFileSync(\"vivo\", String(Date.now())), 100)'], { stdio: 'inherit' }); setInterval(() => {}, 1000)");
  const parada = probar(largo);
  setTimeout(parada.parar, 1500);
  const [bien, mal, nada, tiempo, para, acentos] = await Promise.all([
    probar(script('bien.cjs', "console.log('\\x1b[32mñ bien\\x1b[0m')")).fin,
    probar(script('mal.cjs', "for (let i = 0; i < 20000; i++) console.log('línea ' + i); console.error('ERROR final'); process.exitCode = 3")).fin,
    probar('programa-que-no-existe-7').fin, probar(script('t.cjs', 'setInterval(() => {}, 1000)'), 0.02).fin, parada.fin,
    probar(process.platform === 'win32' ? 'cd' : 'pwd').fin]);
  assert.deepEqual([bien.estado, bien.codigo, bien.salida], ['bien', 0, 'ñ bien']);
  assert.deepEqual([mal.estado, mal.codigo], ['mal', 3]);
  assert.match(mal.salida, /^\[\.\.\.\]\nlínea \d+\n[^]*línea 19999[^]*ERROR final$/);
  assert.ok(mal.salida.length < 4100);
  assert.equal(nada.estado, 'mal');
  assert.equal(tiempo.estado, 'tiempo');
  assert.equal(para.estado, 'parada');
  assert.equal(acentos.estado, 'bien', 'funciona en rutas con espacios y eñes');
  const vivo = fs.readFileSync(f('vivo'), 'utf8');
  await new Promise(r => setTimeout(r, 700));
  assert.equal(fs.readFileSync(f('vivo'), 'utf8'), vivo, 'al parar termina también lo que había lanzado');

  // Commits. El proyecto es una subcarpeta del repositorio.
  const repo = f('repo'), sub = path.join(repo, 'sub dir'), g = (n: string) => path.join(sub, n);
  fs.mkdirSync(path.join(sub, '.pasos'), { recursive: true });
  fs.writeFileSync(g('.pasos/.gitignore'), '*\n');
  const git = (...x: string[]) => execFileSync('git', ['-c', 'core.quotepath=false', ...x], { cwd: sub, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'principal', repo); git('config', 'user.name', 'p'); git('config', 'user.email', 'p@p'); git('config', 'commit.gpgsign', 'false'); git('config', 'core.autocrlf', 'false');
  assert.equal(m.hayGit(sub), false, 'todavía no hay commits');
  for (const n of ['mod.txt', 'borra.txt', 'sucio.txt', 'ajeno.txt', '[raro] x.txt']) fs.writeFileSync(g(n), 'v1\n');
  fs.writeFileSync(g('.gitignore'), 'ignorado.txt\n');
  git('add', '-A'); git('commit', '-qm', 'i');
  fs.writeFileSync(g('sucio.txt'), 'antes del paso\n');
  const paso = { id: 'a', titulo: 'A', descripcion: '', archivos: ['mod.txt', 'borra.txt', 'sucio.txt', 'nuevo ñ.txt', '[raro] x.txt', 'ignorado.txt'], depende_de: [], estado: 'hecho', revision: 1, esperando: false, vigilado: true, cambios: [] as unknown[] };
  const plan = { id: 'P', titulo: 'T', pasos: [paso] };
  m.prepararCopias(sub, plan, paso);
  for (const n of ['mod.txt', 'sucio.txt', 'nuevo ñ.txt', '[raro] x.txt', 'ignorado.txt']) fs.writeFileSync(g(n), 'v2\n');
  fs.rmSync(g('borra.txt'));
  paso.cambios = m.calcularCambios(sub, plan, paso, m.estadoGit(sub));
  assert.equal(paso.cambios.length, 6);
  fs.writeFileSync(g('mod.txt'), 'v3, después del paso\n');
  // El usuario tiene otra cosa preparada, que no debe entrar ni perderse
  fs.writeFileSync(g('ajeno.txt'), 'ajeno\n'); fs.writeFileSync(g('r x.txt'), 'x\n'); git('add', 'ajeno.txt');
  const c = await m.prepararCommit(sub, plan, paso);
  assert.deepEqual([c.rama, [...c.archivos].sort(), [...c.mezclados].sort()], ['principal', ['[raro] x.txt', 'borra.txt', 'mod.txt', 'nuevo ñ.txt', 'sucio.txt'], ['mod.txt', 'sucio.txt']]);
  // Un hook del repositorio lo rechaza: se dice por qué y no queda nada a medias
  const antes = git('status', '--porcelain'), pre = path.join(repo, '.git/hooks/pre-commit');
  fs.mkdirSync(path.dirname(pre), { recursive: true });
  fs.writeFileSync(pre, '#!/bin/sh\necho no pasa el estilo >&2\nexit 1\n', { mode: 0o755 });
  await assert.rejects(m.hacerCommit(sub, 'x', c.archivos), /no pasa el estilo/);
  assert.equal(git('status', '--porcelain'), antes);
  fs.rmSync(pre);
  const hash = await m.hacerCommit(sub, 'Título "con" ñ & $x', c.archivos);
  assert.equal(git('log', '-1', '--format=%h %s').trim(), `${hash} Título "con" ñ & $x`);
  assert.deepEqual(git('show', '--name-only', '--no-renames', '--format=', '-z', 'HEAD').split('\0').filter(Boolean).sort(), ['[raro] x.txt', 'borra.txt', 'mod.txt', 'nuevo ñ.txt', 'sucio.txt'].map(n => 'sub dir/' + n));
  assert.equal(git('status', '--porcelain'), 'M  "sub dir/ajeno.txt"\n?? "sub dir/r x.txt"\n');
  await assert.rejects(m.prepararCommit(sub, plan, paso), /ya están guardados en Git/);
  console.log('OK: comandos y commits');
} finally { fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
