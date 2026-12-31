// =============================================================================
// Traçabilité des bouteilles : parcours complet d'un lot (Tracer) et rappel
// d'un numéro de lot (destinataires, lots d'ingrédients utilisés).
// =============================================================================

// --- Traçabilité des bouteilles : parcours complet d'un lot ---
const readLotTraceTables = () => ({
    lots: DB.get('lots') || [],
    history: DB.get('history') || [],
    commandes: DB.get('commandes') || [],
    clients: DB.get('clients') || [],
    livraisons: DB.get('livraisons') || []
});

const getLotTraceData = (lotId, tables = readLotTraceTables()) => {
    const idStr = String(lotId);
    const { lots, history, commandes, clients, livraisons } = tables;

    const lot = lots.find(l => String(l.id) === idStr) || null;

    const entries = history.filter(h => String(h.lotId) === idStr);
    const ofType = (type) => entries.filter(h => getHistoryType(h) === type);
    const sumQty = (list) => list.reduce((s, h) => s + (Number(h.quantity) || 0), 0);

    const productions = ofType('prod');
    const ventes = ofType('vente');
    const sorties = ofType('sortie');
    const ajustements = ofType('ajust');
    const retours = ofType('retour');

    const totalProduit = sumQty(productions);
    const totalVenteDirecte = sumQty(ventes);
    const totalSorties = sumQty(sorties);
    const totalAjustements = sumQty(ajustements);
    const totalRetours = sumQty(retours);

    const livraisonsClients = [];
    commandes.forEach(cmd => {
        (cmd.lotsUtilises || []).forEach(lu => {
            if (String(lu.lotId) !== idStr || !(lu.quantite > 0)) return;
            const client = clients.find(c => c.id === cmd.clientId);
            const bl = livraisons.find(l => l.commandeId === cmd.id);
            livraisonsClients.push({
                date: cmd.dateLivraisonEffective || cmd.dateLivraison || '',
                dateEffective: !!cmd.dateLivraisonEffective,
                commandeId: cmd.id,
                commandeNumero: getCommandeNumero(cmd),
                clientId: cmd.clientId || '',
                clientNom: getClientLabelForTrace(client, cmd.clientLivraison),
                clientLivraison: cmd.clientLivraison || null,
                numeroBL: bl?.numeroBL || cmd.numeroBL || '',
                quantite: lu.quantite,
                numLot: lu.numLot || '',
                arome: lu.arome || '',
                format: lu.format || '',
                dateProduction: lu.dateProduction || '',
                dlv: lu.dlv || '',
                dlc: lu.dlc || ''
            });
        });
    });
    livraisonsClients.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
    const totalLivre = livraisonsClients.reduce((s, l) => s + l.quantite, 0);

    // Infos de référence : lot en stock, puis production la plus ancienne, puis
    // toute autre trace (les entrées récentes portent DLV/DLC, les livraisons aussi)
    // Traçabilité amont (v12.9) : lots d'ingrédients des productions de ce lot,
    // une fois par production (quantités pour toute la production, tous formats)
    const productionsVues = new Set();
    const ingredients = [];
    productions.forEach(p => {
        if (!Array.isArray(p.ingredients)) return;
        const cle = p.productionId || p.id;
        if (productionsVues.has(cle)) return;
        productionsVues.add(cle);
        p.ingredients.forEach((ing, index) => ingredients.push({ ...ing, ligneIngredient: index, productionId: cle, dateProduction: p.productionDate || '' }));
    });

    const sources = [lot, ...productions.slice().reverse(), ...livraisonsClients, ...ventes, ...sorties, ...ajustements, ...retours].filter(Boolean);
    const first = (...fields) => {
        for (const s of sources) {
            for (const f of fields) { if (s[f]) return s[f]; }
        }
        return '';
    };

    return {
        lotId: idStr,
        numLot: first('numLot') || idStr,
        lot,
        arome: first('arome'),
        format: first('format'),
        dateProduction: first('dateProduction', 'productionDate'),
        dlv: first('dlv'),
        dlc: first('dlc'),
        enStock: lot ? (Number(lot.quantite) || 0) : 0,
        bloque: !!lot?.bloque,
        motifBlocage: lot?.motifBlocage || '',
        dateBlocage: lot?.dateBlocage || '',
        totalProduit,
        totalLivre,
        totalVenteDirecte,
        totalSorties,
        totalAjustements,
        totalRetours,
        livraisonsClients,
        productions,
        ventes,
        sorties,
        ajustements,
        retours,
        ingredients
    };
};

// Tableau des lots d'ingrédients utilisés (Tracer et Rappel du lot)
const ingredientsTraceHtml = (ingredients, totalProduit) => {
    if (ingredients.length === 0) {
        return totalProduit > 0
            ? '<p class="text-muted">Lots d\'ingrédients non suivis pour ce lot.</p>'
            : '';
    }
    return `<div class="trace-scroll"><table class="details-table">
        <thead><tr><th>Ingrédient</th><th>N° de lot</th><th>Fournisseur</th><th>Quantité</th></tr></thead>
        <tbody>
            ${ingredients.map(ing => `<tr>
                <td>${escapeHtml(ing.article || '?')}</td>
                <td>${ing.numLot ? `<code class="inv-lot-num">${escapeHtml(ing.numLot)}</code>` : '<span class="text-muted">sans n° de lot</span>'}</td>
                <td>${ing.fournisseur ? escapeHtml(ing.fournisseur) : '—'}</td>
                <td>${escapeHtml(invFmtQtePrecis(ing.quantite, ing.unite))}</td>
            </tr>`).join('')}
        </tbody>
    </table></div>`;
};

