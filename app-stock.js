// =============================================================================
// Stock : lots par arôme × format, disponible à la vente, réservations, création,
// sortie, suppression, blocage et correction des lots.
// =============================================================================

// Sous-onglets de la section Stock (Lots / Historique)
const stockSubTabs = (active) => `
    <div class="sub-tabs" role="tablist" aria-label="Vues du stock">
        <a href="#stock" class="sub-tab ${active === 'lots' ? 'active' : ''}" role="tab" aria-selected="${active === 'lots'}">Lots</a>
        <a href="#historique" class="sub-tab ${active === 'historique' ? 'active' : ''}" role="tab" aria-selected="${active === 'historique'}">Historique</a>
    </div>`;

const boutonJournalModificationsStock = '<button type="button" class="btn btn-secondary" data-click="ouvrir-journal-audit" data-scope="stock">Journal des modifications</button>';
const actionsStockHtml = `
    ${boutonJournalModificationsStock}
    <button type="button" class="btn btn-primary" data-click="nouveau-lot">+ Lot</button>`;

// --- Stock : vue d'ensemble par arôme × format ---
// Les lots référencent l'arôme et le format par NOM : on compare les noms
// normalisés (casse, accents), comme la livraison, pour qu'un lot « hibiscus »
// compte bien dans « Hibiscus ».
const stockCellKey = (arome, format) => `${normalizeName(arome) || '?'}|${normalizeName(format) || '?'}`;

const stockSaleLimit = (lot) => {
    const t = dateOnly(lot?.dlv || lot?.dlc).getTime();
    return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};
// Premier périmé, premier sorti : DLV croissante (repli DLC), puis production
const stockFefo = (a, b) => (stockSaleLimit(a) - stockSaleLimit(b))
    || String(a.dateProduction || '').localeCompare(String(b.dateProduction || ''));

// Bouteilles vendables, réservées et à produire par arôme × format. Les commandes
// ouvertes réservent le stock par date de livraison, les « produite » d'abord
// (leurs bouteilles sont déjà dans les lots), comme « ✓ Stock » ; la part non
// couverte est « à produire ». La réservation est une prévision : à la livraison,
// on choisit toujours les lots. Les lots invendables (DLV/DLC dépassée, blocage,
// quantité invalide) sont rangés à part, « hors vente ».
const buildStockOverview = (referenceDate = new Date()) => {
    const lots = lotsAvecBlocages(DB.get('lots'));
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const today = dateOnly(referenceDate);

    const findArome = (nom) => aromes.find(a => normalizeName(a.nom) === normalizeName(nom));
    const findFormat = (nom) => formats.find(f => normalizeName(f.nom) === normalizeName(nom));
    const couleurDe = (nom) => safeColor(findArome(nom)?.couleur || DEFAULT_COULEURS[String(nom || '').toLowerCase()]);

    // Lignes (arômes) et colonnes (formats) : les actifs toujours, les autres
    // seulement s'ils portent du stock vendable ou une commande. Un nom absent
    // des Paramètres reste affiché (« inconnu ») pour ne perdre aucune bouteille.
    const rows = new Map();
    const cols = new Map();
    const addRow = (nom) => {
        const key = normalizeName(nom) || '?';
        if (rows.has(key)) return;
        const arome = findArome(nom);
        rows.set(key, {
            key,
            nom: arome?.nom || nom || '(sans arôme)',
            couleur: couleurDe(nom),
            inconnu: !arome,
            inactif: !!arome && arome.actif === false
        });
    };
    const addCol = (nom) => {
        const key = normalizeName(nom) || '?';
        if (cols.has(key)) return;
        const format = findFormat(nom);
        cols.set(key, {
            key,
            nom: format?.nom || nom || '(sans format)',
            contenanceCl: resolveFormatContenance(format?.nom || nom, formats) || Number.POSITIVE_INFINITY,
            inconnu: !format,
            inactif: !!format && format.actif === false
        });
    };
    aromes.filter(a => a.actif !== false).forEach(a => addRow(a.nom));
    formats.filter(f => f.actif !== false).forEach(f => addCol(f.nom));

    const cells = new Map();
    const cellOf = (arome, format) => {
        const key = stockCellKey(arome, format);
        if (!cells.has(key)) {
            cells.set(key, { key, vendable: 0, reserve: 0, aProduire: 0, dlvProche: 0, lots: [], horsVente: [], commandes: new Map() });
        }
        return cells.get(key);
    };

    const horsVente = [];
    const ecouler = [];
    const inconnus = [];
    lots.forEach(lot => {
        const quantite = Number(lot.quantite);
        const cell = cellOf(lot.arome, lot.format);
        if (!findArome(lot.arome) || !findFormat(lot.format)) inconnus.push(lot);
        if (!Number.isFinite(quantite) || quantite <= 0 || !isLotSellable(lot, today)) {
            cell.horsVente.push(lot);
            horsVente.push(lot);
            return;
        }
        addRow(lot.arome);
        addCol(lot.format);
        cell.vendable += quantite;
        cell.lots.push(lot);
        if (getLotStatus(lot, today) === 'warning') {
            cell.dlvProche += quantite;
            ecouler.push(lot);
        }
    });

    // Réservations : la règle d'attribution commune (planAttributionCommandes)
    const { plan, parLot } = planAttributionCommandes(today);
    plan.forEach(({ commande: cmd, client, lignes }) => {
        lignes.forEach(l => {
            addRow(l.arome.nom);
            addCol(l.format.nom);
            const cell = cellOf(l.arome.nom, l.format.nom);
            const pris = l.demande - l.manque;
            cell.reserve += pris;
            cell.aProduire += l.manque;
            if (!cell.commandes.has(cmd.id)) {
                cell.commandes.set(cmd.id, {
                    commande: cmd,
                    numero: getCommandeNumero(cmd),
                    client: client ? getClientLabel(client) : 'Client inconnu',
                    reserve: 0,
                    aProduire: 0
                });
            }
            const resa = cell.commandes.get(cmd.id);
            resa.reserve += pris;
            resa.aProduire += l.manque;
        });
    });

    cells.forEach(c => c.lots.sort(stockFefo));
    ecouler.sort(stockFefo);

    const totals = { libre: 0, reserve: 0, aProduire: 0, commandesEnManque: 0 };
    const enManque = new Set();
    cells.forEach(c => {
        totals.libre += c.vendable - c.reserve;
        totals.reserve += c.reserve;
        totals.aProduire += c.aProduire;
        c.commandes.forEach((r, id) => { if (r.aProduire > 0) enManque.add(id); });
    });
    totals.commandesEnManque = enManque.size;

    return {
        rows: [...rows.values()],
        cols: [...cols.values()].sort((a, b) => a.contenanceCl - b.contenanceCl || String(a.nom).localeCompare(String(b.nom), 'fr')),
        cells, horsVente, ecouler, inconnus, totals, couleurDe, parLot
    };
};

// Attribution prévisionnelle des lots aux commandes ouvertes (v13.0), règle unique
// de l'app (page Stock, livraison, « ✓ Stock », contrôle avant « produite ») :
// commandes « produite » d'abord, puis « en attente », par date de livraison ;
// chaque ligne prend les lots vendables à sa date de livraison et assez longs pour
// le client, la DLV la plus proche d'abord. Rien n'est réservé en base : la
// livraison propose ces lots, modifiables. `forceProduite` traite une commande en
// attente comme produite (contrôle avant « Marquer produite ») ; `lots` remplace
// les lots de la base (production simulée, v13.2).
// Renvoie plan : Map(commandeId → { commande, client, minJours, lignes:
// [{ key, item, arome, format, demande, lots: [{ lot, quantite }], manque }] })
// et parLot : Map(lotId → [{ commande, quantite }]).
const planAttributionCommandes = (referenceDate = new Date(), { forceProduite = null, lots: lotsSimules = null } = {}) => {
    const lots = lotsSimules || DB.get('lots') || [];
    const commandes = DB.get('commandes') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const clients = DB.get('clients') || [];
    const pool = createStockPool(lots, referenceDate, lot => stockCellKey(lot.arome, lot.format));
    const prioritaire = (c) => c.statut === 'produite' || c.id === forceProduite;
    const ouvertes = sortCommandesByDateLivraison(commandes.filter(c => c.statut === 'produite' || c.statut === 'en_attente'))
        .map(({ commande }) => commande);
    const plan = new Map();
    const parLot = new Map();
    [...ouvertes.filter(prioritaire), ...ouvertes.filter(c => !prioritaire(c))].forEach(cmd => {
        const client = clients.find(c => c.id === cmd.clientId) || null;
        const minJours = clientDureeVieMin(client);
        const lignes = [];
        getItems(cmd).forEach(item => {
            if (item.enPlus) return;
            const arome = aromes.find(a => a.id === item.aromeId);
            const format = resolveCommandeFormat(item, formats)?.format;
            const qty = Number(item.quantite);
            if (!arome || !format || !Number.isFinite(qty) || qty <= 0) return;
            const key = stockCellKey(arome.nom, format.nom);
            const pris = pool.takeLots(key, qty, cmd.dateLivraison, minJours);
            pris.forEach(p => {
                if (!parLot.has(p.lot.id)) parLot.set(p.lot.id, []);
                parLot.get(p.lot.id).push({ commande: cmd, quantite: p.quantite });
            });
            lignes.push({ key, item, arome, format, demande: qty, lots: pris, manque: qty - pris.reduce((s, p) => s + p.quantite, 0) });
        });
        plan.set(cmd.id, { commande: cmd, client, minJours, lignes });
    });
    return { plan, parLot };
};

