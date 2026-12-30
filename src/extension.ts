import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { CARPETA, Orden, Paso, Plan, REGLAS, anotarPrueba, archivosComunes, limpiarComando, atendido, sinRecoger, bloqueos, conCerrojo, dentro, enMarcha, enPausa, esDeHumano, guardarPlan, reiniciar, seApoyanEn, sesionDelPaso, leerPlan, ordenar, rutaPausa, terminado } from './nucleo';
import { deshacerArchivos, leerCopia, prepararDeshacer, recuperarArchivos, sePuedeDeshacer, sePuedeRecuperar } from './copias';
import { Archivado, borrarArchivado, leerArchivado, leerHistorial, retomar } from './historial';
import { hacerCommit, hayGit, prepararCommit } from './commit';
import { ejecutar } from './comprobar';
import { exportar } from './exportar';
import { PlanEscrito, archivarActual, crearManual } from './manual';
import { Edicion, deshacerCambio, editar, verUltimoCambio } from './edicion';
import { Gesto, proponer, resolverPropuesta, verPropuesta } from './propuesta';
import { archivoSpec, cambiosSpec, cobertura, dejarFuera, encargoSpec, ponerSpec, resolverCambioSpec, leerRequisitos, rutaSpec } from './spec';
import { AGENTE } from '#agente/agente';
import { abrirConversacion, abrirSesionExistente, esConversacion, revisarAgente } from '#agente/abrir';
import { DETALLE_ACTIVAR, actualizar, conectar, desconectar, incompatible } from '#agente/conexion';
import { estaActivo, guardarJson, leerJson } from './archivos';
import { Arreglo, Punto, buscarRestos, informe, quitarRestosDeMcp, revisar, versionNode } from './diagnostico';
import { Version, buscarVersion, descargar } from './version';

const CADA_MS = 6 * 3600_000;

const esArchivo = (abs?: string) => !!abs && !!fs.statSync(abs, { throwIfNoEntry: false })?.isFile();

/** Icono y texto de un paso en la vista lateral. Usa los mismos nombres que el diagrama (media/panel.js). */
function resumir(p: Paso & { sinAtender?: boolean; sinCompletar?: boolean }, bloqueado: boolean): [icono: string, texto: string, color?: string] {
  if (p.sinAtender) return ['debug-continue', `Falta que ${AGENTE.nombre} continúe`, 'charts.yellow'];
  switch (p.estado) {
    case 'hecho': return ['check', 'Hecho', 'charts.green'];
    case 'omitido': return ['dash', 'Omitido'];
    case 'cambios': return ['edit', 'Cambios pedidos', 'charts.blue'];
    case 'preparando_guia': return ['sync', `${AGENTE.nombre} prepara tu guía`, 'charts.blue'];
    case 'aceptado': return p.ejecutor === 'sesion' ? ['arrow-right', 'Falta iniciar la otra sesión', 'charts.yellow'] : ['check', 'Aceptado, en cola', 'charts.blue'];
    case 'comprobando': return ['beaker', 'Comprobando', 'charts.blue'];
    case 'revision': return p.prueba && p.prueba.estado !== 'bien' ? ['error', 'La comprobación no salió bien', 'charts.red'] : ['eye', 'Espera tu revisión', 'charts.yellow'];
    case 'en_desarrollo': if (p.peticion) return ['key', 'Pide tocar otros archivos', 'charts.yellow'];
      return esDeHumano(p) ? ['person', 'Te toca a ti', 'charts.yellow'] : ['sync', 'En desarrollo', 'charts.blue'];
  }
  if (bloqueado) return ['lock', 'Bloqueado'];
  if (p.sinCompletar) return ['edit', 'Sin completar'];
  return p.esperando ? ['bell-dot', 'Espera tu aprobación', 'charts.yellow'] : ['circle-large-outline', 'Listo para revisar', 'charts.yellow'];
}

