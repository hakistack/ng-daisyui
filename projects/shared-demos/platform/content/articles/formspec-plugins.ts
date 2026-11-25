import type { ArticleContent } from '../../catalog/catalog.types';

const content: ArticleContent = {
  intro: [
    {
      en: 'A plugin is **code your application passes in**. A contract may name a plugin (manifest `plugins`, expression `x:<op>`), but naming never loads or runs anything. That keeps contracts safe to accept while letting you add domain operations the expression language does not have.',
      es: 'Un plugin es **código que tu aplicación entrega**. Un contrato puede nombrar un plugin (`plugins` del manifiesto, expresión `x:<op>`), pero nombrarlo nunca carga ni ejecuta nada. Así los contratos siguen siendo seguros de aceptar y puedes añadir operaciones de tu dominio que el lenguaje de expresiones no tiene.',
    },
  ],
  sections: [
    {
      id: 'operations',
      heading: { en: 'Expression operations', es: 'Operaciones de expresión' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { compileForm, createFormSession, type FormspecPlugin } from '@hakistack/formspec';

const geo: FormspecPlugin = {
  name: 'geo',
  version: '1.0.0',
  operations: {
    distanceKm: ([a, b]) => haversine(a as LatLng, b as LatLng),
  },
};

// schema: { "x-computed": { "x:distanceKm": [{ "ref": "/from" }, { "ref": "/to" }] } }
const session = await createFormSession({ schema, uiSchema }, { plugins: [geo] });

// With a precompiled plan, tell the compiler which operations exist:
const plan = compileForm({ schema, uiSchema, pluginOps: ['distanceKm'] });
const s2 = await createFormSession(plan, { plugins: [geo] });`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'Operations must be **pure and deterministic** (same input → same output, no I/O, no time, no randomness) and synchronous. Arguments are already-evaluated JSON values; return JSON (`undefined` becomes `null`).',
              es: 'Las operaciones deben ser **puras y deterministas** (misma entrada → misma salida, sin E/S, sin tiempo, sin aleatoriedad) y síncronas. Los argumentos son valores JSON ya evaluados; devuelve JSON (`undefined` pasa a ser `null`).',
            },
            {
              en: 'A thrown error is reported (`TYPE_MISMATCH`) and yields `null`. Names are global within a session; registering one twice is an error.',
              es: 'Un error lanzado se reporta (`TYPE_MISMATCH`) y da `null`. Los nombres son globales dentro de una sesión; registrar uno dos veces es un error.',
            },
            {
              en: 'An unregistered operation is a compile error (`UNKNOWN_OPERATION`), and a plan compiled with an operation refuses to open a session that does not provide it.',
              es: 'Una operación no registrada es un error de compilación (`UNKNOWN_OPERATION`), y un plan compilado con una operación se niega a abrir una sesión que no la aporte.',
            },
            {
              en: 'Servers must register the same plugin to evaluate the contract; a plan that uses plugin operations is not eligible for a future WASM kernel.',
              es: 'Los servidores deben registrar el mismo plugin para evaluar el contrato; un plan que usa operaciones de plugins no puede usar un futuro kernel WASM.',
            },
          ],
        },
      ],
    },
    {
      id: 'widgets',
      heading: { en: 'Widgets and resolution rules', es: 'Widgets y reglas de resolución' },
      blocks: [
        {
          kind: 'code',
          lang: 'ts',
          code: `import { createWidgetRegistry, DEFAULT_WIDGETS } from '@hakistack/formspec';

// Headless: add a declarative, serializable tester. Highest rank wins; ties go to the earliest registration.
const widgets = createWidgetRegistry([...DEFAULT_WIDGETS, { id: 'rating', test: { schemaType: 'integer', format: 'rating', rank: 5 } }]);

// Angular: the same registration plus the component that renders it
provideFormspec({ widgets: { rating: RatingWidgetComponent }, registrations: [{ id: 'rating', test: { format: 'rating', rank: 5 } }] });`,
        },
        {
          kind: 'p',
          text: {
            en: 'Testers can match `widget` (exact `options.widget`), `schemaType`, `format`, `hasOptions`, `optionArray` and `computed`, with a `rank`. They are data, not functions — the JSON Forms idea without code testers — so resolution is deterministic and an unknown widget id is reported, not guessed.',
            es: 'Los testers pueden comparar `widget` (`options.widget` exacto), `schemaType`, `format`, `hasOptions`, `optionArray` y `computed`, con un `rank`. Son datos, no funciones (la idea de JSON Forms sin testers de código), así que la resolución es determinista y un id de widget desconocido se reporta, no se adivina.',
          },
        },
      ],
    },
    {
      id: 'validators',
      heading: { en: 'Validator adapters', es: 'Adaptadores de validador' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Validation goes through a port, `SchemaValidatorFactory` (`compile({ schema, resources, formats })` → `validate(data)`); `cfworkerValidator` is the default. Pass another factory with the session option `validator` — a stricter JSON Schema implementation or a Rust/WASM validator are the candidates the design names.',
            es: 'La validación pasa por un puerto, `SchemaValidatorFactory` (`compile({ schema, resources, formats })` → `validate(data)`); `cfworkerValidator` es el predeterminado. Pasa otra factoría con la opción de sesión `validator`: una implementación de JSON Schema más estricta o un validador en Rust/WASM son los candidatos que menciona el diseño.',
          },
        },
      ],
    },
    {
      id: 'async-checks',
      heading: { en: 'Async checks', es: 'Comprobaciones asíncronas' },
      blocks: [
        {
          kind: 'p',
          text: {
            en: 'Some rules need a server (“is this email still free?”). The contract names the check in `x-checks` and passes its arguments as expressions; the application registers the implementation in `checks`. Checks never run on writes: `session.runChecks()` / `validateAsync()` run them on demand (in Angular: the field’s checks on blur, all of them before `submitted`, a step’s before the wizard advances).',
            es: 'Algunas reglas necesitan un servidor (“¿sigue libre este correo?”). El contrato nombra la comprobación en `x-checks` y pasa sus argumentos como expresiones; la aplicación registra la implementación en `checks`. Nunca se ejecutan al escribir: `session.runChecks()` / `validateAsync()` las ejecutan bajo demanda (en Angular: las del campo al salir de él, todas antes de `submitted` y las de un paso antes de que el asistente avance).',
          },
        },
        {
          kind: 'code',
          lang: 'ts',
          title: 'Contract + plugin',
          code: `// in the data schema (object level)
"x-checks": [{
  "id": "email-free", "use": "emailAvailable",
  "args": [{ "ref": "/email" }], "when": { "ref": "/email" },
  "message": "This email is already registered", "path": "0/email", "timeoutMs": 5000
}]

// in the application
const accounts: FormspecPlugin = {
  name: 'accounts',
  version: '1.0.0',
  checks: {
    emailAvailable: async ([email], { signal }) =>
      (await fetch(\`/api/emails/\${encodeURIComponent(String(email))}\`, { signal })).status === 404,
  },
};
const session = await createFormSession(contract, { plugins: [accounts] });
const result = await session.validateAsync();   // JSON Schema + x-rules + x-checks`,
        },
        {
          kind: 'list',
          items: [
            {
              en: 'Return `true` / `null` to pass, `false` to fail with the contract message, or a string to fail with that message.',
              es: 'Devuelve `true` / `null` para aprobar, `false` para fallar con el mensaje del contrato, o un texto para fallar con ese mensaje.',
            },
            {
              en: 'Results are cached by argument values (a change invalidates them), concurrent runs share one call, `checkStatus()` reports total / done / running.',
              es: 'Los resultados se guardan por valor de los argumentos (un cambio los invalida), las ejecuciones simultáneas comparten una llamada y `checkStatus()` informa total / hechas / en curso.',
            },
            {
              en: 'A thrown error or a timeout fails the check by default (`onError: "fail"`); `onError: "pass"` is an explicit opt-in. `dispose()` and an `AbortSignal` cancel running checks.',
              es: 'Un error o un tiempo agotado hacen fallar la comprobación por defecto (`onError: "fail"`); `onError: "pass"` hay que pedirlo explícitamente. `dispose()` y un `AbortSignal` cancelan las comprobaciones en curso.',
            },
          ],
        },
      ],
    },
    {
      id: 'planned',
      heading: { en: 'Planned extension points', es: 'Puntos de extensión previstos' },
      blocks: [
        {
          kind: 'table',
          head: [
            { en: 'Extension point', es: 'Punto de extensión' },
            { en: 'Shape', es: 'Forma' },
          ],
          rows: [
            [
              { en: 'Custom formats', es: 'Formatos propios' },
              {
                en: '`formats: Record<name, (value: string) => boolean>` on the validator factory, asserted only when listed in the session’s format policy',
                es: '`formats: Record<name, (value: string) => boolean>` en la factoría del validador, validados solo si están en la política de formatos de la sesión',
              },
            ],
            [
              { en: 'Capabilities', es: 'Capacidades' },
              {
                en: 'declared by the plugin and granted by the application (e.g. `network`), so a contract cannot escalate what a plugin may do',
                es: 'declaradas por el plugin y concedidas por la aplicación (p. ej. `network`), así un contrato no puede ampliar lo que un plugin puede hacer',
              },
            ],
          ],
        },
        {
          kind: 'note',
          tone: 'info',
          text: {
            en: 'Already available: builder palette items are plain contract fragments (`{ id, label, icon, category, create }`) — see [Builder core](/formspec/builder).',
            es: 'Ya disponible: los elementos de la paleta del builder son fragmentos de contrato simples (`{ id, label, icon, category, create }`); ver [Núcleo del builder](/formspec/builder).',
          },
        },
      ],
    },
  ],
  related: [
    { id: 'formspec-expressions', note: { en: 'The built-in operations', es: 'Las operaciones incluidas' } },
    { id: 'formspec-security', note: { en: 'Why naming never loads code', es: 'Por qué nombrar nunca carga código' } },
    { id: 'formspec-angular', note: { en: 'Register widget components', es: 'Registra componentes de widget' } },
  ],
};

export default content;
