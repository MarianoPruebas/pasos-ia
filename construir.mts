// Genera una de las extensiones en salida/<nombre>. El agente se elige con --conditions=claude o --conditions=copilot.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { build } from 'esbuild';
import { AGENTE } from '#agente/agente';
import { MANIFIESTO } from './manifiesto.ts';

const aqui = import.meta.dirname, salida = path.join(aqui, 'salida', AGENTE.paquete);
const agente = process.execArgv.join(' ').includes('copilot') ? 'copilot' : 'claude';

fs.rmSync(salida, { recursive: true, force: true });
fs.mkdirSync(salida, { recursive: true });
fs.writeFileSync(path.join(salida, 'package.json'), JSON.stringify(MANIFIESTO, null, 2) + '\n');
fs.cpSync(path.join(aqui, 'media'), path.join(salida, 'media'), { recursive: true });
fs.copyFileSync(path.join(aqui, 'agentes', agente, 'README.md'), path.join(salida, 'README.md'));
await build({
  entryPoints: { extension: path.join(aqui, 'src/extension.ts'), servidor: path.join(aqui, 'src/servidor.ts'), hook: path.join(aqui, 'agentes', agente, 'hook.ts') },
  outdir: path.join(salida, 'dist'), outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', target: 'node18', format: 'cjs', external: ['vscode'], conditions: [agente], logLevel: 'warning',
});

if (process.argv.includes('--empaquetar')) {
  execFileSync(process.execPath, [path.join(aqui, 'node_modules/@vscode/vsce/vsce'), 'package', '--no-dependencies', '--allow-missing-repository', '--skip-license', '--out', path.join(aqui, `${AGENTE.paquete}.vsix`)], { cwd: salida, stdio: 'inherit' });
}
