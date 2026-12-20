# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**ThéCol Gestion** is a business management SPA for a cold tea company (ThéCol). It manages inventory (stock/lots), production planning, timekeeping (pointage), orders (commandes), and settings. The entire UI is in French. Hosted on GitHub Pages at https://philippe-ong.github.io/Gestion/.

## Tech Stack

- Vanilla HTML5/CSS3/JavaScript (ES6+) — no frameworks, no build step, no bundler
- Data persistence: localStorage (primary), Firebase Firestore (optional cloud sync)
- External libs loaded via CDN: XLSX, JSZip, jsPDF (exports). The Firebase SDK 12.16.0 is vendored in `vendor/firebase/` (imports rewritten to relative paths) so the app starts offline. Text uses the system font stack (no web font since v14.4)

## Running Locally

No build process. Serve the root directory with any static server:

```bash
python -m http.server 8000
# or
npx http-server
```

## Checks (v15.0)

```bash
npm install          # once: ESLint, linkedom and JSZip for the tests (devDependencies)
npm run verifier     # ESLint, then the Node tests
npm test             # node --test "tests/*.test.js"
npm run test:maj     # rewrite the snapshots after an intended visible change
npm run revisions    # update ?v= and rev= of every script and stylesheet in index.html
```

`tests/outils/charger.js` loads the real application scripts (order of `index.html`) into a Node `vm` context: in-memory `localStorage`, clock frozen on 15.06.2026 (Europe/Zurich), reproducible ids, and a real DOM (linkedom) for rendering. `tests/donnees.js` is the reference data set. `regles.test.js` holds hand-checked business rules, `metier.test.js` and `pages.test.js` compare business outputs, every page and tab and the main modals with `tests/instantanes/` (a refactoring leaves them unchanged; an intended change shows up in their diff), `parcours.test.js` runs user flows (orders, delivery, invoices, production, receptions, lots, hygiene confirmation, queue conflicts, BL numbering) on an in-memory Firestore (`tests/outils/firestore.js`: documents, queries, transactions, batches, listeners, counts, server timestamps; `tests/outils/session.js` opens a signed-in session whose server already holds the data set) and compares each flow's Firestore writes, local changes, queue and messages with its snapshot; `exports.test.js` records every Excel and PDF export (`tests/outils/fichiers.js`: XLSX and jsPDF call recorders, real JSZip for the template-based workbooks), `structure.test.js` checks script order, `?v=`/`rev=` (`rev` = first 8 characters of `git hash-object`), no inline code and that every `data-click`/`data-change`/`data-input`/`data-toggle` has a handler. GitHub Actions runs lint and tests on every push and pull request (`.github/workflows/qualite.yml`) and builds Android releases on tags. Run `npm run revisions` after editing any script or `styles.css`, or the structure test fails. When a refactoring needs a new snapshot, generate it with the code of the previous version (e.g. a `git worktree` of master running `MAJ_INSTANTANES=1`), then check that the branch reproduces it unchanged. Not covered by tests: SDK loading and boot (`v11BootFirebase`), live listeners (`v11StartListener`), the V11 migration and the accounting workbook import; check exports in real Excel.

## Architecture

The entire app lives in these files:

