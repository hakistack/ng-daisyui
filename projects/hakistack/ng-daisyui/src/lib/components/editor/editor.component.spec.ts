import { Component, provideZonelessChangeDetection, signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import type { Editor } from '@tiptap/core';

import { EditorComponent } from './editor.component';
import type { EditorSlashCommandConfig, EditorTextChangeEvent, EditorToolbarConfig } from './editor.types';

/**
 * hk-editor lazy-loads the optional `@tiptap/*` peers in `afterNextRender`. They are installed in this
 * workspace, so these specs run the real TipTap editor in jsdom: `render()` waits for `ready()`, then
 * focuses the surface like a user would.
 */

@Component({
  imports: [EditorComponent, ReactiveFormsModule],
  template: `
    <hk-editor
      [formControl]="control"
      [ariaLabel]="ariaLabel()"
      [placeholder]="placeholder()"
      [toolbar]="toolbar()"
      [contentClass]="contentClass()"
      [minLength]="minLength()"
      [maxLength]="maxLength()"
      [slashCommands]="slashCommands()"
      (textChange)="changes.push($event)"
      (editorReady)="readyCount = readyCount + 1"
    />
  `,
})
class FormHostComponent {
  readonly control = new FormControl<string | null>(null);
  readonly ariaLabel = signal('');
  readonly placeholder = signal('Write something…');
  readonly toolbar = signal<EditorToolbarConfig>('basic');
  readonly contentClass = signal('');
  readonly minLength = signal<number | null>(null);
  readonly maxLength = signal<number | null>(null);
  readonly slashCommands = signal<EditorSlashCommandConfig>(false);
  readonly changes: EditorTextChangeEvent[] = [];
  readyCount = 0;
}

/** `[disabled]` next to `[formControl]` would also bind FormControlDirective's input, so the inputs get their own host. */
@Component({
  imports: [EditorComponent],
  template: `<hk-editor [disabled]="disabled()" [readonly]="readonly()" />`,
})
class InputsHostComponent {
  readonly disabled = signal(false);
  readonly readonly = signal(false);
}

interface Rendered<H> {
  fixture: ComponentFixture<H>;
  host: H;
  cmp: EditorComponent;
  el: HTMLElement;
  /** The contenteditable root TipTap renders (`.tiptap.ProseMirror`). */
  surface: () => HTMLElement;
  /** The live TipTap instance (private on the component; read to drive input the way typing would). */
  editor: () => Editor;
  settle: () => Promise<void>;
}

async function mount<H>(type: Type<H>, setup: (host: H) => void, focus: boolean): Promise<Rendered<H>> {
  const fixture = TestBed.createComponent(type);
  const host = fixture.componentInstance;
  setup(host);
  fixture.detectChanges();
  const cmp = fixture.debugElement.children[0].componentInstance as EditorComponent;
  await vi.waitFor(() => expect(cmp.ready()).toBe(true), { timeout: 5000 });
  const el = fixture.nativeElement as HTMLElement;
  const surface = () => el.querySelector<HTMLElement>('.hk-editor__surface [contenteditable]')!;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  if (focus) surface().dispatchEvent(new FocusEvent('focus'));
  await settle();
  return { fixture, host, cmp, el, settle, surface, editor: () => (cmp as unknown as { instance: Editor }).instance };
}

const render = (setup: (host: FormHostComponent) => void = () => undefined, focus = true) => mount(FormHostComponent, setup, focus);

function toolbarButton(el: HTMLElement, label: string): HTMLButtonElement {
  const btn = el.querySelector<HTMLButtonElement>(`[role="toolbar"] button[aria-label="${label}"]`);
  if (!btn) throw new Error(`No toolbar button "${label}"`);
  return btn;
}

function toolbarLabels(el: HTMLElement): string[] {
  return [...el.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')].map((b) => b.getAttribute('aria-label') ?? '');
}

/** Type into the editor and wait for the async suggestion plugin (its `items()` resolves before `onStart`). */
async function typeSlash(r: Rendered<FormHostComponent>, text: string): Promise<void> {
  r.editor().commands.insertContent(text);
  await vi.waitFor(() => expect(r.cmp.slashOpen()).toBe(true));
  await r.settle();
}

function key(target: HTMLElement, k: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
}

describe('EditorComponent (hk-editor)', () => {
  beforeAll(() => {
    // ProseMirror measures selection coordinates (scrollIntoView / coordsAtPos); jsdom has no layout.
    const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
    const list = (): DOMRectList => Object.assign([], { item: () => null }) as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= rect;
    Range.prototype.getClientRects ??= list;
    Element.prototype.scrollIntoView ??= () => undefined;
    document.elementFromPoint ??= () => null;
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [FormHostComponent, InputsHostComponent], providers: [provideZonelessChangeDetection()] });
  });

  describe('accessible editing surface', () => {
    it('lazy-loads TipTap, emits editorReady once and renders a multiline textbox', async () => {
      const { surface, host, cmp } = await render();
      expect(host.readyCount).toBe(1);
      expect(cmp.loadError()).toBeNull();
      const s = surface();
      expect(s).toBeTruthy();
      expect(s.getAttribute('contenteditable')).toBe('true');
      expect(s.getAttribute('role')).toBe('textbox');
      expect(s.getAttribute('aria-multiline')).toBe('true');
    });

    it('names the textbox from ariaLabel, then placeholder, then a generic fallback', async () => {
      const r = await render((h) => h.ariaLabel.set('Bio'));
      expect(r.surface().getAttribute('aria-label')).toBe('Bio');
      expect(r.cmp.accessibleName()).toBe('Bio');

      r.host.ariaLabel.set('');
      r.host.placeholder.set('Tell us about yourself');
      await r.settle();
      expect(r.surface().getAttribute('aria-label')).toBe('Tell us about yourself');

      r.host.placeholder.set('');
      await r.settle();
      expect(r.surface().getAttribute('aria-label')).toBe('Rich text editor');
    });

    it('keeps role and name on the content root (not the wrapper) when the name changes after init', async () => {
      const r = await render();
      r.host.ariaLabel.set('Release notes');
      await r.settle();
      const s = r.surface();
      expect(s.getAttribute('aria-label')).toBe('Release notes');
      expect(s.getAttribute('role')).toBe('textbox');
      expect(s.getAttribute('aria-multiline')).toBe('true');
      expect(r.el.querySelector('.hk-editor__surface')!.hasAttribute('aria-label')).toBe(false);
    });

    it('applies the trimmed contentClass to the content root alongside the ARIA attributes, and updates it', async () => {
      const r = await render((h) => h.contentClass.set('  prose prose-sm  '));
      expect(r.surface().classList).toContain('prose');
      expect(r.surface().classList).toContain('prose-sm');
      expect(r.surface().getAttribute('role')).toBe('textbox');

      r.host.contentClass.set('prose-lg');
      await r.settle();
      expect(r.surface().classList).toContain('prose-lg');
      expect(r.surface().classList).not.toContain('prose-sm');
      expect(r.surface().getAttribute('aria-label')).toBe('Write something…');
    });

    it('shows the placeholder on the empty first paragraph and drops it once there is text', async () => {
      const r = await render((h) => h.placeholder.set('Start typing'));
      const p = r.surface().querySelector('p.is-editor-empty');
      expect(p?.getAttribute('data-placeholder')).toBe('Start typing');

      r.editor().commands.insertContent('x');
      expect(r.surface().querySelector('.is-editor-empty')).toBeNull();
    });

    it('has a polite, atomic live region for toolbar announcements', async () => {
      const { el } = await render();
      const live = el.querySelector('[aria-live="polite"]');
      expect(live?.getAttribute('aria-atomic')).toBe('true');
      expect(live?.textContent?.trim()).toBe('');
    });
  });

  describe('ControlValueAccessor', () => {
    it('applies a value written before TipTap finished loading', async () => {
      const { surface, editor } = await render((h) => h.control.setValue('<p>Hello <strong>world</strong></p>'));
      expect(editor().getHTML()).toBe('<p>Hello <strong>world</strong></p>');
      expect(surface().textContent).toBe('Hello world');
    });

    it('writeValue after init replaces the content without echoing a change back', async () => {
      const r = await render();
      const onChange = vi.fn();
      r.host.control.valueChanges.subscribe(onChange);

      r.host.control.setValue('<h2>Title</h2><p>Body</p>');
      expect(r.editor().getHTML()).toBe('<h2>Title</h2><p>Body</p>');
      // setValue itself emits once; the editor must not emit a second (user) change.
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(r.host.changes).toEqual([]);
      expect(r.host.control.dirty).toBe(false);
    });

    it('null clears the content', async () => {
      const r = await render((h) => h.control.setValue('<p>x</p>'));
      r.host.control.setValue(null);
      expect(r.editor().getText()).toBe('');
    });

    it('editing the document reports HTML through onChange and emits textChange', async () => {
      const r = await render();
      r.editor().commands.insertContent('hello');
      expect(r.host.control.value).toBe('<p>hello</p>');
      expect(r.host.control.dirty).toBe(true);
      expect(r.host.changes.at(-1)).toEqual({ html: '<p>hello</p>', text: 'hello' });
    });

    it('blurring the surface marks the control touched', async () => {
      const r = await render();
      expect(r.host.control.touched).toBe(false);
      r.surface().dispatchEvent(new FocusEvent('blur'));
      expect(r.host.control.touched).toBe(true);
    });

    it('a control disabled before init starts non-editable, dimmed, with a disabled toolbar', async () => {
      const r = await render((h) => h.control.disable());
      expect(r.editor().isEditable).toBe(false);
      expect(r.surface().getAttribute('contenteditable')).toBe('false');
      expect(r.el.querySelector('.hk-editor')!.classList).toContain('opacity-60');
      expect(toolbarButton(r.el, 'Bold').disabled).toBe(true);
    });

    // Regression: `cvaDisabled` used to be a plain field, so the memoized `effectiveDisabled` never saw it.
    it('disabling the control after init makes the surface non-editable and disables the toolbar', async () => {
      const r = await render();
      r.host.control.disable();
      await r.settle();
      expect(r.editor().isEditable).toBe(false);
      expect(r.surface().getAttribute('contenteditable')).toBe('false');
      expect(toolbarButton(r.el, 'Bold').disabled).toBe(true);
    });

    it.each<['disabled' | 'readonly']>([['disabled'], ['readonly']])(
      'the %s input set before init makes the editor non-editable',
      async (which) => {
        const r = await mount(InputsHostComponent, (h) => h[which].set(true), true);
        expect(r.editor().isEditable).toBe(false);
        expect(r.surface().getAttribute('contenteditable')).toBe('false');
        expect(r.el.querySelector('.hk-editor')!.classList).toContain('opacity-60');
      },
    );

    // Regression: the editable effect used to check the (not yet created) instance before reading any signal,
    // so it tracked nothing and never re-ran.
    it.each<['disabled' | 'readonly']>([['disabled'], ['readonly']])(
      'toggling the %s input after init toggles editability',
      async (which) => {
        const r = await mount(InputsHostComponent, () => undefined, true);
        r.host[which].set(true);
        await r.settle();
        expect(r.editor().isEditable).toBe(false);
        expect(r.surface().getAttribute('contenteditable')).toBe('false');

        r.host[which].set(false);
        await r.settle();
        expect(r.editor().isEditable).toBe(true);
      },
    );
  });

  describe('validation', () => {
    it('reports minlength / maxlength on the trimmed plain text, ignoring an empty value for minlength', async () => {
      const r = await render((h) => {
        h.minLength.set(5);
        h.maxLength.set(8);
      });
      expect(r.host.control.errors).toBeNull();

      r.host.control.setValue('<p>abc</p>');
      expect(r.host.control.errors).toEqual({ minlength: { requiredLength: 5, actualLength: 3 } });

      r.host.control.setValue('<p><strong>abcdef</strong></p>');
      expect(r.host.control.errors).toBeNull();

      r.host.control.setValue('<p>abcdefghij</p>');
      expect(r.host.control.errors).toEqual({ maxlength: { requiredLength: 8, actualLength: 10 } });
    });
  });

  describe('toolbar', () => {
    it.each<[EditorToolbarConfig, string[]]>([
      ['none', []],
      ['minimal', ['Bold', 'Italic', 'Underline', 'Link']],
      ['basic', ['Bold', 'Italic', 'Underline', 'Strikethrough', 'Bullet list', 'Ordered list', 'Link', 'Undo', 'Redo']],
      [
        ['heading2', 'divider', 'codeBlock'],
        ['Heading 2', 'Code block'],
      ],
    ])('renders the %j toolbar as named buttons inside a labelled toolbar', async (toolbar, labels) => {
      const { el } = await render((h) => h.toolbar.set(toolbar));
      expect(el.querySelector('[role="toolbar"]')?.getAttribute('aria-label')).toBe('Formatting');
      expect(toolbarLabels(el)).toEqual(labels);
    });

    // Regression: TipTap dispatches no transaction on mount, and the toolbar checks only re-ran on `tick`, so every
    // button stayed disabled until the first focus or edit — a keyboard user tabbing into the toolbar first skipped it.
    it('the toolbar is usable as soon as the editor is ready (before any focus or edit)', async () => {
      const r = await render(() => undefined, false);
      expect(toolbarButton(r.el, 'Bold').disabled).toBe(false);
    });

    it('Bold toggles the mark on the selection, reflects aria-pressed and announces the state', async () => {
      const r = await render((h) => h.control.setValue('<p>hello</p>'));
      r.editor().commands.selectAll();

      toolbarButton(r.el, 'Bold').click();
      await r.settle();
      expect(r.host.control.value).toBe('<p><strong>hello</strong></p>');
      expect(toolbarButton(r.el, 'Bold').getAttribute('aria-pressed')).toBe('true');
      expect(toolbarButton(r.el, 'Bold').classList).toContain('btn-active');
      expect(r.cmp.liveAnnouncement()).toBe('Bold on');

      toolbarButton(r.el, 'Bold').click();
      await r.settle();
      expect(r.host.control.value).toBe('<p>hello</p>');
      expect(toolbarButton(r.el, 'Bold').hasAttribute('aria-pressed')).toBe(false);
      expect(r.cmp.liveAnnouncement()).toBe('Bold off');
    });

    it('re-announces an identical message by clearing the live region and setting it again 50ms later', async () => {
      const r = await render((h) => {
        h.toolbar.set('full');
        h.control.setValue('<p>hi</p>');
      });
      r.editor().commands.setTextSelection(3);
      vi.useFakeTimers();
      try {
        toolbarButton(r.el, 'Divider').click();
        expect(r.cmp.liveAnnouncement()).toBe('Divider inserted');
        toolbarButton(r.el, 'Divider').click();
        expect(r.cmp.liveAnnouncement()).toBe('');
        vi.advanceTimersByTime(50);
        expect(r.cmp.liveAnnouncement()).toBe('Divider inserted');
      } finally {
        vi.useRealTimers();
      }
    });

    it.each<[string, string, string]>([
      ['Italic', '<p><em>hi</em></p>', 'Italic on'],
      ['Underline', '<p><u>hi</u></p>', 'Underline on'],
      ['Strikethrough', '<p><s>hi</s></p>', 'Strikethrough on'],
      ['Inline code', '<p><code>hi</code></p>', 'Inline code on'],
      ['Heading 1', '<h1>hi</h1><p></p>', 'Heading 1 on'],
      ['Heading 3', '<h3>hi</h3><p></p>', 'Heading 3 on'],
      ['Bullet list', '<ul><li><p>hi</p></li></ul><p></p>', 'Bullet list on'],
      ['Ordered list', '<ol><li><p>hi</p></li></ol><p></p>', 'Ordered list on'],
      ['Blockquote', '<blockquote><p>hi</p></blockquote><p></p>', 'Blockquote on'],
      ['Code block', '<pre><code>hi</code></pre><p></p>', 'Code block on'],
    ])("%s runs its command on the selection (block nodes get StarterKit's trailing paragraph)", async (label, html, announcement) => {
      const r = await render((h) => {
        h.toolbar.set('full');
        h.control.setValue('<p>hi</p>');
      });
      r.editor().commands.setTextSelection({ from: 1, to: 3 });
      toolbarButton(r.el, label).click();
      expect(r.host.control.value).toBe(html);
      expect(r.cmp.liveAnnouncement()).toBe(announcement);
    });

    it('Divider inserts a horizontal rule and announces it', async () => {
      const r = await render((h) => {
        h.toolbar.set('full');
        h.control.setValue('<p>hi</p>');
      });
      r.editor().commands.setTextSelection(3);
      toolbarButton(r.el, 'Divider').click();
      expect(r.host.control.value).toContain('<hr>');
      expect(r.cmp.liveAnnouncement()).toBe('Divider inserted');
    });

    it('Undo is disabled with no history, then reverts the last edit; Redo re-applies it', async () => {
      const r = await render();
      expect(toolbarButton(r.el, 'Undo').disabled).toBe(true);
      expect(toolbarButton(r.el, 'Redo').disabled).toBe(true);

      r.editor().commands.insertContent('typed');
      await r.settle();
      expect(toolbarButton(r.el, 'Undo').disabled).toBe(false);

      toolbarButton(r.el, 'Undo').click();
      await r.settle();
      expect(r.editor().getText()).toBe('');
      expect(r.cmp.liveAnnouncement()).toBe('Undid');
      expect(toolbarButton(r.el, 'Redo').disabled).toBe(false);

      toolbarButton(r.el, 'Redo').click();
      expect(r.editor().getText()).toBe('typed');
      expect(r.cmp.liveAnnouncement()).toBe('Redid');
    });

    it('Link opens the URL prompt and applies the trimmed URL with safe rel attributes; an empty URL removes it', async () => {
      const r = await render((h) => h.control.setValue('<p>site</p>'));
      r.editor().commands.selectAll();

      toolbarButton(r.el, 'Link').click();
      await r.settle();
      const dialog = r.el.querySelector('dialog[aria-modal="true"]');
      expect(dialog?.querySelector('#hk-text-prompt-title')?.textContent).toBe('Link URL');
      expect(dialog?.getAttribute('aria-labelledby')).toBe('hk-text-prompt-title');

      const input = dialog!.querySelector<HTMLInputElement>('input')!;
      input.value = '  https://example.com  ';
      input.dispatchEvent(new Event('input'));
      [...dialog!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'OK')!.click();
      await r.settle();
      await vi.waitFor(() => expect(r.host.control.value).toContain('href="https://example.com"'));
      expect(r.host.control.value).toContain('rel="noopener noreferrer nofollow"');
      expect(r.el.querySelector('dialog')).toBeNull();

      // Re-opening pre-fills the current href; confirming an empty URL (Enter) removes the link.
      r.editor().commands.selectAll();
      toolbarButton(r.el, 'Link').click();
      await r.settle();
      const input2 = r.el.querySelector<HTMLInputElement>('dialog input')!;
      expect(input2.value).toBe('https://example.com');
      input2.value = '';
      input2.dispatchEvent(new Event('input'));
      key(input2, 'Enter');
      await r.settle();
      await vi.waitFor(() => expect(r.host.control.value).toBe('<p>site</p>'));
    });

    it('cancelling the link prompt (Escape) leaves the document unchanged', async () => {
      const r = await render((h) => h.control.setValue('<p>site</p>'));
      r.editor().commands.selectAll();
      toolbarButton(r.el, 'Link').click();
      await r.settle();
      key(r.el.querySelector<HTMLInputElement>('dialog input')!, 'Escape');
      await r.settle();
      expect(r.el.querySelector('dialog')).toBeNull();
      expect(r.host.control.value).toBe('<p>site</p>');
    });
  });

  describe('slash commands', () => {
    it('are off by default: typing "/" opens nothing', async () => {
      const r = await render();
      r.editor().commands.insertContent('/');
      await r.settle();
      expect(r.cmp.slashOpen()).toBe(false);
      expect(r.el.querySelector('hk-editor-slash-menu')).toBeNull();
    });

    it('"/" opens the built-in listbox, filters by query and commits the active item with Enter', async () => {
      const r = await render((h) => h.slashCommands.set(true));
      await typeSlash(r, '/');

      const menu = r.el.querySelector('hk-editor-slash-menu');
      expect(menu?.getAttribute('role')).toBe('listbox');
      expect(menu?.getAttribute('aria-label')).toBe('Slash commands');
      expect(r.cmp.slashActiveId()).toBe('heading-1');
      expect(menu!.querySelector('[aria-selected="true"]')?.id).toBe('hk-slash-opt-heading-1');

      r.editor().commands.insertContent('h2');
      await vi.waitFor(() => expect(r.cmp.slashItems().map((i) => i.id)).toEqual(['heading-2']));
      await r.settle();
      expect(r.el.querySelectorAll('hk-editor-slash-menu [role="option"]')).toHaveLength(1);

      key(r.surface(), 'Enter');
      await r.settle();
      expect(r.host.control.value).toBe('<h2></h2><p></p>');
      expect(r.cmp.slashOpen()).toBe(false);
    });

    it('a custom list replaces the built-ins; arrows wrap and clicking an option commits it', async () => {
      const action = vi.fn(({ editor, range }: { editor: Editor; range: { from: number; to: number } }) => {
        editor.chain().deleteRange(range).insertContent('signed').run();
      });
      const r = await render((h) =>
        h.slashCommands.set([
          { id: 'sig', label: 'Signature', action },
          { id: 'date', label: 'Date', action: () => undefined },
        ]),
      );
      await typeSlash(r, '/');
      expect(r.cmp.slashItems().map((i) => i.id)).toEqual(['sig', 'date']);

      key(r.surface(), 'ArrowDown');
      expect(r.cmp.slashActiveId()).toBe('date');
      key(r.surface(), 'ArrowDown');
      expect(r.cmp.slashActiveId()).toBe('sig');
      key(r.surface(), 'ArrowUp');
      expect(r.cmp.slashActiveId()).toBe('date');

      await r.settle();
      r.el.querySelector<HTMLButtonElement>('#hk-slash-opt-sig')!.click();
      expect(action).toHaveBeenCalledTimes(1);
      expect(r.host.control.value).toBe('<p>signed</p>');
    });

    it('Escape closes the popup without running a command', async () => {
      const r = await render((h) => h.slashCommands.set(true));
      await typeSlash(r, '/');
      key(r.surface(), 'Escape');
      await r.settle();
      expect(r.cmp.slashOpen()).toBe(false);
      expect(r.el.querySelector('hk-editor-slash-menu')).toBeNull();
      expect(r.host.control.value).toBe('<p>/</p>');
    });
  });
});