function guiaMarkdown(p: Paso): string {
  const partes = [`# ${p.titulo}`, p.guia!.texto];
  if (p.critico) partes.push(`**Paso crítico**${p.critico.motivo ? `: ${p.critico.motivo}` : '.'}`);
  if (p.indicaciones) partes.push('## Lo que pediste', p.indicaciones);
  if (p.comprobacion) partes.push('## Cómo se comprueba', p.comprobacion);
  if (p.guia!.fragmentos.length) partes.push('## Código');
  for (const f of p.guia!.fragmentos) {
    // La valla debe ser más larga que cualquier serie de comillas invertidas del código.
    const valla = '`'.repeat(Math.max(3, ...[...f.codigo.matchAll(/`+/g)].map(m => m[0].length + 1)));
    partes.push(`### ${f.archivo}`, f.descripcion, `${valla}${path.extname(f.archivo).slice(1)}\n${f.codigo}\n${valla}`);
  }
  return partes.join('\n\n');
}

const PLANTILLA = `<!-- Reglas para los planes de ${AGENTE.nombre} en este proyecto. Escribe una por línea y guarda el archivo.
Lo que está dentro de este comentario no cuenta. Ejemplos:

- Las pruebas van siempre en un paso aparte.
- Los pasos que tocan la base de datos los hago yo.
- Ningún paso debe tocar más de cinco archivos.
-->

`;

const CONTINUAR = `Continúa el plan actual de ${AGENTE.marca}: llama a la herramienta ${AGENTE.herramienta('continuar_plan')} y sigue sus indicaciones.`;

interface Aviso { clave: string; texto: string; paso?: string; /** El agente está parado o te toca a ti. */ importante: boolean; /** Ofrece abrir el agente. */ continuar?: boolean }

/** Todo lo que merece un aviso en el estado actual del plan. La clave cambia cuando el motivo es nuevo. */
function avisosDe(plan: Plan & { nuevoOrden?: ReturnType<typeof verPropuesta>; pasos: (Paso & { decidible: boolean; deHumano: boolean; sinAtender: boolean })[] }): Aviso[] {
  const lista: Aviso[] = [];
  let parado: Paso | undefined;
  for (const p of plan.pasos) {
    if (p.sinAtender) parado ??= p;
    const poner = (motivo: string, texto: string, importante = true) => lista.push({ clave: `${p.id}/${p.revision}/${motivo}`, texto: `${texto}: ${p.titulo}`, paso: p.id, importante });
    if (p.esperando && p.decidible) poner('aprobar', `${AGENTE.nombre} espera tu aprobación`);
    if (p.estado === 'en_desarrollo' && p.peticion) poner(`permiso/${p.peticion.archivos}`, `${p.ejecutor === 'sesion' ? `Otra sesión de ${AGENTE.nombre}` : AGENTE.nombre} pide permiso para tocar otros archivos`);
    if (p.estado === 'revision') poner(`revision/${p.ronda}/${p.prueba?.cuando}`, p.prueba && p.prueba.estado !== 'bien' ? 'La comprobación no salió bien' : 'Paso terminado, espera tu revisión');
    if (p.estado === 'revision' && p.opinion?.estado === 'dada') poner(`opinion/${p.ronda}/${p.opinion.sesion}`, 'Segunda opinión lista');
    if (p.estado === 'en_desarrollo' && p.guia) poner('guia', 'Tu guía está lista');
    if (p.estado === 'hecho' && !p.revisar && (!p.deHumano || p.prueba)) poner('hecho', p.prueba?.estado === 'bien' ? 'Paso terminado y comprobado' : 'Paso terminado', false);
  }
  const x = plan.nuevoOrden;
  if (x?.estado === 'evaluada' && !x.caducada) lista.push({ clave: `propuesta/${x.n}`, texto: `${AGENTE.nombre} ha evaluado tu reorganización: ${{ viable: 'viable', con_cambios: 'viable con cambios', no_recomendable: 'no recomendable' }[x.veredicto!]}`, paso: Object.keys(x.conexiones)[0], importante: true });
  // Con abrir el agente una vez basta para todos.
  if (parado) lista.push({ clave: `${parado.id}/${parado.revision}/parado/${parado.ronda}`, texto: `${AGENTE.nombre} ya no está atendiendo el plan y falta que continúe: ${parado.titulo}`, paso: parado.id, importante: true, continuar: true });
  if (plan.pasos.every(terminado)) lista.push({ clave: `fin/${plan.pasos.map(p => p.revision)}`, texto: `Plan terminado: ${plan.titulo}`, importante: false });
  return lista;
}

export function activate(ctx: vscode.ExtensionContext) {
  const dist = path.join(ctx.extensionPath, 'dist');
  const raiz = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  let panel: vscode.WebviewPanel | undefined;
  let anterior = '';
  let planVisto: string | undefined;
  /** Avisos ya dados del plan actual. */
  let avisados: { plan?: string; claves: Set<string> } = { claves: new Set() };
  let panelListo = false;
  /** Paso que hay que seleccionar en el diagrama cuando esté cargado. */
  let elegir: string | undefined;
  /** Respuesta para el formulario de edición del diagrama. */
  let respuesta: { n: number; error?: string } | undefined;
  /** El diagrama debe mostrar el formulario para crear un plan. */
  let crear = false;
  /** Plan del historial que muestra el diagrama en lugar del actual. */
  let viendo: string | undefined;
  /** La comprobación en marcha. Van de una en una, para que no se estorben. */
  let probando: { clave: string; parar: () => void } | undefined;
  let salida: vscode.OutputChannel | undefined;

  const barra = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  barra.command = `${AGENTE.prefijo}.abrir`;
  ctx.subscriptions.push(barra);

  /** Lo que necesita el panel: el plan y qué se puede decidir en cada paso. */
  function vista() {
    const r = raiz();
    if (!r || !estaActivo(r)) return { activo: false, pausa: false };
    const plan = leerPlan(r);
    if (!plan) return { activo: true, pausa: enPausa(r) };
    return {
      activo: true, pausa: enPausa(r),
      plan: mostrar(r, plan),
    };
  }

  /** Desde cuándo nadie recoge cada decisión. Lo normal es que el agente tarde menos de un segundo. */
  const paradoDesde = new Map<string, number>();
  function sinAtender(r: string, plan: Plan): Set<string> {
    const claves = new Map((plan.pasos.some(sinRecoger) && !atendido(r, plan) ? plan.pasos.filter(sinRecoger) : []).map(p => [`${plan.id}/${p.id}/${p.revision}/${p.ronda}/${p.estado}`, p.id]));
    for (const c of paradoDesde.keys()) if (!claves.has(c)) paradoDesde.delete(c);
    for (const c of claves.keys()) if (!paradoDesde.has(c)) paradoDesde.set(c, Date.now());
    return new Set([...claves].filter(([c]) => Date.now() - paradoDesde.get(c)! > 2000).map(([, id]) => id));
  }

  /** Un plan del historial se muestra igual, pero en él no se decide nada. */
  function mostrar(r: string, plan: Plan, archivado = false) {
    const parados = archivado ? new Set<string>() : sinAtender(r, plan), alPulsar = !archivado && ajustes().get<boolean>('abrirSesionAlPulsar', true);
    return { ...plan, specExiste: !!archivoSpec(r, plan), cobertura: cobertura(plan), cambioSpec: archivado || plan.pasos.every(terminado) ? undefined : cambiosSpec(r, plan), atendido: !archivado && !!plan.manual && atendido(r, plan), ultimoCambio: undefined, cambioPlan: archivado ? undefined : verUltimoCambio(plan), propuesta: undefined, nuevoOrden: archivado ? undefined : verPropuesta(r, plan), pasos: plan.pasos.map(p => {
        const faltan = bloqueos(plan, p);
        const suya = sesionDelPaso(plan, p), enTerminal = !!suya && !!plan.terminales?.includes(suya.sesion);
        const decidible = !archivado && p.estado === 'pendiente' && !faltan.length;
        return {
          ...p, sinCompletar: !!plan.manual && !!p.porCompletar && p.estado === 'pendiente', sinAtender: parados.has(p.id), faltan, decidible, editable: !archivado && p.estado === 'pendiente', deHumano: esDeHumano(p),
          conSesion: !!suya, enTerminal, abreSesion: alPulsar && !!suya?.viva && !enTerminal,
          abribles: p.archivos.map(a => esArchivo(dentro(r, a))),
          // Dos trabajos a la vez sobre el mismo archivo se pisarían.
          choca: decidible ? plan.pasos.filter(o => o !== p && enMarcha(o) && archivosComunes(r, p, o).length).map(o => o.titulo) : [],
          deshacible: !archivado && sePuedeDeshacer(r, plan, p), recuperable: !archivado && sePuedeRecuperar(r, plan, p), seApoyan: seApoyanEn(plan, p).map(o => o.titulo),
          peticion: p.peticion && { ...p.peticion, choca: plan.pasos.filter(o => o !== p && enMarcha(o)
            && archivosComunes(r, { ...p, archivos: p.peticion!.archivos }, o).length).map(o => o.titulo) },
          // Lo guardado en Git se ve en el propio paso.
          paraCommit: !archivado && (p.estado === 'revision' || p.estado === 'hecho') && !p.commit && !!p.cambios?.length && hayGit(r),
          guia: p.guia && { ...p.guia, fragmentos: p.guia.fragmentos.map(f => {
            const abs = dentro(r, f.archivo);
            return { ...f, abrible: !!abs, existe: !!abs && fs.existsSync(abs) };
          }) },
        };
      }) };
  }

  async function intentar(f: () => unknown) {
    try { await f(); } catch (e) { void vscode.window.showErrorMessage(`${AGENTE.marca}: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** Con "archivado", lo busca en ese plan del historial. */
  function pasoActual(id: string, archivado?: string): { r: string; plan: Plan; paso: Paso } {
    const r = raiz();
    const plan = !r ? undefined : archivado ? leerArchivado(r, archivado)?.plan : leerPlan(r);
    const paso = plan?.pasos.find(p => p.id === id);
    if (!r || !plan || !paso) throw new Error('ese paso ya no existe.');
    return { r, plan, paso };
  }

  const ajustes = () => vscode.workspace.getConfiguration(AGENTE.prefijo);

  // Solo se ejecutan los comandos que el usuario ha visto y aceptado en este equipo. El plan es un archivo
  // del proyecto: podría llegar con un repositorio ajeno, o haberlo cambiado otro programa.
  const huellaComando = (r: string, comando: string) => createHash('sha256').update(JSON.stringify([r.toLowerCase(), comando])).digest('hex');
  const aprobados = () => ctx.workspaceState.get<string[]>('comandos', []);
  async function aprobarComando(r: string, comando?: string) {
    const c = limpiarComando(comando);
    if (c) await ctx.workspaceState.update('comandos', [...new Set([...aprobados(), huellaComando(r, c)])].slice(-300));
  }

  /** Ejecuta la comprobación del primer paso que la espere, y para la que ya no haga falta. */
  function comprobarPasos(r: string, plan: Plan | undefined) {
    const clave = (p: Paso) => `${r}/${plan!.id}/${p.id}/${p.revision}/${p.comando}`;
    const esperan = plan?.pasos.filter(p => p.estado === 'comprobando') ?? [];
    if (probando) {
      if (!esperan.some(p => clave(p) === probando!.clave)) probando.parar(); // reasignado, o cambió el plan
      return;
    }
    const p = esperan[0];
    if (!plan || !p) return;
    const comando = p.comando ?? '', planId = plan.id;
    if (!comando || !aprobados().includes(huellaComando(r, comando))) {
      anotarPrueba(r, planId, p.id, p.revision, { comando, estado: 'error', segundos: 0, cuando: Date.now(), salida: 'no has aprobado este comando en este equipo. Léelo y pulsa «Comprobar otra vez» si te parece bien' });
      return;
    }
    salida ??= vscode.window.createOutputChannel(`${AGENTE.producto}: comprobaciones`);
    const canal = salida, minutos = Math.max(1, ajustes().get<number>('minutosComprobacion', 10) || 10);
    canal.appendLine(`\n> ${comando}   (${p.titulo})`);
    const e = ejecutar(comando, r, minutos, t => canal.append(t));
    probando = { clave: clave(p), parar: e.parar };
    void e.fin.then(prueba => {
      canal.appendLine(`\n[${prueba.estado === 'error' ? prueba.salida : prueba.codigo === undefined ? prueba.estado : `código ${prueba.codigo}`}, ${prueba.segundos} s]`);
      return intentar(() => anotarPrueba(r, planId, p.id, p.revision, prueba));
    }).finally(() => { probando = undefined; refrescar(true); });
  }

  /** Guarda los archivos del paso en Git, con el mensaje que confirme el usuario. Si estaba en revisión, lo da por bueno. */
  async function commitPaso(id: string, revision: number, marcados?: number[]) {
    const { r, plan, paso } = pasoActual(id);
    if (paso.revision !== revision) return refrescar(true);
    if ((paso.estado !== 'revision' && paso.estado !== 'hecho') || paso.commit) throw new Error('ese paso no se puede guardar en Git ahora.');
    const c = await prepararCommit(r, plan, paso);
    sinGuardar(r, c.archivos);
    if (c.mezclados.length && await vscode.window.showWarningMessage('Este commit incluiría cambios que no son del paso', {
      modal: true, detail: `Estos archivos ya tenían cambios sin confirmar al empezar, o cambiaron después de terminar, y se guardarían enteros:\n${enumerar(c.mezclados)}`,
    }, 'Continuar') !== 'Continuar') return;
    const mensaje = (await vscode.window.showInputBox({
      title: `Commit en la rama ${c.rama}`, value: paso.titulo, ignoreFocusOut: true,
      prompt: `Se ${c.archivos.length === 1 ? 'guardará 1 archivo' : `guardarán ${c.archivos.length} archivos`}: ${c.archivos.slice(0, 6).join(', ')}${c.archivos.length > 6 ? ` y ${c.archivos.length - 6} más` : ''}. No se sube nada.`,
      validateInput: t => t.trim() ? undefined : 'Escribe un mensaje.',
    }))?.trim();
    if (!mensaje) return;
    const hoy = pasoActual(id);
    if (hoy.plan.id !== plan.id || hoy.paso.revision !== revision || hoy.paso.estado !== paso.estado || hoy.paso.ronda !== paso.ronda) throw new Error('el paso ha cambiado mientras escribías el mensaje. Vuelve a intentarlo.');
    sinGuardar(r, c.archivos);
    const hash = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Guardando el paso en Git' }, () => hacerCommit(r, mensaje, c.archivos));
    conCerrojo(r, () => {
      const p = leerPlan(r), x = p?.id === plan.id ? p.pasos.find(y => y.id === id && y.revision === revision) : undefined;
      if (x) { x.commit = { hash, rama: c.rama }; guardarPlan(r, p!); }
    });
    if (paso.estado === 'revision') await mandar({ plan: plan.id, id, revision, accion: 'aprobar', marcados });
    else refrescar(true);
    vscode.window.setStatusBarMessage(`Commit ${hash} hecho en ${c.rama}`, 5000);
  }

  async function mandar(o: Orden) {
    const r = raiz();
    if (!r) return;
    // Aceptar el paso, o pedir que se compruebe otra vez, es aprobar el comando que se está viendo.
    if (o.accion === 'aceptar' || o.accion === 'comprobar') await aprobarComando(r, o.comando);
    const aplicada = ordenar(r, { ...o, comentario: String((o as { comentario?: string }).comentario ?? '') } as Orden);
    refrescar(true);
    if (aplicada && o.accion === 'aceptar' && o.ejecutor === 'sesion') await abrirSesion(o.id);
    if (aplicada && o.accion === 'opinar') await abrirOpinion(o.id);
  }

  /** Abre una conversación nueva del agente con el encargo escrito. El usuario tiene que enviarlo. */
  function abrirSesion(id: string) {
    const { paso } = pasoActual(id);
    return abrirAgente(`Toma el paso ${paso.id} del plan de ${AGENTE.marca}: llama a la herramienta ${AGENTE.herramienta('tomar_paso')} con el id ${paso.id} y sigue sus indicaciones.`, `para que empiece "${paso.titulo}"`);
  }
  /** Abre una conversación nueva para que revise la entrega del paso. */
  function abrirOpinion(id: string) {
    const { paso } = pasoActual(id);
    return abrirAgente(`Dame una segunda opinión del paso ${paso.id} del plan de ${AGENTE.marca}: llama a la herramienta ${AGENTE.herramienta('leer_entrega')} con el id ${paso.id} y sigue sus indicaciones.`, `para que revise "${paso.titulo}"`);
  }
  async function abrirAgente(encargo: string, para: string) {
    if (await abrirConversacion(encargo)) {
      void vscode.window.showInformationMessage(`Pulsa Enter en ${AGENTE.elChat} ${para}.`, 'Copiar el encargo')
        .then(x => x && vscode.env.clipboard.writeText(encargo));
    } else {
      await vscode.env.clipboard.writeText(encargo);
      void vscode.window.showWarningMessage(`No se pudo abrir ${AGENTE.programa}. El encargo está copiado: pégalo en una conversación nueva.`);
    }
  }

  /** Va a la conversación en la que se hace o se hizo el paso. "sola": al pulsar la caja, sin que el usuario lo pida expresamente. */
  async function verSesion(id: string, sola = false, opinion = false) {
    const { plan, paso } = pasoActual(id, viendo), suya = !opinion ? sesionDelPaso(plan, paso) : paso.opinion?.sesion ? { sesion: paso.opinion.sesion } : undefined;
    if (!suya) { if (sola) return; throw new Error('ese paso no tiene una conversación que abrir.'); }
    const abierta = await sinTaparDiagrama(() => abrirSesionExistente(suya.sesion, ctx.globalStorageUri.fsPath));
    const texto = `No se encuentra la conversación de "${paso.titulo}". Puede que la hayas borrado o que no se abriera en este VS Code.`;
    if (!abierta) { if (sola) vscode.window.setStatusBarMessage(`${AGENTE.marca}: ${texto}`, 6000); else void vscode.window.showWarningMessage(texto); }
  }
  /** Si la conversación se abre encima del diagrama, la pasa al grupo de al lado. */
  let ultima = 0;
  async function sinTaparDiagrama(abrirla: () => Promise<boolean>) {
    const esta = ++ultima;
    const columna = panel?.visible ? panel.viewColumn : undefined;
    if (!await abrirla()) return false;
    // La pestaña puede tardar un momento en aparecer.
    for (let i = 0; columna && panel && esta === ultima && i < 30; i++) {
      const grupo = vscode.window.tabGroups.activeTabGroup;
      if (!panel.visible) {
        if (grupo.viewColumn === columna && esConversacion(grupo.activeTab)) await vscode.commands.executeCommand(`workbench.action.moveEditorTo${columna === 1 ? 'Right' : 'Left'}Group`);
        break;
      }
      if (grupo.viewColumn !== columna) break; // se ha abierto en otro grupo
      await new Promise(ok => setTimeout(ok, 100));
    }
    return true;
  }

  function fragmento(id: string, i: number) {
    const { r, paso } = pasoActual(id, viendo);
    const f = paso.guia?.fragmentos[i];
    if (!f) throw new Error('ese código ya no está disponible.');
    return { r, f };
  }
  async function copiar(id: string, i: number) {
    await vscode.env.clipboard.writeText(fragmento(id, i).f.codigo);
    vscode.window.setStatusBarMessage('Código copiado', 2000);
  }
  /** Abre el archivo; si no existe, lo prepara sin guardar para que el usuario lo revise. */
  async function abrirFragmento(id: string, i: number) {
    const { r, f } = fragmento(id, i);
    const abs = dentro(r, f.archivo);
    if (!abs) throw new Error('ese archivo está fuera del proyecto.');
    const existe = fs.existsSync(abs);
    const doc = await vscode.workspace.openTextDocument(existe ? vscode.Uri.file(abs) : vscode.Uri.file(abs).with({ scheme: 'untitled' }));
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false });
    if (!existe && !doc.getText()) await editor.edit(e => e.insert(new vscode.Position(0, 0), f.codigo));
  }

  /** Abre un archivo que el paso anuncia y que ya existe. */
  async function abrirArchivoPaso(id: string, i: number) {
    const { r, paso } = pasoActual(id, viendo);
    const abs = paso.archivos[i] === undefined ? undefined : dentro(r, paso.archivos[i]);
    if (!abs || !esArchivo(abs)) throw new Error('ese archivo no existe en el proyecto.');
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.One, preview: false });
  }

  /** Abre el archivo del que habla la segunda opinión, en su línea. */
  async function verHallazgo(id: string, i: number) {
    const { r, paso } = pasoActual(id, viendo), h = paso.opinion?.hallazgos?.[i], abs = h?.archivo && dentro(r, h.archivo);
    if (!abs || !esArchivo(abs)) throw new Error('ese archivo no existe en el proyecto.');
    const linea = Math.max(0, (h.linea ?? 1) - 1);
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.One, preview: false, selection: new vscode.Range(linea, 0, linea, 0) });
  }

  /** Los cambios sin guardar del editor se perderían, o volverían a escribirse encima. */
  function sinGuardar(r: string, archivos: string[]) {
    const rutas = new Set(archivos.map(a => path.join(r, a).toLowerCase()));
    const abiertos = vscode.workspace.textDocuments.filter(d => d.isDirty && rutas.has(d.uri.fsPath.toLowerCase()));
    if (abiertos.length) throw new Error(`tienes cambios sin guardar en ${abiertos.map(d => path.basename(d.uri.fsPath)).join(', ')}. Guárdalos o descártalos y vuelve a intentarlo.`);
  }
  const enumerar = (x: string[]) => x.slice(0, 12).map(a => `• ${a}`).join('\n') + (x.length > 12 ? `\n• y ${x.length - 12} más` : '');

  /** Devuelve los archivos de un paso a como estaban y lo deja pendiente. */
  async function deshacer(id: string, revision: number) {
    const { r, plan, paso } = pasoActual(id);
    if (paso.revision !== revision) return refrescar(true);
    if (!sePuedeDeshacer(r, plan, paso)) throw new Error('de ese paso no hay copias con las que deshacerlo.');
    const apoyados = seApoyanEn(plan, paso);
    if (apoyados.length) throw new Error(`antes tienes que deshacer o reasignar lo que se apoya en él: ${apoyados.map(p => p.titulo).join(', ')}.`);
    const d = prepararDeshacer(r, plan, paso);
    sinGuardar(r, d.vuelven.map(c => c.archivo));
    const partes = [d.vuelven.length ? `Volverán a como estaban antes del paso:\n${enumerar(d.vuelven.map(c => `${c.archivo}${c.tipo === 'nuevo' ? ' (se borrará)' : c.tipo === 'borrado' ? ' (se recuperará)' : ''}${c.anunciado ? '' : ', no anunciado'}`))}`
      : 'No hay archivos que devolver. El paso quedará pendiente.'];
    if (d.tocados.length) partes.push(`Estos cambiaron después de terminar el paso, y también se perdería ese cambio:\n${enumerar(d.tocados)}`);
    if (d.sinCopia.length) partes.push(`De estos no hay copia y se quedarán como están:\n${enumerar(d.sinCopia)}`);
    if (paso.estado === 'en_desarrollo') partes.push(`${AGENTE.nombre} dejará de trabajar en este paso.`);
    partes.push('No se deshacen los commits ni lo que hicieran los comandos fuera de estos archivos. Podrás recuperar los cambios hasta que el paso vuelva a empezar.');
    const conservar = 'Conservar los cambiados después';
    const x = await vscode.window.showWarningMessage(`¿Deshacer "${paso.titulo}"?`, { modal: true, detail: partes.join('\n\n') },
      d.tocados.length ? 'Deshacer todo' : 'Deshacer', ...(d.tocados.length ? [conservar] : []));
    if (!x) return;
    const archivos = d.vuelven.map(c => c.archivo).filter(a => x !== conservar || !d.tocados.includes(a));
    sinGuardar(r, archivos);
    conCerrojo(r, () => {
      const hoy = leerPlan(r), p = hoy?.pasos.find(y => y.id === id);
      if (!hoy || !p || hoy.id !== plan.id || p.revision !== paso.revision || p.estado !== paso.estado || p.ronda !== paso.ronda || seApoyanEn(hoy, p).length) {
        throw new Error('el plan ha cambiado mientras decidías. Vuelve a intentarlo.');
      }
      // Lo que haya cambiado con el aviso abierto no salía en él.
      const ahora = prepararDeshacer(r, hoy, p);
      if (String(ahora.tocados) !== String(d.tocados) || String(ahora.vuelven.map(c => c.archivo)) !== String(d.vuelven.map(c => c.archivo))) {
        throw new Error('algún archivo ha cambiado mientras decidías. Vuelve a intentarlo.');
      }
      deshacerArchivos(r, hoy, p, archivos);
      reiniciar(p);
      p.deshecho = true;
      // Quien esperaba la aprobación de un paso que ahora vuelve a estar bloqueado debe enterarse.
      for (const o of hoy.pasos) if (o.esperando && bloqueos(hoy, o).length) o.esperando = false;
      guardarPlan(r, hoy);
    });
    refrescar(true);
  }

  async function recuperar(id: string, revision: number) {
    const { r } = pasoActual(id);
    conCerrojo(r, () => {
      const { plan, paso } = pasoActual(id);
      if (paso.revision !== revision || !sePuedeRecuperar(r, plan, paso)) throw new Error('los cambios de ese paso ya no se pueden recuperar.');
      const previo = recuperarArchivos(r, plan, paso);
      plan.pasos[plan.pasos.indexOf(paso)] = { ...previo, depende_de: paso.depende_de, motivos: paso.motivos, revision: paso.revision + 1, esperando: false }; // el orden pudo editarse después
      guardarPlan(r, plan);
    });
    refrescar(true);
  }

  /** Cambia el plan. "n" identifica el formulario que espera la respuesta; sin él, los fallos se avisan aparte. */
  async function editarPlan(e: Edicion, n?: number) {
    const r = raiz();
    if (!r) return;
    if (e.tipo === 'quitar') {
      const { paso } = pasoActual(e.id);
      if (await vscode.window.showWarningMessage(`¿Quitar "${paso.titulo}" del plan?`, { modal: true, detail: 'Lo que iba después esperará a los pasos que iban antes. Podrás recuperarlo con «Deshacer cambio» mientras no hagas otro cambio en el plan.' }, 'Quitar') !== 'Quitar') return;
    }
    let hecho: ReturnType<typeof editar>;
    try { hecho = editar(r, e); } catch (x) {
      if (n === undefined) throw x;
      respuesta = { n, error: (x as Error).message };
      return refrescar(true);
    }
    if (n !== undefined) respuesta = { n };
    elegir = hecho.id;
    refrescar(true);
    if (!hecho.terminado) return;
    const continuar = `Abrir ${AGENTE.nombre}`;
    if (await vscode.window.showInformationMessage(`El plan ya había terminado, así que puede que ${AGENTE.nombre} no vea el paso nuevo. Pídele "continúa el plan de ${AGENTE.marca}" en su conversación o abre otra.`, continuar) === continuar) {
      await abrirAgente(CONTINUAR, 'para que continúe el plan');
    }
  }

  /** Crea el plan que ha escrito el usuario. El que hubiera pasa al historial. */
  async function crearPlan(e: PlanEscrito, n: number) {
    const r = raiz();
    if (!r) return;
    try {
      const hoy = leerPlan(r), aMedias = hoy?.pasos.filter(enMarcha) ?? [];
      if (hoy && !hoy.pasos.every(terminado) && await vscode.window.showWarningMessage(`¿Sustituir "${hoy.titulo}" por tu plan?`, {
        modal: true, detail: [aMedias.length ? `${AGENTE.nombre} dejará de trabajar en: ${aMedias.map(p => p.titulo).join(', ')}.` : '', 'El plan actual no está terminado. Pasará al historial, y podrás retomarlo. Los archivos del proyecto no cambian.'].filter(Boolean).join('\n\n'),
      }, 'Sustituir') !== 'Sustituir') throw new Error('No se ha creado: sigue el plan que había.');
      planVisto = crearManual(r, e, hoy?.id).id;
      respuesta = { n };
    } catch (x) { respuesta = { n, error: (x as Error).message }; }
    abrir();
  }
  async function archivarPlan(r: string) {
    const hoy = leerPlan(r), aMedias = hoy?.pasos.filter(enMarcha) ?? [];
    if (!hoy) throw new Error('no hay ningún plan que archivar.');
    if (await vscode.window.showWarningMessage(`¿Archivar "${hoy.titulo}"?`, { modal: true, detail: [
      aMedias.length ? `${AGENTE.nombre} dejará de trabajar en: ${aMedias.map(p => p.titulo).join(', ')}.` : '', 'Pasará a «Planes anteriores». Los archivos del proyecto no cambian.',
    ].filter(Boolean).join('\n\n') }, 'Archivar') === 'Archivar') archivarActual(r, hoy.id);
  }

  /** La SPEC que elige el usuario: el archivo que ha pulsado en el explorador o uno de los Markdown del proyecto. */
  async function elegirSpec(r: string, arg: unknown, title: string): Promise<string | undefined> {
    let spec: string | undefined;
    if (arg instanceof vscode.Uri) spec = rutaSpec(r, arg.fsPath);
    else {
      const todos = (await vscode.workspace.findFiles(new vscode.RelativePattern(r, '**/*.{md,markdown}'), `**/{node_modules,.git,${CARPETA}}/**`, 1000))
        .map(u => path.relative(r, u.fsPath).split(path.sep).join('/'));
      if (!todos.length) throw new Error('este proyecto no tiene ningún archivo Markdown (.md). Escribe la SPEC y guárdala en él.');
      // Primero los que parecen una SPEC por su nombre.
      const parece = (f: string) => /spec|especificaci|requisitos/i.test(path.basename(f)) ? 0 : 1;
      todos.sort((a, b) => parece(a) - parece(b) || a.localeCompare(b));
      spec = await vscode.window.showQuickPick(todos, { title, placeHolder: 'Archivo Markdown con la especificación' });
    }
    if (spec) sinGuardar(r, [spec]); // el agente lee lo que hay en el disco
    return spec;
  }
  /** Abre una conversación nueva para que el agente cree el plan. El que hubiera sigue hasta que lo presente. */
  async function planDesdeSpec(r: string, arg?: unknown) {
    if (!estaActivo(r)) throw new Error('no está activado en este proyecto. Actívalo antes de crear un plan.');
    const hoy = leerPlan(r);
    if (hoy?.manual && !hoy.pasos.every(terminado)) throw new Error(`el plan actual, "${hoy.titulo}", lo has creado tú y no está terminado. Archívalo antes con «Archivar el plan actual», o usa «Adjuntar una SPEC al plan actual».`);
    const spec = await elegirSpec(r, arg, 'Crear un plan desde una SPEC');
    if (spec) await abrirAgente(encargoSpec(spec), `para que cree el plan desde "${spec}"`);
  }
  async function adjuntarSpec(r: string, arg?: unknown) {
    const plan = leerPlan(r);
    if (!plan) throw new Error('todavía no hay ningún plan. Para empezar uno, usa «Crear un plan desde una SPEC».');
    const spec = await elegirSpec(r, arg, `Adjuntar una SPEC a "${plan.titulo}"`);
    if (spec) ponerSpec(r, plan.id, spec);
  }
  function quitarSpec(r: string) {
    const plan = leerPlan(r);
    if (!plan?.spec) throw new Error('el plan actual no tiene ninguna SPEC.');
    ponerSpec(r, plan.id);
  }
  /** Abre la SPEC, por el requisito que se pida si sigue en ella. */
  async function verSpec(requisito?: string) {
    const r = raiz(), plan = r && (viendo ? leerArchivado(r, viendo)?.plan : leerPlan(r)), abs = r && plan && archivoSpec(r, plan);
    if (!abs) throw new Error('esa SPEC ya no está en el proyecto.');
    // Se busca en el documento de VS Code: puede tener cambios sin guardar, o tardar un momento en ver los del disco.
    const doc = requisito === undefined ? undefined : await vscode.workspace.openTextDocument(abs);
    const buscar = () => doc && leerRequisitos(doc.getText()).requisitos.find(x => x.id === requisito)?.linea;
    let linea = buscar();
    for (let i = 0; doc && linea === undefined && i < 20; i++) { await new Promise(ok => setTimeout(ok, 100)); linea = buscar(); }
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.One, preview: false, ...(linea === undefined ? {} : { selection: new vscode.Range(linea, 0, linea, 0) }) });
  }
  /** Lo que decide el usuario cuando la SPEC cambia a mitad del plan. */
  async function decidirCambioSpec(planId: string, clave: string, contarlo: boolean) {
    const r = raiz(), plan = r && leerPlan(r);
    if (!plan) return;
    if (contarlo) sinGuardar(r, [plan.spec!]);
    try { resolverCambioSpec(r, planId, clave, contarlo); } finally { refrescar(true); }
    if (contarlo && !atendido(r, plan)) await abrirAgente(CONTINUAR, 'para que ajuste el plan a la SPEC');
  }
  function decidirRequisito(planId: string, id: string, fuera: boolean) {
    const r = raiz();
    if (!r) return;
    try { dejarFuera(r, planId, id, fuera); } finally { refrescar(true); }
  }

  /** Pone o quita la marca de crítico. El motivo es opcional. */
  async function marcarPaso(id: string) {
    const { plan, paso } = pasoActual(id), critico = !paso.critico;
    const motivo = critico ? await vscode.window.showInputBox({ title: `Marcar "${paso.titulo}" como crítico`, prompt: 'Qué pasaría si sale mal (opcional)', placeHolder: 'Por ejemplo: se perderían los pedidos', ignoreFocusOut: true }) : undefined;
    if (critico && motivo === undefined) return; // se ha echado atrás
    await editarPlan({ plan: plan.id, revisiones: { [id]: paso.revision }, tipo: 'marcar', id, critico, motivo });
  }

  /** Mueve pasos o conexiones en el diagrama. El plan no cambia hasta que el usuario lo aplica. */
  function moverPasos(plan: string, g: Gesto) {
    const r = raiz();
    if (!r) return;
    try { proponer(r, plan, g); } finally { refrescar(true); }
  }
  /** Deshace la última edición del plan, o la rehace. No toca los archivos del proyecto. */
  function revertirCambio(plan: string, cuando: number) {
    const r = raiz();
    if (!r) return;
    try { elegir = deshacerCambio(r, plan, cuando); } finally { refrescar(true); }
  }
  function decidirPropuesta(plan: string, n: number, accion: 'aplicar' | 'ajustada' | 'descartar') {
    const r = raiz();
    if (!r) return;
    try { resolverPropuesta(r, plan, n, accion); } finally { refrescar(true); }
  }

  // Una de las dos versiones de un archivo que cambió en un paso. "ronda" evita que VS Code reutilice la anterior.
  type Copia = { plan: string; paso: string; lado: 'antes' | 'despues'; archivo: string; ronda?: number };
  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(`${AGENTE.paquete}-copia`, {
    provideTextDocumentContent: uri => {
      const c = JSON.parse(uri.query) as Copia, r = raiz();
      const f = r && leerCopia(r, c.plan, c.paso, c.lado, c.archivo);
      if (!f) return 'Esta copia ya no está disponible.';
      return f.datos?.includes(0) ? '(archivo binario)' : f.datos?.toString('utf8').replace(/^\uFEFF/, '') ?? '';
    },
  }));
  function lados(id: string, i: number) {
    const { plan, paso } = pasoActual(id, viendo);
    const c = paso.cambios?.[i];
    if (!c?.visible) throw new Error('de ese archivo no hay una versión anterior con la que comparar.');
    const uri = (lado: Copia['lado']) => vscode.Uri.from({ scheme: `${AGENTE.paquete}-copia`, path: '/' + c.archivo, query: JSON.stringify({ plan: plan.id, paso: paso.id, lado, archivo: c.archivo, ronda: paso.ronda } satisfies Copia) });
    return { c, paso, antes: uri('antes'), despues: uri('despues') };
  }
  async function verCambio(id: string, i: number) {
    const { c, paso, antes, despues } = lados(id, i);
    await vscode.commands.executeCommand('vscode.diff', antes, despues, `${c.archivo} (${paso.titulo})`, { viewColumn: vscode.ViewColumn.One, preview: true });
  }
  async function verCambios(id: string) {
    const { r, paso } = pasoActual(id, viendo);
    const visibles = (paso.cambios ?? []).map((c, i) => ({ c, i })).filter(x => x.c.visible);
    if (visibles.length === 1) return verCambio(id, visibles[0].i);
    await vscode.commands.executeCommand('vscode.changes', `Cambios de "${paso.titulo}"`, visibles.map(({ c, i }) => {
      const { antes, despues } = lados(id, i);
      return [vscode.Uri.file(path.join(r, c.archivo)), c.tipo === 'nuevo' ? undefined : antes, c.tipo === 'borrado' ? undefined : despues];
    }));
  }

  /** Cómo le gusta ver el diagrama al usuario. Vale para todos sus proyectos. */
  const guardarPrefs = (p: { compacta?: unknown; vertical?: unknown; ancho?: unknown; revisar?: unknown }) =>
    ctx.globalState.update('vista', { compacta: !!p.compacta, vertical: !!p.vertical, ancho: Number(p.ancho) || 380, revisar: p.revisar !== false });

  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(`${AGENTE.paquete}-guia`, {
    provideTextDocumentContent: uri => {
      const { plan, paso: id } = JSON.parse(uri.query) as { plan: string; paso: string };
      const r = raiz(), p = r ? [leerPlan(r), leerArchivado(r, plan)?.plan].find(x => x?.id === plan)?.pasos.find(x => x.id === id) : undefined;
      return p?.guia ? guiaMarkdown(p) : 'Esta guía ya no está disponible.';
    },
  }));
  async function verGuia(id: string) {
    const { plan, paso } = pasoActual(id, viendo);
    await vscode.commands.executeCommand('markdown.showPreview',
      vscode.Uri.from({ scheme: `${AGENTE.paquete}-guia`, path: `/${plan.id}-${paso.revision}/Guía de ${paso.id}.md`, query: JSON.stringify({ plan: plan.id, paso: paso.id }) }));
  }

  type PasoVisto = NonNullable<ReturnType<typeof vista>['plan']>['pasos'][number];
  const cambiaLista = new vscode.EventEmitter<void>();
  const pasosLista = () => { try { return vista().plan?.pasos ?? []; } catch { return []; } };
  const lista = vscode.window.createTreeView<PasoVisto>(`${AGENTE.prefijo}.lista`, { treeDataProvider: {
    onDidChangeTreeData: cambiaLista.event,
    getChildren: p => p ? [] : pasosLista(),
    getTreeItem: p => {
      const [icono, texto, color] = resumir(p, p.faltan.length > 0);
      const item = new vscode.TreeItem(p.titulo);
      item.id = p.id;
      item.description = p.critico ? `${texto}. Crítico` : texto;
      item.tooltip = `${p.titulo}: ${item.description}`;
      item.iconPath = new vscode.ThemeIcon(icono, color ? new vscode.ThemeColor(color) : undefined);
      item.command = { command: `${AGENTE.prefijo}.abrir`, title: 'Ver en el diagrama', arguments: [p.id] };
      return item;
    },
  } });
  const fecha = (iso: string) => new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  const planesLista = () => { const r = raiz(); try { return r ? leerHistorial(r) : []; } catch { return []; } };
  const historial = vscode.window.createTreeView<Archivado>(`${AGENTE.prefijo}.historial`, { treeDataProvider: {
    onDidChangeTreeData: cambiaLista.event,
    getChildren: a => a ? [] : planesLista(),
    getTreeItem: ({ cuando, plan }) => {
      const hechos = plan.pasos.filter(terminado).length, fin = hechos === plan.pasos.length;
      const item = new vscode.TreeItem(plan.titulo);
      item.id = plan.id;
      item.description = `${fecha(cuando)}, ${fin ? 'terminado' : `${hechos} de ${plan.pasos.length}`}`;
      item.tooltip = `${plan.titulo}: ${item.description}`;
      item.iconPath = new vscode.ThemeIcon(fin ? 'check' : 'history');
      item.contextValue = fin ? 'terminado' : 'incompleto';
      item.command = { command: `${AGENTE.prefijo}.verPlan`, title: 'Ver este plan', arguments: [plan.id] };
      return item;
    },
  } });
  ctx.subscriptions.push(historial);

  // Al pulsar el icono se abre también el diagrama. Al arrancar no: VS Code restaura la vista que quedó abierta.
  const inicio = Date.now();
  ctx.subscriptions.push(cambiaLista, lista, lista.onDidChangeVisibility(e => {
    if (e.visible && Date.now() - inicio > 3000 && pasosLista().length) abrir();
  }));

  function abrir(id?: unknown, plan?: string) {
    if (typeof id === 'string') elegir = id;
    viendo = plan;
    if (panel) {
      panel.reveal(undefined, true);
      return refrescar(true);
    }
    panelListo = false;
    panel = vscode.window.createWebviewPanel(AGENTE.prefijo, AGENTE.producto,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')] });
    const w = panel.webview;
    const uri = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', f));
    const nonce = randomBytes(16).toString('hex');
    panel.onDidDispose(() => { panel = undefined; panelListo = false; });
    w.onDidReceiveMessage(m => {
      if (m.tipo === 'listo') { panelListo = true; refrescar(true); }
      if (m.tipo === 'activar') void vscode.commands.executeCommand(`${AGENTE.prefijo}.activar`);
      if (m.tipo === 'orden') void intentar(() => mandar(m.orden));
      if (m.tipo === 'marcar') void intentar(() => marcarPaso(m.id));
      if (m.tipo === 'editar') void intentar(() => editarPlan(m.edicion, m.n));
      if (m.tipo === 'mover') void intentar(() => moverPasos(m.plan, m.gesto));
      if (m.tipo === 'revertirCambio') void intentar(() => revertirCambio(m.plan, m.cuando));
      if (m.tipo === 'propuesta') void intentar(() => decidirPropuesta(m.plan, m.n, m.accion));
      if (m.tipo === 'crearPlan') void intentar(() => crearPlan(m.escrito, m.n));
      if (m.tipo === 'desdeSpec') void vscode.commands.executeCommand(`${AGENTE.prefijo}.desdeSpec`);
      if (m.tipo === 'verSpec') void intentar(() => verSpec(m.id));
      if (m.tipo === 'cambioSpec') void intentar(() => decidirCambioSpec(m.plan, m.clave, m.contarlo === true));
      if (m.tipo === 'requisito') void intentar(() => decidirRequisito(m.plan, m.id, m.fuera === true));
      if (m.tipo === 'completar') void intentar(() => abrirAgente(CONTINUAR, 'para que complete tu plan'));
      if (m.tipo === 'continuar') void intentar(() => abrirAgente(CONTINUAR, 'para que continúe el plan'));
      if (m.tipo === 'abrirSesion') void intentar(() => abrirSesion(m.id));
      if (m.tipo === 'verSesion') void intentar(() => verSesion(m.id, m.sola === true, m.opinion === true));
      if (m.tipo === 'abrirOpinion') void intentar(() => abrirOpinion(m.id));
      if (m.tipo === 'verHallazgo') void intentar(() => verHallazgo(m.id, m.i));
      if (m.tipo === 'verGuia') void intentar(() => verGuia(m.id));
      if (m.tipo === 'copiar') void intentar(() => copiar(m.id, m.i));
      if (m.tipo === 'abrirArchivoPaso') void intentar(() => abrirArchivoPaso(m.id, m.i));
      if (m.tipo === 'deshacer') void intentar(() => deshacer(m.id, m.revision));
      if (m.tipo === 'commit') void intentar(() => commitPaso(m.id, m.revision, m.marcados));
      if (m.tipo === 'pararPrueba') probando?.parar();
      if (m.tipo === 'verSalida') salida?.show(true);
      if (m.tipo === 'recuperar') void intentar(() => recuperar(m.id, m.revision));
      if (m.tipo === 'exportar') void intentar(() => exportarPlan(viendo));
      if (m.tipo === 'volver') abrir();
      if (m.tipo === 'retomarPlan') void intentar(() => retomarPlan(m.plan));
      if (m.tipo === 'borrarPlan') void intentar(() => borrarPlan(m.plan));
      if (m.tipo === 'verCambio') void intentar(() => verCambio(m.id, m.i));
      if (m.tipo === 'verCambios') void intentar(() => verCambios(m.id));
      if (m.tipo === 'preferencias') void intentar(() => guardarPrefs(m.prefs));
      if (m.tipo === 'abrirArchivo') void intentar(() => abrirFragmento(m.id, m.i));
    });
    w.html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${w.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${uri('panel.css')}"></head>
<body><div id="app" data-agente="${AGENTE.nombre}" data-programa="${AGENTE.programa}" data-marca="${AGENTE.marca}" data-chat="${AGENTE.elChat}" data-nuevo="${AGENTE.unChat}"></div><script nonce="${nonce}" src="${uri('panel.js')}"></script></body></html>`;
  }

  /** Lo que se manda al diagrama: el plan actual o el del historial que el usuario haya abierto. */
  function paraPanel(v: ReturnType<typeof vista>) {
    const r = raiz(), a = r && viendo ? leerArchivado(r, viendo) : undefined;
    if (!r || !a) { viendo = undefined; return v; }
    return { ...v, plan: mostrar(r, a.plan, true), archivado: { fecha: fecha(a.cuando), terminado: a.plan.pasos.every(terminado), hayActual: !!v.plan } };
  }

  function avisar(plan: Parameters<typeof avisosDe>[0]) {
    const lista = avisosDe(plan);
    // Al abrir VS Code o cambiar de plan, lo que terminó antes no es noticia.
    const otro = avisados.plan !== plan.id;
    if (otro) avisados = { plan: plan.id, claves: new Set(lista.filter(a => !a.importante).map(a => a.clave)) };
    let nuevos = lista.filter(a => !avisados.claves.has(a.clave));
    for (const a of nuevos) avisados.claves.add(a.clave);
    const cuales = ajustes().get<string>('avisos', 'todos');
    if (cuales === 'ninguno' || (panel?.visible && !viendo)) return; // ya lo está viendo
    if (cuales === 'importantes') nuevos = nuevos.filter(a => a.importante);
    // El final del plan ya dice que su último paso terminó.
    if (nuevos.some(a => !a.paso)) nuevos = nuevos.filter(a => a.importante || !a.paso);
    for (const a of nuevos) {
      void vscode.window.showInformationMessage(a.texto, ...(a.continuar ? [`Abrir ${AGENTE.nombre}`, 'Ver paso'] : a.paso ? ['Ver paso'] : ['Ver plan', 'Exportar'])).then(x => {
        if (x === `Abrir ${AGENTE.nombre}`) void intentar(() => abrirAgente(CONTINUAR, 'para que continúe el plan'));
        else if (x === 'Exportar') void intentar(() => exportarPlan()); else if (x) abrir(a.paso);
      });
    }
  }

  function refrescar(forzar = false) {
    let v: ReturnType<typeof vista>;
    try { v = vista(); } catch (e) {
      barra.text = `$(error) ${AGENTE.marca}`;
      barra.tooltip = (e as Error).message;
      barra.show();
      return;
    }
    if (v.plan) { const r = raiz(); if (r) try { comprobarPasos(r, v.plan); } catch { /* el plan estaba ocupado: se reintenta enseguida */ } } else probando?.parar();
    const json = JSON.stringify(v);
    if (json === anterior && !forzar) return;
    const inicial = anterior === '';
    anterior = json;
    if (panel && panelListo) {
      void panel.webview.postMessage({ ...paraPanel(v), elegir, respuesta, crear, prefs: ctx.globalState.get('vista'), comando: ajustes().get<string>('comandoComprobacion', '').trim() });
      elegir = respuesta = undefined;
      crear = false;
    }
    cambiaLista.fire();
    lista.description = v.plan ? `${v.plan.pasos.filter(terminado).length} de ${v.plan.pasos.length}` : undefined;
    void vscode.commands.executeCommand('setContext', `${AGENTE.prefijo}.activo`, v.activo);
    void vscode.commands.executeCommand('setContext', `${AGENTE.prefijo}.conSpec`, !!v.plan?.spec);

    if (!v.activo) { barra.hide(); return; }
    const pasos = v.plan?.pasos ?? [];
    // Lo que tiene al agente parado hasta que el usuario responda.
    const espera = pasos.find(p => p.esperando && p.decidible) ?? pasos.find(p => p.peticion) ?? pasos.find(p => p.estado === 'revision');
    const parado = pasos.some(p => p.sinAtender);
    const que = !espera ? '' : espera.estado === 'revision' ? espera.prueba && espera.prueba.estado !== 'bien' ? 'comprobación fallida' : 'revisar resultado' : espera.peticion ? 'dar permiso' : 'aprobar paso';
    const tuyo = pasos.find(p => p.deHumano && p.estado === 'en_desarrollo');
    const hechos = pasos.filter(terminado).length;
    barra.text = v.pausa ? `$(debug-pause) ${AGENTE.marca} en pausa`
      : espera ? `$(bell-dot) ${AGENTE.marca}: ${que}` : parado ? `$(debug-continue) ${AGENTE.marca}: falta que ${AGENTE.nombre} continúe` : tuyo ? `$(person) ${AGENTE.marca}: te toca "${tuyo.titulo}"` : `$(type-hierarchy) ${AGENTE.marca} ${hechos}/${pasos.length}`;
    barra.tooltip = v.plan?.titulo ?? 'Sin plan todavía';
    barra.backgroundColor = v.pausa || espera || parado ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    barra.show();

    if (v.plan && v.plan.id !== planVisto) {
      planVisto = v.plan.id;
      if (!inicial) abrir();
    }
    if (v.plan) avisar(v.plan);
  }

  /** Abre el documento sin guardar: el usuario decide si lo guarda, dónde, o si solo lo copia. */
  async function exportarPlan(id?: string) {
    const r = raiz(), plan = !r ? undefined : id ? leerArchivado(r, id)?.plan : leerPlan(r);
    if (!plan) throw new Error('todavía no hay ningún plan que exportar.');
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: exportar(plan) });
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false });
  }

  async function abrirReglas(r: string) {
    const uri = vscode.Uri.file(path.join(r, REGLAS)), existe = fs.existsSync(uri.fsPath);
    const doc = await vscode.workspace.openTextDocument(existe ? uri : uri.with({ scheme: 'untitled' }));
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false });
    if (!existe && !doc.getText()) await editor.edit(e => e.insert(new vscode.Position(0, 0), PLANTILLA));
  }

  async function retomarPlan(id: string) {
    const r = raiz(), a = r ? leerArchivado(r, id) : undefined;
    if (!r || !a) throw new Error('ese plan ya no está en el historial.');
    const hoy = leerPlan(r), aMedias = hoy?.pasos.filter(enMarcha) ?? [];
    const detalle = [
      hoy ? `"${hoy.titulo}" pasará al historial.` : '',
      aMedias.length ? `${AGENTE.nombre} dejará de trabajar en: ${aMedias.map(p => p.titulo).join(', ')}.` : '',
      'Los archivos del proyecto no cambian. Los pasos que quedaron a medias vuelven a estar pendientes.',
      `Se abrirá una conversación de ${AGENTE.nombre} para continuarlo.`,
    ].filter(Boolean).join('\n\n');
    if (await vscode.window.showWarningMessage(`¿Retomar "${a.plan.titulo}"?`, { modal: true, detail: detalle }, 'Retomar') !== 'Retomar') return;
    if (leerPlan(r)?.id !== hoy?.id) throw new Error('el plan actual ha cambiado mientras decidías. Vuelve a intentarlo.');
    const plan = retomar(r, id);
    planVisto = plan.id;
    abrir();
    await abrirAgente(CONTINUAR, `para que continúe "${plan.titulo}"`);
  }
  async function borrarPlan(id: string) {
    const r = raiz(), a = r ? leerArchivado(r, id) : undefined;
    if (!r || !a) throw new Error('ese plan ya no está en el historial.');
    if (await vscode.window.showWarningMessage(`¿Borrar "${a.plan.titulo}" del historial?`, {
      modal: true, detail: 'También se borran sus copias de archivos. Los archivos del proyecto no cambian. No se puede deshacer.',
    }, 'Borrar') !== 'Borrar') return;
    borrarArchivado(r, id);
    refrescar(true);
  }

  const comando = (id: string, f: (r: string, arg?: unknown) => unknown) =>
    ctx.subscriptions.push(vscode.commands.registerCommand(id, async (arg?: unknown) => {
      const r = raiz();
      if (!r) return void vscode.window.showWarningMessage('Abre primero la carpeta de un proyecto.');
      await intentar(() => f(r, arg));
      refrescar(true);
    }));

  comando(`${AGENTE.prefijo}.abrir`, (_, id) => abrir(id));
  // Desde la lista llega el identificador; desde su menú, el plan entero.
  const deLista = (x: unknown) => typeof x === 'string' ? x : (x as Archivado).plan.id;
  comando(`${AGENTE.prefijo}.exportar`, (_, x) => exportarPlan(x === undefined ? undefined : deLista(x)));
  comando(`${AGENTE.prefijo}.reglas`, abrirReglas);
  comando(`${AGENTE.prefijo}.crear`, r => {
    if (!estaActivo(r)) throw new Error('no está activado en este proyecto. Actívalo antes de crear un plan.');
    crear = true;
    abrir();
  });
  comando(`${AGENTE.prefijo}.desdeSpec`, planDesdeSpec);
  comando(`${AGENTE.prefijo}.adjuntarSpec`, adjuntarSpec);
  comando(`${AGENTE.prefijo}.quitarSpec`, quitarSpec);
  comando(`${AGENTE.prefijo}.archivar`, archivarPlan);
  comando(`${AGENTE.prefijo}.verPlan`, (_, x) => abrir(undefined, deLista(x)));
  comando(`${AGENTE.prefijo}.retomarPlan`, (_, x) => retomarPlan(deLista(x)));
  comando(`${AGENTE.prefijo}.borrarPlan`, (_, x) => borrarPlan(deLista(x)));
  comando(`${AGENTE.prefijo}.activar`, async r => {
    if (!await versionNode()) throw new Error('hace falta Node.js 18 o posterior. Instálalo desde nodejs.org y reinicia VS Code.');
    const otra = incompatible(r);
    if (otra) throw new Error(`este proyecto ya usa ${otra}, y las dos versiones a la vez se bloquean entre sí. Desactiva antes la otra con "${otra}: Desactivar en este proyecto".`);
    const si = await vscode.window.showInformationMessage(`¿Activar ${AGENTE.producto} en este proyecto?`, {
      modal: true,
      detail: DETALLE_ACTIVAR,
    }, 'Activar');
    if (!si) return;
    conectar(r, dist);
    abrir();
    void vscode.window.showInformationMessage(`${AGENTE.producto} activado. Abre una conversación nueva de ${AGENTE.programa} para que lo detecte.`);
  });
  comando(`${AGENTE.prefijo}.pausa`, r => {
    if (!estaActivo(r)) throw new Error('no está activado en este proyecto.');
    if (enPausa(r)) fs.rmSync(rutaPausa(r)); else fs.writeFileSync(rutaPausa(r), '');
  });
  comando(`${AGENTE.prefijo}.desactivar`, async r => {
    const si = await vscode.window.showWarningMessage(`¿Desactivar ${AGENTE.producto} en este proyecto?`, {
      modal: true, detail: `Se borrarán el plan actual, el historial y las copias de archivos. ${AGENTE.nombre} podrá editar sin tu aprobación por pasos.`,
    }, 'Desactivar');
    if (si) desconectar(r);
  });

  async function puntosDe(r: string): Promise<Punto[]> {
    const puntos = await revisar(r, dist, await revisarAgente(r));
    if ((vscode.workspace.workspaceFolders?.length ?? 0) > 1) puntos.push({ estado: 'aviso', texto: 'Hay varias carpetas abiertas', como: `${AGENTE.marca} solo usa la primera: ${path.basename(r)}.` });
    if (ajustes().get('buscarActualizaciones', true)) {
      const actual = String(ctx.extension.packageJSON.version);
      try {
        const v = await buscarVersion(actual);
        puntos.push(v ? { estado: 'aviso', texto: `Hay una versión nueva: ${v.version}`, como: `Tienes la ${actual}.`, arreglo: 'actualizar' } : { estado: 'bien', texto: `${AGENTE.producto} ${actual} es la última versión` });
      } catch { puntos.push({ estado: 'aviso', texto: 'No se ha podido buscar si hay una versión nueva', como: 'Puede que no haya conexión con GitHub. El resto funciona igual.' }); }
    }
    return puntos;
  }
  const ARREGLOS: Record<Arreglo, string> = { activar: 'Activar en este proyecto', conectar: 'Volver a conectar', quitarRestos: 'Quitar los restos...', reanudar: 'Reanudar el control', actualizar: 'Actualizar...' };
  /** Devuelve false si el usuario se echa atrás. */
  async function arreglar(r: string, a: Arreglo): Promise<boolean> {
    if (a === 'activar') await vscode.commands.executeCommand(`${AGENTE.prefijo}.activar`);
    if (a === 'actualizar') { await buscarActualizacion(true); return false; }
    if (a === 'reanudar') fs.rmSync(rutaPausa(r), { force: true });
    if (a === 'conectar') {
      conectar(r, dist);
      void vscode.window.showInformationMessage(`Conectado de nuevo. Abre una conversación nueva de ${AGENTE.programa} para que lo detecte.`);
    }
    if (a === 'quitarRestos') {
      const { archivos, enMcp } = buscarRestos(r);
      if (await vscode.window.showWarningMessage('¿Quitar los restos de la versión provisional?', {
        modal: true, detail: `${archivos.length ? `Irán a la papelera, con el plan y las copias que guardara esa versión:\n${enumerar(archivos)}\n\n` : ''}${enMcp ? 'Se quitará su servidor de .mcp.json. Lo demás de ese archivo no cambia.\n\n' : ''}Los planes de ${AGENTE.marca} y tu código no se tocan.`,
      }, 'Quitar') !== 'Quitar') return false;
      // Se lee antes de borrar nada, por si no es válido.
      const f = path.join(r, '.mcp.json'), mcp = enMcp ? quitarRestosDeMcp(leerJson(f)) : undefined;
      for (const x of archivos) await vscode.workspace.fs.delete(vscode.Uri.file(path.join(r, x)), { recursive: true, useTrash: true });
      if (mcp) guardarJson(f, mcp);
    }
    refrescar(true);
    return true;
  }
  /** Muestra la revisión. Al pulsar un problema con arreglo, lo arregla y vuelve a revisar. */
  async function revisarInstalacion(r: string) {
    for (;;) {
      const puntos = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Revisando la instalación' }, () => puntosDe(r));
      const cuantos = puntos.filter(p => p.estado === 'mal').length;
      const orden = { mal: 0, aviso: 1, bien: 2 }, icono = { mal: '$(error)', aviso: '$(warning)', bien: '$(check)' };
      type Fila = vscode.QuickPickItem & { punto?: Punto; copiar?: boolean };
      const x = await vscode.window.showQuickPick<Fila>([
        ...[...puntos].sort((a, b) => orden[a.estado] - orden[b.estado]).map(p => ({ label: `${icono[p.estado]} ${p.texto}`, description: p.arreglo && `Pulsa para: ${ARREGLOS[p.arreglo]}`, detail: p.como, punto: p })),
        { label: '', kind: vscode.QuickPickItemKind.Separator }, { label: '$(copy) Copiar el informe', detail: 'Para pedir ayuda. No lleva rutas ni nada de tu proyecto.', copiar: true },
      ], { title: `${AGENTE.producto}: ${cuantos ? `${cuantos} ${cuantos === 1 ? 'problema' : 'problemas'}` : 'todo lo necesario funciona'}`, placeHolder: 'Pulsa un problema para arreglarlo, o Escape para cerrar', ignoreFocusOut: true });
      if (x?.copiar) { await vscode.env.clipboard.writeText(informe(puntos)); vscode.window.setStatusBarMessage('Informe copiado', 3000); }
      if (!x?.punto?.arreglo || !await arreglar(r, x.punto.arreglo)) return;
    }
  }
  comando(`${AGENTE.prefijo}.revisar`, revisarInstalacion);

  /** Instala la versión publicada. Solo se llama cuando el usuario pulsa "Actualizar". */
  async function instalar(v: Version) {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Actualizando ${AGENTE.producto} a ${v.version}` }, async () => {
      const datos = await descargar(v);
      // globalStorageUri no es de tipo "file", el único que admite la instalación.
      const archivo = vscode.Uri.file(path.join(ctx.globalStorageUri.fsPath, `${AGENTE.paquete}-${v.version}.vsix`));
      await vscode.workspace.fs.createDirectory(ctx.globalStorageUri);
      await vscode.workspace.fs.writeFile(archivo, datos);
      try { await vscode.commands.executeCommand('workbench.extensions.installExtension', archivo); } finally { await vscode.workspace.fs.delete(archivo); }
    });
    const recargar = await vscode.window.showInformationMessage(
      `${AGENTE.producto} ${v.version} instalado. Recarga VS Code y abre conversaciones nuevas de ${AGENTE.programa}. Al recargar se interrumpe lo que ${AGENTE.nombre} esté haciendo.`, 'Recargar ahora');
    if (recargar) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }

  async function buscarActualizacion(manual: boolean) {
    const actual = String(ctx.extension.packageJSON.version);
    await ctx.globalState.update('ultimaBusqueda', Date.now());
    const v = await buscarVersion(actual);
    if (!v) {
      if (manual) void vscode.window.showInformationMessage(`${AGENTE.producto} ${actual} es la última versión.`);
      return;
    }
    if (!manual && ctx.globalState.get('versionOmitida') === v.version) return;
    const x = await vscode.window.showInformationMessage(`Hay una versión nueva de ${AGENTE.producto}: ${v.version} (tienes la ${actual}).`, 'Actualizar', 'Ver cambios', 'Omitir esta versión');
    if (x === 'Actualizar') await instalar(v);
    if (x === 'Ver cambios') await vscode.env.openExternal(vscode.Uri.parse(v.notas));
    if (x === 'Omitir esta versión') await ctx.globalState.update('versionOmitida', v.version);
  }
  ctx.subscriptions.push(vscode.commands.registerCommand(`${AGENTE.prefijo}.actualizar`, () => intentar(() => buscarActualizacion(true))));

  /** Búsqueda automática. La hora se comparte entre ventanas, y sin conexión no molesta. */
  function buscarSiToca() {
    if (!vscode.workspace.getConfiguration(AGENTE.prefijo).get('buscarActualizaciones', true)) return;
    if (Date.now() - ctx.globalState.get('ultimaBusqueda', 0) < CADA_MS) return;
    buscarActualizacion(false).catch(e => console.warn(`${AGENTE.marca}, actualizaciones:`, (e as Error).message));
  }
  if (ctx.extensionMode === vscode.ExtensionMode.Production) {
    const primera = setTimeout(buscarSiToca, 15_000), siguientes = setInterval(buscarSiToca, 30 * 60_000);
    ctx.subscriptions.push({ dispose: () => { clearTimeout(primera); clearInterval(siguientes); } });
  }

  const r = raiz();
  if (r && estaActivo(r)) {
    try { actualizar(r, dist); } catch (e) { void vscode.window.showErrorMessage(`${AGENTE.marca}: ${(e as Error).message}`); }
  }
  refrescar();
  const reloj = setInterval(refrescar, 500);
  ctx.subscriptions.push({ dispose: () => { clearInterval(reloj); probando?.parar(); salida?.dispose(); } });

  return { agente: AGENTE, puntosDe, informe, planes: () => planesLista().map(a => [a.plan.id, a.plan.titulo]), paraPanel: () => paraPanel(vista()), vista, mandar, crearPlan, verSpec, decidirCambioSpec, decidirRequisito, commitPaso, pararPrueba: () => probando?.parar(), editarPlan, marcarPaso, moverPasos, decidirPropuesta, revertirCambio, abrirSesion, verSesion, verHallazgo, abrirFragmento, abrirArchivoPaso, verCambio, verCambios, deshacer, recuperar, verGuia, buscarSiToca, lista: () => pasosLista().map(p => [p.titulo, resumir(p, p.faltan.length > 0)[1]]), panelAbierto: () => !!panel };
}
