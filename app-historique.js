// =============================================================================
// Historique des mouvements de stock (page #historique) : filtres, frise par
// jour, statistiques de production et suppression d'un mouvement.
// =============================================================================

// Applique/retire un filtre de l'historique (toggle) puis re-rend la page
const setHistFilter = (name, value) => {
    const key = 'hist' + name;
    const current = DB.getFilter(key) || '';
    DB.setFilter(key, current === value ? '' : value);
    renderHistorique();
};

// Helpers pour le calcul des litres de production
const resolveFormatContenance = (formatName, formats) => {
    if (!formatName) return 0;
    const lower = formatName.toLowerCase().trim();
    // Exact match (case-sensitive then case-insensitive)
    let fmt = formats.find(f => f.nom === formatName);
    if (fmt) { const c = Number(fmt.contenanceCl); if (isFinite(c) && c > 0) return c; }
    fmt = formats.find(f => f.nom.toLowerCase() === lower);
    if (fmt) { const c = Number(fmt.contenanceCl); if (isFinite(c) && c > 0) return c; }
    // No configured format matches — parse the label as a size string
    const cleaned = lower.replace(/\s+/g, '');
    const m = cleaned.match(/^(\d+(?:[.,]\d+)?)(cl|ml|l)$/);
    if (m) {
        const num = parseFloat(m[1].replace(',', '.'));
        if (isFinite(num) && num > 0) {
            if (m[2] === 'cl') return num;
            if (m[2] === 'ml') return num / 10;
            if (m[2] === 'l')  return num * 100;
        }
    }
    return 0;
};

const calcProductionLitres = (quantity, formatName, formats) => {
    const qty = Number(quantity);
    if (!isFinite(qty) || qty <= 0) return 0;
    const cl = resolveFormatContenance(formatName, formats);
    return cl > 0 ? qty * cl / 100 : 0;
};

// --- Page Historique de production : mouvements groupés par jour, filtres ---

const historiqueTypeLibelle = (e) => {
    if (e.type === 'vente')  return 'Vente directe';
    if (e.type === 'sortie') return SORTIE_MOTIFS[e.motif] || 'Sortie';
    if (e.type === 'ajust')  return 'Ajustement';
    return 'Production';
};

const historiqueJourLibelle = (key) => {
    const todayKey = getLocalDateISOString();
    const yesterdayKey = (() => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
        return d.toISOString().slice(0, 10);
    })();
    if (key === todayKey) return "Aujourd'hui";
    if (key === yesterdayKey) return 'Hier';
    if (key === 'na') return 'Date inconnue';
    const lbl = dateOnly(key).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long' });
    return lbl.charAt(0).toUpperCase() + lbl.slice(1);
};

// Test d'un mouvement selon les filtres et la recherche de la page
const historiqueFiltre = (f) => {
    const periodDays = parseInt(f.period, 10);
    const cutoff = !isNaN(periodDays) ? Date.now() - periodDays * 86400000 : null;
    return (e) => {
        if (f.type && e.type !== f.type)       return false;
        if (f.arome  && e.arome  !== f.arome)  return false;
        if (f.format && e.format !== f.format) return false;
        if (cutoff !== null && e.when < cutoff)      return false;
        if (f.query) {
            const hay = `${formatLotNumero(e.numLot || e.lotId)} ${e.numLot || ''} ${e.lotId || ''} ${e.arome || ''} ${e.format || ''} ${e.quantity || ''} ${SORTIE_MOTIFS[e.motif] || ''} ${e.clientLabel} ${e.note || ''}`;
            if (!includesText(hay, f.query)) return false;
        }
        return true;
    };
};

// Mouvements affichés, du plus récent au plus ancien. Les retours (RESTAURE-)
// restent hors de la timeline : les livraisons n'y figurent pas non plus. Ils
// sont visibles dans la traçabilité du lot.
const historiqueEntrees = (history, f) => {
    const clients = DB.get('clients') || [];
    const clientNomEntree = (e) => {
        if (!e.clientId && !e.clientNom) return '';
        const client = clients.find(c => c.id === e.clientId);
        return client ? getClientLabel(client) : (e.clientNom || '');
    };
    const correspond = historiqueFiltre(f);
    return history.map(r => {
        const type = getHistoryType(r);
        const delta = getHistoryDelta(r);
        const isVente = type === 'vente';
        const when = r.dateAdded ? new Date(r.dateAdded).getTime()
                   : r.productionDate ? new Date(r.productionDate).getTime() : 0;
        return { ...r, type, delta, isVente, when, clientLabel: clientNomEntree(r) };
    }).filter(e => e.type !== 'retour' && correspond(e)).sort((a, b) => b.when - a.when);
};