// Bouteilles non expliquées : produit + ajustements − livré − vendu − sorti − stock.
// Les retours (commandes restaurées) n'entrent pas dans le bilan : la livraison
// annulée a déjà disparu des livraisons et le stock a été re-crédité.
const getLotTraceEcart = (t) => t.totalProduit > 0
    ? t.totalProduit + t.totalAjustements - t.totalLivre - t.totalVenteDirecte - t.totalSorties - t.enStock
    : null;

const formatJourTrace = (value) => {
    if (!value) return '—';
    const s = String(value);
    return s.length > 10 ? new Date(s).toLocaleDateString('fr-CH') : formatDate(s);
};

// « il y a 12 j », « dans 3 j », « aujourd'hui » (dates de la frise du lot)
const traceRelativeDay = (value) => {
    const days = twinDaysUntil(value);
    if (days === null) return '';
    if (days === 0) return "aujourd'hui";
    return days > 0 ? `dans ${twinFmtInt(days)} j` : `il y a ${twinFmtInt(-days)} j`;
};

// Badge d'état du lot en tête de la fiche de traçabilité
const traceStatusBadge = (t) => {
    if (!t.lot) return '<span class="trace-status trace-status--neutral">Épuisé</span>';
    if (t.bloque) return '<span class="trace-status trace-status--danger">Bloqué</span>';
    const status = getLotStatus(t.lot);
    const [cls, label] = {
        ok: ['success', 'Vendable'],
        warning: ['warning', getLotStatusLabel('warning', t.lot)],
        invendable: ['danger', 'Invendable'],
        expired: ['danger', 'Expiré']
    }[status] || ['neutral', status];
    return `<span class="trace-status trace-status--${cls}">${escapeHtml(label)}</span>`;
};

// Parcours chronologique du lot : production, livraisons, ventes, sorties, ajustements, retours
// (id, motif, note, effacable : fenêtre d'un lot de l'Historique sur téléphone)
const traceJourneyItems = (t) => {
    const temps = (v) => { const ms = Date.parse(v || ''); return Number.isNaN(ms) ? 0 : ms; };
    const items = [];
    t.productions.forEach(p => items.push({
        kind: 'prod', date: p.productionDate || p.dateAdded, titre: 'Production', detail: '', delta: Number(p.quantity) || 0
    }));
    t.livraisonsClients.forEach(l => items.push({
        kind: 'livraison',
        date: l.date,
        titre: l.clientNom || 'Client',
        detail: [
            l.commandeNumero ? `Cmd #${l.commandeNumero}` : '',
            l.numeroBL ? `BL ${l.numeroBL}` : '',
            l.date && !l.dateEffective ? 'livraison prévue' : ''
        ].filter(Boolean).join(' · '),
        delta: -(Number(l.quantite) || 0),
        commandeId: l.commandeId,
        commandeNumero: l.commandeNumero
    }));
    [...t.ventes, ...t.sorties, ...t.ajustements].forEach(h => {
        const type = getHistoryType(h);
        const titre = type === 'vente' ? 'Vente directe'
            : type === 'ajust' ? `Ajustement${h.motif && h.motif !== 'correction' ? ` (${SORTIE_MOTIFS[h.motif] || h.motif})` : ''}`
            : SORTIE_MOTIFS[h.motif] || 'Sortie';
        items.push({ kind: type, date: h.dateAdded, titre, detail: [h.clientNom, h.note].filter(Boolean).join(' — '), delta: getHistoryDelta(h), id: h.id, motif: h.motif, note: [h.clientNom, h.note].filter(Boolean).join(' — '), effacable: !h.productionId });
    });
    t.retours.forEach(r => items.push({
        kind: 'retour',
        date: r.dateAdded,
        titre: `Livraison annulée${r.clientNom ? ` — ${r.clientNom}` : ''}`,
        detail: [r.commandeNumero ? `Cmd #${r.commandeNumero}` : '', r.numeroBL ? `BL ${r.numeroBL}` : '', 're-crédité en stock'].filter(Boolean).join(' · '),
        delta: Number(r.quantity) || 0
    }));
    return items.sort((a, b) => temps(a.date) - temps(b.date));
};

const traceBt = (n) => `${twinFmtInt(n)} bt`;

// Dates du lot (production, DLV, DLC) avec leur échéance
const traceDatesHtml = (t) => {
    const dates = [['Production', t.dateProduction], ['DLV', t.dlv], ['DLC', t.dlc]]
        .filter(([, d]) => d && isValidDateOnly(d));
    return dates.length === 0 ? '' : `
        <div class="trace-dates">${dates.map(([label, d]) => `
            <div class="trace-date">
                <span class="trace-date-label">${escapeHtml(label)}</span>
                <span class="trace-date-value">${escapeHtml(formatDate(d))}</span>
                <span class="trace-date-rel">${escapeHtml(traceRelativeDay(d))}</span>
            </div>`).join('')}
        </div>`;
};

