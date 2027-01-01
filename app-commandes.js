let weekCalendarSelectedDate = '';
let _commandeModalClientOptions = [];

const diagnoseCommandeMontant = (commande, clients, formats) => {
    const client = clients.find(c => c.id === commande.clientId);
    const report = {
        cmdId: commande.id,
        cmdNumero: getCommandeNumero(commande),
        clientId: commande.clientId,
        clientFound: !!client,
        clientLabel: client ? (client.societe || client.nom || '(sans nom)') : '(client introuvable)',
        tarifsCategorie: client ? (client.tarifs || '(vide)') : null,
        items: [],
        total: 0,
        hasPrice: false,
        lignesSansTarif: 0,
        btSansTarif: 0
    };
    getItems(commande).forEach((item, idx) => {
        const resolved = resolveCommandeFormat(item, formats);
        const fmt = resolved?.format;
        const key = fmt ? getFormatPriceKey(fmt) : null;
        const rawClient = key ? client?.[key] : null;
        let priceClient = parseFloat(String(rawClient || '').replace(',', '.'));
        if (!Number.isFinite(priceClient)) priceClient = null;
        let pricePreset = null;
        if (key && TARIF_PRESETS[client?.tarifs]) {
            pricePreset = parseFloat(TARIF_PRESETS[client.tarifs][key]);
            if (!Number.isFinite(pricePreset)) pricePreset = null;
        }
        const tarifActuel = (priceClient && priceClient > 0)
            ? priceClient
            : (pricePreset && pricePreset > 0 ? pricePreset : null);
        const prixEnregistre = commande.statut === 'livrée' && Object.hasOwn(item, 'prixVenteUnitaire');
        const priceUsed = prixEnregistre
            ? (estMontantConnu(item.prixVenteUnitaire) ? item.prixVenteUnitaire : null) : tarifActuel;
        // Bouteilles offertes (en plus de la commande) : tracées, jamais facturées
        const sansTarif = !item.offert && !(priceUsed > 0);
        const ligneTotal = (priceUsed != null && !item.offert) ? priceUsed * (item.quantite || 0) : 0;
        report.items.push({
            idx,
            aromeId: item.aromeId,
            formatId: item.formatId,
            formatFound: !!fmt,
            formatSource: resolved?.source || null,
            formatNom: fmt?.nom || null,
            contenanceCl: fmt?.contenanceCl ?? null,
            priceKey: key,
            priceFromClient: priceClient,
            priceFromPreset: pricePreset,
            priceUsed,
            sansTarif,
            quantite: item.quantite || 0,
            ligneTotal
        });
        if (sansTarif) {
            report.lignesSansTarif++;
            report.btSansTarif += Number(item.quantite) || 0;
        } else if (!item.offert) {
            report.total += ligneTotal;
            report.hasPrice = true;
        }
    });
    report.complet = report.items.length > 0 && !report.lignesSansTarif;
    if (report.complet) report.hasPrice = true;
    if (!report.hasPrice) report.total = null;
    return report;
};

const getCommandeMontant = (commande, clients, formats) => {
    const r = diagnoseCommandeMontant(commande, clients, formats);
    return r.complet ? r.total : null;
};

if (typeof window !== 'undefined') {
    window.debugMontants = () => {
        const cmds = (DB.get('commandes') || []).slice(0, 20);
        const clients = DB.get('clients') || [];
        const formats = DB.get('formats') || [];
        const report = cmds.map(cmd => diagnoseCommandeMontant(cmd, clients, formats));
        try {
            console.table(report.map(r => ({
                cmd: r.cmdNumero, client: r.clientLabel,
                items: r.items.length, total: r.total, hasPrice: r.hasPrice
            })));
        } catch (_) {}
        console.log('[debugMontants] formats in DB:', formats);
        console.log('[debugMontants] full diag:', report);
        return report;
    };
}

const updateCommandeTotalModal = () => {
    const form = document.getElementById('commandeForm');
    if (!form) return;
    const clientId = form.querySelector('select[name="clientId"]')?.value;
    const clients = DB.get('clients') || [];
    const formats = DB.get('formats') || [];

    const items = [];
    let totalBouteilles = 0;
    form.querySelectorAll('.item-qty-input').forEach(input => {
        const qty = parseInt(input.value, 10) || 0;
        if (qty > 0) {
            const match = input.name.match(/items\[([^\]]+)\]\[([^\]]+)\]/);
            if (match) {
                items.push({ aromeId: match[1], formatId: match[2], quantite: qty });
                totalBouteilles += qty;
            }
        }
    });
    // Client ponctuel : client temporaire avec la catégorie tarif choisie
    let effectiveClients = clients;
    if (clientId === '__ponctuel__') {
        const tarif = form.querySelector('select[name="ponctuelTarif"]')?.value || 'prive';
        effectiveClients = clients.concat({ id: '__ponctuel__', tarifs: tarif });
    }

    const tempCmd = { clientId, items };
    const montant = getCommandeMontant(tempCmd, effectiveClients, formats);

    const totalValueEl = document.getElementById('commandeTotalValue');
    const totalSubEl = document.getElementById('commandeTotalSub');
    if (totalValueEl) totalValueEl.textContent = formatChf(montant);
    if (totalSubEl) totalSubEl.textContent = `${totalBouteilles} bouteille${totalBouteilles > 1 ? 's' : ''}`;
};

// Step tracker and week calendar for commandes
const renderStepTracker = (statut) => {
    if (statut === 'annulee') return '';
    const steps = [
        { key: 'creee',    label: 'Créée' },
        { key: 'produite', label: 'Produite' },
        { key: 'livree',   label: 'Livrée' }
    ];
    const currentIdx = statut === 'en_attente' ? 0
                     : statut === 'produite'   ? 1
                     : statut === 'livrée'      ? 2 : 0;
    const treatAsDone = statut === 'livrée';
    return `<div class="step-tracker">
        ${steps.map((s, i) => {
            const state = treatAsDone
                ? 'done'
                : (i < currentIdx ? 'done' : i === currentIdx ? 'current' : 'pending');
            const connector = i < steps.length - 1
                ? `<div class="step-connector ${(treatAsDone || i < currentIdx) ? 'done' : ''}"></div>`
                : '';
            return `<div class="step ${state}">
                <div class="step-dot">${state === 'done' ? '✓' : i + 1}</div>
                <div class="step-label">${s.label}</div>
            </div>${connector}`;
        }).join('')}
    </div>`;
};

let weekCalendarOffset = 0;

