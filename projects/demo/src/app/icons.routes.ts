import { Routes } from '@angular/router';
import { lucideLegacyIcon, provideLucideIcons, type LucideIconData } from '@lucide/angular';
import { icons } from 'lucide';

import { LUCIDE_ICON_NAMES } from './lucide-all-icon-names.generated';

/**
 * The Icons page lets visitors render any Lucide icon by name, so it registers the full set — on this lazy route only.
 *
 * The data comes from the vanilla `lucide` package (pinned to the @lucide/angular version; `docs:check` fails if
 * the sets differ), not from `import * as Lucide from '@lucide/angular'`: @lucide/angular is one 1.5 MB module also
 * imported by the initial bundle, and a namespace import disables its tree shaking, which put the whole icon set
 * into a chunk loaded on every page.
 */
const ALL_LUCIDE_ICONS: LucideIconData[] = Object.entries(LUCIDE_ICON_NAMES).map(([exportName, name]) =>
  lucideLegacyIcon(name, icons[exportName as keyof typeof icons] as unknown as LucideIconData['node']),
);

const load = () => import('@shared-demos/demos/icons-demo.component').then((m) => m.IconsDemoComponent);

export const ICONS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideLucideIcons(...ALL_LUCIDE_ICONS)],
    children: [
      { path: '', loadComponent: load },
      { path: ':feature', loadComponent: load },
    ],
  },
];
