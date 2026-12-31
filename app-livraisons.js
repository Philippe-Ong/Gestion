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

// Archives des BL (v15.0, choix de l'utilisateur). Un BL passe seul dans les archives
// BL_ARCHIVAGE_MOIS mois après sa date : c'est calculé à l'affichage, sans rien écrire.
// « Archiver » / « Désarchiver » dans son menu « ⋯ » fixent le champ archive :
// true = archivé à la main ; false = gardé dans la liste malgré la date ; absent = selon la date.
// Le bouton « Archives » de la page bascule entre les BL en cours et archivés, mêmes filtres.
const livraisonsArchivesAffichees = () => DB.getFilter('livraison_archives') === 'oui';

// Date d'archivage automatique (AAAA-MM-JJ) : même jour, BL_ARCHIVAGE_MOIS mois plus tard,
// ramené au dernier jour d'un mois plus court (31 janvier → 28 ou 29 février)
const blDateArchivageAuto = (l) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(l.dateBL || '');
    if (!m) return null;
    const mois = Number(m[2]) - 1 + CONSTANTS.BL_ARCHIVAGE_MOIS;
    const annee = Number(m[1]) + Math.floor(mois / 12);
    const moisCible = mois % 12;
    const jour = Math.min(Number(m[3]), new Date(Date.UTC(annee, moisCible + 1, 0)).getUTCDate());
    return `${annee}-${String(moisCible + 1).padStart(2, '0')}-${String(jour).padStart(2, '0')}`;
};
const blArchiveAuto = (l) => {
    const date = blDateArchivageAuto(l);
    return !!date && getLocalDateISOString() >= date;
};
const blArchive = (l) => l.archive === true || (l.archive !== false && blArchiveAuto(l));

const basculerArchivesLivraisons = () => {
    DB.setFilter('livraison_archives', livraisonsArchivesAffichees() ? '' : 'oui');
    renderLivraisons();
};

const archiverLivraison = (id, archive) => {
    const livraisons = DB.get('livraisons') || [];
    const index = livraisons.findIndex(l => l.id === id);
    if (index === -1) return;
    const bl = { ...livraisons[index] };
    if (archive) bl.archive = true;
    else if (blArchiveAuto(bl)) bl.archive = false;
    else delete bl.archive;
    livraisons[index] = bl;
    if (!DB.set('livraisons', livraisons)) return;
    showToast(`BL-${getBLNumero(bl)} ${archive ? 'archivé' : 'désarchivé'}`);
    renderLivraisons();
};

const resetLivraisonFilters = () => {
    DB.setFilter('livraison_year', '');
    DB.setFilter('livraison_client', '');
    DB.setFilter('livraison_search', '');
    renderLivraisons();
};

// Livraisons / Bulletins de Livraison
const blAnnee = (l) => (l.dateBL ? l.dateBL.substring(0, 4) : '2024');

// Texte cherché par la recherche des BL : numéros, client, date, articles et lots
const blTexteRecherche = (l, commande, client) => [
    `BL-${getBLNumero(l)}`,
    commande ? `#${getCommandeNumero(commande)}` : '',
    client?.societe || '',
    client?.nom || '',
    l.dateBL || '',
    ...(l.lignes || []).map(line => `${line.aromeNom || ''} ${line.formatNom || ''}`),
    ...((l.lotsTraces && l.lotsTraces.length > 0) ? l.lotsTraces : buildLotsTracesForCommande(commande))
        .map(t => `lot ${formatLotNumero(t.numLot || t.lotId)}`)
].join(' ').toLowerCase();

