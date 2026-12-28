// Prueba la búsqueda de versiones con respuestas simuladas de GitHub.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AGENTE } from '#agente/agente';
import { REPO, buscarVersion, descargar, esMayor } from '../src/version.ts';

assert.deepEqual([['v0.10.0', '0.9.9'], ['1.0.0', '0.9.9'], ['0.5.0', '0.5.0'], ['0.4.9', '0.5.0'], ['v1', '0.5.0'], ['v1.0.0-beta', '0.5.0']]
  .map(([a, b]) => esMayor(a, b)), [true, true, false, false, false, false]);

const vsix = Buffer.from('contenido');
const digest = 'sha256:' + createHash('sha256').update(vsix).digest('hex');
const url = `https://github.com/${REPO}/releases/download/v0.6.0/${AGENTE.paquete}.vsix`;
const publicada = (x = {}) => ({ tag_name: 'v0.6.0', html_url: 'h', assets: [{ name: `${AGENTE.paquete}.vsix`, browser_download_url: url, digest, ...x }] });
let respuesta: () => Response;
globalThis.fetch = async () => respuesta();

respuesta = () => Response.json(publicada());
const v = (await buscarVersion('0.5.0'))!;
assert.deepEqual([v.version, v.url], ['0.6.0', url]);
assert.equal(await buscarVersion('0.6.0'), undefined);
respuesta = () => Response.json({ ...publicada(), tag_name: "Release" });
await assert.rejects(buscarVersion("0.5.0"), /"Release", no es un número/);
respuesta = () => Response.json(publicada({ digest: null }));
await assert.rejects(buscarVersion('0.5.0'), /comprobar/);
respuesta = () => Response.json(publicada({ browser_download_url: 'https://github.com/otro/x/releases/download/a.vsix' }));
await assert.rejects(buscarVersion('0.5.0'), /comprobar/);
respuesta = () => Response.json({ ...publicada(), assets: [] });
await assert.rejects(buscarVersion('0.5.0'), /ningún .vsix/);
respuesta = () => new Response('', { status: 404 });
await assert.rejects(buscarVersion('0.5.0'), /público/);
respuesta = () => new Response(vsix);
assert.deepEqual(await descargar(v), vsix);
respuesta = () => new Response('alterado');
await assert.rejects(descargar(v), /dañada/);
console.log('OK: versiones');