const historiqueEntreeHtml = (e, aromeColor) => {
    const lotNum = e.lotId ? '#' + escapeHtml(formatLotNumero(e.numLot || e.lotId)) : 'Lot ?';
    const color = safeColor(aromeColor[e.arome]);
    const notes = [
        e.type !== 'prod' && e.productionDate ? `prod. ${formatDate(e.productionDate)}` : '',
        e.clientLabel ? escapeHtml(e.clientLabel) : '',
        e.note ? escapeHtml(e.note) : ''
    ].filter(Boolean);
    return `
                        <div class="hist-entry is-${e.type}">
                            <span class="hist-entry-dot" style="background:${color}"></span>
                            <div class="hist-entry-main">
                                <div class="hist-entry-title">${escapeHtml(e.arome || '?')} <span class="hist-entry-format">${escapeHtml(e.format || '')}</span></div>
                                <div class="hist-entry-sub">
                                    <span class="hist-entry-tag tag-${e.type}">${escapeHtml(historiqueTypeLibelle(e))}</span>
                                    <button type="button" class="hist-entry-lot" data-click="show-lot-trace" data-id="${escapeHtml(String(e.lotId))}">${lotNum}</button>
                                    ${notes.map(n => `<span class="hist-entry-note">${n}</span>`).join('')}
                                </div>
                            </div>
                            <div class="hist-entry-qty ${e.delta < 0 ? 'neg' : 'pos'}">${e.delta < 0 ? '−' : '+'}${Math.abs(e.delta)}</div>
                            ${e.type === 'prod' || e.productionId ? '' : `<button type="button" class="hist-entry-del" title="Retirer de l’historique" aria-label="Retirer ce mouvement de l’historique" data-click="delete-hist-record" data-id="${escapeHtml(e.id)}">✕</button>`}
                        </div>`;
};

// Un bloc par jour, avec le total des entrées et des sorties
const historiqueJoursHtml = (entries, aromeColor) => {
    const dayKeys = [];
    const byDay = {};
    entries.forEach(e => {
        const key = e.when ? toLocalDayKey(e.when) : 'na';
        if (!byDay[key]) { byDay[key] = []; dayKeys.push(key); }
        byDay[key].push(e);
    });
    return dayKeys.map(key => {
        const dayEntries = byDay[key];
        const dPlus  = dayEntries.filter(e => e.delta > 0).reduce((s, e) => s + e.delta, 0);
        const dMoins = dayEntries.filter(e => e.delta < 0).reduce((s, e) => s - e.delta, 0);
        const meta = [dPlus ? `+${dPlus}` : '', dMoins ? `−${dMoins}` : ''].filter(Boolean).join('  ·  ');
        return `
            <div class="hist-day">
                <div class="hist-day-head">
                    <span class="hist-day-label">${historiqueJourLibelle(key)}</span>
                    <span class="hist-day-meta">${meta}</span>
                </div>
                <div class="hist-day-list">
                    ${dayEntries.map(e => historiqueEntreeHtml(e, aromeColor)).join('')}
                </div>
            </div>`;
    }).join('');
};

// --- Téléphone (v15.2) : une carte par lot, ses mouvements dans la fenêtre qu'elle ouvre ---

const HISTORIQUE_ACTIONS = { prod: 'produit', livraison: 'livré', vente: 'vendu', sortie: 'sorti', ajust: 'ajusté', retour: 'livraison annulée' };
const HISTORIQUE_MOTIFS = { echantillon: 'dégusté', casse: 'casse', destruction: 'détruit', correction: 'corrigé' };

