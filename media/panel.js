(() => {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  const ANCHO = 210, ALTO = 104, HUECO_X = 70, HUECO_Y = 28, MARGEN = 24;
  const TEXTO = {
    hecho: ['✓', 'Hecho'], en_desarrollo: ['●', 'En desarrollo'], cambios: ['✎', 'Cambios pedidos'],
    omitido: ['–', 'Omitido'], espera: ['?', 'Espera tu aprobación'], aceptado: ['✓', 'Aceptado, en cola'],
    sin_abrir: ['→', 'Falta iniciar la otra sesión'], preparando_guia: ['●', 'Claude prepara tu guía'], tuyo: ['!', 'Te toca a ti'],
    listo: ['○', 'Listo para revisar'], bloqueado: ['·', 'Bloqueado'],
  };
  let datos, elegido, ultimaEspera, planId, menuDe;
  const borradores = {}, elecciones = {};
  const QUIEN = { agente: 'Agente', sesion: 'Otra sesión', humano: 'Tú', guia: 'Tú, con guía' };
  const OPCIONES = [
    ['agente', 'Este agente', 'Sigue la conversación que hizo el plan.'],
    ['sesion', 'Otra sesión de Claude', 'Se abre una pestaña nueva solo para este paso.'],
    ['humano', 'Yo, por mi cuenta', 'Lo desarrollas tú y avisas al terminar.'],
    ['guia', 'Yo, con código y guía', 'Claude te da el código fuente y las instrucciones.'],
  ];

  const situacion = p => p.estado === 'aceptado' && p.ejecutor === 'sesion' ? 'sin_abrir'
    : p.estado === 'en_desarrollo' && p.deHumano ? 'tuyo'
    : p.estado !== 'pendiente' ? p.estado : p.faltan.length ? 'bloqueado' : p.esperando ? 'espera' : 'listo';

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

  // Columnas según las dependencias; dentro de cada una, orden según la posición de los padres.
  function colocar(pasos) {
    const porId = new Map(pasos.map(p => [p.id, p])), nivel = new Map();
    const n = p => {
      if (!nivel.has(p.id)) nivel.set(p.id, p.depende_de.length ? 1 + Math.max(...p.depende_de.map(d => n(porId.get(d)))) : 0);
      return nivel.get(p.id);
    };
    const cols = [];
    pasos.forEach(p => (cols[n(p)] ??= []).push(p));
    const alto = Math.max(...cols.map(c => c.length)) * (ALTO + HUECO_Y) - HUECO_Y;
    const pos = new Map();
    cols.forEach((c, i) => {
      const media = p => p.depende_de.length ? p.depende_de.reduce((s, d) => s + pos.get(d).y, 0) / p.depende_de.length : 0;
      if (i) c.sort((a, b) => media(a) - media(b));
      const y0 = MARGEN + (alto - (c.length * (ALTO + HUECO_Y) - HUECO_Y)) / 2;
      c.forEach((p, j) => pos.set(p.id, { x: MARGEN + i * (ANCHO + HUECO_X), y: y0 + j * (ALTO + HUECO_Y) }));
    });
    return { pos, ancho: MARGEN * 2 + cols.length * (ANCHO + HUECO_X) - HUECO_X, alto: alto + MARGEN * 2 };
  }

  function diagrama(pasos) {
    const { pos, ancho, alto } = colocar(pasos);
    const lienzo = el('div', { className: 'lienzo' });
    lienzo.style.width = ancho + 'px';
    lienzo.style.height = alto + 'px';
    const s = svg('svg', { width: ancho, height: alto, 'aria-hidden': 'true' });
    const defs = svg('defs', {}), m = svg('marker', { id: 'flecha', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' });
    m.append(svg('path', { d: 'M0 0L8 4L0 8z', class: 'punta' }));
    defs.append(m);
    s.append(defs);
    for (const p of pasos) for (const d of p.depende_de) {
      const a = pos.get(d), b = pos.get(p.id), x1 = a.x + ANCHO, y1 = a.y + ALTO / 2, x2 = b.x - 2, y2 = b.y + ALTO / 2;
      s.append(svg('path', { d: `M${x1} ${y1}C${x1 + 35} ${y1} ${x2 - 35} ${y2} ${x2} ${y2}`, class: 'linea', 'marker-end': 'url(#flecha)' }));
    }
    lienzo.append(s);
    for (const p of pasos) {
      const sit = situacion(p), [icono, etiqueta] = TEXTO[sit], { x, y } = pos.get(p.id);
      const quien = p.ejecutor && (sit === 'hecho' || sit === 'en_desarrollo') ? ` · ${QUIEN[p.ejecutor]}` : '';
      const cuerpo = el('button', {
        className: 'cuerpo', id: `caja-${p.id}`, title: p.titulo, onclick: () => { elegido = p.id; menuDe = undefined; pintar(); },
      }, el('span', { className: 'titulo', textContent: p.titulo }),
        p.comprobacion ? el('span', { className: 'prueba', title: `Cómo se comprueba: ${p.comprobacion}`, textContent: `Prueba: ${p.comprobacion}` }) : null,
        el('span', { className: 'estado', textContent: `${icono} ${etiqueta}${quien}` }));
      cuerpo.dataset.id = p.id;
      cuerpo.setAttribute('aria-pressed', String(p.id === elegido));
      const mas = el('button', {
        className: 'mas', id: `mas-${p.id}`, title: 'Opciones del paso', textContent: '▾',
        onclick: () => { menuDe = menuDe === p.id ? undefined : p.id; pintar(); if (menuDe) enfocarOpcion(0); },
      });
      mas.setAttribute('aria-label', `Opciones de ${p.titulo}`);
      mas.setAttribute('aria-haspopup', 'menu');
      mas.setAttribute('aria-expanded', String(menuDe === p.id));
      const caja = el('div', { className: `caja ${sit}${p.id === elegido ? ' elegida' : ''}` }, cuerpo, mas);
      Object.assign(caja.style, { left: x + 'px', top: y + 'px', width: ANCHO + 'px', height: ALTO + 'px' });
      lienzo.append(caja);
    }
    return el('div', { className: 'zona' }, lienzo);
  }

  const mandar = (plan, p, accion, extra = {}) =>
    vscode.postMessage({ tipo: 'orden', orden: { plan: plan.id, id: p.id, revision: p.revision, accion, ...extra } });

  /** Opciones del desplegable: [texto, acción]; sin acción es un rótulo. */
  function opciones(plan, p) {
    const sit = situacion(p), lista = [];
    const verDetalle = () => { elegido = p.id; pintar(); };
    if (p.decidible) {
      if (p.choca.length) lista.push([`Comparte archivos con: ${p.choca.join(', ')}`]);
      lista.push(['Aceptar y que lo haga:']);
      for (const [valor, texto] of OPCIONES) lista.push([texto, () => mandar(plan, p, 'aceptar', { ejecutor: valor })]);
      lista.push(['Otras opciones:'], ['Pedir cambios...', () => { verDetalle(); document.getElementById('nota')?.focus(); }],
        ['Omitir', () => mandar(plan, p, 'omitir')]);
    }
    if (sit === 'bloqueado') lista.push([`Antes debe terminar: ${p.faltan.map(id => plan.pasos.find(x => x.id === id).titulo).join(', ')}`]);
    if (sit === 'sin_abrir') lista.push(['Abrir la sesión otra vez', () => vscode.postMessage({ tipo: 'abrirSesion', id: p.id })]);
    if (p.guia) lista.push(['Ver guía completa', () => vscode.postMessage({ tipo: 'verGuia', id: p.id })]);
    if (sit === 'tuyo') lista.push(['Marcar como terminado', () => mandar(plan, p, 'terminar', { comentario: borradores[`${plan.id}/${p.id}/${p.revision}`] ?? '' })]);
    if (['aceptado', 'preparando_guia', 'en_desarrollo'].includes(p.estado)) lista.push(['Reasignar', () => mandar(plan, p, 'reasignar')]);
    lista.push(['Ver detalle', verDetalle]);
    return lista;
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

  function detalle(plan, p) {
    const sit = situacion(p), clave = `${plan.id}/${p.id}/${p.revision}`;
    const nombre = id => plan.pasos.find(x => x.id === id).titulo;
    const enviar = (accion, extra) => mandar(plan, p, accion, extra);
    const boton = (clase, textContent, onclick) => el('button', { className: clase, textContent, onclick });
    const d = el('section', { className: 'detalle' },
      el('h2', { textContent: p.titulo }),
      el('p', { className: 'estado', textContent: TEXTO[sit][1] + (p.faltan.length && sit === 'bloqueado' ? ` por: ${p.faltan.map(nombre).join(', ')}` : '') }),
      el('p', { className: 'texto', textContent: p.descripcion }));
    if (p.comprobacion) d.append(el('h3', { textContent: 'Cómo se comprueba' }), el('p', { className: 'texto', textContent: p.comprobacion }));
    if (p.depende_de.length) d.append(el('h3', { textContent: 'Depende de' }), el('ul', {}, ...p.depende_de.map(id =>
      el('li', { className: 'texto', textContent: nombre(id) + (p.motivos?.[id] ? `: ${p.motivos[id]}` : '') }))));
    if (p.archivos.length) d.append(el('h3', { textContent: 'Archivos' }), el('ul', {}, ...p.archivos.map(a => el('li', {}, el('code', { textContent: a })))));
    if (p.choca.length) d.append(el('p', { className: 'choque', textContent: `Toca los mismos archivos que un paso en marcha: ${p.choca.join(', ')}. Conviene esperar a que termine.` }));
    if (sit === 'sin_abrir') d.append(
      el('p', { className: 'texto', textContent: 'En la pestaña nueva de Claude, pulsa Enter para enviar el encargo.' }),
      el('div', { className: 'acciones' }, boton('principal', 'Abrir la sesión otra vez', () => vscode.postMessage({ tipo: 'abrirSesion', id: p.id }))));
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
    if (p.comentario) d.append(el('h3', { textContent: 'Cambios que pediste' }), el('p', { className: 'texto', textContent: p.comentario }));
    if (p.resumen) d.append(el('h3', { textContent: 'Resultado' }), el('p', { className: 'texto', textContent: p.resumen }));
    if (p.decidible) {
      const nota = el('textarea', { id: 'nota', rows: 3, placeholder: 'Qué quieres que cambie en este paso', value: borradores[clave] ?? '' });
      const pedir = el('button', { className: 'secundario', textContent: 'Pedir cambios', disabled: !nota.value.trim(), onclick: () => enviar('cambios', { comentario: nota.value }) });
      nota.oninput = () => { borradores[clave] = nota.value; pedir.disabled = !nota.value.trim(); };
      const quien = el('fieldset', {}, el('legend', { textContent: '¿Quién lo hace?' }));
      for (const [valor, nombreOpcion, ayuda] of OPCIONES) quien.append(el('label', { className: 'opcion' },
        el('input', { type: 'radio', name: 'quien', id: `quien-${valor}`, value: valor, checked: valor === (elecciones[clave] ?? 'agente'), onchange: () => { elecciones[clave] = valor; } }),
        el('span', {}, el('strong', { textContent: nombreOpcion }), el('small', { textContent: ayuda }))));
      d.append(quien,
        el('div', { className: 'acciones' },
          boton('principal', 'Aceptar paso', () => enviar('aceptar', { ejecutor: elecciones[clave] ?? 'agente' })),
          boton('secundario', 'Omitir', () => enviar('omitir'))),
        el('label', { htmlFor: 'nota', textContent: 'O pide cambios' }), nota, el('div', { className: 'acciones' }, pedir));
    }
    if (sit === 'tuyo') {
      const nota = el('textarea', { id: 'nota', rows: 3, placeholder: 'Por ejemplo: usé otra librería', value: borradores[clave] ?? '' });
      nota.oninput = () => { borradores[clave] = nota.value; };
      d.append(el('label', { htmlFor: 'nota', textContent: 'Qué debe saber Claude (opcional)' }), nota,
        el('div', { className: 'acciones' }, boton('principal', 'Marcar como terminado', () => enviar('terminar', { comentario: nota.value }))));
    }
    if (['aceptado', 'preparando_guia', 'en_desarrollo'].includes(p.estado)) {
      d.append(el('div', { className: 'acciones' }, boton('secundario', 'Reasignar', () => enviar('reasignar'))),
        el('small', { textContent: 'El paso vuelve a quedar pendiente. Los cambios ya hechos en los archivos se conservan.' }));
    }
    return d;
  }

  function pintar() {
    const zona = app.querySelector('.zona'), sx = zona?.scrollLeft ?? 0, sy = zona?.scrollTop ?? 0;
    const antes = app.querySelector('.detalle'), sd = antes?.scrollTop ?? 0, pasoAntes = antes?.dataset.id;
    const act = document.activeElement, idFoco = act?.id, foco = idFoco === 'nota' ? [act.selectionStart, act.selectionEnd] : null;
    app.replaceChildren();
    if (!datos.activo) {
      app.append(el('div', { className: 'vacio' }, el('h1', { textContent: 'Pasos IA no está activado aquí' }),
        el('p', { textContent: 'Actívalo para que Claude Code te muestre su plan y espere tu aprobación.' }),
        el('button', { className: 'principal', textContent: 'Activar en este proyecto', onclick: () => vscode.postMessage({ tipo: 'activar' }) })));
      return;
    }
    const aviso = datos.pausa ? el('p', { className: 'pausa', textContent: 'Control en pausa: Claude puede editar sin tu aprobación.' }) : null;
    const plan = datos.plan;
    if (!plan) {
      app.append(...(aviso ? [aviso] : []), el('div', { className: 'vacio' }, el('h1', { textContent: 'Todavía no hay un plan' }),
        el('p', { textContent: 'Abre una conversación nueva de Claude Code y pídele un desarrollo. Sus pasos aparecerán aquí.' })));
      return;
    }
    if (plan.id !== planId) { planId = plan.id; elegido = undefined; menuDe = undefined; ultimaEspera = undefined; }
    const espera = plan.pasos.find(p => situacion(p) === 'espera');
    if (espera && ultimaEspera !== espera.id + espera.revision) { elegido = espera.id; ultimaEspera = espera.id + espera.revision; }
    const pedido = datos.elegir;
    if (pedido) { elegido = pedido; delete datos.elegir; }
    const p = plan.pasos.find(x => x.id === elegido) ?? plan.pasos[0];
    elegido = p.id;
    const hechos = plan.pasos.filter(x => x.estado === 'hecho' || x.estado === 'omitido').length;
    app.append(el('header', {}, el('h1', { textContent: plan.titulo }), el('span', { textContent: `${hechos} de ${plan.pasos.length} pasos` })),
      ...(aviso ? [aviso] : []), el('main', {}, diagrama(plan.pasos), detalle(plan, p)));
    const z = app.querySelector('.zona');
    z.scrollLeft = sx; z.scrollTop = sy;
    if (pedido) document.getElementById(`caja-${p.id}`).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const det = app.querySelector('.detalle');
    det.dataset.id = p.id;
    if (pasoAntes === p.id) det.scrollTop = sd;
    const conMenu = plan.pasos.find(x => x.id === menuDe);
    if (conMenu) {
      const m = menu(plan, conMenu);
      app.append(m);
      situarMenu(m);
    }
    // Restaurar el desplazamiento también lanza "scroll": solo se cierra si de verdad se movió.
    const x0 = z.scrollLeft, y0 = z.scrollTop;
    z.onscroll = () => { if (z.scrollLeft !== x0 || z.scrollTop !== y0) cerrarMenu(false); };
    // La nota y las opciones del panel son de un paso concreto; no se hereda el foco al cambiar de paso.
    const mismo = idFoco && (pasoAntes === p.id || /^(caja|mas)-/.test(idFoco)) && document.getElementById(idFoco);
    if (mismo) { mismo.focus({ preventScroll: true }); if (foco) mismo.setSelectionRange(...foco); }
  }

  window.addEventListener('pointerdown', e => { if (!e.target.closest?.('.menu, .mas')) cerrarMenu(false); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarMenu(true); });
  window.addEventListener('resize', () => cerrarMenu(false));
  window.addEventListener('blur', () => cerrarMenu(false));
  window.addEventListener('message', e => { datos = e.data; pintar(); });
  vscode.postMessage({ tipo: 'listo' });
})();
