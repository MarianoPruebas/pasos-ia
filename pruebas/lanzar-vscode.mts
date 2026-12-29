// Ejecuta pruebas/vscode.cjs en un VS Code aislado, con perfil, extensiones y proyecto temporales.
// Sin argumentos prueba las dos extensiones a la vez; con "claude" o "copilot", solo esa.
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const PAQUETES: Record<string, string> = { claude: 'pasos-ia', copilot: 'stepnod-copilot' };
const LIMITE = 180_000;
const repo = path.join(import.meta.dirname, '..');

function buscarVsCode(): string {
  const { VSCODE_EJECUTABLE: elegido, LOCALAPPDATA, ProgramFiles } = process.env;
  const sitios = elegido ? [elegido] : [
    ...[LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs'), ProgramFiles].filter(x => !!x).map(d => path.join(d!, 'Microsoft VS Code', 'Code.exe')),
    '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
    '/usr/share/code/code',
  ];
  const f = sitios.find(x => fs.existsSync(x));
  if (!f) throw new Error('No se encuentra VS Code. Indica la ruta de su ejecutable en la variable VSCODE_EJECUTABLE.');
  return f;
}

function correr(programa: string, args: string[], env = process.env): Promise<{ codigo: number | null; salida: string }> {
  return new Promise((ok, mal) => {
    const p = spawn(programa, args, { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    p.stdout.on('data', d => { salida += d; });
    p.stderr.on('data', d => { salida += d; });
    const reloj = setTimeout(() => {
      salida += `\nCortado: ha tardado más de ${LIMITE / 1000} segundos.`;
      // En Windows, kill() dejaría abiertos los procesos hijos de VS Code.
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']); else p.kill();
    }, LIMITE);
    p.on('error', e => { clearTimeout(reloj); mal(e); });
    p.on('close', codigo => { clearTimeout(reloj); ok({ codigo, salida }); });
  });
}

/** Algunos procesos de VS Code tardan unos segundos en cerrarse y soltar sus archivos. */
async function borrar(dir: string) {
  for (let i = 0; ; i++) {
    try { return fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {
      if (i === 30) return console.warn(`No se ha podido borrar ${dir}: ${(e as Error).message}`);
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}

async function probar(agente: string, vscode: string): Promise<boolean> {
  const paquete = PAQUETES[agente], extension = path.join(repo, 'salida', paquete);
  const construido = await correr(process.execPath, [`--conditions=${agente}`, 'construir.mts', '--empaquetar']);
  if (construido.codigo !== 0) { console.error(`MAL: ${paquete} no se ha podido empaquetar\n${construido.salida}`); return false; }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${paquete}-`)), en = (...x: string[]) => path.join(dir, ...x);
  const escribir = (f: string, x: unknown) => { fs.mkdirSync(path.dirname(en(f)), { recursive: true }); fs.writeFileSync(en(f), JSON.stringify(x, null, 2)); };
  fs.mkdirSync(en('extensiones'));
  // La prueba comprueba que se conserva la configuración ajena del proyecto.
  escribir('proyecto/.claude/settings.local.json', { permissions: { allow: ['Bash(ls)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ajeno' }] }] } });
  escribir('proyecto/.mcp.json', { mcpServers: { otro: { command: 'node' } } });
  escribir('datos/User/settings.json', { 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none' });

  // VS Code da a cada extensión su propia API. La prueba la modifica, así que debe cargarse desde la carpeta de la extensión.
  const prueba = path.join(extension, 'prueba-vscode.cjs');
  fs.copyFileSync(path.join(repo, 'pruebas', 'vscode.cjs'), prueba);
  const env: NodeJS.ProcessEnv = {
    ...process.env, PASOS_RESULTADO: en('resultado.txt'), PASOS_EXTENSION: extension, PASOS_DATOS: en('datos'),
    PASOS_EXT: en('extensiones'), PASOS_VSIX: path.join(repo, `${paquete}.vsix`),
  };
  delete env.ELECTRON_RUN_AS_NODE; // si se lanza desde el terminal de otra aplicación de Electron
  const r = await correr(vscode, [
    en('proyecto'), `--user-data-dir=${en('datos')}`, `--extensions-dir=${en('extensiones')}`,
    `--extensionDevelopmentPath=${extension}`, `--extensionTestsPath=${prueba}`,
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates',
    // La prueba mide tiempos: que no se frene si la ventana queda tapada.
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ], env);
  fs.rmSync(prueba, { force: true });

  const resultado = fs.existsSync(en('resultado.txt')) ? fs.readFileSync(en('resultado.txt'), 'utf8') : 'La prueba no llegó a terminar.';
  if (r.codigo === 0 && resultado === 'OK') {
    await borrar(dir);
    console.log(`OK: ${paquete} dentro de VS Code`);
    return true;
  }
  fs.writeFileSync(en('salida.log'), r.salida);
  console.error(`MAL: ${paquete} dentro de VS Code (código ${r.codigo})\n${resultado}\nDetalles en ${dir}`);
  return false;
}

const pedido = process.argv[2];
if (pedido && !Object.hasOwn(PAQUETES, pedido)) throw new Error('Indica "claude", "copilot" o nada para probar las dos.');
const vscode = buscarVsCode();
console.log('Se abrirá VS Code. No uses el portapapeles hasta que termine: la prueba lo sobrescribe.');
const bien = await Promise.all((pedido ? [pedido] : Object.keys(PAQUETES)).map(a => probar(a, vscode)));
if (bien.includes(false)) process.exitCode = 1;
