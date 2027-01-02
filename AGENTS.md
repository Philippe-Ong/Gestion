# AGENTS.md — ThéCol Gestion

Guidance for agentic coding agents working in this repository.

## Project Overview

ThéCol Gestion is a single-page business management app for a cold tea company. The entire UI is in French. It is hosted on GitHub Pages with **no build step, no bundler, and no framework**. The application logic relies entirely on vanilla JavaScript, HTML, and CSS.

**Current Version:** v15.8

## 1. Build, Lint, and Test Commands

The web app has no build step: the browser loads the source files as they are. The checks run in Node (v22):

```bash
npm install          # devDependencies: ESLint, linkedom and JSZip (tests), Capacitor CLI
npm run verifier     # ESLint, then all tests
npm test             # node --test "tests/*.test.js"
node --test tests/regles.test.js            # one test file
node --test --test-name-pattern="pointage" "tests/*.test.js"   # tests whose name matches
npm run test:maj     # rewrite the snapshots after an intended visible change
npm run revisions    # update ?v= and rev= of the scripts and styles.css in index.html
```

**Local Development:**
To serve locally for manual testing:
```bash
npx http-server
# or
python -m http.server 8000
```

**Tests (v15.0):** `tests/outils/charger.js` loads the real scripts of `index.html` in a Node `vm` context (in-memory `localStorage`, clock frozen on 15.06.2026 Europe/Zurich, reproducible ids, linkedom DOM). `tests/donnees.js` is the reference data set. `regles.test.js`: hand-checked business rules. `metier.test.js` / `pages.test.js`: snapshots (`tests/instantanes/`) of business outputs, every page and tab and the main modals — a refactoring must leave them unchanged; a wanted change is reviewed in their diff. `parcours.test.js`: user flows on an in-memory Firestore (`tests/outils/firestore.js`, `tests/outils/session.js`) — writes, local changes, queue and messages compared with snapshots. `exports.test.js`: Excel and PDF exports through recorders (`tests/outils/fichiers.js`). `structure.test.js`: script order in `scripts/copy-web.js`, `?v=` / `rev=` of `index.html`, no inline code, a handler for every `data-click` / `data-change` / `data-input` / `data-toggle`. GitHub Actions (`qualite.yml`) runs lint and tests on every push and pull request. New snapshots for a refactoring are generated with the previous version's code, then reproduced unchanged by the branch. Not covered: Firebase boot, live listeners, the V11 migration and the accounting workbook import (test them by hand); check exports in real Excel.

## 2. File Structure