// « vendu le 5 juin », avec l'année si ce n'est pas l'année en cours
const historiqueDernierLibelle = (it) => {
    const action = (it.kind === 'sortie' && HISTORIQUE_MOTIFS[it.motif]) || HISTORIQUE_ACTIONS[it.kind];
    const d = String(it.date || '').length > 10 ? new Date(it.date) : dateOnly(it.date);
    if (Number.isNaN(d.getTime())) return action;
    const annee = d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
    return `${action} le ${d.toLocaleDateString('fr-CH', { day: 'numeric', month: 'long', ...annee })}`;
};

// Lots dont un mouvement (livraisons comprises) correspond aux filtres, le plus
// récemment touché d'abord. Les tables sont réparties par lot une seule fois.
const historiqueLots = (entries, f) => {
    const tables = readLotTraceTables();
    const parLot = new Map();
    const pour = (id) => {
        const cle = String(id);
        if (!parLot.has(cle)) parLot.set(cle, { history: [], commandes: new Set() });
        return parLot.get(cle);
    };
    tables.history.forEach(h => pour(h.lotId).history.push(h));
    tables.commandes.forEach(cmd => (cmd.lotsUtilises || []).forEach(lu => pour(lu.lotId).commandes.add(cmd)));

    const retenus = new Set(entries.map(e => String(e.lotId)));
    const correspond = historiqueFiltre(f);
    const temps = (v) => { const ms = Date.parse(v || ''); return Number.isNaN(ms) ? 0 : ms; };
    const lots = [];
    parLot.forEach(({ history, commandes }, id) => {
        if (!retenus.has(id) && commandes.size === 0) return;
        const trace = getLotTraceData(id, { ...tables, history, commandes: [...commandes] });
        const garde = retenus.has(id) || trace.livraisonsClients.some(l => correspond({
            type: 'livraison', arome: trace.arome, format: trace.format, when: temps(l.date),
            lotId: id, numLot: trace.numLot, quantity: l.quantite, clientLabel: l.clientNom
        }));
        const dernier = traceJourneyItems(trace).at(-1);
        if (garde && dernier) lots.push({ trace, dernier, when: temps(dernier.date) });
    });
    return lots.sort((a, b) => b.when - a.when);
};

const historiqueLotCarteHtml = ({ trace, dernier }, aromeColor) => {
    const produit = trace.totalProduit;
    return carteTelHtml({
        click: 'fiche-historique', id: trace.lotId, couleur: aromeColor[trace.arome] || '#ccc',
        titre: `${trace.arome || '?'} ${trace.format || ''}`.trim(),
        valeur: produit > 0 ? `${twinFmtInt(trace.enStock)} / ${twinFmtInt(produit)} bt` : `${twinFmtInt(trace.enStock)} bt`,
        sous: `#${formatLotNumero(trace.numLot)}`,
        etat: historiqueDernierLibelle(dernier),
        pct: produit > 0 ? Math.min(100, Math.max(0, trace.enStock / produit * 100)) : null
    });
};

// Fenêtre d'un lot : tous ses mouvements, du plus récent au plus ancien
const showHistoriqueFiche = (lotId) => {
    const trace = getLotTraceData(lotId);
    const mouvements = traceJourneyItems(trace).reverse();
    if (mouvements.length === 0) return;
    const arome = (DB.get('aromes') || []).find(a => normalizeName(a.nom) === normalizeName(trace.arome));
    const reste = `${twinFmtInt(trace.enStock)} bt en stock`;
    showFiche(`#${formatLotNumero(trace.numLot)}`, {
        couleur: arome?.couleur || '#ccc',
        nom: `${trace.arome || '?'} ${trace.format || ''}`.trim(),
        etat: trace.totalProduit > 0 ? `${reste} sur ${twinFmtInt(trace.totalProduit)} produites` : reste,
        lignes: mouvements.map(it => [
            [it.date ? formatJourTrace(it.date) : 'Date inconnue', it.titre, it.note].filter(Boolean).join(' · '),
            `${it.commandeId ? `${commandeLienHtml({ id: it.commandeId, numero: it.commandeNumero })} · ` : ''}${it.delta < 0 ? '−' : '+'}${escapeHtml(twinFmtInt(Math.abs(it.delta)))} bt${it.effacable ? `
                <button type="button" class="hist-entry-del" title="Retirer de l’historique" aria-label="Retirer ce mouvement de l’historique" data-click="delete-hist-record" data-id="${escapeHtml(it.id)}">✕</button>` : ''}`
        ]),
        actions: `
            <button type="button" class="btn btn-secondary" data-click="close-modal">Fermer</button>
            <button type="button" class="btn btn-primary" data-click="show-lot-trace" data-id="${escapeHtml(trace.lotId)}">Tracer</button>`
    });
};