| File | Role |
|------|------|
| `index.html` | Page shell, modal/toast containers, login screen, bottom-nav (mobile). No inline script or inline event handler: the CSP forbids them (v14.9) |
| `app-core.js` | Constants, shared helpers, units, dates, lot status, stock pool |
| `app-sync-local.js` | Firebase configuration, V11 state, offline queue, three-way merge, reserved lot numbers, id validation |
| `app-db.js` | `DB` (localStorage tables), order/BL numbering, sync status, manual Sync |
| `app-sync-envoi.js`, `app-sync.js` | V11 sync: queue flush to Firestore; snapshots, delta reads, migration, listeners, SDK loading and boot |
| `app-ui.js`, `app-dashboard.js` | Event delegation, routing, modal/toast, palette; dashboard |
| `app-jumeau-modele.js`, `app-jumeau-moteur.js`, `app-jumeau-atelier.js`, `app-jumeau.js` | 3D twin: model (`buildTwinModel`, also used by the dashboard), engine and textures, workshop scene, interface |
| `app-recherche.js`, `app-stock.js`, `app-historique.js`, `app-tracabilite.js` | Live search and suggestions; stock lots; movements history; lot trace and recall |
| `app-pointage.js`, `app-pointage-import.js` | Timekeeping; Excel import of hours |
| `app-commandes.js`, `app-commandes-livraison.js` | Orders and archives; delivery transaction and delivery modal |
| `app-livraisons.js`, `app-bl-export.js`, `app-factures.js` | Delivery notes; BL PDF/Excel export; invoices |
| `app-production.js`, `app-hygiene.js` | Production planner and journal; hygiene self-checks |
| `app-inventaire.js`, `app-inventaire-excel.js` | Inventory; accounting inventory workbook import/export |
| `app-parametres.js`, `app-sauvegardes.js` | Settings; JSON backup and restore |
| `app-compta.js`, `app-compta-saisie.js`, `app-compta-excel.js` | Accounting: data, calculations and views; entries, payments, fiscal years; workbook import/export |
| `app.js` | Global listeners, authentication, shell lock, session, service worker; loaded last |
| `tests/` | Node tests and snapshots (`npm test`), see « Checks » |
| `eslint.config.mjs` | ESLint (`npm run lint`); top-level names of `app*.js` are shared globals |
| `styles.css` | All styling, CSS variables, responsive breakpoints, login screen styles |
| `capacitor.config.json` | Capacitor config (appId: ch.thecol.gestion, webDir: www) |
| `vendor/three/` | Three.js 0.185.1 (MIT) for the 3D twin (core, OrbitControls, post-processing: EffectComposer, RenderPass, GTAOPass, OutputPass and their shaders, imports rewritten to relative paths) — third-party, copied to `www/` by `copy-web.js` |
| `vendor/fonts/` | `Carlito-Regular.ttf` (OFL, metric-compatible with Calibri) embedded by jsPDF in the delivery note PDF so it matches the Excel template; Roboto variable woff2 (latin, latin-ext; OFL, `@fontsource-variable/roboto` 5.3.1) used only by the native app (`html.app-native`, set in `app.js`) so a custom phone font cannot replace it; the web keeps the system font |
| `sw.js` | Service worker of the website only (v14.9, registered in `app.js`, not in the native app): network-first page with a 4 s fallback to cache, cache-first versioned scripts and CDN libraries, stale-while-revalidate for other site files; never intercepts Firebase |
| `scripts/copy-web.js` | Copies root files into www/ for Capacitor sync |
| `android/` `ios/` | Native scaffolds (Capacitor 8) — committed, not edited manually |
| `www/` | Generated by `npm run sync` — gitignored, never edit directly |

Keep the classic application scripts in the order listed in `index.html`. The Firebase configuration is at the top of `app-sync-local.js`; `app.js` runs last, handles session startup and ends with `window.initFirebase()`. Never add `onclick`/`oninput`/`ontoggle` attributes or inline `<script>`: use `data-click` / `data-change` / `data-input` / `data-toggle` handlers and `<form data-no-submit>` (`app-ui.js`). Include every application script in `scripts/copy-web.js` for Capacitor (the structure test checks it). Scripts are split by feature; a file that grows past ~1 900 lines is split along its sections, keeping the load order.

### Routing

After authentication and startup, `router()` in `app-ui.js` reads the URL hash and calls `navigateTo(page)`. The default route is `#jumeau` on larger screens and `#dashboard` on phones (≤ 768px, `pageParDefaut()`), and accounting is available at `#comptabilite`. `navigateTo(page)` renders the view and, when the page changes, scrolls back to the top and plays a short transition.

Mobile header (≤ 768px): one row with the menu, the page title, a magnifier (`#searchToggle`, toggles `.header--search-open` to show the global search) and the actions button. The bottom bar starts with « Accueil » (the dashboard); the 3D twin is in the « Plus » sheet. « Quitter » is hidden there; logout is the « Se déconnecter » item at the bottom of the « Plus » sheet (`#logoutBtnSheet`).