| File | Role |
|------|------|
| `index.html` | Page shell, modal/toast containers, login screen. No inline script (CSP). |
| `app-core.js` | Shared utilities, stock and allocation rules. |
| `app-sync-local.js`, `app-db.js` | Firebase config, V11 state, offline queue and merge; `DB` (local tables), transactional numbering, sync status. |
| `app-sync-envoi.js`, `app-sync.js` | Firestore sync: queue flush; snapshots, delta reads, migration, listeners, boot. |
| `app-ui.js` | Routing, modal and toast helpers, shortcuts and event delegation. |
| `app-dashboard.js`, `app-jumeau-modele.js`, `app-jumeau-moteur.js`, `app-jumeau-atelier.js`, `app-jumeau.js` | Dashboard; 3D twin (model, engine, workshop scene, interface). |
| `app-recherche.js`, `app-stock.js`, `app-historique.js`, `app-tracabilite.js` | Live search; stock lots; movements history; lot trace and recall. |
| `app-pointage.js`, `app-pointage-import.js` | Time tracking; Excel import of hours. |
| `app-commandes.js`, `app-commandes-livraison.js` | Orders and archives; delivery transaction and modal. |
| `app-livraisons.js`, `app-bl-export.js`, `app-factures.js` | Delivery notes; BL PDF/Excel export; invoices. |
| `app-production.js`, `app-hygiene.js`, `app-inventaire.js`, `app-etiquettes.js`, `app-inventaire-excel.js` | Production; hygiene; inventory; labels; accounting inventory workbook. |
| `app-parametres.js`, `app-recettes-excel.js`, `app-sauvegardes.js`, `app-reinitialisation.js` | Settings; recipe workbook import/export; JSON backups, weekly copy into a PC folder and reminder; danger zone (password-protected resets). |
| `app-compta.js`, `app-compta-saisie.js`, `app-compta-excel.js` | Comptabilité: views; entries and fiscal years; workbook import/export. |
| `app.js` | Global listeners, authentication, session lifecycle and startup. Loaded last. |
| `tests/`, `eslint.config.mjs` | Node tests and snapshots; ESLint configuration. |
| `styles.css` | All styling, CSS custom properties, responsive breakpoints. |
| `SPEC.md` | Data schemas and feature specifications. |
| `app-modeles.js` | Excel templates (BL, invoice, accounting) kept in Firestore: read, device copy, import in Paramètres. Never commit a real template; `tests/modeles/` holds fictional copies. |
| `icons/bl-template/` | Pictures of the delivery note template (logo, tagline, contact, title, mountain) used by the PDF export; the signature comes from the template |
| `capacitor.config.json` | Capacitor 8 config (appId, webDir). |
| `scripts/copy-web.js` | Copies root web files into `www/` for native sync. |
| `android/` `ios/` | Native scaffolds — committed, not edited manually. |
| `www/` | Generated by `npm run sync` — **gitignored, never edit directly**. |
| `MOBILE.md` | Mobile build instructions (Android/iOS, APK, prerequisites). |
| `vendor/three/` | Three.js 0.185.1 (MIT) for the 3D digital twin — third-party, do not edit (except the rewritten imports: `three` → `./three.module.min.js` and the flattened `../shaders/`, `../math/` paths of the addons `OrbitControls.js`, `EffectComposer.js`, `RenderPass.js`, `ShaderPass.js`, `MaskPass.js`, `Pass.js`, `OutputPass.js`, `GTAOPass.js` and their shaders). Loaded via dynamic `import()` from `app-jumeau-moteur.js`, copied to `www/` by `scripts/copy-web.js`. |

No other files contain application logic. A new script goes in `index.html` and `scripts/copy-web.js` at the same position (the structure test checks both); do not create new CSS files.

## 3. Architecture

### Routing
The SPA uses hash-based routing for `#jumeau` (default), `#dashboard`, `#stock`, `#historique`, `#pointage`, `#commandes`, `#livraisons`, `#production`, `#inventaire`, `#comptabilite`, `#parametres` and `#archives`.
After startup and authentication, `router()` reads the hash and calls `navigateTo(page)` in `app-ui.js`. `navigateTo(page)` updates navigation and invokes the matching `render<Page>()` function.

**Page Descriptions:**
- `jumeau` - Atelier 3D (ex-« jumeau numérique ») (accueil depuis v12.0), rendu « maquette » des vraies pièces depuis v12.3 : labo (cuves, plaques), stock, expédition, réserve et chambre froide (consommables), vestiaire (équipe) ; inspecteur avec actions directes, menu de qualité du rendu
- `dashboard` - Cockpit du jour (v12.6) : tuiles cliquables, priorités, livraisons sur 7 jours, production à lancer sur les postes de l'atelier, équipe, tâches ; puis « Chiffres & tendances » (CA ou bouteilles livrés sur 12 semaines / 12 mois, meilleurs clients, ventes par arôme). Lecture seule, réutilise `buildTwinModel()`
- `stock` - Stock (v12.7) : bandeau « À traiter », tableau arôme × format des bouteilles libres / réservées / à produire (`buildStockOverview`), lots groupés par arôme × format triés par DLV, lots hors vente à part ; historique de production, statuts DLV/DLC
- `pointage` - Pointage (v13.3) : heures saisies après coup, journée par journée (`showPointageJourModal`, plusieurs plages par jour, chevauchements refusés) ; vue Semaine (tableau personnes × jours, détail des plages) et vue Mois (total, journées, cumul annuel, export Excel, import Excel v13.4 : `lirePointagesExcel` / `planPointageImport`, ajout seul, doublons et chevauchements sautés) ; vue Année v13.4 (`buildPointageAnnee` : chiffres clés, personnes, histogrammes mois / jours / heures partagés avec le tableau de bord via `bindBarChart`, activités des notes, repères, export `exportPointagesAnnee`) ; départs oubliés « à clôturer » ; Arrivée / Départ en direct (`clockInEmployee` / `clockOutEmployee`)
- `commandes` - CRUD commandes clients avec système de statuts (en_attente, produite, livrée, annulée) ; livraison v13.0 : lots pré-remplis par la règle d'attribution commune (`planAttributionCommandes`, durée de vie minimale par client), livraison partielle avec reliquat, bouteilles en plus (⋯) facturées ou offertes, contrôle du stock avant « Marquer produite »
- `livraisons` - Gestion des Bulletins de Livraison (BL) avec export Excel et PDF (design fidèle au template depuis v11.10)
- `production` - Planificateur de production avec calcul automatique des ingrédients et gestion des cuves
- `inventaire` - Inventaire (v12.9) : « À commander » d'après le stock et les seuils (v15.6), ingrédients suivis par lot fournisseur (réception, ordre d'utilisation, rappel fournisseur), contenants, équipement
- `comptabilite` - Comptabilité (v13.6) : journal en partie double, bilan, résultat, statistiques, créances, dettes, import et export Excel
- `parametres` - Configuration employés, arômes et recettes (une seule fiche, v15.6), clients, modèles Excel, sauvegardes
- `archives` - Historique des commandes livrées avec filtres