// Nom affiché d'une case du tableau (repli sur le nom stocké dans ses lots)
const stockCellInfo = (ov, key) => {
    const [rowKey, colKey] = String(key).split('|');
    const cell = ov.cells.get(key);
    const exemple = cell?.lots[0] || cell?.horsVente[0];
    const row = ov.rows.find(r => r.key === rowKey);
    const col = ov.cols.find(c => c.key === colKey);
    return {
        nom: row?.nom || exemple?.arome || '?',
        formatNom: col?.nom || exemple?.format || '?',
        couleur: row?.couleur || ov.couleurDe(exemple?.arome)
    };
};

// « liv. jeu. 30.10 », « en retard (lun. 20.10) », « sans date »
const stockLivraisonLabel = (dateLivraison) => {
    const days = twinDaysUntil(dateLivraison);
    if (days === null) return 'sans date';
    const jour = dashWeekdayDay(dateOnly(dateLivraison));
    if (days < 0) return `en retard (${jour})`;
    if (days === 0) return "liv. aujourd'hui";
    if (days === 1) return 'liv. demain';
    return `liv. ${jour}`;
};

const stockLotDates = (lot) => [
    ['Prod.', lot.dateProduction], ['DLV', lot.dlv], ['DLC', lot.dlc]
].filter(([, d]) => d && isValidDateOnly(d)).map(([label, d]) => `${label} ${formatDate(d)}`).join(' · ');

// Raison pour laquelle un lot n'est pas vendable ; `court` : version de la carte sur téléphone
const lotQuantiteInvalide = (lot) => !(Number(lot.quantite) > 0);
const stockRaisonHorsVente = (lot, now, court = false) => {
    if (lotQuantiteInvalide(lot)) return court ? 'Quantité invalide' : 'Quantité invalide : corrigez-la avec « Modifier » ou supprimez le lot';
    if (lot.bloque) return `Bloqué${lot.motifBlocage && !court ? ` : ${lot.motifBlocage}` : ''}`;
    return getLotShelfLife(lot, now).text;
};
const LOT_TONS = { warning: 'alerte', invendable: 'danger', expired: 'danger' };

// Carte d'un lot sur téléphone (v15.2) ; la barre montre le temps de vente restant
const stockLotCarteHtml = (lot, couleur, now) => {
    const horsVente = lotQuantiteInvalide(lot) || lot.bloque || !isLotSellable(lot, now);
    const { status, text, bar } = getLotShelfLife(lot, now);
    const finVente = bar ? bar.sale + bar.warn : 0;
    return carteTelHtml({
        click: 'fiche-lot', id: lot.id, couleur,
        titre: `${lot.arome || '?'} ${lot.format || '?'}`,
        valeur: `${Number.isFinite(Number(lot.quantite)) ? twinFmtInt(lot.quantite) : '?'} bt`,
        sous: `#${formatLotNumero(getLotNumero(lot))}`,
        etat: horsVente ? stockRaisonHorsVente(lot, now, true) : text.replace('Vendable encore', 'encore'),
        ton: horsVente ? 'danger' : LOT_TONS[status] || 'ok',
        pct: horsVente || !(finVente > 0) ? null : Math.max(0, (finVente - bar.today) / finVente * 100)
    });
};

const commandeLienHtml = (commande) => `<button type="button" class="hist-entry-lot" data-click="show-commande-details" data-id="${escapeHtml(commande.id)}">#${escapeHtml(getCommandeNumero(commande))}</button>`;

// Fenêtre d'un lot, ouverte depuis sa carte sur téléphone (v15.2)
const showLotFiche = (lotId) => {
    const lot = (DB.get('lots') || []).find(l => String(l.id) === String(lotId));
    if (!lot) return;
    const now = new Date();
    const horsVente = lotQuantiteInvalide(lot) || lot.bloque || !isLotSellable(lot, now);
    const invalide = lotQuantiteInvalide(lot);
    const { status, text } = getLotShelfLife(lot, now);
    const reservations = horsVente ? [] : planAttributionCommandes(now).parLot.get(lot.id) || [];
    const arome = (DB.get('aromes') || []).find(a => normalizeName(a.nom) === normalizeName(lot.arome));
    const id = escapeHtml(lot.id);
    const date = (d) => (d && isValidDateOnly(d) ? escapeHtml(formatDate(d)) : '');
    const bouton = (classe, click, libelle) => `<button type="button" class="btn ${classe}" data-click="${click}" data-id="${id}">${libelle}</button>`;
    showFiche(`#${formatLotNumero(getLotNumero(lot))}`, {
        couleur: arome?.couleur,
        nom: `${lot.arome || '?'} ${lot.format || '?'}`,
        etat: horsVente ? stockRaisonHorsVente(lot, now) : text,
        ton: horsVente ? 'danger' : LOT_TONS[status] || 'ok',
        lignes: [
            ['En stock', escapeHtml(`${Number.isFinite(Number(lot.quantite)) ? twinFmtInt(lot.quantite) : '?'} bt`)],
            ...reservations.map(r => ['Réservées', `${escapeHtml(twinFmtInt(r.quantite))} bt · ${commandeLienHtml(r.commande)}`]),
            ['Production', date(lot.dateProduction)],
            ['DLV', date(lot.dlv)],
            ['DLC', date(lot.dlc)]
        ],
        actions: `
            ${bouton('btn-ghost btn-ghost-danger', 'delete-lot', 'Supprimer')}
            ${invalide ? '' : bouton('btn-secondary', 'edit-lot', 'Modifier')}
            ${bouton('btn-secondary', 'show-lot-trace', 'Tracer')}
            ${lot.bloque && !invalide ? `<button type="button" class="btn btn-secondary" data-click="show-lot-rappel" data-num="${escapeHtml(getLotNumero(lot))}">Rappel</button>` : ''}
            ${invalide ? bouton('btn-primary', 'edit-lot', 'Modifier') : bouton('btn-primary', 'sell-lot', 'Sortie')}`
    });
};

// Bouteilles à produire d'un arôme × format : les commandes qui les attendent
const showManqueFiche = (key) => {
    const ov = buildStockOverview();
    const cell = ov.cells.get(key);
    if (!cell) return;
    const { nom, formatNom, couleur } = stockCellInfo(ov, key);
    showFiche('À produire', {
        couleur, nom: `${nom} ${formatNom}`,
        etat: `${twinFmtInt(stockCellManque(cell))} bt à produire`, ton: 'danger',
        lignes: [...cell.commandes.values()].filter(r => r.aProduire > 0).map(r => [
            `${r.client} · ${stockLivraisonLabel(r.commande.dateLivraison)}`,
            `${escapeHtml(twinFmtInt(r.aProduire))} bt · ${commandeLienHtml(r.commande)}`
        ]),
        actions: '<button type="button" class="btn btn-secondary" data-click="close-modal">Fermer</button>'
    });
};
const stockCellManque = (cell) => [...cell.commandes.values()].reduce((s, r) => s + Math.max(0, r.aProduire || 0), 0);

// `reservations` : [{ commande, quantite }] de la règle d'attribution (v13.0)
const stockLotRowHtml = (lot, { couleur = '', premier = false, now = new Date(), reservations = [] } = {}) => {
    const id = escapeHtml(lot.id);
    const num = escapeHtml(formatLotNumero(getLotNumero(lot)));
    const tag = getLotStatus(lot, now) === 'warning'
        ? `<span class="badge badge-bientot">À écouler d'abord</span>`
        : premier ? '<span class="stock-tag">À sortir en premier</span>' : '';
    const prevu = reservations.length
        ? `<div class="stock-lot-resa">Prévu pour ${reservations.map(r => `<button type="button" class="hist-entry-lot" data-click="show-commande-details" data-id="${escapeHtml(r.commande.id)}">#${escapeHtml(getCommandeNumero(r.commande))}</button> ${escapeHtml(twinFmtInt(r.quantite))} bt`).join(', ')}</div>`
        : '';
    const actions = `
                <button type="button" class="btn btn-sm btn-success" data-click="sell-lot" data-id="${id}" title="Vente directe, dégustation, casse ou destruction">Sortie</button>
                ${rowMenuHtml(`lot #${formatLotNumero(getLotNumero(lot))}`, `
                    <button type="button" data-click="show-lot-trace" data-id="${id}">Tracer</button>
                    <button type="button" data-click="edit-lot" data-id="${id}">Modifier</button>
                    <button type="button" class="is-danger" data-click="delete-lot" data-id="${id}">Supprimer</button>`)}`;
    return `
        <li class="glisse">
            ${stockLotCarteHtml(lot, couleur, now)}
            <div class="stock-lot seulement-bureau">
            <div class="stock-lot-id">
                <span class="stock-lot-num">#${num}</span>
                <span class="stock-lot-qty">${escapeHtml(twinFmtInt(lot.quantite))} bt</span>
            </div>
            <div class="stock-lot-life">
                ${lotShelfLifeHtml(lot, now)}
                <div class="stock-lot-dates">${escapeHtml(stockLotDates(lot))}${tag}</div>
                ${prevu}
            </div>
            <div class="stock-lot-actions seulement-bureau">${actions}</div>
            </div>
            ${glisseActionsHtml(actions)}
        </li>`;
};