const renderWeekCalendar = (commandesByDate) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monday = new Date(today);
    const day = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - day + (weekCalendarOffset * 7));
    const days = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        days.push(d);
    }
    const iso = (d) => {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day2 = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day2}`;
    };
    const todayIso = iso(today);
    const monthLabel = monday.toLocaleDateString('fr-CH', { month: 'long', year: 'numeric' });
    return `<div class="week-calendar-wrap">
        <div class="week-calendar-header">
            <button type="button" class="btn-bare" data-click="week-calendar" data-delta="-1" aria-label="Semaine précédente">‹</button>
            <span class="week-month">${escapeHtml(monthLabel)}</span>
            <button type="button" class="btn-bare" data-click="week-calendar" data-delta="1" aria-label="Semaine suivante">›</button>
        </div>
        <div class="week-calendar">
            ${days.map(d => {
                const dStr = iso(d);
                const isToday = dStr === todayIso;
                const isSelected = dStr === weekCalendarSelectedDate;
                const hasOrders = (commandesByDate[dStr] || 0) > 0;
                const dayLetter = ['L', 'M', 'M', 'J', 'V', 'S', 'D'][(d.getDay() + 6) % 7];
                return `<button type="button" class="week-day ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}" data-click="select-week-day" data-date="${escapeHtml(dStr)}">
                    <span class="week-day-name">${dayLetter}</span>
                    <span class="week-day-num">${d.getDate()}</span>
                    ${hasOrders ? '<span class="week-day-dot"></span>' : ''}
                </button>`;
            }).join('')}
        </div>
    </div>`;
};

const changeWeekCalendar = (delta) => {
    weekCalendarOffset += delta;
    renderCommandes();
};
const selectWeekDay = (dateStr) => {
    weekCalendarSelectedDate = (weekCalendarSelectedDate === dateStr) ? '' : dateStr;
    renderCommandes();
};

// Commandes
const COMMANDE_BADGES = {
    'en_attente': 'badge-en-attente',
    'produite':   'badge-produite',
    'livrée':      'badge-livree',
    'annulee':    'badge-annulee'
};

// Commandes affichées : archives (livrées, annulées) ou actives, puis filtres
// de statut, de jour de livraison et de client (actives seulement)
const commandesAffichees = (commandesScope, showArchives, filtres) => {
    let filtered = commandesScope;
    if (!showArchives) {
        if (filtres.statut) filtered = filtered.filter(c => c.statut === filtres.statut);
        if (weekCalendarSelectedDate) {
            filtered = filtered.filter(c => String(c.dateLivraison || '').slice(0, 10) === weekCalendarSelectedDate);
        }
        if (filtres.client) filtered = filtered.filter(c => c.clientId === filtres.client);
    }
    return filtered.sort((a, b) => new Date(b.dateCommande) - new Date(a.dateCommande));
};

const commandeCarteHtml = (cmd, clients, aromes, formats) => {
    const client = clients.find(cl => cl.id === cmd.clientId);
    const clientLabel = client?.societe || client?.nom || 'Client inconnu';
    const safeItems = cmd.items || [];
    const totalItems = safeItems.reduce((sum, i) => sum + (i.quantite || 0), 0);
    const articlesPreview = safeItems.slice(0, 3).map(i => {
        const a = aromes.find(a => a.id === i.aromeId);
        const f = formats.find(f => f.id === i.formatId);
        return `${i.quantite}× ${a?.nom || '?'} ${f?.nom || '?'}${libelleEnPlus(i)}`;
    }).join(' • ');
    const more = safeItems.length > 3 ? ` • +${safeItems.length - 3}` : '';
    const montant = getCommandeMontant(cmd, clients, formats);
    const cardClass = `commande-card statut-${escapeHtml(cmd.statut === 'livrée' ? 'livree' : cmd.statut)}`;
    return `<a href="#commandes" class="${cardClass}" data-click="show-commande-details" data-id="${escapeHtml(cmd.id)}" data-prevent>
                <div class="commande-card-header">
                    <span class="commande-card-numero">#${escapeHtml(getCommandeNumero(cmd))}</span>
                    <span class="badge ${COMMANDE_BADGES[cmd.statut] || 'badge-default'}">${escapeHtml(getCommandeStatutLabel(cmd.statut))}</span>
                </div>
                <div class="commande-card-name">${escapeHtml(clientLabel)}</div>
                <div class="commande-card-items">${escapeHtml(articlesPreview + more)} • ${totalItems} bt</div>
                <div class="commande-card-footer">
                    <span class="commande-card-date">Livraison ${formatDateLivraison(cmd)}</span>
                    <span class="commande-card-amount ${montant === null ? 'muted' : ''}">${formatChf(montant)}</span>
                </div>
            </a>`;
};

const commandesBarreHtml = showArchives => pageToolbar(`
            <button type="button" class="btn btn-secondary" data-click="toggle-archives" title="${showArchives ? 'Voir commandes actives' : 'Voir archives'}">
                ${showArchives ? '← Actives' : 'Archives'}
            </button>
            ${showArchives
        ? `<button type="button" class="btn btn-secondary" data-click="export-archives" data-filtres="false" title="Exporter Excel">📤 Excel</button>`
        : `<button type="button" class="btn btn-secondary" data-click="attribuer-stock" title="Marquer produites les commandes en attente réalisables avec le stock libre (hors bouteilles réservées aux commandes déjà produites)">Attribuer le stock</button>
                   <button type="button" class="btn btn-primary" data-click="nouvelle-commande">+ Créer</button>`}
        `);

// Filtres de statut (Toutes, En attente, Produite) avec le nombre de commandes actives
const commandesPastillesHtml = (commandesScope, statutFiltre) => {
    const countByStatut = { en_attente: 0, produite: 0, 'livrée': 0, annulee: 0 };
    commandesScope.forEach(c => { if (countByStatut[c.statut] !== undefined) countByStatut[c.statut]++; });
    const pillBtn = (key, label) => `
        <button type="button" class="status-pill ${statutFiltre === key ? 'active' : ''}" data-click="toggle-pill-statut" data-value="${escapeHtml(key)}">
            ${label}
            <span class="pill-count">${countByStatut[key] || 0}</span>
        </button>`;
    return `
            <div class="status-pills">
                <button type="button" class="status-pill ${!statutFiltre ? 'active' : ''}" data-click="toggle-pill-statut" data-value="">
                    Toutes
                    <span class="pill-count">${commandesScope.length}</span>
                </button>
                ${pillBtn('en_attente', 'En attente')}
                ${pillBtn('produite', 'Produite')}
            </div>
        `;
};

// Bandeau d'un filtre actif (jour de livraison ou client), avec son bouton « Effacer »
const commandesBandeauFiltreHtml = (libelle, boutonAttributs) => `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; background: var(--bg-secondary); border-radius: var(--radius-md); margin-bottom: 12px; font-size: 12px;">
            <span>${libelle}</span>
            <button type="button" class="btn-bare" style="color: var(--primary); font-size: 12px; padding: 0;" ${boutonAttributs}>Effacer ✕</button>
        </div>`;

const renderCommandes = () => {
    const filtres = { statut: DB.getFilter('statut') || '', client: DB.getFilter('commandeClient') || '' };
    const showArchives = localStorage.getItem('thecol_show_archives') === 'true';
    // Le titre de la barre du haut suit le mode (commandes actives ou archives)
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = showArchives ? 'Archives' : 'Commandes';

    const allCommandes = DB.get('commandes') || [];
    const commandesScope = showArchives
        ? allCommandes.filter(c => c.statut === 'livrée' || c.statut === 'annulee')
        : allCommandes.filter(c => c.statut !== 'livrée' && c.statut !== 'annulee');
    const clients = DB.get('clients') || [];
    const clientFiltre = filtres.client ? clients.find(c => c.id === filtres.client) : null;
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];

    const commandesByDate = {};
    commandesScope.forEach(c => {
        if (c.dateLivraison) {
            const k = String(c.dateLivraison).slice(0, 10);
            commandesByDate[k] = (commandesByDate[k] || 0) + 1;
        }
    });

    const filtered = commandesAffichees(commandesScope, showArchives, filtres);
    const cardsHtml = filtered.length === 0
        ? '<div class="commande-empty">Aucune commande</div>'
        : filtered.map(cmd => commandeCarteHtml(cmd, clients, aromes, formats)).join('');

    const html = `
        ${commandesBarreHtml(showArchives)}

        ${!showArchives ? renderWeekCalendar(commandesByDate) : ''}

        ${!showArchives ? commandesPastillesHtml(commandesScope, filtres.statut) : ''}

        ${!showArchives && weekCalendarSelectedDate ? commandesBandeauFiltreHtml(`📅 Filtre : livraisons du ${formatDate(weekCalendarSelectedDate)}`, `data-click="select-week-day" data-date="${escapeHtml(weekCalendarSelectedDate)}"`) : ''}
        ${!showArchives && filtres.client && clientFiltre ? commandesBandeauFiltreHtml(`👤 Filtre : ${escapeHtml(clientFiltre.societe || clientFiltre.nom || 'Client')}`, 'data-click="effacer-filtre-client-commandes"') : ''}

        <div class="commandes-list">
            ${cardsHtml}
        </div>
    `;

    safeRender(html);
};

const onMatrixCellInput = (input) => {
    const cell = input.closest('td');
    if (cell) {
        const val = parseInt(input.value, 10) || 0;
        cell.classList.toggle('filled', val > 0);
    }
    updateCommandeTotalModal();
};

const onCommandeClientChange = (select) => {
    const fields = document.getElementById('ponctuelFields');
    if (fields) fields.style.display = select.value === '__ponctuel__' ? '' : 'none';
    updateCommandeTotalModal();
};

const lireArticlesCommande = form => {
    const articles = [];
    for (const input of form.querySelectorAll('.item-qty-input')) {
        const quantite = parseInt(input.value, 10) || 0;
        const ids = input.name.match(/items\[([^\]]+)\]\[([^\]]+)\]/);
        if (quantite > 0 && ids) articles.push({ aromeId: ids[1], formatId: ids[2], quantite });
    }
    return articles;
};

// Matrice arôme × format de la fenêtre de commande. Les arômes et formats désactivés
// mais présents dans la commande y restent, pour que l'enregistrement ne supprime pas ces lignes.
const commandeMatriceHtml = (source, aromes, formats) => {
    const usedIds = (key) => new Set((source?.items || []).map(i => i[key]));
    const usedAromeIds = usedIds('aromeId');
    const usedFormatIds = usedIds('formatId');
    const matrixAromes = [...aromes, ...DB.get('aromes').filter(a => !a.actif && usedAromeIds.has(a.id))];
    const contenance = (format) => resolveFormatContenance(format.nom, [format]) || Infinity;
    const matrixFormats = [...formats, ...DB.get('formats').filter(f => f.actif === false && usedFormatIds.has(f.id))]
        .sort((a, b) => contenance(a) - contenance(b) || a.nom.localeCompare(b.nom, 'fr-CH'));
    const inactifTag = (r) => (r.actif ? '' : ' <small>(inactif)</small>');
    const celluleHtml = (a, f) => {
        const item = source?.items?.find(i => i.aromeId === a.id && i.formatId === f.id);
        const qty = item ? item.quantite : '';
        const safeName = `items[${escapeHtml(a.id)}][${escapeHtml(f.id)}]`;
        return `<td><input type="number" name="${safeName}" value="${escapeHtml(String(qty ?? ''))}" min="0" placeholder="0" class="item-qty-input" data-input="commande-matrice"></td>`;
    };
    return `<div class="items-matrix-container">
                    <table class="items-matrix">
                        <thead>
                            <tr>
                                <th>Arôme</th>
                                ${matrixFormats.map(f => `<th>${escapeHtml(f.nom)}${inactifTag(f)}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${matrixAromes.map(a => `
                                <tr>
                                    <td>${escapeHtml(a.nom)}${inactifTag(a)}</td>
                                    ${matrixFormats.map(f => celluleHtml(a, f)).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>`;
};

// Client : suggestions sous le champ de recherche (v14.7) ; le choix règle la liste.
// Tous les mots tapés doivent se trouver dans la société, le nom, la personne de contact, l'adresse ou l'e-mail
const brancherRechercheClientCommande = () => {
    const fichesClients = new Map(DB.get('clients').map(c => [c.id, c]));
    const clientCorrespond = (c, texte) => {
        const fiche = fichesClients.get(c.id) || {};
        const champs = [c.label, fiche.nom, fiche.societe, fiche.contact, fiche.adresse, fiche.email].filter(Boolean).join(' ');
        return texte.trim().split(/\s+/).every(mot => includesText(champs, mot));
    };
    brancherSuggestionsChamp(document.getElementById('cmdClientRecherche'), (texte) => [
        ..._commandeModalClientOptions.filter(c => clientCorrespond(c, texte)).map(c => {
            const fiche = fichesClients.get(c.id) || {};
            const autre = fiche.societe && fiche.nom && fiche.nom !== c.label ? fiche.nom : '';
            return { label: c.label, sub: autre, valeur: c.id };
        }),
        ...(includesText('Client ponctuel', texte) ? [{ label: 'Client ponctuel', sub: 'non récurrent', valeur: '__ponctuel__' }] : [])
    ], (s) => {
        const select = document.querySelector('#commandeForm select[name="clientId"]');
        if (!select) return;
        select.value = s.valeur;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        const champ = document.getElementById('cmdClientRecherche');
        if (champ) champ.value = '';
    });
};

const showCommandeModal = (id = null, prefill = null) => {
    const clients = getActive('clients');
    const aromes = getActive('aromes');
    const formats = getActive('formats');
    const commandes = DB.get('commandes');

    let commande = null;
    if (id) {
        commande = commandes.find(c => c.id === id);
    }

    if (id && !commande) {
        showToast('Commande non trouvée', 'error');
        return;
    }

    if (commande?.statut === 'livrée') {
        showToast('Une commande livrée ne peut plus être modifiée', 'warning');
        return;
    }

    if (aromes.length === 0 || formats.length === 0) {
        showToast('Veuillez d\'abord configurer aromes et formats', 'error');
        return;
    }

    // Source du pré-remplissage : la commande modifiée, ou le modèle d'une duplication
    const source = commande || prefill;

    // Inclure le client de la commande même s'il est inactif (ex: client ponctuel)
    const clientOptions = [...clients];
    if (source?.clientId && !clientOptions.some(c => c.id === source.clientId)) {
        const existing = DB.get('clients').find(c => c.id === source.clientId);
        if (existing) clientOptions.push(existing);
    }
    _commandeModalClientOptions = clientOptions.map(c => ({ id: c.id, label: c.societe || c.nom }));

    modal.show(id ? 'Modifier commande' : 'Nouvelle commande', `
        <form id="commandeForm" data-record-id="${escapeHtml(commande?.id || generateId())}">
            <div class="form-row">
                <div class="form-group">
                    <label>Client</label>
                    <input type="search" id="cmdClientRecherche" placeholder="Rechercher un client…" aria-label="Rechercher un client" style="margin-bottom: 8px;">
                    <select name="clientId" required data-change="commande-client">
                        ${clientOptions.map(c => `<option value="${escapeHtml(c.id)}" ${source?.clientId === c.id ? 'selected' : ''}>${escapeHtml(c.societe || c.nom)}</option>`).join('')}
                        <option value="__ponctuel__">➕ Client ponctuel (non récurrent)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Date de livraison</label>
                    <input type="date" name="dateLivraison" value="${escapeHtml(commande?.dateLivraison || '')}" required>
                </div>
            </div>
            <div id="ponctuelFields" style="display: none;">
                <div class="form-row">
                    <div class="form-group">
                        <label>Nom du client ponctuel</label>
                        <input type="text" name="ponctuelNom" placeholder="Nom ou société">
                    </div>
                    <div class="form-group">
                        <label>Catégorie tarif</label>
                        <select name="ponctuelTarif" data-change="commande-total">
                            <option value="prive">Privé (3.– / 5.– / 8.50)</option>
                            <option value="distributeur">Distributeur (2.25 / 3.80 / 6.–)</option>
                            <option value="restaurant">Restaurant (litre 4.–)</option>
                        </select>
                    </div>
                </div>
                <div class="form-group">
                    <label>Adresse (optionnel)</label>
                    <input type="text" name="ponctuelAdresse" placeholder="Adresse, NPA, localité">
                </div>
            </div>
            <div class="form-group">
                <label>Articles</label>
                ${commandeMatriceHtml(source, aromes, formats)}
            </div>

            <div class="commande-total" id="commandeTotalRow">
                <div>
                    <div class="commande-total-label">Total</div>
                    <div class="commande-total-sub" id="commandeTotalSub">— bouteilles</div>
                </div>
                <div class="commande-total-value" id="commandeTotalValue">CHF —</div>
            </div>

        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-commande" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `);

    brancherRechercheClientCommande();

    // Visibilité des champs ponctuels + recalcul initial du total
    const clientSelect = document.querySelector('#commandeForm select[name="clientId"]');
    if (clientSelect) {
        onCommandeClientChange(clientSelect);
    } else {
        updateCommandeTotalModal();
    }
    if (commande) {
        const form = document.getElementById('commandeForm');
        memoriserEditionFiche(form, commande, {
            clientId: form.elements.clientId.value,
            dateLivraison: form.elements.dateLivraison.value,
            items: lireArticlesCommande(form)
        });
    }
};

// Client ponctuel saisi dans la commande : fiche inactive (absente des prochaines
// commandes et des filtres), réutilisée si l'enregistrement est relancé.
// Renvoie son id, ou null (avec un message) si elle n'est pas enregistrée.
const enregistrerClientPonctuel = (form, formData) => {
    const nom = String(formData.get('ponctuelNom') || '').trim();
    if (!nom) {
        showToast('Veuillez saisir le nom du client ponctuel', 'error');
        return null;
    }
    const nouveauClient = {
        id: form.dataset.ponctuelClientId || generateId(),
        societe: '',
        nom,
        adresse: String(formData.get('ponctuelAdresse') || '').trim(),
        npa: '',
        tarifs: formData.get('ponctuelTarif') || 'prive',
        prix25cl: '',
        prix50cl: '',
        prix100cl: '',
        modeFact: '',
        coord: '',
        actif: false,
        ponctuel: true
    };
    form.dataset.ponctuelClientId = nouveauClient.id;
    const clientsDb = DB.get('clients');
    const clientIndex = clientsDb.findIndex(client => client.id === nouveauClient.id);
    if (clientIndex === -1) clientsDb.push(nouveauClient);
    else clientsDb[clientIndex] = nouveauClient;
    if (!DB.set('clients', clientsDb)) return null;
    return nouveauClient.id;
};

// Nouvelle commande : le serveur attribue son numéro. Une saisie faite pendant
// l'attente est fusionnée dans la fiche créée. Renvoie false si l'enregistrement
// s'arrête (refus, ou commande déjà livrée sur un autre appareil).
const creerCommandeNumerotee = async (form, commande) => {
    if (!form._numberingAttempt) form._numberingAttempt = v11Clone(commande);
    const created = await createNumberedRecord('commandes', commande);
    if (!created) return false;
    if (created.statut === 'livrée') {
        modal.hide();
        showToast('Cette commande a déjà été livrée sur un autre appareil et ne peut plus être modifiée.', 'warning');
        renderCommandes();
        return false;
    }
    const updated = v11MergeRecord(form._numberingAttempt, commande, created).record;
    if (!v11Equal(created, updated)) {
        const current = DB.get('commandes');
        const index = current.findIndex(record => record.id === created.id);
        if (index === -1) return false;
        current[index] = updated;
        if (!DB.set('commandes', current, { base: form._numberingAttempt, record: commande })) return false;
    }
    return true;
};

const saveCommande = async (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('commandeForm');
        if (!form) return;

        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }

        const commandes = DB.get('commandes') || [];
        const commandeExistante = id ? commandes.find(c => c.id === id) : null;
        if (id && !commandeExistante) {
            showToast('Commande non trouvée', 'error');
            return;
        }
        if (commandeExistante && !['en_attente', 'produite'].includes(commandeExistante.statut)) {
            showToast('Seule une commande en attente ou produite peut être modifiée.', 'warning');
            return;
        }

        const formData = new FormData(form);
        const statut = (id && commandeExistante) ? commandeExistante.statut : 'en_attente';

        const items = lireArticlesCommande(form);

        if (items.length === 0) {
            showToast('Ajoutez au moins un article', 'error');
            return;
        }

        let clientId = formData.get('clientId');
        if (!clientId) {
            showToast('Veuillez sélectionner un client', 'error');
            return;
        }

        const dateLivraison = formData.get('dateLivraison');
        if (!dateLivraison || Number.isNaN(new Date(dateLivraison).getTime())) {
            showToast('Date de livraison invalide', 'error');
            return;
        }
        if (!id) requireNumberingConnection();

        if (clientId === '__ponctuel__') {
            clientId = enregistrerClientPonctuel(form, formData);
            if (!clientId) return;
        }

        const recordId = id || form.dataset.recordId || generateId();
        form.dataset.recordId = recordId;
        const commande = {
            ...(commandeExistante || {}),
            id: recordId,
            ...(id ? { numero: commandeExistante.numero } : {}),
            clientId,
            dateCommande: id ? commandeExistante.dateCommande : getLocalDateISOString(),
            dateLivraison,
            statut,
            items
        };

        if (id) {
            if (!enregistrerEditionFiche('commandes', form, id, { clientId, dateLivraison, items })) return;
        } else if (!await creerCommandeNumerotee(form, commande)) {
            return;
        }
        modal.hide();
        showToast('Commande enregistrée');
        renderCurrentView();
    } catch (e) {
        console.error('Error saving commande:', e);
        showToast(id ? 'Erreur lors de l\'enregistrement de la commande' : (e.message || 'Création de la commande impossible.'), 'error');
    } finally {
        if (reenable) reenable();
    }
};