### View Pattern
Every page has a top-level `const render<Page> = () => { ... }` arrow function that:
1. Reads data from `DB.get(key)`.
2. Builds an HTML string with template literals.
3. Writes it to `document.getElementById('content').innerHTML`.
4. Attaches event listeners **after** rendering.

### Event Delegation (v11.2)
Tous les gestionnaires d'événements dans le HTML rendu utilisent un système de délégation centralisé au niveau document :
- Les éléments portent des attributs `data-click` / `data-change` (ex. `data-click="show-commande-details"`) au lieu d'attributs `onclick`.
- Les paramètres sont passés via `data-*` séparés (ex. `data-id="..."`).
- Les gestionnaires sont enregistrés dans `CLICK_HANDLERS` et `CHANGE_HANDLERS` dans `app-ui.js`. Le jumeau complète ces tables dans `app-jumeau.js`.
- `initEventDelegation()` est appelée dans `bootLocal()`.
- Avantages : pas d'interpolation XSS dans les chaînes d'attributs JS, fonctionne sur le contenu re-rendu (modales), pas de fuites mémoire.
- Depuis la v14.9, aucun gestionnaire en ligne (`onclick`, `oninput`, `ontoggle`…) ni bloc `<script>` dans la page : la CSP interdit le code en ligne. Utiliser `data-click`, `data-change`, `data-input` (`INPUT_HANDLERS`), `data-toggle` sur un `<details>` (`TOGGLE_HANDLERS`, écoute en capture) et `<form data-no-submit>` (Entrée ne recharge pas la page). Un `dispatchEvent` destiné à ces gestionnaires doit utiliser `{ bubbles: true }`.

### UI Components
- **Modals:** `modal.show(title, bodyHtml, footerHtml)` / `modal.hide()`
- **Toasts:** `showToast(message, type)` where type is `'success'` | `'error'` | `'warning'`
- **Icons:** All SVG icons are inline `<svg>` elements (no icon library used).

## 4. Code Style & Guidelines

### JavaScript Formatting and Types
- **Classic scripts.** Keep the plain `<script src>` tags in the order specified in `index.html`, with `app.js` last. They share the same global lexical scope; the last line of `app.js` calls `window.initFirebase()`, which loads the vendored SDK and calls `configureFirebase()`. Keep the list in `scripts/copy-web.js` in sync with those tags for Capacitor.
- **Functions**: Use arrow functions for all declarations (`const fn = () => { }`).
- **Strings**: Use template literals (backticks) for all multi-line HTML strings. Maintain proper indentation.
- **Dates**: Format with Swiss French locale: `fr-CH` via `toLocaleDateString('fr-CH')`.
- **IDs.** Use `generateId()` from `app-core.js`.
- **Comments**: Keep code clean. No comments unless the user asks for them.

