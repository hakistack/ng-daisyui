#!/usr/bin/env node
/**
 * Generates the "large inspection" example contracts (inspired by property-inspection protocols such as NSPIRE):
 * inspection.v1.manifest.json and inspection.v2.manifest.json. Everything — severities, scoring, the verdict — is
 * contract data (`x-inspection` annotations, selectors, lookups); the engine has no inspection knowledge.
 *
 *   node projects/hakistack/formspec/examples/generate-inspection.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const AREAS = {
  unit: [
    'Bathroom',
    'Kitchen',
    'Bedroom',
    'Living room',
    'Smoke alarm',
    'Entry door',
    'Windows',
    'Electrical outlets',
    'Lighting',
    'Flooring',
    'Walls',
    'Ceiling',
    'Heating',
    'Water heater',
    'Plumbing',
    'Cabinets',
    'Closets',
    'Stairs',
    'Balcony',
    'Laundry',
  ],
  inside: [
    'Lobby',
    'Hallways',
    'Elevator',
    'Mailroom',
    'Fire extinguisher',
    'Fire door',
    'Exit signs',
    'Common bathroom',
    'Trash room',
    'Boiler room',
    'Electrical room',
    'Storage',
    'Laundry room',
    'Community room',
    'Office',
    'Basement',
    'Attic',
    'Stairwell',
    'Sprinklers',
    'Ventilation',
  ],
  outside: [
    'Roof',
    'Gutters',
    'Facade',
    'Foundation',
    'Parking lot',
    'Sidewalks',
    'Fencing',
    'Lighting',
    'Playground',
    'Dumpster area',
    'Drainage',
    'Landscaping',
    'Signage',
    'Mailboxes',
    'Retaining walls',
    'Steps',
    'Ramps',
    'Handrails',
    'Garage',
    'Utility meters',
  ],
};

const DEFICIENCIES = [
  { key: 'damaged', title: 'Damaged', severity: 'moderate' },
  { key: 'missing', title: 'Missing', severity: 'severe' },
  { key: 'inoperable', title: 'Inoperable', severity: 'severe' },
  { key: 'hazard', title: 'Health or safety hazard', severity: 'life-threatening' },
  { key: 'cosmetic', title: 'Cosmetic issue', severity: 'low' },
];

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

function itemSchema(area, title) {
  const properties = {
    condition: {
      type: 'string',
      title: 'Condition',
      oneOf: [
        { const: 'ok', title: 'No deficiency' },
        { const: 'deficient', title: 'Deficient' },
        { const: 'na', title: 'Not applicable' },
      ],
    },
  };
  for (const d of DEFICIENCIES) {
    properties[d.key] = { type: 'boolean', title: d.title, 'x-inspection': { severity: d.severity, area } };
  }
  properties.notes = { type: 'string', title: 'Notes', maxLength: 500 };
  return { type: 'object', title, properties };
}

function itemUi(area, key) {
  const scope = (p) => `#/properties/areas/properties/${area}/properties/${key}/properties/${p}`;
  const deficient = { scope: scope('condition'), schema: { const: 'deficient' } };
  return {
    type: 'Group',
    label: null,
    elements: [
      { type: 'Control', scope: scope('condition'), options: { widget: 'radio', layout: 'horizontal' } },
      {
        type: 'HorizontalLayout',
        rule: { effect: 'SHOW', condition: deficient },
        options: { hiddenValues: 'clear' },
        elements: DEFICIENCIES.map((d) => ({ type: 'Control', scope: scope(d.key), options: { widget: 'toggle' } })),
      },
      { type: 'Control', scope: scope('notes'), rule: { effect: 'SHOW', condition: deficient }, options: { widget: 'textarea' } },
    ],
  };
}

const SEVERITIES = ['life-threatening', 'severe', 'moderate', 'low'];
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function build(version) {
  const areas = structuredClone(AREAS);
  if (version === 2) areas.unit.push('Carbon monoxide alarm');
  const findingsKey = version === 1 ? 'findings' : 'observations';

  const areaProps = {};
  const categories = [];
  for (const [area, items] of Object.entries(areas)) {
    const props = {};
    const groups = [];
    for (const title of items) {
      const key = slug(title);
      props[key] = itemSchema(area, title);
      const g = itemUi(area, key);
      g.label = title;
      groups.push(g);
    }
    props.deficiencyCount = {
      type: 'integer',
      title: 'Deficiencies in this area',
      'x-computed': { count: { path: '1', where: { 'x-inspection': { area } } } },
    };
    areaProps[area] = { type: 'object', title: area[0].toUpperCase() + area.slice(1), properties: props };
    categories.push({
      type: 'Category',
      label: areaProps[area].title,
      options: { icon: area === 'unit' ? 'house' : area === 'inside' ? 'building' : 'trees' },
      elements: [{ type: 'Control', scope: `#/properties/areas/properties/${area}/properties/deficiencyCount` }, ...groups],
    });
  }

  const counts = {};
  for (const s of SEVERITIES) {
    counts[camel(s)] = {
      type: 'integer',
      title: `${s[0].toUpperCase()}${s.slice(1)}`,
      'x-computed': {
        add: [
          { count: { path: '/areas', where: { 'x-inspection': { severity: s } } } },
          { count: { path: `/${findingsKey}/*/severity`, filter: { compare: [{ ref: '0' }, '==', s] } } },
        ],
      },
    };
  }

  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    required: ['property', 'inspector', 'date'],
    properties: {
      property: { type: 'string', title: 'Property', minLength: 3 },
      inspector: { type: 'string', title: 'Inspector', minLength: 3 },
      date: { type: 'string', title: 'Inspection date', format: 'date' },
      areas: { type: 'object', title: 'Areas', properties: areaProps },
      [findingsKey]: {
        type: 'array',
        title: 'Additional findings',
        maxItems: 200,
        items: {
          type: 'object',
          required: ['location', 'severity'],
          properties: {
            location: { type: 'string', title: 'Location' },
            severity: { type: 'string', title: 'Severity', enum: SEVERITIES },
            notes: { type: 'string', title: 'Notes', maxLength: version === 1 ? 1000 : 500 },
          },
        },
      },
      counts: { type: 'object', title: 'Totals', properties: counts },
      score: {
        type: 'number',
        title: 'Score',
        'x-computed': {
          round: [
            {
              sub: [
                100,
                {
                  add: [
                    { mul: [{ ref: '/counts/lifeThreatening' }, 30] },
                    { mul: [{ ref: '/counts/severe' }, 8] },
                    { mul: [{ ref: '/counts/moderate' }, 3] },
                    { mul: [{ ref: '/counts/low' }, 1] },
                  ],
                },
              ],
            },
            1,
          ],
        },
      },
      result: {
        type: 'string',
        title: 'Result',
        'x-computed': {
          cases: [
            { when: { compare: [{ ref: '/counts/lifeThreatening' }, '>', 0] }, then: 'FAIL — life-threatening deficiency' },
            { when: { compare: [{ ref: '/score' }, '<', 60] }, then: 'FAIL — score below 60' },
            { else: 'PASS' },
          ],
        },
      },
    },
  };

  const uiSchema = {
    type: 'Categorization',
    options: { variant: 'tabs' },
    elements: [
      {
        type: 'Category',
        label: 'General',
        options: { icon: 'clipboard-list' },
        elements: [
          {
            type: 'HorizontalLayout',
            elements: ['property', 'inspector', 'date'].map((k) => ({ type: 'Control', scope: `#/properties/${k}` })),
          },
        ],
      },
      ...categories,
      {
        type: 'Category',
        label: 'Findings & result',
        options: { icon: 'gauge' },
        elements: [
          {
            type: 'Control',
            scope: `#/properties/${findingsKey}`,
            options: {
              detail: {
                type: 'HorizontalLayout',
                elements: [
                  { type: 'Control', scope: '#/properties/location' },
                  { type: 'Control', scope: '#/properties/severity' },
                  { type: 'Control', scope: '#/properties/notes' },
                ],
              },
            },
          },
          {
            type: 'HorizontalLayout',
            elements: SEVERITIES.map((s) => ({ type: 'Control', scope: `#/properties/counts/properties/${camel(s)}` })),
          },
          {
            type: 'HorizontalLayout',
            elements: [
              { type: 'Control', scope: '#/properties/score' },
              { type: 'Control', scope: '#/properties/result' },
            ],
          },
        ],
      },
    ],
  };

  return {
    formspec: '1',
    id: 'examples.inspection',
    version: `${version}.0.0`,
    status: 'draft',
    title: 'Property inspection',
    extensions: '1',
    operations: { submit: 'submitInspection' },
    ...(version === 2
      ? { migratesFrom: { version: '1.0.0', operations: [{ op: 'rename', from: '/findings', to: '/observations' }] } }
      : {}),
    schema,
    uiSchema,
  };
}

const here = fileURLToPath(new URL('.', import.meta.url));
for (const v of [1, 2]) writeFileSync(`${here}inspection.v${v}.manifest.json`, JSON.stringify(build(v), null, 2) + '\n');
console.log('✓ inspection.v1.manifest.json, inspection.v2.manifest.json');