const editCommande = (id) => showCommandeModal(id);

const updateCommandeStatut = (id, statut, attendue, blAttendus = []) => {
    const commandes = DB.get('commandes');
    const cmd = commandes.find(c => c.id === id);
    const autorise = cmd && (
        (statut === 'produite' && cmd.statut === 'en_attente') ||
        (statut === 'annulee' && ['en_attente', 'produite'].includes(cmd.statut))
    );
    if (!autorise || !v11Equal(cmd, attendue)) {
        showToast('Commande modifiée ou indisponible. Rouvrez-la avant de réessayer.', 'warning');
        return false;
    }
    const changes = { commandes };
    if (statut === 'annulee') {
        const livraisons = DB.get('livraisons');
        if (!v11Equal(livraisons.filter(l => l.commandeId === id), blAttendus)) {
            showToast('Le bulletin de livraison a changé. Annulation interrompue.', 'warning');
            return false;
        }
        if (blAttendus.length) changes.livraisons = livraisons.filter(l => l.commandeId !== id);
    }
    cmd.statut = statut;
    const groupe = changes.livraisons || v11GetQueue().some(op => op.type === 'stock' &&
        op.changes.some(change => change.table === 'commandes' && change.recordId === id));
    if (!DB.setMany(changes, groupe ? 'statut de commande' : '')) return false;
    renderCurrentView();
    return true;
};

