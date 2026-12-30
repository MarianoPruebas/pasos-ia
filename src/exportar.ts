// El plan como documento Markdown, para una pull request o para enseñárselo a alguien.
import { AGENTE } from '#agente/agente';
import type { Ejecutor, Estado, Paso, Plan } from './nucleo.ts';
import { contarPrueba, terminado } from './nucleo.ts';
import type { EstadoRequisito } from './spec.ts';
import { cobertura } from './spec.ts';

const QUIEN: Record<Ejecutor, string> = {
  agente: AGENTE.nombre, sesion: `${AGENTE.nombre}, en otra sesión`, humano: 'el desarrollador', guia: `el desarrollador, con una guía de ${AGENTE.nombre}`,
};
const ESTADO: Record<Estado, string> = {
  hecho: 'Hecho', omitido: 'Omitido', revision: 'En revisión', comprobando: 'Comprobándose', en_desarrollo: 'En desarrollo', aceptado: 'En desarrollo',
  preparando_guia: 'En desarrollo', pendiente: 'Pendiente', cambios: 'Pendiente',
};
const REQUISITO: Record<EstadoRequisito, string> = { hecho: 'hecho', en_marcha: 'en marcha', pendiente: 'pendiente', sin_cubrir: 'sin cubrir', fuera: 'fuera del plan' };
const linea = (s: string) => s.replace(/\s+/g, ' ').trim();
// Lo que Markdown o Mermaid interpretarían dentro de un título.
const titulo = (s: string) => linea(s).replace(/[\\`*_[\]<>#|]/g, '\\$&');
const caja = (s: string) => linea(s).replace(/[#"<>&`\\]/g, c => `#${c.charCodeAt(0)};`);
const codigo = (s: string) => s.includes('`') ? `\`\` ${linea(s)} \`\`` : `\`${linea(s)}\``;

function diagrama(pasos: Paso[]): string {
  const n = new Map(pasos.map((p, i) => [p.id, `p${i}`]));
  return ['```mermaid', 'flowchart LR',
    ...pasos.map(p => `  ${n.get(p.id)}["${caja(p.titulo)}${p.critico ? ' (crítico)' : ''}"]${p.estado === 'hecho' ? ':::hecho' : p.estado === 'omitido' ? ':::omitido' : ''}`),
    ...pasos.flatMap(p => p.depende_de.map(d => `  ${n.get(d)} --> ${n.get(p.id)}`)),
    '  classDef hecho stroke:#2da44e,stroke-width:2px', '  classDef omitido stroke-dasharray:4', '```'].join('\n');
}

export function exportar(plan: Plan): string {
  const partes = [`# ${titulo(plan.titulo)}`, `${plan.pasos.filter(terminado).length} de ${plan.pasos.length} pasos completados.`];
  if (plan.spec) partes.push(`**SPEC:** ${codigo(plan.spec)}`);
  if (plan.contexto) partes.push(plan.contexto);
  if (plan.unPaso && plan.pasos.length === 1) partes.push(`**Por qué es un solo paso:** ${linea(plan.unPaso)}`);
  const requisitos = cobertura(plan), numero = (id: string) => plan.pasos.findIndex(p => p.id === id) + 1;
  if (requisitos.length) partes.push(`**Requisitos:**\n\n${requisitos.map(r => `- **${r.id}**${r.titulo ? ` ${titulo(r.titulo)}` : ''}: ${REQUISITO[r.estado]}${r.motivo ? ` (${linea(r.motivo)})` : ''}${r.pasos.length ? `. ${r.pasos.length === 1 ? 'Paso' : 'Pasos'} ${r.pasos.map(numero).join(', ')}` : ''}`).join('\n')}`);
  partes.push(diagrama(plan.pasos));
  plan.pasos.forEach((p, i) => {
    partes.push(`## ${i + 1}. ${titulo(p.titulo)}`, `**${ESTADO[p.estado]}**${p.ejecutor && p.estado !== 'omitido' ? `. Lo ${p.estado === 'hecho' ? 'hizo' : 'hace'} ${QUIEN[p.ejecutor]}.` : ''}`, p.descripcion);
    const suyos = requisitos.filter(r => p.cubre?.includes(r.id));
    if (suyos.length) partes.push(`**Cubre:** ${suyos.map(r => r.id).join(', ')}`);
    if (p.critico) partes.push(`**Paso crítico**${p.critico.motivo ? `: ${linea(p.critico.motivo)}` : '.'}`);
    const entregado = p.estado === 'hecho' || p.estado === 'revision';
    if (entregado && p.resumen) partes.push(`**Resultado:** ${p.resumen}`);
    if (entregado && p.resultado) partes.push(`**Comprobación, según ${AGENTE.nombre}:** ${p.resultado}`);
    else if (p.comprobacion) partes.push(`**Cómo se comprueba:** ${p.comprobacion}`);
    if (entregado && p.prueba) partes.push(`**Comprobación automática:** ${linea(contarPrueba(p.prueba))}`);
    else if (p.comando) partes.push(`**Comando de comprobación:** ${codigo(p.comando)}`);
    if (entregado && p.opinion?.estado === 'dada') partes.push(`**Segunda opinión:** ${linea(p.opinion.resumen!)}${p.opinion.hallazgos!.length ? `\n\n${p.opinion.hallazgos!.map(h => `- ${h.archivo ? `${codigo(h.archivo + (h.linea ? `:${h.linea}` : ''))}: ` : ''}${linea(h.texto)}`).join('\n')}` : ''}`);
    if (p.manual) partes.push(`**Comprobación manual:**\n\n${p.manual.map(m => `- [${entregado && m.bien ? 'x' : ' '}] ${linea(m.texto)}`).join('\n')}`);
    if (p.commit) partes.push(`**Commit:** ${codigo(p.commit.hash)}`);
    if (entregado && p.cambios?.length) partes.push(`**Archivos cambiados:**\n\n${p.cambios.map(c => `- ${codigo(c.archivo)} (${c.tipo})`).join('\n')}`);
    else if (p.archivos.length) partes.push(`**Archivos previstos:** ${p.archivos.map(codigo).join(', ')}`);
  });
  return partes.filter(Boolean).join('\n\n') + '\n';
}