const stockHorsVenteRowHtml = (ov, lot, now) => {
    const id = escapeHtml(lot.id);
    const num = escapeHtml(formatLotNumero(getLotNumero(lot)));
    const qtyInvalide = lotQuantiteInvalide(lot);
    const raison = stockRaisonHorsVente(lot, now);
    const action = qtyInvalide
        ? `<button type="button" class="btn btn-sm btn-secondary" data-click="edit-lot" data-id="${id}">Modifier</button>`
        : lot.bloque
            ? `<button type="button" class="btn btn-sm btn-secondary" data-click="show-lot-rappel" data-num="${escapeHtml(getLotNumero(lot))}">Rappel</button>`
            : `<button type="button" class="btn btn-sm btn-secondary" data-click="sell-lot" data-id="${id}" title="Destruction, casse ou dégustation">Sortir</button>`;
    const menu = rowMenuHtml(`lot #${formatLotNumero(getLotNumero(lot))}`, `
        ${lot.bloque && !qtyInvalide ? `<button type="button" data-click="sell-lot" data-id="${id}">Sortie</button>` : ''}
        <button type="button" data-click="show-lot-trace" data-id="${id}">Tracer</button>
        ${qtyInvalide ? '' : `<button type="button" data-click="edit-lot" data-id="${id}">Modifier</button>`}
        <button type="button" class="is-danger" data-click="delete-lot" data-id="${id}">Supprimer</button>`);
    return `
        <li class="glisse">
            ${stockLotCarteHtml(lot, ov.couleurDe(lot.arome), now)}
            <div class="stock-lot is-hors-vente seulement-bureau">
            <div class="stock-lot-id">
                <span class="stock-lot-num">#${num}</span>
                <span class="stock-lot-qty">${escapeHtml(String(lot.quantite ?? '?'))} bt</span>
            </div>
            <div class="stock-lot-life">
                <div class="stock-lot-name"><span class="aroma-tile-dot" style="background:${ov.couleurDe(lot.arome)}"></span>${escapeHtml(lot.arome || '?')} <span class="stock-group-format">· ${escapeHtml(lot.format || '?')}</span></div>
                <div class="stock-lot-reason${lot.bloque && !qtyInvalide ? '' : ' is-danger'}">${escapeHtml(raison)}</div>
                <div class="stock-lot-dates">${escapeHtml(stockLotDates(lot))}</div>
            </div>
            <div class="stock-lot-actions seulement-bureau">${action}${menu}</div>
            </div>
            ${glisseActionsHtml(action + menu)}
        </li>`;
};

const stockGroupHtml = (ov, cell, lots, now) => {
    const { nom, formatNom, couleur } = stockCellInfo(ov, cell.key);
    const dateVal = (cmd) => { const t = dateOnly(cmd.dateLivraison).getTime(); return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t; };
    const resas = [...cell.commandes.values()].sort((a, b) => dateVal(a.commande) - dateVal(b.commande));
    const resasHtml = resas.map(r => `
        <button type="button" class="stock-resa" data-click="show-commande-details" data-id="${escapeHtml(r.commande.id)}">
            <span class="stock-resa-main">#${escapeHtml(r.numero)} · ${escapeHtml(r.client)} · ${escapeHtml(stockLivraisonLabel(r.commande.dateLivraison))}</span>
            ${r.reserve > 0 ? `<span class="stock-resa-qty">${escapeHtml(twinFmtInt(r.reserve))} réservées</span>` : ''}
            ${r.aProduire > 0 ? `<span class="stock-resa-qty is-danger">${escapeHtml(twinFmtInt(r.aProduire))} à produire</span>` : ''}
            <span class="badge ${r.commande.statut === 'produite' ? 'badge-produite' : 'badge-en-attente'}">${escapeHtml(getCommandeStatutLabel(r.commande.statut))}</span>
        </button>`).join('');
    const lotsHtml = lots.length === 0
        ? `<li class="stock-lot-empty">${cell.lots.length ? 'Aucun lot ne correspond aux filtres' : 'Aucun lot vendable'}</li>`
        : lots.map(lot => stockLotRowHtml(lot, { couleur, premier: cell.lots.length > 1 && cell.lots[0] === lot, now, reservations: ov.parLot?.get(lot.id) || [] })).join('');
    const manque = stockCellManque(cell);
    const manqueHtml = manque > 0 ? `<li class="seulement-mobile">${carteTelHtml({
        click: 'fiche-manque', id: cell.key, couleur, titre: `${nom} ${formatNom}`,
        valeur: `${twinFmtInt(manque)} à produire`, ton: 'danger'
    })}</li>` : '';
    return `
        <div class="stock-group stock-group--vendable${lots.length || !manque ? '' : ' is-manque'}">
            <div class="stock-group-head seulement-bureau">
                <span class="aroma-tile-dot" style="background:${couleur}"></span>
                <span class="stock-group-title">${escapeHtml(nom)} <span class="stock-group-format">· ${escapeHtml(formatNom)}</span></span>
                <span class="stock-group-meta">${escapeHtml(`${twinFmtInt(cell.vendable)} vendables · ${twinFmtInt(cell.vendable - cell.reserve)} libres`)}</span>
            </div>
            ${resasHtml ? `<div class="stock-resas seulement-bureau">${resasHtml}</div>` : ''}
            <ul class="stock-lot-list">${lotsHtml}${manqueHtml}</ul>
        </div>`;
};

// Bandeau « À traiter » : n'apparaît que s'il y a quelque chose à faire
const stockAlertsHtml = (ov) => {
    const bt = (list) => list.reduce((s, l) => s + Math.max(0, Number(l.quantite) || 0), 0);
    const items = [];
    if (ov.ecouler.length) {
        items.push({
            level: 'warning', icon: 'horloge',
            title: `À écouler d'abord · ${dashPlural(ov.ecouler.length, 'lot')}, ${twinFmtInt(bt(ov.ecouler))} bt`,
            attrs: { 'data-click': 'stock-focus', 'data-value': 'warning' }
        });
    }
    if (ov.totals.aProduire > 0) {
        const manques = [];
        ov.cells.forEach(cell => cell.commandes.forEach(r => {
            if (r.aProduire > 0) manques.push({ cell, r, days: twinDaysUntil(r.commande.dateLivraison) });
        }));
        manques.sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));
        const vus = new Set();
        const details = [];
        manques.forEach(({ cell, r }) => {
            if (vus.has(cell.key)) return;
            vus.add(cell.key);
            const { nom, formatNom } = stockCellInfo(ov, cell.key);
            details.push(`${nom} ${formatNom} (${stockLivraisonLabel(r.commande.dateLivraison)})`);
        });
        const premier = manques[0]?.days;
        items.push({
            level: premier !== null && premier !== undefined && premier <= 3 ? 'danger' : 'info', icon: 'production',
            title: `À produire · ${twinFmtInt(ov.totals.aProduire)} bt pour ${dashPlural(ov.totals.commandesEnManque, 'commande')}`,
            text: details.slice(0, 3).join(', ') + (details.length > 3 ? ` et ${details.length - 3} autre(s)` : ''),
            attrs: { 'data-click': 'stock-goto-production' }
        });
    }
    if (ov.horsVente.length) {
        const invalides = ov.horsVente.filter(l => !(Number(l.quantite) > 0)).length;
        const bloques = ov.horsVente.filter(l => l.bloque && Number(l.quantite) > 0).length;
        const perimes = ov.horsVente.length - invalides - bloques;
        items.push({
            level: 'warning', icon: 'stock',
            title: `Hors vente · ${dashPlural(ov.horsVente.length, 'lot')}, ${twinFmtInt(bt(ov.horsVente))} bt`,
            text: [
                perimes ? `${perimes} à sortir (DLV ou DLC dépassée)` : '',
                bloques ? dashPlural(bloques, 'bloqué') : '',
                invalides ? `${invalides} à quantité invalide` : ''
            ].filter(Boolean).join(' · '),
            attrs: { 'data-click': 'stock-goto-hors-vente' }
        });
    }
    if (ov.inconnus.length) {
        items.push({
            level: 'warning', icon: 'attention',
            title: `Nom inconnu · ${dashPlural(ov.inconnus.length, 'lot')}`,
            text: 'Arôme ou format absent des Paramètres : corrigez-le avec « Modifier »',
            attrs: { 'data-click': 'stock-select-cell', 'data-key': stockCellKey(ov.inconnus[0].arome, ov.inconnus[0].format), 'data-force': '1' }
        });
    }
    return dashAlertesSectionHtml(items, 'stockAlertsTitle');
};

