import type { AggregateFunction } from '../grid-aggregates';
import type { ColumnDefinition, FilterConfig, FilterOperator, FilterType } from '../grid.types';
import {
  buildSchemaKindMap,
  inferEngineSchema,
  normalizeDirection,
  translateAggregate,
  translateFilter,
  translateGroupFields,
  translateSort,
} from './table-engine-routing';
import type { ColumnSchema, FilterDef } from './table-engine.types';
import { TableHandle, type WasmDataset } from './table-handle';

/**
 * `table-engine-routing.ts` decides, per operation, whether the WASM table engine can service it
 * (returns a wire shape) or must sit out (returns `null` / `[]`) so the JS path runs. These are pure
 * functions; the last block drives the translated shapes through `TableHandle` with a fake
 * `WasmDataset` instead of loading WASM.
 */

interface Row {
  name: string | null;
  age: number | null;
  active: boolean | null;
  joined: Date | null;
  note?: unknown;
}

const col = (field: keyof Row & string, filterType?: FilterType): ColumnDefinition<Row> =>
  ({ field, header: field, ...(filterType ? { filter: { type: filterType, field } } : {}) }) as unknown as ColumnDefinition<Row>;

const SCHEMA: ColumnSchema<Row>[] = [
  { field: 'name', kind: 'text' },
  { field: 'age', kind: 'number' },
  { field: 'active', kind: 'bool' },
  { field: 'joined', kind: 'date' },
];

const f = (field: keyof Row & string, operator: FilterOperator, value: unknown, type?: FilterType): FilterConfig<Row> => ({
  field,
  operator,
  value,
  ...(type ? { type } : {}),
});

const row = (p: Partial<Row>): Row => ({ name: null, age: null, active: null, joined: null, ...p });