### Error Handling
- Wrap JSON parsing and async operations in `try/catch` blocks.
- Log errors with `console.error('Descriptive prefix:', e)`.
- Return safe defaults on failure (e.g., `return []` for data reads).
- Show user-facing errors via `showToast('message', 'error')`.

### CSS Guidelines
- **Design Tokens:** All theme values are defined in `:root` in `styles.css:1-26`. Always use CSS variables — never hard-code colors or radii.
  - Examples: `--primary`, `--primary-dark`, `--danger`, `--bg`, `--radius`, `--shadow`.
- **Class Naming:** Use **BEM-like flat naming** (no nested BEM). Examples: `.btn`, `.btn-primary`, `.card`, `.card-header`.
- **Utility Classes:** Use provided utility classes in `styles.css` (e.g., `.flex`, `.flex-between`, `.gap-2`, `.text-center`, `.mt-4`).
- **Responsive Design:** Place responsive overrides inside existing `@media` blocks (tablet: `1024px`, mobile: `768px`) at the bottom of `styles.css`.

## 5. Data Layer

### localStorage (Main Database)
The `DB` object wraps `localStorage`. All keys are prefixed `thecol_` (e.g., `thecol_employees`, `thecol_commandes`).
- **Read:** `DB.get('lots')` — returns parsed array, defaults to `[]` on error.
- **Write:** `DB.set('lots', data)` — serializes to JSON, auto-syncs to Firebase if connected.
- **Whole-table writes:** `DB.set` diffs `data` against the current localStorage — every record missing from `data` is deleted and every changed record is overwritten in Firestore, with no conflict raised if a remote snapshot arrived in between. Never keep a table array across an `await` (e.g. `await confirmDialog(...)`): re-read it with `DB.get` after the wait, then write.

### Firebase (Optional Cloud Sync) — v11.0 (Auth v11.2)

The top of `app-sync-local.js` holds the Firebase configuration (`firebaseConfig`, `FIREBASE_AUTH_EMAIL`). In V11, the app starts Firestore listeners and flushes queued writes after authentication. The Sync button triggers a manual refresh.
**Depuis v11.2, l'accès à Firebase exige une authentification Email/Password.** Voir `SPEC.md` §7 pour les détails.

#### Legacy path (pre-migration)
- **Sync to Firebase:** `DB.syncToFirebase(key, data)` — writes to `data/<table>` (single doc with full array)
- **Load from Firebase:** `DB.loadFromFirebase(showNotification, skipTables)` — reads all `data/*` docs
- **Dirty tracking:** `markDirty(key)` / `unmarkDirty(key)` / `getDirtyTables()` — tables changed while offline

#### V11 collaborative path (after migration)
- **Per-record storage:** `tables/<table>/records/<recordId>` — one Firestore doc per application record
- **Offline queue:** `v11GetQueue()` / `v11SetQueue()` — localStorage queue at key `thecol_v11_queue`
- **Differential writes:** `DB.set()` computes diffs with previous state and enqueues per-record upsert/delete operations, each carrying a `base` (last known server state) for three-way merge
- **Queue flush:** `v11FlushQueue()` relit la fiche dans une transaction Firestore et fusionne les modifications portant sur des champs différents. Pour un champ modifié différemment des deux côtés, la fiche serveur et la saisie locale sont conservées. Depuis Paramètres, choisir une version pour chaque champ en conflit sur l’appareil qui a détecté le conflit. Une suppression locale est annulée si la fiche a changé à distance depuis `base`.
- **Real-time listeners:** `v11StartAllListeners()` / `v11StopAllListeners()` — `onSnapshot` per table, debounced re-render at 300 ms
- **Journal des modifications:** `auditJournals/{scope}/records/{id}` contient les traces de pointage et de stock. Les transactions ajoutent les états avant et après avec `v11EcrireTracesAudit`. Le journal se consulte par pages sur le serveur, en dehors de `ALL_TABLES`. Les règles Firestore autorisent la lecture et la création au compte technique.
- **Migration:** `v11RunMigration()` — one-shot migration from `data/<table>` to `tables/<table>/records/<recordId>`, guarded by `syncMeta/migrationLock` (30 s expiry)
- **Config constants:** `V11` object in `app-sync-local.js` — see `V11.TABLES_COLLECTION`, `V11.RECORDS_SUBCOLLECTION`, `V11.SYNC_META_COLLECTION`, etc.
- **Force sync:** `window.forceFirebaseSync()` — in V11 mode, flushes queue, reloads records, restarts listeners
- **Debug:** `window.v11Debug` exposes `getQueue()`, `flushQueue()`, `mergeOp()`, `runMigration()`, `status()`

