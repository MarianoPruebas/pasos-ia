# [Qué se quiere conseguir, en pocas palabras]

<!--
CÓMO USAR ESTA PLANTILLA
- Cópiala en tu proyecto, por ejemplo como docs/spec-exportar-pedidos.md, y sustituye lo que está entre [ ].
- Solo son imprescindibles Objetivo y Requisitos. Borra los apartados que no necesites.
- Describe QUÉ debe cumplirse, no los pasos para hacerlo: de dividir el trabajo se encarga el agente.
- No escribas contraseñas, claves ni datos personales.
- Los comentarios como este son ayuda para ti. Bórralos al terminar.
-->

## Objetivo

[Qué problema se resuelve, para quién y qué cambia cuando esté hecho. Dos o tres frases.]

## Contexto

<!-- Lo que no se ve leyendo el código: cómo funciona hoy, de dónde viene la necesidad, qué se intentó antes. -->

- **Situación actual:** [cómo se hace hoy]
- **Partes afectadas:** [carpetas, archivos o módulos que conozcas, p. ej. `src/pedidos/`]
- **Referencias:** [documentos, pantallas o código parecido que sirva de modelo]

## Requisitos

<!--
Un requisito = un resultado que se puede comprobar por separado.
- El número (R1, R2...) no cambia nunca. Si quitas uno, no reutilices su número.
- "Se acepta si": resultados concretos. Evita "rápido", "fácil" o "correctamente"; di cuánto o qué debe verse.
- Incluye qué pasa cuando algo va mal: datos vacíos, sin permiso, sin conexión.
- De "Opcional", deja solo las líneas que te sirvan.

Ejemplo:

### R2. Exportar los pedidos filtrados

El usuario descarga en CSV los pedidos que está viendo en la lista.

**Se acepta si:**
- El archivo contiene solo los pedidos del filtro activo, en el mismo orden.
- Sin pedidos, el botón aparece desactivado.
- Si la descarga falla, se muestra un aviso y la lista no cambia.

**Opcional:**
- **Necesita:** R1, porque usa sus filtros.
- **Comando:** `npm test -- exportar`
- **Revisión manual:** abrir el archivo en Excel y ver bien los acentos.
-->

### R1. [Resultado, en unas 6 palabras]

[Qué debe poder hacerse o qué debe ocurrir, y por qué.]

**Se acepta si:**
- [Resultado concreto en el caso normal]
- [Qué ocurre en un caso límite o de error]

**Opcional:**
- **Necesita:** [otro requisito y el motivo]
- **Comando:** `[comando que termina bien solo si se cumple]`
- **Revisión manual:** [lo que solo puede ver una persona]
- **Riesgo:** [qué se perdería o rompería si sale mal; solo si costaría caro o sería difícil de deshacer]
- **Lo hace:** [el agente, otra sesión, yo, o yo con una guía; solo si ya lo tienes decidido]

### R2. [Resultado, en unas 6 palabras]

[Qué debe poder hacerse o qué debe ocurrir, y por qué.]

**Se acepta si:**
- [Resultado concreto]

## Decisiones y contratos

<!--
Lo que ya está decidido y no se debe volver a discutir: tecnologías, nombres, formatos y datos que comparten varias partes.
Cuanto más fijado esté aquí, más pasos podrán hacerse a la vez.
Ejemplo: "D1. El CSV usa UTF-8 con BOM, separador ';' y las columnas numero, fecha, cliente, total. Motivo: se abre en Excel en español."
-->

- **D1.** [Decisión]. Motivo: [por qué]

## Límites

<!-- Afectan a todo el trabajo: compatibilidad, seguridad, rendimiento con cifras, dependencias que no se pueden añadir. -->

- [Límite que todo el desarrollo debe respetar]

## Fuera de alcance

<!-- Lo que alguien podría dar por incluido y no lo está. Evita trabajo que no has pedido. -->

- [Lo que no se hará ahora]

## Preguntas abiertas

<!-- Lo que aún no sabes. El agente debe resolverlas contigo antes de presentar el plan. Si no queda ninguna, escribe "Ninguna". -->

- **P1.** [Pregunta]. Afecta a: [requisitos]

## Instrucciones para el agente

<!-- Deja este apartado tal cual: explica cómo convertir la SPEC en el plan. -->

1. Lee la SPEC entera e investiga el proyecto antes de presentar el plan. No modifiques este archivo.
2. Si hay preguntas abiertas, contradicciones o un requisito que no se puede comprobar, pregunta al usuario antes de presentar el plan. No lo supongas.
3. Divide en pasos según el trabajo real. Un requisito puede necesitar varios pasos, y un paso puede cubrir varios requisitos.
4. Indica en "cubre" los requisitos de cada paso, también si solo prepara el terreno para ellos. Si la herramienta no tiene ese campo, empieza con ellos la descripción, por ejemplo "Cubre R1 y R3.".
5. Lleva cada dato de la SPEC a su sitio en el plan:
   - La ruta de este archivo: a "spec". Si la herramienta no tiene ese campo, al contexto del plan.
   - Objetivo, decisiones, límites y fuera de alcance: al contexto del plan.
   - "Se acepta si": a la comprobación del paso.
   - "Comando": al comando del paso, solo si lo que comprueba ya existirá al terminarlo.
   - "Revisión manual": a la comprobación manual.
   - "Necesita": orienta las dependencias, con su motivo. Compruébalas en el código.
   - "Riesgo": a la marca de paso crítico, en los pasos donde pueda ocurrir.
   - "Lo hace": a quién se sugiere para el paso.
6. Antes de presentar el plan, comprueba que cada requisito queda cubierto con todos sus "Se acepta si". Si alguno queda fuera porque lo dice esta SPEC o el usuario, ponlo en "sin_cubrir" con el motivo o, si la herramienta no tiene ese campo, en el contexto.