// Où sont passées les bouteilles : livré, vendu, sorti, en stock
const traceFluxHtml = (t) => {
    const parts = [
        { cls: 'livre', label: 'Livré aux clients', n: t.totalLivre },
        { cls: 'vente', label: 'Ventes directes', n: t.totalVenteDirecte },
        { cls: 'sortie', label: 'Autres sorties', n: t.totalSorties },
        { cls: 'stock', label: 'En stock', n: t.enStock }
    ].filter(p => p.n > 0);
    const base = parts.reduce((s, p) => s + p.n, 0);
    return base === 0 ? '' : `
        <div class="trace-flow-bar" role="img" aria-label="${escapeHtml(parts.map(p => `${p.label} ${traceBt(p.n)}`).join(', '))}">
            ${parts.map(p => `<span class="trace-flow-seg trace-flow-seg--${p.cls}" style="flex-grow:${safeNumAttr(p.n)}"></span>`).join('')}
        </div>
        <ul class="trace-flow-legend">
            ${parts.map(p => `<li><span class="trace-flow-dot trace-flow-seg--${p.cls}"></span>${escapeHtml(p.label)} <strong>${escapeHtml(traceBt(p.n))}</strong></li>`).join('')}
        </ul>`;
};

// Mouvement de la frise : production, livraison, vente, sortie, ajustement, retour
const traceEtapeHtml = (it) => {
    const qte = `${it.delta < 0 ? '−' : '+'}${twinFmtInt(Math.abs(it.delta))} bt`;
    const titre = it.commandeId
        ? `<button type="button" class="trace-journey-link" data-click="show-commande-details" data-id="${escapeHtml(it.commandeId)}">${escapeHtml(it.titre)}</button>`
        : escapeHtml(it.titre);
    return `
                <li class="trace-journey-item trace-journey-item--${escapeHtml(it.kind)}">
                    <span class="trace-journey-dot" aria-hidden="true"></span>
                    <div class="trace-journey-main">
                        <div class="trace-journey-title">${titre}</div>
                        <div class="trace-journey-meta">${escapeHtml([it.date ? formatJourTrace(it.date) : 'date inconnue', it.detail].filter(Boolean).join(' · '))}</div>
                    </div>
                    <span class="trace-journey-qty${it.delta < 0 ? ' is-out' : ''}">${escapeHtml(qte)}</span>
                </li>`;
};

const traceParcoursHtml = (t) => {
    const parcours = traceJourneyItems(t);
    return parcours.length === 0
        ? '<p class="text-muted">Aucun mouvement enregistré pour ce lot.</p>'
        : `<ol class="trace-journey">${parcours.map(traceEtapeHtml).join('')}</ol>`;
};

// Indicateurs (produit, livré, vendu ou sorti, stock), ajustements et écart inexpliqué
const traceBilanHtml = (t) => {
    const ecart = getLotTraceEcart(t);
    const sorti = t.totalVenteDirecte + t.totalSorties;
    const kpi = (label, value, extra = '') => `
        <div class="trace-kpi${extra}">
            <span class="trace-kpi-value">${value}</span>
            <span class="trace-kpi-label">${escapeHtml(label)}</span>
        </div>`;
    return `
            <div class="trace-kpis">
                ${t.totalProduit > 0 ? kpi('Produit', escapeHtml(traceBt(t.totalProduit))) : ''}
                ${kpi('Livré', escapeHtml(traceBt(t.totalLivre)))}
                ${kpi('Vendu / sorti', escapeHtml(traceBt(sorti)))}
                ${kpi('En stock', t.lot ? escapeHtml(traceBt(t.enStock)) : 'Épuisé', ' trace-kpi--stock')}
            </div>
            ${traceFluxHtml(t)}
            ${t.totalAjustements !== 0 ? `<p class="trace-note">Ajustements de quantité : ${t.totalAjustements > 0 ? '+' : '−'}${escapeHtml(traceBt(Math.abs(t.totalAjustements)))}</p>` : ''}
            ${ecart !== null && ecart !== 0 ? `<p class="trace-alert">Écart non expliqué : <strong>${escapeHtml(traceBt(ecart))}</strong> (produit + ajustements − livré − vendu − sorti − stock)</p>` : ''}`;
};