// « Disponible à la vente » (v14.4) : une barre par arôme × format qui a du
// stock vendable, des réservations ou un besoin de production (libres,
// réservées, à produire), longueur relative au plus gros total. Chaque arôme
// actif a au moins une ligne (barre vide sans stock vendable) ; les formats
// seulement hors vente d'un arôme qui a des barres tiennent sur une ligne.
const stockMatrixHtml = (ov, selected) => {
    if (ov.rows.length === 0 || ov.cols.length === 0) return '';
    const { libre, reserve, aProduire } = ov.totals;
    const meta = [
        `${twinFmtInt(libre)} libres`,
        reserve ? `${twinFmtInt(reserve)} réservées` : '',
        aProduire ? `${twinFmtInt(aProduire)} à produire` : ''
    ].filter(Boolean).join(' · ');
    const barres = [];
    const lignes = [];
    const horsVente = [];
    ov.rows.forEach(row => {
        const avant = barres.length;
        const hv = [];
        ov.cols.forEach(col => {
            const key = `${row.key}|${col.key}`;
            const c = ov.cells.get(key);
            if (!c) return;
            const nbHors = c.horsVente.length;
            if (c.vendable === 0 && c.commandes.size === 0) {
                if (nbHors > 0) hv.push({ key, col });
                return;
            }
            const libres = Math.max(c.vendable - c.reserve, 0);
            const barre = { key, row, col, c, libres, total: libres + c.reserve + c.aProduire };
            barres.push(barre);
            lignes.push({ barre });
        });
        if (barres.length > avant) {
            if (hv.length) horsVente.push({ row, hv });
        } else if (!row.inactif || hv.length) {
            lignes.push({ vide: row, hv });
        }
    });
    const max = Math.max(1, ...barres.map(b => b.total));
    const pct = (n) => `${Math.round((n / max) * 1000) / 10}%`;
    const barreHtml = ({ key, row, col, c, libres }) => {
        const isSel = selected === key;
        const nom = `${row.nom} · ${col.nom}`;
        const detail = [
            c.vendable > 0 ? `${twinFmtInt(libres)} ${libres > 1 ? 'libres' : 'libre'} / ${twinFmtInt(c.vendable)}` : '',
            c.aProduire > 0 ? `<span class="is-danger">${escapeHtml(`${twinFmtInt(c.aProduire)} à produire`)}</span>` : '',
            c.dlvProche > 0 ? '<span class="is-warning">DLV proche</span>' : ''
        ].filter(Boolean);
        const label = [
            nom,
            `${twinFmtInt(libres)} libres`,
            c.reserve ? `${twinFmtInt(c.reserve)} réservées` : '',
            c.aProduire ? `${twinFmtInt(c.aProduire)} à produire` : '',
            c.dlvProche ? `${twinFmtInt(c.dlvProche)} en DLV proche` : ''
        ].filter(Boolean).join(', ');
        return `<li><button type="button" class="stock-bar-row${isSel ? ' is-selected' : ''}" data-click="stock-select-cell" data-key="${escapeHtml(key)}" aria-pressed="${isSel}" aria-label="${escapeHtml(label)}">
            <span class="stock-bar-head">
                <span class="stock-row-name"><span class="aroma-tile-dot" style="background:${row.couleur}"></span><span class="stock-row-label">${escapeHtml(nom)}</span></span>
                <span class="stock-bar-num">${detail.map(d => d.startsWith('<') ? d : escapeHtml(d)).join(' · ')}</span>
            </span>
            <span class="stock-bar" aria-hidden="true">
                ${libres > 0 ? `<i class="stock-bar-libre" style="width:${pct(libres)}"></i>` : ''}
                ${c.reserve > 0 ? `<i class="stock-bar-reserve" style="width:${pct(c.reserve)}"></i>` : ''}
                ${c.aProduire > 0 ? `<i class="stock-bar-produire" style="width:${pct(c.aProduire)}"></i>` : ''}
            </span>
        </button></li>`;
    };
    const lienHors = ({ key, col }) => `<button type="button" class="stock-bar-link${selected === key ? ' is-selected' : ''}" data-click="stock-select-cell" data-key="${escapeHtml(key)}" aria-pressed="${selected === key}">${escapeHtml(col.nom)}</button>`;
    const videHtml = (row, hv) => `<li class="stock-bar-row is-vide">
            <span class="stock-bar-head">
                <span class="stock-row-name"><span class="aroma-tile-dot" style="background:${row.couleur}"></span><span class="stock-row-label">${escapeHtml(row.nom)}</span></span>
                <span class="stock-bar-num">${hv.length ? `hors vente : ${hv.map(lienHors).join(', ')}` : '0 bt'}</span>
            </span>
            <span class="stock-bar" aria-hidden="true"></span>
        </li>`;
    const horsHtml = horsVente.length ? `<li class="stock-bar-note">Hors vente : ${horsVente.map(({ row, hv }) =>
        `${escapeHtml(row.nom)} ${hv.map(lienHors).join(' et ')}`).join(', ')}</li>` : '';
    return `
        <section class="stock-section" aria-labelledby="stockDispoTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="stockDispoTitle">Disponible à la vente</h2>
                <span class="stock-section-meta">${escapeHtml(meta)}</span>
            </div>
            ${lignes.length || horsHtml ? `<ul class="stock-bars">${lignes.map(l => l.barre ? barreHtml(l.barre) : videHtml(l.vide, l.hv)).join('')}${horsHtml}</ul>` : ''}
            ${barres.some(b => b.libres > 0 || b.c.reserve > 0 || b.c.aProduire > 0) ? `
                <div class="stock-bar-legend" aria-hidden="true"><span><i class="stock-bar-libre"></i>libres</span><span><i class="stock-bar-reserve"></i>réservées</span><span><i class="stock-bar-produire"></i>à produire</span></div>` : ''}
        </section>`;
};

// Lots vendables groupés par arôme × format (ordre du tableau, FEFO dans chaque
// groupe), puis lots hors vente, puis lots épuisés retrouvés par la recherche.
// Lots épuisés (disparus du stock) retrouvés par la recherche, pour la traçabilité :
// reconstitués depuis les commandes livrées, les BL et l'historique
const stockLotsEpuises = (lots, query) => {
    const knownIds = new Set(lots.map(l => String(l.id)));
    const archived = {};
    const addArchived = (src) => {
        const idS = String(src.lotId || '');
        if (!idS || knownIds.has(idS)) return;
        const a = archived[idS] || (archived[idS] = { id: idS, numLot: '', arome: '', format: '', dlc: '', dateProduction: '' });
        if (!a.numLot && src.numLot) a.numLot = src.numLot;
        if (!a.arome && src.arome) a.arome = src.arome;
        if (!a.format && src.format) a.format = src.format;
        if (!a.dlc && src.dlc) a.dlc = src.dlc;
        const prod = src.dateProduction || src.productionDate;
        if (!a.dateProduction && prod) a.dateProduction = prod;
    };
    (DB.get('commandes') || []).forEach(cmd => (cmd.lotsUtilises || []).forEach(addArchived));
    (DB.get('livraisons') || []).forEach(liv => (liv.lotsTraces || []).forEach(addArchived));
    (DB.get('history') || []).forEach(addArchived);
    return Object.values(archived)
        .filter(l => includesText(`${formatLotNumero(l.numLot || l.id)} ${l.numLot} ${l.id} ${l.arome} ${l.format}`, query))
        .slice(0, 12);
};

const stockEpuisesHtml = (matches) => {
    if (matches.length === 0) return '';
    const aromes = DB.get('aromes') || [];
    return `
                <section class="stock-section" aria-labelledby="stockEpuisesTitle">
                    <div class="stock-section-head"><h2 class="stock-section-title" id="stockEpuisesTitle">Lots épuisés (traçabilité)</h2></div>
                    <div class="stock-group"><ul class="stock-lot-list">${matches.map(l => {
        const arome = aromes.find(a => normalizeName(a.nom) === normalizeName(l.arome));
        const tracer = `<button type="button" class="btn btn-sm btn-secondary" data-click="show-lot-trace" data-id="${escapeHtml(l.id)}">Tracer</button>`;
        return `
                            <li class="glisse">
                                ${carteTelHtml({ click: 'show-lot-trace', id: l.id, couleur: safeColor(arome?.couleur), titre: `${l.arome || '?'} ${l.format || '?'}`, valeur: 'Épuisé', sous: `#${formatLotNumero(l.numLot || l.id)}` })}
                                <div class="stock-lot is-hors-vente seulement-bureau">
                                <div class="stock-lot-id"><span class="stock-lot-num">#${escapeHtml(formatLotNumero(l.numLot || l.id))}</span><span class="stock-lot-qty">Épuisé</span></div>
                                <div class="stock-lot-life">
                                    <div class="stock-lot-name"><span class="aroma-tile-dot" style="background:${safeColor(arome?.couleur)}"></span>${escapeHtml(l.arome || '?')} <span class="stock-group-format">· ${escapeHtml(l.format || '?')}</span></div>
                                    <div class="stock-lot-dates">${escapeHtml(stockLotDates({ dateProduction: l.dateProduction, dlc: l.dlc }))}</div>
                                </div>
                                <div class="stock-lot-actions seulement-bureau">${tracer}</div>
                                </div>
                                ${glisseActionsHtml(tracer)}
                            </li>`;
    }).join('')}</ul></div>
                </section>`;
};