### Jumeau numérique 3D & palette (v12.0)

`renderJumeau()` shows the workshop in 3D from `buildTwinModel()` (read-only projection of the tables). Since v12.3 the scene is an architectural-model rendering of the real rooms (lab with tanks and induction plates, stock, shipping with freight lift, store and cold room for consumables, locker room for the team): cut partitions, façades whose upper part hides when the camera is outside them, procedural textures only (no image files), soft static shadows, GTAO ambient occlusion, and three quality levels (`TWIN_QUALITY_LEVELS`, menu in the twin toolbar, `thecol_filter_twin_quality`; Auto picks Économie on phones and tablets, otherwise one per GPU, and steps down — then caps the pixel ratio — when camera moves get choppy). Rendering is on demand: `twinFrame` keeps at most one frame scheduled (OrbitControls' `change` event already wakes the loop), ambient animations are capped per level (`ambient`, frozen in Économie, whose HUD also drops `backdrop-filter` via `.twin--lite`), HTML labels move only when the camera changes, and shaders compile in the background before the first frame (`twinWarmUp`). Three.js 0.185.1 is vendored in `vendor/three/` and loaded lazily with `import()`; the WebGL renderer is created once and re-attached on each visit, and in-place re-renders only rebuild the scene (`twinApplyModel`). Inspector actions reuse existing `data-click` handlers. `Ctrl/⌘+K` opens a command palette (keyboard only: the header « Actions » button was removed in v14.4, user's choice) and global shortcuts are registered by `initPaletteAndShortcuts()` (called in `bootLocal`). Save functions reachable from several pages call `renderCurrentView()` instead of a hard-coded page renderer.

### Data Layer

The `DB` object wraps localStorage with `get(key)` / `set(key, value)` methods. All keys are prefixed `thecol_`. The 15 synchronized tables are defined in `ALL_TABLES`: employees, aromes, formats, recettes, clients, lots, commandes, pointages, inventaire, livraisons, history, todos, compta_exercices, compta_ecritures, hygiene.

**Firebase Auth (v11.2).** L’authentification utilise le compte technique fixe `gestion@thecol.ch` (Email/Password). L’utilisateur saisit le mot de passe sur l’écran de verrouillage. Ce mot de passe doit rester hors du dépôt. La session est conservée dans le navigateur via `browserLocalPersistence`. `window.firebaseReady` devient `true` après authentification. La classe `body--locked` masque l’interface tant que la session est verrouillée. Voir `SPEC.md` §7 pour la configuration.

**Firebase Firestore (v11.0+).** En mode V11, l’application démarre les écouteurs Firestore et traite la file locale après authentification. Le bouton Sync permet de relancer la synchronisation. La file `thecol_v11_queue` conserve les opérations `upsert` et `delete` en attente et les données de référence nécessaires à la fusion en cas de conflit.

**Livraison transactionnelle (v11.2) :** `deliverCommandeTransaction()` exécute une transaction atomique Firestore multi-documents. L'opération exige : connexion réseau active, Firebase Auth, V11 ready, file d'attente vide pour les documents concernés. En cas d'échec, aucun document n'est modifié.

`DB.set(key, data)` rewrites the whole table: it diffs `data` against the current localStorage, so records missing from `data` are deleted and changed ones overwritten in Firestore. Since v14.9 an array returned by `DB.get` remembers the table as read (`DB_LECTURES`): if the table changed before `DB.set` / `DB.setMany` (remote snapshot, other tab, other write), only the records the caller added, changed (field merge) or removed are applied to the current table (`dbRebaser`). Arrays built otherwise (`filter`, `map`, spread) are not protected, so still re-read a table after an `await` (e.g. `confirmDialog`) before writing.