const blCarteHtml = (liv, { commandes, clients, aromes, formats, ecrituresCompta }) => {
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

    const exporter = (libelle) => `<button class="btn btn-sm btn-primary" data-click="prepare-bl-export" data-id="${escapeHtml(liv.id)}">${libelle}</button>`;
    const facturer = `<button class="btn btn-sm btn-secondary" data-click="facture-ouvrir" data-id="${escapeHtml(liv.id)}">${ecritureFacture ? 'Facture' : 'Facturer'}</button>`;
    const menu = (avantHtml = '') => rowMenuHtml(`BL-${getBLNumero(liv)}`, `${avantHtml}<button type="button" data-click="archiver-livraison" data-id="${escapeHtml(liv.id)}" data-archive="${blArchive(liv) ? 'non' : 'oui'}">${blArchive(liv) ? 'Désarchiver' : 'Archiver'}</button>
                                    <button type="button" class="is-danger" data-click="delete-livraison" data-id="${escapeHtml(liv.id)}">Supprimer</button>`);
    const details = `<button type="button" data-click="show-livraison-details" data-id="${escapeHtml(liv.id)}">Détails</button>`;

    return `<div class="glisse">
                        ${carteTelHtml({
        click: 'show-livraison-details', id: liv.id, titre: client?.societe || client?.nom || 'N/A', valeur: `${totalItems} bt`,
        sous: `BL-${getBLNumero(liv)} · ${formatDate(liv.dateBL)}`,
        etat: etatFacture ? `facture ${etatFacture.texte.toLowerCase()}` : 'à facturer',
        ton: !etatFacture ? '' : etatFacture.regle ? 'ok' : etatFacture.echue ? 'danger' : 'alerte'
    })}
                        <div class="commande-card seulement-bureau">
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
                            <div class="lot-card-actions seulement-bureau" style="margin-top: 10px;">
                                ${exporter('Préparer / Exporter')}
                                ${facturer}
                                <button class="btn btn-sm btn-secondary" data-click="show-livraison-details" data-id="${escapeHtml(liv.id)}">Détails</button>
                                ${menu()}
                            </div>
                        </div>
                        ${glisseActionsHtml(exporter('Exporter') + facturer + menu(details))}
                    </div>`;
};

const blFiltresHtml = (livraisons, clients, f) => {
    const years = [...new Set(livraisons.map(blAnnee))].sort().reverse();
    return `
            <div class="filters">
                <input type="search" id="filterLivraisonSearch" placeholder="Rechercher BL, client, commande, n° de lot..." value="${escapeHtml(f.search)}" aria-label="Rechercher un bulletin de livraison" data-live-search="livraison_search">
                <select id="filterLivraisonYear" data-change="filtre-page" data-filtre="livraison_year" data-rendu="livraisons">
                    <option value="">Toutes les années</option>
                    ${years.map(y => `<option value="${y}" ${f.year === y ? 'selected' : ''}>${y}</option>`).join('')}
                </select>
                <select id="filterLivraisonClient" data-change="filtre-page" data-filtre="livraison_client" data-rendu="livraisons">
                    <option value="">Tous les clients</option>
                    ${clients.filter(c => c.actif).map(c => `<option value="${escapeHtml(c.id)}" ${f.client === c.id ? 'selected' : ''}>${escapeHtml(c.societe || c.nom)}</option>`).join('')}
                </select>
                ${(f.year || f.client || f.search) ? `<button class="btn btn-sm btn-secondary" data-click="reset-livraison-filters">Réinitialiser</button>` : ''}
            </div>`;
};

const livraisonsBarreHtml = archives => pageToolbar(`
            <button type="button" class="btn btn-secondary" data-click="livraisons-archives">${archives ? '← Livraisons' : 'Archives'}</button>`);