// Avant de passer « produite », la règle d'attribution vérifie que les bouteilles
// libres (vendables à la date de livraison, assez longues pour le client) suffisent
const marquerCommandeProduite = async (id) => {
    const { plan } = planAttributionCommandes(new Date(), { forceProduite: id });
    const p = plan.get(id);
    const session = _appSessionGen;
    if (p?.commande.statut !== 'en_attente') {
        showToast('Cette commande n’est plus en attente.', 'warning');
        return;
    }
    const manques = (p?.lignes || []).filter(l => l.manque > 0);
    if (manques.length > 0) {
        const detail = manques.map(l => `${l.manque} bt ${l.arome.nom} ${l.format.nom}`).join(', ');
        const ok = await confirmDialog(
            `Pour #${getCommandeNumero(p.commande)} · ${p.client ? getClientLabel(p.client) : 'client inconnu'}, il manque ${detail} (bouteilles libres${p.minJours ? ` et assez longues pour ce client, ${p.minJours} j minimum` : ''}). La marquer produite quand même ?`,
            { title: 'Stock insuffisant', confirmLabel: 'Marquer quand même' }
        );
        if (!ok) return;
    }
    if (session === _appSessionGen && updateCommandeStatut(id, 'produite', p.commande)) {
        modal.hide();
        showToast('Commande marquée comme produite');
    }
};

// Lot vidé par la livraison puis supprimé : recréé avec les données gardées dans la commande
const recreerLotLivre = (entry, history) => {
    const prodEntry = history.find(h => String(h.lotId) === String(entry.lotId) && String(h.id).startsWith('PROD-'));
    return {
        id: entry.lotId,
        numLot: entry.numLot || entry.lotId,
        arome: entry.arome,
        format: entry.format,
        quantite: entry.quantite,
        ...(estMontantConnu(entry.coutMatiereUnitaire) ? { coutMatiereUnitaire: entry.coutMatiereUnitaire } : {}),
        dlc: entry.dlc,
        // Utiliser dlv distant s'il est présent (v11 transaction), fallback sur dlc (legacy)
        dlv: entry.dlv || entry.dlc,
        // Utiliser dateProduction distante si présente, fallback sur history
        dateProduction: entry.dateProduction || (prodEntry ? (prodEntry.productionDate || '') : '')
    };
};

// Restauration d'une commande livrée : les bouteilles reviennent à leurs lots, chaque
// retour est tracé, le BL est supprimé et la commande (modifiée ici) retrouve ses seules
// quantités commandées. Les étiquettes collées
// reviennent à l'inventaire. Renvoie les tables lots, history, livraisons et inventaire à enregistrer.
const restituerLivraisonCommande = (cmd, livraisons, associes) => {
    const lots = DB.get('lots') || [];
    const history = DB.get('history') || [];
    const lotsUtilises = cmd.lotsUtilises || [];

    // Traçabilité : la livraison annulée reste documentée dans les entrées
    // RESTAURE- (commande, client, BL, date), et son n° de BL n'est jamais réattribué.
    const client = (DB.get('clients') || []).find(c => c.id === cmd.clientId);
    const bl = associes[0];
    const contexteLivraison = {
        commandeId: cmd.id,
        commandeNumero: getCommandeNumero(cmd),
        clientId: cmd.clientId || '',
        clientNom: getClientLabelForTrace(client, cmd.clientLivraison),
        numeroBL: bl?.numeroBL || cmd.numeroBL || '',
        dateLivraison: cmd.dateLivraisonEffective || cmd.dateLivraison || ''
    };

    const newHistoryEntries = lotsUtilises.map(entry => {
        const existingLot = lots.find(l => String(l.id) === String(entry.lotId));
        if (existingLot) {
            ajouterBouteillesAuLot(existingLot, Number(entry.quantite), entry.coutMatiereUnitaire);
        } else {
            lots.push(recreerLotLivre(entry, history));
        }
        return buildLotHistoryEntry('RESTAURE', {
            id: entry.lotId,
            numLot: entry.numLot,
            arome: entry.arome,
            format: entry.format,
            dateProduction: entry.dateProduction || '',
            dlv: entry.dlv,
            dlc: entry.dlc
        }, entry.quantite, contexteLivraison);
    });

    cmd.lotsUtilises = [];
    // Les bouteilles livrées en plus reviennent au stock avec le reste :
    // la commande retrouve ses seules quantités commandées
    cmd.items = getItems(cmd).filter(i => !i.enPlus).map(({ prixVenteUnitaire, articleLivraison, ...item }) => item);
    delete cmd.dateLivraisonEffective;
    delete cmd.clientLivraison;
    delete cmd.numeroBL;
    cmd.blGenerationId = generateId();
    history.unshift(...newHistoryEntries);
    const restitues = new Set(lotsUtilises.map(entry => String(entry.lotId)));
    const changes = {
        lots: lotsAvecBlocages(lots).map((lot, index) => restitues.has(String(lot.id)) ? lot : lots[index]),
        history
    };
    if (associes.length) changes.livraisons = livraisons.filter(l => l.commandeId !== cmd.id);
    const inventaire = DB.get('inventaire') || [];
    const { change, ignorees } = rendreEtiquettes(inventaire, cmd.etiquettes);
    if (change) changes.inventaire = inventaire;
    avertirEtiquettesIgnorees(ignorees);
    delete cmd.etiquettes;
    return changes;
};

