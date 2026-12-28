// Diferencias entre dos versiones de un texto, para la sesión que da una segunda opinión.
const CONTEXTO = 3, MAX_CELDAS = 4_000_000;

/** Como "diff -u", sin cabecera. Vacío si son iguales. */
export function diferencias(antes: string, despues: string): string {
  const lineas = (t: string) => t === '' ? [] : t.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const a = lineas(antes), b = lineas(despues);
  let ini = 0, fa = a.length, fb = b.length;
  while (ini < fa && ini < fb && a[ini] === b[ini]) ini++;
  while (fa > ini && fb > ini && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  // Cada línea, con su signo. En medio, la subsecuencia común más larga; si es enorme, todo cambia.
  const todo: [string, string][] = a.slice(0, ini).map(l => [' ', l]);
  const n = fa - ini, m = fb - ini;
  if (n * m > MAX_CELDAS) for (const [s, x] of [['-', a.slice(ini, fa)], ['+', b.slice(ini, fb)]] as const) for (const l of x) todo.push([s, l]);
  else {
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[ini + i] === b[ini + j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    for (let i = 0, j = 0; i < n || j < m;) {
      if (i < n && j < m && a[ini + i] === b[ini + j]) { todo.push([' ', a[ini + i]]); i++; j++; }
      else if (i < n && (j === m || t[i + 1][j] >= t[i][j + 1])) todo.push(['-', a[ini + i++]]);
      else todo.push(['+', b[ini + j++]]);
    }
  }
  for (const l of a.slice(fa)) todo.push([' ', l]);
  const cerca = new Uint8Array(todo.length);
  todo.forEach(([s], i) => { if (s !== ' ') cerca.fill(1, Math.max(0, i - CONTEXTO), i + CONTEXTO + 1); });
  const r: string[] = [];
  let na = 1, nb = 1;
  todo.forEach(([s, l], i) => {
    if (cerca[i]) {
      if (!cerca[i - 1]) r.push(`@@ antes línea ${na}, ahora línea ${nb} @@`);
      r.push(s + l);
    }
    if (s !== '+') na++;
    if (s !== '-') nb++;
  });
  return r.join('\n');
}