describe('table-engine-routing', () => {
  describe('inferEngineSchema', () => {
    it('sits out for an empty dataset or no columns', () => {
      expect(inferEngineSchema([col('name')], [])).toBeNull();
      expect(inferEngineSchema([], [row({ name: 'a' })])).toBeNull();
    });

    it('infers kinds from the first non-null sampled value', () => {
      const data = [row({}), row({ name: 'a', age: 1, active: true, joined: new Date(0) })];
      expect(inferEngineSchema([col('name'), col('age'), col('active'), col('joined')], data)).toEqual(SCHEMA);
    });

    it.each<[string, FilterType, string]>([
      ['text', 'text', 'text'],
      ['number', 'number', 'number'],
      ['date', 'date', 'date'],
      ['boolean', 'boolean', 'bool'],
      ['numberRange folds to number', 'numberRange', 'number'],
      ['dateRange folds to date', 'dateRange', 'date'],
      ['select is treated as text', 'select', 'text'],
      ['multiselect is treated as text', 'multiselect', 'text'],
    ])('declared filter.type %s → %s', (_label, type, kind) => {
      // The declaration wins over the sampled values (here a number column declared as anything).
      expect(inferEngineSchema([col('age', type)], [row({ age: 3 })])).toEqual([{ field: 'age', kind }]);
    });

    it('sits out when a declared filter type is unknown', () => {
      expect(inferEngineSchema([col('age', 'weird' as FilterType)], [row({ age: 3 })])).toBeNull();
    });

    it.each<[string, unknown[]]>([
      ['all values null', [null, undefined, null]],
      ['an object value', [{ x: 1 }]],
      ['an array value', [[1, 2]]],
      ['a non-finite number', [NaN]],
      ['Infinity', [Infinity]],
      ['a bigint', [BigInt(1)]],
      ['mixed number then string', [1, 'two']],
      ['mixed string then boolean', ['a', true]],
    ])('sits out (whole dataset) when a sampled column has %s', (_label, values) => {
      const data = values.map((v) => row({ name: 'ok', note: v }));
      expect(inferEngineSchema([col('name'), col('note')], data)).toBeNull();
    });

    it('treats ISO date strings as text (only Date instances infer as date)', () => {
      expect(inferEngineSchema([col('note')], [row({ note: '2026-01-01' })])).toEqual([{ field: 'note', kind: 'text' }]);
    });

    it('only samples the first 64 rows: a conflicting type after that does not force the JS path', () => {
      const data = Array.from({ length: 70 }, (_, i) => row({ note: i < 64 ? i : 'late string' }));
      expect(inferEngineSchema([col('note')], data)).toEqual([{ field: 'note', kind: 'number' }]);

      const early = Array.from({ length: 70 }, (_, i) => row({ note: i < 63 ? i : 'string at 63' }));
      expect(inferEngineSchema([col('note')], early)).toBeNull();
    });
  });

  describe('buildSchemaKindMap', () => {
    it('indexes field → kind', () => {
      const map = buildSchemaKindMap(SCHEMA);
      expect(map.get('age')).toBe('number');
      expect(map.get('joined')).toBe('date');
      expect(map.get('missing')).toBeUndefined();
      expect(map.size).toBe(4);
    });
  });

  describe('translateFilter', () => {
    it('sits out for a field that is not in the engine schema', () => {
      expect(translateFilter(f('note', 'equals', 'x'), SCHEMA)).toBeNull();
    });

    it('sits out when the filter carries an unknown type', () => {
      expect(translateFilter(f('name', 'equals', 'x', 'weird' as FilterType), SCHEMA)).toBeNull();
    });

    describe('text columns', () => {
      it.each<[FilterOperator, string]>([
        ['contains', 'contains'],
        ['startsWith', 'startsWith'],
        ['endsWith', 'endsWith'],
        ['equals', 'equals'],
        ['notEquals', 'notEquals'],
        ['notContains', 'notContains'],
      ])('%s → %s with the value as needle', (operator, kind) => {
        expect(translateFilter(f('name', operator, 'Al'), SCHEMA)).toEqual({ kind: 'text', field: 'name', op: { kind, needle: 'Al' } });
      });

      it('stringifies non-string needles', () => {
        expect(translateFilter(f('name', 'contains', 42), SCHEMA)).toEqual({
          kind: 'text',
          field: 'name',
          op: { kind: 'contains', needle: '42' },
        });
      });

      it.each<FilterOperator>(['isEmpty', 'isNotEmpty'])('%s needs no value', (operator) => {
        expect(translateFilter(f('name', operator, undefined), SCHEMA)).toEqual({ kind: 'text', field: 'name', op: { kind: operator } });
      });

      it.each<[string, FilterConfig<Row>]>([
        ['null needle', f('name', 'contains', null)],
        ['undefined needle', f('name', 'equals', undefined)],
        ['gt on text', f('name', 'gt', 'a')],
        ['between on text', f('name', 'between', ['a', 'z'])],
        ['in on text', f('name', 'in', ['a'])],
      ])('falls back to JS for %s', (_label, filter) => {
        expect(translateFilter(filter, SCHEMA)).toBeNull();
      });

      it('a select / multiselect filter on any column routes as text', () => {
        expect(translateFilter(f('age', 'equals', 'x', 'select'), SCHEMA)).toEqual({
          kind: 'text',
          field: 'age',
          op: { kind: 'equals', needle: 'x' },
        });
      });
    });

    describe('number columns', () => {
      it.each<[FilterOperator, string]>([
        ['equals', 'eq'],
        ['notEquals', 'notEq'],
        ['gt', 'gt'],
        ['lt', 'lt'],
        ['gte', 'gte'],
        ['lte', 'lte'],
      ])('%s → %s', (operator, kind) => {
        expect(translateFilter(f('age', operator, 30), SCHEMA)).toEqual({ kind: 'number', field: 'age', op: { kind, value: 30 } });
      });

      it('coerces numeric strings', () => {
        expect(translateFilter(f('age', 'gte', '18.5'), SCHEMA)).toEqual({
          kind: 'number',
          field: 'age',
          op: { kind: 'gte', value: 18.5 },
        });
      });

      it.each<[string, unknown]>([
        ['a non-numeric string', 'abc'],
        ['NaN', NaN],
        ['Infinity', Infinity],
        ['an object', { v: 1 }],
      ])('falls back to JS for %s', (_label, value) => {
        expect(translateFilter(f('age', 'equals', value), SCHEMA)).toBeNull();
      });

      it.each<FilterOperator>(['contains', 'startsWith', 'endsWith', 'notContains'])(
        'falls back to JS for the text operator %s',
        (operator) => {
          expect(translateFilter(f('age', operator, 3), SCHEMA)).toBeNull();
        },
      );

      it('between → closed range, open bounds become ±Infinity', () => {
        expect(translateFilter(f('age', 'between', [1, 9]), SCHEMA)).toEqual({
          kind: 'number',
          field: 'age',
          op: { kind: 'between', lo: 1, hi: 9 },
        });
        expect(translateFilter(f('age', 'between', ['', 9]), SCHEMA)?.op).toEqual({ kind: 'between', lo: -Infinity, hi: 9 });
        expect(translateFilter(f('age', 'between', [1, null]), SCHEMA)?.op).toEqual({ kind: 'between', lo: 1, hi: Infinity });
        expect(translateFilter(f('age', 'between', ['2', '4']), SCHEMA)?.op).toEqual({ kind: 'between', lo: 2, hi: 4 });
      });

      it.each<[string, unknown]>([
        ['not an array', 5],
        ['a 1-tuple', [1]],
        ['a 3-tuple', [1, 2, 3]],
        ['a non-numeric bound', ['x', 3]],
      ])('falls back to JS for a between value that is %s', (_label, value) => {
        expect(translateFilter(f('age', 'between', value), SCHEMA)).toBeNull();
      });

      it('a numberRange-typed filter uses the range translation', () => {
        expect(translateFilter(f('age', 'between', [0, 5], 'numberRange'), SCHEMA)?.op).toEqual({ kind: 'between', lo: 0, hi: 5 });
      });

      it('in / notIn keep the finite numeric members', () => {
        expect(translateFilter(f('age', 'in', [1, '2', 'x']), SCHEMA)?.op).toEqual({ kind: 'in', values: [1, 2] });
        expect(translateFilter(f('age', 'notIn', [3]), SCHEMA)?.op).toEqual({ kind: 'notIn', values: [3] });
      });

      it.each<[string, unknown]>([
        ['not an array', 1],
        ['empty', []],
        ['all non-numeric', ['a', 'b']],
      ])('falls back to JS for an in-list that is %s', (_label, value) => {
        expect(translateFilter(f('age', 'in', value), SCHEMA)).toBeNull();
      });

      it.each<FilterOperator>(['isEmpty', 'isNotEmpty'])('%s needs no value', (operator) => {
        expect(translateFilter(f('age', operator, undefined), SCHEMA)).toEqual({ kind: 'number', field: 'age', op: { kind: operator } });
      });

      // Regression: `Number('')` / `Number(null)` are 0, so empty values used to route to `eq 0` and match rows
      // the JS path (`value === ''`) never matches.
      it.each<unknown>(['', '  ', null, undefined])('an empty value (%j) falls back to JS instead of routing to eq 0', (value) => {
        expect(translateFilter(f('age', 'equals', value), SCHEMA)).toBeNull();
      });

      it('drops empty entries from an in-list instead of turning them into 0', () => {
        expect(translateFilter(f('age', 'in', ['', 5, null]), SCHEMA)).toEqual({
          kind: 'number',
          field: 'age',
          op: { kind: 'in', values: [5] },
        });
      });
    });

    describe('boolean columns', () => {
      it.each<[unknown, boolean]>([
        [true, true],
        [false, false],
        ['true', true],
        ['false', false],
      ])('equals %j → eq %s', (value, expected) => {
        expect(translateFilter(f('active', 'equals', value), SCHEMA)).toEqual({
          kind: 'bool',
          field: 'active',
          op: { kind: 'eq', value: expected },
        });
      });

      it.each<[string, FilterConfig<Row>]>([
        ['equals 1', f('active', 'equals', 1)],
        ['equals "yes"', f('active', 'equals', 'yes')],
        ['equals null', f('active', 'equals', null)],
        ['notEquals', f('active', 'notEquals', true)],
        ['in', f('active', 'in', [true])],
      ])('falls back to JS for %s', (_label, filter) => {
        expect(translateFilter(filter, SCHEMA)).toBeNull();
      });

      it.each<FilterOperator>(['isEmpty', 'isNotEmpty'])('%s needs no value', (operator) => {
        expect(translateFilter(f('active', operator, undefined), SCHEMA)).toEqual({
          kind: 'bool',
          field: 'active',
          op: { kind: operator },
        });
      });
    });

    describe('date columns', () => {
      const t = Date.UTC(2026, 0, 15);

      it.each<[FilterOperator, string]>([
        ['equals', 'eq'],
        ['gt', 'gt'],
        ['lt', 'lt'],
        ['gte', 'gte'],
        ['lte', 'lte'],
      ])('%s → %s in ms-epoch', (operator, kind) => {
        expect(translateFilter(f('joined', operator, new Date(t)), SCHEMA)).toEqual({
          kind: 'date',
          field: 'joined',
          op: { kind, value: t },
        });
      });

      it('accepts ISO strings and epoch numbers', () => {
        expect(translateFilter(f('joined', 'gt', '2026-01-15T00:00:00.000Z'), SCHEMA)?.op).toEqual({ kind: 'gt', value: t });
        expect(translateFilter(f('joined', 'lt', t), SCHEMA)?.op).toEqual({ kind: 'lt', value: t });
      });

      it.each<[string, FilterConfig<Row>]>([
        ['an unparseable string', f('joined', 'equals', 'not a date')],
        ['an empty string', f('joined', 'equals', '')],
        ['null', f('joined', 'gt', null)],
        ['notEquals (no engine op)', f('joined', 'notEquals', new Date(t))],
        ['contains', f('joined', 'contains', '2026')],
        ['in', f('joined', 'in', [t])],
      ])('falls back to JS for %s', (_label, filter) => {
        expect(translateFilter(filter, SCHEMA)).toBeNull();
      });

      it('between and dateRange-typed filters translate to a ms-epoch range with open bounds', () => {
        const lo = new Date(Date.UTC(2026, 0, 1));
        const hi = new Date(Date.UTC(2026, 11, 31));
        expect(translateFilter(f('joined', 'between', [lo, hi]), SCHEMA)?.op).toEqual({
          kind: 'between',
          lo: lo.getTime(),
          hi: hi.getTime(),
        });
        // dateRange forces the range path whatever the operator says.
        expect(translateFilter(f('joined', 'equals', [lo, ''], 'dateRange'), SCHEMA)?.op).toEqual({
          kind: 'between',
          lo: lo.getTime(),
          hi: Number.POSITIVE_INFINITY,
        });
        expect(translateFilter(f('joined', 'between', [null, hi]), SCHEMA)?.op).toEqual({
          kind: 'between',
          lo: Number.NEGATIVE_INFINITY,
          hi: hi.getTime(),
        });
      });

      it.each<[string, unknown]>([
        ['not an array', '2026-01-01'],
        ['a 1-tuple', ['2026-01-01']],
        ['an unparseable bound', ['2026-01-01', 'nope']],
      ])('falls back to JS for a date range that is %s', (_label, value) => {
        expect(translateFilter(f('joined', 'between', value), SCHEMA)).toBeNull();
      });

      it.each<FilterOperator>(['isEmpty', 'isNotEmpty'])('%s needs no value', (operator) => {
        expect(translateFilter(f('joined', operator, undefined), SCHEMA)).toEqual({
          kind: 'date',
          field: 'joined',
          op: { kind: operator },
        });
      });
    });
  });

  describe('sort', () => {
    it.each<['' | 'Ascending' | 'Descending', 'asc' | 'desc' | null]>([
      ['Ascending', 'asc'],
      ['Descending', 'desc'],
      ['', null],
    ])('normalizeDirection(%j) → %s', (input, expected) => {
      expect(normalizeDirection(input)).toBe(expected);
    });

    it('translates an active sort with nulls last', () => {
      expect(translateSort('age', 'desc', SCHEMA)).toEqual([{ field: 'age', direction: 'desc', nulls: 'last' }]);
    });

    it('returns no sort for an empty field, no direction or a field outside the schema', () => {
      expect(translateSort('', 'asc', SCHEMA)).toEqual([]);
      expect(translateSort('age', null, SCHEMA)).toEqual([]);
      expect(translateSort('note', 'asc', SCHEMA)).toEqual([]);
    });
  });

  describe('translateGroupFields', () => {
    it('routes text / number / bool group fields verbatim (same array)', () => {
      const fields = ['name', 'age', 'active'] as const;
      expect(translateGroupFields(fields, SCHEMA)).toBe(fields);
    });

    it('sits out with no group fields', () => {
      expect(translateGroupFields([], SCHEMA)).toBeNull();
    });

    it('sits out when any group field is a date column', () => {
      expect(translateGroupFields(['name', 'joined'], SCHEMA)).toBeNull();
    });

    it('sits out when any group field is not in the schema', () => {
      expect(translateGroupFields(['name', 'note'], SCHEMA)).toBeNull();
    });
  });

  describe('translateAggregate', () => {
    const kinds = buildSchemaKindMap(SCHEMA);
    type Cell = 'route' | null;
    // Columns: text, number, bool, date
    const MATRIX: [AggregateFunction, Cell, Cell, Cell, Cell][] = [
      ['sum', null, 'route', null, null],
      ['avg', null, 'route', null, null],
      ['median', null, 'route', null, null],
      ['min', null, 'route', null, 'route'],
      ['max', null, 'route', null, 'route'],
      ['trueCount', null, null, 'route', null],
      ['falseCount', null, null, 'route', null],
      // count / distinctCount skip nulls in the engine but not in JS → always JS.
      ['count', null, null, null, null],
      ['distinctCount', null, null, null, null],
    ];

    it.each(MATRIX)('%s: text=%s number=%s bool=%s date=%s', (fn, text, number, bool, date) => {
      const fields: (keyof Row & string)[] = ['name', 'age', 'active', 'joined'];
      const actual = fields.map((field) => translateAggregate<Row>(field, fn, kinds));
      expect(actual).toEqual([text, number, bool, date].map((c) => (c ? fn : null)));
    });

    it('sits out for a field that is not in the schema', () => {
      expect(translateAggregate<Row>('note', 'sum', kinds)).toBeNull();
    });
  });

  describe('routed operations through TableHandle (fake WasmDataset)', () => {
    function fakeWasm(): WasmDataset & { calls: Record<string, unknown[][]> } {
      const calls: Record<string, unknown[][]> = {};
      const rec =
        <R>(name: string, ret: R) =>
        (...args: unknown[]): R => {
          (calls[name] ??= []).push(args);
          return ret;
        };
      return {
        calls,
        free: rec('free', undefined),
        n_rows: rec('n_rows', 3),
        filter: rec('filter', new Uint32Array([2, 0])),
        search: rec('search', new Uint32Array([1])),
        sort: rec('sort', new Uint32Array([0, 2])),
        aggregate: rec('aggregate', { kind: 'number', value: 7 }),
        group: rec('group', []),
      };
    }

    const ROWS: Row[] = [row({ name: 'Ann', age: 30 }), row({ name: 'Bob', age: 0 }), row({ name: 'Cy', age: 51 })];

    it('sends translated filters with column ids instead of field names', () => {
      const wasm = fakeWasm();
      const handle = TableHandle._create(wasm, ROWS, SCHEMA);
      const filters = [
        translateFilter(f('age', 'gt', 18), SCHEMA),
        translateFilter(f('name', 'contains', 'a'), SCHEMA),
      ] as FilterDef<Row>[];

      const idx = handle.filter(filters);

      expect(Array.from(idx)).toEqual([2, 0]);
      expect(wasm.calls['filter'][0][0]).toEqual([
        { kind: 'number', column: 1, op: { kind: 'gt', value: 18 } },
        { kind: 'text', column: 0, op: { kind: 'contains', needle: 'a' } },
      ]);
    });

    it('query() filters, sorts and pages, resolving indices back to the original row objects', () => {
      const wasm = fakeWasm();
      const handle = TableHandle._create(wasm, ROWS, SCHEMA);

      const page = handle.query({ sort: translateSort<Row>('age', 'asc', SCHEMA), page: { index: 0, size: 1 } });

      expect(page).toEqual([ROWS[0]]);
      expect(page[0]).toBe(ROWS[0]);
      expect(wasm.calls['sort'][0][1]).toEqual([{ column: 1, direction: 'asc', nulls: 'last' }]);
    });

    it('aggregate and group pass column ids; search defaults to case-insensitive', () => {
      const wasm = fakeWasm();
      const handle = TableHandle._create(wasm, ROWS, SCHEMA);

      expect(handle.aggregate('age', null, translateAggregate<Row>('age', 'sum', buildSchemaKindMap(SCHEMA))!)).toEqual({
        kind: 'number',
        value: 7,
      });
      expect(wasm.calls['aggregate'][0]).toEqual([1, undefined, 'sum']);

      handle.group(translateGroupFields<Row>(['active', 'name'], SCHEMA)!, null);
      expect(Array.from(wasm.calls['group'][0][0] as Uint32Array)).toEqual([2, 0]);

      handle.search({ term: 'b', mode: 'contains', fields: ['name'] });
      expect(wasm.calls['search'][0][0]).toEqual({ term: 'b', mode: 'contains', columns: [0], caseSensitive: false });
    });

    it('throws for a field outside the schema (routing must have returned null for it)', () => {
      const handle = TableHandle._create(fakeWasm(), ROWS, SCHEMA);
      expect(() => handle.filter([{ kind: 'text', field: 'note', op: { kind: 'isEmpty' } }])).toThrow(/unknown field 'note'/);
    });

    it('after dispose returns safe fallbacks and frees the WASM side exactly once', () => {
      const wasm = fakeWasm();
      const handle = TableHandle._create(wasm, ROWS, SCHEMA);
      handle.dispose();
      handle.dispose();

      const input = new Uint32Array([1, 0]);
      expect(wasm.calls['free']).toHaveLength(1);
      expect(handle.rowCount).toBe(0);
      expect(handle.filter([])).toHaveLength(0);
      expect(handle.sort(input, [])).toBe(input);
      expect(handle.aggregate('age', null, 'sum')).toEqual({ kind: 'none' });
      expect(handle.group(['name'], null)).toEqual([]);
      expect(handle.query({})).toEqual([]);
      // rowsAt needs no WASM round-trip.
      expect(handle.rowsAt(new Uint32Array([1]))).toEqual([ROWS[1]]);
    });

    it('treats a wasm-bindgen "null pointer" error as an implicit dispose', () => {
      const wasm = fakeWasm();
      wasm.n_rows = () => {
        throw new Error('null pointer passed to rust');
      };
      const handle = TableHandle._create(wasm, ROWS, SCHEMA);
      expect(handle.rowCount).toBe(0);
      expect(handle.isDisposed).toBe(true);
    });

    it('builds the ingest payload per kind (typed arrays + validity for number / bool / date)', () => {
      const rows: Row[] = [
        row({ name: 'a', age: 1, active: true, joined: new Date(5) }),
        row({ name: null, age: NaN, active: null, joined: null }),
        row({ name: 7 as unknown as string, age: 3, active: false, joined: '1970-01-01T00:00:00.010Z' as unknown as Date }),
      ];
      expect(TableHandle._schemaToWire(SCHEMA)).toEqual([
        { id: 0, kind: 'text' },
        { id: 1, kind: 'number' },
        { id: 2, kind: 'bool' },
        { id: 3, kind: 'date' },
      ]);

      const [text, num, bool, date] = TableHandle._extractColumns(rows, SCHEMA) as [
        (string | null)[],
        { values: Float64Array; validity: Uint8Array },
        { values: Uint8Array; validity: Uint8Array },
        { values: Float64Array; validity: Uint8Array },
      ];
      expect(text).toEqual(['a', null, '7']);
      expect(Array.from(num.values)).toEqual([1, 0, 3]);
      expect(Array.from(num.validity)).toEqual([1, 0, 1]);
      expect(Array.from(bool.values)).toEqual([1, 0, 0]);
      expect(Array.from(bool.validity)).toEqual([1, 0, 1]);
      expect(Array.from(date.values)).toEqual([5, 0, 10]);
      expect(Array.from(date.validity)).toEqual([1, 0, 1]);
    });
  });
});