const showLotTraceModal = (lotId) => {
    const t = getLotTraceData(lotId);
    if (!t.arome && t.livraisonsClients.length === 0 && t.totalProduit === 0) {
        showToast('Aucune donnée de traçabilité pour ce lot', 'error');
        return;
    }

    const numLotAffiche = formatLotNumero(t.numLot || t.lotId);
    const arome = (DB.get('aromes') || []).find(a => normalizeName(a.nom) === normalizeName(t.arome));
    // Frise Prod. → DLV → DLC (lot encore en stock)
    const datesLot = { dateProduction: t.dateProduction, dlv: t.dlv, dlc: t.dlc };
    const ingredientsHtml = t.ingredients.length || t.totalProduit > 0
        ? `<section class="trace-section"><h4 class="trace-section-title">Ingrédients utilisés</h4>${ingredientsTraceHtml(t.ingredients, t.totalProduit)}</section>`
        : '';

    modal.show(`Traçabilité lot #${numLotAffiche}`, `
        <div class="trace-sheet">
            <div class="trace-hero">
                <span class="trace-hero-swatch" style="background:${safeColor(arome?.couleur)}" aria-hidden="true"></span>
                <div class="trace-hero-text">
                    <div class="trace-hero-name">${escapeHtml(t.arome || '?')}</div>
                    <div class="trace-hero-sub">${escapeHtml(t.format || '?')} · lot #${escapeHtml(numLotAffiche)}</div>
                    ${t.lot ? `<div class="trace-hero-sub">Coût matières moyen · ${estMontantConnu(t.lot.coutMatiereUnitaire) ? `${escapeHtml(formatChfUnitaire(t.lot.coutMatiereUnitaire))} / bt` : 'indisponible'}</div>` : ''}
                </div>
                ${traceStatusBadge(t)}
            </div>

            ${t.bloque ? `<p class="trace-alert trace-alert-danger"><strong>Lot bloqué</strong>${t.motifBlocage ? ` — ${escapeHtml(t.motifBlocage)}` : ''}${t.dateBlocage ? ` (depuis le ${formatJourTrace(t.dateBlocage)})` : ''}</p>` : ''}

            <div class="trace-life">
                ${t.lot ? lotShelfLifeHtml(datesLot) : ''}
                ${traceDatesHtml(t)}
            </div>
${traceBilanHtml(t)}

            <section class="trace-section">
                <h4 class="trace-section-title">Parcours du lot</h4>
                ${traceParcoursHtml(t)}
            </section>
            ${ingredientsHtml}
        </div>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Fermer</button>
        ${t.lot && t.enStock > 0 ? `<button class="btn btn-secondary" data-click="sell-lot" data-id="${escapeHtml(t.lotId)}">Sortie de stock</button>` : ''}
        <button class="btn btn-primary" data-click="show-lot-rappel" data-num="${escapeHtml(String(t.numLot || t.lotId))}">Rappel du lot (tous formats)</button>
    `);
};

// --- Rappel de lot : vue consolidée d'un numéro de lot (tous formats) ---
const getLotRappelData = (numLot) => {
    const key = normLotNumero(numLot);
    const tables = readLotTraceTables();
    const { lots, history, commandes, clients, livraisons } = tables;

    const correspond = (num, id) => !!key && normLotNumero(num || id) === key;
    const ids = new Set();
    lots.forEach(l => { if (correspond(l.numLot, l.id)) ids.add(String(l.id)); });
    history.forEach(h => { if (h.lotId && correspond(h.numLot, h.lotId)) ids.add(String(h.lotId)); });
    commandes.forEach(c => (c.lotsUtilises || []).forEach(lu => { if (lu.lotId && correspond(lu.numLot, lu.lotId)) ids.add(String(lu.lotId)); }));
    livraisons.forEach(l => (l.lotsTraces || []).forEach(t => { if (t.lotId && correspond(t.numLot, t.lotId)) ids.add(String(t.lotId)); }));

    const traces = [...ids].map(id => getLotTraceData(id, tables))
        .sort((a, b) => `${a.arome} ${a.format}`.localeCompare(`${b.arome} ${b.format}`, 'fr'));

    const uniq = (list) => [...new Set(list.filter(Boolean))];
    const sum = (field) => traces.reduce((s, t) => s + (Number(t[field]) || 0), 0);
    const coordonnees = (clientId, snapshot) => {
        const client = clients.find(c => c.id === clientId);
        const src = client || snapshot || {};
        return {
            clientNom: getClientLabelForTrace(client, snapshot),
            adresse: [src.adresse, src.npa].filter(Boolean).join(', '),
            coord: src.coord || ''
        };
    };

    const livraisonsClients = traces
        .flatMap(t => t.livraisonsClients.map(l => ({ ...l, ...coordonnees(l.clientId, l.clientLivraison) })))
        .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
    const sorties = traces
        .flatMap(t => [...t.ventes, ...t.sorties, ...t.ajustements])
        .map(h => ({ ...h, type: getHistoryType(h), ...(h.clientId || h.clientNom ? coordonnees(h.clientId, { nom: h.clientNom }) : { clientNom: '', adresse: '', coord: '' }) }))
        .sort((a, b) => new Date(a.dateAdded || 0) - new Date(b.dateAdded || 0));
    const retours = traces.flatMap(t => t.retours)
        .sort((a, b) => new Date(a.dateAdded || 0) - new Date(b.dateAdded || 0));
    // Lots d'ingrédients : une production couvre tous les formats du numéro
    const productionsVues = new Set();
    const ingredients = traces.flatMap(t => t.ingredients).filter(ing => {
        const cle = JSON.stringify([ing.productionId, ing.ligneIngredient]);
        if (productionsVues.has(cle)) return false;
        productionsVues.add(cle);
        return true;
    });

    const destinataires = uniq([
        ...livraisonsClients.map(l => l.clientId || l.clientNom),
        ...sorties.filter(s => s.clientId || s.clientNom).map(s => s.clientId || s.clientNom)
    ]);

    return {
        numLot: String(numLot ?? ''),
        numLotAffiche: formatLotNumero(numLot),
        traces,
        aromes: uniq(traces.map(t => t.arome)),
        datesProduction: uniq(traces.map(t => t.dateProduction)),
        dlvs: uniq(traces.map(t => t.dlv)),
        dlcs: uniq(traces.map(t => t.dlc)),
        totalProduit: sum('totalProduit'),
        totalLivre: sum('totalLivre'),
        totalVenteDirecte: sum('totalVenteDirecte'),
        totalSorties: sum('totalSorties'),
        totalAjustements: sum('totalAjustements'),
        enStock: sum('enStock'),
        nbDestinataires: destinataires.length,
        livraisonsClients,
        sorties,
        retours,
        ingredients,
        lotsEnStock: lots.filter(l => ids.has(String(l.id)))
    };
};

