import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Orden, Paso, Plan, REGLAS, archivosComunes, atendido, sinRecoger, bloqueos, conCerrojo, dentro, enMarcha, enPausa, esDeHumano, guardarPlan, reiniciar, seApoyanEn, leerPlan, ordenar, rutaPausa, terminado } from './nucleo';
import { deshacerArchivos, leerCopia, prepararDeshacer, recuperarArchivos, sePuedeDeshacer, sePuedeRecuperar } from './copias';
import { Archivado, borrarArchivado, leerArchivado, leerHistorial, retomar } from './historial';
import { exportar } from './exportar';
import { Edicion, editar } from './edicion';
import { actualizar, conectar, desconectar, estaActivo, usaVersionClaude } from './proyecto';
import { Version, buscarVersion, descargar } from './version';

const CADA_MS = 6 * 3600_000;

const esArchivo = (abs?: string) => !!abs && !!fs.statSync(abs, { throwIfNoEntry: false })?.isFile();

/** Icono y texto de un paso en la vista lateral. Usa los mismos nombres que el diagrama (media/panel.js). */
function resumir(p: Paso & { sinCopilot?: boolean }, bloqueado: boolean): [icono: string, texto: string, color?: string] {
  if (p.sinCopilot) return ['debug-continue', 'Falta que Copilot continúe', 'charts.yellow'];
  switch (p.estado) {
    case 'hecho': return ['check', 'Hecho', 'charts.green'];
    case 'omitido': return ['dash', 'Omitido'];
    case 'cambios': return ['edit', 'Cambios pedidos', 'charts.blue'];
    case 'preparando_guia': return ['sync', 'Copilot prepara tu guía', 'charts.blue'];
    case 'aceptado': return p.ejecutor === 'sesion' ? ['arrow-right', 'Falta iniciar la otra sesión', 'charts.yellow'] : ['check', 'Aceptado, en cola', 'charts.blue'];
    case 'revision': return ['eye', 'Espera tu revisión', 'charts.yellow'];
    case 'en_desarrollo': if (p.peticion) return ['key', 'Pide tocar otros archivos', 'charts.yellow'];
      return esDeHumano(p) ? ['person', 'Te toca a ti', 'charts.yellow'] : ['sync', 'En desarrollo', 'charts.blue'];
  }
  if (bloqueado) return ['lock', 'Bloqueado'];
  return p.esperando ? ['bell-dot', 'Espera tu aprobación', 'charts.yellow'] : ['circle-large-outline', 'Listo para revisar', 'charts.yellow'];
}

