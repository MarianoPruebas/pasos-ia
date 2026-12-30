(() => {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  /** Cómo se llaman el agente y la extensión: lo pone extension.ts. */
  const { agente: AGENTE, programa: PROGRAMA, marca: MARCA, chat: EL_CHAT, nuevo: UN_CHAT } = app.dataset;
  const HUECO = 28, MARGEN = 24;
  const TEXTO = {
    hecho: ['check', 'Hecho'], en_desarrollo: ['giro', 'En desarrollo'], cambios: ['lapiz', 'Cambios pedidos'],
    omitido: ['raya', 'Omitido'], espera: ['campana', 'Espera tu aprobación'], aceptado: ['reloj', 'Aceptado, en cola'],
    sin_abrir: ['flecha', 'Falta iniciar la otra sesión'], sin_atender: ['flecha', `Falta que ${AGENTE} continúe`], preparando_guia: ['giro', `${AGENTE} prepara tu guía`], tuyo: ['aviso', 'Te toca a ti'],
    comprobando: ['giro', 'Comprobando'], fallo: ['cruz', 'La comprobación no salió bien'],
    revision: ['ojo', 'Espera tu revisión'], permiso: ['llave', 'Pide tocar otros archivos'],
    a_medias: ['reloj', 'Quedó a medias'], sin_empezar: ['circulo', 'Sin empezar'], sin_revisar: ['ojo', 'Quedó sin revisar'],
    listo: ['circulo', 'Listo para revisar'], sin_completar: ['lapiz', 'Sin completar'], bloqueado: ['candado', 'Bloqueado'],
  };
  // Trazos sobre una cuadrícula de 16 × 16.
  const ICONOS = {
    check: 'M3 8.5l3.2 3.2L13 4.8', giro: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.2v2.9h-2.9', lapiz: 'M3 13l.7-2.8L10.8 3 13 5.2l-7.2 7.1z',
    raya: 'M4 8h8', campana: 'M3 12h10l-1-1.5V7a4 4 0 0 0-8 0v3.5zM7 14h2', reloj: 'M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11zM8 5v3l2 1.5',
    flecha: 'M3 8h9M8.5 4.5L12 8l-3.5 3.5', candado: 'M4 7.5h8V13H4zM5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2', circulo: 'M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3z',
    ojo: 'M1.8 8C3.5 5 5.6 3.8 8 3.8S12.5 5 14.2 8C12.5 11 10.4 12.2 8 12.2S3.5 11 1.8 8zM8 6.2a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 0 1 0-3.6z',
    llave: 'M5.2 5.6a2.4 2.4 0 1 1 0 4.8a2.4 2.4 0 0 1 0-4.8zM7.6 8H14v2.2M11.5 8v1.8',
    escudo: 'M8 1.8l5 1.9v3.8c0 3.1-2 5.5-5 6.7c-3-1.2-5-3.6-5-6.7V3.7zM8 4.8v3.6M8 10.7v.3', cruz: 'M4 4l8 8M12 4l-8 8', aviso: 'M8 3v6M8 12v.6', agente: 'M3.5 6h9v6.5h-9zM8 6V3.5M6 8.7v1M10 8.7v1', sesion: 'M2.5 3.5h11V11H7l-3 2.5V11H2.5z',
    humano: 'M8 2.8a2.4 2.4 0 1 1 0 4.8a2.4 2.4 0 0 1 0-4.8zM3.5 13.5c0-2.6 2-4 4.5-4s4.5 1.4 4.5 4',
    guia: 'M8 4.5C6.5 3.3 4.5 3 2.5 3.2v9c2-.2 4 .1 5.5 1.3 1.5-1.2 3.5-1.5 5.5-1.3v-9C11.5 3 9.5 3.3 8 4.5zM8 4.5v9',
  };
  let datos, elegido, ultimaEspera, planId, menuDe;
  /** Paso cuyo camino se resalta: solo si lo ha elegido el usuario. */
  let camino;
  /** Paso (con su revisión) para el que se está escribiendo la petición de cambios. */
  let pidiendo;
  let zoom, tamano, arrastre;
  let prefs;
  let antesPorId = new Map();
  /** Formulario para editar el plan. Se conserva aunque el usuario mire otros pasos. */
  let edicion, numero = 0;
  /** Plan que el usuario está escribiendo. */
  let nuevo;
  /** Reorganización que el usuario ha dejado de mirar, con su estado: si llega la evaluación, vuelve a salir. */
  let viendoRequisitos = false;
  let ordenVisto, flechaDe, acabaDeArrastrar = false;
  const borradores = {}, elecciones = {};
  /** Cómo se comprobará cada paso, mientras se decide, y qué puntos manuales ha marcado el usuario. */
  const pruebas = {}, marcas = {};
  const QUIEN = { agente: 'Este agente', sesion: `Otra sesión de ${AGENTE}`, humano: 'Tú', guia: 'Tú, con código y guía' };
  const OPCIONES = [
    ['agente', 'Este agente', 'Sigue la conversación que hizo el plan.'],
    ['sesion', `Otra sesión de ${AGENTE}`, `Se abre ${UN_CHAT} solo para este paso.`],
    ['humano', 'Yo, por mi cuenta', 'Lo desarrollas tú y avisas al terminar.'],
    ['guia', 'Yo, con código y guía', `${AGENTE} te da el código fuente y las instrucciones.`],
  ];

  // En un plan del historial solo importa cómo quedó cada paso.
  const porQueCritico = p => p.critico.motivo || 'lo marcaste tú';
  /** Los pasos críticos se revisan salvo que el usuario lo desmarque en ese paso. No cambia lo que prefiere en los demás. */
  const sinRevisar = {};
  /** Quien está elegido para hacer el paso. A un agente no se le puede encargar uno sin completar. */
  const soloTuyo = (p, valor) => p.sinCompletar && (valor === 'agente' || valor === 'sesion');
  const quienDe = p => { const v = elecciones[claveDe(p)] ?? p.sugerido ?? 'agente'; return soloTuyo(p, v) ? 'humano' : v; };
  const quiereRevisar = p => p.critico ? !sinRevisar[claveDe(p)] : prefs.revisar;
  const situacion = p => datos.archivado ? (p.estado === 'hecho' || p.estado === 'omitido' ? p.estado : p.estado === 'revision' || p.estado === 'comprobando' ? 'sin_revisar'
    : p.estado === 'pendiente' || p.estado === 'cambios' ? 'sin_empezar' : 'a_medias') : situacionActual(p);
  const situacionActual = p => p.sinAtender ? 'sin_atender' : p.estado === 'aceptado' && p.ejecutor === 'sesion' ? 'sin_abrir'
    : p.estado === 'en_desarrollo' && p.deHumano ? 'tuyo'
    : p.estado === 'en_desarrollo' && p.peticion ? 'permiso'
    : p.estado === 'revision' && fallida(p) ? 'fallo'
    : p.estado !== 'pendiente' ? p.estado : p.faltan.length ? 'bloqueado' : p.esperando ? 'espera' : p.sinCompletar ? 'sin_completar' : 'listo';

  const fallida = p => !!p.prueba && p.prueba.estado !== 'bien';

  function el(tag, props = {}, ...hijos) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...hijos.filter(h => h !== undefined && h !== null));
    return e;
  }
  function svg(tag, attrs) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  const icono = (nombre, clase = '') => {
    const s = svg('svg', { viewBox: '0 0 16 16', width: 16, height: 16, class: `icono ${clase}`, 'aria-hidden': 'true' });
    s.append(svg('path', { d: ICONOS[nombre] }));
    return s;
  };

  // Niveles según las dependencias (columnas, o filas en vertical); dentro de cada uno, orden según la posición de los padres.
  function colocar(pasos) {
    const v = prefs.vertical, an = 210, al = prefs.compacta ? 38 : 104;
    const [largo, grueso, separa] = v ? [al, an, 44] : [an, al, 70];
    const porId = new Map(pasos.map(p => [p.id, p])), nivel = new Map();
    const n = p => {
      if (!nivel.has(p.id)) nivel.set(p.id, p.depende_de.length ? 1 + Math.max(...p.depende_de.map(d => n(porId.get(d)))) : 0);
      return nivel.get(p.id);
    };
    const niveles = [];
    pasos.forEach(p => (niveles[n(p)] ??= []).push(p));
    const total = Math.max(...niveles.map(c => c.length)) * (grueso + HUECO) - HUECO;
    const lado = new Map(), pos = new Map();
    niveles.forEach((c, i) => {
      const media = p => p.depende_de.length ? p.depende_de.reduce((s, d) => s + lado.get(d), 0) / p.depende_de.length : 0;
      if (i) c.sort((a, b) => media(a) - media(b));
      const inicio = MARGEN + (total - (c.length * (grueso + HUECO) - HUECO)) / 2;
      c.forEach((p, j) => {
        const eje = MARGEN + i * (largo + separa), cruz = inicio + j * (grueso + HUECO);
        lado.set(p.id, cruz);
        pos.set(p.id, v ? { x: cruz, y: eje } : { x: eje, y: cruz });
      });
    });
    const ejeTotal = niveles.length * (largo + separa) - separa;
    return { pos, an, al, ancho: MARGEN * 2 + (v ? total : ejeTotal), alto: MARGEN * 2 + (v ? ejeTotal : total) };
  }

  /** Los pasos con las conexiones que propone el usuario, si está probando otro orden. */
  const conOrden = plan => {
    const x = plan.nuevoOrden;
    return x && !x.caducada ? plan.pasos.map(p => x.conexiones[p.id] ? { ...p, depende_de: x.conexiones[p.id], depende_antes: p.depende_de } : p) : plan.pasos;
  };
  const claveOrden = x => `${x.n}/${x.estado}/${!!x.caducada}`;

  /** El paso, todo lo que necesita y todo lo que depende de él. */
  function relacionados(pasos, id) {
    const r = new Set([id]), porId = new Map(pasos.map(p => [p.id, p]));
    const subir = x => porId.get(x).depende_de.forEach(d => { if (!r.has(d)) { r.add(d); subir(d); } });
    subir(id);
    const abajo = new Set([id]);
    for (let n = 0; n !== abajo.size;) {
      n = abajo.size;
      for (const p of pasos) if (p.depende_de.some(d => abajo.has(d))) abajo.add(p.id);
    }
    return { arriba: r, abajo, todos: new Set([...r, ...abajo]) };
  }

  /** Vuelve a mostrar el paso en el panel de la derecha. */
  function dejarOrden() {
    viendoRequisitos = false;
    const x = datos.plan?.nuevoOrden;
    if (x) ordenVisto = claveOrden(x);
  }

  function elegir(id, resaltar = true) {
    camino = resaltar ? id : undefined;
    elegido = id;
    if (edicion) edicion.oculta = true;
    dejarOrden();
    menuDe = undefined;
    pintar();
  }

  function diagrama(pasos) {
    const { pos, an, al, ancho, alto } = colocar(pasos);
    tamano = { ancho, alto };
    const rel = camino && relacionados(pasos, camino);
    const lienzo = el('div', { className: 'lienzo' });
    lienzo.style.width = ancho + 'px';
    lienzo.style.height = alto + 'px';
    const s = svg('svg', { width: ancho, height: alto, 'aria-hidden': 'true' });
    const defs = svg('defs', {});
    for (const [id, clase] of [['flecha', 'punta'], ['flecha-camino', 'punta camino']]) {
      const m = svg('marker', { id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto' });
      m.append(svg('path', { d: 'M0 0L8 4L0 8z', class: clase }));
      defs.append(m);
    }
    s.append(defs);
    const lineas = [], toques = [];
    for (const p of pasos) for (const d of p.depende_de) {
      const a = pos.get(d), b = pos.get(p.id);
      let trazo;
      if (prefs.vertical) {
        const x1 = a.x + an / 2, y1 = a.y + al, x2 = b.x + an / 2, y2 = b.y - 2;
        trazo = `M${x1} ${y1}C${x1} ${y1 + 24} ${x2} ${y2 - 24} ${x2} ${y2}`;
      } else {
        const x1 = a.x + an, y1 = a.y + al / 2, x2 = b.x - 2, y2 = b.y + al / 2;
        trazo = `M${x1} ${y1}C${x1 + 35} ${y1} ${x2 - 35} ${y2} ${x2} ${y2}`;
      }
      const dentro = rel && ((rel.arriba.has(d) && rel.arriba.has(p.id)) || (rel.abajo.has(d) && rel.abajo.has(p.id)));
      lineas.push([dentro, svg('path', { d: trazo, class: `linea${dentro ? ' camino' : rel ? ' lejos' : ''}${p.depende_antes && !p.depende_antes.includes(d) ? ' nueva' : ''}`, 'marker-end': `url(#flecha${dentro ? '-camino' : ''})` })]);
      if (p.editable) toques.push(svg('path', { d: trazo, class: 'toque', 'data-de': d, 'data-a': p.id }));
    }
    // Las resaltadas, encima.
    s.append(...lineas.sort((a, b) => !!a[0] - !!b[0]).map(l => l[1]), ...toques);
    lienzo.append(s);
    for (const p of pasos) {
      const sit = situacion(p), [dibujo, etiqueta] = TEXTO[sit], { x, y } = pos.get(p.id);
      const quien = p.ejecutor ? icono(p.ejecutor, 'quien') : null;
      const estado = `${etiqueta}${p.ejecutor ? `. Lo hace: ${QUIEN[p.ejecutor]}` : ''}`;
      const cuerpo = el('button', {
        className: 'cuerpo', id: `caja-${p.id}`, title: `${p.titulo}\n${estado}${p.critico ? `\nCrítico: ${porQueCritico(p)}` : ''}${p.comprobacion ? `\nSe comprueba: ${p.comprobacion}` : ''}${suyos(p).length ? `\nRequisitos: ${suyos(p).map(r => r.id).join(', ')}` : ''}${p.abreSesion ? '\nAl pulsar se abre su sesión' : ''}`,
        onclick: () => { if (acabaDeArrastrar) return; elegir(p.id, camino !== p.id); if (p.abreSesion) verSesion(p, true); },
      });
      cuerpo.setAttribute('aria-label', `${p.titulo}. ${p.critico ? 'Paso crítico. ' : ''}${estado}`);
      const escudo = p.critico ? icono('escudo', 'critico') : null;
      if (prefs.compacta) cuerpo.append(icono(dibujo, 'marca'), ...(escudo ? [escudo] : []), el('span', { className: 'titulo', textContent: p.titulo }), ...(quien ? [quien] : []));
      else cuerpo.append(el('span', { className: 'titulo' }, escudo, p.titulo),
        ...(p.comprobacion ? [el('span', { className: 'prueba', textContent: `Prueba: ${p.comprobacion}` })] : []),
        el('span', { className: 'estado' }, icono(dibujo, 'marca'), el('span', { textContent: etiqueta }), quien));
      cuerpo.setAttribute('aria-pressed', String(p.id === elegido));
      const mas = el('button', {
        className: 'mas', id: `mas-${p.id}`, title: 'Opciones del paso', textContent: '▾',
        onclick: () => { menuDe = menuDe === p.id ? undefined : p.id; pintar(); if (menuDe) enfocarOpcion(0); },
      });
      mas.setAttribute('aria-label', `Opciones de ${p.titulo}`);
      mas.setAttribute('aria-haspopup', 'menu');
      mas.setAttribute('aria-expanded', String(menuDe === p.id));
      const clases = ['caja', sit];
      if (prefs.compacta) clases.push('compacta');
      if (p.id === elegido) clases.push('elegida');
      if (rel && !rel.todos.has(p.id)) clases.push('lejos');
      if (antesPorId.get(p.id) === 'bloqueado' && sit !== 'bloqueado') clases.push('desbloqueada');
      if (p.editable) clases.push('movible');
      if (p.depende_antes) clases.push('movida');
      const caja = el('div', { className: clases.join(' ') }, cuerpo, mas);
      caja.dataset.paso = p.id;
      // De aquí se tira para conectar con otro paso. Con el teclado se hace desde el menú.
      if (!datos.archivado && pasos.some(q => q.editable && q !== p)) caja.append(el('div', { className: `asa${prefs.vertical ? ' abajo' : ''}`, title: 'Arrastra hasta otro paso para que espere a este' }));
      Object.assign(caja.style, { left: x + 'px', top: y + 'px', width: an + 'px', height: al + 'px' });
      lienzo.append(caja);
    }
    antesPorId = new Map(pasos.map(p => [p.id, situacion(p)]));
    return el('div', { className: 'zona' }, el('div', { className: 'marco' }, lienzo));
  }

  const limitar = (n, min, max) => Math.min(max, Math.max(min, n));
  const zona = () => app.querySelector('.zona');

  function aplicarZoom() {
    const marco = app.querySelector('.marco');
    if (!marco) return;
    marco.style.width = tamano.ancho * zoom + 'px';
    marco.style.height = tamano.alto * zoom + 'px';
    marco.firstChild.style.transform = `scale(${zoom})`;
    document.getElementById('ctl-cien').textContent = `${Math.round(zoom * 100)} %`;
  }
  /** Cambia el zoom sin mover el punto (x, y) de la zona visible; sin punto, su centro. */
  function ponerZoom(nuevo, x, y) {
    const z = zona();
    x ??= z.clientWidth / 2;
    y ??= z.clientHeight / 2;
    const px = (z.scrollLeft + x) / zoom, py = (z.scrollTop + y) / zoom;
    cerrarMenu(false);
    zoom = limitar(nuevo, 0.25, 2);
    aplicarZoom();
    z.scrollLeft = px * zoom - x;
    z.scrollTop = py * zoom - y;
  }
  function ajustar(minimo) {
    const z = zona();
    zoom = z.clientWidth ? limitar(Math.min(z.clientWidth / tamano.ancho, (z.clientHeight - 52) / tamano.alto), minimo, 1) : 1;
    aplicarZoom();
  }

  function guardarPrefs(cambio) {
    Object.assign(prefs, cambio);
    vscode.postMessage({ tipo: 'preferencias', prefs });
  }
  function controles() {
    const b = (id, textContent, title, onclick, pulsado) => {
      const e = el('button', { id: `ctl-${id}`, textContent, title, onclick });
      e.setAttribute('aria-label', title);
      if (pulsado !== undefined) e.setAttribute('aria-pressed', String(pulsado));
      return e;
    };
    const cambiar = clave => () => { guardarPrefs({ [clave]: !prefs[clave] }); zoom = undefined; pintar(); };
    const c = el('div', { className: 'controles' },
      b('menos', '−', 'Alejar', () => ponerZoom(zoom / 1.2)), b('cien', '100 %', 'Volver al 100 %', () => ponerZoom(1)),
      b('mas', '+', 'Acercar', () => ponerZoom(zoom * 1.2)), b('ajustar', 'Ajustar', 'Ajustar a la ventana', () => ajustar(0.25)),
      b('compacta', 'Compacta', 'Vista compacta: cajas de una línea', cambiar('compacta'), prefs.compacta),
      b('vertical', 'Vertical', 'Diagrama de arriba abajo', cambiar('vertical'), prefs.vertical));
    if (!datos.archivado) c.append(b('anadir', 'Añadir paso', 'Añadir un paso al plan', () => editar('anadir')));
    const x = datos.plan.cambioPlan;
    if (x) {
      const verbo = x.rehacer ? 'Rehacer' : 'Deshacer';
      const d = b('revertir', `${verbo} cambio`, x.motivo ?? `${verbo}: ${x.que}. Solo cambia el plan, no los archivos.`, () => vscode.postMessage({ tipo: 'revertirCambio', plan: datos.plan.id, cuando: x.cuando }));
      d.disabled = !!x.motivo;
      c.append(d);
    }
    c.setAttribute('role', 'toolbar');
    c.setAttribute('aria-label', 'Vista del diagrama');
    return c;
  }

  /** Lo que espera algo del usuario. Primero, lo que tiene al agente parado. */
  const PARADOS = ['espera', 'permiso', 'fallo', 'revision'];
  const ORDEN_TURNO = [...PARADOS, 'sin_atender', 'sin_abrir', 'tuyo', 'listo'];
  const pendientes = pasos => pasos.filter(p => ORDEN_TURNO.includes(situacion(p))).sort((a, b) => ORDEN_TURNO.indexOf(situacion(a)) - ORDEN_TURNO.indexOf(situacion(b)));
  /** Aviso de que el plan del usuario tiene pasos sin completar. */
  function porCompletar(plan) {
    const n = datos.archivado || !plan.manual ? 0 : plan.pasos.filter(p => p.sinCompletar).length;
    if (!n) return null;
    const cuantos = `${n} ${n === 1 ? 'paso' : 'pasos'} sin completar`;
    const d = el('div', { className: `turno${plan.atendido ? '' : ' pendiente'}` }, icono(plan.atendido ? 'giro' : 'lapiz'));
    if (plan.atendido) d.append(el('span', { textContent: `${AGENTE} está completando tu plan: ${cuantos}.` }));
    else d.append(el('span', {}, el('strong', { textContent: `Tu plan tiene ${cuantos}. ` }), 'Edítalos tú o reorganízalos antes, si quieres.'),
      boton('principal', `Que los complete ${AGENTE}`, () => vscode.postMessage({ tipo: 'completar' }), 'ctl-completar'));
    return d;
  }
  function turno(pasos) {
    const mios = pendientes(pasos);
    const cuantos = (...s) => mios.filter(p => s.includes(situacion(p))).length;
    const frases = [[cuantos('espera', 'listo'), 'paso espera tu decisión', 'pasos esperan tu decisión'], [cuantos('permiso'), 'paso pide permiso', 'pasos piden permiso'], [cuantos('fallo'), 'comprobación no salió bien', 'comprobaciones no salieron bien'], [cuantos('revision'), 'paso por revisar', 'pasos por revisar'],
      [cuantos('sin_atender'), `paso espera a que ${AGENTE} continúe`, `pasos esperan a que ${AGENTE} continúe`],
      [cuantos('sin_abrir'), 'sesión por iniciar', 'sesiones por iniciar'],
      [cuantos('tuyo'), 'paso para que lo desarrolles tú', 'pasos para que los desarrolles tú']]
      .filter(f => f[0]).map(([n, uno, varios]) => `${n} ${n === 1 ? uno : varios}`);
    const d = el('div', { className: `turno${mios.length ? ' pendiente' : ''}` });
    if (!mios.length) {
      d.append(el('span', { textContent: pasos.every(p => p.estado === 'hecho' || p.estado === 'omitido') ? 'Plan terminado.' : `Nada pendiente de ti. Continúa ${AGENTE}.` }));
      return d;
    }
    const i = mios.findIndex(p => p.id === elegido);
    d.append(icono('campana'), el('span', {}, el('strong', { textContent: 'Te toca a ti: ' }), frases.join(', ') + '.'));
    if (mios.length > 1 || i < 0) d.append(el('button', {
      id: 'ctl-siguiente', className: 'secundario', textContent: i < 0 ? 'Ver' : `Siguiente (${i + 1} de ${mios.length})`,
      onclick: () => { datos.elegir = mios[(i + 1) % mios.length].id; camino = undefined; pintar(); },
    }));
    return d;
  }

  // --- Reorganizar el plan ---

  const mover = gesto => vscode.postMessage({ tipo: 'mover', plan: datos.plan.id, gesto });
  const decidirOrden = accion => vscode.postMessage({ tipo: 'propuesta', plan: datos.plan.id, n: datos.plan.nuevoOrden.n, accion });
  const VEREDICTO = { viable: ['check', 'Viable', 'bien'], con_cambios: ['aviso', 'Viable con cambios', 'medio'], no_recomendable: ['cruz', 'No recomendable', 'mal'] };
  /** [icono, texto, clase] del momento en que está la propuesta. */
  const estadoOrden = x => x.caducada ? ['aviso', 'El plan ha cambiado', 'medio'] : x.estado === 'evaluada' ? VEREDICTO[x.veredicto]
    : !x.atendida ? ['reloj', 'Pendiente de evaluar', 'medio'] : x.ocupada ? ['reloj', `${AGENTE} lo evaluará al acabar lo que está haciendo`, 'curso']
    : ['giro', x.estado === 'evaluando' ? `${AGENTE} está evaluando el orden nuevo` : `Esperando a ${AGENTE}`, 'curso'];
  function barraOrden(x, viendo) {
    const [dibujo, texto, clase] = estadoOrden(x);
    const d = el('div', { className: `turno orden orden-${clase}` }, icono(dibujo, 'marca'), el('span', {}, el('strong', { textContent: 'Orden nuevo sin aplicar. ' }), `${texto}.`),
      el('span', { className: 'grupo' }, viendo ? null : boton('secundario', 'Ver', () => { ordenVisto = undefined; viendoRequisitos = false; if (edicion) edicion.oculta = true; pintar(); }, 'ctl-orden'), boton('secundario', 'Descartar', () => decidirOrden('descartar'), 'ctl-descartar')));
    d.setAttribute('role', 'status');
    return d;
  }
  function detalleOrden(x) {
    const [dibujo, texto, clase] = estadoOrden(x), lista = ids => ids.length ? ids.join(', ') : 'ninguno';
    const d = el('div', { className: 'contenido' }, el('h2', { textContent: 'Reorganizar el plan' }),
      el('p', { className: `estado orden-${clase}` }, icono(dibujo, 'marca'), el('span', { textContent: texto })));
    if (x.caducada) d.append(el('p', { className: 'texto', textContent: x.caducada }));
    else if (x.explicacion) d.append(el('p', { className: 'texto', textContent: x.explicacion }));
    else if (!x.atendida) d.append(el('p', { className: 'texto', textContent: `${AGENTE} no está atendiendo el plan. Escribe «continúa el plan de ${MARCA}» en su conversación o abre una nueva.` }));
    else d.append(el('p', { className: 'texto', textContent: 'Puedes seguir moviendo pasos: se evalúan todos juntos.' }));
    if (x.avisos.length) d.append(el('h3', { textContent: 'Archivos en común' }), ...x.avisos.map(t => el('p', { className: 'choque', textContent: t })));
    if (x.ajustes.length) d.append(el('h3', { textContent: `Ajustes que propone ${AGENTE}` }), ...x.ajustes.map(a => el('div', { className: 'ajuste' }, el('strong', { textContent: a.titulo }), el('ul', {},
      a.esperaA ? el('li', {}, 'Esperaría a: ', a.esperaA.length ? a.esperaA.map(e => e.titulo + (e.motivo ? ` (${e.motivo})` : '')).join(', ') : 'ninguno') : null,
      a.descripcion ? el('li', { className: 'texto', textContent: `Qué hay que hacer: ${a.descripcion}` }) : null,
      a.comprobacion ? el('li', { className: 'texto', textContent: `Se comprueba: ${a.comprobacion}` }) : null,
      a.archivos ? el('li', { textContent: `Archivos: ${lista(a.archivos)}` }) : null))));
    if (x.cambios.length) d.append(el('h3', { textContent: 'Lo que has movido' }), ...x.cambios.map(c => el('div', { className: 'ajuste' }, el('strong', { textContent: c.titulo }),
      el('ul', {}, el('li', { textContent: `Ahora espera a: ${lista(c.antes)}` }), el('li', { textContent: `Esperaría a: ${lista(c.ahora)}` })))));
    const b = (principal, t, accion, id) => boton(principal ? 'principal' : 'secundario', t, accion, id);
    const acciones = el('div', { className: 'acciones' }), aplicar = () => decidirOrden('aplicar');
    if (!x.caducada) {
      if (x.estado !== 'evaluada') { if (!x.atendida) acciones.append(b(true, `Abrir ${AGENTE}`, continuar)); acciones.append(b(false, 'Aplicar sin evaluar', aplicar, 'orden-aplicar')); }
      else if (x.ajustes.length) acciones.append(b(true, 'Aplicar con los ajustes', () => decidirOrden('ajustada'), 'orden-ajustada'), b(false, 'Aplicar sin los ajustes', aplicar, 'orden-aplicar'));
      else acciones.append(b(x.veredicto === 'viable', x.veredicto === 'viable' ? 'Aplicar' : 'Aplicar igualmente', aplicar, 'orden-aplicar'));
    }
    acciones.append(b(x.caducada || x.veredicto === 'no_recomendable', 'Descartar', () => decidirOrden('descartar'), 'orden-descartar'));
    return el('section', { className: 'detalle' }, d, el('div', { className: 'pie' }, acciones));
  }

  // --- Requisitos de la SPEC ---

  /** Los requisitos que cubre el paso y siguen en la SPEC. */
  const suyos = p => (datos.plan.cobertura ?? []).filter(r => p.cubre?.includes(r.id));
  const REQUISITO = { hecho: ['check', 'Hecho', 'bien'], en_marcha: ['giro', 'En marcha', 'curso'], pendiente: ['circulo', 'Pendiente', 'nada'], sin_cubrir: ['aviso', 'Ningún paso lo cubre', 'medio'], fuera: ['raya', 'Fuera de este plan', 'nada'] };
  const verRequisito = r => {
    const texto = r.titulo ? `${r.id}. ${r.titulo}` : r.id;
    return datos.plan.specExiste ? Object.assign(boton('enlace', texto, () => vscode.postMessage({ tipo: 'verSpec', id: r.id })), { title: 'Abrir en la SPEC' }) : el('span', { textContent: texto });
  };
  function resumenRequisitos(plan) {
    const cuentan = plan.cobertura.filter(r => r.estado !== 'fuera'), faltan = cuentan.filter(r => r.estado === 'sin_cubrir').length;
    return el('span', { className: 'resumen-requisitos' }, Object.assign(boton('enlace', `Requisitos: ${cuentan.filter(r => r.estado === 'hecho').length} de ${cuentan.length} hechos`, () => { const ver = !viendoRequisitos; dejarOrden(); viendoRequisitos = ver; if (edicion) edicion.oculta = true; pintar(); }, 'ctl-requisitos'), { title: 'Ver qué paso cubre cada requisito' }),
      faltan ? el('span', { className: 'faltan' }, icono('aviso'), `${faltan} sin cubrir`) : null);
  }
  function detalleRequisitos(plan) {
    const irA = id => el('button', { className: 'enlace', textContent: plan.pasos.find(p => p.id === id).titulo, onclick: () => elegir(id, false) });
    const decidir = (r, fuera) => vscode.postMessage({ tipo: 'requisito', plan: plan.id, id: r.id, fuera });
    return el('section', { className: 'detalle' }, el('div', { className: 'contenido' }, el('h2', { textContent: 'Requisitos de la SPEC' }),
      el('p', { className: 'texto', textContent: `Un requisito está hecho cuando terminan todos los pasos que lo cubren. Los relaciona ${AGENTE}: compruébalo al revisar.` }),
      ...plan.cobertura.map(r => {
        const [dibujo, texto, clase] = REQUISITO[r.estado];
        const d = el('div', { className: 'requisito' }, el('p', { className: 'titulo-requisito' }, verRequisito(r)), el('p', { className: `estado orden-${clase}` }, icono(dibujo, 'marca'), el('span', { textContent: texto + (r.motivo ? `: ${r.motivo}` : '') })));
        if (r.pasos.length) d.append(el('p', {}, r.pasos.length === 1 ? 'Paso: ' : 'Pasos: ', ...r.pasos.flatMap((id, i) => i ? [', ', irA(id)] : [irA(id)])));
        if (!datos.archivado && r.estado === 'sin_cubrir') d.append(el('div', { className: 'acciones' }, boton('secundario', 'Añadir un paso...', () => editar('anadir', undefined, r), `req-anadir-${r.id}`), boton('secundario', 'Dejarlo fuera', () => decidir(r, true), `req-fuera-${r.id}`)));
        if (!datos.archivado && r.estado === 'fuera') d.append(el('div', { className: 'acciones' }, boton('secundario', 'Incluirlo en el plan', () => decidir(r, false), `req-dentro-${r.id}`)));
        return d;
      })), el('div', { className: 'pie' }, el('div', { className: 'acciones' }, boton('secundario', 'Volver al paso', () => { dejarOrden(); pintar(); }, 'req-volver'))));
  }
  /** La SPEC ya no dice lo mismo que cuando se hizo el plan. */
  function barraSpec(plan) {
    const c = plan.cambioSpec, decidir = contarlo => () => vscode.postMessage({ tipo: 'cambioSpec', plan: plan.id, clave: c.clave, contarlo });
    const frases = [['Modificados', c.cambiados], ['Nuevos', c.nuevos], ['Quitados', c.quitados]].filter(([, ids]) => ids.length).map(([t, ids]) => `${t}: ${ids.join(', ')}.`);
    if (c.resto) frases.push(frases.length ? 'También cambia otro texto.' : plan.cobertura.length ? 'Los requisitos siguen igual.' : 'Puede afectar al plan.');
    const d = el('div', { className: 'turno orden orden-medio' }, icono('aviso', 'marca'), el('span', {}, el('strong', { textContent: 'La SPEC ha cambiado. ' }), frases.join(' ')),
      el('span', { className: 'grupo' }, Object.assign(boton('secundario', `Avisar a ${AGENTE}`, decidir(true), 'ctl-spec-avisar'), { title: 'Volverá a leer la SPEC y ajustará los pasos sin empezar' }),
        Object.assign(boton('secundario', 'No afecta al plan', decidir(false), 'ctl-spec-ignorar'), { title: 'Quita este aviso y no cambia nada' })));
    d.setAttribute('role', 'status');
    return d;
  }

  /** Dónde caería lo que se arrastra: sobre otra caja o sobre una flecha. */
  function destino(a, x, y) {
    const t = document.elementFromPoint(x, y), caja = t?.closest?.('.caja'), flecha = t?.closest?.('.toque');
    const pasos = conOrden(datos.plan), otro = caja && caja.dataset.paso !== a.id && pasos.find(p => p.id === caja.dataset.paso);
    if (a.tipo === 'conexion') return otro && otro.editable ? { nodo: caja, gesto: { tipo: 'conectar', de: a.id, a: otro.id }, texto: `«${conPuntos(otro.titulo)}» esperará a este` } : undefined;
    if (otro) return { nodo: caja, gesto: { tipo: 'mover', id: a.id, tras: otro.id }, texto: `Después de «${conPuntos(otro.titulo)}»` };
    const { de, a: hasta } = flecha?.dataset ?? {};
    return flecha && de !== a.id && hasta !== a.id ? { nodo: flecha, gesto: { tipo: 'mover', id: a.id, tras: de, antes_de: hasta }, texto: 'Entre estos dos pasos' } : undefined;
  }
  /** Lo que sigue al ratón. Va fuera de "app", que se vuelve a pintar cuando el plan avanza. */
  function fantasma(a, x, y) {
    const d = destino(a, x, y);
    a.destino = d;
    if (!a.nodo) {
      a.nodo = el('div', { className: `fantasma ${a.tipo}` }, el('strong', { textContent: conPuntos(a.titulo) }), el('span', {}));
      document.body.append(a.nodo);
      if (a.tipo === 'conexion') { a.hilo = svg('svg', { class: 'hilo' }); a.hilo.append(svg('path', {})); document.body.append(a.hilo); }
    }
    a.nodo.style.left = Math.min(x + 14, innerWidth - 230) + 'px';
    a.nodo.style.top = Math.min(y + 14, innerHeight - 60) + 'px';
    a.nodo.lastChild.textContent = d ? d.texto : a.tipo === 'conexion' ? 'Suéltalo sobre un paso sin empezar' : 'Suéltalo sobre un paso o una flecha';
    a.nodo.classList.toggle('vale', !!d);
    const asa = a.hilo && app.querySelector(`.caja[data-paso="${CSS.escape(a.id)}"] .asa`)?.getBoundingClientRect();
    if (asa) a.hilo.firstChild.setAttribute('d', `M${asa.x + asa.width / 2} ${asa.y + asa.height / 2}L${x} ${y}`);
    for (const n of app.querySelectorAll('.destino')) if (n !== d?.nodo) n.classList.remove('destino');
    d?.nodo.classList.add('destino');
    // Cerca del borde, el diagrama avanza solo.
    const z = zona(), r = z.getBoundingClientRect(), paso = (v, min, max) => v < min + 30 ? -14 : v > max - 30 ? 14 : 0;
    z.scrollLeft += paso(x, r.left, r.right);
    z.scrollTop += paso(y, r.top, r.bottom);
  }
  function quitarFantasma(a) {
    a.nodo?.remove();
    a.hilo?.remove();
    for (const n of app.querySelectorAll('.destino')) n.classList.remove('destino');
  }
  function menuFlecha(plan) {
    const { de, a, x, y } = flechaDe, nombre = id => conPuntos(plan.pasos.find(p => p.id === id)?.titulo ?? id);
    const m = el('div', { className: 'menu' }, el('div', { className: 'rotulo', textContent: `«${nombre(a)}» espera a «${nombre(de)}»` }),
      el('button', { textContent: 'Quitar esta conexión', onclick: () => { cerrarFlecha(); mover({ tipo: 'desconectar', de, a }); } }));
    app.append(m);
    m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
  }
  function cerrarFlecha() {
    if (!flechaDe) return;
    flechaDe = undefined;
    app.querySelector('.menu')?.remove();
  }

  /** Aviso y botones de un plan del historial. */
  function deHistorial(plan) {
    const { fecha, terminado, hayActual } = datos.archivado;
    const pedir = tipo => () => vscode.postMessage({ tipo, plan: plan.id });
    const d = el('div', { className: 'turno antiguo' }, icono('reloj'),
      el('span', {}, el('strong', { textContent: 'Plan anterior' }), `, guardado el ${fecha}. Solo lectura.`),
      el('span', { className: 'grupo' }, hayActual ? boton('secundario', 'Volver al plan actual', pedir('volver'), 'ctl-volver') : null,
        terminado ? null : boton('secundario', 'Retomar...', pedir('retomarPlan'), 'ctl-retomar'), boton('secundario', 'Borrar...', pedir('borrarPlan'), 'ctl-borrar')));
    return d;
  }

  const mandar = (plan, p, accion, extra = {}) =>
    vscode.postMessage({ tipo: 'orden', orden: { plan: plan.id, id: p.id, revision: p.revision, accion, ...extra } });

  const pedirAExtension = (tipo, p) => vscode.postMessage({ tipo, id: p.id, revision: p.revision });

  const continuar = () => vscode.postMessage({ tipo: 'continuar' });

  /** Opciones del desplegable: [texto, acción]; sin acción es un rótulo. */
  function opciones(plan, p) {
    const sit = situacion(p), lista = [];
    const verDetalle = () => elegir(p.id, false);
    if (p.decidible) {
      if (p.choca.length) lista.push([`Comparte archivos con: ${p.choca.join(', ')}`]);
      lista.push(['Aceptar y que lo haga:']);
      for (const [valor, texto] of OPCIONES) if (!soloTuyo(p, valor)) lista.push([texto, () => aceptar(plan, p, valor)]);
      if (comandoDe(p)) lista.push([`Al terminar se ejecutará: ${comandoDe(p)}`]);
      lista.push(['Otras opciones:'], ['Pedir cambios...', () => pedirCambios(p)],
        ['Omitir', () => mandar(plan, p, 'omitir')]);
    }
    if (sit === 'fallo') lista.push(...(p.deHumano ? [['Seguir trabajando en él', () => mandar(plan, p, 'corregir', { comentario: '' })]] : [[`Enviar el error a ${AGENTE}`, () => mandar(plan, p, 'corregir', { comentario: '' })]]));
    if (p.estado === 'revision' && !datos.archivado) {
      lista.push([sit === 'fallo' ? 'Dar por bueno igualmente' : 'Dar por bueno', () => darPorBueno(plan, p)]);
      if (p.paraCommit && sit === 'revision') lista.push(['Dar por bueno y hacer commit...', () => pedirCommit(p)]);
      if (!p.deHumano) lista.push(['Pedir correcciones...', () => pedirCambios(p)]);
      lista.push([p.opinion ? 'Pedir otra segunda opinión' : 'Pedir una segunda opinión', () => pedirOpinion(plan, p)]);
      if (p.comando) lista.push(['Comprobar otra vez', () => mandar(plan, p, 'comprobar', { comando: p.comando })]);
    }
    if (p.estado === 'hecho' && p.paraCommit) lista.push(['Hacer commit...', () => pedirCommit(p)]);
    if (sit === 'comprobando') lista.push(['Parar la comprobación', pararPrueba], ['Ver la salida', verSalida]);
    if (sit === 'permiso') lista.push(['Permitir los archivos', () => mandar(plan, p, 'permitir')], ['No permitir', () => mandar(plan, p, 'denegar', { comentario: '' })]);
    if (p.cambios?.some(c => c.visible)) lista.push(['Ver los cambios', () => vscode.postMessage({ tipo: 'verCambios', id: p.id })]);
    if (p.conSesion) lista.push(['Ver la sesión', () => verSesion(p)]);
    if (sit === 'bloqueado') lista.push([`Antes debe terminar: ${p.faltan.map(id => plan.pasos.find(x => x.id === id).titulo).join(', ')}`]);
    if (sit === 'sin_atender') lista.push([`Abrir ${AGENTE} para continuar`, continuar]);
    if (sit === 'sin_abrir') lista.push(['Abrir la sesión otra vez', () => vscode.postMessage({ tipo: 'abrirSesion', id: p.id })]);
    if (p.guia) lista.push(['Ver guía completa', () => vscode.postMessage({ tipo: 'verGuia', id: p.id })]);
    if (sit === 'tuyo') lista.push([p.comando ? 'Terminar y comprobar' : 'Marcar como terminado', () => mandar(plan, p, 'terminar', { marcados: marcados(p), comentario: borradores[`${plan.id}/${p.id}/${p.revision}`] ?? '' })]);
    if (!datos.archivado && ['aceptado', 'preparando_guia', 'en_desarrollo', 'comprobando', 'revision'].includes(p.estado)) lista.push(['Reasignar', () => mandar(plan, p, 'reasignar')]);
    if (p.deshacible && !p.seApoyan.length) lista.push(['Deshacer paso...', () => pedirAExtension('deshacer', p)]);
    if (p.recuperable) lista.push(['Recuperar lo deshecho', () => pedirAExtension('recuperar', p)]);
    const cambios = p.editable ? edicionesDe(plan, p) : [];
    if (cambios.length) lista.push(['Cambiar el plan:'], ...cambios);
    lista.push(['Ver detalle', verDetalle]);
    return lista;
  }

  // --- Editar el plan: solo los pasos sin empezar ---

  const conPuntos = t => t.length > 34 ? t.slice(0, 33).trimEnd() + '…' : t;
  /** Si entre los dos hay algún paso, no se pueden unir ni intercambiar: quedaría un círculo. */
  function conAlgoEnMedio(pasos, a, b) {
    const x = relacionados(pasos, a), y = relacionados(pasos, b);
    return pasos.some(p => p.id !== a && p.id !== b && ((x.abajo.has(p.id) && y.arriba.has(p.id)) || (y.abajo.has(p.id) && x.arriba.has(p.id))));
  }
  const unibles = (plan, p) => plan.pasos.filter(q => q !== p && q.editable && !conAlgoEnMedio(plan.pasos, p.id, q.id));

  function edicionesDe(plan, p) {
    const lista = [['Editar paso...', () => editar('modificar', p)], ['Dividir en dos...', () => editar('dividir', p)]];
    if (unibles(plan, p).length) lista.push(['Unir con otro...', () => editar('unir', p)]);
    for (const q of plan.pasos) if (q.editable && p.depende_de.includes(q.id) && !conAlgoEnMedio(plan.pasos, p.id, q.id)) {
      lista.push([`Poner antes de «${conPuntos(q.titulo)}»`, () => mandarEdicion({ tipo: 'adelantar', id: p.id, a: q.id })]);
    }
    if (plan.pasos.length > 1) lista.push(['Mover a otro sitio...', () => editar('mover', p)]);
    lista.push(['Añadir un paso después...', () => editar('anadir', p)]);
    lista.push([p.critico ? 'Quitar la marca de crítico' : 'Marcar como crítico...', () => vscode.postMessage({ tipo: 'marcar', id: p.id })]);
    if (p.anadido) lista.push(['Quitar del plan...', () => mandarEdicion({ tipo: 'quitar', id: p.id })]);
    return lista;
  }

  const revisiones = () => Object.fromEntries(datos.plan.pasos.map(p => [p.id, p.revision]));
  const mandarEdicion = (e, n, rev = revisiones()) => vscode.postMessage({ tipo: 'editar', n, edicion: { plan: datos.plan.id, revisiones: rev, ...e } });

  /** Los archivos se escriben uno por línea. */
  const textos = p => ({ titulo: p?.titulo ?? '', descripcion: p?.descripcion ?? '', comprobacion: p?.comprobacion ?? '', archivos: (p?.archivos ?? []).join('\n'), ...(datos.plan.cobertura?.length ? { cubre: p ? suyos(p).map(r => r.id) : [] } : {}) });
  const juntar = (a, b) => ({
    titulo: `${a.titulo} y ${b.titulo[0].toLowerCase()}${b.titulo.slice(1)}`, descripcion: `${a.descripcion}\n\n${b.descripcion}`,
    comprobacion: [a.comprobacion, b.comprobacion].filter(Boolean).join('\n'), archivos: [...new Set([...a.archivos, ...b.archivos])].join('\n'),
    ...(datos.plan.cobertura?.length ? { cubre: [...new Set([...suyos(a), ...suyos(b)].map(r => r.id))] } : {}),
  });
  const edicionActual = () => edicion?.plan === planId && !datos.archivado ? edicion : undefined;

  function editar(tipo, p, requisito) {
    const abierta = edicionActual();
    if (abierta?.tocada) {
      // No se pierde lo escrito por abrir otra.
      abierta.oculta = false;
      if (abierta.tipo !== tipo || abierta.id !== p?.id) abierta.error = 'Guarda o descarta esta edición antes de empezar otra.';
      return pintar();
    }
    if (p) elegido = p.id;
    const pasos = datos.plan.pasos;
    const e = edicion = { n: ++numero, plan: planId, tipo, id: p?.id, nombre: p?.titulo, revisiones: revisiones() };
    if (tipo === 'modificar') Object.assign(e, { datos: textos(p), depende_de: [...p.depende_de] });
    // Sin elegir un paso, el nuevo va al final.
    if (tipo === 'anadir') Object.assign(e, { datos: textos(), depende_de: p ? [p.id] : pasos.filter(x => !pasos.some(y => y.depende_de.includes(x.id))).map(x => x.id), antes_de: [] });
    if (requisito) Object.assign(e.datos, { titulo: requisito.titulo, cubre: [requisito.id] });
    viendoRequisitos = false;
    if (tipo === 'dividir') Object.assign(e, { partes: [{ ...textos(p), comprobacion: '' }, { ...textos(), comprobacion: p.comprobacion ?? '', ...(datos.plan.cobertura?.length ? { cubre: suyos(p).map(r => r.id) } : {}) }], seguidas: true });
    if (tipo === 'mover') Object.assign(e, { tras: conOrden(datos.plan).find(x => x.id !== p.id && !p.depende_de.includes(x.id))?.id ?? pasos.find(x => x !== p).id, antes_de: '' });
    if (tipo === 'unir') { const q = unibles(datos.plan, p)[0]; Object.assign(e, { con: q.id, datos: juntar(p, q) }); }
    pintar();
    app.querySelector('.formulario input, .formulario select')?.focus();
  }

  /** Lo mismo que arrastrar la caja, para quien use el teclado. */
  function formularioMover(plan) {
    const e = edicion, pasos = conOrden(plan);
    const hijos = pasos.filter(p => p.editable && p.id !== e.id && p.depende_de.includes(e.tras));
    const s = (id, clave, opciones) => el('select', { id, onchange: ev => { e[clave] = ev.target.value; if (clave === 'tras') e.antes_de = ''; pintar(); } }, ...opciones.map(([value, textContent]) => el('option', { value, textContent, selected: value === e[clave] })));
    return el('section', { className: 'detalle' }, el('div', { className: 'contenido formulario' }, el('h2', { textContent: `${NOMBRES.mover}: ${e.nombre}` }),
      el('p', { className: 'texto', textContent: `También puedes arrastrar la caja hasta otro paso o hasta una flecha. ${AGENTE} evalúa el orden nuevo antes de que lo apliques.` }),
      el('label', { htmlFor: 'ed-tras', textContent: 'Después de' }), s('ed-tras', 'tras', pasos.filter(p => p.id !== e.id).map(p => [p.id, p.titulo])),
      ...(hijos.length ? [el('label', { htmlFor: 'ed-antes', textContent: 'Y antes de' }), s('ed-antes', 'antes_de', [['', 'Ninguno'], ...hijos.map(p => [p.id, p.titulo])])] : [])),
    el('div', { className: 'pie' }, el('div', { className: 'acciones' }, boton('principal', 'Proponer', () => {
      edicion = undefined;
      mover({ tipo: 'mover', id: e.id, tras: e.tras, ...(e.antes_de ? { antes_de: e.antes_de } : {}) });
      pintar();
    }, 'ed-guardar'), boton('secundario', 'Cancelar', () => { edicion = undefined; pintar(); }, 'ed-descartar'))));
  }

  const contarPasos = t => t.split('\n').filter(l => l.trim()).length;
  function empezarPlan() { nuevo = { n: ++numero, titulo: '', contexto: '', pasos: '', seguidos: true }; pintar(); document.getElementById('np-titulo')?.focus(); }
  function formularioPlan() {
    const x = nuevo, cuenta = el('small', { id: 'np-cuenta' });
    const crear = boton('principal', 'Crear plan', () => { x.enviando = true; delete x.error; vscode.postMessage({ tipo: 'crearPlan', n: x.n, escrito: { titulo: x.titulo, contexto: x.contexto, pasos: x.pasos, seguidos: x.seguidos } }); poner(); }, 'np-crear');
    const poner = () => {
      const n = contarPasos(x.pasos);
      cuenta.textContent = n === 1 ? '1 paso' : `${n} pasos`;
      crear.disabled = !x.titulo.trim() || !n || !!x.enviando;
    };
    const campo = (clave, texto, filas, ayuda) => {
      const c = el(filas ? 'textarea' : 'input', { id: `np-${clave}`, value: x[clave], placeholder: ayuda, ...(filas ? { rows: filas } : { type: 'text' }) });
      c.oninput = () => { x[clave] = c.value; poner(); };
      return [el('label', { htmlFor: c.id, textContent: texto }), c];
    };
    poner();
    const d = el('div', { className: 'formulario plan-nuevo' }, el('h1', { textContent: 'Crear un plan a mano' }),
      el('p', { className: 'texto', textContent: `Escribe solo los títulos. Después puedes completar cada paso tú o pedírselo a ${AGENTE}, que no cambiará tu reparto.` }),
      ...campo('titulo', 'Qué quieres conseguir', 0, 'Por ejemplo: un buscaminas para el navegador'),
      ...campo('pasos', 'Pasos, uno por línea', 8, 'Tablero y minas\nDescubrir casillas\nBanderas y final de la partida\nInterfaz'), cuenta,
      el('label', { className: 'opcion' }, el('input', { type: 'checkbox', id: 'np-seguidos', checked: x.seguidos, onchange: e => { x.seguidos = e.target.checked; } }), el('span', { textContent: 'Cada paso espera al anterior' })),
      ...campo('contexto', 'Qué debe saber quien lo haga (opcional)', 3, 'Tecnologías, decisiones ya tomadas, lo que no hay que tocar...'));
    if (x.error) { const m = el('p', { className: 'choque', textContent: x.error }); m.setAttribute('role', 'alert'); d.append(m); }
    d.append(el('div', { className: 'acciones' }, crear, boton('secundario', 'Cancelar', () => { nuevo = undefined; pintar(); }, 'np-cancelar')));
    return d;
  }

  const NOMBRES = { mover: 'Mover paso', modificar: 'Editar paso', anadir: 'Añadir un paso', dividir: 'Dividir en dos', unir: 'Unir pasos' };
  function formulario(plan) {
    const e = edicion, listo = () => [e.datos, ...e.partes ?? []].every(t => !t || (t.titulo.trim() && (plan.manual || t.descripcion.trim())));
    const guardar = boton('principal', e.enviando ? 'Guardando...' : 'Guardar', () => {
      const convertir = t => ({ ...t, archivos: t.archivos.split('\n') });
      const { tipo, id, depende_de, antes_de, seguidas, con } = e;
      e.enviando = true;
      delete e.error;
      mandarEdicion({ tipo, id, depende_de, antes_de, seguidas, con, datos: e.datos && convertir(e.datos), partes: e.partes?.map(convertir) }, e.n, e.revisiones);
      pintar();
    }, 'ed-guardar');
    const activar = () => { guardar.disabled = !listo() || !!e.enviando; };
    activar();
    const tocar = () => { e.tocada = true; activar(); };
    const campo = (id, texto, t, clave, filas, ayuda = '') => {
      const c = el(filas ? 'textarea' : 'input', { id: `ed-${id}-${clave}`, value: t[clave], placeholder: ayuda, ...(filas ? { rows: filas } : { type: 'text' }) });
      c.oninput = () => { t[clave] = c.value; tocar(); };
      return [el('label', { htmlFor: c.id, textContent: texto }), c];
    };
    const campos = (id, t) => [...campo(id, 'Título', t, 'titulo', 0), ...campo(id, 'Qué hay que hacer', t, 'descripcion', 4, plan.manual ? `Si lo dejas en blanco, lo completa ${AGENTE}` : ''),
      ...campo(id, 'Cómo se comprueba', t, 'comprobacion', 2, `Si lo dejas en blanco, lo completa ${AGENTE}`),
      ...campo(id, 'Archivos, uno por línea', t, 'archivos', 3, `Si lo dejas en blanco, los completa ${AGENTE}`),
      ...(t.cubre ? [el('fieldset', { className: 'casillas' }, el('legend', { textContent: 'Requisitos que cubre' }), ...plan.cobertura.map(r => el('label', { className: 'opcion' },
        el('input', { type: 'checkbox', id: `ed-${id}-req-${r.id}`, checked: t.cubre.includes(r.id), onchange: ev => { t.cubre = ev.target.checked ? [...t.cubre, r.id] : t.cubre.filter(x => x !== r.id); tocar(); } }),
        el('span', { textContent: r.titulo ? `${r.id}. ${r.titulo}` : r.id }))))] : [])];
    const casillas = (id, texto, clave, pasos) => pasos.length ? el('fieldset', { className: 'casillas' }, el('legend', { textContent: texto }), ...pasos.map(p => el('label', { className: 'opcion' },
      el('input', { type: 'checkbox', id: `ed-${id}-${p.id}`, checked: e[clave].includes(p.id), onchange: ev => {
        e[clave] = ev.target.checked ? [...e[clave], p.id] : e[clave].filter(x => x !== p.id);
        tocar();
      } }), el('span', { textContent: p.titulo })))) : null;

    const f = el('div', { className: 'contenido formulario' }, el('h2', { textContent: e.nombre && e.tipo !== 'anadir' ? `${NOMBRES[e.tipo]}: ${e.nombre}` : NOMBRES[e.tipo] }));
    if (e.tipo === 'modificar') {
      const abajo = plan.pasos.some(p => p.id === e.id) ? relacionados(plan.pasos, e.id).abajo : new Set([e.id]);
      f.append(...campos('p', e.datos), casillas('dep', 'Espera a que terminen', 'depende_de', plan.pasos.filter(p => !abajo.has(p.id))) ?? '');
    }
    if (e.tipo === 'anadir') f.append(...campos('p', e.datos), casillas('dep', 'Espera a que terminen', 'depende_de', plan.pasos) ?? '',
      casillas('ant', 'Va antes de', 'antes_de', plan.pasos.filter(p => p.editable)) ?? '');
    if (e.tipo === 'dividir') f.append(el('p', { className: 'texto', textContent: `Reparte el contenido entre las dos partes. Si prefieres que lo divida ${AGENTE}, usa «Pedir cambios» cuando el paso esté listo.` }),
      ...e.partes.map((t, i) => el('fieldset', { className: 'parte' }, el('legend', { textContent: i ? 'Segunda parte' : 'Primera parte' }), ...campos(i ? 'b' : 'a', t))),
      el('label', { className: 'opcion' }, el('input', { type: 'checkbox', id: 'ed-seguidas', checked: e.seguidas, onchange: ev => { e.seguidas = ev.target.checked; tocar(); } }), el('span', { textContent: 'La segunda espera a la primera' })));
    if (e.tipo === 'unir') {
      const este = plan.pasos.find(p => p.id === e.id), otros = este ? unibles(plan, este) : [];
      const s = el('select', { id: 'ed-con', onchange: () => {
        e.con = s.value;
        e.datos = juntar(este, otros.find(p => p.id === e.con));
        pintar();
      } }, ...otros.map(p => el('option', { value: p.id, textContent: p.titulo, selected: p.id === e.con })));
      f.append(el('label', { htmlFor: 'ed-con', textContent: 'Unir con' }), s, ...campos('p', e.datos));
    }
    const pie = el('div', { className: 'pie' });
    if (e.error) { const m = el('p', { className: 'choque', textContent: e.error }); m.setAttribute('role', 'alert'); pie.append(m); }
    pie.append(el('div', { className: 'acciones' }, guardar, boton('secundario', 'Descartar', () => { edicion = undefined; pintar(); }, 'ed-descartar')));
    return el('section', { className: 'detalle' }, f, pie);
  }

  /** Recuerda que hay una edición sin guardar mientras se miran otros pasos. */
  function edicionPendiente() {
    return el('div', { className: 'choque' }, el('p', { textContent: `Tienes una edición sin guardar: ${NOMBRES[edicion.tipo].toLowerCase()}${edicion.nombre && edicion.tipo !== 'anadir' ? ` («${edicion.nombre}»)` : ''}.` }),
      el('div', { className: 'acciones' }, boton('secundario', 'Seguir editando', () => { edicion.oculta = false; pintar(); }), boton('secundario', 'Descartar', () => { edicion = undefined; pintar(); })));
  }

  const opcionesMenu = () => [...app.querySelectorAll('.menu button')];
  function enfocarOpcion(i) {
    const o = opcionesMenu();
    o[(i + o.length) % o.length]?.focus({ preventScroll: true });
  }
  function cerrarMenu(devolverFoco) {
    if (!menuDe) return;
    const id = menuDe;
    menuDe = undefined;
    app.querySelector('.menu')?.remove();
    const mas = document.getElementById(`mas-${id}`);
    mas?.setAttribute('aria-expanded', 'false');
    if (devolverFoco) mas?.focus({ preventScroll: true });
  }

  function menu(plan, p) {
    const m = el('div', { className: 'menu' });
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', `Opciones de ${p.titulo}`);
    opciones(plan, p).forEach(([texto, accion], i) => {
      if (!accion) return m.append(el('div', { className: 'rotulo', textContent: texto }));
      const b = el('button', { id: `opcion-${i}`, textContent: texto, tabIndex: -1, onclick: () => { cerrarMenu(true); accion(); } });
      b.setAttribute('role', 'menuitem');
      m.append(b);
    });
    m.onkeydown = e => {
      const o = opcionesMenu(), i = o.indexOf(document.activeElement);
      const destino = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
      if (destino !== undefined) { e.preventDefault(); enfocarOpcion(destino); }
      if (e.key === 'Tab') cerrarMenu(true);
    };
    return m;
  }

  // Posición fija, para que los bordes del diagrama no lo recorten.
  function situarMenu(m) {
    const b = document.getElementById(`mas-${menuDe}`).getBoundingClientRect();
    const abajo = b.bottom + 4, cabe = abajo + m.offsetHeight <= innerHeight - 8;
    m.style.left = Math.max(8, Math.min(b.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
    m.style.top = (cabe ? abajo : Math.max(8, b.top - m.offsetHeight - 4)) + 'px';
  }

  const claveDe = p => `${planId}/${p.id}/${p.revision}`;
  function pedirCambios(p) {
    pidiendo = claveDe(p);
    elegir(p.id, camino === p.id);
    document.getElementById('nota')?.focus();
  }
  const lineas = t => t.split('\n').map(x => x.trim()).filter(Boolean);
  /** Lo elegido en el panel para comprobar el paso. Al principio, lo que propuso el agente o el comando del proyecto. */
  function pruebaDe(p) {
    const comando = p.comando ?? datos.comando ?? '', manual = (p.manual ?? []).map(m => m.texto).join('\n');
    return pruebas[claveDe(p)] ??= { tipo: comando ? manual ? 'ambas' : 'auto' : manual ? 'manual' : 'ninguna', comando, manual };
  }
  const conComando = x => x.tipo === 'auto' || x.tipo === 'ambas', conManual = x => x.tipo === 'manual' || x.tipo === 'ambas';
  const comandoDe = p => { const x = pruebaDe(p); return conComando(x) ? x.comando.trim() : ''; };
  const manualDe = p => { const x = pruebaDe(p); return conManual(x) ? lineas(x.manual) : []; };
  const marcados = p => [...marcas[`${claveDe(p)}/${p.ronda}`] ?? []];
  const darPorBueno = (plan, p) => mandar(plan, p, 'aprobar', { marcados: marcados(p) });
  const pedirCommit = p => vscode.postMessage({ tipo: 'commit', id: p.id, revision: p.revision, marcados: marcados(p) });
  const verSesion = (p, sola = false) => vscode.postMessage({ tipo: 'verSesion', id: p.id, sola });
  const pararPrueba = () => vscode.postMessage({ tipo: 'pararPrueba' });
  const verSalida = () => vscode.postMessage({ tipo: 'verSalida' });

  /** Acepta con lo que haya elegido y escrito en el panel, también desde el menú. */
  function aceptar(plan, p, ejecutor) {
    mandar(plan, p, 'aceptar', { ejecutor, revisar: quiereRevisar(p), comando: comandoDe(p), manual: manualDe(p), indicaciones: ejecutor === 'humano' ? '' : borradores[claveDe(p) + '/i'] ?? '' });
  }
  const boton = (clase, textContent, onclick, id = '') => el('button', { className: clase, textContent, onclick, id });

  const PRUEBA = { bien: 'Terminó bien', mal: 'Falló', tiempo: 'Se cortó: tardaba demasiado', parada: 'La paraste', error: 'No se pudo ejecutar' };
  /** Lo que dio el comando que ejecutó la extensión y lo que el usuario mira por sí mismo. */
  function comprobado(p) {
    const r = [], x = p.prueba;
    if (x) {
      const bien = x.estado === 'bien';
      r.push(el('h3', { textContent: 'Comprobación automática' }), el('p', { className: `estado prueba-${bien ? 'bien' : 'mal'}` }, icono(bien ? 'check' : 'cruz', 'marca'),
        el('span', { textContent: `${PRUEBA[x.estado]}${x.estado === 'mal' ? ` (código ${x.codigo})` : ''}${x.estado === 'error' ? `: ${x.salida}.` : ` en ${String(x.segundos).replace('.', ',')} s`}` })),
        el('p', {}, el('code', { textContent: x.comando })));
      if (x.salida && x.estado !== 'error') {
        const d = el('details', { open: !bien }, el('summary', { textContent: 'Final de la salida' }), el('pre', { tabIndex: 0 }, el('code', { textContent: x.salida })));
        r.push(d);
      }
    } else if (!p.manual) r.push(el('p', { className: p.estado === 'revision' ? 'choque' : 'texto', textContent: p.deHumano ? 'Sin comprobar: este paso no tiene ninguna comprobación.' : `Sin comprobar: solo tienes lo que dice ${AGENTE}.` }));
    if (p.manual) r.push(...puntos(p));
    return r;
  }
  /** Puntos que mira el usuario. Se pueden marcar mientras decide si el paso está bien. */
  function puntos(p) {
    const decide = !datos.archivado && (p.estado === 'revision' || (p.estado === 'en_desarrollo' && p.deHumano));
    const suyas = marcas[`${claveDe(p)}/${p.ronda}`] ??= new Set();
    return [el('h3', { textContent: 'Comprobación manual' }), el('div', { className: 'puntos' }, ...p.manual.map((m, i) => el('label', { className: 'opcion' },
      el('input', { type: 'checkbox', id: `punto-${i}`, checked: decide ? suyas.has(i) : !!m.bien, disabled: !decide, onchange: e => { if (e.target.checked) suyas.add(i); else suyas.delete(i); pintar(); } }),
      el('span', { textContent: m.texto }))))];
  }

  const OPINION = { bien: ['check', 'No ve nada que corregir', 'bien'], con_reparos: ['aviso', 'Sirve, con reparos', 'medio'], mal: ['cruz', 'No lo daría por bueno', 'mal'] };
  const pedirOpinion = (plan, p) => mandar(plan, p, 'opinar');
  /** Los hallazgos como petición de correcciones. El usuario puede quitar los que no comparta antes de enviarla. */
  function corregirHallazgos(p) {
    borradores[claveDe(p)] = p.opinion.hallazgos.map(h => `- ${h.archivo ? `${h.archivo}${h.linea ? `:${h.linea}` : ''}: ` : ''}${h.texto}`).join('\n');
    pedirCambios(p);
  }
  /** Lo que opina otra sesión de la entrega. */
  function segundaOpinion(p) {
    const o = p.opinion, r = [el('h3', { textContent: 'Segunda opinión' })];
    const estado = (dibujo, texto, clase) => el('p', { className: `estado orden-${clase}` }, icono(dibujo, 'marca'), el('span', { textContent: texto }), o.sesion ? boton('enlace', 'Ver la sesión', () => vscode.postMessage({ tipo: 'verSesion', id: p.id, opinion: true }), 'ver-opinion') : null);
    if (o.estado === 'pedida') return [...r, estado('flecha', 'Falta iniciar la revisión', 'medio'), el('p', { className: 'texto', textContent: `En ${EL_CHAT}, pulsa Enter para enviar el encargo.` }),
      el('div', { className: 'acciones' }, boton('secundario', 'Abrir otra vez', () => vscode.postMessage({ tipo: 'abrirOpinion', id: p.id }), 'abrir-opinion'))];
    if (o.estado === 'en_curso') return [...r, estado('giro', `Otra sesión de ${AGENTE} está revisando los cambios`, 'curso')];
    r.push(estado(...OPINION[o.veredicto]), el('p', { className: 'texto', textContent: o.resumen }));
    if (o.hallazgos.length) r.push(el('ul', { className: 'hallazgos' }, ...o.hallazgos.map((h, i) => el('li', {}, el('strong', { textContent: h.gravedad === 'grave' ? 'Grave' : 'Leve' }),
      h.archivo ? el('span', {}, ', ', el('button', { className: 'enlace', title: 'Abrir en el editor', onclick: () => vscode.postMessage({ tipo: 'verHallazgo', id: p.id, i }) }, el('code', { textContent: h.archivo + (h.linea ? `:${h.linea}` : '') }))) : null,
      el('p', { className: 'texto', textContent: h.texto })))));
    return r;
  }

  /** Lo que se hizo en el paso: resumen, comprobación y archivos cambiados. */
  function entrega(p) {
    const r = [];
    if (p.resumen) r.push(el('h3', { textContent: 'Resultado' }), el('p', { className: 'texto', textContent: p.resumen }));
    if (p.resultado) r.push(el('h3', { textContent: `Comprobación, según ${AGENTE}` }), el('p', { className: 'texto', textContent: p.resultado }));
    r.push(...comprobado(p));
    if (p.opinion) r.push(...segundaOpinion(p));
    if (p.commit) r.push(el('h3', { textContent: 'Guardado en Git' }), el('p', { className: 'texto' }, 'Commit ', el('code', { textContent: p.commit.hash }), `, rama ${p.commit.rama}.`));
    else if (p.estado === 'hecho' && p.paraCommit) r.push(el('h3', { textContent: 'Guardar en Git' }), el('div', { className: 'acciones' }, boton('secundario', 'Hacer commit...', () => pedirCommit(p))));
    if (!p.cambios) return r;
    r.push(el('h3', { textContent: `Archivos cambiados (${p.cambios.length})` }));
    if (!p.cambios.length) r.push(el('p', { className: 'texto', textContent: 'No se ha detectado ningún cambio.' }));
    const fuera = p.cambios.filter(c => !c.anunciado).length;
    if (fuera) r.push(el('p', { className: 'choque', textContent: fuera === 1 ? 'Un archivo no estaba anunciado en el paso.' : `${fuera} archivos no estaban anunciados en el paso.` }));
    r.push(el('ul', { className: 'cambios-lista' }, ...p.cambios.map((c, i) => el('li', {},
      c.visible ? el('button', { className: 'enlace', title: 'Ver qué ha cambiado', onclick: () => vscode.postMessage({ tipo: 'verCambio', id: p.id, i }) }, el('code', { textContent: c.archivo }))
        : el('code', { textContent: c.archivo, title: 'No hay una versión anterior con la que comparar' }),
      el('small', { textContent: ` ${c.tipo}${c.anunciado ? '' : ', no anunciado'}` })))));
    if (p.cambios.filter(c => c.visible).length > 1) r.push(el('div', { className: 'acciones' }, boton('secundario', 'Ver todos los cambios', () => vscode.postMessage({ tipo: 'verCambios', id: p.id }))));
    return r;
  }

  function detalle(plan, p) {
    const sit = situacion(p), [dibujo, etiqueta] = TEXTO[sit];
    const nombre = id => plan.pasos.find(x => x.id === id).titulo;
    const irA = id => el('button', { className: 'enlace', textContent: nombre(id), onclick: () => { datos.elegir = id; camino = undefined; pintar(); } });
    const d = el('div', { className: 'contenido' },
      el('h2', { textContent: p.titulo }),
      el('p', { className: `estado ${sit}` }, icono(dibujo, 'marca'), el('span', { textContent: etiqueta + (sit === 'bloqueado' ? ` por: ${p.faltan.map(nombre).join(', ')}` : '') })));
    if (p.critico) d.append(el('p', { className: 'estado aviso-critico' }, icono('escudo', 'critico'), el('span', { textContent: `Crítico: ${porQueCritico(p)}` })));
    if (p.ejecutor) d.append(el('p', { className: 'estado' }, icono(p.ejecutor), el('span', { textContent: `Lo hace: ${QUIEN[p.ejecutor]}` }), p.conSesion ? boton('enlace', 'Ver la sesión', () => verSesion(p), 'ver-sesion') : null));
    if (p.enTerminal && p.estado !== 'hecho') d.append(el('p', { className: 'texto', textContent: 'Esta sesión está en una terminal. Puedes abrirla también aquí, pero no escribas en los dos sitios a la vez.' }));
    if (p.choca.length) d.append(el('p', { className: 'choque', textContent: `Toca los mismos archivos que un paso en marcha: ${p.choca.join(', ')}. Conviene esperar a que termine.` }));
    if (sit === 'permiso') d.append(el('h3', { textContent: 'Archivos que no estaban anunciados' }), el('ul', {}, ...p.peticion.archivos.map(a => el('li', {}, el('code', { textContent: a })))),
      el('p', { className: 'texto', textContent: p.peticion.motivo }),
      p.peticion.choca.length ? el('p', { className: 'choque', textContent: `Otro paso en marcha usa esos archivos: ${p.peticion.choca.join(', ')}.` }) : '');
    if (p.estado === 'revision' || p.estado === 'hecho') d.append(...entrega(p));
    if (p.correcciones) d.append(el('h3', { textContent: 'Correcciones que pediste' }), el('p', { className: 'texto', textContent: p.correcciones }));
    if (p.indicaciones) d.append(el('h3', { textContent: 'Indicaciones que diste' }), el('p', { className: 'texto', textContent: p.indicaciones }));
    if (p.estado === 'revision' || sit === 'permiso') d.append(el('h3', { textContent: p.estado === 'revision' ? 'Qué había que hacer' : 'Qué hay que hacer' }));
    d.append(el('p', { className: 'texto', textContent: p.descripcion }));
    if (sit === 'sin_atender') d.querySelector('.estado').after(el('p', { className: 'choque', textContent: `Tu decisión está guardada, pero ${AGENTE} ya no está atendiendo el plan. Escribe «continúa el plan de ${MARCA}» en su conversación o abre una nueva.` }));
    if (sit === 'sin_abrir') d.append(el('p', { className: 'texto', textContent: `En ${EL_CHAT}, pulsa Enter para enviar el encargo.` }));
    if (p.comentario) d.append(el('h3', { textContent: 'Cambios que pediste' }), el('p', { className: 'texto', textContent: p.comentario }));
    if (p.comprobacion) d.append(el('h3', { textContent: 'Cómo se comprueba' }), el('p', { className: 'texto', textContent: p.comprobacion }));
    if (suyos(p).length) d.append(el('h3', { textContent: 'Requisitos que cubre' }), el('ul', {}, ...suyos(p).map(r => el('li', {}, verRequisito(r)))));
    if (sit === 'comprobando') d.querySelector('.estado').after(el('p', {}, el('code', { textContent: p.comando })));
    else if (p.comando && !p.prueba && !p.decidible) d.append(el('p', {}, 'Al terminar se ejecuta ', el('code', { textContent: p.comando })));
    if (p.manual && !p.decidible && p.estado !== 'revision' && p.estado !== 'hecho') d.append(...puntos(p));
    if (p.depende_de.length) d.append(el('h3', { textContent: 'Depende de' }), el('ul', {}, ...p.depende_de.map(id =>
      el('li', { className: 'texto' }, irA(id), p.motivos?.[id] ? `: ${p.motivos[id]}` : ''))));
    if (p.archivos.length) d.append(el('h3', { textContent: 'Archivos' }), el('ul', {}, ...p.archivos.map((a, i) => el('li', {}, p.abribles?.[i]
      ? el('button', { className: 'enlace', title: 'Abrir en el editor', onclick: () => vscode.postMessage({ tipo: 'abrirArchivoPaso', id: p.id, i }) }, el('code', { textContent: a }))
      : el('code', { textContent: a })))));
    if (p.guia) {
      d.append(el('h3', { textContent: 'Guía' }), el('p', { className: 'texto', textContent: p.guia.texto }),
        el('div', { className: 'acciones' }, boton('secundario', 'Ver guía completa', () => vscode.postMessage({ tipo: 'verGuia', id: p.id }))));
      if (p.guia.fragmentos.length) d.append(el('h3', { textContent: 'Código' }));
      p.guia.fragmentos.forEach((f, i) => {
        const acciones = el('div', { className: 'acciones' }, boton('secundario', 'Copiar', () => vscode.postMessage({ tipo: 'copiar', id: p.id, i })));
        if (f.abrible) acciones.append(boton('secundario', f.existe ? 'Abrir archivo' : 'Crear archivo con este código', () => vscode.postMessage({ tipo: 'abrirArchivo', id: p.id, i })));
        d.append(el('div', { className: 'fragmento' }, el('code', { className: 'ruta', textContent: f.archivo }),
          el('p', { textContent: f.descripcion }), el('pre', { tabIndex: 0 }, el('code', { textContent: f.codigo })), acciones));
      });
    }
    if (p.deshecho && ['pendiente', 'cambios', 'aceptado'].includes(p.estado)) d.querySelector('h2').after(el('p', { className: 'choque', textContent: 'Deshiciste este paso: sus archivos volvieron a como estaban.' }),
      p.recuperable ? el('div', { className: 'acciones' }, boton('secundario', 'Recuperar los cambios', () => pedirAExtension('recuperar', p))) : '');
    if (p.deshacible) d.append(el('h3', { textContent: 'Deshacer' }), p.seApoyan.length
      ? el('p', { className: 'texto', textContent: `Antes tendrías que deshacer lo que se apoya en este paso: ${p.seApoyan.join(', ')}.` })
      : el('div', {}, el('p', { className: 'texto', textContent: 'Devuelve los archivos a como estaban antes del paso. Verás la lista antes de confirmar.' }),
        el('div', { className: 'acciones' }, boton('secundario', 'Deshacer paso...', () => pedirAExtension('deshacer', p)))));
    if (p.porCompletar && p.estado === 'pendiente') d.append(el('p', { className: 'choque', textContent: p.sinCompletar ? `Falta ${[p.descripcion ? '' : 'qué hay que hacer', p.comprobacion ? '' : 'cómo se comprueba', p.archivos.length ? '' : 'qué archivos toca'].filter(Boolean).join(', ')}. Edita el paso o pide a ${AGENTE} que complete el plan. Hasta entonces solo puedes hacerlo tú.` : `Faltan la comprobación o los archivos. ${AGENTE} los completará cuando le toque este paso.` }));
    if (p.editable) d.append(el('h3', { textContent: 'Cambiar el plan' }), el('div', { className: 'acciones ediciones' }, ...edicionesDe(plan, p).map(([texto, accion]) => boton('secundario', texto, accion))));
    if (edicionActual()?.tocada) d.prepend(edicionPendiente());
    const pie = decision(plan, p);
    return el('section', { className: 'detalle' }, d, pie);
  }

  /** Botones del paso, siempre a la vista al pie del panel. */
  function decision(plan, p) {
    if (datos.archivado) return null;
    const sit = situacion(p), clave = claveDe(p);
    const enviar = (accion, extra) => mandar(plan, p, accion, extra);
    const nota = placeholder => el('textarea', { id: 'nota', rows: 3, placeholder, value: borradores[clave] ?? '' });
    const revisando = p.estado === 'revision';
    if ((p.decidible || revisando) && pidiendo === clave) {
      const n = nota(revisando ? 'Qué hay que corregir' : 'Qué quieres que cambie en este paso');
      const pedir = boton('principal', `Enviar a ${AGENTE}`, () => {
        const comentario = n.value;
        pidiendo = undefined;
        delete borradores[clave];
        enviar(revisando ? 'corregir' : 'cambios', { comentario });
      });
      pedir.disabled = !n.value.trim();
      n.oninput = () => { borradores[clave] = n.value; pedir.disabled = !n.value.trim(); };
      return el('div', { className: 'pie' }, el('label', { htmlFor: 'nota', textContent: revisando ? 'Pedir correcciones' : 'Pedir cambios' }), n,
        el('div', { className: 'acciones' }, pedir, boton('secundario', 'Cancelar', () => { pidiendo = undefined; pintar(); })));
    }
    const opinion = !revisando ? null : p.opinion?.hallazgos?.length && !p.deHumano ? boton('secundario', 'Corregir los hallazgos...', () => corregirHallazgos(p), 'corregir-hallazgos')
      : p.opinion ? null : Object.assign(boton('secundario', 'Segunda opinión', () => pedirOpinion(plan, p), 'opinar'), { title: `Otra sesión de ${AGENTE} revisa los cambios sin tocarlos. Consume uso de tu cuenta.` });
    const consejo = revisando && p.critico && !p.opinion ? el('small', { textContent: 'Es un paso crítico: conviene pedir una segunda opinión antes de darlo por bueno.' }) : null;
    const falta = revisando && (p.manual?.length ?? 0) > marcados(p).length;
    if (sit === 'fallo') {
      const c = el('input', { type: 'text', id: 'comando-otra', value: borradores[clave + '/c'] ?? p.comando ?? '', spellcheck: false });
      const otra = boton('secundario', 'Comprobar otra vez', () => { const comando = c.value; delete borradores[clave + '/c']; enviar('comprobar', { comando }); }, 'comprobar');
      c.oninput = () => { borradores[clave + '/c'] = c.value; otra.disabled = !c.value.trim(); };
      otra.disabled = !c.value.trim();
      return el('div', { className: 'pie' }, el('label', { htmlFor: 'comando-otra', textContent: 'Comando de comprobación' }), c, el('div', { className: 'acciones' },
        p.deHumano ? boton('principal', 'Seguir trabajando', () => enviar('corregir', { comentario: '' })) : boton('principal', `Enviar el error a ${AGENTE}`, () => enviar('corregir', { comentario: '' })),
        otra, opinion, p.deHumano ? null : boton('secundario', 'Pedir correcciones', () => pedirCambios(p)),
        boton('secundario', 'Dar por bueno igualmente', () => darPorBueno(plan, p), 'aprobar'), boton('secundario', 'Reasignar', () => enviar('reasignar'))), consejo);
    }
    if (revisando) return el('div', { className: 'pie' }, consejo, el('div', { className: 'acciones' },
      boton('principal', falta ? 'Dar por bueno sin mirarlo todo' : 'Dar por bueno', () => darPorBueno(plan, p), 'aprobar'),
      p.paraCommit ? boton('secundario', 'Dar por bueno y hacer commit...', () => pedirCommit(p), 'aprobar-commit') : null, opinion, boton('secundario', 'Pedir correcciones', () => pedirCambios(p)),
      boton('secundario', 'Reasignar', () => enviar('reasignar'))),
      el('small', { textContent: 'Los pasos que dependen de este esperan a que lo des por bueno.' }));
    if (sit === 'permiso') {
      const n = nota('Por qué no, o qué hacer en su lugar (opcional)');
      n.rows = 2;
      n.oninput = () => { borradores[clave] = n.value; };
      return el('div', { className: 'pie' }, el('label', { htmlFor: 'nota', textContent: 'Si no lo permites' }), n, el('div', { className: 'acciones' },
        boton('principal', 'Permitir', () => enviar('permitir'), 'permitir'),
        boton('secundario', 'No permitir', () => { const comentario = n.value; delete borradores[clave]; enviar('denegar', { comentario }); })));
    }
    if (p.decidible) {
      const ayuda = el('small', {});
      const quien = el('fieldset', { className: 'quienes' }, el('legend', { textContent: '¿Quién lo hace?' }));
      for (const [valor, nombreOpcion, texto] of OPCIONES) {
        const marcado = valor === quienDe(p);
        if (marcado) ayuda.textContent = texto;
        quien.append(el('label', { className: 'opcion', title: texto },
          el('input', { type: 'radio', name: 'quien', id: `quien-${valor}`, value: valor, checked: marcado, disabled: soloTuyo(p, valor), onchange: () => { elecciones[clave] = valor; ayuda.textContent = texto; mostrar(); } }),
          icono(valor), el('span', { textContent: nombreOpcion })));
      }
      const ind = el('textarea', { id: 'indicaciones', rows: 2, placeholder: 'Indicaciones para este paso (opcional)', value: borradores[clave + '/i'] ?? '' });
      ind.setAttribute('aria-label', 'Indicaciones para este paso (opcional)');
      ind.oninput = () => { borradores[clave + '/i'] = ind.value; };
      const rev = el('label', { className: 'opcion', title: `Si lo desmarcas, ${AGENTE} da el paso por hecho y sigue con el siguiente` },
        el('input', { type: 'checkbox', id: 'revisar', checked: quiereRevisar(p), onchange: e => { if (p.critico) sinRevisar[clave] = !e.target.checked; else guardarPrefs({ revisar: e.target.checked }); } }), el('span', { textContent: 'Revisar el resultado al terminar' }));
      const x = pruebaDe(p), si = boton('principal', 'Aceptar paso', () => aceptar(plan, p, quienDe(p)), 'aceptar');
      const tipo = el('select', { id: 'tipo-prueba', onchange: () => { x.tipo = tipo.value; mostrar(); } }, ...[['auto', 'Con un comando'], ['manual', 'La miro yo'], ['ambas', 'Con un comando y la miro yo'], ['ninguna', 'Sin comprobar']]
        .map(([value, textContent]) => el('option', { value, textContent, selected: value === x.tipo })));
      const com = el('input', { type: 'text', id: 'comando', value: x.comando, placeholder: 'Por ejemplo: npm test', spellcheck: false, oninput: () => { x.comando = com.value; mostrar(); } });
      com.setAttribute('aria-label', 'Comando de comprobación');
      const man = el('textarea', { id: 'manual', rows: 2, value: x.manual, placeholder: 'Qué vas a mirar, un punto por línea', oninput: () => { x.manual = man.value; mostrar(); } });
      man.setAttribute('aria-label', 'Qué vas a mirar, un punto por línea');
      const como = el('div', { className: 'como' }, el('label', { htmlFor: 'tipo-prueba', textContent: 'Comprobación al terminar' }), tipo, com, man);
      const mostrar = () => {
        com.hidden = !conComando(x);
        man.hidden = !conManual(x);
        si.disabled = (conComando(x) && !x.comando.trim()) || (conManual(x) && !lineas(x.manual).length);
        // Lo que hay que mirar a mano obliga a revisar.
        const casilla = rev.querySelector('input');
        casilla.disabled = conManual(x);
        casilla.checked = conManual(x) || quiereRevisar(p);
        const e = quienDe(p);
        ind.hidden = e === 'humano';
        rev.hidden = e === 'humano' || e === 'guia';
      };
      mostrar();
      const sugerido = p.sugerido ? el('small', { textContent: `${AGENTE} sugiere: ${OPCIONES.find(o => o[0] === p.sugerido)[1]}.` }) : null;
      return el('div', { className: 'pie' }, quien, sugerido, ayuda, como, ind, rev, el('div', { className: 'acciones' },
        si,
        boton('secundario', 'Pedir cambios', () => pedirCambios(p)), boton('secundario', 'Omitir', () => enviar('omitir'))));
    }
    if (!['aceptado', 'preparando_guia', 'en_desarrollo', 'comprobando'].includes(p.estado) && sit !== 'sin_atender') return null;
    const reasignar = boton('secundario', 'Reasignar', () => enviar('reasignar'));
    reasignar.title = 'El paso vuelve a quedar pendiente. Los cambios ya hechos en los archivos se conservan.';
    if (sit === 'tuyo') {
      const n = nota('Por ejemplo: usé otra librería');
      n.oninput = () => { borradores[clave] = n.value; };
      return el('div', { className: 'pie' }, el('label', { htmlFor: 'nota', textContent: `Qué debe saber ${AGENTE} (opcional)` }), n,
        el('div', { className: 'acciones' }, boton('principal', p.comando ? 'Terminar y comprobar' : 'Marcar como terminado', () => enviar('terminar', { comentario: n.value, marcados: marcados(p) })), reasignar));
    }
    const acciones = el('div', { className: 'acciones' });
    if (sit === 'sin_atender') acciones.append(boton('principal', `Abrir ${AGENTE}`, continuar));
    if (sit === 'comprobando') acciones.append(boton('secundario', 'Ver la salida', verSalida), boton('secundario', 'Parar', pararPrueba));
    if (p.estado === 'cambios') return el('div', { className: 'pie' }, acciones);
    if (sit === 'sin_abrir') acciones.append(boton('principal', 'Abrir la sesión otra vez', () => vscode.postMessage({ tipo: 'abrirSesion', id: p.id })));
    acciones.append(reasignar);
    return el('div', { className: 'pie' }, acciones, el('small', { textContent: 'Al reasignar, el paso vuelve a quedar pendiente. Los cambios ya hechos en los archivos se conservan.' }));
  }

  // Divisor para cambiar el ancho del panel, con el ratón o con las flechas.
  const ANCHO_MIN = 300;
  const anchoMax = () => Math.max(ANCHO_MIN, innerWidth - 260);
  function ponerAncho(n) {
    prefs.ancho = Math.round(limitar(n, ANCHO_MIN, anchoMax()));
    app.querySelector('main').style.setProperty('--ancho', prefs.ancho + 'px');
    app.querySelector('.divisor').setAttribute('aria-valuenow', prefs.ancho);
  }
  function divisor() {
    const d = el('div', { className: 'divisor', id: 'ctl-divisor', tabIndex: 0, title: 'Arrastra para cambiar el ancho' });
    for (const [k, v] of Object.entries({ role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Ancho del panel', 'aria-valuemin': ANCHO_MIN, 'aria-valuemax': anchoMax(), 'aria-valuenow': prefs.ancho })) d.setAttribute(k, v);
    d.onpointerdown = e => { if (e.button === 0) { e.preventDefault(); arrastre = { tipo: 'ancho', x: e.clientX, y: e.clientY, ancho: app.querySelector('.detalle').offsetWidth }; } };
    d.onkeydown = e => {
      const paso = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
      if (paso) { e.preventDefault(); ponerAncho(prefs.ancho + paso); guardarPrefs({}); }
    };
    return d;
  }

  function pintar() {
    const dicho = nuevo && datos.respuesta?.n === nuevo.n ? datos.respuesta : undefined;
    if (dicho) {
      delete datos.respuesta;
      if (dicho.error) Object.assign(nuevo, { error: dicho.error, enviando: false }); else nuevo = undefined;
    }
    if (datos.crear) { delete datos.crear; if (!nuevo) return empezarPlan(); }
    if (nuevo && datos.activo) {
      // Mientras escribe no se vuelve a dibujar: perdería el cursor.
      if (!app.querySelector('.plan-nuevo') || dicho) app.replaceChildren(formularioPlan());
      return;
    }
    const sx = zona()?.scrollLeft ?? 0, sy = zona()?.scrollTop ?? 0;
    const antes = app.querySelector('.contenido'), sd = antes?.scrollTop ?? 0, pasoAntes = antes?.dataset.id;
    const act = document.activeElement, idFoco = act?.id, foco = act?.tagName === 'TEXTAREA' || act?.type === 'text' ? [act.selectionStart, act.selectionEnd] : null;
    app.replaceChildren();
    if (!datos.activo) {
      app.append(el('div', { className: 'vacio' }, el('h1', { textContent: `${MARCA} no está activado aquí` }),
        el('p', { textContent: `Actívalo para que ${PROGRAMA} te muestre su plan y espere tu aprobación.` }),
        el('button', { className: 'principal', textContent: 'Activar en este proyecto', onclick: () => vscode.postMessage({ tipo: 'activar' }) })));
      return;
    }
    const aviso = datos.pausa ? el('p', { className: 'pausa', textContent: `Control en pausa: ${AGENTE} puede editar sin tu aprobación.` }) : null;
    const plan = datos.plan;
    if (!plan) {
      app.append(...(aviso ? [aviso] : []), el('div', { className: 'vacio' }, el('h1', { textContent: 'Todavía no hay un plan' }),
        el('p', { textContent: `Abre una conversación nueva de ${PROGRAMA} y pídele un desarrollo. Sus pasos aparecerán aquí. También puedes escribirlos tú, o partir de un Markdown con la especificación.` }),
        el('div', { className: 'acciones' }, boton('secundario', 'Crear un plan a mano', empezarPlan, 'ctl-crear'), boton('secundario', 'Crear desde una SPEC', () => vscode.postMessage({ tipo: 'desdeSpec' }), 'ctl-spec'))));
      return;
    }
    const r = datos.respuesta;
    delete datos.respuesta;
    const x = plan.nuevoOrden;
    if (r && r.n === edicion?.n) {
      if (r.error) Object.assign(edicion, { error: r.error, enviando: false, oculta: false }); else edicion = undefined;
    }
    if (plan.id !== planId) { planId = plan.id; elegido = undefined; menuDe = camino = zoom = ultimaEspera = undefined; viendoRequisitos = false; antesPorId.clear(); }
    // Lo nuevo que tiene al agente parado se elige solo, salvo que el usuario esté escribiendo.
    const espera = plan.pasos.filter(p => PARADOS.includes(situacion(p))).sort((a, b) => PARADOS.indexOf(situacion(a)) - PARADOS.indexOf(situacion(b)))[0];
    const claveEspera = espera && [espera.id, espera.revision, situacion(espera), espera.ronda, espera.prueba?.cuando, espera.peticion?.archivos].join('/');
    const nueva = espera && ultimaEspera !== claveEspera && !(foco && act.value) && !edicionActual();
    if (nueva) { elegido = espera.id; camino = undefined; ultimaEspera = claveEspera; }
    const pedido = datos.elegir;
    if (pedido) { elegido = pedido; delete datos.elegir; if (edicion) edicion.oculta = true; }
    if (edicionActual()?.oculta && !edicion.tocada) edicion = undefined;
    const editando = edicionActual() && !edicion.oculta;
    if (pedido || nueva) dejarOrden();
    if (!x) ordenVisto = undefined;
    if (!plan.cobertura?.length) viendoRequisitos = false;
    const viendoOrden = x && !editando && !viendoRequisitos && ordenVisto !== claveOrden(x);
    const p = plan.pasos.find(x => x.id === elegido) ?? pendientes(plan.pasos)[0] ?? plan.pasos[0];
    elegido = p.id;
    if (!plan.pasos.some(x => x.id === camino)) camino = undefined;
    const hechos = plan.pasos.filter(x => x.estado === 'hecho' || x.estado === 'omitido').length;
    const criticos = datos.archivado ? 0 : plan.pasos.filter(x => x.critico && x.estado !== 'hecho' && x.estado !== 'omitido').length;
    app.append(el('header', {}, el('h1', { textContent: plan.titulo }), el('span', { className: 'avance' }, criticos ? el('span', { className: 'criticos' }, icono('escudo', 'critico'), `${criticos} ${criticos === 1 ? 'crítico' : 'críticos'} por hacer`) : null, el('progress', { value: hechos, max: plan.pasos.length }), `${hechos} de ${plan.pasos.length} pasos`,
      Object.assign(boton('secundario', 'Exportar', () => vscode.postMessage({ tipo: 'exportar' }), 'ctl-exportar'), { title: 'Abrir el plan como documento Markdown' })),
      plan.unPaso && plan.pasos.length === 1 ? el('p', { className: 'un-paso', textContent: `Por qué es un solo paso: ${plan.unPaso}` }) : null,
      plan.spec ? el('p', { className: 'un-paso' }, 'SPEC: ', plan.specExiste ? Object.assign(boton('enlace', plan.spec, () => vscode.postMessage({ tipo: 'verSpec' }), 'ctl-ver-spec'), { title: 'Abrir en el editor' }) : `${plan.spec} (ya no está en el proyecto)`, plan.cobertura?.length ? resumenRequisitos(plan) : null) : null),
      ...(aviso ? [aviso] : []), ...(datos.archivado ? [deHistorial(plan)] : [porCompletar(plan), porCompletar(plan) && !pendientes(plan.pasos).length ? null : turno(plan.pasos)].filter(Boolean)), ...(plan.cambioSpec ? [barraSpec(plan)] : []), ...(x ? [barraOrden(x, viendoOrden)] : []), el('main', {}, el('div', { className: 'mapa' }, diagrama(conOrden(plan)), controles()), divisor(),
        editando ? edicion.tipo === 'mover' ? formularioMover(plan) : formulario(plan) : viendoRequisitos ? detalleRequisitos(plan) : viendoOrden ? detalleOrden(x) : detalle(plan, p)));
    app.querySelector('main').style.setProperty('--ancho', prefs.ancho + 'px');
    // Un plan recién abierto se ajusta a la ventana, sin llegar a ser ilegible.
    if (zoom) aplicarZoom(); else ajustar(0.85);
    const z = zona();
    z.scrollLeft = sx; z.scrollTop = sy;
    if (pedido || nueva) document.getElementById(`caja-${p.id}`).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const det = app.querySelector('.contenido');
    const clave = editando ? `edicion ${edicion.n}` : viendoRequisitos ? 'requisitos' : viendoOrden ? 'orden' : p.id;
    det.dataset.id = clave;
    if (pasoAntes === clave) det.scrollTop = sd;
    const conMenu = plan.pasos.find(x => x.id === menuDe);
    if (conMenu) {
      const m = menu(plan, conMenu);
      app.append(m);
      situarMenu(m);
    }
    if (flechaDe) menuFlecha(plan);
    // Restaurar el desplazamiento también lanza "scroll": solo se cierra si de verdad se movió.
    const x0 = z.scrollLeft, y0 = z.scrollTop;
    z.onscroll = () => { if (z.scrollLeft !== x0 || z.scrollTop !== y0) { cerrarMenu(false); cerrarFlecha(); } };
    // La nota y las opciones del panel son de un paso concreto; no se hereda el foco al cambiar de paso.
    const mismo = idFoco && (pasoAntes === clave || /^(caja|mas|ctl)-/.test(idFoco)) && document.getElementById(idFoco);
    if (mismo) { mismo.focus({ preventScroll: true }); if (foco) mismo.setSelectionRange(...foco); }
  }

  window.addEventListener('pointerdown', e => { if (!e.target.closest?.('.menu, .mas')) { cerrarMenu(false); cerrarFlecha(); } });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (arrastre?.nodo) { arrastre.anulado = true; quitarFantasma(arrastre); return; }
    if (flechaDe) return cerrarFlecha();
    if (menuDe) cerrarMenu(true); else if (camino) { camino = undefined; pintar(); }
  });
  // Arrastrar el fondo mueve el diagrama; pulsarlo sin arrastrar quita el resaltado.
  app.addEventListener('pointerdown', e => {
    const z = zona();
    if (e.button !== 0 || !z?.contains(e.target)) return;
    const caja = e.target.closest('.caja');
    if (caja) {
      const p = datos.plan.pasos.find(q => q.id === caja.dataset.paso), asa = e.target.closest('.asa');
      if (asa) e.preventDefault();
      if (p && !e.target.closest('.mas') && (asa || p.editable)) arrastre = { tipo: asa ? 'conexion' : 'caja', id: p.id, titulo: p.titulo, x: e.clientX, y: e.clientY };
      return;
    }
    const r = z.getBoundingClientRect();
    if (e.clientX - r.left > z.clientWidth || e.clientY - r.top > z.clientHeight) return; // barras de desplazamiento
    e.preventDefault();
    const flecha = e.target.closest('.toque');
    arrastre = { tipo: 'mapa', flecha: flecha && { ...flecha.dataset }, x: e.clientX, y: e.clientY, sx: z.scrollLeft, sy: z.scrollTop };
  });
  window.addEventListener('pointermove', e => {
    if (!arrastre) return;
    if (!e.buttons) return soltar();
    const dx = e.clientX - arrastre.x, dy = e.clientY - arrastre.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) arrastre.movido = true;
    if (!arrastre.movido) return;
    if (arrastre.anulado) return;
    document.body.dataset.arrastre = arrastre.tipo;
    if (arrastre.tipo === 'caja' || arrastre.tipo === 'conexion') { cerrarMenu(false); return fantasma(arrastre, e.clientX, e.clientY); }
    if (arrastre.tipo === 'ancho') return ponerAncho(arrastre.ancho - dx);
    const z = zona();
    if (z) { z.scrollLeft = arrastre.sx - dx; z.scrollTop = arrastre.sy - dy; }
  });
  function soltar(soltado = false) {
    const a = arrastre;
    arrastre = undefined;
    delete document.body.dataset.arrastre;
    if (a?.tipo === 'ancho' && a.movido) guardarPrefs({});
    if (a?.tipo === 'mapa' && !a.movido) {
      if (a.flecha) { flechaDe = { ...a.flecha, x: a.x, y: a.y }; pintar(); }
      else if (camino) { camino = undefined; pintar(); }
    }
    if (a?.tipo !== 'caja' && a?.tipo !== 'conexion') return;
    quitarFantasma(a);
    acabaDeArrastrar = !!a.movido; // al soltar también llega el clic de la caja
    setTimeout(() => { acabaDeArrastrar = false; }, 50);
    if (a.destino && !a.anulado && soltado) mover(a.destino.gesto);
  }
  window.addEventListener('pointerup', () => soltar(true));
  window.addEventListener('pointercancel', () => soltar());
  // Ctrl + rueda, o el gesto de pellizco del panel táctil.
  app.addEventListener('wheel', e => {
    const z = zona();
    if (!e.ctrlKey || !z?.contains(e.target)) return;
    e.preventDefault();
    const r = z.getBoundingClientRect();
    ponerZoom(zoom * Math.exp(-limitar(e.deltaY, -50, 50) / 250), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  window.addEventListener('resize', () => { cerrarMenu(false); cerrarFlecha(); });
  window.addEventListener('blur', () => { cerrarMenu(false); cerrarFlecha(); });
  window.addEventListener('message', e => {
    datos = e.data;
    prefs ??= { compacta: false, vertical: false, ancho: 380, revisar: true, ...datos.prefs };
    pintar();
  });
  vscode.postMessage({ tipo: 'listo' });
})();