// Coordonnées libres d'un client : e-mails et numéros de téléphone deviennent cliquables
const linkifyContact = (text) => {
    const re = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(\+?\d[\d ./-]{7,}\d)/g;
    const s = String(text || '');
    let html = '';
    let last = 0;
    s.replace(re, (m, email, tel, offset) => {
        html += escapeHtml(s.slice(last, offset));
        html += email
            ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
            : `<a href="tel:${escapeHtml(tel.replace(/[^\d+]/g, ''))}">${escapeHtml(tel)}</a>`;
        last = offset + m.length;
        return m;
    });
    return html + escapeHtml(s.slice(last));
};

// Destinataires du rappel, regroupés par client : livraisons et sorties nominatives
const rappelDestinataires = (r) => {
    const groupes = new Map();
    const groupe = (clientId, clientNom, adresse, coord) => {
        const cle = clientId || `nom:${normalizeName(clientNom)}`;
        if (!groupes.has(cle)) groupes.set(cle, { clientNom, adresse, coord, total: 0, envois: [] });
        const g = groupes.get(cle);
        if (!g.adresse && adresse) g.adresse = adresse;
        if (!g.coord && coord) g.coord = coord;
        return g;
    };
    r.livraisonsClients.forEach(l => {
        const g = groupe(l.clientId, l.clientNom, l.adresse, l.coord);
        g.total += Number(l.quantite) || 0;
        // Une commande livrée en plusieurs formats : une seule ligne
        const meme = l.commandeId ? g.envois.find(e => e.commandeId === l.commandeId) : null;
        if (meme) {
            meme.parFormat.push({ format: l.format, quantite: Number(l.quantite) || 0 });
            return;
        }
        g.envois.push({
            date: l.date,
            libelle: [l.commandeNumero ? `Cmd #${l.commandeNumero}` : 'Livraison', l.numeroBL ? `BL ${l.numeroBL}` : '', l.date && !l.dateEffective ? 'prévue' : ''].filter(Boolean).join(' · '),
            commandeId: l.commandeId,
            parFormat: [{ format: l.format, quantite: Number(l.quantite) || 0 }]
        });
    });
    r.sorties.filter(s => s.type !== 'ajust' && (s.clientId || s.clientNom)).forEach(s => {
        const g = groupe(s.clientId, s.clientNom, s.adresse, s.coord);
        const q = Math.abs(getHistoryDelta(s));
        g.total += q;
        g.envois.push({ date: s.dateAdded, libelle: [s.type === 'vente' ? 'Vente directe' : (SORTIE_MOTIFS[s.motif] || 'Sortie'), s.note].filter(Boolean).join(' · '), parFormat: [{ format: s.format, quantite: q }] });
    });
    return [...groupes.values()].sort((a, b) => b.total - a.total || String(a.clientNom).localeCompare(String(b.clientNom), 'fr'));
};

// Étape du plan de rappel : bloquer le stock, prévenir les destinataires, archiver
const rappelEtapeHtml = (etat, titre, texte, action = '') => `
        <li class="rappel-step rappel-step--${etat}">
            <span class="rappel-step-dot" aria-hidden="true">${etat === 'done' ? '✓' : ''}</span>
            <div class="rappel-step-main">
                <div class="rappel-step-title">${escapeHtml(titre)}</div>
                <div class="rappel-step-text">${escapeHtml(texte)}</div>
            </div>
            ${action}
        </li>`;

