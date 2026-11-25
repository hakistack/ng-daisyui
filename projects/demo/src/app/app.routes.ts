import { Type } from '@angular/core';
import { Routes } from '@angular/router';

type Loader = () => Promise<Type<unknown>>;

/**
 * A component page: `/x` opens the docs overview, `/x/:feature` opens a live
 * example tab. Both render the same demo component (the demo-page frame
 * decides which tab to show from the URL).
 */
function componentPage(path: string, load: Loader): Routes {
  return [
    { path, loadComponent: load },
    { path: `${path}/:feature`, loadComponent: load },
  ];
}

const article: Loader = () => import('@shared-demos/platform/pages/article-page.component').then((m) => m.ArticlePageComponent);
const api: Loader = () => import('@shared-demos/platform/pages/api-reference.component').then((m) => m.ApiReferenceComponent);

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'overview' },

  // Hakistack overview (all products)
  { path: 'overview', loadComponent: article },

  // Getting started (long-form articles; the old hand-built pages remain only in the v4 demo)
  { path: 'getting-started', loadComponent: article },
  { path: 'installation', loadComponent: article },
  { path: 'key-patterns', loadComponent: article },

  // Foundations
  { path: 'foundations/:slug', loadComponent: article },
  // Full Lucide set registered on this lazy route only (see icons.routes.ts).
  { path: 'icons', loadChildren: () => import('./icons.routes').then((m) => m.ICONS_ROUTES) },
  ...componentPage('motion', () => import('@shared-demos/demos/motion-demo.component').then((m) => m.MotionDemoComponent)),

  // Components — forms & inputs
  ...componentPage('forms', () => import('@shared-demos/demos/forms-demo.component').then((m) => m.FormsDemoComponent)),
  ...componentPage('wizard', () => import('@shared-demos/demos/wizard-demo.component').then((m) => m.WizardDemoComponent)),
  ...componentPage('input', () => import('@shared-demos/demos/input-demo.component').then((m) => m.InputDemoComponent)),
  ...componentPage('select', () => import('@shared-demos/demos/select-demo.component').then((m) => m.SelectDemoComponent)),
  ...componentPage('datepicker', () => import('@shared-demos/demos/datepicker-demo.component').then((m) => m.DatepickerDemoComponent)),
  ...componentPage('timepicker', () => import('@shared-demos/demos/timepicker-demo.component').then((m) => m.TimepickerDemoComponent)),
  ...componentPage('editor', () => import('@shared-demos/demos/editor-demo.component').then((m) => m.EditorDemoComponent)),

  // Components — data display
  ...componentPage('table', () => import('@shared-demos/demos/table-demo.component').then((m) => m.TableDemoComponent)),
  ...componentPage('datagrid', () => import('@shared-demos/demos/datagrid-demo.component').then((m) => m.DataGridDemoComponent)),
  ...componentPage('tree-table', () => import('@shared-demos/demos/tree-table-demo.component').then((m) => m.TreeTableDemoComponent)),
  ...componentPage('tree', () => import('@shared-demos/demos/tree-demo.component').then((m) => m.TreeDemoComponent)),
  ...componentPage('virtual-scroller', () =>
    import('@shared-demos/demos/virtual-scroller-demo.component').then((m) => m.VirtualScrollerDemoComponent),
  ),

  // Components — navigation
  ...componentPage('menu', () => import('@shared-demos/demos/menu-demo.component').then((m) => m.MenuDemoComponent)),
  ...componentPage('app-shell', () => import('@shared-demos/demos/app-shell-demo.component').then((m) => m.AppShellDemoComponent)),
  {
    path: 'breadcrumbs',
    data: { breadcrumb: 'Breadcrumbs' },
    loadComponent: () => import('@shared-demos/demos/breadcrumbs-demo.component').then((m) => m.BreadcrumbsDemoComponent),
  },
  {
    path: 'breadcrumbs/:feature',
    data: { breadcrumb: 'Breadcrumbs' },
    loadComponent: () => import('@shared-demos/demos/breadcrumbs-demo.component').then((m) => m.BreadcrumbsDemoComponent),
  },
  ...componentPage('tabs', () => import('@shared-demos/demos/tabs-demo.component').then((m) => m.TabsDemoComponent)),
  ...componentPage('command-palette', () =>
    import('@shared-demos/demos/command-palette-demo.component').then((m) => m.CommandPaletteDemoComponent),
  ),

  // Components — feedback
  ...componentPage('toast', () => import('@shared-demos/demos/toast-demo.component').then((m) => m.ToastDemoComponent)),
  ...componentPage('notification', () =>
    import('@shared-demos/demos/notification-demo.component').then((m) => m.NotificationDemoComponent),
  ),
  ...componentPage('alert', () => import('@shared-demos/demos/alert-demo.component').then((m) => m.AlertDemoComponent)),
  ...componentPage('dialog', () => import('@shared-demos/demos/dialog-demo.component').then((m) => m.DialogDemoComponent)),

  // Components — editors & documents
  ...componentPage('pdf-viewer', () => import('@shared-demos/demos/pdf-viewer-demo.component').then((m) => m.PdfViewerDemoComponent)),
  ...componentPage('document-viewer', () =>
    import('@shared-demos/demos/document-viewer-demo.component').then((m) => m.DocumentViewerDemoComponent),
  ),
  ...componentPage('document-editor', () =>
    import('@shared-demos/demos/document-editor-demo.component').then((m) => m.DocumentEditorDemoComponent),
  ),

  // Features & systems, guides, architecture, contributing (long-form articles)
  { path: 'systems/:slug', loadComponent: article },
  { path: 'guides/:slug', loadComponent: article },
  { path: 'architecture/:slug', loadComponent: article },
  { path: 'contributing', loadComponent: article },
  // Rendered from the repository's Markdown (CHANGELOG.md / MIGRATION.md) — no duplicated prose.
  {
    path: 'contributing/:doc',
    loadComponent: () => import('@shared-demos/platform/pages/markdown-page.component').then((m) => m.MarkdownPageComponent),
  },

  // @hakistack/i18n (long-form articles)
  { path: 'i18n', loadComponent: article },
  { path: 'i18n/:slug', loadComponent: article },

  // @hakistack/formspec + @hakistack/formspec-angular (long-form articles; the live lab registers the
  // formspec providers on its own lazy route, so nothing formspec lands in the initial bundle)
  { path: 'formspec', loadComponent: article },
  { path: 'formspec/lab', loadChildren: () => import('./formspec-lab.routes').then((m) => m.FORMSPEC_LAB_ROUTES) },
  { path: 'formspec/:slug', loadComponent: article },

  // API reference (generated). Symbol names are unique per product, so each product has its own namespace
  // (formspec's covers @hakistack/formspec and @hakistack/formspec-angular); these routes come first so
  // `/api/i18n` is not read as an ng-daisyui symbol called "i18n".
  { path: 'api/i18n', loadComponent: api, data: { pkg: 'i18n' } },
  { path: 'api/i18n/:name', loadComponent: api, data: { pkg: 'i18n' } },
  { path: 'api/formspec', loadComponent: api, data: { pkg: 'formspec' } },
  { path: 'api/formspec/:name', loadComponent: api, data: { pkg: 'formspec' } },
  { path: 'api', loadComponent: api },
  { path: 'api/:name', loadComponent: api },

  // Lab — WASM engine validation (not in the sidebar)
  {
    path: 'engine-stress',
    loadComponent: () => import('@shared-demos/demos/engine-stress-demo.component').then((m) => m.EngineStressDemoComponent),
  },

  { path: '**', loadComponent: () => import('@shared-demos/platform/pages/not-found.component').then((m) => m.NotFoundComponent) },
];