// Filtres actifs (arôme × format choisi, DLV proche), chacun avec sa croix pour le retirer
const stockFiltresHtml = (ov, selected, focus) => [
    selected ? (() => {
        const { nom, formatNom } = stockCellInfo(ov, selected);
        return `<button type="button" class="stock-chip" data-click="stock-select-cell" data-key="${escapeHtml(selected)}" aria-label="${escapeHtml(`Retirer le filtre ${nom} ${formatNom}`)}">${escapeHtml(`${nom} · ${formatNom}`)}${dashIcon('croix')}</button>`;
    })() : '',
    focus ? `<button type="button" class="stock-chip" data-click="stock-focus" data-value="warning" aria-label="Retirer le filtre DLV proche">DLV proche${dashIcon('croix')}</button>` : ''
].join('');

// Groupes de lots vendables par arôme × format, dans l'ordre du tableau (puis les
// cellules hors tableau), avec le nombre de lots et de bouteilles affichés
const stockGroupesVendables = (ov, { query, selected, focus, matchLot }, now) => {
    const filtre = !!(query || selected || focus);
    const ordre = [];
    ov.rows.forEach(r => ov.cols.forEach(c => ordre.push(`${r.key}|${c.key}`)));
    const dansTableau = new Set(ordre);
    ov.cells.forEach((_, key) => { if (!dansTableau.has(key)) ordre.push(key); });

    let nbLots = 0;
    let nbBt = 0;
    const html = ordre.map(key => ov.cells.get(key)).filter(c => c && (!selected || c.key === selected)).map(cell => {
        const visibles = cell.lots.filter(lot => matchLot(lot) && (!focus || getLotStatus(lot, now) === 'warning'));
        const afficher = filtre
            ? visibles.length > 0 || (cell.key === selected && !query && !focus)
            : cell.lots.length > 0 || cell.commandes.size > 0;
        if (!afficher) return '';
        nbLots += visibles.length;
        nbBt += visibles.reduce((s, l) => s + (Number(l.quantite) || 0), 0);
        return stockGroupHtml(ov, cell, visibles, now);
    }).join('');
    return { html, nbLots, nbBt };
};

const stockHorsVenteHtml = (ov, horsVente, now) => {
    if (!horsVente.length) return '';
    // Sortie groupée (péremption) : lots périmés affichés, hors lots bloqués (rappel) et quantités invalides
    const perimes = horsVente.filter(isLotPerimeSortable);
    return `
        <section class="stock-section" aria-labelledby="stockHorsVenteTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="stockHorsVenteTitle">Hors vente</h2>
                <span class="stock-section-meta">${escapeHtml(`${dashPlural(horsVente.length, 'lot')} · ${twinFmtInt(horsVente.reduce((s, l) => s + Math.max(0, Number(l.quantite) || 0), 0))} bt`)}</span>
                ${perimes.length ? `<button type="button" class="btn btn-sm btn-secondary stock-section-action" data-click="sortir-lots-perimes" data-ids="${escapeHtml(perimes.map(l => l.id).join(','))}">Tout sortir (péremption)</button>` : ''}
            </div>
            <div class="stock-group"><ul class="stock-lot-list">${horsVente.map(lot => stockHorsVenteRowHtml(ov, lot, now)).join('')}</ul></div>
        </section>`;
};

const stockLotsHtml = (ov) => {
    const query = (DB.getFilter('stockQuery') || '').toString().trim();
    const selected = DB.getFilter('stockCell') || '';
    const focus = DB.getFilter('stockStatut') === 'warning' ? 'warning' : '';
    const now = new Date();
    const lots = DB.get('lots') || [];
    const matchLot = (lot) => includesText(
        `${formatLotNumero(getLotNumero(lot))} ${lot.numLot || ''} ${lot.id || ''} ${lot.arome || ''} ${lot.format || ''} ${lot.quantite ?? ''}`,
        query
    );
    const groupes = stockGroupesVendables(ov, { query, selected, focus, matchLot }, now);

    // Hors vente : vides, puis périmés, puis invendables, puis bloqués ; FEFO dans chaque rang
    const rang = (lot) => (!(Number(lot.quantite) > 0) ? 0 : lot.bloque ? 3 : getLotStatus(lot, now) === 'expired' ? 1 : 2);
    const horsVente = focus ? [] : ov.horsVente
        .filter(lot => (!selected || stockCellKey(lot.arome, lot.format) === selected) && matchLot(lot))
        .sort((a, b) => rang(a) - rang(b) || stockFefo(a, b));

    const chips = stockFiltresHtml(ov, selected, focus);
    const vide = lots.length === 0
        ? 'Aucun lot en stock. Créez un lot avec « + Lot » ou terminez une production.'
        : (query || selected || focus) ? 'Aucun lot vendable ne correspond aux filtres.' : 'Aucun lot vendable en stock.';

    return `
        <section class="stock-section" aria-labelledby="stockLotsTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="stockLotsTitle">Lots vendables</h2>
                <span class="stock-section-meta">${escapeHtml(`${dashPlural(groupes.nbLots, 'lot')} · ${twinFmtInt(groupes.nbBt)} bt`)}</span>
                ${chips ? `<div class="stock-chips">${chips}</div>` : ''}
            </div>
            ${groupes.html || `<div class="commande-empty">${escapeHtml(vide)}</div>`}
        </section>
        ${stockHorsVenteHtml(ov, horsVente, now)}
        ${query ? stockEpuisesHtml(stockLotsEpuises(lots, query)) : ''}`;
};

// Stock Management
const renderStock = () => {
    const ov = buildStockOverview();
    const search = document.activeElement?.id === 'stockSearch' ? document.activeElement : null;
    const caret = search ? search.selectionStart : null;
    const query = (DB.getFilter('stockQuery') || '').toString();
    const selected = DB.getFilter('stockCell') || '';

    const html = `
        ${pageToolbar(actionsStockHtml, stockSubTabs('lots'))}

        <div class="stock-search">
            <svg class="stock-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="search" id="stockSearch"
                   placeholder="Rechercher un lot, arôme, format…"
                   aria-label="Rechercher un lot"
                   value="${escapeHtml(query)}"
                   data-live-search="stockQuery">
        </div>

        ${stockAlertsHtml(ov)}
        ${stockMatrixHtml(ov, selected)}
        <div id="stockLots">${stockLotsHtml(ov)}</div>
    `;

    safeRender(html);
    // Re-rendu pendant la saisie (synchro d'un autre appareil) : garder le focus
    if (search) {
        const input = document.getElementById('stockSearch');
        input?.focus();
        try { input?.setSelectionRange(caret, caret); } catch (_) { /* champ sans sélection */ }
    }
};

// Recherche : seule la liste des lots est re-rendue (le champ garde le focus)
const renderStockLots = () => {
    const el = document.getElementById('stockLots');
    if (!el) { renderStock(); return; }
    el.innerHTML = stockLotsHtml(buildStockOverview());
};

const stockScrollBehavior = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');

// Fait défiler jusqu'à une section si son titre n'est pas visible
const stockRevealSection = (id, force = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    if (force || top < 0 || top > window.innerHeight - 120) {
        el.scrollIntoView({ behavior: stockScrollBehavior(), block: 'start' });
    }
};