const rappelPlanHtml = (r, stock, destinataires, anonymes) => {
    const { lotsBloques, btBloques, btLibres } = stock;
    const numAttr = escapeHtml(r.numLot);
    const etape = rappelEtapeHtml;
    return `
        <ol class="rappel-plan">
            ${btLibres > 0
        ? etape('todo', 'Bloquer le stock restant', `${traceBt(btLibres)} encore vendables ou livrables${btBloques > 0 ? ` (${traceBt(btBloques)} déjà bloquées)` : ''}.`,
            `<button type="button" class="btn btn-sm btn-primary" data-click="bloquer-lot" data-num="${numAttr}">Bloquer ${escapeHtml(traceBt(btLibres))}</button>`)
        : btBloques > 0
            ? etape('done', 'Stock bloqué', `${traceBt(btBloques)} bloquées${lotsBloques[0].motifBlocage ? ` : ${lotsBloques[0].motifBlocage}` : ''}.`,
                `<button type="button" class="btn btn-sm btn-ghost" data-click="debloquer-lot" data-num="${numAttr}">Débloquer</button>`)
            : etape('done', 'Aucun stock restant', 'Toutes les bouteilles de ce lot sont sorties du stock.')}
            ${destinataires.length > 0
        ? etape('todo', 'Prévenir les destinataires', `${dashPlural(destinataires.length, 'client')} à contacter (${traceBt(destinataires.reduce((s, d) => s + d.total, 0))}), coordonnées ci-dessous.${anonymes > 0 ? ` ${traceBt(anonymes)} vendues sans client connu.` : ''}`)
        : etape('done', 'Aucun destinataire connu', anonymes > 0 ? `${traceBt(anonymes)} sorties sans client enregistré.` : 'Aucune bouteille de ce lot n\'a quitté l\'atelier.')}
            ${etape('todo', 'Archiver le dossier', 'Export Excel : synthèse, formats, ingrédients, clients et sorties.',
        `<button type="button" class="btn btn-sm btn-secondary" data-click="export-lot-rappel" data-num="${numAttr}">Exporter Excel</button>`)}
        </ol>`;
};

const rappelDestinataireHtml = (d) => `
                <article class="rappel-client">
                    <div class="rappel-client-head">
                        <span class="rappel-client-name">${escapeHtml(d.clientNom || 'Client')}</span>
                        <span class="cmd-line-qty">${escapeHtml(traceBt(d.total))}</span>
                    </div>
                    ${d.adresse ? `<div class="rappel-client-info">${escapeHtml(d.adresse)}</div>` : ''}
                    <div class="rappel-client-info">${d.coord ? linkifyContact(d.coord) : '<span class="text-muted">Pas de coordonnées enregistrées</span>'}</div>
                    <ul class="rappel-client-envois">${d.envois.map(e => `
                        <li>
                            <span>${escapeHtml(e.date ? formatJourTrace(e.date) : '—')}</span>
                            ${e.commandeId
        ? `<button type="button" class="trace-journey-link" data-click="show-commande-details" data-id="${escapeHtml(e.commandeId)}">${escapeHtml(e.libelle)}</button>`
        : `<span>${escapeHtml(e.libelle)}</span>`}
                            <span class="rappel-client-envoi-qty">${escapeHtml(e.parFormat.map(f => `${f.format || '?'} · ${traceBt(f.quantite)}`).join(', '))}</span>
                        </li>`).join('')}
                    </ul>
                </article>`;

const rappelDestinatairesHtml = (destinataires) => (destinataires.length === 0 ? '' : `
        <section class="trace-section">
            <h4 class="trace-section-title">Destinataires à contacter</h4>
            <div class="rappel-clients">${destinataires.map(rappelDestinataireHtml).join('')}
            </div>
        </section>`);

const rappelFormatsHtml = (r, couleurDe) => `
        <section class="trace-section">
            <h4 class="trace-section-title">Par format</h4>
            <ul class="cmd-lots">${r.traces.map(t => `
                <li>
                    <button type="button" class="cmd-lot rappel-format" data-click="show-lot-trace" data-id="${escapeHtml(t.lotId)}" aria-label="${escapeHtml(`Traçabilité ${t.arome || ''} ${t.format || ''}`)}">
                        <span class="cmd-lot-name"><span class="aroma-tile-dot" style="background:${couleurDe(t.arome)}"></span>${escapeHtml(t.format || '?')}${r.aromes.length > 1 ? ` <span class="stock-group-format">· ${escapeHtml(t.arome || '')}</span>` : ''}</span>
                        <span class="rappel-format-stats">${escapeHtml(`produit ${twinFmtInt(t.totalProduit)} · livré ${twinFmtInt(t.totalLivre)} · sorti ${twinFmtInt(t.totalVenteDirecte + t.totalSorties)}`)}</span>
                        ${!t.lot ? '<span class="trace-status trace-status--neutral">Épuisé</span>'
        : t.bloque ? `<span class="trace-status trace-status--danger">${escapeHtml(traceBt(t.enStock))} bloquées</span>`
            : `<span class="trace-status trace-status--warning">${escapeHtml(traceBt(t.enStock))} en stock</span>`}
                        ${dashIcon('chevron')}
                    </button>
                </li>`).join('')}
            </ul>
        </section>`;

// Ventes directes, sorties, ajustements et livraisons annulées, dans l'ordre chronologique
const rappelMouvements = (r) => [
    ...r.sorties.map(s => ({
        kind: s.type,
        date: s.dateAdded,
        titre: s.type === 'vente' ? 'Vente directe' : s.type === 'ajust' ? 'Ajustement' : (SORTIE_MOTIFS[s.motif] || 'Sortie'),
        detail: [s.format, s.clientNom || (s.type === 'ajust' ? '' : 'client inconnu'), s.note].filter(Boolean).join(' · '),
        delta: getHistoryDelta(s)
    })),
    ...r.retours.map(x => ({
        kind: 'retour',
        date: x.dateAdded,
        titre: `Livraison annulée${x.clientNom ? ` — ${x.clientNom}` : ''}`,
        detail: [x.format, x.commandeNumero ? `Cmd #${x.commandeNumero}` : '', x.numeroBL ? `BL ${x.numeroBL}` : ''].filter(Boolean).join(' · '),
        delta: Number(x.quantity) || 0
    }))
].sort((a, b) => (Date.parse(a.date || '') || 0) - (Date.parse(b.date || '') || 0));

