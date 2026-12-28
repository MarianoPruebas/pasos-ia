// La relación entre los ids de Copilot y los de VS Code, con carpetas de datos como las suyas.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { idEnVsCode } from '../agentes/copilot/sesiones.ts';

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sesiones-')), id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const abiertas: DatabaseSync[] = [];
function crear(carpeta: string, valor?: string) {
  const d = path.join(raiz, 'agentSessionData', carpeta);
  fs.mkdirSync(d, { recursive: true });
  const db = new DatabaseSync(path.join(d, 'session.db'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE session_metadata (key TEXT, value TEXT, turn_id TEXT)');
  if (valor !== undefined) db.prepare('INSERT INTO session_metadata VALUES (?, ?, NULL)').run('defaultChatProviderData', valor);
  abiertas.push(db); // VS Code las tiene abiertas mientras se leen
}
try {
  // Igual en el perfil predeterminado y en los demás
  const almacen = path.join(raiz, 'User/globalStorage/local.x'), perfil = path.join(raiz, 'User/profiles/abc/globalStorage/local.x');
  assert.equal(await idEnVsCode(almacen, 'sdk-1'), undefined, 'un VS Code sin esas carpetas');
  crear(id(1), JSON.stringify({ sdkSessionId: 'sdk-1' }));
  crear(id(2), JSON.stringify({ sdkSessionId: 'sdk-2' }));
  crear(id(3), 'no es json');
  crear(id(4));
  crear('default-abc', JSON.stringify({ sdkSessionId: 'sdk-9' }));
  fs.mkdirSync(path.join(raiz, 'agentSessionData', id(5)));
  fs.mkdirSync(path.join(raiz, 'agentSessionData', id(6)));
  fs.writeFileSync(path.join(raiz, 'agentSessionData', id(6), 'session.db'), 'rota');
  assert.equal(await idEnVsCode(almacen, 'sdk-1'), id(1));
  assert.equal(await idEnVsCode(perfil, 'sdk-2'), id(2));
  assert.equal(await idEnVsCode(perfil, 'sdk-9'), undefined, 'solo carpetas de conversaciones');
  assert.equal(await idEnVsCode(almacen, 'otra'), undefined);
  console.log('OK: conversaciones de Copilot en VS Code');
} finally {
  for (const db of abiertas) db.close();
  fs.rmSync(raiz, { recursive: true, force: true });
}