// Boutons à droite de la recherche : filtres repliés et menu de la page
let historiqueFiltresOuverts = false;
const basculerHistoriqueFiltres = () => {
    historiqueFiltresOuverts = !historiqueFiltresOuverts;
    renderHistorique();
    document.querySelector('[data-click="hist-filtres"]')?.focus();
};

const historiqueBoutonsHtml = (f) => {
    const actifs = [f.type, f.arome, f.format, f.period].filter(Boolean).length;
    return `
            <button type="button" class="btn btn-secondary seulement-mobile" data-click="hist-filtres" aria-expanded="${historiqueFiltresOuverts}" aria-controls="histFiltres">Filtrer${actifs ? ` (${actifs})` : ''}</button>
            <div class="seulement-mobile">${rowMenuHtml('historique', `
                <button type="button" data-click="nouveau-lot">Ajouter un lot</button>
                <button type="button" data-click="production-stats">Statistiques de production</button>
                <button type="button" data-click="ouvrir-journal-audit" data-scope="stock">Journal des modifications</button>`)}</div>`;
};

// Filtres par type, arôme, format et période
const historiqueFiltresHtml = (f, aromes, formats) => {
    const pill = (cle, actif, val, label) => `<button type="button" class="status-pill ${actif === val ? 'active' : ''}" data-click="set-hist-filter" data-key="${cle}" data-value="${escapeHtml(val)}">${label}</button>`;
    const aromesActifs  = aromes.filter(a => a.actif);
    const formatsActifs = formats.filter(x => x.actif);
    return `
        <div class="stock-pills-row">
            <span class="stock-pills-label">Type :</span>
            <button type="button" class="status-pill ${!f.type ? 'active' : ''}" data-click="set-hist-filter" data-key="Type" data-value="">Tout</button>
            ${pill('Type', f.type, 'prod', 'Production')}
            ${pill('Type', f.type, 'vente', 'Ventes')}
            ${pill('Type', f.type, 'sortie', 'Sorties')}
            ${pill('Type', f.type, 'ajust', 'Ajustements')}
        </div>

        ${aromesActifs.length > 0 ? `
        <div class="stock-pills-row">
            <span class="stock-pills-label">Arôme :</span>
            <button type="button" class="status-pill ${!f.arome ? 'active' : ''}" data-click="set-hist-filter" data-key="Arome" data-value="">Tous</button>
            ${aromesActifs.map(a => pill('Arome', f.arome, a.nom, escapeHtml(a.nom))).join('')}
        </div>` : ''}

        ${formatsActifs.length > 0 ? `
        <div class="stock-pills-row">
            <span class="stock-pills-label">Format :</span>
            <button type="button" class="status-pill ${!f.format ? 'active' : ''}" data-click="set-hist-filter" data-key="Format" data-value="">Tous</button>
            ${formatsActifs.map(x => pill('Format', f.format, x.nom, escapeHtml(x.nom))).join('')}
        </div>` : ''}

        <div class="stock-pills-row">
            <span class="stock-pills-label">Période :</span>
            <button type="button" class="status-pill ${!f.period ? 'active' : ''}" data-click="set-hist-filter" data-key="Period" data-value="">Tout</button>
            ${pill('Period', f.period, '7', '7 jours')}
            ${pill('Period', f.period, '30', '30 jours')}
            ${pill('Period', f.period, '90', '90 jours')}
        </div>`;
};