// Filtre sur une case du tableau (un second appui le retire) ; `force` l'impose
const selectStockCell = (key, force = false) => {
    const current = DB.getFilter('stockCell') || '';
    const next = !force && current === key ? '' : key;
    DB.setFilter('stockCell', next);
    renderStock();
    if (key && window.CSS?.escape) {
        document.querySelector(`.stock-bars [data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    }
    if (next) stockRevealSection('stockLotsTitle');
};

const toggleStockFocus = (value) => {
    const current = DB.getFilter('stockStatut') || '';
    const next = current === value ? '' : value;
    DB.setFilter('stockStatut', next);
    renderStock();
    if (next) stockRevealSection('stockLotsTitle');
};

const showStockHorsVente = () => {
    if (DB.getFilter('stockCell') || DB.getFilter('stockStatut')) {
        DB.setFilter('stockCell', '');
        DB.setFilter('stockStatut', '');
        renderStock();
    }
    stockRevealSection('stockHorsVenteTitle', true);
};

// Bouteilles libres de l'arôme × format d'un lot vendable, pour avertir quand une
// sortie entame le stock réservé aux commandes ; null s'il n'y a rien de réservé.
const getStockReservation = (lot) => {
    if (!lot || !isLotSellable(lot)) return null;
    const cell = buildStockOverview().cells.get(stockCellKey(lot.arome, lot.format));
    if (!cell || cell.reserve <= 0) return null;
    return {
        libre: cell.vendable - cell.reserve,
        reserve: cell.reserve,
        commandes: [...cell.commandes.values()].filter(r => r.reserve > 0).map(r => `#${r.numero}`).join(', ')
    };
};

const sortieReserveWarningText = (libre, quantite, commandes) => {
    const entame = quantite - Math.max(0, libre);
    const s = entame > 1 ? 's' : '';
    return `Cette sortie entame ${entame} bouteille${s} réservée${s} aux commandes ${commandes} : leur livraison pourrait manquer de stock.`;
};

const updateSortieReserveWarning = (input) => {
    const warn = document.getElementById('sortieReserveWarn');
    if (!warn) return;
    const quantite = Number(input.value);
    const libre = Number(input.dataset.libre);
    const show = Number.isInteger(quantite) && quantite > libre;
    warn.hidden = !show;
    if (show) warn.textContent = sortieReserveWarningText(libre, quantite, input.dataset.commandes || '');
};

const showNouveauLotModal = () => {
    const aromes = getActive('aromes');
    const formats = getActive('formats');
    const prodDate = getLocalDateISOString();
    const dates = calculateDates(prodDate);

    modal.show('Nouveau lot de production', `
        <form id="lotForm">
            <div class="form-row">
                <div class="form-group">
                    <label>Arôme</label>
                    <select name="arome" required>
                        ${aromes.length === 0 ? '<option value="">Aucun arôme disponible</option>' :
                          aromes.map(a => `<option value="${escapeHtml(a.nom)}">${escapeHtml(a.nom)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Format</label>
                    <select name="format" required>
                        ${formats.length === 0 ? '<option value="">Aucun format disponible</option>' :
                          formats.map(f => `<option value="${escapeHtml(f.nom)}">${escapeHtml(f.nom)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Quantité</label>
                    <input type="number" name="quantite" min="1" value="1" required>
                </div>
                <div class="form-group">
                    <label>Date de production</label>
                    <input type="date" name="dateProduction" value="${prodDate}" data-change="update-lot-dates" required>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>DLV (Date limite de vente)</label>
                    <input type="date" name="dlv" value="${dates.dlv}" required>
                </div>
                <div class="form-group">
                    <label>DLC (Date limite de consommation)</label>
                    <input type="date" name="dlc" value="${dates.dlc}" required>
                </div>
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-lot">Créer le lot</button>
    `);
};

// Bouteilles d'un lot créé à la main, ajoutées à « lots » : au lot de même arôme,
// format et date de production s'il existe, sinon à un nouveau lot qui reprend le
// numéro (et les dates DLV/DLC) d'un autre format de la même production, ou le
// prochain numéro libre.
const ajouterLotProduction = (lots, history, { arome, format, quantite, dateProduction, dlv, dlc }) => {
    const existingLot = lots.find(l => l.arome === arome && l.format === format && l.dateProduction === dateProduction);
    if (existingLot) {
        ajouterBouteillesAuLot(existingLot, quantite);
        return { targetLot: existingLot, dateOverridden: false };
    }
    const referenceLot = lots.find(l => l.arome === arome && l.dateProduction === dateProduction);
    const dateOverridden = !!referenceLot && (referenceLot.dlv !== dlv || referenceLot.dlc !== dlc);
    const targetLot = {
        id: generateId(),
        numLot: referenceLot ? referenceLot.numLot || referenceLot.id : nextLotNumero(lots, history),
        arome,
        format,
        quantite,
        dateProduction,
        dlv: dateOverridden ? referenceLot.dlv || dlv : dlv,
        dlc: dateOverridden ? referenceLot.dlc || dlc : dlc
    };
    lots.push(targetLot);
    return { targetLot, dateOverridden };
};

const saveLot = (event) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('lotForm');
        if (!form) return;
        const formData = new FormData(form);

        const arome = formData.get('arome');
        const format = formData.get('format');
        const quantite = Number(formData.get('quantite'));
        const dateProduction = formData.get('dateProduction');
        const dlv = formData.get('dlv');
        const dlc = formData.get('dlc');

        if (!arome || !format || !Number.isInteger(quantite) || quantite <= 0) {
            showToast('Veuillez remplir tous les champs obligatoires', 'error');
            return;
        }
        if (!isLotDateRangeValid(dateProduction, dlv, dlc)) {
            showToast('Les dates du lot sont invalides ou incohérentes', 'error');
            return;
        }

        const lots = DB.get('lots');
        const history = DB.get('history') || [];

        const bloque = lotBloquePourProduction(lots, arome, dateProduction);
        if (bloque) {
            showToast(`Ajout impossible. Le lot #${formatLotNumero(getLotNumero(bloque))} est bloqué.`, 'error');
            return;
        }
        const { targetLot, dateOverridden } = ajouterLotProduction(lots, history, { arome, format, quantite, dateProduction, dlv, dlc });

        history.unshift(buildLotHistoryEntry('PROD', targetLot, quantite));

        if (!DB.setMany({ lots, history }, 'ajout')) return;

        modal.hide();
        showToast('Lot enregistré sur cet appareil. Vérifiez son numéro après synchronisation.', 'warning');
        if (dateOverridden) {
            showToast('Dates du lot existant reprises (DLV/DLC) pour conserver le même numéro de lot', 'warning');
        }
        renderCurrentView();
    } catch (e) {
        console.error('Error saving lot:', e);
        showToast('Erreur lors de la création du lot', 'error');
    } finally {
        if (reenable) reenable();
    }
};

// Suppression d'un lot : les bouteilles restantes sortent du stock avec un motif
// journalisé (SORTIE-, ou AJUST- si le lot avait été créé par erreur).
const deleteLot = (id) => {
    const lot = (DB.get('lots') || []).find(l => l.id === id);
    if (!lot) return;
    const restant = Number(lot.quantite) || 0;
    modal.show('Supprimer le lot', `
        <form id="deleteLotForm">
            <p style="margin: 0 0 12px;">Le lot <strong>#${escapeHtml(formatLotNumero(getLotNumero(lot)))}</strong> (${escapeHtml(lot.arome || '?')} • ${escapeHtml(lot.format || '?')}) contient encore <strong>${escapeHtml(String(restant))} bt</strong>. Pour conserver la traçabilité, indiquez ce que deviennent ces bouteilles.</p>
            <p>La fiche du lot avant suppression sera conservée dans le journal des modifications après synchronisation.</p>
            <div class="form-group">
                <label for="deleteLotMotif">Motif</label>
                <select id="deleteLotMotif" name="motif" required>
                    <option value="destruction">${escapeHtml(SORTIE_MOTIFS.destruction)}</option>
                    <option value="casse">${escapeHtml(SORTIE_MOTIFS.casse)}</option>
                    <option value="correction">Lot créé par erreur (correction de saisie)</option>
                </select>
            </div>
            <div class="form-group">
                <label for="deleteLotNote">Note (facultatif)</label>
                <input type="text" id="deleteLotNote" name="note" maxlength="200" placeholder="Ex. bouteilles périmées détruites">
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-danger" data-click="confirm-delete-lot" data-id="${escapeHtml(id)}">Supprimer le lot</button>
    `);
};

const confirmDeleteLot = (id) => {
    const form = document.getElementById('deleteLotForm');
    const motif = form?.querySelector('[name="motif"]')?.value || '';
    const note = (form?.querySelector('[name="note"]')?.value || '').trim();
    if (!['destruction', 'casse', 'correction'].includes(motif)) {
        showToast('Veuillez choisir un motif', 'error');
        return;
    }

    const lots = DB.get('lots') || [];
    const index = lots.findIndex(l => l.id === id);
    if (index === -1) {
        modal.hide();
        showToast('Lot introuvable', 'error');
        return;
    }
    const lot = lots[index];
    const restant = Number(lot.quantite) || 0;
    const history = DB.get('history') || [];
    if (restant > 0) {
        const extra = { motif, ...(note ? { note } : {}) };
        history.unshift(motif === 'correction'
            ? buildLotHistoryEntry('AJUST', lot, -restant, extra)
            : buildLotHistoryEntry('SORTIE', lot, restant, extra));
    }
    lots.splice(index, 1);
    if (!DB.setMany({ lots, history }, 'suppression')) return;
    modal.hide();
    const detail = restant > 0 ? ` · ${restant} bt · ${SORTIE_MOTIFS[motif]}` : '';
    showToast(`Suppression du lot en attente de synchronisation${detail}`, 'warning');
    renderCurrentView();
};

// Sortie de stock d'un lot : vente directe ou autre sortie motivée, avec client
// facultatif (retrouvable en cas de rappel).
const SORTIE_MOTIFS_SAISIE = ['vente', 'echantillon', 'casse', 'destruction'];

// `saisie` : valeurs à remettre dans le formulaire (retour depuis l'avertissement
// de stock réservé).
const showVendreModal = (lotId, saisie = null) => {
    const lot = lotsAvecBlocages(DB.get('lots')).find(l => l.id === lotId);
    if (!lot) return;
    const vendable = isLotSellable(lot);
    const motifs = SORTIE_MOTIFS_SAISIE.filter(m => m !== 'vente' || vendable);
    const clients = (DB.get('clients') || [])
        .filter(c => c.actif !== false)
        .sort((a, b) => getClientLabel(a).localeCompare(getClientLabel(b), 'fr'));
    const resa = getStockReservation(lot);
    const quantiteInit = Number.isInteger(saisie?.quantite) && saisie.quantite > 0 ? saisie.quantite : 1;

    modal.show('Sortie de stock', `
        <form id="vendreForm">
            <p class="text-muted" style="margin: 0 0 12px;">Lot #${escapeHtml(formatLotNumero(getLotNumero(lot)))} — ${escapeHtml(lot.arome || '?')} • ${escapeHtml(lot.format || '?')} — ${escapeHtml(String(lot.quantite))} bt en stock</p>
            ${!vendable ? `<p class="trace-alert">${lot.bloque ? 'Lot bloqué' : 'DLV/DLC dépassée ou absente'} : la vente est impossible, seules les autres sorties sont proposées.</p>` : ''}
            <div class="form-group">
                <label for="sortieMotif">Motif</label>
                <select id="sortieMotif" name="motif">
                    ${motifs.map(m => `<option value="${m}"${saisie?.motif === m ? ' selected' : ''}>${escapeHtml(SORTIE_MOTIFS[m])}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label for="sortieQuantite">Quantité</label>
                <input type="number" id="sortieQuantite" name="quantite" min="1" max="${safeNumAttr(lot.quantite)}" step="1" value="${quantiteInit}" required
                       ${resa ? `data-libre="${safeNumAttr(resa.libre)}" data-commandes="${escapeHtml(resa.commandes)}" data-input="sortie-reserve"` : ''}>
                <small class="text-muted">Stock disponible: ${escapeHtml(String(lot.quantite))}</small>
                ${resa ? `<small class="text-muted" style="display: block;">${escapeHtml(`${lot.arome} ${lot.format} : ${twinFmtInt(Math.max(0, resa.libre))} libre(s), ${twinFmtInt(resa.reserve)} réservée(s) aux commandes ${resa.commandes}`)}</small>` : ''}
            </div>
            ${resa ? `<p class="trace-alert" id="sortieReserveWarn" role="status"${quantiteInit > resa.libre ? '' : ' hidden'}>${escapeHtml(quantiteInit > resa.libre ? sortieReserveWarningText(resa.libre, quantiteInit, resa.commandes) : '')}</p>` : ''}
            <div class="form-group">
                <label for="sortieClient">Client (facultatif)</label>
                <select id="sortieClient" name="clientId">
                    <option value="">— Aucun / inconnu —</option>
                    ${clients.map(c => `<option value="${escapeHtml(c.id)}"${saisie?.clientId === c.id ? ' selected' : ''}>${escapeHtml(getClientLabel(c))}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label for="sortieNote">Note (facultatif)</label>
                <input type="text" id="sortieNote" name="note" maxlength="200" placeholder="Ex. marché du samedi, casse au transport" value="${escapeHtml(saisie?.note || '')}">
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-success" data-click="vendre-lot" data-id="${escapeHtml(lotId)}">Enregistrer la sortie</button>
    `);
};

const vendreLot = async (lotId) => {
    const form = document.getElementById('vendreForm');
    if (!form || form._sortieEnCours) return;
    form._sortieEnCours = true;
    try {
        await enregistrerSortieLot(lotId, form);
    } catch (e) {
        console.error('Enregistrement de la sortie impossible', e);
        showToast('Vérifiez le journal et la synchronisation de la sortie.', 'error');
    } finally {
        form._sortieEnCours = false;
    }
};

const enregistrerSortieLot = async (lotId, form) => {
    const session = _appSessionGen;
    const saisie = {
        motif: form?.querySelector('[name="motif"]')?.value || 'vente',
        quantite: Number(form?.querySelector('[name="quantite"]')?.value),
        clientId: form?.querySelector('[name="clientId"]')?.value || '',
        note: (form?.querySelector('[name="note"]')?.value || '').trim()
    };
    const { motif, quantite, clientId, note } = saisie;
    if (!SORTIE_MOTIFS_SAISIE.includes(motif)) {
        showToast('Motif de sortie invalide', 'error');
        return;
    }

    // Message d'erreur si la sortie est impossible sur ce lot, sinon ''
    const refus = (lot) => {
        if (!lot) return 'Lot introuvable';
        // Une vente exige un lot vendable (DLV/DLC valides, lot non bloqué)
        if (motif === 'vente' && (!isLotSellable(lot) || numeroLotBloque(lot))) return 'Ce lot ne peut plus être vendu (DLV/DLC expirée ou lot bloqué).';
        const stockDisponible = Number(lot.quantite);
        if (!Number.isInteger(quantite) || quantite <= 0 || !Number.isFinite(stockDisponible) || quantite > stockDisponible) {
            return 'Quantité invalide : saisissez un nombre entier disponible en stock';
        }
        return '';
    };

    const lotAvant = (DB.get('lots') || []).find(l => l.id === lotId);
    const erreur = refus(lotAvant);
    if (erreur) {
        showToast(erreur, 'error');
        return;
    }

    // Stock promis aux commandes : confirmer avant de l'entamer
    const resa = getStockReservation(lotAvant);
    if (resa && quantite > resa.libre) {
        const ok = await confirmDialog(
            `${sortieReserveWarningText(resa.libre, quantite, resa.commandes)} Enregistrer quand même cette sortie ?`,
            { danger: true, title: 'Stock réservé', confirmLabel: 'Sortir quand même', cancelLabel: 'Revenir' }
        );
        if (session !== _appSessionGen) return;
        if (!ok) {
            showVendreModal(lotId, saisie);
            return;
        }
    }

    // Relecture après la confirmation : un autre appareil a pu modifier le stock
    const lots = DB.get('lots') || [];
    const lotIndex = lots.findIndex(l => l.id === lotId);
    const lot = lots[lotIndex];
    const erreurApres = refus(lot) || (!v11Equal(lotAvant, lot) ? 'Le lot a changé. Vérifiez le stock avant de confirmer la sortie.' : '');
    if (erreurApres) {
        modal.hide();
        showToast(erreurApres, 'error');
        renderCurrentView();
        return;
    }

    const client = clientId ? (DB.get('clients') || []).find(c => c.id === clientId) : null;

    lot.quantite -= quantite;

    // Traçabilité : journaliser la sortie (motif, client et note facultatifs)
    const extra = { motif };
    if (client) {
        extra.clientId = client.id;
        extra.clientNom = getClientLabel(client);
    }
    if (note) extra.note = note;
    // Une vente retire aussi les étiquettes, collées à ce moment (v15.4)
    const inventaire = DB.get('inventaire') || [];
    const etiquettes = motif === 'vente' ? retirerEtiquettesVente(inventaire, bouteillesDuLot(lot, quantite)) : { trace: [], ignorees: [] };
    if (etiquettes.trace.length) extra.etiquettes = etiquettes.trace;
    const history = DB.get('history') || [];
    history.unshift(buildLotHistoryEntry(motif === 'vente' ? 'VENTE' : 'SORTIE', lot, quantite, extra));

    if (lot.quantite <= 0) {
        lots.splice(lotIndex, 1);
    }

    if (!DB.setMany({ lots, history, ...(etiquettes.trace.length ? { inventaire } : {}) }, motif === 'vente' ? 'vente' : 'sortie')) return;
    modal.hide();
    avertirEtiquettesIgnorees(etiquettes.ignorees);
    showToast(`${quantite} bouteille(s) en sortie · ${SORTIE_MOTIFS[motif]}. En attente de synchronisation.`, 'warning');
    renderCurrentView();
};

// Lot hors vente que la sortie groupée peut détruire : quantité valide, non
// vendable (DLV/DLC dépassée) et non bloqué (un lot bloqué passe par le rappel).
const isLotPerimeSortable = (lot) => {
    const quantite = Number(lot?.quantite);
    return !!lot && Number.isFinite(quantite) && quantite > 0 && !lot.bloque && !isLotSellable(lot);
};

// Sortie groupée des lots périmés affichés dans « Hors vente » (motif destruction / péremption)
const sortirLotsPerimes = async (ids) => {
    const cibles = new Set(ids);
    const avant = lotsAvecBlocages(DB.get('lots')).filter(l => cibles.has(String(l.id)) && isLotPerimeSortable(l));
    if (avant.length === 0) {
        showToast('Aucun lot périmé à sortir', 'error');
        renderCurrentView();
        return;
    }
    const nbBt = avant.reduce((s, l) => s + Number(l.quantite), 0);
    const ok = await confirmDialog(
        `Sortir ${dashPlural(avant.length, 'lot')} (${twinFmtInt(nbBt)} bt) du stock pour destruction / péremption ? Les lots bloqués ne sont pas concernés : traitez-les depuis leur rappel.`,
        { danger: true, title: 'Sortie des lots périmés', confirmLabel: 'Tout sortir' }
    );
    if (!ok) return;

    // Relecture après la confirmation : un autre appareil a pu modifier le stock
    const lots = DB.get('lots') || [];
    const history = DB.get('history') || [];
    let nbLots = 0;
    let total = 0;
    const bloques = new Set(lotsAvecBlocages(lots).filter(l => l.bloque).map(l => l.id));
    const restants = lots.filter(lot => {
        if (bloques.has(lot.id) || !cibles.has(String(lot.id)) || !isLotPerimeSortable(lot)) return true;
        const quantite = Number(lot.quantite);
        history.unshift(buildLotHistoryEntry('SORTIE', lot, quantite, { motif: 'destruction' }));
        nbLots += 1;
        total += quantite;
        return false;
    });
    if (nbLots === 0) {
        showToast('Aucun lot périmé à sortir', 'error');
        renderCurrentView();
        return;
    }
    if (!DB.setMany({ lots: restants, history }, 'retrait des lots périmés')) return;
    showToast(`${dashPlural(nbLots, 'lot sorti', 'lots sortis')} du stock — ${twinFmtInt(total)} bt, ${SORTIE_MOTIFS.destruction}`);
    renderCurrentView();
};

// Blocage : le stock restant du numéro de lot devient invendable et non livrable
// (isLotSellable + transaction de livraison) jusqu'au déblocage.
const showBloquerLotModal = (numLot) => {
    const r = getLotRappelData(numLot);
    const aBloquer = r.lotsEnStock.filter(l => !l.bloque);
    if (aBloquer.length === 0) {
        showToast('Aucun stock à bloquer pour ce lot', 'warning');
        return;
    }
    const total = aBloquer.reduce((s, l) => s + (Number(l.quantite) || 0), 0);
    const numAttr = escapeHtml(r.numLot);
    modal.show(`Bloquer le lot #${r.numLotAffiche}`, `
        <form id="bloquerLotForm">
            <p style="margin: 0 0 12px;">Le stock restant (<strong>${total} bt</strong> sur ${aBloquer.length} format(s)) ne pourra plus être vendu ni alloué à une livraison jusqu'au déblocage.</p>
            <div class="form-group">
                <label for="motifBlocage">Motif du blocage</label>
                <textarea id="motifBlocage" name="motif" rows="2" maxlength="300" required placeholder="Ex. suspicion qualité, rappel fournisseur"></textarea>
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="show-lot-rappel" data-num="${numAttr}">Retour</button>
        <button class="btn btn-danger" data-click="confirm-bloquer-lot" data-num="${numAttr}">Bloquer</button>
    `);
};

const confirmBloquerLot = (numLot) => {
    const motif = (document.getElementById('motifBlocage')?.value || '').trim();
    if (!motif) {
        showToast('Le motif du blocage est obligatoire', 'error');
        return;
    }
    const ids = new Set(getLotRappelData(numLot).lotsEnStock.map(l => String(l.id)));
    const lots = DB.get('lots') || [];
    const now = new Date().toISOString();
    let count = 0;
    lots.forEach(l => {
        if (!ids.has(String(l.id)) || l.bloque) return;
        l.bloque = true;
        l.motifBlocage = motif;
        l.dateBlocage = now;
        count++;
    });
    if (count === 0) {
        showToast('Aucun stock à bloquer pour ce lot', 'warning');
        return;
    }
    if (!DB.setMany({ lots }, 'blocage')) return;
    showToast(`Lot #${formatLotNumero(numLot)} bloqué localement. Synchronisation en attente pour ${count} format(s).`, 'warning');
    renderCurrentView();
    showLotRappelModal(numLot);
};

const debloquerLot = (numLot) => {
    confirmDialog(`Débloquer le lot #${formatLotNumero(numLot)} ? Le stock redeviendra vendable, sous réserve des DLV/DLC.`).then(ok => {
        if (ok) {
            const ids = new Set(getLotRappelData(numLot).lotsEnStock.map(l => String(l.id)));
            const lots = DB.get('lots') || [];
            let count = 0;
            lots.forEach(l => {
                if (!ids.has(String(l.id)) || !l.bloque) return;
                delete l.bloque;
                delete l.motifBlocage;
                delete l.dateBlocage;
                count++;
            });
            if (count > 0) {
                if (!DB.setMany({ lots }, 'déblocage')) return;
                showToast(`Déblocage du lot #${formatLotNumero(numLot)} en attente de synchronisation.`, 'warning');
                renderCurrentView();
            }
        }
        showLotRappelModal(numLot);
    });
};

const showEditLotModal = (lotId) => {
    const lots = DB.get('lots');
    const lot = lots.find(l => l.id === lotId);
    if (!lot) return;

    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const norm = (s) => (s || '').toString().toLowerCase().trim();
    const aromeConnu = aromes.some(a => norm(a.nom) === norm(lot.arome));
    const formatConnu = formats.some(f => norm(f.nom) === norm(lot.format));

    // Si le nom stocké ne correspond à aucun arôme/format actuel (lot orphelin après
    // renommage), on garde une option « inconnu » présélectionnée pour ne pas la perdre.
    const aromeOptions = [
        aromeConnu ? '' : `<option value="${escapeHtml(lot.arome || '')}" selected>${escapeHtml(lot.arome || '(vide)')} — inconnu</option>`,
        ...aromes.map(a => `<option value="${escapeHtml(a.nom)}" ${norm(a.nom) === norm(lot.arome) ? 'selected' : ''}>${escapeHtml(a.nom)}${a.actif === false ? ' (inactif)' : ''}</option>`)
    ].join('');
    const formatOptions = [
        formatConnu ? '' : `<option value="${escapeHtml(lot.format || '')}" selected>${escapeHtml(lot.format || '(vide)')} — inconnu</option>`,
        ...formats.map(f => `<option value="${escapeHtml(f.nom)}" ${norm(f.nom) === norm(lot.format) ? 'selected' : ''}>${escapeHtml(f.nom)}${f.actif === false ? ' (inactif)' : ''}</option>`)
    ].join('');

    modal.show('Modifier le lot', `
        <form id="editLotForm">
            <div class="form-row">
                <div class="form-group">
                    <label>Arôme</label>
                    <select name="arome" required>${aromeOptions}</select>
                </div>
                <div class="form-group">
                    <label>Format</label>
                    <select name="format" required>${formatOptions}</select>
                </div>
            </div>
            <div class="form-group">
                <label>Quantité</label>
                <input type="number" name="quantite" value="${escapeHtml(safeNumAttr(lot.quantite))}" min="1" required>
            </div>
            <div class="form-group">
                <label>Date de production</label>
                <input type="date" name="dateProduction" value="${escapeHtml(lot.dateProduction)}" data-change="update-lot-dates" required>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Date limite de vente (DLV)</label>
                    <input type="date" name="dlv" value="${escapeHtml(lot.dlv)}" required>
                </div>
                <div class="form-group">
                    <label>Date limite de consommation (DLC)</label>
                    <input type="date" name="dlc" value="${escapeHtml(lot.dlc)}" required>
                </div>
            </div>
            <div class="form-group">
                <label for="editLotNote">Motif de la correction (facultatif)</label>
                <input type="text" id="editLotNote" name="note" maxlength="200" placeholder="Ex. recomptage du stock">
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="edit-lot-save" data-id="${escapeHtml(lotId)}">Enregistrer</button>
    `);
};

const saveEditLot = (event, lotId) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('editLotForm');
        if (!form) return;
        const formData = new FormData(form);
        const quantite = Number(formData.get('quantite'));
        const dateProduction = formData.get('dateProduction');
        const dlv = formData.get('dlv');
        const dlc = formData.get('dlc');
        const arome = formData.get('arome');
        const format = formData.get('format');
        if (!arome || !format) {
            showToast('Veuillez choisir un arôme et un format', 'error');
            return;
        }
        if (!Number.isInteger(quantite) || quantite <= 0) {
            showToast('La quantité doit être un entier positif', 'error');
            return;
        }
        if (!isLotDateRangeValid(dateProduction, dlv, dlc)) {
            showToast('Les dates du lot sont invalides ou incohérentes', 'error');
            return;
        }

        const note = (formData.get('note') || '').toString().trim();

        const lots = DB.get('lots');
        const lotIndex = lots.findIndex(l => l.id === lotId);

        if (lotIndex !== -1) {
            const lot = lots[lotIndex];
            const delta = quantite - (Number(lot.quantite) || 0);
            const identiteModifiee = lot.arome !== arome || lot.format !== format || lot.dateProduction !== dateProduction
                || lot.dlv !== dlv || lot.dlc !== dlc;
            lot.arome = arome;
            lot.format = format;
            if (delta > 0) delete lot.coutMatiereUnitaire;
            lot.quantite = quantite;
            lot.dateProduction = dateProduction;
            lot.dlv = dlv;
            lot.dlc = dlc;

            // Traçabilité : les entrées d'historique du lot suivent la correction
            // (le numLot, imprimé sur les bouteilles, ne change jamais), et un
            // changement de quantité est journalisé comme ajustement signé.
            const history = DB.get('history') || [];
            let histChanged = false;
            if (identiteModifiee) {
                history.forEach(h => {
                    if (String(h.lotId) !== String(lot.id)) return;
                    h.arome = arome;
                    h.format = format;
                    h.productionDate = dateProduction;
                    if (h.dlv !== undefined || h.dlc !== undefined) {
                        h.dlv = dlv;
                        h.dlc = dlc;
                    }
                    histChanged = true;
                });
            }
            if (delta !== 0) {
                history.unshift(buildLotHistoryEntry('AJUST', lot, delta, { motif: 'correction', ...(note ? { note } : {}) }));
                histChanged = true;
            }

            if (!DB.setMany({ lots, ...(histChanged ? { history } : {}) }, 'correction')) return;
            modal.hide();
            const detail = delta !== 0 ? ` · ajustement de ${delta > 0 ? '+' : '−'}${Math.abs(delta)} bt` : '';
            showToast(`Correction du lot en attente de synchronisation${detail}`, 'warning');
            renderCurrentView();
        }
    } catch (e) {
        console.error('Error editing lot:', e);
        showToast('Erreur lors de la modification du lot', 'error');
    } finally {
        if (reenable) reenable();
    }
};