Firestore read quota (v14.8, v14.9): the project is on the free plan (50,000 reads/day, then 429 for every device). Every record write sets `updatedAt: v11Maj()` (server timestamp). At startup each table already read in full on the device listens only to `where('updatedAt', '>', cursor − 5 min)` (`thecol_v11_curseurs`, `v11CurseurUtilisable`), then compares `getCountFromServer` with the known ids (`V11._versions`) and relistens in full on a mismatch; manual Sync (`v11StartAllListeners(true, true)`), a table invalid, dirty or protected, and a full read older than 7 days read everything. Before deleting a record, write paths call `v11SignalerSuppressions(refs)` so live delta listeners see it leave their result (`v11VerifierDisparues`). Never add a separate full read before subscribing. The `online` event only flushes the queue while the 15 listeners are attached, and `createNumberedRecord` reads from the server only the tables that are not live (`V11._liveTables`).

UI filter persistence goes through `DB.getFilter(name)` / `DB.setFilter(name, value)` which prefix keys with `thecol_filter_`.

### View Pattern

Each page has a `render<Page>()` function (e.g., `renderStock()`, `renderCommandes()`) that builds HTML and writes it to the main content area. Modal dialogs use `modal.show()` / `modal.hide()`. The modal traps focus and closes on Escape. Toast notifications use `showToast()` (the container is `aria-live="polite"`). Use `confirmDialog(message, { danger })` for confirmations and `setBusy(btn, label)` for loading states — never the native `confirm()` or `alert()`.

### Helpers