const renderHistorique = () => {
    const history = DB.get('history') || [];
    const aromes  = DB.get('aromes')  || [];
    const formats = DB.get('formats') || [];

    // Cumul production non filtré (pour la carte « litres produits »)
    const totalAllProductionLitres = history.filter(r => getHistoryType(r) === 'prod')
        .reduce((sum, r) => sum + calcProductionLitres(r.quantity, r.format, formats), 0);

    const rawQuery = (DB.getFilter('histQuery') || '').toString();
    const f = {
        query: rawQuery.trim(),
        type: DB.getFilter('histType') || '',   // '', 'prod', 'vente', 'sortie', 'ajust'
        arome: DB.getFilter('histArome') || '',
        format: DB.getFilter('histFormat') || '',
        period: DB.getFilter('histPeriod') || '' // '', '7', '30', '90'
    };
    const aromeColor = {};
    aromes.forEach(a => { aromeColor[a.nom] = a.couleur || '#ccc'; });

    const entries = historiqueEntrees(history, f);
    const totalVente = entries.filter(e =>  e.isVente).reduce((s, e) => s + (e.quantity || 0), 0);
    const vide = `<div class="commande-empty">${history.length === 0 ? "Aucun mouvement de production pour l'instant." : 'Aucun mouvement ne correspond aux filtres.'}</div>`;
    const listHtml = entries.length === 0 ? vide : historiqueJoursHtml(entries, aromeColor);
    const lots = historiqueLots(entries, f);

    const html = `
        ${pageToolbar(`<div class="hist-actions seulement-bureau">${actionsStockHtml}</div>`, stockSubTabs('historique'))}

        <div class="hist-summary seulement-bureau">
            <button type="button" class="hist-summary-stat hist-summary-stat-btn" data-click="production-stats" aria-label="Voir les statistiques de production">
                <span class="hist-summary-val pos">${totalAllProductionLitres.toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 0 })} L</span>
                <span class="hist-summary-lbl">litres produits</span>
            </button>
            <div class="hist-summary-stat">
                <span class="hist-summary-val neg">${totalVente}</span>
                <span class="hist-summary-lbl">vendues (directes)</span>
            </div>
            <div class="hist-summary-stat">
                <span class="hist-summary-val">${entries.length}</span>
                <span class="hist-summary-lbl">mouvement${entries.length !== 1 ? 's' : ''}</span>
            </div>
        </div>

        <div class="hist-recherche">
        <div class="stock-search" id="histSearch">
            <svg class="stock-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="search" id="histSearchInput"
                   placeholder="Rechercher un lot, arôme, format…"
                   aria-label="Rechercher dans l'historique"
                   value="${escapeHtml(rawQuery)}"
                   data-live-search="histQuery">
        </div>${historiqueBoutonsHtml(f)}
        </div>
        <div class="hist-filtres${historiqueFiltresOuverts ? ' is-ouvert' : ''}" id="histFiltres">${historiqueFiltresHtml(f, aromes, formats)}</div>

        <div class="hist-lots seulement-mobile">
            ${lots.length === 0 ? vide : lots.map(l => historiqueLotCarteHtml(l, aromeColor)).join('')}
        </div>
        <div class="hist-timeline seulement-bureau">
            ${listHtml}
        </div>
    `;

    safeRender(html);
};

