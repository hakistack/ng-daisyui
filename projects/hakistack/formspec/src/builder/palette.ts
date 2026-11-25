import type { JsonSchema, UiElement } from '../contracts.js';
import { humanize } from '../plan/ui.js';
import { scopeFor } from './references.js';

export type PaletteCategory = 'field' | 'layout' | 'advanced';

/** What a palette item contributes: a data schema for fields (absent for layouts) and a UI element. */
export interface PaletteCreation {
  readonly schema?: JsonSchema;
  readonly ui: UiElement;
}

/**
 * A palette entry: plain data plus a pure factory returning plain JSON. For field items the argument is the
 * property key (the control's scope is relative to the parent — `addField` recomputes it); for layout items it
 * is the label.
 */
export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  /** Semantic icon name; adapters map it to their icon set. */
  readonly icon: string;
  readonly category: PaletteCategory;
  readonly description?: string;
  create(keyOrLabel: string): PaletteCreation;
}

const control = (key: string, options?: Record<string, unknown>): UiElement =>
  options ? { type: 'Control', scope: scopeFor([key]), options } : { type: 'Control', scope: scopeFor([key]) };

const field = (
  id: string,
  label: string,
  icon: string,
  schema: (title: string) => JsonSchema,
  options?: Record<string, unknown>,
  category: PaletteCategory = 'field',
  description?: string,
): PaletteItem => ({
  id,
  label,
  icon,
  category,
  ...(description ? { description } : {}),
  create: (key) => ({ schema: schema(humanize(key)), ui: control(key, options) }),
});

const OPTIONS = ['Option 1', 'Option 2', 'Option 3'];

/** Default palette: common field types, layouts and structural items. Copy and extend it for custom palettes. */
export const DEFAULT_PALETTE: readonly PaletteItem[] = Object.freeze([
  field('text', 'Text', 'text', (title) => ({ type: 'string', title })),
  field('textarea', 'Long text', 'textarea', (title) => ({ type: 'string', title }), { widget: 'textarea' }),
  field('number', 'Number', 'number', (title) => ({ type: 'number', title })),
  field('integer', 'Whole number', 'integer', (title) => ({ type: 'integer', title })),
  field('email', 'Email', 'email', (title) => ({ type: 'string', format: 'email', title })),
  field('date', 'Date', 'calendar', (title) => ({ type: 'string', format: 'date', title })),
  field('boolean', 'Checkbox', 'checkbox', (title) => ({ type: 'boolean', title })),
  field('toggle', 'Toggle', 'toggle', (title) => ({ type: 'boolean', title }), { widget: 'toggle' }),
  field('select', 'Dropdown', 'select', (title) => ({ type: 'string', title, enum: [...OPTIONS] })),
  field('radio', 'Radio group', 'radio', (title) => ({ type: 'string', title, enum: [...OPTIONS] }), { widget: 'radio' }),
  field('multiselect', 'Multiple choice', 'multiselect', (title) => ({
    type: 'array',
    title,
    items: { type: 'string', enum: [...OPTIONS] },
    uniqueItems: true,
  })),
  {
    id: 'object',
    label: 'Object',
    icon: 'object',
    category: 'advanced',
    description: 'A nested object shown as a group; add fields to it with parent "/<key>".',
    create: (key) => ({
      schema: { type: 'object', title: humanize(key), properties: {} },
      ui: { type: 'Group', label: humanize(key), elements: [] },
    }),
  },
  {
    id: 'array',
    label: 'Repeating section',
    icon: 'list',
    category: 'advanced',
    description: 'A list of objects; add item fields with parent "/<key>/*" into the detail layout.',
    create: (key) => ({
      schema: { type: 'array', title: humanize(key), items: { type: 'object', properties: {} } },
      ui: { type: 'Control', scope: scopeFor([key]), options: { detail: { type: 'VerticalLayout', elements: [] } } },
    }),
  },
  {
    id: 'group',
    label: 'Section',
    icon: 'group',
    category: 'layout',
    create: (label) => ({ ui: { type: 'Group', label, elements: [] } }),
  },
  {
    id: 'row',
    label: 'Row',
    icon: 'columns',
    category: 'layout',
    create: () => ({ ui: { type: 'HorizontalLayout', elements: [] } }),
  },
  {
    id: 'label',
    label: 'Text block',
    icon: 'heading',
    category: 'layout',
    create: (text) => ({ ui: { type: 'Label', text } }),
  },
  {
    id: 'categorization',
    label: 'Steps',
    icon: 'steps',
    category: 'layout',
    create: (label) => ({
      ui: {
        type: 'Categorization',
        options: { variant: 'stepper' },
        elements: [{ type: 'Category', label: label || 'Step 1', elements: [] }],
      },
    }),
  },
  {
    id: 'category',
    label: 'Step',
    icon: 'step',
    category: 'layout',
    description: 'A step/tab; only valid inside Steps.',
    create: (label) => ({ ui: { type: 'Category', label, elements: [] } }),
  },
]);

export function paletteItem(id: string, palette: readonly PaletteItem[] = DEFAULT_PALETTE): PaletteItem | undefined {
  return palette.find((p) => p.id === id);
}