const restaurerCommande = (id) => {
    const cmdAffichee = (DB.get('commandes') || []).find(c => c.id === id);
    if (!cmdAffichee) { showToast('Commande non trouvée', 'error'); return; }

    const session = _appSessionGen;
    const blAffiches = DB.get('livraisons').filter(l => l.commandeId === id);
    const statutConfirme = cmdAffichee.statut;
    const estLivree = statutConfirme === 'livrée';
    const estAnnulee = statutConfirme === 'annulee';
    if (!estLivree && !estAnnulee) { showToast('Cette commande ne peut pas être restaurée', 'error'); return; }
    if (estLivree && refuserSiBLFacture(blAffiches)) return;

    const message = estLivree
        ? 'Restaurer cette commande ? Le stock sera restitué (bouteilles re-créditées aux lots), le bulletin de livraison sera supprimé, et la commande repassera en statut « produite ».'
        : 'Restaurer cette commande ? Elle repassera en statut « en attente ».';

    confirmDialog(message, { danger: false }).then(ok => {
        if (!ok) return;

        // Relecture APRÈS la confirmation : DB.set réécrit la table entière, et un
        // autre appareil a pu créer ou modifier des commandes pendant la boîte.
        const commandes = DB.get('commandes') || [];
        const cmd = commandes.find(c => c.id === id);
        if (session !== _appSessionGen) return;
        const livraisons = DB.get('livraisons');
        const associes = livraisons.filter(l => l.commandeId === id);
        if (!cmd || !v11Equal(cmd, cmdAffichee) || !v11Equal(associes, blAffiches)) {
            showToast('La commande a changé entre-temps : restauration annulée. Rouvrez-la pour vérifier son état.', 'warning');
            return;
        }

        const changes = { commandes };
        if (estLivree) Object.assign(changes, restituerLivraisonCommande(cmd, livraisons, associes));
        cmd.statut = estLivree ? 'produite' : 'en_attente';
        const restaurationGroupee = estLivree || v11GetQueue().some(op => op.type === 'stock' &&
            op.changes.some(change => change.table === 'commandes' && change.recordId === id));
        if (!DB.setMany(changes, restaurationGroupee ? 'restitution' : '')) return;
        renderCurrentView();
        modal.hide();
        showToast('Restauration enregistrée sur cet appareil. Synchronisation en attente.', 'warning');
    });
};

const destinataireLivraison = (client) => ({
    societe: client.societe || '',
    nom: client.nom || '',
    adresse: client.adresse || '',
    npa: client.npa || '',
    localite: client.localite || '',
    email: client.email || '',
    coord: client.coord || ''
});

const lireReferencesLivraison = async (transaction, commande, items, allocations, cibles) => {
    const formats = DB.get('formats');
    const idsFormats = new Set(items.map(item => resolveCommandeFormat(item, formats)?.format.id || item.formatId));
    const idsAromes = new Set(items.map(item => item.aromeId));
    cibles.set('clients', new Set([commande.clientId]));
    cibles.set('formats', idsFormats);
    cibles.set('aromes', idsAromes);
    const lire = async (table, libelle) => {
        const ids = [...cibles.get(table)];
        if (ids.some(id => typeof id !== 'string' || !id || id.includes('/'))) {
            throw new Error(`Référence de ${libelle} invalide. Vérifiez la commande.`);
        }
        const docs = await Promise.all(ids.map(id => transaction.get(v11GetRecordRef(table, id))));
        if (docs.some(doc => !doc.exists() || !v11ServerSnapshot(doc))) {
            throw new Error(`Fiche introuvable sur le serveur (${libelle}). Livraison annulée.`);
        }
        const result = v11ValidateSnapshotBuffer(docs, table);
        if (!result.valid) throw new Error(`Fiche incohérente sur le serveur (${libelle}). Livraison annulée.`);
        return result.records;
    };
    const [[client], formatsDistants, aromes] = await Promise.all([
        lire('clients', 'client'), lire('formats', 'format'), lire('aromes', 'arôme')
    ]);
    const articles = new Map();
    for (const item of items) {
        const arome = aromes.find(a => a.id === item.aromeId);
        const format = resolveCommandeFormat(item, formatsDistants)?.format;
        if (!arome?.nom || !format?.nom) throw new Error('Article introuvable. Vérifiez les arômes et formats.');
        articles.set(`${item.aromeId}|${item.formatId}`, { arome, format });
    }
    for (const a of allocations) {
        const article = articles.get(a.itemKey);
        if (!article || stockCellKey(article.arome.nom, article.format.nom) !== stockCellKey(a.expectedArome, a.expectedFormat)
            || (a.expectedCl != null && Number(a.expectedCl) !== Number(article.format.contenanceCl))) {
            throw new Error(`L’article ${a.expectedArome} ${a.expectedFormat} a changé. Rouvrez la livraison.`);
        }
    }
    return { client, formatsDistants, articles };
};

const appliquerLivraisonLocale = (table, misesAJour, version) => {
    const enAttente = new Set(v11PendingRecords().filter(op => op.table === table).map(op => op.recordId));
    const lignes = new Map(DB.get(table).map(r => [r.id, r]));
    const modifications = misesAJour.filter(({ id, avant, apres }) => {
        if (enAttente.has(id)) return false;
        const actuel = v11GetBase(table, id);
        return v11Equal(actuel, avant) || v11Equal(actuel, apres);
    });
    for (const { id, apres } of modifications) {
        if (apres) lignes.set(id, apres);
        else lignes.delete(id);
    }
    if (!modifications.length || !DB._applyRemoteSnapshot(table, [...lignes.values()])) return;
    if (!V11._versions[table]) V11._versions[table] = {};
    for (const { id, apres } of modifications) {
        v11SetBase(table, id, apres);
        if (apres) V11._versions[table][id] = version;
        else delete V11._versions[table][id];
    }
};

const checkStockAndUpdateCommandes = () => {
    const commandes = DB.get('commandes') || [];
    const lots = DB.get('lots') || [];
    const formats = DB.get('formats') || [];
    const aromes = DB.get('aromes') || [];
    const clients = DB.get('clients') || [];
    const now = new Date();
    // Même rapprochement que la règle d'attribution : noms normalisés, durée de
    // vie minimale du client, bouteilles « en plus » ignorées
    const stockPool = createStockPool(lots, now, lot => stockCellKey(lot.arome, lot.format));
    const minJoursDe = (cmd) => clientDureeVieMin(clients.find(c => c.id === cmd.clientId));
    let updatedCount = 0;

    const commandesTriees = sortCommandesByDateLivraison(commandes);
    const updatedCommandes = [...commandes];

    // Bouteilles nécessaires par arôme-format ; null si une quantité est invalide
    const besoinsDe = (cmd) => {
        const needed = {};
        for (const item of getItems(cmd)) {
            if (item.enPlus) continue;
            const quantite = Number(item.quantite);
            if (!Number.isInteger(quantite) || quantite <= 0) return null;
            const format = resolveCommandeFormat(item, formats)?.format;
            const arome = aromes.find(a => a.id === item.aromeId);
            const key = stockCellKey(arome?.nom || item.aromeId, format?.nom || item.formatId);
            needed[key] = (needed[key] || 0) + quantite;
        }
        return needed;
    };

    // Les commandes déjà « produites » ne sont pas encore livrées : leurs bouteilles
    // sont toujours dans les lots et leur sont réservées en priorité.
    commandesTriees.forEach(({ commande: cmd }) => {
        if (cmd.statut !== 'produite') return;
        Object.entries(besoinsDe(cmd) || {}).forEach(([key, qty]) => {
            stockPool.take(key, qty, cmd.dateLivraison, minJoursDe(cmd));
        });
    });

    commandesTriees.forEach(({ commande: cmd, index }) => {
        if (cmd.statut !== 'en_attente' || getItems(cmd).length === 0) return;
        const needed = besoinsDe(cmd);
        if (!needed) return;
        const minJours = minJoursDe(cmd);
        const canProduce = Object.entries(needed).every(([key, qty]) => stockPool.available(key, cmd.dateLivraison, minJours) >= qty);
        if (!canProduce) return;
        Object.entries(needed).forEach(([key, qty]) => {
            stockPool.take(key, qty, cmd.dateLivraison, minJours);
        });
        updatedCount++;
        updatedCommandes[index] = { ...cmd, statut: 'produite' };
    });

    if (updatedCount > 0) {
        if (!DB.set('commandes', updatedCommandes)) return;
    }
    renderCommandes();

    if (updatedCount > 0) {
        showToast(`${updatedCount} commande(s) mise(s) en production`);
    } else {
        showToast('Aucune commande à mettre en production');
    }
};

// Badge d'état de la commande (en retard si la livraison prévue est passée)
const commandeStatusBadge = (commande) => {
    const enRetard = (commande.statut === 'en_attente' || commande.statut === 'produite')
        && (twinDaysUntil(commande.dateLivraison) ?? 0) < 0;
    if (enRetard) return '<span class="trace-status trace-status--danger">En retard</span>';
    const cls = { en_attente: 'warning', produite: 'info', livrée: 'success' }[commande.statut] || 'neutral';
    return `<span class="trace-status trace-status--${cls}">${escapeHtml(getCommandeStatutLabel(commande.statut))}</span>`;
};