const showProductionStatsModal = () => {
    const history = DB.get('history') || [];
    const formats = DB.get('formats') || [];

    // Production entries only (exclure ventes, sorties, ajustements et retours)
    const prodEntries = history.filter(r => getHistoryType(r) === 'prod');

    // Normaliser chaque quantity une seule fois : Number + Number.isFinite + strictement positif
    const validEntries = [];
    for (const e of prodEntries) {
        const n = Number(e.quantity);
        const q = Number.isFinite(n) && n > 0 ? n : 0;
        if (q > 0) validEntries.push({ ...e, _q: q });
    }

    const totalBottles = validEntries.reduce((s, e) => s + e._q, 0);
    const totalLitres  = validEntries.reduce((s, e) => s + calcProductionLitres(e._q, e.format, formats), 0);
    const totalMvt     = validEntries.length;

    const fmtL = (v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

    // Aggregations
    const byArome  = {};
    const byFormat = {};
    const cross    = {};

    validEntries.forEach(e => {
        const a = e.arome || 'Inconnu';
        const f = e.format || 'Inconnu';
        const q = e._q;
        const l = calcProductionLitres(q, e.format, formats);

        if (!byArome[a])  byArome[a]  = { bottles: 0, litres: 0 };
        byArome[a].bottles  += q;
        byArome[a].litres   += l;

        if (!byFormat[f]) byFormat[f] = { bottles: 0, litres: 0 };
        byFormat[f].bottles += q;
        byFormat[f].litres  += l;

        const key = a + '\x00' + f;
        if (!cross[key]) cross[key] = { arome: a, format: f, bottles: 0, litres: 0 };
        cross[key].bottles += q;
        cross[key].litres  += l;
    });

    const makeRows = (map, cols) => {
        const keys = Object.keys(map);
        if (keys.length === 0) {
            return `<tr><td colspan="${cols}" class="text-center text-muted" style="padding:16px;">Aucune donnée</td></tr>`;
        }
        return keys.sort((a, b) => a.localeCompare(b)).map(k => {
            const d = map[k];
            if ('arome' in d && 'format' in d) {
                // cross row has arome+format keys
                return `<tr><td>${escapeHtml(d.arome)}</td><td>${escapeHtml(d.format)}</td><td>${d.bottles}</td><td>${fmtL(d.litres)} L</td></tr>`;
            }
            return `<tr><td>${escapeHtml(k)}</td><td>${d.bottles}</td><td>${fmtL(d.litres)} L</td></tr>`;
        }).join('');
    };

    const aromeRows  = makeRows(byArome, 3);
    const formatRows = makeRows(byFormat, 3);
    const crossRows  = makeRows(cross, 4);

    const body = `
        <div class="prod-stats-dashboard">
            <div class="prod-stats-kpis">
                <div class="prod-stats-kpi"><span class="prod-stats-kpi-val">${fmtL(totalLitres)} L</span><span class="prod-stats-kpi-lbl">Litres produits</span></div>
                <div class="prod-stats-kpi"><span class="prod-stats-kpi-val">${totalBottles}</span><span class="prod-stats-kpi-lbl">Bouteilles produites</span></div>
                <div class="prod-stats-kpi"><span class="prod-stats-kpi-val">${totalMvt}</span><span class="prod-stats-kpi-lbl">Mouvements</span></div>
            </div>

            <h4 class="prod-stats-title">Par arôme</h4>
            <div class="table-container">
                <table>
                    <thead><tr><th>Arôme</th><th>Bouteilles</th><th>Litres</th></tr></thead>
                    <tbody>${aromeRows}</tbody>
                </table>
            </div>

            <h4 class="prod-stats-title">Par format / taille</h4>
            <div class="table-container">
                <table>
                    <thead><tr><th>Format</th><th>Bouteilles</th><th>Litres</th></tr></thead>
                    <tbody>${formatRows}</tbody>
                </table>
            </div>

            <h4 class="prod-stats-title">Par arôme et format</h4>
            <div class="table-container">
                <table>
                    <thead><tr><th>Arôme</th><th>Format</th><th>Bouteilles</th><th>Litres</th></tr></thead>
                    <tbody>${crossRows}</tbody>
                </table>
            </div>
        </div>
    `;

    modal.show('Statistiques de production cumulées', body, '', 'large');
};

const deleteHistoryRecord = (recordId) => {
    const session = _appSessionGen;
    const record = DB.get('history').find(r => r.id === recordId);
    if (!record) return;
    if (getHistoryType(record) === 'prod' || record.productionId) {
        showToast('Une production ne peut pas être effacée ligne par ligne. Utilisez le journal de production ou corrigez le lot.', 'warning');
        return;
    }
    confirmDialog(
        'Retirer ce mouvement de l’historique ? Le retrait concerne uniquement l’historique. Le mouvement d’origine sera conservé dans le journal des modifications après synchronisation.',
        { danger: true, title: 'Retirer un mouvement', confirmLabel: 'Retirer le mouvement' }
    ).then(ok => {
        if (!ok || session !== _appSessionGen) return;
        const history = DB.get('history');
        const index = history.findIndex(r => r.id === recordId);
        if (index < 0 || !v11Equal(record, history[index])) {
            showToast('Le mouvement a changé. Suppression annulée.', 'warning');
            return;
        }
        history.splice(index, 1);
        if (!DB.set('history', history)) return;
        showToast('Retrait du mouvement en attente de synchronisation.', 'warning');
        renderCurrentView();
    });
};
