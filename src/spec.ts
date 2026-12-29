// La SPEC: el Markdown con la especificación de la que parte un plan. El plan guarda su ruta, no una copia.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AGENTE } from '#agente/agente';
import { conCerrojo, dentro, guardarPlan, leerPlan, terminado } from './nucleo.ts';
import type { Plan } from './nucleo.ts';

/** Ruta absoluta de la SPEC del plan, si sigue en el proyecto. */
export function archivoSpec(raiz: string, plan?: Plan): string | undefined {
  const abs = plan?.spec ? dentro(raiz, plan.spec) : undefined;
  return abs && fs.statSync(abs, { throwIfNoEntry: false })?.isFile() ? abs : undefined;
}

/** Comprueba que es un Markdown del proyecto y devuelve su ruta relativa, con "/". */
export function rutaSpec(raiz: string, archivo: string): string {
  const abs = dentro(raiz, archivo);
  if (!abs) throw new Error(`"${archivo}" no está dentro de este proyecto.`);
  const rel = path.relative(raiz, abs).split(path.sep).join('/');
  if (!/\.(md|markdown)$/i.test(rel) || /[\x00-\x1f"]/.test(rel)) throw new Error(`La SPEC debe ser un archivo Markdown (.md), y "${archivo}" no lo es.`);
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isFile()) throw new Error(`No existe el archivo "${rel}".`);
  return rel;
}

/** Adjunta una SPEC al plan actual, o la quita. Quien lleva el plan lo sabrá en su próxima llamada. */
export function ponerSpec(raiz: string, planId: string, archivo?: string) {
  const spec = archivo === undefined ? undefined : rutaSpec(raiz, archivo);
  conCerrojo(raiz, () => {
    const plan = leerPlan(raiz);
    if (plan?.id !== planId) throw new Error('El plan actual ha cambiado mientras decidías. Vuelve a intentarlo.');
    if (plan.pasos.every(terminado)) throw new Error('El plan ya está terminado.');
    if (plan.spec === spec) return;
    (plan.ediciones ??= []).push(spec
      ? `Ha adjuntado la SPEC "${spec}". Léela entera y no la modifiques. Si un paso sin empezar no encaja con ella, ajústalo con revisar_paso; si falta trabajo o algo la contradice, díselo en el chat.`
      : `Ha quitado la SPEC "${plan.spec}": el plan ya no se guía por ella.`);
    if (spec) plan.spec = spec; else delete plan.spec;
    guardarPlan(raiz, plan);
  });
}

/** Lo que debe saber de la SPEC quien hace, continúa o revisa un paso. */
export function contarSpec(raiz: string, plan: Plan): string {
  if (!plan.spec) return '';
  return `# SPEC\n${archivoSpec(raiz, plan)
    ? `El plan parte de la SPEC "${plan.spec}". Léela entera antes de empezar. No la modifiques. Si contradice al paso, díselo al usuario en lugar de elegir tú.`
    : `El plan parte de la SPEC "${plan.spec}", pero ese archivo ya no está en el proyecto. Díselo al usuario.`}`;
}

/** Para una conversación nueva que cree el plan. */
export const encargoSpec = (spec: string) => `Crea el plan de ${AGENTE.marca} a partir de la SPEC "${spec}". Léela entera e investiga el proyecto. `
  + 'Si tiene preguntas abiertas, contradicciones o requisitos que no se pueden comprobar, pregúntame antes de presentar el plan. '
  + `Después llama a la herramienta ${AGENTE.herramienta('presentar_plan')} con "${spec}" en "spec", y empieza la descripción de cada paso con los requisitos que cubre. No modifiques la SPEC.`;
