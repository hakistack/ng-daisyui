import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'Every number on this page is measured, not estimated (raw data in the package’s `bench/results`). Short version: interactive work stays far below one frame even at 3,000 fields, the costly steps happen once, and **TypeScript is the default engine because the Rust/WASM build measured slower**.',
      es: 'Cada número de esta página está medido, no estimado (los datos crudos están en `bench/results` del paquete). En resumen: el trabajo interactivo queda muy por debajo de un frame incluso con 3.000 campos, los pasos costosos ocurren una sola vez, y **TypeScript es el motor por defecto porque la versión Rust/WASM resultó más lenta**.',
    },
  ],
  sections: [
    {
      id: 'engine-modes',
      heading: { en: 'Engine modes', es: 'Modos de motor' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `const session = await createFormSession(plan, { engine: 'auto' });   // 'auto' (default) | 'typescript' | 'wasm'
session.engine;
// { mode: 'typescript', requested: 'auto', reason: 'The Rust/WASM kernel is not part of this build' }

await createFormSession(plan, { engine: 'wasm' });   // throws FormspecError ENGINE_UNAVAILABLE`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'The engine is resolved **once**, when the session opens; a running session never changes engine. `auto` falls back with the reason recorded; `wasm` fails instead of pretending.',
              es: 'El motor se resuelve **una vez**, al abrir la sesión; una sesión en marcha nunca cambia de motor. `auto` recurre al alternativo y registra el motivo; `wasm` falla en lugar de fingir.',
            },
            {
              en: 'No WASM kernel is shipped or auto-selected today. The registration seam exists (a future `@hakistack/formspec/wasm` entry point), so a kernel can plug in without API changes; importing the core never pulls WASM.',
              es: 'Hoy no se distribuye ni se selecciona automáticamente ningún kernel WASM. El punto de registro existe (un futuro entry point `@hakistack/formspec/wasm`), así que un kernel puede conectarse sin cambiar la API; importar el núcleo nunca arrastra WASM.',
            },
            {
              en: '`createFormSessionSync` always runs TypeScript — use it for SSR, Node services and tests.',
              es: '`createFormSessionSync` siempre ejecuta TypeScript: úsala para SSR, servicios Node y pruebas.',
            },
          ],
        },
      ],
    },
    {
      id: 'wasm-vs-ts',
      heading: { en: 'Why not WASM: the measurement', es: 'Por qué no WASM: la medición' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Same expression (`round(mul(1/qty, 1/price), 2)`), same data, outputs compared for equality. Rust `formspec-core` built with `wasm-pack --release` (`-O3`). Apple M1 Max, Node 24.16, p50:',
            es: 'Misma expresión (`round(mul(1/qty, 1/price), 2)`), mismos datos, salidas comparadas por igualdad. Rust `formspec-core` compilado con `wasm-pack --release` (`-O3`). Apple M1 Max, Node 24.16, p50:',
          },
        },
        {
          kind: 'table',
          head: [
            { en: 'Workload', es: 'Carga' },
            { en: 'TypeScript', es: 'TypeScript' },
            { en: 'WASM incl. JSON transfer', es: 'WASM con transferencia JSON' },
            { en: 'WASM, data resident', es: 'WASM, datos residentes' },
          ],
          rows: [
            [
              { en: '1,000 row evaluations', es: '1.000 evaluaciones de fila' },
              { en: '0.389 ms', es: '0,389 ms' },
              { en: '0.885 ms', es: '0,885 ms' },
              { en: '0.427 ms', es: '0,427 ms' },
            ],
            [
              { en: '10,000', es: '10.000' },
              { en: '2.997 ms', es: '2,997 ms' },
              { en: '8.573 ms', es: '8,573 ms' },
              { en: '4.310 ms', es: '4,310 ms' },
            ],
            [
              { en: '100,000', es: '100.000' },
              { en: '32.683 ms', es: '32,683 ms' },
              { en: '89.616 ms', es: '89,616 ms' },
              { en: '42.916 ms', es: '42,916 ms' },
            ],
            [
              { en: 'one evaluation (keystroke shape)', es: 'una evaluación (forma de una pulsación)' },
              { en: '0.30 µs', es: '0,30 µs' },
              { en: '—', es: '—' },
              { en: '0.74 µs', es: '0,74 µs' },
            ],
            [
              { en: 'cold instantiate · bundle', es: 'instanciación en frío · bundle' },
              { en: '—', es: '—' },
              { en: '1.07 ms · 199 KB raw / 86 KB gzip', es: '1,07 ms · 199 KB crudo / 86 KB gzip' },
              { en: '—', es: '—' },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'V8’s JIT beats this Rust implementation even with data resident in WASM (1.3×), and serialization makes WASM 2.7× slower. Per-keystroke latency is already two orders of magnitude under a 16 ms frame; a boundary crossing can only add to it.',
            es: 'El JIT de V8 supera a esta implementación en Rust incluso con los datos residentes en WASM (1,3×), y la serialización hace a WASM 2,7× más lento. La latencia por pulsación ya está dos órdenes de magnitud por debajo de un frame de 16 ms; cruzar la frontera solo puede sumar.',
          },
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'Rust stays for what it proves: **server parity** (a Rust service evaluates the same `x-computed` / `x-rules` with identical results, on the same conformance corpus) and, potentially, linear-time regular expressions. A kernel is enabled in `auto` only when the benchmark shows it faster than TypeScript on the target workload **including** boundary costs, with the parity corpus green.',
            es: 'Rust se queda por lo que demuestra: **paridad en el servidor** (un servicio en Rust evalúa los mismos `x-computed` / `x-rules` con resultados idénticos, sobre el mismo corpus de conformidad) y, potencialmente, expresiones regulares de tiempo lineal. Un kernel solo se activa en `auto` cuando el benchmark lo muestra más rápido que TypeScript en la carga objetivo **incluyendo** los costes de frontera, con el corpus de paridad en verde.',
          },
        },
      ],
    },
    {
      id: 'session-numbers',
      heading: { en: 'The TypeScript session, 50 to 3,000 fields', es: 'La sesión TypeScript, de 50 a 3.000 campos' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Generated forms: sections of 20 filled fields, a 20-row array with a row total and a sum, a per-section count over annotations, a form-wide count, a verdict and one `SHOW` rule per section field. Apple M1 Max, Node 24.16, ms p50 / p95:',
            es: 'Formularios generados: secciones de 20 campos rellenos, un array de 20 filas con total por fila y una suma, un conteo por sección sobre anotaciones, un conteo de todo el formulario, un veredicto y una regla `SHOW` por campo de sección. Apple M1 Max, Node 24.16, ms p50 / p95:',
          },
        },
        {
          kind: 'table',
          head: [
            { en: 'Measure', es: 'Medida' },
            { en: '50', es: '50' },
            { en: '500', es: '500' },
            { en: '1,000', es: '1.000' },
            { en: '3,000 fields', es: '3.000 campos' },
          ],
          rows: [
            [
              { en: 'plan nodes / derivations', es: 'nodos / derivaciones del plan' },
              { en: '53 / 46', es: '53 / 46' },
              { en: '471 / 445', es: '471 / 445' },
              { en: '955 / 907', es: '955 / 907' },
              { en: '2825 / 2692', es: '2825 / 2692' },
            ],
            [
              { en: 'compile (once per contract)', es: 'compilar (una vez por contrato)' },
              { en: '1.12 / 1.61', es: '1,12 / 1,61' },
              { en: '7.93 / 9.75', es: '7,93 / 9,75' },
              { en: '16.56 / 17.53', es: '16,56 / 17,53' },
              { en: '51.34 / 53.05', es: '51,34 / 53,05' },
            ],
            [
              { en: 'open session', es: 'abrir sesión' },
              { en: '0.32 / 0.57', es: '0,32 / 0,57' },
              { en: '2.16 / 2.60', es: '2,16 / 2,60' },
              { en: '4.69 / 5.78', es: '4,69 / 5,78' },
              { en: '14.64 / 17.05', es: '14,64 / 17,05' },
            ],
            [
              { en: 'keystroke, annotated flag (2 counts + verdict)', es: 'pulsación, campo anotado (2 conteos + veredicto)' },
              { en: '0.026 / 0.037', es: '0,026 / 0,037' },
              { en: '0.054 / 0.070', es: '0,054 / 0,070' },
              { en: '0.062 / 0.108', es: '0,062 / 0,108' },
              { en: '0.149 / 0.195', es: '0,149 / 0,195' },
            ],
            [
              { en: 'keystroke, row qty (row total + sum)', es: 'pulsación, cantidad de fila (total + suma)' },
              { en: '0.024 / 0.034', es: '0,024 / 0,034' },
              { en: '0.024 / 0.030', es: '0,024 / 0,030' },
              { en: '0.028 / 0.043', es: '0,028 / 0,043' },
              { en: '0.051 / 0.061', es: '0,051 / 0,061' },
            ],
            [
              { en: 'rule toggle (section SHOW)', es: 'cambio de regla (SHOW de sección)' },
              { en: '0.018 / 0.037', es: '0,018 / 0,037' },
              { en: '0.041 / 0.058', es: '0,041 / 0,058' },
              { en: '0.026 / 0.034', es: '0,026 / 0,034' },
              { en: '0.045 / 0.050', es: '0,045 / 0,050' },
            ],
            [
              { en: 'write + full validation', es: 'escritura + validación completa' },
              { en: '0.084 / 0.147', es: '0,084 / 0,147' },
              { en: '0.449 / 0.616', es: '0,449 / 0,616' },
              { en: '0.722 / 0.986', es: '0,722 / 0,986' },
              { en: '2.188 / 2.656', es: '2,188 / 2,656' },
            ],
            [
              { en: 'array insert + remove', es: 'insertar + quitar en array' },
              { en: '0.073 / 0.095', es: '0,073 / 0,095' },
              { en: '0.094 / 0.109', es: '0,094 / 0,109' },
              { en: '0.083 / 0.106', es: '0,083 / 0,106' },
              { en: '0.135 / 0.170', es: '0,135 / 0,170' },
            ],
            [
              { en: 'session heap', es: 'heap de la sesión' },
              { en: '26 KB', es: '26 KB' },
              { en: '281 KB', es: '281 KB' },
              { en: '586 KB', es: '586 KB' },
              { en: '1860 KB', es: '1860 KB' },
            ],
          ],
        },
        {
          kind: 'p',
          text: {
            en: 'Bundle: per-file ESM with `sideEffects: false`, a 0.07 MB packed tarball; its only runtime dependency, `@cfworker/json-schema`, is 6.6 KB gzip. Browser numbers are not benchmarked yet; expect a similar order of magnitude on desktop Chromium and slower on mobile. The [Formspec Lab](/formspec/lab) times compile, open and each write in your browser.',
            es: 'Bundle: ESM por archivo con `sideEffects: false`, un tarball empaquetado de 0,07 MB; su única dependencia en tiempo de ejecución, `@cfworker/json-schema`, ocupa 6,6 KB gzip. Aún no hay benchmarks en navegador; espera un orden de magnitud similar en Chromium de escritorio y más lento en móvil. El [Laboratorio de formspec](/formspec/lab) mide la compilación, la apertura y cada escritura en tu navegador.',
          },
        },
      ],
    },
    {
      id: 'guidance',
      heading: { en: 'What to do with these numbers', es: 'Qué hacer con estos números' },
      blocks: [
        {
          kind: 'list',
          items: [
            {
              en: '**Cache the plan.** `compileForm` is pure; compile once per contract (key: `plan.hash`) and share the plan across sessions.',
              es: '**Guarda el plan en caché.** `compileForm` es pura; compila una vez por contrato (clave: `plan.hash`) y comparte el plan entre sesiones.',
            },
            {
              en: '**Validate on blur or submit** for very large forms, or debounce it. Full validation is the one cost that grows with the form (2.2 ms p50 at 3,000 filled fields); subtree validation is a roadmap item.',
              es: '**Valida al salir del campo o al enviar** en formularios muy grandes, o con debounce. La validación completa es el único coste que crece con el formulario (2,2 ms p50 con 3.000 campos rellenos); la validación por subárbol está en la hoja de ruta.',
            },
            {
              en: 'Nothing per keystroke is async or deferred, and row-bound expressions recompute one row (the “row qty” line is flat in form size). Virtualization is a renderer concern, not needed for small forms.',
              es: 'Nada por pulsación es asíncrono ni diferido, y las expresiones enlazadas por fila recalculan una fila (la línea “cantidad de fila” es plana respecto al tamaño del formulario). La virtualización es cosa del renderer y no hace falta en formularios pequeños.',
            },
          ],
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-headless', note: { en: 'What each step does', es: 'Qué hace cada paso' } },
    {
      id: 'architecture-wasm',
      note: { en: 'Where Rust/WASM does pay off in ng-daisyui', es: 'Dónde Rust/WASM sí compensa en ng-daisyui' },
    },
    { id: 'formspec-lab', note: { en: 'Timings in your browser', es: 'Tiempos en tu navegador' } },
  ],
};

export default content;
