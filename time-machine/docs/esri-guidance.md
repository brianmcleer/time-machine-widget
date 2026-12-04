# Esri guidance check

Time Machine checked against Esri's developer guidance for the Maps SDK for JavaScript, authentication and accessibility (Calcite). Experience Builder 1.22, Maps SDK for JavaScript 5.2.0 (`@arcgis/core` 5.2.0 from `client\pnpm-lock.yaml`). Widget version 1.0.2, 4 December 2026.

Experience Builder has no Esri skill of its own, so the Maps SDK guidance is applied to the map code only. jimu and jimu-ui code is left as it is.

## Maps SDK for JavaScript

| Esri's point | What the widget does | How it was checked |
|---|---|---|
| No deprecated `esri/widgets/*` | None imported. Compare uses the `arcgis-swipe` map component. | Grep of `src` (not the `.d.ts` shims). |
| Components and custom elements go in the map component, `view.ui` only without one | Date stamp in a corner slot; banner and swipe divider in the default slot, divider's `referenceElement` set to the map. `view.ui` is the fallback. | `lib/mapComponent.ts`; tests `addToMapCorner`, `addToMapManual`. Fixed in 1.0.2. |
| No `view.ui.components` tricks on 5.x | Clean stage hides the map component's corner children and restores them; `view.ui.components` only without a map component. | Test `cleanStage`. Fixed in 1.0.2. |
| Popups through the map component | Chapter popups open and close through `mapComponent.openPopup` / `closePopup`; the view's methods are the fallback. The widget never turns popups on or off. | Tests `popups go through the map component`, `showChapterFeature`. Fixed in 1.0.2. |
| Highlights through named `view.highlights` entries, no `highlightOptions` | The what changed glow adds `time-machine-<widgetId>-new` (theme primary color) and passes `{ name }` to `layerView.highlight`. Users of the entry are counted; the last one out removes it, and a foreign entry is never removed. Default highlight only on views without `highlights`. | Test `ensureHighlight`. Fixed in 1.0.2. |
| Watches through `reactiveUtils` | `reactiveUtils.watch` and `whenOnce` only; handles removed on unmount. No Accessor `.watch()`. | Grep. Met. |
| No `esri/geometry/projection`, `geometryEngine`, `__esri` types, `view.breakpoints` | None used. | Grep. Met. |
| Queries start from `layer.createQuery()` and keep `definitionExpression` | All queries start from `createQuery()`. The widget's own date clause is ANDed onto the layer's original filter (`combineWhere`). A chapter's feature clause now ANDs onto the layer filter instead of replacing it. | Existing layer engine and compare tests; new `showChapterFeature` test. Chapter clause fixed in 1.0.2. |
| Values in `where` clauses are safe | Field names pass `safeField` (plain identifiers only). Dates go in as `TIMESTAMP` or `DATE` literals built from numbers. No user text enters a clause; the chapter clause is typed by the app author in the builder. No `LIKE`. | Read of `timeMath.ts`, `layerEngine.ts`, `dateCache.ts`, `story.ts`; existing tests. Met. |
| Query by field `name`, show the `alias` | Queries use `pick.start` / `pick.end` names; the panel shows the alias. | Read of `widget.tsx`. Met. |
| Feature label order (popup title, table template, labeling, display field, object id) | Not applicable: the widget never labels single features. | Read. |
| Long work can be cancelled | Counts, activity bars, what changed ids and the date read pass an `AbortSignal`; a newer change or unmount cancels them. A cancelled date read is not stored as a failed layer. Chapter flights pass a signal that is aborted when the show ends. Range statistics are cancelled by a newer range read or unmount and never reported as a failed range. | Tests for `newSince`, `activityCounts`, `loadDateCache`, `sdkStats`. Fixed in 1.0.2. |
| Layers saved not visible | Off layers stay in the list (with an `on` flag) and the range refits when they are turned on; nothing looks broken. | Existing layer engine tests. Met. |
| Local coordinate systems | Not applicable: no projection or point building; chapter places are viewpoints read from the view. | Read. |

## Authentication

| Esri's point | What the widget does | How it was checked |
|---|---|---|
| No secret in browser code or `config.json` | None. The config holds dates, rules and look settings only. | Read of `config.json`, `config.ts`, settings. Met. |
| Protected data runs as the signed-in user, tokens not in the address | Layer queries go through the SDK; the map service field read goes through `esri/request`, which adds the portal token. The settings never fetch with a token. Beacon telemetry strips `token=` from errors and sends without credentials. | Read of `widget.tsx`, `setting.tsx`, `shared/beacon.ts`. Met. |
| Nothing made public as a workaround | Nothing shared or changed on the portal. | Read. Met. |

## Accessibility and language

| Esri's point | What the widget does | How it was checked |
|---|---|---|
| Every control has an accessible name | Icon-only buttons carry `aria-label` or `title`. | Script scan of `widget.tsx` for unnamed buttons: none. |
| Keyboard, focus, announcements | Focus rings on every control, live region for status, presenter keys, progress bar role. | Read; WCAG 2.1 AA pass in 1.0.0. Met. |
| Motion stops under `prefers-reduced-motion` | Flights, drift, banner and deck transitions check it. | Grep. Met. |
| Strings from the translation files | Map stamp, banner, toasts and errors come from `translations/default.ts` (40 languages). Only console messages are English. | Grep for hard-coded strings in `lib` and `widget.tsx`. Met. |

## Not checked

- Full `tsc -p .` against the EB 1.22 client types: run on the build machine (see the release command). The changed `lib` files were type-checked on their own, and `widget.tsx` against stand-in jimu types with no new errors.
- A run in a live Experience Builder app: to do after publishing (stamp corner, banner, Compare divider, clean stage, chapter popup, glow color).
- Clean stage hides corner tools placed in the map component's slots. Map tools that Experience Builder draws in its own layout outside the map component are not hidden.