#### Authentification Firebase (v11.2)

L'application utilise Firebase Auth avec la méthode **Email/Password** et un compte technique fixe `gestion@thecol.ch` :
- L'email est défini comme constante dans `index.html` (`FIREBASE_AUTH_EMAIL`), jamais affiché dans l'UI.
- Le mot de passe est saisi par l'utilisateur via l'écran de verrouillage — **jamais stocké dans le dépôt**.
- La session est conservée dans le navigateur via `browserLocalPersistence`.
- `window.firebaseReady` ne devient `true` qu'après une session active.
- Le shell est verrouillé par la classe CSS `body--locked` tant que l'utilisateur n'est pas connecté.
- Fonctions exposées : `window.firebaseAuth.signIn(password)`, `window.firebaseAuth.signOut()`.
- Bouton Déconnexion : en-tête + Paramètres > Compte.

**Procédure de configuration manuelle** (console Firebase — voir détails complets dans `SPEC.md` §7) :
1. Activer Email/Password dans Authentication > Sign-in method.
2. Créer l'utilisateur `gestion@thecol.ch` avec un mot de passe fort.
3. Récupérer l'UID depuis la liste des utilisateurs.
4. Publier des règles Firestore limitées à cet UID (ne pas inventer l'UID — utiliser le placeholder `UID_DU_COMPTE_TECHNIQUE`).

#### Firestore rules — authentification Email/Password

Les règles Firestore doivent être mises à jour manuellement dans la console Firebase — ce dépôt ne les déploie pas :

```firestore
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // V11 per-record storage
    match /tables/{table}/records/{record} {
      allow read, write: if request.auth != null
        && request.auth.uid == 'UID_DU_COMPTE_TECHNIQUE';
    }
    // Migration lock + schema status
    match /syncMeta/{document} {
      allow read, write: if request.auth != null
        && request.auth.uid == 'UID_DU_COMPTE_TECHNIQUE';
    }
    // Legacy — nécessaire temporairement PENDANT la migration
    // À SUPPRIMER après migration de toutes les tables
    match /data/{table} {
      allow read, write: if request.auth != null
        && request.auth.uid == 'UID_DU_COMPTE_TECHNIQUE';
    }
  }
}
```

⚠️ **Configuration manuelle indispensable** : sans ces étapes, la connexion échouera ou les règles resteront ouvertes.

### Unit System
Standardized unit handling for ingredients and inventory:
- **Canonical units:** `g`, `kg`, `mL`, `L`, `pcs`, `m`, `caisse(s)`
- **Normalization:** `normalizeUnit(unit)` — converts aliases to canonical form
- **Conversion:** `convertQuantity(qty, fromUnit, toUnit)` — handles mass/volume conversions
- **Validation:** `isValidUnit(unit)` — ensures unit is in canonical list

## 6. Feature Systems

### Inventory Management (`#inventaire`)
Dual-category inventory system:
- **Consommables:** Raw materials, ingredients, packaging (bottles, capsules, labels)
- **Équipement:** Tools and devices with tracking
- **To order (v15.6, user's choice: no consumption forecast in the Inventaire):** an item is « à commander » when its current usable stock is under its threshold (`invACommander(item)`, `invSeuil`, rounded up); an item without threshold is never listed
- **Ingredient lots (v12.9):** ingredients (not containers, not water) carry `lots[]` with the supplier lot number; production consumes them oldest-expiry first and records them on its `PROD-` entries (`ingredients`, `productionId`) — see SPEC « Traçabilité amont »
- **Adjust:** Réception / Recomptage / Sortie dialog for containers and equipment; ingredients are adjusted lot by lot. Rendering never writes (empty inventory → explicit « Créer les articles de base » button)
- **Recipe names (v15.6):** `showRecettesNomsModal()` / `saveRecettesNoms()` rename the recipes' ingredients to the inventory article names (suggestion by `articlePourIngredient`), or add a missing article on choice

### Bulletins de Livraison (BL) (`#livraisons`)
Delivery note generation and export:
- **Generation:** `generateBL(commandeId)` — creates BL from delivered order
- **Arome resolution:** `getAromeBLName()` — resolves any configured aroma (active or inactive) via `DB.get('aromes')` instead of a static mapping
- **Excel export:** `exportBLExcel(livraisonId)` — fills the BL template (`ouvrirModele('bl')`) with data. Excel rejects the whole workbook for a single format slip, so: new cells go in column order (`cellAt`), text passes through `xmlSafeText`, new shared strings are appended and those no cell uses are dropped at the end (`finirChaines`), the date in F5 is an Excel serial (`excelDateSerial`), and D57:F59 (the mountain picture placed in the cell, `vm="1"`, fallback value `#VALUE!`) must never be cleared. With more than 24 lines the footer, merges, table range and footer drawings shift together (`shiftRef`); the table filter is rewritten to `QTT ≠ 0`, the rule used to hide empty rows. A4 printing: print area `A1:F<last row>` (the title picture overhangs column G by 1 mm and used to add a blank page), centred horizontally; up to 24 items the sheet is fitted to one page; beyond, 100 % scale with the manual row breaks of `paginerBL` and row 14 repeated as print title. Long texts never clip: recipient rows are merged C:F and shrunk, long aromas wrap in a taller row, the billing address shrinks then wraps, and the opaque « À » picture sits on row 6, above the name.
- **PDF export:** `exportBLPDF(livraisonId)` — real `.pdf` file via **jsPDF 3.0.3** (cdnjs, SRI), drawn as vectors at the Excel template's printed positions (`BL_LAYOUT`). Items, line wraps and pages come from `prepareBLExport()` / `paginerBL()`, shared with the Excel export: change both together and compare them with real Excel. Helvetica at 90 % matches Calibri's apparent width. If jsPDF is not loaded (offline), an error toast is shown and nothing is generated.
- **Dynamic row filling:** sorts items alphabetically and fills rows starting at line 15; inserts extra rows if needed and shifts the footer (facturation, IFCO, signature) accordingly — no longer relies on a static `ROW_MAP`
- **Facturation du BL:** the Préparer BL modal offers E-mail / Poste (+ 1 CHF) / Autre (`BL_FACTURATION_MODES`, click the active one again to clear) and the « À » line (`facturationDestinataire`). Initial values come from the BL itself, else from the client's latest BL with a mode (`blFacturationInitiale`); picking E-mail pre-fills the first e-mail found in the client's `email`/`coord`, Autre pre-fills « sur place à la livraison ». Both exports tick the box and print the « À » line (Excel E51, PDF white patch over the raster text); without a mode the template text stays. The BL date is printed as JJ.MM.AAAA in both exports (`blDateCH`; Excel F5 gets a cloned style with format `dd\.mm\.yyyy`).
- **Export dispatch (v11.9):** `exportPreparedBL(livraisonId, format)` is called with `'excel'` or `'pdf'` from the Préparer BL modal buttons (`data-click="export-bl-excel"` / `data-click="export-bl-pdf"`). Both save preparation data via `saveBLPreparation()` before exporting.
- **Transactional delivery (v11.2) :** `deliverCommandeTransaction(commandeId, allocations)` exécute une transaction atomique Firestore multi-documents (commande + lots). Exige : connexion réseau (`navigator.onLine`), Firebase Auth, V11 ready, file d'attente vide pour les documents ciblés. En cas d'échec, aucun document n'est modifié.
- **Guards :** livraison impossible sans connexion ; anti-double-clic sur le bouton Confirmer ; validation de l'intégrité des données distantes (statut, stock, DLV/DLC) avant écriture.

### Traçabilité des bouteilles (v11.12)
- **Mouvements de lots** dans `history` via `buildLotHistoryEntry` : `PROD-`, `VENTE-`, `SORTIE-` (motif), `AJUST-` (quantité signée), `RESTAURE-` (livraison annulée avec commande/client/BL). Type : `getHistoryType`, effet stock : `getHistoryDelta`.
- **Tracer** (`show-lot-trace`, `data-id` = id du lot) → `getLotTraceData` ; **Rappel de lot** (`show-lot-rappel`, `data-num` = numLot) → `getLotRappelData`, export Excel, blocage (`lot.bloque`, exclu par `isLotSellable` et par la transaction de livraison).
- **Numéros** : `formatLotNumero` / `normLotNumero` pour les lots ; `nextLotNumero` tient compte de l'historique. Les commandes et BL sont créés par `createNumberedRecord` dans une transaction avec compteur et réservation `syncMeta` ; connexion obligatoire. Les numéros BL historiques (BL, commandes, historique) et la régénération d'une même livraison sont préservés.
- Détails et schémas : `SPEC.md` (Lots, Commandes, Livraisons, Historique, « Traçabilité des bouteilles »).

### Production Planner (`#production`)
Advanced production planning with cuve management:
- **Stock calculation:** Automatically deducts available stock from order requirements
- **Cuve system:** Distributes liters across 25L max cuves with interactive sliders
- **Ingredient calculation:** Multiplies recipe ingredients by liters per cuve
- **Dynamic adjustment:** Moving one cuve's slider redistributes volume to others
- **Production confirmation:** Validates inventory, deducts ingredients, creates lots

### Archives (`#archives`)
Separate view for delivered orders:
- **Filters:** By year and client
- **Read-only:** View details only, no modifications
- **Excel export:** `exportArchivesExcel()` — exports filtered results

## 7. Naming Conventions Summary

| Context | Convention | Example |
|---------|-----------|---------|
| JS functions | camelCase, arrow const | `const renderStock = () => {}` |
| JS variables | camelCase | `const totalBouteilles = ...` |
| CSS classes | lowercase, hyphen-separated | `.btn-primary`, `.stat-card` |
| CSS variables | `--kebab-case` | `--primary-dark`, `--bg-secondary` |
| Data keys | lowercase English | `'employees'`, `'commandes'`, `'lots'` |
| Status values | French with underscores | `'en_attente'`, `'livree'`, `'annulee'` |
| UI text | French | All labels, buttons, toasts, headings |
| Page routes | Lowercase French | `#commandes`, `#pointage`, `#parametres` |

## 8. Absolute Rules (CRITICAL)

- **All UI text MUST be in French** — labels, buttons, toasts, confirmations, headings, and error messages.
- **Zero Dependencies:** Do not introduce frameworks (React, Vue), build tools (Webpack, Vite), or npm packages.
- **Never commit secrets:** Firebase config in `index.html` is public (client-side SDK); do not add server keys.
- **Preserve the data schema:** Defined in `SPEC.md` — any new fields should be added as optional properties.
- **Stock Status Logic:** `getLotStatus(lot)` — DLV first (fallback DLC for legacy lots): `ok`, `warning` (DLV < `DLV_WARN_DAYS` = 7 days; legacy: DLC < 30 days), `invendable` (DLV passed, DLC valid), `expired` (DLC passed). Production planning counts only lots still sellable on each order's delivery date (`createStockPool`). Depuis v11.2, `isLotSellable()` vérifie d'abord la **DLV** (Date Limite de Vente) avant la DLC — si la DLV est présente et expirée, le lot est invendable même si la DLC est encore valide.
- **Version and publication.** Increment the version badge in `index.html` only when adding a new feature. Keep the current version for fixes, refactors, and optimizations that add no functionality. When an application script or `styles.css` changes, update its `rev` query parameter in `index.html` independently of the release version. Commit and push each completed change to the remote branch immediately.
- **Never edit `www/`**: it is generated by `npm run sync`. Edit root files only.

## 9. Mobile Build (Capacitor)

The app is wrapped with Capacitor 8 for Android/iOS. The source stays at the root — `www/` is generated.

- **Never edit `www/`** — run `npm run sync` to regenerate it from root files.
- **Build APK**: `npm run sync && cd android && .\gradlew.bat assembleDebug`
- **app ID**: `ch.thecol.gestion` (in `capacitor.config.json`)
- See `MOBILE.md` for full instructions.
- The `ALL_TABLES` constant (15 tables) is the single source for DB.init, export, and import — never hardcode table lists.
