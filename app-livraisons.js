const destinataireBL = (bl, commande, clients) => bl.destinataire || commande?.clientLivraison || clients.find(c => c.id === bl.clientId);

const champsDestinataireBL = { societe: 'Société', nom: 'Contact', adresse: 'Adresse', npa: 'NPA', localite: 'Localité' };

const getBLNumero = (livraison) => {
    return livraison.numeroBL || livraison.id.slice(-5);
};

// Local-only timestamps for BL Excel exports. v11.7 : un export local ne doit
// pas créer d'opération V11 ni déclencher de conflit Firestore, donc on stocke
// la date d'export dans une clé localStorage séparée (jamais synchronisée).
const BL_EXPORT_DATES_KEY = 'thecol_bl_export_dates';
const readBLExportDates = () => {
    try {
        const raw = localStorage.getItem(BL_EXPORT_DATES_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
        console.warn('[BL] Lecture des dates d\'export impossible :', e);
        return {};
    }
};
const writeBLExportDates = (map) => {
    try {
        localStorage.setItem(BL_EXPORT_DATES_KEY, JSON.stringify(map));
        return true;
    } catch (e) {
        console.warn('[BL] Écriture des dates d\'export impossible :', e);
        return false;
    }
};
const recordBLExportDate = (livraisonId) => {
    if (!livraisonId) return;
    const map = readBLExportDates();
    map[livraisonId] = new Date().toISOString();
    writeBLExportDates(map);
};
// Local-first : retourne la date stockée dans la clé dédiée, sinon retombe
// sur le champ historique `livraison.dateDernierExport` pour rétrocompatibilité.
const getBLLastExportDate = (livraison) => {
    if (!livraison) return null;
    const localMap = readBLExportDates();
    if (localMap && localMap[livraison.id]) return localMap[livraison.id];
    return livraison.dateDernierExport || null;
};

const resetLivraisonFilters = () => {
    DB.setFilter('livraison_year', '');
    DB.setFilter('livraison_client', '');
    DB.setFilter('livraison_search', '');
    renderLivraisons();
};

// Livraisons / Bulletins de Livraison
const renderLivraisons = () => {
    const livraisons = DB.get('livraisons') || [];
    const commandes = DB.get('commandes') || [];
    const clients = DB.get('clients') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const ecrituresCompta = DB.get('compta_ecritures') || [];

    const savedFilterYear = DB.getFilter('livraison_year');
    const savedFilterClient = DB.getFilter('livraison_client');
    const savedSearch = DB.getFilter('livraison_search');

    const years = [...new Set(livraisons.map(l => l.dateBL ? l.dateBL.substring(0, 4) : '2024'))].sort().reverse();

    const filteredLivraisons = livraisons.filter(l => {
        const year = l.dateBL ? l.dateBL.substring(0, 4) : '2024';
        const commande = commandes.find(c => c.id === l.commandeId);
        const client = destinataireBL(l, commande, clients);
        const searchText = [
            `BL-${getBLNumero(l)}`,
            commande ? `#${getCommandeNumero(commande)}` : '',
            client?.societe || '',
            client?.nom || '',
            l.dateBL || '',
            ...(l.lignes || []).map(line => `${line.aromeNom || ''} ${line.formatNom || ''}`),
            ...((l.lotsTraces && l.lotsTraces.length > 0) ? l.lotsTraces : buildLotsTracesForCommande(commande))
                .map(t => `lot ${formatLotNumero(t.numLot || t.lotId)}`)
        ].join(' ').toLowerCase();
        const matchesYear = !savedFilterYear || year === savedFilterYear;
        const matchesClient = !savedFilterClient || l.clientId === savedFilterClient;
        const matchesSearch = !savedSearch || searchText.includes(savedSearch.toLowerCase().trim());
        return matchesYear && matchesClient && matchesSearch;
    });

    let html = `
        <div class="livraisons-page">
            <div class="filters">
                <input type="search" id="filterLivraisonSearch" placeholder="Rechercher BL, client, commande, n° de lot..." value="${escapeHtml(savedSearch)}" aria-label="Rechercher un bulletin de livraison" data-live-search="livraison_search">
                <select id="filterLivraisonYear" data-change="filtre-page" data-filtre="livraison_year" data-rendu="livraisons">
                    <option value="">Toutes les années</option>
                    ${years.map(y => `<option value="${y}" ${savedFilterYear === y ? 'selected' : ''}>${y}</option>`).join('')}
                </select>
                <select id="filterLivraisonClient" data-change="filtre-page" data-filtre="livraison_client" data-rendu="livraisons">
                    <option value="">Tous les clients</option>
                    ${clients.filter(c => c.actif).map(c => `<option value="${escapeHtml(c.id)}" ${savedFilterClient === c.id ? 'selected' : ''}>${escapeHtml(c.societe || c.nom)}</option>`).join('')}
                </select>
                ${(savedFilterYear || savedFilterClient || savedSearch) ? `<button class="btn btn-sm btn-secondary" data-click="reset-livraison-filters">Réinitialiser</button>` : ''}
            </div>

            <div class="livraisons-list">
                ${filteredLivraisons.length === 0 ? '<div class="commande-empty">Aucun bulletin de livraison</div>' :
                  filteredLivraisons.sort((a, b) => new Date(b.dateBL) - new Date(a.dateBL))
                    .map(liv => {
                        const commande = commandes.find(c => c.id === liv.commandeId);
                        const client = destinataireBL(liv, commande, clients);
                        const totalItems = (liv.lignes || []).reduce((sum, l) => sum + l.quantite, 0);
                        const traceItems = (liv.lotsTraces || []).reduce((sum, l) => sum + (l.quantite || 0), 0);
                        const articlesPreview = (liv.lignes || []).slice(0, 3).map(l => {
                            const a = aromes.find(a => a.id === l.aromeId);
                            const f = formats.find(f => f.id === l.formatId);
                            return `${l.quantite}× ${l.aromeNom || a?.nom || '?'} ${l.formatNom || f?.nom || '?'}`;
                        }).join(' • ');
                        const more = (liv.lignes || []).length > 3 ? ` • +${liv.lignes.length - 3}` : '';
                        const lastExportRaw = getBLLastExportDate(liv);
                        const lastExport = lastExportRaw ? formatDateTime(lastExportRaw) : 'Jamais exporté';
                        const ecritureFacture = factureEcriture(liv, ecrituresCompta);
                        const etatFacture = factureEtat(ecritureFacture, ecrituresCompta);

                        return `<div class="commande-card">
                            <div class="commande-card-header">
                                <span class="commande-card-numero">BL-${escapeHtml(String(getBLNumero(liv)))}</span>
                                <span class="commande-card-date">${formatDate(liv.dateBL)}</span>
                            </div>
                            <div class="commande-card-name">${escapeHtml(client?.societe || client?.nom || 'N/A')}</div>
                            <div class="commande-card-items">${escapeHtml(articlesPreview + more)} • ${totalItems} bt</div>
                            <div class="commande-card-footer">
                                <span class="badge ${traceItems > 0 ? 'badge-success' : 'badge-default'}">${traceItems > 0 ? `${traceItems} bt tracées` : 'Non tracé'}</span>
                                ${etatFacture ? `<span class="facture-etat${etatFacture.regle ? ' is-regle' : etatFacture.echue ? ' is-echue' : ''}">${escapeHtml(`Facture ${factureNumero(ecritureFacture)} · ${etatFacture.texte.toLowerCase()}`)}</span>` : ''}
                                <span class="text-muted" style="font-size: 11px;">${escapeHtml(lastExport)}</span>
                            </div>
                            <div class="lot-card-actions" style="margin-top: 10px;">
                                <button class="btn btn-sm btn-primary" data-click="prepare-bl-export" data-id="${escapeHtml(liv.id)}">Préparer / Exporter</button>
                                <button class="btn btn-sm btn-secondary" data-click="facture-ouvrir" data-id="${escapeHtml(liv.id)}">${ecritureFacture ? 'Facture' : 'Facturer'}</button>
                                <button class="btn btn-sm btn-secondary" data-click="show-livraison-details" data-id="${escapeHtml(liv.id)}">Détails</button>
                                ${rowMenuHtml(`BL-${getBLNumero(liv)}`, `<button type="button" class="is-danger" data-click="delete-livraison" data-id="${escapeHtml(liv.id)}">Supprimer</button>`)}
                            </div>
                        </div>`;
                    }).join('')}
            </div>
        </div>
    `;

    safeRender(html);
};

// En-tête commun des fiches BL : client, n° de BL, commande liée, état de l'export
const blHeroHtml = (livraison, client, commande) => {
    const nom = client?.societe || client?.nom || commande?.clientLivraison?.societe || commande?.clientLivraison?.nom || 'Client inconnu';
    const initiales = client || commande?.clientLivraison
        ? String(nom).trim().split(/\s+/).slice(0, 2).map(m => m.charAt(0)).join('').toUpperCase()
        : '?';
    const exporte = getBLLastExportDate(livraison);
    const cmd = commande
        ? `<button type="button" class="trace-journey-link" data-click="show-commande-details" data-id="${escapeHtml(commande.id)}">commande #${escapeHtml(getCommandeNumero(commande))}</button>`
        : escapeHtml(`commande #${String(livraison.commandeId || '').slice(-5)}`);
    return `
        <div class="trace-hero">
            <span class="trace-hero-swatch cmd-hero-avatar" aria-hidden="true">${escapeHtml(initiales || '?')}</span>
            <div class="trace-hero-text">
                <div class="trace-hero-name">${escapeHtml(nom)}</div>
                <div class="trace-hero-sub">BL-${escapeHtml(String(getBLNumero(livraison)))} · ${cmd}</div>
            </div>
            ${exporte
                ? '<span class="trace-status trace-status--success">Exporté</span>'
                : '<span class="trace-status trace-status--warning">Jamais exporté</span>'}
        </div>`;
};

// Lots tracés d'un BL (interne, non imprimé) : liste cliquable vers la traçabilité du lot
const blLotsHtml = (lotsTraces, aromes) => `
    <ul class="cmd-lots">${lotsTraces.map(lot => {
        const arome = aromes.find(a => normalizeName(a.nom) === normalizeName(lot.arome));
        const limite = lot.dlv ? `DLV ${formatDate(lot.dlv)}` : lot.dlc ? `DLC ${formatDate(lot.dlc)}` : '';
        return `
            <li>
                <button type="button" class="cmd-lot" data-click="show-lot-trace" data-id="${escapeHtml(String(lot.lotId))}" aria-label="${escapeHtml(`Tracer le lot ${formatLotNumero(lot.numLot || lot.lotId)}`)}">
                    <span class="stock-lot-num">#${escapeHtml(formatLotNumero(lot.numLot || lot.lotId))}</span>
                    <span class="cmd-lot-name"><span class="aroma-tile-dot" style="background:${safeColor(arome?.couleur)}"></span>${escapeHtml(lot.arome || '?')} <span class="stock-group-format">· ${escapeHtml(lot.format || '?')}</span></span>
                    <span class="cmd-lot-dlv">${escapeHtml(limite)}</span>
                    <span class="cmd-line-qty">${escapeHtml(twinFmtInt(lot.quantite || 0))} bt</span>
                    ${dashIcon('chevron')}
                </button>
            </li>`;
    }).join('')}</ul>`;

// Alerte si la trace interne ne couvre pas exactement les bouteilles du BL
const blTraceAlertHtml = (totalItems, totalTrace, forcedCount) => [
    forcedCount > 0 ? `<p class="trace-alert">Alerte interne : ${escapeHtml(dashPlural(forcedCount, 'ligne'))} livrée(s) avec stock insuffisant confirmé.</p>` : '',
    totalTrace !== totalItems ? `<p class="trace-alert">${escapeHtml(`${twinFmtInt(totalTrace)} bt tracées pour ${twinFmtInt(totalItems)} bt sur le BL : vérifiez les lots de la livraison.`)}</p>` : ''
].join('');

const buildBLTraceSummary = (livraison, commande) => {
    const lotsTraces = livraison.lotsTraces?.length > 0
        ? livraison.lotsTraces
        : buildLotsTracesForCommande(commande);
    return {
        lotsTraces,
        totalItems: (livraison.lignes || []).reduce((sum, l) => sum + (Number(l.quantite) || 0), 0),
        totalTrace: lotsTraces.reduce((sum, lot) => sum + (Number(lot.quantite) || 0), 0),
        forcedCount: lotsTraces.filter(lot => lot.forceStockInsuffisant).length
    };
};

const showLivraisonDetails = (id) => {
    const livraisons = DB.get('livraisons') || [];
    const clients = DB.get('clients') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const commandes = DB.get('commandes') || [];

    const livraison = livraisons.find(l => l.id === id);
    if (!livraison) return;

    const commande = commandes.find(c => c.id === livraison.commandeId);
    const client = destinataireBL(livraison, commande, clients);
    const lignes = livraison.lignes || [];

    const lignesHtml = lignes.map(l => {
        const a = aromes.find(a => a.id === l.aromeId);
        const f = formats.find(f => f.id === l.formatId);
        return `
            <li class="cmd-line bl-line">
                <span class="aroma-tile-dot" style="background:${safeColor(a?.couleur)}"></span>
                <div class="cmd-line-main"><div class="cmd-line-name">${escapeHtml(l.aromeNom || a?.nom || '?')} <span class="stock-group-format">· ${escapeHtml(l.formatNom || f?.nom || '?')}</span></div></div>
                <span class="cmd-line-qty">${escapeHtml(twinFmtInt(l.quantite))} bt</span>
            </li>`;
    }).join('');

    const { lotsTraces, totalItems, totalTrace, forcedCount } = buildBLTraceSummary(livraison, commande);
    const caissesVertes = parseInt(livraison.caissesVertesLivrees, 10) || 0;
    const caissesNoires = parseInt(livraison.caissesNoiresLivrees, 10) || 0;
    const dernierExport = getBLLastExportDate(livraison);

    const dest = client;
    const destLignes = dest ? [
        dest.societe && dest.nom && dest.nom !== dest.societe ? dest.nom : '',
        dest.adresse,
        `${dest.npa || ''} ${dest.localite || ''}`.trim()
    ].filter(Boolean) : [];

    const kpi = (label, value, extra = '') => `<div class="trace-kpi${extra}"><span class="trace-kpi-value">${escapeHtml(value)}</span><span class="trace-kpi-label">${escapeHtml(label)}</span></div>`;

    modal.show(`BL-${getBLNumero(livraison)}`, `
        <div class="trace-sheet">
            ${blHeroHtml(livraison, client, commande)}

            <div class="trace-life">
                <div class="trace-dates">
                    <div class="trace-date"><span class="trace-date-label">Date du BL</span><span class="trace-date-value">${escapeHtml(livraison.dateBL ? formatDate(livraison.dateBL) : '—')}</span></div>
                    <div class="trace-date"><span class="trace-date-label">Livrée le</span><span class="trace-date-value">${escapeHtml(commande?.dateLivraisonEffective ? formatJourTrace(commande.dateLivraisonEffective) : '—')}</span></div>
                    <div class="trace-date"><span class="trace-date-label">Dernier export</span><span class="trace-date-value">${escapeHtml(dernierExport ? formatJourTrace(dernierExport) : 'Jamais')}</span>${dernierExport ? `<span class="trace-date-rel">${escapeHtml(new Date(dernierExport).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' }))}</span>` : ''}</div>
                </div>
            </div>

            <div class="trace-kpis bl-kpis">
                ${kpi('Bouteilles', `${twinFmtInt(totalItems)} bt`)}
                ${kpi('Caisses vertes', twinFmtInt(caissesVertes))}
                ${kpi('Caisses noires', twinFmtInt(caissesNoires))}
                ${kpi('Tracées', `${twinFmtInt(totalTrace)} bt`, totalTrace === totalItems ? ' trace-kpi--stock' : ' trace-kpi--warn')}
            </div>

            ${dest ? `
            <section class="trace-section">
                <h4 class="trace-section-title">Destinataire</h4>
                <div class="bl-dest">
                    <div class="rappel-client-name">${escapeHtml(dest.societe || dest.nom || '')}</div>
                    ${destLignes.map(l => `<div class="rappel-client-info">${escapeHtml(l)}</div>`).join('')}
                    ${dest.coord ? `<div class="rappel-client-info">${linkifyContact(dest.coord)}</div>` : ''}
                </div>
            </section>` : ''}

            <section class="trace-section">
                <h4 class="trace-section-title">Articles livrés</h4>
                ${lignesHtml ? `<ul class="cmd-lines">${lignesHtml}</ul>` : '<p class="text-muted">Aucun article</p>'}
            </section>

            ${livraison.notes ? `<p class="bl-notes"><strong>Notes internes</strong>${escapeHtml(livraison.notes)}</p>` : ''}

            <section class="trace-section">
                <h4 class="trace-section-title">Traçabilité interne</h4>
                ${blTraceAlertHtml(totalItems, totalTrace, forcedCount)}
                ${lotsTraces.length ? blLotsHtml(lotsTraces, aromes) : '<p class="text-muted">Aucune trace de lot enregistrée pour ce BL.</p>'}
            </section>
        </div>
    `, `
        <button class="btn btn-ghost btn-ghost-danger modal-footer-start" data-click="delete-livraison" data-id="${escapeHtml(id)}">Supprimer</button>
        <button class="btn btn-secondary" data-click="close-modal">Fermer</button>
        <button class="btn btn-secondary" data-click="facture-ouvrir" data-id="${escapeHtml(id)}">${factureEcriture(livraison) ? 'Facture' : 'Facturer'}</button>
        <button class="btn btn-primary" data-click="prepare-bl-export" data-id="${escapeHtml(id)}">Préparer / Exporter</button>
    `);
};

const deleteLivraison = (id) => {
    const session = _appSessionGen;
    const affiche = DB.get('livraisons').find(l => l.id === id);
    if (!affiche || refuserSiBLFacture([affiche])) return;
    confirmDialog('Êtes-vous sûr de vouloir supprimer ce bulletin de livraison ?', { danger: true }).then(ok => {
        if (!ok || session !== _appSessionGen) return;
        const livraisons = DB.get('livraisons');
        if (!v11Equal(affiche, livraisons.find(l => l.id === id))) {
            showToast('Le bulletin de livraison a changé. Rouvrez-le avant de le supprimer.', 'warning');
            return;
        }
        if (!DB.set('livraisons', livraisons.filter(l => l.id !== id))) return;
        showToast('Bulletin de livraison supprimé');
        renderLivraisons();
    });
};

const getAromeBLName = (nom, aromes) => {
    if (!nom) return nom;
    const lower = nom.toLowerCase().trim();
    const found = aromes.find(a => a.nom && a.nom.toLowerCase().trim() === lower);
    return found ? found.nom : nom;
};

const buildLotsTracesForCommande = (commande) => {
    if (!commande || !Array.isArray(commande.lotsUtilises)) return [];
    return commande.lotsUtilises
        .filter(lot => (lot.quantite || 0) > 0)
        .map(lot => ({
            lotId: lot.lotId,
            numLot: lot.numLot || '',
            arome: lot.arome || '',
            format: lot.format || '',
            dlv: lot.dlv || '',
            dlc: lot.dlc || '',
            quantite: lot.quantite || 0,
            forceStockInsuffisant: !!lot.forceStockInsuffisant
        }));
};

// Mémorise le n° de BL sur la commande : un BL supprimé puis régénéré garde son
// numéro, et ce numéro n'est jamais attribué à une autre commande.
const memoriserNumeroBLCommande = (commandes, commande, numeroBL) => {
    if (!numeroBL || commande.numeroBL === numeroBL) return;
    commande.numeroBL = numeroBL;
    DB.set('commandes', commandes);
};

const syncBLTraceFromCommande = (livraison, commande) => {
    const lotsTraces = buildLotsTracesForCommande(commande);
    return {
        ...livraison,
        lotsTraces: lotsTraces.length > 0 ? lotsTraces : (livraison.lotsTraces || [])
    };
};

const getOrCreateBL = async (commandeId) => {
    const commandes = DB.get('commandes') || [];
    const livraisons = DB.get('livraisons') || [];
    const commande = commandes.find(c => c.id === commandeId);
    if (!commande) {
        showToast('Commande non trouvée', 'error');
        return null;
    }

    const existingIndex = livraisons.findIndex(l => l.commandeId === commandeId);
    if (existingIndex !== -1) {
        const updated = syncBLTraceFromCommande(livraisons[existingIndex], commande);
        livraisons[existingIndex] = updated;
        if (!DB.set('livraisons', livraisons)) return null;
        memoriserNumeroBLCommande(commandes, commande, updated.numeroBL);
        return updated;
    }

    return generateBL(commandeId);
};

const prepareCommandeBLExport = async (commandeId) => {
    try {
        const livraison = await getOrCreateBL(commandeId);
        if (!livraison) return;
        showPrepareBLExportModal(livraison.id);
    } catch (e) {
        console.error('Création du BL impossible :', e);
        showToast(e.message || 'Création du bulletin de livraison impossible.', 'error');
    }
};

const saveBLPreparation = (livraisonId) => {
    const livraisons = DB.get('livraisons') || [];
    const commandes = DB.get('commandes') || [];
    const index = livraisons.findIndex(l => l.id === livraisonId);
    if (index === -1) {
        showToast('Livraison non trouvée', 'error');
        return null;
    }

    const parseCaisseInput = (id) => {
        const raw = document.getElementById(id)?.value.trim() || '';
        if (raw === '') return 0;
        return parseInt(raw, 10);
    };
    const vertes = parseCaisseInput('blCaissesVertes');
    const noires = parseCaisseInput('blCaissesNoires');
    if ((Number.isNaN(vertes) || vertes < 0) || (Number.isNaN(noires) || noires < 0)) {
        showToast('Les caisses IFCO doivent être des nombres positifs', 'error');
        return null;
    }

    const modeEl = document.getElementById('blFactMode');
    const facturation = modeEl ? {
        facturationMode: BL_FACTURATION_MODES[modeEl.value] ? modeEl.value : '',
        facturationDestinataire: document.getElementById('blFactDest')?.value.trim() || ''
    } : {};
    if (!facturation.facturationMode) facturation.facturationDestinataire = '';
    if (facturation.facturationMode === 'email' && facturation.facturationDestinataire
        && !EMAIL_RE.test(facturation.facturationDestinataire)) {
        showToast('Adresse e-mail de facturation invalide', 'error');
        document.getElementById('blFactDest')?.focus();
        return null;
    }

    const commande = commandes.find(c => c.id === livraisons[index].commandeId);
    const preparation = document.getElementById('blDestinataire');
    if (!v11Equal(preparation?.blInitial, livraisons[index])) {
        showToast('Le BL a changé. Rouvrez la préparation avant de continuer.', 'error');
        return null;
    }
    const destinataire = { ...preparation.destinataireInitial };
    for (const champ of Object.keys(champsDestinataireBL)) {
        destinataire[champ] = document.getElementById(`blDest-${champ}`).value.trim();
    }
    if (!destinataire.societe && !destinataire.nom) {
        showToast('Indiquez la société ou le contact du destinataire du BL.', 'error');
        preparation.open = true;
        document.getElementById('blDest-societe').focus();
        return null;
    }
    livraisons[index] = syncBLTraceFromCommande({
        ...livraisons[index],
        destinataire,
        lignes: lignesBLFigees(livraisons[index].lignes),
        caissesVertesLivrees: vertes,
        caissesNoiresLivrees: noires,
        ...(modeEl ? facturation : {}),
        notes: document.getElementById('blNotesInternes')?.value.trim() || ''
    }, commande);
    if (!DB.set('livraisons', livraisons)) return null;
    return livraisons[index];
};

// --- Facturation du BL : cases « par E-mail / par poste / Autre » et ligne « À » ---
const BL_FACTURATION_MODES = { email: 'E-mail', poste: 'Poste (+ 1 CHF)', autre: 'Autre' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BL_FACTURATION_SUR_PLACE = 'sur place à la livraison';

const premierEmail = (text) => (String(text || '').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0];

const blDestinataireParDefaut = (mode, client) => {
    if (mode === 'email') return premierEmail(client?.email) || premierEmail(client?.coord);
    if (mode === 'autre') return BL_FACTURATION_SUR_PLACE;
    return '';
};

// Facturation du BL, sinon celle du dernier BL du même client.
const blFacturationInitiale = (livraison, livraisons) => {
    if (BL_FACTURATION_MODES[livraison.facturationMode]) {
        return { mode: livraison.facturationMode, destinataire: livraison.facturationDestinataire || '' };
    }
    const precedent = livraisons
        .filter(l => l.id !== livraison.id && l.clientId && l.clientId === livraison.clientId
            && BL_FACTURATION_MODES[l.facturationMode])
        .sort((a, b) => String(b.dateBL || '').localeCompare(String(a.dateBL || ''))
            || String(b.numeroBL || '').localeCompare(String(a.numeroBL || ''), undefined, { numeric: true }))[0];
    return precedent
        ? { mode: precedent.facturationMode, destinataire: precedent.facturationDestinataire || '' }
        : { mode: '', destinataire: '' };
};

const setBLFacturationMode = (mode) => {
    const modeEl = document.getElementById('blFactMode');
    const group = document.getElementById('blFactDestGroup');
    const input = document.getElementById('blFactDest');
    if (!modeEl || !group || !input) return;
    const next = modeEl.value === mode ? '' : mode;
    modeEl.value = next;
    document.querySelectorAll('[data-click="bl-facturation-mode"]').forEach(btn => {
        const active = btn.getAttribute('data-mode') === next;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
    });
    group.hidden = !next;
    document.getElementById('blFactDestLabel').textContent = next === 'email' ? 'Adresse e-mail' : 'À';
    input.type = next === 'email' ? 'email' : 'text';
    // Remplacer la valeur seulement si elle vient d'un mode précédent, pas d'une saisie.
    if (!input.value.trim() || input.value === input.dataset.defaut) {
        const defaut = next === 'email' ? group.dataset.email || '' : next === 'autre' ? BL_FACTURATION_SUR_PLACE : '';
        input.value = defaut;
        input.dataset.defaut = defaut;
    }
    if (next) input.focus();
};

const showPrepareBLExportModal = (livraisonId) => {
    const livraisons = DB.get('livraisons') || [];
    const clients = DB.get('clients') || [];
    const commandes = DB.get('commandes') || [];
    const aromes = DB.get('aromes') || [];
    const livraison = livraisons.find(l => l.id === livraisonId);
    if (!livraison) {
        showToast('Livraison non trouvée', 'error');
        return;
    }

    const commande = commandes.find(c => c.id === livraison.commandeId);
    const client = destinataireBL(livraison, commande, clients);
    const { lotsTraces, totalItems, totalTrace, forcedCount } = buildBLTraceSummary(livraison, commande);
    const fact = blFacturationInitiale(livraison, livraisons);
    if (fact.mode && !fact.destinataire) fact.destinataire = blDestinataireParDefaut(fact.mode, client);

    // Compteur de caisses IFCO avec boutons − / + (saisie directe toujours possible)
    const compteur = (id, label, valeur, couleur) => `
        <div class="bl-counter">
            <label for="${id}" class="bl-counter-label"><span class="bl-crate bl-crate--${couleur}" aria-hidden="true"></span>${escapeHtml(label)}</label>
            <div class="bl-counter-ctrl">
                <button type="button" class="btn btn-secondary bl-counter-btn" data-click="bl-caisse-step" data-target="${id}" data-delta="-1" aria-label="${escapeHtml(`${label} : une de moins`)}">−</button>
                <input type="number" id="${id}" min="0" step="1" inputmode="numeric" value="${safeNumAttr(valeur)}">
                <button type="button" class="btn btn-secondary bl-counter-btn" data-click="bl-caisse-step" data-target="${id}" data-delta="1" aria-label="${escapeHtml(`${label} : une de plus`)}">+</button>
            </div>
        </div>`;

    modal.show(`Préparer BL-${getBLNumero(livraison)}`, `
        <div class="trace-sheet">
            ${blHeroHtml(livraison, client, commande)}

            <section class="trace-section">
                <h4 class="trace-section-title">Caisses IFCO livrées</h4>
                <div class="bl-counters">
                    ${compteur('blCaissesVertes', 'Caisses vertes', parseInt(livraison.caissesVertesLivrees, 10) || 0, 'verte')}
                    ${compteur('blCaissesNoires', 'Caisses noires', parseInt(livraison.caissesNoiresLivrees, 10) || 0, 'noire')}
                </div>
            </section>

            <section class="trace-section">
                <h4 class="trace-section-title">Facturation</h4>
                <input type="hidden" id="blFactMode" value="${escapeHtml(fact.mode)}">
                <div class="segmented-filter" role="group" aria-label="Mode de facturation">
                    ${Object.entries(BL_FACTURATION_MODES).map(([m, label]) => `<button type="button" class="segment${m === fact.mode ? ' active' : ''}" data-click="bl-facturation-mode" data-mode="${m}" aria-pressed="${m === fact.mode}">${escapeHtml(label)}</button>`).join('')}
                </div>
                <div class="form-group bl-fact-dest" id="blFactDestGroup" data-email="${escapeHtml(blDestinataireParDefaut('email', client))}"${fact.mode ? '' : ' hidden'}>
                    <label for="blFactDest" id="blFactDestLabel">${fact.mode === 'email' ? 'Adresse e-mail' : 'À'}</label>
                    <input type="${fact.mode === 'email' ? 'email' : 'text'}" id="blFactDest" value="${escapeHtml(fact.destinataire)}" data-defaut="${escapeHtml(fact.destinataire)}" autocomplete="off" spellcheck="false">
                </div>
            </section>

            <details class="trace-section" id="blDestinataire"${!livraison.destinataire ? ' open' : ''}>
                <summary>Vérifier ou corriger le destinataire du BL</summary>
                <p class="text-muted">${!livraison.destinataire && !commande?.clientLivraison ? 'Adresse historique absente. Vérifiez la fiche actuelle. ' : ''}Les modifications concernent uniquement ce bulletin et sont enregistrées à l’export.</p>
                ${Object.entries(champsDestinataireBL).map(([champ, label]) => `
                    <div class="form-group">
                        <label for="blDest-${champ}">${label}</label>
                        <input id="blDest-${champ}" value="${escapeHtml(client?.[champ] || '')}">
                    </div>`).join('')}
            </details>
            <div class="form-group" style="margin: 0;">
                <label for="blNotesInternes">Notes internes</label>
                <textarea id="blNotesInternes" rows="3" placeholder="Non imprimées sur le BL client">${escapeHtml(livraison.notes || '')}</textarea>
            </div>

            <section class="trace-section">
                <h4 class="trace-section-title">Traçabilité interne <span class="trace-section-hint">${escapeHtml(`${twinFmtInt(totalTrace)} / ${twinFmtInt(totalItems)} bt tracées`)}</span></h4>
                ${blTraceAlertHtml(totalItems, totalTrace, forcedCount)}
                ${lotsTraces.length ? blLotsHtml(lotsTraces, aromes) : '<p class="text-muted">Aucun lot tracé pour cette livraison.</p>'}
            </section>
        </div>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-secondary" data-click="export-bl-excel" data-id="${escapeHtml(livraisonId)}">Exporter Excel</button>
        <button class="btn btn-primary" data-click="export-bl-pdf" data-id="${escapeHtml(livraisonId)}">Exporter PDF</button>
    `, 'large');
    const preparation = document.getElementById('blDestinataire');
    preparation.blInitial = livraison;
    preparation.destinataireInitial = destinataireLivraison(client || {});
};

const lignesBLFigees = (lignes) => {
    const aromes = DB.get('aromes');
    const formats = DB.get('formats');
    return (lignes || []).map(ligne => {
        const format = formats.find(f => f.id === ligne.formatId);
        const arome = aromes.find(a => a.id === ligne.aromeId);
        return {
            ...ligne,
            aromeNom: String(ligne.aromeNom ?? '').trim() || getAromeBLName(arome?.nom, aromes) || '',
            formatNom: String(ligne.formatNom ?? '').trim() || (format?.contenanceCl ? `${format.contenanceCl} cl` : format?.nom || '')
        };
    });
};

const generateBL = async (commandeId) => {
    const commandes = DB.get('commandes') || [];
    const commande = commandes.find(c => c.id === commandeId);
    if (!commande) {
        showToast('Commande non trouvée', 'error');
        return null;
    }

    const lignes = lignesBLFigees(getItems(commande).filter(item => item.quantite > 0).map(item => ({
        aromeId: item.aromeId,
        formatId: item.formatId,
        quantite: item.quantite,
        ...(item.offert ? { offert: true } : {}),
        aromeNom: item.articleLivraison?.aromeNom,
        formatNom: item.articleLivraison?.formatNom
    })));
    const client = commande.clientLivraison || DB.get('clients').find(c => c.id === commande.clientId);
    const livraison = {
        id: generateId(),
        commandeId: commandeId,
        clientId: commande.clientId,
        ...(client ? { destinataire: destinataireLivraison(client) } : {}),
        dateBL: getLocalDateISOString(),
        lignes: lignes,
        retours: [],
        facturationMode: '',
        notes: '',
        signatureNom: '',
        caissesVertesLivrees: 0,
        caissesNoiresLivrees: 0,
        dateDernierExport: '',
        lotsTraces: buildLotsTracesForCommande(commande)
    };

    return createNumberedRecord('livraisons', livraison, commande);
};

const exportPreparedBL = (livraisonId, format) => {
    const saved = saveBLPreparation(livraisonId);
    if (!saved) return;
    modal.hide();
    if (format === 'pdf') {
        exportBLPDF(saved.id);
    } else {
        exportBLExcel(saved.id);
    }
};

// Images du modèle BL (dataURL) mises en cache pour jsPDF.
const BL_PDF_ASSETS = {};
const loadBLTemplateAsset = (file) => {
    if (!BL_PDF_ASSETS[file]) {
        BL_PDF_ASSETS[file] = new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', 'icons/bl-template/' + file, true);
            xhr.responseType = 'blob';
            xhr.onload = () => {
                if (xhr.status !== 200) {
                    reject(new Error('Template introuvable : ' + file + ' (HTTP ' + xhr.status + ')'));
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('Lecture impossible : ' + file));
                reader.readAsDataURL(xhr.response);
            };
            xhr.onerror = () => reject(new Error('Chargement impossible : ' + file));
            xhr.send();
        }).catch(err => {
            // Échec non mis en cache : la prochaine tentative rechargera l'image.
            delete BL_PDF_ASSETS[file];
            throw err;
        });
    }
    return BL_PDF_ASSETS[file];
};

const prepareBLExport = (livraisonId) => {
    const livraison = DB.get('livraisons').find(l => l.id === livraisonId);
    if (!livraison) {
        showToast('Livraison non trouvée', 'error');
        return null;
    }

    const merged = new Map();
    for (const ligne of lignesBLFigees(livraison.lignes)) {
        const { aromeNom, formatNom } = ligne;
        const quantite = Number(ligne.quantite);
        if (!aromeNom || !formatNom || !Number.isSafeInteger(quantite) || quantite <= 0) {
            showToast('Un article du BL est incomplet. Vérifiez ses libellés et sa quantité avant l’export.', 'error');
            return null;
        }
        const key = JSON.stringify([aromeNom, formatNom]);
        const item = merged.get(key);
        if (item) item.quantite += quantite;
        else merged.set(key, { aromeNom, formatNom, quantite });
    }

    if (!merged.size) {
        showToast('Aucun article à livrer', 'warning');
        return null;
    }

    const sortedItems = [...merged.values()].sort((a, b) => {
        const aN = a.aromeNom.toLowerCase();
        const bN = b.aromeNom.toLowerCase();
        if (aN < bN) return -1;
        if (aN > bN) return 1;
        return a.formatNom.localeCompare(b.formatNom);
    });
    const commande = DB.get('commandes').find(c => c.id === livraison.commandeId);
    const client = destinataireBL(livraison, commande, DB.get('clients'));
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(livraison.dateBL || '');
    const facturationMode = BL_FACTURATION_MODES[livraison.facturationMode] ? livraison.facturationMode : '';
    const articles = sortedItems.map(item => ({
        ...item,
        aromeLignes: couperTexteBL(item.aromeNom, BL_LAYOUT.largeurArome, 11)
    }));
    return {
        livraison, articles,
        pages: paginerBL(articles),
        blNum: getBLNumero(livraison),
        blDate: livraison.dateBL || '',
        // Date imprimée sur le BL, au format suisse (JJ.MM.AAAA).
        blDateCH: iso ? `${iso[3]}.${iso[2]}.${iso[1]}` : (livraison.dateBL || ''),
        facturationMode,
        facturationDestinataire: facturationMode ? String(livraison.facturationDestinataire || '').trim() : '',
        cVerte: parseInt(livraison.caissesVertesLivrees, 10) || 0,
        cNoire: parseInt(livraison.caissesNoiresLivrees, 10) || 0,
        clientSociete: client?.societe || '',
        clientContact: client?.nom || '',
        clientAdresse: client?.adresse || '',
        clientLocalite: `${client?.npa || ''} ${client?.localite || ''}`.trim()
    };
};

const downloadBLExport = async (blob, filename, livraisonId, message, session) => {
    if (!await downloadBlob(blob, filename, session)) return;
    recordBLExportDate(livraisonId);
    showToast(message);
    if (window.location.hash === '#livraisons') renderLivraisons();
};

// --- Mise en page commune au PDF et à l'Excel du BL ---
// La référence est le modèle Excel : le PDF reprend ses cotes, en points
// imprimés (1 pt de hauteur de ligne Excel = 1,0556 pt sur le papier).
const BL_LAYOUT = {
    echelleY: 1.0556,
    ligneH: 14.4, // hauteur d'une ligne d'article (pt Excel)
    enteteH: 204.6, // lignes 1 à 14
    piedH: 381, // lignes 39 à 61
    largeurArome: 79,
    largeurFormat: 29,
    largeurFacturation: 151,
    lignesPremierePage: 28,
    lignesPageSuite: 43,
    lignesDernierePage: 17
};

// Largeur d'un texte en Calibri, estimée depuis Arial (toujours disponible) :
// à taille égale, Calibri occupe environ 90 % d'Arial.
const largeurTexteBL = (() => {
    let ctx = null;
    return (texte, taille) => {
        if (!ctx) {
            ctx = document.createElement('canvas').getContext('2d');
            ctx.font = '100px Arial, Helvetica, sans-serif';
        }
        return ctx.measureText(texte).width * taille * 0.9 / 100;
    };
})();

// Découpe un texte sur plusieurs lignes, aux espaces puis dans les mots trop longs.
const couperTexteBL = (texte, largeur, taille) => {
    const lignes = [];
    let courante = '';
    for (const mot of String(texte).split(/\s+/).filter(Boolean)) {
        const essai = courante ? `${courante} ${mot}` : mot;
        if (largeurTexteBL(essai, taille) <= largeur) { courante = essai; continue; }
        if (courante) lignes.push(courante);
        courante = '';
        for (const ch of mot) {
            if (courante && largeurTexteBL(courante + ch, taille) > largeur) {
                lignes.push(courante);
                courante = '';
            }
            courante += ch;
        }
    }
    if (courante) lignes.push(courante);
    return lignes.length ? lignes : [''];
};

// Articles répartis par page. Jusqu'à 24 articles, tout tient sur une page
// (réduite au besoin) ; au-delà, le bloc Facturation / caisses / signature suit
// les derniers articles sur la dernière page.
const paginerBL = (articles) => {
    if (articles.length <= 24) return [articles];
    const hauteur = (liste) => liste.reduce((n, a) => n + a.aromeLignes.length, 0);
    const pages = [];
    let reste = articles;
    let capacite = BL_LAYOUT.lignesPremierePage;
    while (!pages.length || (hauteur(reste) > BL_LAYOUT.lignesDernierePage && reste.length > 1)) {
        let n = 0;
        let h = 0;
        while (n < reste.length - 1 && (n === 0 || h + reste[n].aromeLignes.length <= capacite)) {
            h += reste[n].aromeLignes.length;
            n++;
        }
        pages.push(reste.slice(0, n));
        reste = reste.slice(n);
        capacite = BL_LAYOUT.lignesPageSuite;
    }
    return [...pages, reste];
};

// Facturation « À » : une ligne, légèrement réduite si besoin, sinon plusieurs lignes.
const facturationLignesBL = (texte) => {
    const reduit = largeurTexteBL(texte, 11) * 0.75 <= BL_LAYOUT.largeurFacturation;
    return reduit ? [texte] : couperTexteBL(texte, BL_LAYOUT.largeurFacturation, 11);
};

// Carlito (OFL, métriques identiques à Calibri, la police du modèle Excel) :
// chargée une fois en base64 pour jsPDF. En cas d'échec, Helvetica réduite.
let BL_PDF_POLICE = null;
const chargerPoliceBL = () => {
    if (!BL_PDF_POLICE) {
        BL_PDF_POLICE = new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', 'vendor/fonts/Carlito-Regular.ttf', true);
            xhr.responseType = 'arraybuffer';
            xhr.onload = () => {
                if (xhr.status !== 200) { reject(new Error('Police introuvable (HTTP ' + xhr.status + ')')); return; }
                const octets = new Uint8Array(xhr.response);
                let binaire = '';
                for (let i = 0; i < octets.length; i += 0x8000) binaire += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
                resolve(btoa(binaire));
            };
            xhr.onerror = () => reject(new Error('Chargement de la police impossible'));
            xhr.send();
        }).catch(err => {
            BL_PDF_POLICE = null;
            console.warn('exportBLPDF : police Carlito indisponible, Helvetica utilisée', err);
            return null;
        });
    }
    return BL_PDF_POLICE;
};

const exportBLPDF = (livraisonId) => {
    const session = _appSessionGen;
    try {
        const data = prepareBLExport(livraisonId);
        if (!data) return;
        const {
            articles, pages, blNum, blDate, blDateCH, cVerte, cNoire,
            clientSociete, clientContact, clientAdresse, clientLocalite,
            facturationMode, facturationDestinataire
        } = data;

        if (!window.jspdf || !window.jspdf.jsPDF) {
            showToast('Bibliothèque PDF non chargée — vérifiez la connexion internet puis rechargez l\'app', 'error');
            return;
        }

        const images = ['logo.jpeg', 'tagline.png', 'contact.png', 'title.png', 'signature.png', 'mountain.png'];
        Promise.all([...images.map(loadBLTemplateAsset), chargerPoliceBL()]).then(([logo, slogan, contact, titre, signature, montagne, police]) => {
            const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
            if (police) {
                doc.addFileToVFS('Carlito-Regular.ttf', police);
                doc.addFont('Carlito-Regular.ttf', 'Carlito', 'normal');
            }
            // Une seule police pour tout le document : Carlito (= Calibri), ou
            // Helvetica à 90 %, qui a la largeur apparente de Calibri.
            const POLICE = police ? 'Carlito' : 'helvetica';
            const FACTEUR = police ? 1 : 0.9;
            doc.setProperties({ title: 'Bulletin de Livraison ' + blNum });

            const PAGE_W = 595.28;
            const PAGE_H = 841.89;
            const MARGE = 72;
            const LARGEUR = 446;
            const { echelleY, ligneH, enteteH, piedH } = BL_LAYOUT;
            // Bords des colonnes A à F, depuis le bord gauche du tableau.
            const COL = { A: 0.7, B: 37.4, C: 170.2, D: 254.3, E: 287, F: 444.3 };

            // Même réduction que « Ajuster à une page » dans Excel.
            const lignesTableau = articles.reduce((n, a) => n + a.aromeLignes.length, 0);
            const hauteur = (enteteH + lignesTableau * ligneH + piedH) * echelleY;
            const s = pages.length > 1 ? 1 : Math.min(1, Math.floor(100 * (PAGE_H - 2 * MARGE) / hauteur) / 100);
            const X = (x) => (PAGE_W - LARGEUR * s) / 2 + x * s;
            const Y = (y) => MARGE + y * echelleY * s;

            // Ligne de base depuis le bas d'une ligne Excel.
            const texte = (valeur, x, bas, opts = {}) => {
                const str = String(valeur ?? '');
                if (!str.trim()) return;
                doc.setFont(POLICE, 'normal');
                let taille = (opts.taille || 11) * FACTEUR * s;
                doc.setFontSize(taille);
                if (opts.largeur) {
                    const w = doc.getTextWidth(str);
                    if (w > opts.largeur * s) {
                        taille *= opts.largeur * s / w;
                        doc.setFontSize(taille);
                    }
                }
                const g = opts.gris || 0;
                doc.setTextColor(g, g, g);
                doc.text(str, X(x), Y(bas) - 3 * s, { align: opts.align || 'left' });
            };
            const image = (src, type, x, y, w, h) =>
                doc.addImage(src, type, X(x), Y(0) + y * s, w * s, h * s, undefined, 'FAST');
            const trait = (x1, y1, x2, y2) => doc.line(X(x1), Y(y1), X(x2), Y(y2));

            const entete = () => {
                image(logo, 'JPEG', 0.9, 3.1, 75.3, 72.3);
                image(titre, 'PNG', 282.3, 2.1, 162.5, 62.1);
                image(slogan, 'PNG', 1.2, 84, 150, 19);
                // Le bord gauche (blanc) de l'image est rogné dans le modèle.
                image(contact, 'PNG', -5.2, 106.8, 145.1, 68.6);
                texte(`BL-${blNum}`, COL.C + 2.3, 32.5);
                texte('Date :', COL.E + 2, 79.8);
                texte(blDateCH, COL.F - 2.5, 79.8, { align: 'right' });
                // « À » au-dessus du nom : un nom long ne le recouvre plus.
                texte('À', COL.E + 2, 96.6);
                [clientSociete, clientContact, clientAdresse, clientLocalite].forEach((ligne, i) => {
                    texte(ligne, COL.F - 2.5, 111 + i * ligneH, { align: 'right', largeur: 270 });
                });
            };

            const tableau = (liste, haut, ligneVide) => {
                texte('QTT', COL.A + 2.3, haut);
                texte('Description', COL.B + 2.3, haut);
                doc.setDrawColor(0, 0, 0);
                doc.setLineWidth(0.8 * s);
                trait(COL.A, haut, COL.E, haut);
                let y = haut;
                liste.forEach(a => {
                    const n = a.aromeLignes.length;
                    const milieu = y + (n + 1) * ligneH / 2;
                    texte(a.quantite, (COL.A + COL.B) / 2, milieu, { align: 'center' });
                    texte('ThéCol - Thé Froid Artisanal', COL.B + 2.3, milieu, { largeur: 128 });
                    a.aromeLignes.forEach((l, i) => texte(l, COL.C + 2.3, y + (i + 1) * ligneH, { largeur: BL_LAYOUT.largeurArome + 2 }));
                    texte(a.formatNom, COL.E - 2, milieu, { align: 'right', largeur: BL_LAYOUT.largeurFormat });
                    y += n * ligneH;
                    trait(COL.A, y, COL.E, y);
                });
                if (ligneVide) {
                    trait(COL.A, y + ligneH, COL.E, y + ligneH);
                    y += ligneH;
                }
                [COL.A, COL.B, COL.E].forEach(x => trait(x, haut, x, y));
                return ligneVide ? y - ligneH : y;
            };

            // Pied du modèle ; « base » : haut de la ligne vide qui ferme le tableau.
            const pied = (base) => {
                texte('Facturation :', COL.D + 2.3, base + 70.8);
                [['email', 'par E-mail', 85.8], ['poste', 'par poste (+ 1CHF)', 100.8], ['autre', 'Autre :', 115.8]].forEach(([mode, libelle, bas]) => {
                    if (facturationMode === mode) texte('x', (COL.D + COL.E) / 2, base + bas, { align: 'center' });
                    texte(libelle, COL.E + 2, base + bas);
                });
                texte('À', COL.D + 2.3, base + 145.8);
                const dest = facturationMode ? facturationDestinataire : BL_FACTURATION_SUR_PLACE;
                facturationLignesBL(dest).slice(0, 3).forEach((ligne, i) =>
                    texte(ligne, COL.E + 2, base + 145.8 + i * ligneH, { largeur: BL_LAYOUT.largeurFacturation + 2 }));

                doc.setLineWidth(2 * s);
                [[cVerte, 'Livré : "ancienne caisse verte" IFCO'], [cNoire, 'Livré : "nouvelle caisse noire" IFCO'],
                    ['', 'Retour : "ancienne caisse verte" IFCO'], ['', 'Retour : "nouvelle caisse noire" IFCO']].forEach(([valeur, libelle], i) => {
                    const haut = base + 86.8 + i * 15;
                    doc.rect(X(COL.A + 1), Y(haut), (COL.B - COL.A) * s, 15 * echelleY * s);
                    texte(valeur, (COL.A + COL.B) / 2 + 1, haut + 14.5, { align: 'center' });
                    texte(libelle, COL.B + 3.5, haut + 14.5);
                });

                texte(clientSociete || clientContact, COL.A + 2.3, base + 209.4, { taille: 16, largeur: 438 });
                texte('Noah Bevegni, ThéCol', COL.A + 2.3, base + 272.4, { taille: 16 });
                image(signature, 'PNG', 30.9, (base + 263) * echelleY, 95.5, 112.1);
                image(montagne, 'PNG', 254.2, (base + 277.5) * echelleY, 189.2, 80.5);
            };

            pages.forEach((liste, p) => {
                if (p > 0) doc.addPage();
                const derniere = p === pages.length - 1;
                if (p === 0) entete();
                const bas = tableau(liste, p === 0 ? enteteH : ligneH, derniere);
                if (derniere) pied(bas);
                if (pages.length > 1) {
                    doc.setFont(POLICE, 'normal');
                    doc.setFontSize(8 * FACTEUR);
                    doc.setTextColor(0, 0, 0);
                    doc.text(`BL-${blNum} · Page ${p + 1} / ${pages.length}`, PAGE_W / 2, PAGE_H - 38, { align: 'center' });
                }
            });

            const blob = doc.output('blob');
            return downloadBLExport(blob, `BL-${blNum}_${blDate}.pdf`, livraisonId, 'Bulletin de livraison exporté en PDF', session);
        }).catch(e => {
            console.error('exportBLPDF: échec de génération', e);
            showToast('Erreur lors de la génération du PDF', 'error');
        });
    } catch (e) {
        console.error('exportBLPDF: échec de génération', e);
        showToast('Erreur lors de la génération du PDF', 'error');
    }
};

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

// --- Export Excel du BL : outils XML ---
// Excel refuse tout le classeur (« Nous avons trouvé un problème dans le
// contenu ») pour une seule entorse au format : cellules d'une ligne hors de
// l'ordre des colonnes, caractère interdit en XML, image dans la cellule
// privée de sa valeur, etc.

// Retire les caractères interdits en XML 1.0 (ex. tabulation verticale collée depuis Word).
const xmlSafeText = (value) => Array.from(String(value ?? ''), (ch) => {
    const c = ch.codePointAt(0);
    return c === 0x9 || c === 0xA || c === 0xD || (c >= 0x20 && c <= 0xD7FF)
        || (c >= 0xE000 && c <= 0xFFFD) || c >= 0x10000 ? ch : '';
}).join('');

// Numéro de série Excel (système 1900) d'une date AAAA-MM-JJ, null si invalide.
const excelDateSerial = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
};

// Rang de colonne d'une référence (« C2 » → 3, « AA10 » → 27).
const xlsxColIndex = (ref) => [...String(ref).replace(/[^A-Z]/g, '')]
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

const serializeXlsxXml = (doc) => {
    const cleaned = new XMLSerializer().serializeToString(doc)
        .replace(/<ns\d+:/g, '<')
        .replace(/<\/ns\d+:/g, '</')
        .replace(/ xmlns:ns\d+="[^"]*"/g, '');
    return cleaned.startsWith('<?xml')
        ? cleaned
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + cleaned;
};

const exportBLExcel = (livraisonId) => {
    const session = _appSessionGen;
    if (typeof JSZip === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
    const data = prepareBLExport(livraisonId);
    if (!data) return;
    const {
        articles: sortedItems, pages, blNum, blDate, cVerte, cNoire, livraison,
        clientSociete, clientContact, clientAdresse, clientLocalite,
        facturationMode, facturationDestinataire
    } = data;

    const templatePath = 'templates/bl_template.xlsx';
    const xhr = new XMLHttpRequest();
    xhr.open('GET', templatePath, true);
    xhr.responseType = 'arraybuffer';

    xhr.onload = () => {
        if (xhr.status !== 200) {
            showToast('Template non trouvé: ' + templatePath, 'error');
            return;
        }

        JSZip.loadAsync(xhr.response).then(zip => {
            const sheetFile = zip.file('xl/worksheets/sheet1.xml');
            const ssFile = zip.file('xl/sharedStrings.xml');
            const tableFile = zip.file('xl/tables/table1.xml');
            const drawingFile = zip.file('xl/drawings/drawing1.xml');
            const stylesFile = zip.file('xl/styles.xml');
            const workbookFile = zip.file('xl/workbook.xml');

            if (!sheetFile || !ssFile) {
                showToast('Feuille non trouvée dans le template', 'error');
                return;
            }

            Promise.all([
                sheetFile.async('string'),
                ssFile.async('string'),
                tableFile ? tableFile.async('string') : Promise.resolve(null),
                drawingFile ? drawingFile.async('string') : Promise.resolve(null),
                stylesFile ? stylesFile.async('string') : Promise.resolve(null),
                workbookFile ? workbookFile.async('string') : Promise.resolve(null)
            ]).then(([sheetXml, ssXml, tableXml, drawingXml, stylesXml, workbookXml]) => {
                const parser = new DOMParser();
                const stylesDoc = stylesXml ? parser.parseFromString(stylesXml, 'text/xml') : null;
                const stylesOk = stylesDoc && stylesDoc.getElementsByTagName('parsererror').length === 0;
                let stylesModified = false;

                // Applique à une cellule une copie modifiée de son style.
                const stylesDerives = new Map();
                const deriverStyle = (cell, cle, modifier) => {
                    if (!stylesOk) return;
                    const cellXfs = stylesDoc.documentElement.getElementsByTagName('cellXfs')[0];
                    if (!cellXfs) return;
                    const id = `${cell.getAttribute('s') || 0}|${cle}`;
                    if (!stylesDerives.has(id)) {
                        const xfs = Array.from(cellXfs.childNodes).filter(n => n.nodeType === 1 && n.localName === 'xf');
                        const base = xfs[Number(cell.getAttribute('s')) || 0];
                        if (!base) return;
                        const xf = base.cloneNode(true);
                        modifier(xf);
                        cellXfs.appendChild(xf);
                        cellXfs.setAttribute('count', String(xfs.length + 1));
                        stylesModified = true;
                        stylesDerives.set(id, xfs.length);
                    }
                    cell.setAttribute('s', String(stylesDerives.get(id)));
                };
                const alignerCellule = (cell, attrs) => deriverStyle(cell, JSON.stringify(attrs), xf => {
                    let alignment = xf.getElementsByTagName('alignment')[0];
                    if (!alignment) {
                        alignment = stylesDoc.createElementNS(NS, 'alignment');
                        xf.insertBefore(alignment, xf.firstElementChild);
                    }
                    Object.entries(attrs).forEach(([k, v]) => alignment.setAttribute(k, v));
                    xf.setAttribute('applyAlignment', '1');
                });

                // Format JJ.MM.AAAA : le format « date courte » du modèle dépend
                // des réglages régionaux de l'ordinateur.
                const dateSuisse = (cell) => deriverStyle(cell, 'date', xf => {
                    const root = stylesDoc.documentElement;
                    let numFmts = root.getElementsByTagName('numFmts')[0];
                    if (!numFmts) {
                        numFmts = stylesDoc.createElementNS(NS, 'numFmts');
                        root.insertBefore(numFmts, root.firstElementChild);
                    }
                    const fmts = Array.from(numFmts.getElementsByTagName('numFmt'));
                    const code = 'dd\\.mm\\.yyyy';
                    let fmt = fmts.find(f => f.getAttribute('formatCode') === code);
                    if (!fmt) {
                        fmt = stylesDoc.createElementNS(NS, 'numFmt');
                        fmt.setAttribute('numFmtId', String(Math.max(163, ...fmts.map(f => Number(f.getAttribute('numFmtId')) || 0)) + 1));
                        fmt.setAttribute('formatCode', code);
                        numFmts.appendChild(fmt);
                        numFmts.setAttribute('count', String(fmts.length + 1));
                    }
                    xf.setAttribute('numFmtId', fmt.getAttribute('numFmtId'));
                    xf.setAttribute('applyNumberFormat', '1');
                });

                const ssDoc = parser.parseFromString(ssXml, 'text/xml');
                if (ssDoc.getElementsByTagName('parsererror').length > 0) {
                    showToast('Erreur lecture des chaînes partagées', 'error');
                    return;
                }
                const sheetDoc = parser.parseFromString(sheetXml, 'text/xml');
                if (sheetDoc.getElementsByTagName('parsererror').length > 0) {
                    showToast('Erreur parsing du template XML', 'error');
                    return;
                }

                // Chaînes partagées : celles du modèle restent telles quelles
                // (mise en forme comprise), les nouvelles s'ajoutent à la suite.
                const sstEl = ssDoc.documentElement;
                const ssIndex = new Map();
                const siEls = sstEl.getElementsByTagName('si');
                for (let i = 0; i < siEls.length; i++) {
                    let text = '';
                    const tEls = siEls[i].getElementsByTagName('t');
                    for (let k = 0; k < tEls.length; k++) {
                        if (tEls[k].parentNode.localName !== 'rPh') text += tEls[k].textContent;
                    }
                    if (!ssIndex.has(text)) ssIndex.set(text, i);
                }
                let ssTotal = siEls.length;

                const sharedStringIndex = (value) => {
                    const text = xmlSafeText(value);
                    if (ssIndex.has(text)) return ssIndex.get(text);
                    const si = ssDoc.createElementNS(NS, 'si');
                    const t = ssDoc.createElementNS(NS, 't');
                    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
                    t.textContent = text;
                    si.appendChild(t);
                    sstEl.appendChild(si);
                    ssIndex.set(text, ssTotal);
                    return ssTotal++;
                };

                // Une cellule réécrite perd formule, valeur et métadonnées
                // (vm : image dans la cellule) mais garde son style.
                const clearCellDom = (cell) => {
                    ['t', 'vm', 'cm'].forEach(attr => cell.removeAttribute(attr));
                    while (cell.firstChild) cell.removeChild(cell.firstChild);
                };

                const setCellValueDom = (cell, value) => {
                    clearCellDom(cell);
                    const vEl = sheetDoc.createElementNS(NS, 'v');
                    vEl.textContent = String(value);
                    cell.appendChild(vEl);
                };

                const setCellTextDom = (cell, text) => {
                    setCellValueDom(cell, sharedStringIndex(text));
                    cell.setAttribute('t', 's');
                };

                const findCellByRef = (row, ref) => {
                    const cells = row.getElementsByTagName('c');
                    for (let c = 0; c < cells.length; c++) {
                        if (cells[c].getAttribute('r') === ref) return cells[c];
                    }
                    return null;
                };

                // Cellule créée au besoin à sa place dans la ligne : Excel exige
                // les cellules dans l'ordre des colonnes.
                const cellAt = (row, ref) => {
                    const existing = findCellByRef(row, ref);
                    if (existing) return existing;
                    const cell = sheetDoc.createElementNS(NS, 'c');
                    cell.setAttribute('r', ref);
                    const col = xlsxColIndex(ref);
                    const next = Array.from(row.getElementsByTagName('c'))
                        .find(c => xlsxColIndex(c.getAttribute('r')) > col);
                    row.insertBefore(cell, next || null);
                    return cell;
                };

                const allRows = sheetDoc.getElementsByTagName('row');

                const fusionner = (ref) => {
                    const mergeCells = sheetDoc.getElementsByTagName('mergeCells')[0];
                    const merge = sheetDoc.createElementNS(NS, 'mergeCell');
                    merge.setAttribute('ref', ref);
                    mergeCells.appendChild(merge);
                    mergeCells.setAttribute('count', String(mergeCells.getElementsByTagName('mergeCell').length));
                };

                // Ligne du destinataire : C:F fusionnées, réduite si elle est trop longue.
                const ecrireDestinataire = (row, texte) => {
                    const n = row.getAttribute('r');
                    const cellF = cellAt(row, 'F' + n);
                    const style = cellF.getAttribute('s');
                    clearCellDom(cellF);
                    const cellC = cellAt(row, 'C' + n);
                    if (style) cellC.setAttribute('s', style);
                    setCellTextDom(cellC, texte || ' ');
                    alignerCellule(cellC, { horizontal: 'right', shrinkToFit: '1' });
                    fusionner(`C${n}:F${n}`);
                };

                const DATA_START = 15;
                const DATA_END = 38;
                const FOOTER_START = DATA_END + 1;
                const dataRowEls = {};

                for (let i = 0; i < allRows.length; i++) {
                    const r = allRows[i];
                    const rn = parseInt(r.getAttribute('r'), 10);
                    if (rn >= DATA_START && rn <= DATA_END) {
                        dataRowEls[rn] = r;
                        r.setAttribute('hidden', '1');
                    }
                }

                const extraRows = Math.max(0, sortedItems.length - 24);
                const FO = extraRows;
                // Décale de FO les lignes du pied de page dans une plage (« D57:F59 »).
                const shiftRef = (ref) => ref.replace(/([A-Z]+)(\d+)/g, (m, col, row) =>
                    col + (Number(row) >= FOOTER_START ? Number(row) + FO : row));

                if (FO > 0) {
                    const footerRows = [];
                    for (let i = 0; i < allRows.length; i++) {
                        const rn = parseInt(allRows[i].getAttribute('r'), 10);
                        if (rn >= FOOTER_START) footerRows.push(allRows[i]);
                    }
                    footerRows.sort((a, b) => parseInt(b.getAttribute('r'), 10) - parseInt(a.getAttribute('r'), 10));
                    footerRows.forEach(row => {
                        const oldR = parseInt(row.getAttribute('r'), 10);
                        const newR = oldR + FO;
                        row.setAttribute('r', String(newR));
                        const cells = row.getElementsByTagName('c');
                        for (let ci = 0; ci < cells.length; ci++) {
                            const cell = cells[ci];
                            const ref = cell.getAttribute('r');
                            cell.setAttribute('r', ref.replace(/[0-9]+$/, '') + newR);
                        }
                    });
                    const dimEl = sheetDoc.getElementsByTagName('dimension')[0];
                    if (dimEl) dimEl.setAttribute('ref', shiftRef(dimEl.getAttribute('ref')));
                    const mergeCells = sheetDoc.getElementsByTagName('mergeCell');
                    for (let mi = 0; mi < mergeCells.length; mi++) {
                        mergeCells[mi].setAttribute('ref', shiftRef(mergeCells[mi].getAttribute('ref')));
                    }
                    const sheetDataEl = sheetDoc.getElementsByTagName('sheetData')[0];
                    const newFooterStart = FOOTER_START + FO;
                    for (let i = 0; i < FO; i++) {
                        const newRowNum = FOOTER_START + i;
                        let insertBefore = null;
                        for (let j = 0; j < allRows.length; j++) {
                            if (parseInt(allRows[j].getAttribute('r'), 10) === newFooterStart) {
                                insertBefore = allRows[j];
                                break;
                            }
                        }
                        const templateRow = dataRowEls[DATA_END] || dataRowEls[DATA_START];
                        const newRow = sheetDoc.createElementNS(NS, 'row');
                        newRow.setAttribute('r', String(newRowNum));
                        newRow.setAttribute('spans', '1:6');
                        newRow.setAttribute('hidden', '1');
                        ['A', 'B', 'C', 'D'].forEach(col => {
                            const nc = sheetDoc.createElementNS(NS, 'c');
                            nc.setAttribute('r', col + newRowNum);
                            if (templateRow) {
                                const tc = findCellByRef(templateRow, col + DATA_END);
                                if (tc) {
                                    const s = tc.getAttribute('s');
                                    if (s) nc.setAttribute('s', s);
                                }
                            }
                            const vEl = sheetDoc.createElementNS(NS, 'v');
                            vEl.textContent = '0';
                            nc.appendChild(vEl);
                            newRow.appendChild(nc);
                        });
                        if (insertBefore && insertBefore.parentNode) {
                            insertBefore.parentNode.insertBefore(newRow, insertBefore);
                        } else {
                            sheetDataEl.appendChild(newRow);
                        }
                        dataRowEls[newRowNum] = newRow;
                    }
                }

                sortedItems.forEach(function(item, idx) {
                    const targetRowNum = DATA_START + idx;
                    const row = dataRowEls[targetRowNum];
                    if (!row) return;
                    const rStr = row.getAttribute('r');
                    const cellA = findCellByRef(row, 'A' + rStr);
                    if (cellA) setCellValueDom(cellA, item.quantite);
                    const cellB = findCellByRef(row, 'B' + rStr);
                    if (cellB) setCellTextDom(cellB, 'ThéCol - Thé Froid Artisanal');
                    const cellC = findCellByRef(row, 'C' + rStr);
                    if (cellC) setCellTextDom(cellC, item.aromeNom);
                    const cellD = findCellByRef(row, 'D' + rStr);
                    if (cellD) {
                        setCellTextDom(cellD, item.formatNom);
                        alignerCellule(cellD, { shrinkToFit: '1' });
                    }
                    // Arôme trop long pour sa colonne : la ligne s'agrandit.
                    const hauteur = item.aromeLignes.length;
                    if (hauteur > 1) {
                        [cellA, cellB, cellD].forEach(cell => cell && alignerCellule(cell, { vertical: 'center' }));
                        if (cellC) alignerCellule(cellC, { vertical: 'center', wrapText: '1' });
                        row.setAttribute('ht', String(14.5 * hauteur));
                        row.setAttribute('customHeight', '1');
                    }
                    row.removeAttribute('hidden');
                });

                for (let rn = DATA_START + sortedItems.length; rn <= DATA_END + FO; rn++) {
                    const row = dataRowEls[rn];
                    if (!row) continue;
                    row.setAttribute('hidden', '1');
                    const rStr = row.getAttribute('r');
                    const cellA = findCellByRef(row, 'A' + rStr);
                    if (cellA) setCellValueDom(cellA, 0);
                    const cellB = findCellByRef(row, 'B' + rStr);
                    if (cellB) setCellTextDom(cellB, ' ');
                    const cellC = findCellByRef(row, 'C' + rStr);
                    if (cellC) setCellTextDom(cellC, ' ');
                    const cellD = findCellByRef(row, 'D' + rStr);
                    if (cellD) setCellTextDom(cellD, ' ');
                }

                // D57:F59 (fusionnées) porte l'image de montagne placée dans la
                // cellule : sa valeur #VALUE! est le repli de l'image, à garder.
                for (let i = 0; i < allRows.length; i++) {
                    const row = allRows[i];
                    const rowNum = parseInt(row.getAttribute('r'));

                    if (rowNum >= DATA_START && rowNum <= DATA_END + FO) continue;

                    if (rowNum === 2) {
                        setCellTextDom(cellAt(row, 'C2'), `BL-${blNum}`);
                    }

                    if (rowNum === 5) {
                        const cellF = findCellByRef(row, 'F5');
                        if (cellF) {
                            const serial = excelDateSerial(blDate);
                            if (serial !== null) {
                                setCellValueDom(cellF, serial);
                                dateSuisse(cellF);
                            } else {
                                setCellTextDom(cellF, blDate || ' ');
                            }
                        }
                    }

                    if (rowNum === 7) {
                        ecrireDestinataire(row, clientSociete);
                    }

                    if (rowNum === 8) {
                        ecrireDestinataire(row, clientContact);
                    }

                    if (rowNum === 9) {
                        ecrireDestinataire(row, clientAdresse);
                    }

                    if (rowNum === 10) {
                        ecrireDestinataire(row, clientLocalite);
                    }

                    if (rowNum === 54 + FO) {
                        const cellA = findCellByRef(row, 'A' + (54 + FO));
                        if (cellA) {
                            setCellTextDom(cellA, clientSociete || clientContact || ' ');
                            alignerCellule(cellA, { horizontal: 'left', shrinkToFit: '1' });
                            fusionner(`A${rowNum}:F${rowNum}`);
                        }
                    }

                    if (rowNum >= 47 + FO && rowNum <= 49 + FO) {
                        const expectedMode = rowNum === 47 + FO ? 'email' : rowNum === 48 + FO ? 'poste' : 'autre';
                        const cellD = findCellByRef(row, 'D' + rowNum);
                        if (cellD) {
                            if (facturationMode === expectedMode) {
                                setCellTextDom(cellD, 'x');
                            } else {
                                setCellTextDom(cellD, ' ');
                            }
                        }
                    }

                    // Ligne « À » : adresse e-mail ou autre destination de la facture
                    // (sans mode choisi, le texte du modèle reste).
                    if (rowNum === 51 + FO && facturationMode) {
                        const cellE = cellAt(row, 'E' + rowNum);
                        setCellTextDom(cellE, facturationDestinataire || ' ');
                        if (facturationLignesBL(facturationDestinataire).length > 1) {
                            alignerCellule(cellE, { horizontal: 'left', vertical: 'top', wrapText: '1' });
                            fusionner(`E${rowNum}:F${rowNum + 1}`);
                        } else {
                            alignerCellule(cellE, { horizontal: 'left', shrinkToFit: '1' });
                            fusionner(`E${rowNum}:F${rowNum}`);
                        }
                    }

                    if (rowNum >= 48 + FO && rowNum <= 51 + FO) {
                        const cellA = findCellByRef(row, 'A' + rowNum);
                        if (cellA) {
                            if (rowNum === 48 + FO) {
                                setCellValueDom(cellA, cVerte);
                            } else if (rowNum === 49 + FO) {
                                setCellValueDom(cellA, cNoire);
                            } else {
                                clearCellDom(cellA);
                            }
                        }
                    }
                }

                // Ouvrir le BL en haut de page, pas sur la vue enregistrée dans le modèle.
                const sheetView = sheetDoc.getElementsByTagName('sheetView')[0];
                if (sheetView) {
                    sheetView.removeAttribute('topLeftCell');
                    const selections = sheetView.getElementsByTagName('selection');
                    for (let si = 0; si < selections.length; si++) {
                        selections[si].setAttribute('activeCell', 'A1');
                        selections[si].setAttribute('sqref', 'A1');
                    }
                }

                // Impression A4 : zone A:F (l'image du titre déborde d'1 mm sur G et
                // ajoutait une page presque vide). Jusqu'à 24 articles, le BL tient
                // sur une page (réduit au besoin) ; au-delà, pages à 100 % coupées
                // par paginerBL, comme le PDF, avec l'en-tête QTT / Description répété.
                const wsRoot = sheetDoc.documentElement;
                const rowNums = Array.from(allRows, r => parseInt(r.getAttribute('r'), 10)).filter(Number.isFinite);
                const lastRow = Math.max(61 + FO, ...rowNums);
                const pageSetupEl = wsRoot.getElementsByTagName('pageSetup')[0];
                const pageMarginsEl = wsRoot.getElementsByTagName('pageMargins')[0];
                if (pageMarginsEl && !wsRoot.getElementsByTagName('printOptions')[0]) {
                    // Centré sur la largeur : une page réduite ne reste pas collée à gauche.
                    const printOptions = sheetDoc.createElementNS(NS, 'printOptions');
                    printOptions.setAttribute('horizontalCentered', '1');
                    wsRoot.insertBefore(printOptions, pageMarginsEl);
                }
                if (FO === 0) {
                    let sheetPr = wsRoot.getElementsByTagName('sheetPr')[0];
                    if (!sheetPr) {
                        sheetPr = sheetDoc.createElementNS(NS, 'sheetPr');
                        wsRoot.insertBefore(sheetPr, wsRoot.firstElementChild);
                    }
                    let pageSetUpPr = sheetPr.getElementsByTagName('pageSetUpPr')[0];
                    if (!pageSetUpPr) {
                        pageSetUpPr = sheetDoc.createElementNS(NS, 'pageSetUpPr');
                        sheetPr.appendChild(pageSetUpPr);
                    }
                    pageSetUpPr.setAttribute('fitToPage', '1');
                    if (pageSetupEl) {
                        pageSetupEl.setAttribute('fitToWidth', '1');
                        pageSetupEl.setAttribute('fitToHeight', '1');
                    }
                } else if (pageSetupEl) {
                    const headerFooter = sheetDoc.createElementNS(NS, 'headerFooter');
                    const oddFooter = sheetDoc.createElementNS(NS, 'oddFooter');
                    oddFooter.textContent = `&C&8BL-${xmlSafeText(blNum).replace(/&/g, '&&')} · Page &P / &N`;
                    headerFooter.appendChild(oddFooter);
                    wsRoot.insertBefore(headerFooter, pageSetupEl.nextSibling);
                    const rowBreaks = sheetDoc.createElementNS(NS, 'rowBreaks');
                    rowBreaks.setAttribute('count', String(pages.length - 1));
                    rowBreaks.setAttribute('manualBreakCount', String(pages.length - 1));
                    let derniereLigne = DATA_START - 1;
                    pages.slice(0, -1).forEach(page => {
                        derniereLigne += page.length;
                        const brk = sheetDoc.createElementNS(NS, 'brk');
                        // id : ligne (comptée depuis 0) qui ouvre la page suivante.
                        brk.setAttribute('id', String(derniereLigne));
                        brk.setAttribute('max', '16383');
                        brk.setAttribute('man', '1');
                        rowBreaks.appendChild(brk);
                    });
                    wsRoot.insertBefore(rowBreaks, headerFooter.nextSibling);
                }
                if (workbookXml) {
                    const sheetName = (/<sheet\b[^>]*\sname="([^"]*)"/.exec(workbookXml) || [])[1];
                    if (sheetName) {
                        const sheetRef = `'${sheetName.replace(/'|&apos;/g, "''")}'`;
                        const names = `<definedName name="_xlnm.Print_Area" localSheetId="0">${sheetRef}!$A$1:$F$${lastRow}</definedName>`
                            + (FO > 0 ? `<definedName name="_xlnm.Print_Titles" localSheetId="0">${sheetRef}!$14:$14</definedName>` : '');
                        let wbXml = workbookXml.replace(/<definedName name="_xlnm\.Print_(?:Area|Titles)" localSheetId="0">[^<]*<\/definedName>/g, '');
                        wbXml = /<definedNames>/.test(wbXml)
                            ? wbXml.replace('<definedNames>', `<definedNames>${names}`)
                            : wbXml.replace('</sheets>', `</sheets><definedNames>${names}</definedNames>`);
                        zip.file('xl/workbook.xml', wbXml, { createFolders: false });
                    }
                }

                const cellEls = sheetDoc.getElementsByTagName('c');
                let stringRefs = 0;
                for (let ci = 0; ci < cellEls.length; ci++) {
                    if (cellEls[ci].getAttribute('t') === 's') stringRefs++;
                }
                sstEl.setAttribute('count', String(stringRefs));
                sstEl.setAttribute('uniqueCount', String(ssTotal));

                const noFolders = { createFolders: false };
                zip.file('xl/worksheets/sheet1.xml', serializeXlsxXml(sheetDoc), noFolders);
                zip.file('xl/sharedStrings.xml', serializeXlsxXml(ssDoc), noFolders);
                if (stylesModified) zip.file('xl/styles.xml', serializeXlsxXml(stylesDoc), noFolders);

                if (tableXml) {
                    // Le tableau suit le pied de page ; son filtre QTT ne gardait que
                    // 6, 12, 18 et 24 : il reprend la règle de l'export (QTT ≠ 0).
                    const newTableXml = tableXml
                        .replace(/(<(?:table|autoFilter)\b[^>]*?\sref=")([^"]+)"/g,
                            (m, head, ref) => `${head}${shiftRef(ref)}"`)
                        .replace(/<filterColumn colId="0">[\s\S]*?<\/filterColumn>/,
                            '<filterColumn colId="0"><customFilters><customFilter operator="notEqual" val="0"/></customFilters></filterColumn>');
                    zip.file('xl/tables/table1.xml', newTableXml, noFolders);
                }

                if (drawingXml) {
                    // Le « À » (image opaque) passe de la ligne 7 à la ligne 6 : il
                    // masquait les noms longs. Les images du pied suivent les lignes
                    // ajoutées (lignes comptées depuis 0).
                    const newDrawingXml = drawingXml.replace(
                        /<xdr:row>6<\/xdr:row>\s*<xdr:rowOff>19049<\/xdr:rowOff>([\s\S]*?)<xdr:row>7<\/xdr:row>\s*<xdr:rowOff>27244<\/xdr:rowOff>/,
                        '<xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff>$1<xdr:row>5</xdr:row><xdr:rowOff>198695</xdr:rowOff>'
                    ).replace(/<xdr:row>(\d+)<\/xdr:row>/g, (m, r) =>
                        `<xdr:row>${Number(r) >= FOOTER_START - 1 ? Number(r) + FO : r}</xdr:row>`);
                    zip.file('xl/drawings/drawing1.xml', newDrawingXml, noFolders);
                }

                zip.generateAsync({
                    type: 'blob',
                    compression: 'DEFLATE',
                    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                }).then(blob => {
                    return downloadBLExport(blob, `BL-${blNum}_${blDate}.xlsx`, livraison.id, 'Bulletin de livraison exporté', session);
                }).catch(err => {
                    console.error('ZIP gen error:', err);
                    showToast('Erreur génération fichier', 'error');
                });
            }).catch(err => {
                console.error('Parse error:', err);
                showToast('Erreur lecture template', 'error');
            });
        }).catch(err => {
            console.error('JSZip error:', err);
            showToast('Erreur ouverture template', 'error');
        });
    };

    xhr.onerror = () => {
        showToast('Erreur chargement template', 'error');
    };

    xhr.send();
};