// Étapes datées : commandée → produite → livrée (ou livraison prévue)
const commandeStepsHtml = (commande) => {
    if (commande.statut === 'annulee') return '<p class="trace-alert">Commande annulée : elle n\'est plus produite ni livrée. « Restaurer » la remet en attente.</p>';
    const rang = { en_attente: 0, produite: 1, livrée: 2 }[commande.statut] ?? 0;
    const jours = twinDaysUntil(commande.dateLivraison);
    const livraisonRel = jours === null ? ''
        : jours < 0 ? `en retard de ${twinFmtInt(-jours)} j`
        : jours === 0 ? "aujourd'hui" : jours === 1 ? 'demain' : `dans ${twinFmtInt(jours)} j`;
    const steps = [
        { label: 'Commandée', date: commande.dateCommande ? formatDate(commande.dateCommande) : '—', rel: '' },
        { label: 'Produite', date: rang === 2 ? 'Faite' : rang === 1 ? 'Prête à livrer' : 'À produire', rel: '' },
        rang === 2
            ? { label: 'Livrée', date: commande.dateLivraisonEffective ? formatJourTrace(commande.dateLivraisonEffective) : formatDateLivraison(commande), rel: commande.numeroBL ? `BL ${commande.numeroBL}` : '' }
            : { label: 'Livraison prévue', date: formatDateLivraison(commande), rel: livraisonRel, retard: jours !== null && jours < 0 }
    ];
    return `<ol class="cmd-steps">${steps.map((s, i) => {
        const etat = i < rang || rang === 2 ? 'done' : i === rang ? 'current' : 'todo';
        return `
            <li class="cmd-step cmd-step--${etat}">
                <span class="cmd-step-dot" aria-hidden="true">${etat === 'done' ? '✓' : i + 1}</span>
                <span class="cmd-step-label">${escapeHtml(s.label)}</span>
                <span class="cmd-step-date">${escapeHtml(s.date)}</span>
                ${s.rel ? `<span class="cmd-step-rel${s.retard ? ' is-danger' : ''}">${escapeHtml(s.rel)}</span>` : ''}
            </li>`;
    }).join('')}</ol>`;
};

const estimerCoutCommande = (items, aromes, formats) => {
    const inventaire = DB.get('inventaire');
    const parArome = new Map();
    for (const item of items) {
        const arome = aromes.find(a => a.id === item.aromeId);
        const format = resolveCommandeFormat(item, formats)?.format;
        const quantite = Number(item.quantite);
        if (!arome || !(Number(format?.contenanceCl) > 0) || !Number.isInteger(quantite) || quantite <= 0) {
            return { cout: null, manquants: ['arôme, format ou quantité'] };
        }
        if (!parArome.has(arome.id)) parArome.set(arome.id, { arome, formats: new Map() });
        const groupe = parArome.get(arome.id).formats;
        groupe.set(format.id, { format, quantite: (groupe.get(format.id)?.quantite || 0) + quantite });
    }

    let total = 0;
    const manquants = new Set();
    for (const { arome, formats: groupe } of parArome.values()) {
        const produits = [...groupe.values()];
        const litres = produits.reduce((s, { format, quantite }) => s + quantite * format.contenanceCl / 100, 0);
        const { couts } = deduireInventaireProduction(inventaire, arome.nom, produits, litres);
        produits.forEach(({ format, quantite }) => {
            const { unitaire, manquants: manque } = couts.get(format.id);
            manque.forEach(nom => manquants.add(nom));
            if (estMontantConnu(unitaire)) total += unitaire * quantite;
            else if (!manque.size) manquants.add(format.nom);
        });
    }
    besoinsEtiquettes(items, indexEtiquettes(inventaire)).forEach((quantite, id) => {
        const article = inventaire.find(i => i.id === id);
        const prix = prixAchatDansUnite(article, 'pcs');
        if (estMontantConnu(prix)) total += prix * quantite;
        else manquants.add(article.nom);
    });
    return { cout: items.length && !manquants.size ? total : null, manquants: [...manquants] };
};

const bilanMatiereCommandeHtml = (commande, montant, ouverte, aromes, formats) => {
    const items = getItems(commande);
    const lots = commande.lotsUtilises || [];
    const quantite = items.reduce((s, item) => s + Number(item.quantite), 0);
    const complet = lots.length > 0 && lots.reduce((s, lot) => s + Number(lot.quantite), 0) === quantite
        && lots.every(lot => Number(lot.quantite) > 0 && estMontantConnu(lot.coutMatiereUnitaire));
    const etiquettes = coutEtiquettes(commande.etiquettes);
    const { cout, manquants } = ouverte ? estimerCoutCommande(items, aromes, formats) : {
        cout: complet && !etiquettes.manquants.length
            ? lots.reduce((s, lot) => s + lot.quantite * lot.coutMatiereUnitaire, 0) + etiquettes.cout : null,
        manquants: etiquettes.manquants
    };
    const prixConnus = items.length > 0 && items.every((item, idx) => item.offert
        || (montant.items[idx]?.priceUsed > 0 && Number.isFinite(montant.items[idx].priceUsed)));
    const vente = prixConnus ? (montant.total ?? 0) : null;
    const marge = estMontantConnu(cout) && vente !== null ? vente - cout : null;
    const taux = marge !== null && vente > 0 ? ` (${(100 * marge / vente).toLocaleString('fr-CH', { maximumFractionDigits: 1 })} %)` : '';
    return `
        <section class="trace-section">
            <h4 class="trace-section-title">${ouverte ? 'Marge sur matières estimée' : 'Marge sur matières à la livraison'}</h4>
            <div class="trace-kpis">
                <div class="trace-kpi"><span class="trace-kpi-value">${escapeHtml(vente === null ? '—' : formatChf(vente))}</span><span class="trace-kpi-label">Vente</span></div>
                <div class="trace-kpi"><span class="trace-kpi-value">${escapeHtml(estMontantConnu(cout) ? formatChf(cout) : '—')}</span><span class="trace-kpi-label">Coût matières</span></div>
                <div class="trace-kpi"><span class="trace-kpi-value">${escapeHtml(marge === null ? '—' : formatChf(marge))}</span><span class="trace-kpi-label">Marge${escapeHtml(taux)}</span></div>
            </div>
            ${manquants.length ? `<p class="trace-note">Données manquantes ou incompatibles : ${escapeHtml(manquants.join(', '))}.</p>` : ''}
            ${!ouverte && !complet ? '<p class="trace-note">Coût indisponible : au moins un lot livré n’a pas de coût enregistré.</p>' : ''}
            ${!prixConnus ? '<p class="trace-note">Au moins un article facturé est sans tarif.</p>' : ''}
        </section>`;
};

// --- Fiche d'une commande ---

// Couverture prévisionnelle de chaque ligne par le stock (règle d'attribution v13.0)
const commandeCouvertureLignes = (commande) => {
    const couverture = new Map();
    if (commande.statut !== 'en_attente' && commande.statut !== 'produite') return couverture;
    const prevu = planAttributionCommandes().plan.get(commande.id);
    const itemsPlan = prevu ? getItems(prevu.commande) : [];
    (prevu?.lignes || []).forEach(l => couverture.set(itemsPlan.indexOf(l.item), l));
    return couverture;
};

const commandeCouvertureHtml = (l, statut) => {
    if (!l) return '';
    if (l.manque <= 0) return '<span class="cmd-line-cover is-ok">✓ Couvert par le stock</span>';
    const enStock = l.demande - l.manque;
    const texte = statut === 'produite'
        ? `Stock insuffisant : manque ${twinFmtInt(l.manque)} bt`
        : `${enStock > 0 ? `${twinFmtInt(enStock)} bt en stock · ` : ''}${twinFmtInt(l.manque)} bt à produire`;
    return `<span class="cmd-line-cover${statut === 'produite' ? ' is-danger' : ' is-todo'}">${escapeHtml(texte)}</span>`;
};

const commandeLigneHtml = (item, prix, couvertureHtml, aromes, formats) => {
    const arome = aromes.find(a => a.id === item.aromeId);
    const format = resolveCommandeFormat(item, formats)?.format;
    const prixHtml = prix?.sansTarif
        ? '<span class="cmd-line-unit">Tarif inconnu</span>'
        : prix?.priceUsed > 0
        ? `<span class="cmd-line-price">${item.offert ? 'offert' : escapeHtml(formatChf(prix.ligneTotal))}</span>
               <span class="cmd-line-unit">${escapeHtml(`${twinFmtInt(item.quantite)} × ${formatChf(prix.priceUsed)}`)}</span>`
        : '';
    return `
            <li class="cmd-line">
                <span class="aroma-tile-dot" style="background:${safeColor(arome?.couleur)}"></span>
                <div class="cmd-line-main">
                    <div class="cmd-line-name">${escapeHtml(item.articleLivraison?.aromeNom || arome?.nom || '?')} <span class="stock-group-format">· ${escapeHtml(item.articleLivraison?.formatNom || format?.nom || '?')}</span>${item.enPlus ? ` <span class="stock-tag">${item.offert ? 'en plus · offert' : 'en plus'}</span>` : ''}</div>
                    ${couvertureHtml}
                </div>
                <span class="cmd-line-qty">${item.enPlus ? '+' : ''}${escapeHtml(twinFmtInt(item.quantite))} bt</span>
                ${prixHtml ? `<div class="cmd-line-amount">${prixHtml}</div>` : ''}
            </li>`;
};