function guiaMarkdown(p: Paso): string {
  const partes = [`# ${p.titulo}`, p.guia!.texto];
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

const PLANTILLA = `<!-- Reglas para los planes de Copilot en este proyecto. Escribe una por línea y guarda el archivo.
Lo que está dentro de este comentario no cuenta. Ejemplos:

- Las pruebas van siempre en un paso aparte.
- Los pasos que tocan la base de datos los hago yo.
- Ningún paso debe tocar más de cinco archivos.
-->

`;

const CONTINUAR = 'Continúa el plan actual de Stepnod: llama a la herramienta continuar_plan de stepnod-copilot y sigue sus indicaciones.';

interface Aviso { clave: string; texto: string; paso?: string; /** Copilot está parado o te toca a ti. */ importante: boolean; /** Ofrece abrir Copilot. */ continuar?: boolean }

/** Todo lo que merece un aviso en el estado actual del plan. La clave cambia cuando el motivo es nuevo. */
function avisosDe(plan: Plan & { pasos: (Paso & { decidible: boolean; deHumano: boolean; sinCopilot: boolean })[] }): Aviso[] {
  const lista: Aviso[] = [];
  let parado: Paso | undefined;
  for (const p of plan.pasos) {
    if (p.sinCopilot) parado ??= p;
    const poner = (motivo: string, texto: string, importante = true) => lista.push({ clave: `${p.id}/${p.revision}/${motivo}`, texto: `${texto}: ${p.titulo}`, paso: p.id, importante });
    if (p.esperando && p.decidible) poner('aprobar', 'Copilot espera tu aprobación');
    if (p.estado === 'en_desarrollo' && p.peticion) poner(`permiso/${p.peticion.archivos}`, `${p.ejecutor === 'sesion' ? 'Otra sesión de Copilot' : 'Copilot'} pide permiso para tocar otros archivos`);
    if (p.estado === 'revision') poner(`revision/${p.ronda}`, 'Paso terminado, espera tu revisión');
    if (p.estado === 'en_desarrollo' && p.guia) poner('guia', 'Tu guía está lista');
    if (p.estado === 'hecho' && !p.deHumano && !p.revisar) poner('hecho', 'Paso terminado', false);
  }
  // Con abrir Copilot una vez basta para todos.
  if (parado) lista.push({ clave: `${parado.id}/${parado.revision}/parado/${parado.ronda}`, texto: `Copilot ya no está atendiendo el plan y falta que continúe: ${parado.titulo}`, paso: parado.id, importante: true, continuar: true });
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
  /** Plan del historial que muestra el diagrama en lugar del actual. */
  let viendo: string | undefined;

  const barra = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  barra.command = 'stepnodCopilot.abrir';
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

  /** Desde cuándo nadie recoge cada decisión. Lo normal es que Copilot tarde menos de un segundo. */
  const paradoDesde = new Map<string, number>();
  function sinCopilot(r: string, plan: Plan): Set<string> {
    const claves = new Map((plan.pasos.some(sinRecoger) && !atendido(r, plan) ? plan.pasos.filter(sinRecoger) : []).map(p => [`${plan.id}/${p.id}/${p.revision}/${p.ronda}/${p.estado}`, p.id]));
    for (const c of paradoDesde.keys()) if (!claves.has(c)) paradoDesde.delete(c);
    for (const c of claves.keys()) if (!paradoDesde.has(c)) paradoDesde.set(c, Date.now());
    return new Set([...claves].filter(([c]) => Date.now() - paradoDesde.get(c)! > 2000).map(([, id]) => id));
  }

  /** Un plan del historial se muestra igual, pero en él no se decide nada. */
  function mostrar(r: string, plan: Plan, archivado = false) {
    const parados = archivado ? new Set<string>() : sinCopilot(r, plan);
    return { ...plan, pasos: plan.pasos.map(p => {
        const faltan = bloqueos(plan, p);
        const decidible = !archivado && p.estado === 'pendiente' && !faltan.length;
        return {
          ...p, sinCopilot: parados.has(p.id), faltan, decidible, editable: !archivado && p.estado === 'pendiente', deHumano: esDeHumano(p),
          abribles: p.archivos.map(a => esArchivo(dentro(r, a))),
          // Dos trabajos a la vez sobre el mismo archivo se pisarían.
          choca: decidible ? plan.pasos.filter(o => o !== p && enMarcha(o) && archivosComunes(r, p, o).length).map(o => o.titulo) : [],
          deshacible: !archivado && sePuedeDeshacer(r, plan, p), recuperable: !archivado && sePuedeRecuperar(r, plan, p), seApoyan: seApoyanEn(plan, p).map(o => o.titulo),
          peticion: p.peticion && { ...p.peticion, choca: plan.pasos.filter(o => o !== p && enMarcha(o)
            && archivosComunes(r, { ...p, archivos: p.peticion!.archivos }, o).length).map(o => o.titulo) },
          guia: p.guia && { ...p.guia, fragmentos: p.guia.fragmentos.map(f => {
            const abs = dentro(r, f.archivo);
            return { ...f, abrible: !!abs, existe: !!abs && fs.existsSync(abs) };
          }) },
        };
      }) };
  }

  async function intentar(f: () => unknown) {
    try { await f(); } catch (e) { void vscode.window.showErrorMessage(`Stepnod: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** Con "archivado", lo busca en ese plan del historial. */
  function pasoActual(id: string, archivado?: string): { r: string; plan: Plan; paso: Paso } {
    const r = raiz();
    const plan = !r ? undefined : archivado ? leerArchivado(r, archivado)?.plan : leerPlan(r);
    const paso = plan?.pasos.find(p => p.id === id);
    if (!r || !plan || !paso) throw new Error('ese paso ya no existe.');
    return { r, plan, paso };
  }

  async function mandar(o: Orden) {
    const r = raiz();
    if (!r) return;
    const aplicada = ordenar(r, { ...o, comentario: String((o as { comentario?: string }).comentario ?? '') } as Orden);
    refrescar(true);
    if (aplicada && o.accion === 'aceptar' && o.ejecutor === 'sesion') await abrirSesion(o.id);
  }

  /** Abre un chat nuevo de Copilot con el encargo escrito. El usuario tiene que enviarlo. */
  function abrirSesion(id: string) {
    const { paso } = pasoActual(id);
    return abrirCopilot(`Toma el paso ${paso.id} del plan de Stepnod: llama a la herramienta tomar_paso de stepnod-copilot con el id ${paso.id} y sigue sus indicaciones.`, `para que empiece "${paso.titulo}"`);
  }
  async function abrirCopilot(encargo: string, para: string) {
    let abierta = false;
    try {
      // La pestaña nueva recibe el foco, y el texto va al chat enfocado. La conversación anterior sigue abierta.
      await vscode.commands.executeCommand('workbench.action.openChat');
      await vscode.commands.executeCommand('workbench.action.chat.open', { query: encargo, isPartialQuery: true });
      abierta = true;
    } catch { /* se ofrece copiarlo */ }
    if (abierta) {
      void vscode.window.showInformationMessage(`Pulsa Enter en el chat nuevo de Copilot ${para}.`, 'Copiar el encargo')
        .then(x => x && vscode.env.clipboard.writeText(encargo));
    } else {
      await vscode.env.clipboard.writeText(encargo);
      void vscode.window.showWarningMessage('No se pudo abrir el chat de Copilot. El encargo está copiado: pégalo en una conversación nueva.');
    }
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
    if (paso.estado === 'en_desarrollo') partes.push('Copilot dejará de trabajar en este paso.');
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
      if (await vscode.window.showWarningMessage(`¿Quitar "${paso.titulo}" del plan?`, { modal: true, detail: 'Lo que iba después esperará a los pasos que iban antes. No se puede deshacer.' }, 'Quitar') !== 'Quitar') return;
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
    const continuar = 'Abrir Copilot';
    if (await vscode.window.showInformationMessage('El plan ya había terminado, así que puede que Copilot no vea el paso nuevo. Pídele "continúa el plan de Stepnod" en su conversación o abre otra.', continuar) === continuar) {
      await abrirCopilot(CONTINUAR, 'para que continúe el plan');
    }
  }

  // Una de las dos versiones de un archivo que cambió en un paso. "ronda" evita que VS Code reutilice la anterior.
  type Copia = { plan: string; paso: string; lado: 'antes' | 'despues'; archivo: string; ronda?: number };
  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('stepnod-copilot-copia', {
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
    const uri = (lado: Copia['lado']) => vscode.Uri.from({ scheme: 'stepnod-copilot-copia', path: '/' + c.archivo, query: JSON.stringify({ plan: plan.id, paso: paso.id, lado, archivo: c.archivo, ronda: paso.ronda } satisfies Copia) });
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

  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('stepnod-copilot-guia', {
    provideTextDocumentContent: uri => {
      const { plan, paso: id } = JSON.parse(uri.query) as { plan: string; paso: string };
      const r = raiz(), p = r ? [leerPlan(r), leerArchivado(r, plan)?.plan].find(x => x?.id === plan)?.pasos.find(x => x.id === id) : undefined;
      return p?.guia ? guiaMarkdown(p) : 'Esta guía ya no está disponible.';
    },
  }));
  async function verGuia(id: string) {
    const { plan, paso } = pasoActual(id, viendo);
    await vscode.commands.executeCommand('markdown.showPreview',
      vscode.Uri.from({ scheme: 'stepnod-copilot-guia', path: `/${plan.id}-${paso.revision}/Guía de ${paso.id}.md`, query: JSON.stringify({ plan: plan.id, paso: paso.id }) }));
  }

  type PasoVisto = NonNullable<ReturnType<typeof vista>['plan']>['pasos'][number];
  const cambiaLista = new vscode.EventEmitter<void>();
  const pasosLista = () => { try { return vista().plan?.pasos ?? []; } catch { return []; } };
  const lista = vscode.window.createTreeView<PasoVisto>('stepnodCopilot.lista', { treeDataProvider: {
    onDidChangeTreeData: cambiaLista.event,
    getChildren: p => p ? [] : pasosLista(),
    getTreeItem: p => {
      const [icono, texto, color] = resumir(p, p.faltan.length > 0);
      const item = new vscode.TreeItem(p.titulo);
      item.id = p.id;
      item.description = texto;
      item.tooltip = `${p.titulo}: ${texto}`;
      item.iconPath = new vscode.ThemeIcon(icono, color ? new vscode.ThemeColor(color) : undefined);
      item.command = { command: 'stepnodCopilot.abrir', title: 'Ver en el diagrama', arguments: [p.id] };
      return item;
    },
  } });
  const fecha = (iso: string) => new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  const planesLista = () => { const r = raiz(); try { return r ? leerHistorial(r) : []; } catch { return []; } };
  const historial = vscode.window.createTreeView<Archivado>('stepnodCopilot.historial', { treeDataProvider: {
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
      item.command = { command: 'stepnodCopilot.verPlan', title: 'Ver este plan', arguments: [plan.id] };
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
    panel = vscode.window.createWebviewPanel('stepnodCopilot', 'Stepnod para Copilot',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')] });
    const w = panel.webview;
    const uri = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', f));
    const nonce = randomBytes(16).toString('hex');
    panel.onDidDispose(() => { panel = undefined; panelListo = false; });
    w.onDidReceiveMessage(m => {
      if (m.tipo === 'listo') { panelListo = true; refrescar(true); }
      if (m.tipo === 'activar') void vscode.commands.executeCommand('stepnodCopilot.activar');
      if (m.tipo === 'orden') void intentar(() => mandar(m.orden));
      if (m.tipo === 'editar') void intentar(() => editarPlan(m.edicion, m.n));
      if (m.tipo === 'continuar') void intentar(() => abrirCopilot(CONTINUAR, 'para que continúe el plan'));
      if (m.tipo === 'abrirSesion') void intentar(() => abrirSesion(m.id));
      if (m.tipo === 'verGuia') void intentar(() => verGuia(m.id));
      if (m.tipo === 'copiar') void intentar(() => copiar(m.id, m.i));
      if (m.tipo === 'abrirArchivoPaso') void intentar(() => abrirArchivoPaso(m.id, m.i));
      if (m.tipo === 'deshacer') void intentar(() => deshacer(m.id, m.revision));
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
<body><div id="app"></div><script nonce="${nonce}" src="${uri('panel.js')}"></script></body></html>`;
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
    const cuales = vscode.workspace.getConfiguration('stepnodCopilot').get<string>('avisos', 'todos');
    if (cuales === 'ninguno' || (panel?.visible && !viendo)) return; // ya lo está viendo
    if (cuales === 'importantes') nuevos = nuevos.filter(a => a.importante);
    // El final del plan ya dice que su último paso terminó.
    if (nuevos.some(a => !a.paso)) nuevos = nuevos.filter(a => a.importante || !a.paso);
    for (const a of nuevos) {
      void vscode.window.showInformationMessage(a.texto, ...(a.continuar ? ['Abrir Copilot', 'Ver paso'] : a.paso ? ['Ver paso'] : ['Ver plan', 'Exportar'])).then(x => {
        if (x === 'Abrir Copilot') void intentar(() => abrirCopilot(CONTINUAR, 'para que continúe el plan'));
        else if (x === 'Exportar') void intentar(() => exportarPlan()); else if (x) abrir(a.paso);
      });
    }
  }

  function refrescar(forzar = false) {
    let v: ReturnType<typeof vista>;
    try { v = vista(); } catch (e) {
      barra.text = '$(error) Stepnod';
      barra.tooltip = (e as Error).message;
      barra.show();
      return;
    }
    const json = JSON.stringify(v);
    if (json === anterior && !forzar) return;
    const inicial = anterior === '';
    anterior = json;
    if (panel && panelListo) {
      void panel.webview.postMessage({ ...paraPanel(v), elegir, respuesta, prefs: ctx.globalState.get('vista') });
      elegir = respuesta = undefined;
    }
    cambiaLista.fire();
    lista.description = v.plan ? `${v.plan.pasos.filter(terminado).length} de ${v.plan.pasos.length}` : undefined;
    void vscode.commands.executeCommand('setContext', 'stepnodCopilot.activo', v.activo);

    if (!v.activo) { barra.hide(); return; }
    const pasos = v.plan?.pasos ?? [];
    // Lo que tiene a Copilot parado hasta que el usuario responda.
    const espera = pasos.find(p => p.esperando && p.decidible) ?? pasos.find(p => p.peticion) ?? pasos.find(p => p.estado === 'revision');
    const parado = pasos.some(p => p.sinCopilot);
    const que = !espera ? '' : espera.estado === 'revision' ? 'revisar resultado' : espera.peticion ? 'dar permiso' : 'aprobar paso';
    const tuyo = pasos.find(p => p.deHumano && p.estado === 'en_desarrollo');
    const hechos = pasos.filter(terminado).length;
    barra.text = v.pausa ? '$(debug-pause) Stepnod en pausa'
      : espera ? `$(bell-dot) Stepnod: ${que}` : parado ? '$(debug-continue) Stepnod: falta que Copilot continúe' : tuyo ? `$(person) Stepnod: te toca "${tuyo.titulo}"` : `$(type-hierarchy) Stepnod para Copilot ${hechos}/${pasos.length}`;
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
      aMedias.length ? `Copilot dejará de trabajar en: ${aMedias.map(p => p.titulo).join(', ')}.` : '',
      'Los archivos del proyecto no cambian. Los pasos que quedaron a medias vuelven a estar pendientes.',
      'Se abrirá una conversación de Copilot para continuarlo.',
    ].filter(Boolean).join('\n\n');
    if (await vscode.window.showWarningMessage(`¿Retomar "${a.plan.titulo}"?`, { modal: true, detail: detalle }, 'Retomar') !== 'Retomar') return;
    if (leerPlan(r)?.id !== hoy?.id) throw new Error('el plan actual ha cambiado mientras decidías. Vuelve a intentarlo.');
    const plan = retomar(r, id);
    planVisto = plan.id;
    abrir();
    await abrirCopilot(CONTINUAR, `para que continúe "${plan.titulo}"`);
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

  comando('stepnodCopilot.abrir', (_, id) => abrir(id));
  // Desde la lista llega el identificador; desde su menú, el plan entero.
  const deLista = (x: unknown) => typeof x === 'string' ? x : (x as Archivado).plan.id;
  comando('stepnodCopilot.exportar', (_, x) => exportarPlan(x === undefined ? undefined : deLista(x)));
  comando('stepnodCopilot.reglas', abrirReglas);
  comando('stepnodCopilot.verPlan', (_, x) => abrir(undefined, deLista(x)));
  comando('stepnodCopilot.retomarPlan', (_, x) => retomarPlan(deLista(x)));
  comando('stepnodCopilot.borrarPlan', (_, x) => borrarPlan(deLista(x)));
  comando('stepnodCopilot.activar', async r => {
    const hayNode = await new Promise<boolean>(ok => execFile('node', ['--version'], e => ok(!e)));
    if (!hayNode) throw new Error('hace falta Node.js 18 o posterior. Instálalo desde nodejs.org y reinicia VS Code.');
    if (usaVersionClaude(r)) throw new Error('este proyecto ya usa Pasos IA para Claude Code, y las dos versiones a la vez se bloquean entre sí. Desactiva antes la otra con "Pasos IA: Desactivar en este proyecto".');
    const si = await vscode.window.showInformationMessage('¿Activar Stepnod para Copilot en este proyecto?', {
      modal: true,
      detail: 'Se añadirá a .mcp.json un servidor local, con sus herramientas ya permitidas, y se creará .github/hooks/stepnod-copilot.json, que impide a Copilot editar archivos o ejecutar comandos sin un paso aprobado.',
    }, 'Activar');
    if (!si) return;
    conectar(r, dist);
    abrir();
    void vscode.window.showInformationMessage('Stepnod para Copilot activado. Abre una conversación nueva de Copilot para que lo detecte.');
  });
  comando('stepnodCopilot.pausa', r => {
    if (!estaActivo(r)) throw new Error('no está activado en este proyecto.');
    if (enPausa(r)) fs.rmSync(rutaPausa(r)); else fs.writeFileSync(rutaPausa(r), '');
  });
  comando('stepnodCopilot.desactivar', async r => {
    const si = await vscode.window.showWarningMessage('¿Desactivar Stepnod para Copilot en este proyecto?', {
      modal: true, detail: 'Se borrarán el plan actual, el historial y las copias de archivos. Copilot podrá editar sin tu aprobación por pasos.',
    }, 'Desactivar');
    if (si) desconectar(r);
  });

  /** Instala la versión publicada. Solo se llama cuando el usuario pulsa "Actualizar". */
  async function instalar(v: Version) {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Actualizando Stepnod para Copilot a ${v.version}` }, async () => {
      const datos = await descargar(v);
      // globalStorageUri no es de tipo "file", el único que admite la instalación.
      const archivo = vscode.Uri.file(path.join(ctx.globalStorageUri.fsPath, `stepnod-copilot-${v.version}.vsix`));
      await vscode.workspace.fs.createDirectory(ctx.globalStorageUri);
      await vscode.workspace.fs.writeFile(archivo, datos);
      try { await vscode.commands.executeCommand('workbench.extensions.installExtension', archivo); } finally { await vscode.workspace.fs.delete(archivo); }
    });
    const recargar = await vscode.window.showInformationMessage(
      `Stepnod para Copilot ${v.version} instalado. Recarga VS Code y abre conversaciones nuevas de Copilot. Al recargar se interrumpe lo que Copilot esté haciendo.`, 'Recargar ahora');
    if (recargar) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }

  async function buscarActualizacion(manual: boolean) {
    const actual = String(ctx.extension.packageJSON.version);
    await ctx.globalState.update('ultimaBusqueda', Date.now());
    const v = await buscarVersion(actual);
    if (!v) {
      if (manual) void vscode.window.showInformationMessage(`Stepnod para Copilot ${actual} es la última versión.`);
      return;
    }
    if (!manual && ctx.globalState.get('versionOmitida') === v.version) return;
    const x = await vscode.window.showInformationMessage(`Hay una versión nueva de Stepnod para Copilot: ${v.version} (tienes la ${actual}).`, 'Actualizar', 'Ver cambios', 'Omitir esta versión');
    if (x === 'Actualizar') await instalar(v);
    if (x === 'Ver cambios') await vscode.env.openExternal(vscode.Uri.parse(v.notas));
    if (x === 'Omitir esta versión') await ctx.globalState.update('versionOmitida', v.version);
  }
  ctx.subscriptions.push(vscode.commands.registerCommand('stepnodCopilot.actualizar', () => intentar(() => buscarActualizacion(true))));

  /** Búsqueda automática. La hora se comparte entre ventanas, y sin conexión no molesta. */
  function buscarSiToca() {
    if (!vscode.workspace.getConfiguration('stepnodCopilot').get('buscarActualizaciones', true)) return;
    if (Date.now() - ctx.globalState.get('ultimaBusqueda', 0) < CADA_MS) return;
    buscarActualizacion(false).catch(e => console.warn('Stepnod, actualizaciones:', (e as Error).message));
  }
  if (ctx.extensionMode === vscode.ExtensionMode.Production) {
    const primera = setTimeout(buscarSiToca, 15_000), siguientes = setInterval(buscarSiToca, 30 * 60_000);
    ctx.subscriptions.push({ dispose: () => { clearTimeout(primera); clearInterval(siguientes); } });
  }

  const r = raiz();
  if (r && estaActivo(r)) {
    try { actualizar(r, dist); } catch (e) { void vscode.window.showErrorMessage(`Stepnod: ${(e as Error).message}`); }
  }
  refrescar();
  const reloj = setInterval(refrescar, 500);
  ctx.subscriptions.push({ dispose: () => clearInterval(reloj) });

  return { planes: () => planesLista().map(a => [a.plan.id, a.plan.titulo]), paraPanel: () => paraPanel(vista()), vista, mandar, editarPlan, abrirSesion, abrirFragmento, abrirArchivoPaso, verCambio, verCambios, deshacer, recuperar, verGuia, buscarSiToca, lista: () => pasosLista().map(p => [p.titulo, resumir(p, p.faltan.length > 0)[1]]), panelAbierto: () => !!panel };
}