const renderLivraisons = () => {
    const archives = livraisonsArchivesAffichees();
    // Le titre de la barre du haut suit le mode (BL en cours ou archivés)
    const titre = document.getElementById('pageTitle');
    if (titre) titre.textContent = archives ? 'BL archivés' : 'Livraisons';
    const livraisons = (DB.get('livraisons') || []).filter(l => blArchive(l) === archives);
    const donnees = {
        commandes: DB.get('commandes') || [],
        clients: DB.get('clients') || [],
        aromes: DB.get('aromes') || [],
        formats: DB.get('formats') || [],
        ecrituresCompta: DB.get('compta_ecritures') || []
    };
    const f = {
        year: DB.getFilter('livraison_year'),
        client: DB.getFilter('livraison_client'),
        search: DB.getFilter('livraison_search')
    };

    const filteredLivraisons = livraisons.filter(l => {
        const commande = donnees.commandes.find(c => c.id === l.commandeId);
        const client = destinataireBL(l, commande, donnees.clients);
        const matchesYear = !f.year || blAnnee(l) === f.year;
        const matchesClient = !f.client || l.clientId === f.client;
        const matchesSearch = !f.search || blTexteRecherche(l, commande, client).includes(f.search.toLowerCase().trim());
        return matchesYear && matchesClient && matchesSearch;
    });

    const html = `
        <div class="livraisons-page">
            ${livraisonsBarreHtml(archives)}
            ${blFiltresHtml(livraisons, donnees.clients, f)}

            <div class="livraisons-list">
                ${filteredLivraisons.length === 0 ? `<div class="commande-empty">${archives ? 'Aucun BL archivé' : 'Aucun bulletin de livraison'}</div>`
        : filteredLivraisons.sort((a, b) => new Date(b.dateBL) - new Date(a.dateBL)).map(liv => blCarteHtml(liv, donnees)).join('')}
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

const blLignesHtml = (lignes, aromes, formats) => lignes.map(l => {
    const a = aromes.find(a => a.id === l.aromeId);
    const f = formats.find(f => f.id === l.formatId);
    return `
            <li class="cmd-line bl-line">
                <span class="aroma-tile-dot" style="background:${safeColor(a?.couleur)}"></span>
                <div class="cmd-line-main"><div class="cmd-line-name">${escapeHtml(l.aromeNom || a?.nom || '?')} <span class="stock-group-format">· ${escapeHtml(l.formatNom || f?.nom || '?')}</span></div></div>
                <span class="cmd-line-qty">${escapeHtml(twinFmtInt(l.quantite))} bt</span>
            </li>`;
}).join('');

// Date du BL, date de livraison et dernier export (avec l'heure)
const blDatesHtml = (livraison, commande) => {
    const dernierExport = getBLLastExportDate(livraison);
    return `
            <div class="trace-life">
                <div class="trace-dates">
                    <div class="trace-date"><span class="trace-date-label">Date du BL</span><span class="trace-date-value">${escapeHtml(livraison.dateBL ? formatDate(livraison.dateBL) : '—')}</span></div>
                    <div class="trace-date"><span class="trace-date-label">Livrée le</span><span class="trace-date-value">${escapeHtml(commande?.dateLivraisonEffective ? formatJourTrace(commande.dateLivraisonEffective) : '—')}</span></div>
                    <div class="trace-date"><span class="trace-date-label">Dernier export</span><span class="trace-date-value">${escapeHtml(dernierExport ? formatJourTrace(dernierExport) : 'Jamais')}</span>${dernierExport ? `<span class="trace-date-rel">${escapeHtml(new Date(dernierExport).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' }))}</span>` : ''}</div>
                </div>
            </div>`;
};

// Bouteilles, caisses et bouteilles tracées (en alerte si toutes ne le sont pas)
const blChiffresHtml = (livraison, totalItems, totalTrace) => {
    const caissesVertes = parseInt(livraison.caissesVertesLivrees, 10) || 0;
    const caissesNoires = parseInt(livraison.caissesNoiresLivrees, 10) || 0;
    const kpi = (label, value, extra = '') => `<div class="trace-kpi${extra}"><span class="trace-kpi-value">${escapeHtml(value)}</span><span class="trace-kpi-label">${escapeHtml(label)}</span></div>`;
    return `
            <div class="trace-kpis bl-kpis">
                ${kpi('Bouteilles', `${twinFmtInt(totalItems)} bt`)}
                ${kpi('Caisses vertes', twinFmtInt(caissesVertes))}
                ${kpi('Caisses noires', twinFmtInt(caissesNoires))}
                ${kpi('Tracées', `${twinFmtInt(totalTrace)} bt`, totalTrace === totalItems ? ' trace-kpi--stock' : ' trace-kpi--warn')}
            </div>`;
};

const blDestinataireHtml = (dest) => {
    if (!dest) return '';
    const destLignes = [
        dest.societe && dest.nom && dest.nom !== dest.societe ? dest.nom : '',
        dest.adresse,
        `${dest.npa || ''} ${dest.localite || ''}`.trim()
    ].filter(Boolean);
    return `
            <section class="trace-section">
                <h4 class="trace-section-title">Destinataire</h4>
                <div class="bl-dest">
                    <div class="rappel-client-name">${escapeHtml(dest.societe || dest.nom || '')}</div>
                    ${destLignes.map(l => `<div class="rappel-client-info">${escapeHtml(l)}</div>`).join('')}
                    ${dest.coord ? `<div class="rappel-client-info">${linkifyContact(dest.coord)}</div>` : ''}
                </div>
            </section>`;
};

const showLivraisonDetails = (id) => {
    const livraison = (DB.get('livraisons') || []).find(l => l.id === id);
    if (!livraison) return;
    const aromes = DB.get('aromes') || [];
    const commande = (DB.get('commandes') || []).find(c => c.id === livraison.commandeId);
    const client = destinataireBL(livraison, commande, DB.get('clients') || []);
    const lignesHtml = blLignesHtml(livraison.lignes || [], aromes, DB.get('formats') || []);
    const { lotsTraces, totalItems, totalTrace, forcedCount } = buildBLTraceSummary(livraison, commande);

    modal.show(`BL-${getBLNumero(livraison)}`, `
        <div class="trace-sheet">
            ${blHeroHtml(livraison, client, commande)}
${blDatesHtml(livraison, commande)}
${blChiffresHtml(livraison, totalItems, totalTrace)}

            ${blDestinataireHtml(client)}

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