// Lots livrés, avec leur coût matière quand il est connu
const commandeLotsLivresHtml = (commande, aromes) => ((commande.lotsUtilises || []).length === 0 ? '' : `
        <section class="trace-section">
            <h4 class="trace-section-title">Lots livrés</h4>
            <ul class="cmd-lots">${commande.lotsUtilises.map(lot => {
                const arome = aromes.find(a => normalizeName(a.nom) === normalizeName(lot.arome));
                return `
                    <li>
                        <button type="button" class="cmd-lot" data-click="show-lot-trace" data-id="${escapeHtml(String(lot.lotId))}" aria-label="${escapeHtml(`Tracer le lot ${formatLotNumero(lot.numLot || lot.lotId)}`)}">
                            <span class="stock-lot-num">#${escapeHtml(formatLotNumero(lot.numLot || lot.lotId))}</span>
                            <span class="cmd-lot-name"><span class="aroma-tile-dot" style="background:${safeColor(arome?.couleur)}"></span>${escapeHtml(lot.arome || '?')} <span class="stock-group-format">· ${escapeHtml(lot.format || '?')}</span></span>
                            <span class="cmd-lot-dlv">${lot.dlv ? `DLV ${escapeHtml(formatDate(lot.dlv))}` : ''}</span>
                            <span class="cmd-lot-amount">
                                <span class="cmd-line-qty">${escapeHtml(twinFmtInt(lot.quantite))} bt</span>
                                ${estMontantConnu(lot.coutMatiereUnitaire) ? `<span class="cmd-line-unit">${escapeHtml(formatChfUnitaire(lot.coutMatiereUnitaire))} / bt</span>` : ''}
                            </span>
                            ${dashIcon('chevron')}
                        </button>
                    </li>`;
            }).join('')}</ul>
        </section>`);

// Boutons de la fiche selon le statut de la commande
const commandeActionsHtml = (commande, id) => {
    const btn = (cls, action, label) => `<button class="btn ${cls}" data-click="${action}" data-id="${escapeHtml(id)}">${label}</button>`;
    const annuler = `<button class="btn btn-ghost btn-ghost-danger modal-footer-start" data-click="confirm-annuler-commande" data-id="${escapeHtml(id)}">Annuler la commande</button>`;
    const fermer = '<button class="btn btn-secondary" data-click="close-modal">Fermer</button>';
    if (commande.statut === 'en_attente') {
        return annuler + btn('btn-secondary', 'duplicate-commande', 'Dupliquer') + btn('btn-secondary', 'edit-commande', 'Modifier')
            + btn('btn-success', 'marquer-commande-produite', 'Marquer produite');
    }
    if (commande.statut === 'produite') {
        return annuler + btn('btn-secondary', 'duplicate-commande', 'Dupliquer') + btn('btn-secondary', 'edit-commande', 'Modifier')
            + btn('btn-success', 'livrer-commande', 'Livrer');
    }
    if (commande.statut === 'livrée') {
        return btn('btn-ghost modal-footer-start', 'restaurer-commande', 'Restaurer') + btn('btn-secondary', 'duplicate-commande', 'Dupliquer')
            + fermer + btn('btn-primary', 'commande-bl', 'Bulletin de livraison');
    }
    if (commande.statut === 'annulee') return fermer + btn('btn-primary', 'restaurer-commande', 'Restaurer');
    return fermer;
};

const showCommandeDetails = (id) => {
    const commandes = DB.get('commandes') || [];
    const clients = DB.get('clients') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];

    const commande = commandes.find(c => c.id === id);
    if (!commande) return;

    const client = clients.find(c => c.id === commande.clientId);
    const clientName = client ? (client.societe || client.nom) : (commande.clientLivraison?.societe || commande.clientLivraison?.nom || 'Client inconnu');
    const contact = client?.societe && client?.nom && client.nom !== client.societe ? client.nom : '';
    const items = getItems(commande);
    const montant = diagnoseCommandeMontant(commande, clients, formats);
    const ouverte = commande.statut === 'en_attente' || commande.statut === 'produite';

    const couverture = commandeCouvertureLignes(commande);

    const lignesHtml = items.map((item, idx) => commandeLigneHtml(item, montant.items[idx],
        commandeCouvertureHtml(couverture.get(idx), commande.statut), aromes, formats)).join('');

    const totalBt = items.filter(i => !i.enPlus).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const enPlusBt = items.filter(i => i.enPlus).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const nbAromes = new Set(items.map(i => i.aromeId)).size;

    // Livraison partielle : liens entre la commande livrée et son reliquat
    const lienCommande = (cid, libelle) => {
        const c = commandes.find(x => x.id === cid);
        return c ? `<p class="trace-note cmd-link-note">${escapeHtml(libelle)} <button type="button" class="trace-journey-link" data-click="show-commande-details" data-id="${escapeHtml(c.id)}">#${escapeHtml(getCommandeNumero(c))}</button> (${escapeHtml(getCommandeStatutLabel(c.statut).toLowerCase())})</p>` : '';
    };

    const lotsHtml = commandeLotsLivresHtml(commande, aromes);

    const initiales = !client && !commande.clientLivraison ? '?' : String(clientName).trim().split(/\s+/).slice(0, 2).map(m => m.charAt(0)).join('').toUpperCase() || '?';
    const modalBody = `
        <div class="trace-sheet">
            <div class="trace-hero">
                <span class="trace-hero-swatch cmd-hero-avatar" aria-hidden="true">${escapeHtml(initiales)}</span>
                <div class="trace-hero-text">
                    <div class="trace-hero-name">${client ? `<button type="button" class="client-name-link" data-click="show-client-details" data-id="${escapeHtml(client.id)}">${escapeHtml(clientName)}</button>` : escapeHtml(clientName)}</div>
                    <div class="trace-hero-sub">${escapeHtml([`Commande #${getCommandeNumero(commande)}`, contact].filter(Boolean).join(' · '))}</div>
                </div>
                ${commandeStatusBadge(commande)}
            </div>

            ${commandeStepsHtml(commande)}
            ${commande.reliquatDe ? lienCommande(commande.reliquatDe, 'Reliquat de la commande') : ''}
            ${commande.reliquatId ? lienCommande(commande.reliquatId, 'Livraison partielle : reliquat') : ''}

            <div class="trace-kpis cmd-kpis">
                <div class="trace-kpi"><span class="trace-kpi-value">${escapeHtml(`${twinFmtInt(totalBt)} bt`)}</span><span class="trace-kpi-label">${escapeHtml(enPlusBt > 0 ? `Bouteilles · +${twinFmtInt(enPlusBt)} en plus` : 'Bouteilles')}</span></div>
                <div class="trace-kpi"><span class="trace-kpi-value">${escapeHtml(twinFmtInt(nbAromes))}</span><span class="trace-kpi-label">${nbAromes > 1 ? 'Arômes' : 'Arôme'}</span></div>
                <div class="trace-kpi trace-kpi--stock"><span class="trace-kpi-value">${escapeHtml(montant.hasPrice ? formatChf(montant.total) : '—')}</span><span class="trace-kpi-label">${montant.complet ? 'Montant' : montant.hasPrice ? 'Sous-total connu' : 'Montant inconnu'}</span></div>
            </div>

            <section class="trace-section">
                <h4 class="trace-section-title">Articles</h4>
                ${lignesHtml ? `<ul class="cmd-lines">${lignesHtml}</ul>` : '<p class="text-muted">Aucun article</p>'}
            </section>
            ${ouverte || commande.statut === 'livrée' ? bilanMatiereCommandeHtml(commande, montant, ouverte, aromes, formats) : ''}
            ${lotsHtml}
        </div>
    `;

    modal.show(`Commande #${getCommandeNumero(commande)}`, modalBody, commandeActionsHtml(commande, id));
};

const togglePillStatut = (statut) => {
    const current = DB.getFilter('statut') || '';
    DB.setFilter('statut', current === statut ? '' : statut);
    renderCommandes();
};

const confirmAnnulerCommande = (id) => {
    const session = _appSessionGen;
    const commande = DB.get('commandes').find(c => c.id === id);
    if (!commande || !['en_attente', 'produite'].includes(commande.statut)) {
        showToast('Cette commande ne peut plus être annulée.', 'warning');
        return;
    }
    const bl = DB.get('livraisons').filter(l => l.commandeId === id);
    if (refuserSiBLFacture(bl)) return;
    confirmDialog('Annuler définitivement cette commande ? Le bulletin de livraison associé sera supprimé.', { danger: true, confirmLabel: 'Annuler la commande' }).then(ok => {
        if (!ok || session !== _appSessionGen || !updateCommandeStatut(id, 'annulee', commande, bl)) return;
        modal.hide();
        showToast('Commande annulée');
    });
};