const rappelMouvementsHtml = (mouvements) => (mouvements.length === 0 ? '' : `
        <section class="trace-section">
            <h4 class="trace-section-title">Ventes directes, sorties et annulations</h4>
            <ol class="trace-journey">${mouvements.map(m => `
                <li class="trace-journey-item trace-journey-item--${escapeHtml(m.kind)}">
                    <span class="trace-journey-dot" aria-hidden="true"></span>
                    <div class="trace-journey-main">
                        <div class="trace-journey-title">${escapeHtml(m.titre)}</div>
                        <div class="trace-journey-meta">${escapeHtml([m.date ? formatJourTrace(m.date) : 'date inconnue', m.detail].filter(Boolean).join(' · '))}</div>
                    </div>
                    <span class="trace-journey-qty${m.delta < 0 ? ' is-out' : ''}">${escapeHtml(`${m.delta < 0 ? '−' : '+'}${traceBt(Math.abs(m.delta))}`)}</span>
                </li>`).join('')}
            </ol>
        </section>`);

const showLotRappelModal = (numLot) => {
    const r = getLotRappelData(numLot);
    if (r.traces.length === 0) {
        showToast('Aucune donnée de traçabilité pour ce numéro de lot', 'error');
        return;
    }

    const listeDates = (list) => list.length ? list.map(d => formatDate(d)).join(', ') : '—';
    const ambigu = r.aromes.length > 1 || r.datesProduction.length > 1;
    const lotsBloques = r.lotsEnStock.filter(l => l.bloque);
    const lotsLibres = r.lotsEnStock.filter(l => !l.bloque && Number(l.quantite) > 0);
    const stock = {
        lotsBloques,
        btBloques: lotsBloques.reduce((s, l) => s + (Number(l.quantite) || 0), 0),
        btLibres: lotsLibres.reduce((s, l) => s + (Number(l.quantite) || 0), 0)
    };
    const { btBloques, btLibres } = stock;
    const numAttr = escapeHtml(r.numLot);
    const couleurs = DB.get('aromes') || [];
    const couleurDe = (nom) => safeColor(couleurs.find(a => normalizeName(a.nom) === normalizeName(nom))?.couleur);
    const destinataires = rappelDestinataires(r);
    const anonymes = r.sorties.filter(s => s.type !== 'ajust' && !s.clientId && !s.clientNom)
        .reduce((s, h) => s + Math.abs(getHistoryDelta(h)), 0);

    const badge = btLibres > 0
        ? '<span class="trace-status trace-status--warning">Stock non bloqué</span>'
        : btBloques > 0 ? '<span class="trace-status trace-status--danger">Stock bloqué</span>'
            : '<span class="trace-status trace-status--neutral">Plus de stock</span>';

    const sorti = r.totalVenteDirecte + r.totalSorties;
    const kpi = (label, value, extra = '') => `<div class="trace-kpi${extra}"><span class="trace-kpi-value">${escapeHtml(value)}</span><span class="trace-kpi-label">${escapeHtml(label)}</span></div>`;

    modal.show(`Rappel du lot #${r.numLotAffiche}`, `
        <div class="trace-sheet">
            <div class="trace-hero">
                <span class="trace-hero-swatch" style="background:${couleurDe(r.aromes[0])}" aria-hidden="true"></span>
                <div class="trace-hero-text">
                    <div class="trace-hero-name">${escapeHtml(r.aromes.join(', ') || '?')}</div>
                    <div class="trace-hero-sub">${escapeHtml(`Lot #${r.numLotAffiche} · ${dashPlural(r.traces.length, 'format')}`)}</div>
                </div>
                ${badge}
            </div>

            ${ambigu ? '<p class="trace-alert">Ce numéro est partagé par plusieurs arômes ou dates de production : vérifiez chaque format avant d\'agir.</p>' : ''}

            <div class="trace-life">
                <div class="trace-dates">
                    <div class="trace-date"><span class="trace-date-label">Production</span><span class="trace-date-value">${escapeHtml(listeDates(r.datesProduction))}</span></div>
                    <div class="trace-date"><span class="trace-date-label">DLV</span><span class="trace-date-value">${escapeHtml(listeDates(r.dlvs))}</span></div>
                    <div class="trace-date"><span class="trace-date-label">DLC</span><span class="trace-date-value">${escapeHtml(listeDates(r.dlcs))}</span></div>
                </div>
            </div>

            <div class="trace-kpis rappel-kpis">
                ${kpi('Produit', traceBt(r.totalProduit))}
                ${kpi('Livré', traceBt(r.totalLivre))}
                ${kpi('Vendu / sorti', traceBt(sorti))}
                ${kpi(btBloques > 0 && btLibres === 0 ? 'En stock (bloqué)' : 'En stock', traceBt(r.enStock))}
                ${kpi('Destinataires', twinFmtInt(r.nbDestinataires), ' trace-kpi--stock')}
            </div>

            <section class="trace-section">
                <h4 class="trace-section-title">Plan de rappel</h4>
                ${rappelPlanHtml(r, stock, destinataires, anonymes)}
            </section>
            ${rappelDestinatairesHtml(destinataires)}
            ${rappelFormatsHtml(r, couleurDe)}
            ${r.ingredients.length || r.totalProduit > 0 ? `<section class="trace-section"><h4 class="trace-section-title">Ingrédients utilisés</h4>${ingredientsTraceHtml(r.ingredients, r.totalProduit)}</section>` : ''}
            ${rappelMouvementsHtml(rappelMouvements(r))}
        </div>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Fermer</button>
        <button class="btn btn-primary" data-click="export-lot-rappel" data-num="${numAttr}">Exporter Excel</button>
    `, 'large');
};

const exportLotRappelExcel = async (numLot) => {
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    const r = getLotRappelData(numLot);
    if (r.traces.length === 0) {
        showToast('Aucune donnée de traçabilité pour ce numéro de lot', 'error');
        return;
    }
    const jour = (value) => {
        if (!value) return '';
        const s = String(value);
        return s.length > 10 ? toLocalDayKey(new Date(s).getTime()) : s;
    };
    const feuille = (rows) => XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Information: 'Aucune donnée' }]);

    const synthese = [
        ['N° de lot', r.numLotAffiche],
        ['Arôme(s)', r.aromes.join(', ')],
        ['Date(s) de production', r.datesProduction.join(', ')],
        ['DLV', r.dlvs.join(', ')],
        ['DLC', r.dlcs.join(', ')],
        ['Produit (bt)', r.totalProduit],
        ['Livré aux clients (bt)', r.totalLivre],
        ['Ventes directes (bt)', r.totalVenteDirecte],
        ['Autres sorties (bt)', r.totalSorties],
        ['Ajustements (bt)', r.totalAjustements],
        ['En stock (bt)', r.enStock],
        ['Stock bloqué (bt)', r.lotsEnStock.filter(l => l.bloque).reduce((s, l) => s + (Number(l.quantite) || 0), 0)],
        ['Destinataires connus', r.nbDestinataires],
        ['Export du', getLocalDateISOString()]
    ].map(([rubrique, valeur]) => ({ Rubrique: rubrique, Valeur: valeur }));

    const parFormat = r.traces.map(t => ({
        'Arôme': t.arome,
        'Format': t.format,
        'Production': t.dateProduction,
        'DLV': t.dlv,
        'DLC': t.dlc,
        'Produit': t.totalProduit,
        'Livré': t.totalLivre,
        'Ventes directes': t.totalVenteDirecte,
        'Autres sorties': t.totalSorties,
        'Ajustements': t.totalAjustements,
        'En stock': t.enStock,
        'Bloqué': t.bloque ? 'Oui' : 'Non'
    }));

    const clientsLivres = r.livraisonsClients.map(l => ({
        'Date': jour(l.date),
        'Date effective': l.dateEffective ? 'Oui' : 'Non (date prévue)',
        'Client': l.clientNom,
        'Adresse': l.adresse,
        'Contact': l.coord,
        'Commande': l.commandeNumero,
        'BL': l.numeroBL,
        'Arôme': l.arome,
        'Format': l.format,
        'Quantité': l.quantite
    }));

    const sorties = r.sorties.map(s => ({
        'Date': jour(s.dateAdded),
        'Type': s.type === 'vente' ? 'Vente directe' : s.type === 'ajust' ? 'Ajustement' : (SORTIE_MOTIFS[s.motif] || 'Sortie'),
        'Client': s.clientNom,
        'Adresse': s.adresse,
        'Contact': s.coord,
        'Arôme': s.arome,
        'Format': s.format,
        'Quantité': getHistoryDelta(s),
        'Note': s.note || ''
    }));

    const annulations = r.retours.map(x => ({
        'Annulée le': jour(x.dateAdded),
        'Client': x.clientNom || '',
        'Commande': x.commandeNumero || '',
        'BL': x.numeroBL || '',
        'Livrée le': jour(x.dateLivraison),
        'Format': x.format,
        'Quantité re-créditée': Number(x.quantity) || 0
    }));

    const ingredients = r.ingredients.map(ing => ({
        'Production': ing.dateProduction || '',
        'Ingrédient': ing.article || '',
        'N° de lot fournisseur': ing.numLot || 'sans n° de lot',
        'Fournisseur': ing.fournisseur || '',
        'Quantité': Number(ing.quantite) || 0,
        'Unité': displayUnit(ing.unite || '')
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, feuille(synthese), 'Synthèse');
    XLSX.utils.book_append_sheet(wb, feuille(parFormat), 'Par format');
    if (ingredients.length > 0) XLSX.utils.book_append_sheet(wb, feuille(ingredients), 'Ingrédients');
    XLSX.utils.book_append_sheet(wb, feuille(clientsLivres), 'Clients livrés');
    XLSX.utils.book_append_sheet(wb, feuille(sorties), 'Sorties');
    if (annulations.length > 0) XLSX.utils.book_append_sheet(wb, feuille(annulations), 'Annulations');
    if (await exporterClasseurExcel(wb, `rappel_lot_${r.numLotAffiche}_${getLocalDateISOString()}.xlsx`)) showToast('Export Excel du rappel réussi');
};