Top-of-file utilities to prefer over ad-hoc patterns:
- `escapeHtml(v)` — always wrap user-controlled text in template literals (now also escapes single quotes)
- `safeColor(v)` — validate hex colour before inline `style` interpolation (fallback `#cccccc`)
- `getItems(cmd)` — null-safe `cmd.items || []` accessor
- `getActive(table)` — equivalent to `DB.get(table).filter(r => r.actif)`
- `parseHHMM(str)` — parse `"HH:MM"` to minutes-since-midnight, returns `null` if invalid
- `pageToolbar(actionsHtml, leadHtml)` — the page's only header row (v12.8): the title lives in the top bar (`#pageTitle`, set by `navigateTo`), so pages never render their own `<h1>` or a card title repeating it; tabs or a mode selector go on the left, actions on the right (primary last)
- Phone toolbars stay on one row (v14.9): a secondary action that does not fit under 768px gets `seulement-bureau` on its button and a `seulement-mobile` copy in the toolbar's « ⋯ » menu (journals are only in the menu)
- Order modal bottle grid on phones (v15.0, user's choice): under 768px `commandeMatriceHtml`'s grid fits the width (`table-layout: fixed`, no sideways scrolling) and its format row stays at the top of the modal while scrolling the arômes (container `overflow: clip`, so the global sticky `th` sticks to `.modal-body`, at `top: -14px` to cover its padding)
- `rowMenuHtml(label, itemsHtml)` — « ⋯ » menu for a row's secondary actions (v13.6: while open, its list is moved to `<body>` in `position: fixed` by `RowMenuPortail`, placed below or above the button inside the screen and above the mobile tab bar, so a scrolling table, a rounded card or a modal can no longer clip it; keyboard: first item focused, arrows, Escape, Tab back to the button); deletions go here (item `class="is-danger"`), never as a red button in a list. Red `btn-danger` is for confirmation dialogs only; in a table inside a modal use `btn-ghost btn-ghost-danger`
- `data-live-search="<filter>"` on a search input (filter declared in `LIVE_SEARCH_RENDERS`) — keeps the raw text, re-renders after a pause and never during IME composition, restores focus and caret. Since v14.7 (user's choice) it also shows suggestions under the field (`SUGGESTIONS_SOURCES` in `app-recherche.js`, one source per filter; floating list in `<body>`, arrows / Enter / click fill the field and filter); other search fields use `brancherSuggestionsChamp(champ, source, choisir)` in `app-ui.js` (e.g. the client field of the order modal)
- UI floor (v12.8): no text under 11px, no `text-transform: uppercase` (except the logo, the « LIVE » badge and the 3D twin), touch targets ≥ 40px under 768px or on coarse pointers (block at the end of `styles.css`). No helper texts (v13.3, user's choice): no grey explanatory paragraphs, notes under form fields or legends restating how the UI works — the old `stock-hint`, `twin-hint` and similar were removed everywhere. v14.0 (user's choice, « moins de commentaires inutiles type conseil »): empty states keep only their title (no advice or explanation sentence), no « Pas de pointage aujourd'hui » line, no empty to-do sentence. Data, empty-state titles, warnings, error toasts and confirmations stay
- `CONSTANTS` — central object holding production buffers (`PRODUCTION_LOSS`, `BOUCHON_MARGIN`), `CUVE_MAX_L`, `STOCK_WARN_DAYS` (seuil DLC des lots legacy sans DLV), `DLV_WARN_DAYS` (seuil « DLV proche », 7 j), `POINTAGE_OUVERT_MAX_H` (16 h : au-delà, un pointage sans départ est un départ oublié), and the workshop equipment shown by the 3D twin (`ATELIER_CUVES` = 4, `ATELIER_CASSEROLES_L` = [9, 4])

### Style « registre » (v14.4, user's choice)

Light grey page (`--bg`) with white blocks outlined by a 1px border (radius 6 px, no shadow) so elements stay clearly delimited, hairlines between rows inside a block, radii 2–6 px, no shadows except floating layers (modals, menus), statuses as coloured text (no pill badges, no coloured left border, no tinted icon discs), underlined tabs and filters (the Pointage grid keeps its original look: coloured employee avatars and tinted day cells, user's choice), system font with tabular figures, one dark olive accent (`--primary`) for actions. Colour tokens live in `:root`; component rules are in the « Style registre » section at the end of `styles.css`. Avoid reintroducing gradients, pills, emoji labels or greetings. Dashboard titles: « À régler » (priorities) and « Ventes »; no « Bonjour » heading. No « nothing to do » lines (« Rien à produire », « Rien d'urgent », « Aucune livraison sous 7 jours »): leave the space empty, and the « À régler » card is hidden when empty. Inventory stock quantities are displayed to one decimal (`invFmtNombre`, two decimals when a non-zero value would show 0); dosages in recipes, production and traceability use the full precision (`invFmtPrecis` / `invFmtQtePrecis`); computations keep `arrondiInv`. Ingredients never go below zero (user's choice): a real production (`deduireInventaireProduction(..., { plancher: true })`, also used by its preview and control) deducts at most the stock and records the excess as an `horsStock: true` line, which `annulerProduction` does not give back; simulations (shortages, forecasts) still go negative to measure the shortage, and the Inventaire shows a negative ingredient as 0 with its « manque » chip; receptions, adjustments, lot corrections and withdrawals start an ingredient still stored negative from 0 (`invStockDepart`). The Stock « Disponible à la vente » block (`stockMatrixHtml`, user's choice) is a list of bars, one per arôme × format with sellable stock, reservations or a production need (libres / réservées / à produire, length relative to the largest total, click filters the lots); every active arôme gets at least one row (empty bar and « 0 bt » without stock, or its « hors vente » formats); « hors vente » formats of an arôme that has bars fit on one line below.

### Data Schemas

Defined in `SPEC.md`. Key entities: employees, aromes, formats, recettes (recipes with ingredients-per-litre), clients, lots (stock batches with DLV/DLC dates), commandes (orders with line items), pointages (timesheets).

## Key Conventions

- IDs are generated with `generateId()` (uses `crypto.randomUUID()` when available, with a timestamp+random fallback)
- Dates formatted with Swiss French locale (`fr-CH`)
- Production (v13.2): since v14.0 (user's choice) the page has three tabs, Commandes / Manuel (plan modes) and Journal (the production journal alone, `production_vue` filter), and no figure tiles nor « À traiter » block. `buildProductionPlan()` is the single plan for the Production page, the dashboard « Production à lancer » and the 3D twin. Auto mode takes the shortfalls of `planAttributionCommandes()` for the ticked orders (unticked ones keep their reserved stock); manual mode takes typed bottles. One brassin per arôme, sorted by due date, split by `getProductionRecipients()`, placed on the workshop posts batch after batch by `planifierAtelier()`; `controlerMatieresProduction()` simulates the real inventory deduction. Validating (`finaliserProductionFormats`) can mark the orders it fully covers « produite »; `PROD-` entries carry `productionId`, `litres`, `contenants`, `ingredients`, `commandes`, which the production journal uses to undo a production (`annulerProduction`)
- Stock statuses come from `getLotStatus(lot)`, aligned on `isLotSellable`: DLV first (fallback DLC for legacy lots without DLV) — OK, DLV proche (< `DLV_WARN_DAYS`), Invendable (DLV passed, DLC valid), Expiré (DLC passed). A blocked lot (`lot.bloque`) gets an extra « Bloqué » badge. The « Sortie » button is always shown; its modal only offers the « vente » reason when `isLotSellable` is true.
- Stock available for an order is evaluated at its delivery date: `createStockPool` serves orders by ascending `dateLivraison` and consumes lots by ascending DLV, counting only lots still sellable on that date (`buildTwinModel` — jumeau 3D and dashboard « Production à lancer » —, auto production planner, « Attribuer le stock », formerly « ✓ Stock »). Since v12.6 the twin/dashboard production plan assigns cuves by the earliest delivery whose line is NOT covered by stock (not by the earliest order merely containing the arôme). « Attribuer le stock » first reserves the stock of orders already marked « produite » (not yet delivered, so still in the lots), then marks pending orders covered by the remaining stock. The Stock page (v12.7, `buildStockOverview`) applies the same rule to show free / reserved / to-produce bottles per arôme × format. Since v13.0 that rule lives in `planAttributionCommandes()` (lot-level, honours the client's `dureeVieMinJours`) and also pre-fills the delivery window; delivery supports partial delivery (remainder order `reliquatDe` / `reliquatId`) and extra bottles (`items[].enPlus`, `offert` excluded from amounts), all validated in `deliverCommandeTransaction`
- The Inventaire tab tracks consumables (consommables) and equipment (équipement) with stock alert thresholds. Since v14.7 each article has a type chosen on its card (`invTypeArticle`: ingrédient, emballage, entretien, fourniture, équipement; name-based fallback for old records), only ingredients are lot-tracked and offered in recipes, the page has type tabs (`inventaire_type`), and « Compter le stock » opens a full count page whose draft is kept per device (`inventaire_comptage`) and saved in one `DB.setMany`. The page's « ⋯ » menu imports the user's « Inventaire comptable » workbook (consumables block left, immobilisés block right; `analyserInventaireExcel`, add-only by name) and exports the same layout (`exporterInventaireComptable`); articles carry optional `refPiece` / `refAnnee` and an `ecritureId` linking a Comptabilité journal entry (chosen in the purchase-price modal). Since v12.9 ingredients are tracked by supplier lot (`item.lots`, `consommerLotsIngredient`, oldest expiry first) and each production's `PROD-` entries record the ingredient lots used, shown in Tracer / Rappel and in the ingredient's « Rappel fournisseur »
- Pointage (v13.3): hours are usually typed after work. A `pointages` record is one work range (`date` = arrival day, `heureFin` empty while running, `pause` in minutes, optional `notes`); a range whose end is before its start ends the next day and counts for the arrival day. `pointageDuree(p, now)` is the single duration rule (pause deducted, a running range counts up to now, a forgotten one counts 0) used by the page, the dashboard and the twin. `showPointageJourModal` edits all ranges of one person for one day and refuses overlaps with the day before / after (`pointageIntervalle`); it only deletes the ranges it loaded. A range open for more than `POINTAGE_OUVERT_MAX_H` is a forgotten departure (« ! » cell in the week grid and in the week ranges; dashboard priorities via `pointagesAClore`) and is no longer « en cours » for `findPointageEnCours` / `clockInEmployee`. The page has a Semaine view (person × day grid, then the week ranges in a collapsible block whose state is kept per device in `pointage_plages`; no « À traiter » block, user's choice) and a Mois view (totals, worked days, year-to-date, `exportPointagesMois` .xlsx)
- Comptabilité (v13.6): the user's Excel workbook « Comptabilité SàRL » (Swiss Buchhaltung v2.4 template) kept as is — same 68-slot chart of accounts, same double-entry journal where an entry's number is its Excel row (12-1619) and doubles as the invoice number, same balance sheet / income statement formulas (`comptaCalcul`), receivables (debit of `compteCreances`) and payables (credit of `compteDettes`) open until `regle`. Import reads the workbook by sheet name and fixed positions (add/update only); export fills `templates/compta_template.xlsx` (the blank workbook) and regenerates journal rows 12-1619 from the row-12 prototype as plain formulas — Excel rejects shared formulas that reference another sheet. Verify exports with real Excel (COM), not openpyxl
- Factures (v14.8, `app-factures.js`): a delivered BL is invoiced from its card or detail (« Facturer »). The invoice is a receivable entry of the Comptabilité journal (debit `compteCreances`, credit the chosen income account, `livraisonId`), so its number is the entry's row: the BL and the entry are saved as one journal movement (`reglement` group, `v11SaveGroup`), the server reserves the next row of the journal index at sync, and exports wait for it. An invoiced BL cannot be deleted, nor removed by cancelling or restoring its order, until the invoice is deleted (`refuserSiBLFacture`). `livraisons[].facture` keeps the frozen lines for export. `templates/facture_template.xlsx` is built from the user's « Facture » workbook (Listes sheet and client data removed): lines 16-51, sous-total 52, fees 53-60 (delivery, postal invoice, unreturned IFCO crates), total 61, print area A1:F77 (the sheet's TWINT QR in columns G-H stays in the Excel but is neither printed nor drawn in the PDF, user's choice); the PDF redraws the Excel print with jsPDF and `icons/facture-template/`. Verify Excel exports with real Excel
- Hygiène (v14.0, `app-hygiene.js`): self-checks from the user's 7 Word control sheets and hazard analysis (`HYGIENE_REGLES`: cuve contents ≥ 95 °C, bottle head ≥ 75 °C, pH ≤ 4.4, dishwasher ≥ 50 °C before / middle / end, room < 25 °C weekly, cuve and floor cleaning). « Confirmer » in the planner's atelier section (the only hygiene element on the Production page, user's choice) snapshots the plan's récipients into a `hygiene` record `type: 'production'`; the cards on `#hygiene` record `type: 'mesure'` entries, append-only (a correction is a new measure) in process order. On the cards and in the détail, measures show date and person, never the time (user's choice); the Fiches de contrôle and their Excel export do list the measurement time (`heure`), as the paper sheets did; no timer and no corrective-action text, an out-of-limit value only gets « Hors limite » and « Nouvelle mesure » (user's choice). The Hygiène page has three tabs (`hygiene_vue`): Productions (the open production's cards, no progress counter, no out-of-limit list — user's choice), Historique (confirmed productions) and Fiches de contrôle (the 7 sheets (same titles as the Word templates) with an Excel export). Since v14.7 (user's choice) each récipient shows an ID « lot number - rang » (`000123-1`): « Confirmer » reserves one lot number per arôme (`hygieneNumeroterCuves`, counted by `maxLotNumero`, given to the produced lot by `productionLotPrevu`); the server raises the `numbering-lots` counter at confirmation (renumbering numbers already taken) and gives a reserved number to its lot even below the counter (`v11NumeroReserve`), so brassins can be validated in any order; the display (`hygieneCuveIdLot`) prefers the produced lot and computes IDs for old productions

## Mobile Build (Capacitor)

The same codebase builds an Android/iOS app via Capacitor 8. `scripts/copy-web.js` copies the root web sources, including `app.js` and the `app-*.js` scripts, into `www/` for Capacitor to sync to the native projects.

- **Never edit `www/`** — it is generated by `npm run sync` and gitignored.
- **Workflow**: edit root files → `npm run sync` → `cd android && .\gradlew.bat assembleDebug` for APK.
- **Native scaffolds** (`android/`, `ios/`) are committed but not edited manually.
- See `MOBILE.md` for full build instructions (prerequisites, APK debug/release, iOS).
- The app ID is `ch.thecol.gestion` (configured in `capacitor.config.json`).