const duplicateCommande = (id) => {
    const commandes = DB.get('commandes') || [];
    const original = commandes.find(c => c.id === id);
    if (!original) return;
    // Rien n'est enregistré ici : la copie n'existe qu'au clic sur Enregistrer
    modal.hide();
    // Seules les quantités commandées sont reprises (pas les bouteilles livrées en plus)
    showCommandeModal(null, {
        clientId: original.clientId,
        items: getItems(original).filter(i => !i.enPlus).map(({ enPlus, offert, ...i }) => ({ ...i }))
    });
};

const toggleArchives = () => {
    const showArchives = localStorage.getItem('thecol_show_archives') === 'true';
    localStorage.setItem('thecol_show_archives', showArchives ? 'false' : 'true');
    renderCommandes();
};

const getArchivesFiltrees = (commandes, applyFilters = true) => {
    const filterYear = applyFilters ? DB.getFilter('archive_year') : '';
    const filterClient = applyFilters ? DB.getFilter('archive_client') : '';
    const filterStatut = applyFilters ? DB.getFilter('archive_statut') : '';
    return commandes.filter(c => {
        if (c.statut !== 'livrée' && c.statut !== 'annulee') return false;
        const year = c.dateCommande ? c.dateCommande.substring(0, 4) : '2024';
        return (!filterYear || year === filterYear)
            && (!filterClient || c.clientId === filterClient)
            && (!filterStatut || c.statut === filterStatut);
    }).sort((a, b) => new Date(b.dateCommande) - new Date(a.dateCommande));
};

// Sur téléphone, le tableau est remplacé par des cartes qui ouvrent la fenêtre de la commande
const archiveCarteHtml = (cmd, clients) => {
    const client = clients.find(cl => cl.id === cmd.clientId);
    return carteTelHtml({
        click: 'show-commande-details', id: cmd.id, titre: client?.societe || client?.nom || 'N/A',
        valeur: `${getItems(cmd).reduce((sum, i) => sum + i.quantite, 0)} bt`,
        sous: `#${getCommandeNumero(cmd)} · ${formatDateLivraison(cmd)}`,
        etat: cmd.statut === 'annulee' ? 'Annulée' : 'Livrée',
        ton: cmd.statut === 'annulee' ? '' : 'ok'
    });
};

const renderArchives = () => {
    const savedFilterYear = DB.getFilter('archive_year');
    const savedFilterClient = DB.getFilter('archive_client');
    const savedFilterStatut = DB.getFilter('archive_statut') || '';

    const commandes = getArchivesFiltrees(DB.get('commandes'), false);
    const clients = DB.get('clients') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];

    const years = [...new Set(commandes.map(c => c.dateCommande ? c.dateCommande.substring(0, 4) : '2024'))].sort().reverse();

    const filteredCommandes = getArchivesFiltrees(commandes);

    let html = `
        ${pageToolbar(`
            <button type="button" class="btn btn-secondary" data-click="export-archives">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Exporter Excel
            </button>`)}
        <div class="card">

            <div class="filters">
                <select id="filterArchiveYear" data-change="filtre-page" data-filtre="archive_year" data-rendu="archives">
                    <option value="">Toutes les années</option>
                    ${years.map(y => `<option value="${y}" ${savedFilterYear === y ? 'selected' : ''}>${y}</option>`).join('')}
                </select>
                <select id="filterArchiveClient" data-change="filtre-page" data-filtre="archive_client" data-rendu="archives">
                    <option value="">Tous les clients</option>
                    ${clients.filter(c => c.actif).map(c => `<option value="${escapeHtml(c.id)}" ${savedFilterClient === c.id ? 'selected' : ''}>${escapeHtml(c.societe || c.nom)}</option>`).join('')}
                </select>
                <select id="filterArchiveStatut" data-change="filtre-page" data-filtre="archive_statut" data-rendu="archives">
                    <option value="">Tous les statuts</option>
                    <option value="livrée" ${savedFilterStatut === 'livrée' ? 'selected' : ''}>Livrées</option>
                    <option value="annulee" ${savedFilterStatut === 'annulee' ? 'selected' : ''}>Annulées</option>
                </select>
            </div>

            <div class="archives-cartes seulement-mobile">
                ${filteredCommandes.map(cmd => archiveCarteHtml(cmd, clients)).join('') || '<p class="text-center">Aucune commande archivée</p>'}
            </div>

            <div class="table-container seulement-bureau" id="archivesTableContainer">
                <table>
                    <thead>
                        <tr>
                            <th>N°</th>
                            <th>Statut</th>
                            <th>Client</th>
                            <th>Date commande</th>
                            <th>Date livraison</th>
                            <th>Articles</th>
                            <th>CA livré</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${filteredCommandes.length === 0 ? '<tr><td colspan="8" class="text-center">Aucune commande archivée</td></tr>' :
                          filteredCommandes.sort((a, b) => new Date(b.dateCommande) - new Date(a.dateCommande))
                            .map(cmd => {
                                const client = clients.find(cl => cl.id === cmd.clientId);
                                const montant = cmd.statut === 'livrée' ? diagnoseCommandeMontant(cmd, clients, formats) : null;
                                const safeItems = cmd.items || [];
                                const totalItems = safeItems.reduce((sum, i) => sum + i.quantite, 0);
                                const articlesPreview = safeItems.slice(0, 2).map(i => {
                                    const a = aromes.find(a => a.id === i.aromeId);
                                    const f = formats.find(f => f.id === i.formatId);
                                    return escapeHtml(`${i.quantite}x ${i.articleLivraison?.aromeNom || a?.nom || '?'} ${i.articleLivraison?.formatNom || f?.nom || '?'}${libelleEnPlus(i)}`);
                                }).join(', ');

                                return `
                                    <tr>
                                        <td>${escapeHtml(getCommandeNumero(cmd))}</td>
                                        <td>${cmd.statut === 'annulee' ? '<span class="badge badge-annulee">Annulée</span>' : '<span class="badge badge-livree">Livrée</span>'}</td>
                                        <td>${escapeHtml(client?.societe || client?.nom || 'N/A')}</td>
                                        <td>${formatDate(cmd.dateCommande)}</td>
                                        <td>${formatDateLivraison(cmd)}</td>
                                        <td>${articlesPreview}${safeItems.length > 2 ? '...' : ''} (${totalItems})</td>
                                        <td>${montant?.hasPrice ? escapeHtml(formatChf(montant.total)) : '—'}
                                            ${montant?.lignesSansTarif ? `<br><small>${montant.hasPrice ? 'Partiel · ' : ''}${dashPlural(montant.lignesSansTarif, 'ligne')} sans tarif (${twinFmtInt(montant.btSansTarif)} bt)</small>` : ''}
                                        </td>
                                        <td>
                                            <button class="btn btn-sm btn-secondary" data-click="show-commande-details" data-id="${escapeHtml(cmd.id)}">Détails</button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    safeRender(html);
};

const exportArchivesExcel = async (applyFilters = true) => {
    const commandes = getArchivesFiltrees(DB.get('commandes'), applyFilters);
    const clients = DB.get('clients');
    const aromes = DB.get('aromes');
    const formats = DB.get('formats');

    const data = commandes.map(cmd => {
        const montant = cmd.statut === 'livrée' ? diagnoseCommandeMontant(cmd, clients, formats) : null;
        const client = clients.find(c => c.id === cmd.clientId);
        const items = getItems(cmd).map(item => {
            const a = aromes.find(a => a.id === item.aromeId);
            const f = formats.find(f => f.id === item.formatId);
            return `${item.quantite}x ${item.articleLivraison?.aromeNom || a?.nom || '?'} ${item.articleLivraison?.formatNom || f?.nom || '?'}${libelleEnPlus(item)}`;
        }).join(', ');

        return {
            'N°': getCommandeNumero(cmd),
            'Statut': cmd.statut === 'annulee' ? 'Annulée' : 'Livrée',
            'Client': client?.societe || client?.nom || 'N/A',
            'Date commande': cmd.dateCommande,
            'Date livraison': cmd.dateLivraison,
            'Articles': items,
            'Total': getItems(cmd).reduce((sum, i) => sum + i.quantite, 0),
            'CA connu (CHF)': montant?.total ?? '',
            'Tarification': !montant ? '' : montant.complet ? 'Complète' : montant.hasPrice ? 'Partielle' : 'Inconnue',
            'Lignes sans tarif': montant?.lignesSansTarif ?? '',
            'Bouteilles sans tarif': montant?.btSansTarif ?? ''
        };
    });

    if (typeof XLSX !== 'undefined') {
        const ws = XLSX.utils.json_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Archives');
        if (await exporterClasseurExcel(wb, `archives_commandes_${getLocalDateISOString()}.xlsx`)) showToast('Export Excel réussi');
    } else {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
    }
};
