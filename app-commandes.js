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

const showCommandeMontantDiagModal = (commandeId) => {
    const commandes = DB.get('commandes') || [];
    const clients = DB.get('clients') || [];
    const formats = DB.get('formats') || [];
    const aromes = DB.get('aromes') || [];
    const commande = commandes.find(c => c.id === commandeId);
    if (!commande) return;
    const r = diagnoseCommandeMontant(commande, clients, formats);

    const headerLine = (label, value, ok) => `
        <div style="display:flex; justify-content:space-between; padding: 6px 0; border-bottom: 1px solid var(--border-light); font-size: 12px;">
            <span style="color: var(--text-light);">${escapeHtml(label)}</span>
            <span style="font-weight: 600; color: ${ok ? 'var(--success-light)' : 'var(--danger)'};">${escapeHtml(value)}</span>
        </div>`;

    const itemRows = r.items.map(it => {
        const arome = aromes.find(a => a.id === it.aromeId);
        const aromeNom = arome?.nom || '(arôme inconnu)';
        const fmtLabel = it.formatFound
            ? `<span style="color: var(--success-light);">\u2713 ${escapeHtml(it.formatNom || '')}${it.contenanceCl ? ' (' + it.contenanceCl + ' cl)' : ''}</span>`
            : `<span style="color: var(--danger);">\u2717 format introuvable<br><small style="color: var(--text-light);">formatId: ${escapeHtml(String(it.formatId || ''))}</small></span>`;
        const keyLabel = it.priceKey
            ? `<span style="color: var(--success-light);">${escapeHtml(it.priceKey)}</span>`
            : `<span style="color: var(--danger);">\u2014 (mapping inconnu)</span>`;
        const priceSource = it.priceFromClient > 0 ? `${it.priceFromClient.toFixed(2)} CHF (client)`
                          : it.priceFromPreset > 0 ? `${it.priceFromPreset.toFixed(2)} CHF (preset)`
                          : '\u2014';
        const lineColor = it.priceUsed > 0 ? 'var(--success-light)' : 'var(--danger)';
        return `
            <div style="background: var(--bg-secondary); border-radius: var(--radius-md); padding: 10px; margin-bottom: 8px;">
                <div style="font-weight: 700; color: var(--text); margin-bottom: 6px;">${escapeHtml(aromeNom)} \u00d7 ${it.quantite} bt</div>
                <div style="display:flex; justify-content:space-between; padding: 4px 0; font-size: 12px;"><span style="color: var(--text-light);">Format</span>${fmtLabel}</div>
                <div style="display:flex; justify-content:space-between; padding: 4px 0; font-size: 12px;"><span style="color: var(--text-light);">Cl\u00e9 prix</span>${keyLabel}</div>
                <div style="display:flex; justify-content:space-between; padding: 4px 0; font-size: 12px;"><span style="color: var(--text-light);">Prix utilis\u00e9</span><span style="color: ${lineColor}; font-weight: 600;">${escapeHtml(priceSource)}</span></div>
                <div style="display:flex; justify-content:space-between; padding: 4px 0; font-size: 12px;"><span style="color: var(--text-light);">Total ligne</span><span style="font-weight: 700; color: ${lineColor};">${it.ligneTotal > 0 ? formatChf(it.ligneTotal) : '\u2014'}</span></div>
            </div>`;
    }).join('');

    const recommendation = !r.clientFound
        ? '<p style="color: var(--danger);">\u26a0 Client introuvable : <code>' + escapeHtml(String(r.clientId)) + '</code></p>'
        : r.items.some(i => !i.formatFound)
            ? '<p style="color: var(--warning);">\u26a0 Au moins un format de la commande n\'existe plus en DB (renomm\u00e9/supprim\u00e9). Ouvre la commande pour la modifier et res\u00e9lectionner les formats actuels.</p>'
            : r.items.some(i => !i.priceKey)
                ? '<p style="color: var(--warning);">\u26a0 Le format de cette commande n\'a pas de prix correspondant (contenance non standard : 25cl/50cl/1L attendus).</p>'
                : r.hasPrice
                    ? ''
                    : '<p style="color: var(--warning);">\u26a0 Tous les prix sont vides. Configure les prix du client ou applique un preset (Distributeur/Priv\u00e9).</p>';

    modal.show('Diagnostic Total CHF',
        `<div style="font-size: 13px;">
            <div style="background: var(--white); border-radius: var(--radius-lg); padding: 12px; margin-bottom: 12px; border: 1px solid var(--border-light);">
                ${headerLine('Commande', '#' + r.cmdNumero, true)}
                ${headerLine('Client trouv\u00e9', r.clientLabel, r.clientFound)}
                ${headerLine('Cat\u00e9gorie tarif', r.tarifsCategorie || '\u2014', !!r.tarifsCategorie && r.tarifsCategorie !== 'custom')}
                ${headerLine('Items', String(r.items.length), r.items.length > 0)}
                ${headerLine('Total calculable', r.complet ? 'Oui' : 'Non', r.complet)}
                ${headerLine('Lignes sans tarif', String(r.lignesSansTarif), !r.lignesSansTarif)}
            </div>
            <div style="margin-bottom: 12px;">${recommendation}</div>
            <h4 style="margin-bottom: 8px; font-size: 15px;">D\u00e9tail par ligne</h4>
            ${itemRows || '<p style="color: var(--text-light);">Aucun article.</p>'}
        </div>`,
        `<button class="btn btn-secondary" onclick="modal.hide()">Fermer</button>`
    );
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
            <button type="button" class="btn-bare" onclick="changeWeekCalendar(-1)" aria-label="Semaine précédente">‹</button>
            <span class="week-month">${escapeHtml(monthLabel)}</span>
            <button type="button" class="btn-bare" onclick="changeWeekCalendar(1)" aria-label="Semaine suivante">›</button>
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
const renderCommandes = () => {
    const savedFilterStatut = DB.getFilter('statut') || '';
    const savedFilterClient = DB.getFilter('commandeClient') || '';
    const showArchives = localStorage.getItem('thecol_show_archives') === 'true';
    // Le titre de la barre du haut suit le mode (commandes actives ou archives)
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = showArchives ? 'Archives' : 'Commandes';

    const allCommandes = DB.get('commandes') || [];
    const commandesScope = showArchives
        ? allCommandes.filter(c => c.statut === 'livrée' || c.statut === 'annulee')
        : allCommandes.filter(c => c.statut !== 'livrée' && c.statut !== 'annulee');
    const clients = DB.get('clients') || [];
    const clientFiltre = savedFilterClient ? clients.find(c => c.id === savedFilterClient) : null;
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];

    const countByStatut = { en_attente: 0, produite: 0, 'livrée': 0, annulee: 0 };
    commandesScope.forEach(c => { if (countByStatut[c.statut] !== undefined) countByStatut[c.statut]++; });

    const commandesByDate = {};
    commandesScope.forEach(c => {
        if (c.dateLivraison) {
            const k = String(c.dateLivraison).slice(0, 10);
            commandesByDate[k] = (commandesByDate[k] || 0) + 1;
        }
    });

    let filtered = commandesScope;
    if (!showArchives) {
        if (savedFilterStatut) filtered = filtered.filter(c => c.statut === savedFilterStatut);
        if (weekCalendarSelectedDate) {
            filtered = filtered.filter(c => String(c.dateLivraison || '').slice(0, 10) === weekCalendarSelectedDate);
        }
        if (savedFilterClient) filtered = filtered.filter(c => c.clientId === savedFilterClient);
    }
    filtered.sort((a, b) => new Date(b.dateCommande) - new Date(a.dateCommande));

    const pillBtn = (key, label) => `
        <button type="button" class="status-pill ${savedFilterStatut === key ? 'active' : ''}" data-click="toggle-pill-statut" data-value="${escapeHtml(key)}">
            ${label}
            <span class="pill-count">${countByStatut[key] || 0}</span>
        </button>`;

    const cardsHtml = filtered.length === 0
        ? '<div class="commande-empty">Aucune commande</div>'
        : filtered.map(cmd => {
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
            const badgeMap = {
                'en_attente': 'badge-en-attente',
                'produite':   'badge-produite',
                'livrée':      'badge-livree',
                'annulee':    'badge-annulee'
            };
            const cardClass = `commande-card statut-${escapeHtml(cmd.statut === 'livrée' ? 'livree' : cmd.statut)}`;
            return `<a href="#commandes" class="${cardClass}" data-click="show-commande-details" data-id="${escapeHtml(cmd.id)}" data-prevent>
                <div class="commande-card-header">
                    <span class="commande-card-numero">#${escapeHtml(getCommandeNumero(cmd))}</span>
                    <span class="badge ${badgeMap[cmd.statut] || 'badge-default'}">${escapeHtml(getCommandeStatutLabel(cmd.statut))}</span>
                </div>
                <div class="commande-card-name">${escapeHtml(clientLabel)}</div>
                <div class="commande-card-items">${escapeHtml(articlesPreview + more)} • ${totalItems} bt</div>
                <div class="commande-card-footer">
                    <span class="commande-card-date">Livraison ${formatDate(cmd.dateLivraison)}</span>
                    <span class="commande-card-amount ${montant === null ? 'muted' : ''}">${formatChf(montant)}</span>
                </div>
            </a>`;
        }).join('');

    const html = `
        ${pageToolbar(`
            <button type="button" class="btn btn-secondary" onclick="toggleArchives()" title="${showArchives ? 'Voir commandes actives' : 'Voir archives'}">
                ${showArchives ? '← Actives' : 'Archives'}
            </button>
            ${showArchives
                ? `<button type="button" class="btn btn-secondary" onclick="exportArchivesExcel(false)" title="Exporter Excel">📤 Excel</button>`
                : `<button type="button" class="btn btn-secondary" onclick="checkStockAndUpdateCommandes()" title="Marquer produites les commandes en attente réalisables avec le stock libre (hors bouteilles réservées aux commandes déjà produites)">Attribuer le stock</button>
                   <button type="button" class="btn btn-primary" onclick="showCommandeModal()">+ Créer</button>`}
        `)}

        ${!showArchives ? renderWeekCalendar(commandesByDate) : ''}

        ${!showArchives ? `
            <div class="status-pills">
                <button type="button" class="status-pill ${!savedFilterStatut ? 'active' : ''}" onclick="togglePillStatut('')">
                    Toutes
                    <span class="pill-count">${commandesScope.length}</span>
                </button>
                ${pillBtn('en_attente', 'En attente')}
                ${pillBtn('produite', 'Produite')}
            </div>
        ` : ''}

        ${!showArchives && weekCalendarSelectedDate ? `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; background: var(--bg-secondary); border-radius: var(--radius-md); margin-bottom: 12px; font-size: 12px;">
            <span>📅 Filtre : livraisons du ${formatDate(weekCalendarSelectedDate)}</span>
            <button type="button" class="btn-bare" style="color: var(--primary); font-size: 12px; padding: 0;" data-click="select-week-day" data-date="${escapeHtml(weekCalendarSelectedDate)}">Effacer ✕</button>
        </div>` : ''}
        ${!showArchives && savedFilterClient && clientFiltre ? `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; background: var(--bg-secondary); border-radius: var(--radius-md); margin-bottom: 12px; font-size: 12px;">
            <span>👤 Filtre : ${escapeHtml(clientFiltre.societe || clientFiltre.nom || 'Client')}</span>
            <button type="button" class="btn-bare" style="color: var(--primary); font-size: 12px; padding: 0;" onclick="DB.setFilter('commandeClient', ''); renderCommandes()">Effacer ✕</button>
        </div>` : ''}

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

const filterClientOptions = (query) => {
    const select = document.querySelector('select[name="clientId"]');
    if (!select) return;
    const q = (query || '').trim();
    const previousValue = select.value;

    // Reconstruire les options via DOM API à partir de la source sûre
    select.textContent = '';
    const matching = !q
        ? _commandeModalClientOptions
        : _commandeModalClientOptions.filter(c => includesText(c.label, q));

    matching.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.label;
        select.appendChild(opt);
    });

    const ponctuelOpt = document.createElement('option');
    ponctuelOpt.value = '__ponctuel__';
    ponctuelOpt.textContent = '➕ Client ponctuel (non récurrent)';
    select.appendChild(ponctuelOpt);

    // Restaurer la sélection si elle correspond encore, sinon aucune sélection automatique
    if (previousValue && Array.from(select.options).some(o => o.value === previousValue)) {
        select.value = previousValue;
    } else {
        select.selectedIndex = -1;
    }

    onCommandeClientChange(select);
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

    // Arômes/formats désactivés mais présents dans la commande : on les garde dans la matrice
    // pour que l'enregistrement ne supprime pas ces lignes
    const usedIds = (key) => new Set((source?.items || []).map(i => i[key]));
    const usedAromeIds = usedIds('aromeId');
    const usedFormatIds = usedIds('formatId');
    const matrixAromes = [...aromes, ...DB.get('aromes').filter(a => !a.actif && usedAromeIds.has(a.id))];
    const contenance = (format) => resolveFormatContenance(format.nom, [format]) || Infinity;
    const matrixFormats = [...formats, ...DB.get('formats').filter(f => f.actif === false && usedFormatIds.has(f.id))]
        .sort((a, b) => contenance(a) - contenance(b) || a.nom.localeCompare(b.nom, 'fr-CH'));
    const inactifTag = (r) => (r.actif ? '' : ' <small>(inactif)</small>');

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
                    <select name="clientId" required onchange="onCommandeClientChange(this)">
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
                        <select name="ponctuelTarif" onchange="updateCommandeTotalModal()">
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
                <div class="items-matrix-container">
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
                                    ${matrixFormats.map(f => {
                                        const item = source?.items?.find(i => i.aromeId === a.id && i.formatId === f.id);
                                        const qty = item ? item.quantite : '';
                                        const safeName = `items[${escapeHtml(a.id)}][${escapeHtml(f.id)}]`; return `<td><input type="number" name="${safeName}" value="${escapeHtml(String(qty ?? ''))}" min="0" placeholder="0" class="item-qty-input" oninput="onMatrixCellInput(this)"></td>`;
                                    }).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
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
        <button class="btn btn-secondary" onclick="modal.hide()">Annuler</button>
        <button class="btn btn-primary" data-click="save-commande" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `);

    // Client : suggestions sous le champ de recherche (v14.7) ; le choix règle la liste
    // Tous les mots tapés doivent se trouver dans la société, le nom, la personne de contact, l'adresse ou l'e-mail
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
        select.dispatchEvent(new Event('change'));
        const champ = document.getElementById('cmdClientRecherche');
        if (champ) champ.value = '';
    });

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
            const nom = String(formData.get('ponctuelNom') || '').trim();
            if (!nom) {
                showToast('Veuillez saisir le nom du client ponctuel', 'error');
                return;
            }
            // actif: false → n'apparaît pas dans les prochaines commandes ni les filtres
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
            if (!DB.set('clients', clientsDb)) return;
            clientId = nouveauClient.id;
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
        } else {
            if (!form._numberingAttempt) form._numberingAttempt = v11Clone(commande);
            const created = await createNumberedRecord('commandes', commande);
            if (!created) return;
            if (created.statut === 'livrée') {
                modal.hide();
                showToast('Cette commande a déjà été livrée sur un autre appareil et ne peut plus être modifiée.', 'warning');
                renderCommandes();
                return;
            }
            const updated = v11MergeRecord(form._numberingAttempt, commande, created).record;
            if (!v11Equal(created, updated)) {
                const current = DB.get('commandes');
                const index = current.findIndex(record => record.id === created.id);
                if (index === -1) return;
                current[index] = updated;
                if (!DB.set('commandes', current, { base: form._numberingAttempt, record: commande })) return;
            }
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

const restaurerCommande = (id) => {
    const cmdAffichee = (DB.get('commandes') || []).find(c => c.id === id);
    if (!cmdAffichee) { showToast('Commande non trouvée', 'error'); return; }

    const session = _appSessionGen;
    const blAffiches = DB.get('livraisons').filter(l => l.commandeId === id);
    const statutConfirme = cmdAffichee.statut;
    const estLivree = statutConfirme === 'livrée';
    const estAnnulee = statutConfirme === 'annulee';
    if (!estLivree && !estAnnulee) { showToast('Cette commande ne peut pas être restaurée', 'error'); return; }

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
        if (estLivree) {
            const lots = DB.get('lots') || [];
            const history = DB.get('history') || [];
            const lotsUtilises = cmd.lotsUtilises || [];
            const newHistoryEntries = [];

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

            lotsUtilises.forEach(entry => {
                const existingLot = lots.find(l => String(l.id) === String(entry.lotId));
                if (existingLot) {
                    ajouterBouteillesAuLot(existingLot, Number(entry.quantite), entry.coutMatiereUnitaire);
                } else {
                    // Recréer le lot supprimé
                    const prodEntry = history.find(h => String(h.lotId) === String(entry.lotId) && String(h.id).startsWith('PROD-'));
                    const nouveauLot = {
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
                    lots.push(nouveauLot);
                }

                newHistoryEntries.push(buildLotHistoryEntry('RESTAURE', {
                    id: entry.lotId,
                    numLot: entry.numLot,
                    arome: entry.arome,
                    format: entry.format,
                    dateProduction: entry.dateProduction || '',
                    dlv: entry.dlv,
                    dlc: entry.dlc
                }, entry.quantite, contexteLivraison));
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
            changes.lots = lotsAvecBlocages(lots).map((lot, index) => restitues.has(String(lot.id)) ? lot : lots[index]);
            changes.history = history;
            if (associes.length) changes.livraisons = livraisons.filter(l => l.commandeId !== id);
        }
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

// =============================================================================
// Transaction atomique de livraison — multi-documents Firestore
// =============================================================================
// Exécute UNE transaction Firestone pour :
//  1. Lire la commande (exiger existence + statut « produite »)
//  2. Lire chaque lot alloué (exiger stock, DLC, arome/format)
//  3. Écrire commande → « livrée » avec lotsUtilises
//  4. Mettre à jour ou supprimer les lots
//  Toute divergence annule la transaction sans modifier aucun document.
//
// allocations attend : [{ lotId, quantite, expectedArome, expectedFormat }]
// Les quantités sont agrégées en interne par lotId pour éviter double décrément.
// options (v13.0) : extras [{ aromeId, formatId, quantite, offert }] — bouteilles
// livrées en plus de la commande, incluses dans les allocations ; partielle —
// autorise à livrer moins que commandé, le reste devient un reliquat « en attente »
// (reliquatId, reliquatNumero) écrit dans la même transaction.
// Renvoie { lotsUtilises, reliquat }.
const deliverCommandeTransaction = async (commandeId, allocations, options = {}) => {
    const { extras = [], partielle = false, reliquatId = null, reliquatNumero = null } = options;
    // --- Guardes : exiger Firebase prêt, V11 prêt, authentifié ---
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) {
        throw new Error(
            'Connexion requise pour garantir le stock. ' +
            'Vérifiez votre connexion internet et réessayez. Aucune donnée locale n\'a été modifiée.'
        );
    }
    if (!V11._isReady) {
        throw new Error(
            'La synchronisation collaborative n\'est pas encore prête. ' +
            'Veuillez patienter quelques instants puis réessayer.'
        );
    }
    if (!window.firebaseAuth) {
        throw new Error(
            'Authentification requise. Veuillez vous connecter puis réessayer.'
        );
    }
    if (typeof window.firebaseAuth.isAuthenticated === 'function'
            ? !window.firebaseAuth.isAuthenticated()
            : !window.firebaseReady) {
        throw new Error(
            'Session expirée. Veuillez vous reconnecter puis réessayer la livraison. ' +
            'Aucune donnée locale n\'a été modifiée.'
        );
    }

    // --- Guarde réseau : refus immédiat si offline ---
    if (navigator.onLine === false) {
        throw new Error(
            'Vous êtes hors ligne. La livraison nécessite une connexion réseau ' +
            'pour garantir l\'intégrité du stock. Réessayez une fois connecté. ' +
            'Aucune donnée locale n\'a été modifiée.'
        );
    }

    // --- Guarde file d'attente : flusher + vérifier aucune op pendante ne cible commande/lots ---
    const session = _appSessionGen;
    const { commandeAttendue, clientAttendu } = options;
    await v11FlushQueue();
    const cibles = new Map([
        ['commandes', new Set([commandeId, ...(partielle ? [reliquatId] : [])])],
        ['lots', new Set(allocations.map(a => a.lotId))]
    ]);
    const verifierSynchronisation = () => {
        if (session !== _appSessionGen || !window.firebaseReady) throw new Error('Session interrompue. Rouvrez la commande.');
        const pending = v11PendingRecords().some(op => cibles.get(op.table)?.has(op.recordId));
        const bloquees = new Set([...V11._memoryProtectedTables, ...v11GetInvalidTables(), ...getDirtyTables()]);
        if (pending || [...cibles.keys()].some(table => bloquees.has(table))) {
            throw new Error('Livraison suspendue. Synchronisez la commande, les lots et les fiches associées avant de réessayer.');
        }
    };
    verifierSynchronisation();
    if (!allocations.length || allocations.some(a => !a.lotId || !a.itemKey || !Number.isSafeInteger(a.quantite) || a.quantite < 1)) {
        throw new Error('Quantité ou lot invalide. Livraison annulée.');
    }
    const bases = new Map();
    for (const [table, ids] of cibles) {
        bases.set(table, new Map([...ids].map(id => [id, v11GetBase(table, id)])));
    }

    const normalize = (s) => (s || '').toString().toLowerCase().trim();
    const { runTransaction } = window.firebaseApi;
    const txVersion = Date.now();

    // Agrégation par lot (pour décrément) + par itemKey (pour validation articles)
    // ET vérification qu'un même lot ne sert pas deux couples (arome,format) incompatibles
    const lotsAgg = new Map();  // lotId → { totalQty, aromes: Set, formats: Set }
    const itemAgg = new Map();  // itemKey → totalQty

    for (const a of allocations) {
        // Cumul par article
        itemAgg.set(a.itemKey, (itemAgg.get(a.itemKey) || 0) + a.quantite);

        // Cumul par lot + suivi des arome/format
        if (!lotsAgg.has(a.lotId)) {
            lotsAgg.set(a.lotId, { totalQty: 0, aromes: new Set(), formats: new Set(), lotAttendu: a.lotAttendu });
        }
        const la = lotsAgg.get(a.lotId);
        la.totalQty += a.quantite;
        la.aromes.add(normalize(a.expectedArome));
        la.formats.add(normalize(a.expectedFormat));
    }

    // Bouteilles en plus par article (comptées dans les allocations)
    const extrasAgg = new Map();  // itemKey → { quantite, offert }
    for (const x of extras) {
        const q = Number(x.quantite);
        if (!Number.isInteger(q) || q <= 0) throw new Error('Quantité de bouteilles en plus invalide. Livraison annulée.');
        const k = `${x.aromeId}|${x.formatId}`;
        const prev = extrasAgg.get(k);
        extrasAgg.set(k, { quantite: (prev?.quantite || 0) + q, offert: !!x.offert });
    }
    if (partielle && !reliquatId) throw new Error('Identifiant de reliquat manquant. Livraison annulée.');

    // Vérification : un lot ne doit servir qu'à un seul couple (arome, format)
    for (const [lotId, la] of lotsAgg) {
        if (la.aromes.size > 1 || la.formats.size > 1) {
            throw new Error(
                `Le lot #${formatLotNumero(lotId)} est alloué à des articles incompatibles ` +
                '(arômes ou formats différents). Corrigez les allocations et réessayez.'
            );
        }
    }

    // Transaction Firestore multi-documents
    const result = await runTransaction(window.firebaseDb, async (transaction) => {
        // --- 1. Lecture et validation de la commande distante ---
        const cmdRef = v11GetRecordRef('commandes', commandeId);
        const cmdSnap = await transaction.get(cmdRef);
        if (!cmdSnap.exists()) {
            throw new Error('Commande introuvable sur le serveur. Livraison annulée.');
        }
        const cmdData = cmdSnap.data();
        const commande = cmdData && cmdData.record;
        if (!commande || commande.statut !== 'produite') {
            throw new Error(
                'Cette commande a déjà été livrée ou son statut a changé. ' +
                'Aucune modification effectuée. Rechargez la page et vérifiez l\'état de la commande.'
            );
        }

        if (commande.id !== commandeId || (commandeAttendue && (
            commandeAttendue.clientId !== commande.clientId || commandeAttendue.dateLivraison !== commande.dateLivraison
            || commandeAttendue.numero !== commande.numero || !v11Equal(getItems(commandeAttendue), getItems(commande))
        ))) {
            throw new Error('Le client, la date, le numéro ou les articles de la commande ont changé. Rouvrez la livraison.');
        }

        // --- 2. Validation des ARTICLES distants : totaux alloués ≈ totaux commandés ---
        const remoteItems = getItems(commande);
        const remoteItemsMap = new Map(); // "aromeId|formatId" → quantite total
        for (const item of remoteItems) {
            const key = `${item.aromeId}|${item.formatId}`;
            if (!Number.isSafeInteger(Number(item.quantite)) || Number(item.quantite) <= 0) {
                throw new Error('La quantité commandée est invalide sur le serveur. Vérifiez la commande.');
            }
            remoteItemsMap.set(key, (remoteItemsMap.get(key) || 0) + Number(item.quantite));
        }

        // Vérifier chaque article alloué : la part « commandée » (alloué − en plus)
        // ne dépasse jamais la commande distante ; un article hors commande n'est
        // livrable qu'en bouteilles en plus déclarées
        for (const [itemKey, allocatedQty] of itemAgg) {
            const remoteQty = remoteItemsMap.get(itemKey);
            const extraQty = extrasAgg.get(itemKey)?.quantite || 0;
            if (remoteQty === undefined && !extraQty) {
                throw new Error(
                    `L'article (${itemKey}) a été retiré de la commande distante. Livraison annulée.`
                );
            }
            const base = allocatedQty - extraQty;
            if (base < 0 || base > (remoteQty || 0)) {
                throw new Error(
                    `Quantité allouée incorrecte pour l'article (${itemKey}) : ` +
                    `alloué ${allocatedQty} dont ${extraQty} en plus, requis ${remoteQty || 0} d'après la commande distante. ` +
                    'Livraison annulée.'
                );
            }
        }
        for (const itemKey of extrasAgg.keys()) {
            if (!itemAgg.has(itemKey)) throw new Error(`Bouteilles en plus sans lot alloué (${itemKey}). Livraison annulée.`);
        }
        // Vérifier qu'aucun article distant n'est oublié (sauf livraison partielle)
        const baseLivree = new Map();
        for (const [itemKey, remoteQty] of remoteItemsMap) {
            const base = (itemAgg.get(itemKey) || 0) - (extrasAgg.get(itemKey)?.quantite || 0);
            baseLivree.set(itemKey, base);
            if (base !== remoteQty && !partielle) {
                throw new Error(
                    `L'article (${itemKey}) est absent ou mal alloué dans cette livraison ` +
                    `(alloué ${base}, requis ${remoteQty} d'après la commande distante). ` +
                    'Livraison annulée.'
                );
            }
        }

        // Lignes livrées (part commandée, puis bouteilles en plus) et reliquat
        const itemsLivres = [];
        const itemsReliquat = [];
        const resteBase = new Map(baseLivree);
        remoteItems.forEach(item => {
            const k = `${item.aromeId}|${item.formatId}`;
            const q = Number(item.quantite) || 0;
            const livre = Math.min(q, Math.max(0, resteBase.get(k) || 0));
            resteBase.set(k, (resteBase.get(k) || 0) - livre);
            if (livre > 0) itemsLivres.push({ ...item, quantite: livre });
            if (q - livre > 0) itemsReliquat.push({ ...item, quantite: q - livre });
        });
        extrasAgg.forEach((x, k) => {
            const [aromeId, formatId] = k.split('|');
            itemsLivres.push({ aromeId, formatId, quantite: x.quantite, enPlus: true, ...(x.offert ? { offert: true } : {}) });
        });
        if (itemsLivres.length === 0) throw new Error('Aucune bouteille à livrer. Livraison annulée.');

        const { client, formatsDistants, articles } = await lireReferencesLivraison(transaction, commande, itemsLivres, allocations, cibles);
        const minJours = clientDureeVieMin(client);
        if (commandeAttendue && (!clientAttendu || clientAttendu.id !== client.id)) {
            throw new Error('Le client ne correspond plus à la commande. Rouvrez la livraison.');
        }
        if (clientAttendu && clientDureeVieMin(clientAttendu) !== minJours) {
            throw new Error(`Minimum client modifié de ${clientDureeVieMin(clientAttendu)} à ${minJours} jours. Rouvrez la livraison.`);
        }
        const destinataire = destinataireLivraison(client);
        if (clientAttendu && !v11Equal(destinataireLivraison(clientAttendu), destinataire)) {
            throw new Error('Les coordonnées de livraison ont changé. Rouvrez la commande pour les vérifier.');
        }
        const aLivrer = { ...commande, items: itemsLivres };
        const tarifs = diagnoseCommandeMontant(aLivrer, [client], formatsDistants);
        if (clientAttendu) {
            const attendus = diagnoseCommandeMontant(aLivrer, [clientAttendu], formatsDistants);
            const idx = tarifs.items.findIndex((t, i) => !itemsLivres[i].offert && t.priceUsed !== attendus.items[i].priceUsed);
            if (idx >= 0) {
                const prix = t => t.priceUsed == null ? 'non renseigné' : `${t.priceUsed.toFixed(2)} CHF`;
                throw new Error(`Tarif ${tarifs.items[idx].formatNom} modifié de ${prix(attendus.items[idx])} à ${prix(tarifs.items[idx])}. Rouvrez la livraison.`);
            }
        }
        if (itemsReliquat.length && (await transaction.get(v11GetRecordRef('commandes', reliquatId))).exists()) {
            throw new Error('Ce reliquat existe déjà. Rouvrez la commande.');
        }
        const now = new Date().toISOString();
        const today = dateOnly(now);
        const limiteMin = limiteVenteClient(today, minJours);

        // --- 3. Lecture et validation de chaque lot distant ---
        const lotsUtilises = [];
        const updatedLots = [];

        for (const [lotId, la] of lotsAgg) {
            const lotRef = v11GetRecordRef('lots', lotId);
            const lotSnap = await transaction.get(lotRef);
            if (!lotSnap.exists()) {
                throw new Error(
                    `Lot introuvable sur le serveur (#${formatLotNumero(lotId)}). ` +
                    'La commande n\'a pas été modifiée.'
                );
            }
            const lotData = lotSnap.data();
            const lot = lotData && lotData.record;
            if (!lot || lot.id !== lotId) {
                throw new Error(
                    `Données de lot corrompues (#${formatLotNumero(lotId)}). Livraison annulée.`
                );
            }

            // Vérification arome/format depuis les données DISTANTES
            const remoteNorm = normalize(lot.arome) + '|' + normalize(lot.format);
            const expectedNorm = [...la.aromes][0] + '|' + [...la.formats][0];
            if (remoteNorm !== expectedNorm) {
                throw new Error(
                    `Le lot #${formatLotNumero(lot.numLot || lotId)} ne correspond plus à l'article commandé ` +
                    `(attendu « ${expectedNorm} », trouvé « ${remoteNorm} » à distance). Livraison annulée.`
                );
            }

            // Lot bloqué (rappel, suspicion qualité) — jamais livrable
            if (numeroLotBloque(lot)) {
                throw new Error(
                    `Le lot #${formatLotNumero(lot.numLot || lotId)} est bloqué` +
                    `${lot.motifBlocage ? ` (${lot.motifBlocage})` : ''}. Livraison annulée.`
                );
            }

            // Vérification DLV (Date Limite de Vente) — si présente
            if (lot.dlv) {
                const dlvDate = dateOnly(lot.dlv);
                if (Number.isNaN(dlvDate.getTime()) || dlvDate < today) {
                    throw new Error(
                        `Le lot #${formatLotNumero(lot.numLot || lotId)} a une DLV expirée ` +
                        `(${lot.dlv}). Livraison annulée.`
                    );
                }
            }

            // Vérification DLC (Date Limite de Consommation)
            if (!lot.dlc) {
                throw new Error(
                    `Le lot #${formatLotNumero(lot.numLot || lotId)} n'a pas de DLC ` +
                    'et ne peut pas être livré.'
                );
            }
            const dlcDate = dateOnly(lot.dlc);
            if (Number.isNaN(dlcDate.getTime()) || dlcDate < today) {
                throw new Error(
                    `Le lot #${formatLotNumero(lot.numLot || lotId)} a une DLC expirée ` +
                    `(${lot.dlc}). Livraison annulée.`
                );
            }

            const limiteLot = stockSaleLimit(lot);
            if (limiteLot > dlcDate.getTime()) {
                throw new Error(`La DLV du lot #${formatLotNumero(getLotNumero(lot))} dépasse sa DLC. Vérifiez les dates.`);
            }
            if (!Number.isFinite(limiteMin) || limiteLot < limiteMin) {
                const limite = lot.dlv ? 'DLV' : 'DLC';
                throw new Error(`Lot #${formatLotNumero(getLotNumero(lot))} trop court. ${limite} au ${formatDate(lot.dlv || lot.dlc)}, minimum client de ${minJours} jours.`);
            }
            const attendu = la.lotAttendu;
            if (attendu && normLotNumero(getLotNumero(attendu)) !== normLotNumero(getLotNumero(lot))) {
                throw new Error(`Lot renuméroté de #${formatLotNumero(getLotNumero(attendu))} à #${formatLotNumero(getLotNumero(lot))}. Rouvrez la livraison.`);
            }
            for (const champ of ['dlv', 'dlc']) {
                if (attendu && (attendu[champ] || '') !== (lot[champ] || '')) {
                    const afficher = valeur => valeur ? formatDate(valeur) : 'absente';
                    throw new Error(`${champ.toUpperCase()} du lot #${formatLotNumero(getLotNumero(lot))} modifiée de ${afficher(attendu[champ])} à ${afficher(lot[champ])}. Rouvrez la livraison.`);
                }
            }

            // Vérification stock suffisant depuis les données DISTANTES
            const disponible = Number(lot.quantite);
            if (!Number.isSafeInteger(disponible) || disponible < la.totalQty) {
                throw new Error(
                    `Stock insuffisant sur le lot #${formatLotNumero(lot.numLot || lotId)} : ` +
                    `disponible ${disponible}, requis ${la.totalQty}. Livraison annulée.`
                );
            }

            lotsUtilises.push({
                lotId: lot.id,
                numLot: lot.numLot || lot.id,
                arome: lot.arome,
                format: lot.format,
                dateProduction: lot.dateProduction || '',
                dlv: lot.dlv || '',
                dlc: lot.dlc || '',
                quantite: la.totalQty,
                ...(estMontantConnu(lot.coutMatiereUnitaire) ? { coutMatiereUnitaire: lot.coutMatiereUnitaire } : {})
            });
            updatedLots.push({ ref: lotRef, lot, newQty: disponible - la.totalQty });
        }

        const blocages = await v11ReadLotLocks(transaction, updatedLots.map(entry => entry.lot));
        if (blocages.size) throw new Error('Un numéro de lot de cette livraison est bloqué. Livraison annulée.');

        // --- 4. Écriture de la commande livrée ---
        const updatedCommande = {
            ...commande,
            items: itemsLivres.map((item, idx) => {
                const { arome, format } = articles.get(`${item.aromeId}|${item.formatId}`);
                return {
                    ...item,
                    articleLivraison: { aromeNom: arome.nom, formatNom: format.contenanceCl ? `${format.contenanceCl} cl` : format.nom },
                    prixVenteUnitaire: item.offert ? 0 : tarifs.items[idx].priceUsed
                };
            }),
            statut: 'livrée',
            lotsUtilises,
            clientLivraison: destinataire,
            dateLivraisonEffective: now
        };
        // Livraison partielle : le reste devient une commande « en attente » liée
        verifierSynchronisation();
        const lotsActuels = DB.get('lots');
        if (updatedLots.some(({ lot }) => numeroLotBloque(lot, lotsActuels))) {
            throw new Error('Un numéro de lot a été bloqué pendant la livraison. Livraison annulée.');
        }
        let reliquat = null;
        if (itemsReliquat.length > 0) {
            reliquat = { ...commande, id: reliquatId, numero: reliquatNumero || `${getCommandeNumero(commande)}-2`, statut: 'en_attente', items: itemsReliquat, reliquatDe: commandeId };
            ['lotsUtilises', 'dateLivraisonEffective', 'clientLivraison', 'numeroBL', 'blGenerationId', 'reliquatId'].forEach(f => delete reliquat[f]);
            updatedCommande.reliquatId = reliquatId;
            transaction.set(v11GetRecordRef('commandes', reliquatId), {
                record: reliquat,
                updatedAt: now,
                _version: txVersion
            });
        }
        transaction.set(cmdRef, {
            record: updatedCommande,
            updatedAt: now,
            _version: txVersion
        });

        // --- 5. Écriture / suppression de chaque lot ---
        for (const { ref, lot, newQty } of updatedLots) {
            if (newQty <= 0) {
                transaction.delete(ref);
            } else {
                transaction.set(ref, {
                    record: { ...lot, quantite: newQty },
                    updatedAt: now,
                    _version: txVersion + 1
                });
            }
        }

        return {
            updatedCommande,
            reliquat,
            lotsUtilises,
            lotResults: updatedLots.map(({ lot, newQty }) => ({
                id: lot.id,
                avant: bases.get('lots').get(lot.id),
                apres: newQty > 0 ? { ...lot, quantite: newQty } : null
            }))
        };
    });

    if (session === _appSessionGen) {
        const commandes = [result.updatedCommande, result.reliquat].filter(Boolean);
        appliquerLivraisonLocale('commandes', commandes.map(apres => ({
            id: apres.id, avant: bases.get('commandes').get(apres.id), apres
        })), txVersion);
        appliquerLivraisonLocale('lots', result.lotResults, txVersion + 1);
        v11SaveVersions();
    }

    return { lotsUtilises: result.lotsUtilises, reliquat: result.reliquat };
};

// --- Livraison d'une commande (v13.0) ---
// Les lots sont pré-remplis selon la règle d'attribution : DLV la plus proche
// d'abord, parmi les lots vendables aujourd'hui, assez longs pour le client et non
// prévus pour d'autres commandes (planAttributionCommandes). Tout reste modifiable.
// Livraison partielle : ce qui manque devient un reliquat « en attente ». Bouteilles
// en plus (menus ⋯) : sur une ligne ou un article hors commande, facturées ou offertes.
let livraisonState = null;

// Lots vendables aujourd'hui pour un arôme × format (normalisés), DLV la plus
// proche d'abord, avec la part prévue pour d'autres commandes
const livraisonLotsPour = (key, minJours, autresParLot, today) => {
    const limiteMin = limiteVenteClient(today, minJours);
    return lotsAvecBlocages(DB.get('lots'))
        .filter(l => stockCellKey(l.arome, l.format) === key && Number(l.quantite) > 0 && isLotSellable(l, today))
        .sort(stockFefo)
        .map(lot => {
            const autres = autresParLot.get(lot.id) || [];
            const reserveAutres = autres.reduce((s, r) => s + r.quantite, 0);
            return {
                lot,
                max: Number(lot.quantite),
                libre: Math.max(0, Number(lot.quantite) - reserveAutres),
                autres,
                tropCourt: minJours > 0 && stockSaleLimit(lot) < limiteMin
            };
        });
};

// Répartit `cible` bouteilles sur les lots d'une ligne, DLV la plus proche
// d'abord, sans toucher aux bouteilles prévues pour d'autres commandes
const remplirLigneLivraison = (ligne, cible) => {
    let reste = Math.max(0, cible);
    ligne.lots.forEach(l => {
        const pris = l.tropCourt ? 0 : Math.min(l.libre, reste);
        ligne.qte[l.lot.id] = pris;
        reste -= pris;
    });
};

const livraisonTotalLigne = (ligne) => ligne.lots.reduce((s, l) => s + (ligne.qte[l.lot.id] || 0), 0);

// État d'une ligne : alloué, livré au titre de la commande, en plus, reliquat
const livraisonEtatLigne = (ligne) => {
    const alloue = livraisonTotalLigne(ligne);
    const base = Math.min(alloue, ligne.commande);
    const enPlus = Math.max(0, alloue - ligne.commande);
    return { alloue, base, enPlus, reliquat: ligne.commande - base, depasse: enPlus > 0 && !ligne.enPlusOuvert };
};

const livraisonStatutLigneHtml = (ligne) => {
    const e = livraisonEtatLigne(ligne);
    if (e.depasse) return `<span class="liv-statut is-danger">${e.alloue} / ${ligne.commande} · dépasse la commande</span>`;
    if (ligne.horsCommande) return `<span class="liv-statut is-plus">${e.enPlus} en plus</span>`;
    if (e.enPlus > 0) return `<span class="liv-statut is-plus">${e.alloue} / ${ligne.commande} · ${e.enPlus} en plus</span>`;
    if (e.reliquat > 0) return `<span class="liv-statut is-warning">${e.alloue} / ${ligne.commande} · ${e.reliquat} en reliquat</span>`;
    return `<span class="liv-statut is-ok">${e.alloue} / ${ligne.commande} ✓</span>`;
};

const livraisonLigneHtml = (ligne) => {
    const e = livraisonEtatLigne(ligne);
    const today = dateOnly(new Date()).getTime();
    const jours = (lot) => {
        const t = stockSaleLimit(lot);
        return Number.isFinite(t) ? Math.round((t - today) / 86400000) : null;
    };
    const lotsHtml = ligne.lots.map(l => {
        const j = jours(l.lot);
        const dlv = l.lot.dlv || l.lot.dlc;
        const info = `${twinFmtInt(l.max)} bt${dlv ? ` · DLV ${formatDate(dlv)}` : ''}${j !== null ? ` (${j} j)` : ''}`;
        if (l.tropCourt) {
            return `<li class="liv-lot is-off">
                <span class="liv-lot-num">#${escapeHtml(formatLotNumero(getLotNumero(l.lot)))}</span>
                <span class="liv-lot-info">${escapeHtml(info)} · trop court pour ce client (min ${livraisonState.minJours} j)</span>
            </li>`;
        }
        const autres = l.autres.length
            ? `<span class="liv-lot-autres">prévu pour ${l.autres.map(r => `#${escapeHtml(getCommandeNumero(r.commande))} (${r.quantite} bt, ${escapeHtml(stockLivraisonLabel(r.commande.dateLivraison))})`).join(', ')}</span>`
            : '';
        return `<li class="liv-lot">
            <span class="liv-lot-num">#${escapeHtml(formatLotNumero(getLotNumero(l.lot)))}</span>
            <span class="liv-lot-info">${escapeHtml(info)}${autres}</span>
            <input type="number" class="liv-lot-qte" min="0" max="${safeNumAttr(l.max)}" step="1" inputmode="numeric"
                   value="${safeNumAttr(ligne.qte[l.lot.id] || 0)}" data-ligne="${escapeHtml(ligne.id)}" data-lot="${escapeHtml(l.lot.id)}"
                   aria-label="${escapeHtml(`Bouteilles du lot ${formatLotNumero(getLotNumero(l.lot))}`)}" oninput="majLivraisonQte(this)">
        </li>`;
    }).join('');
    const enPlusHtml = (ligne.enPlusOuvert || ligne.horsCommande) ? `
        <div class="liv-en-plus">
            <label for="livPlus-${escapeHtml(ligne.id)}">${ligne.horsCommande ? 'Bouteilles livrées' : 'Bouteilles en plus'}</label>
            <input type="number" id="livPlus-${escapeHtml(ligne.id)}" min="0" step="1" inputmode="numeric" value="${e.enPlus || ''}"
                   data-ligne="${escapeHtml(ligne.id)}" oninput="majLivraisonEnPlus(this)">
            <label class="liv-offert"><input type="checkbox" ${ligne.offert ? 'checked' : ''} data-ligne="${escapeHtml(ligne.id)}" onchange="majLivraisonOffert(this)"> offertes</label>
        </div>` : '';
    const menu = ligne.horsCommande
        ? rowMenuHtml(`${ligne.aromeNom} ${ligne.formatNom}`, `<button type="button" class="is-danger" data-click="livraison-retirer-ligne" data-ligne="${escapeHtml(ligne.id)}">Retirer cet article</button>`)
        : (ligne.enPlusOuvert ? '' : rowMenuHtml(`${ligne.aromeNom} ${ligne.formatNom}`, `<button type="button" data-click="livraison-en-plus" data-ligne="${escapeHtml(ligne.id)}">Ajouter des bouteilles en plus</button>`));
    return `<section class="liv-ligne" data-ligne="${escapeHtml(ligne.id)}">
        <div class="liv-ligne-head">
            <span class="liv-ligne-nom">${escapeHtml(`${ligne.aromeNom} ${ligne.formatNom}`)}${ligne.horsCommande ? ' <span class="stock-tag">hors commande</span>' : ''}</span>
            <span class="liv-ligne-statut" id="livStatut-${escapeHtml(ligne.id)}">${livraisonStatutLigneHtml(ligne)}</span>
            ${menu}
        </div>
        ${ligne.lots.length ? `<ul class="liv-lots">${lotsHtml}</ul>` : '<p class="liv-vide">Aucun lot vendable pour cet article.</p>'}
        ${enPlusHtml}
    </section>`;
};

// Pied de fenêtre : récapitulatif et libellé du bouton
const majPiedLivraison = () => {
    if (!livraisonState) return;
    let alloue = 0, reliquat = 0, enPlus = 0, offertes = 0, depasse = false;
    livraisonState.lignes.forEach(l => {
        const e = livraisonEtatLigne(l);
        alloue += e.alloue;
        reliquat += e.reliquat;
        enPlus += e.enPlus;
        if (l.offert) offertes += e.enPlus;
        depasse = depasse || e.depasse;
    });
    const recap = document.getElementById('livRecap');
    if (recap) {
        recap.textContent = [
            `${alloue} bt à livrer`,
            enPlus ? `dont ${enPlus} en plus${offertes ? ` (${offertes} offerte${offertes > 1 ? 's' : ''})` : ''}` : '',
            reliquat ? `reliquat de ${reliquat} bt` : ''
        ].filter(Boolean).join(' · ');
    }
    const note = document.getElementById('livReliquatNote');
    if (note) {
        note.hidden = !(reliquat > 0 && alloue > 0);
        note.textContent = `Il manque ${reliquat} bt : les bouteilles prêtes partent maintenant et un reliquat ${livraisonState.reliquatNumero} de ${reliquat} bt reste « en attente » (même client, même date).`;
    }
    const btn = document.getElementById('confirm-livraison-btn');
    if (btn && !btn.disabled) btn.textContent = depasse ? 'Livrer' : reliquat > 0 && alloue > 0 ? `Livrer ${alloue} bt · reliquat de ${reliquat}` : `Livrer ${alloue} bt`;
};

const majLigneLivraisonDom = (ligne, { valeursLots = true, champEnPlus = true } = {}) => {
    const statut = document.getElementById(`livStatut-${ligne.id}`);
    if (statut) statut.innerHTML = livraisonStatutLigneHtml(ligne);
    if (valeursLots) {
        document.querySelectorAll(`.liv-lot-qte[data-ligne="${ligne.id}"]`).forEach(inp => {
            inp.value = ligne.qte[inp.dataset.lot] || 0;
        });
    }
    if (champEnPlus) {
        const plus = document.getElementById(`livPlus-${ligne.id}`);
        if (plus) plus.value = livraisonEtatLigne(ligne).enPlus || '';
    }
    majPiedLivraison();
};

const livraisonLigne = (id) => livraisonState?.lignes.find(l => l.id === id);

const majLivraisonQte = (input) => {
    const ligne = livraisonLigne(input.dataset.ligne);
    if (!ligne) return;
    const v = parseInt(input.value, 10);
    ligne.qte[input.dataset.lot] = Number.isFinite(v) && v > 0 ? v : 0;
    majLigneLivraisonDom(ligne, { valeursLots: false });
};

const majLivraisonEnPlus = (input) => {
    const ligne = livraisonLigne(input.dataset.ligne);
    if (!ligne) return;
    const n = Math.max(0, parseInt(input.value, 10) || 0);
    remplirLigneLivraison(ligne, ligne.commande + n);
    majLigneLivraisonDom(ligne, { champEnPlus: false });
};

const majLivraisonOffert = (input) => {
    const ligne = livraisonLigne(input.dataset.ligne);
    if (!ligne) return;
    ligne.offert = input.checked;
    majPiedLivraison();
};

const rerenderLigneLivraison = (ligne) => {
    const el = document.querySelector(`.liv-ligne[data-ligne="${ligne.id}"]`);
    if (el) el.outerHTML = livraisonLigneHtml(ligne);
    majPiedLivraison();
};

const ouvrirEnPlusLivraison = (id) => {
    const ligne = livraisonLigne(id);
    if (!ligne) return;
    ligne.enPlusOuvert = true;
    rerenderLigneLivraison(ligne);
    document.getElementById(`livPlus-${ligne.id}`)?.focus();
};

// Articles hors commande proposables : arôme × format avec des bouteilles libres
// (vendables aujourd'hui, assez longues pour le client), absents des lignes
const livraisonArticlesHorsCommande = () => {
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const today = dateOnly(new Date());
    const dejaLa = new Set(livraisonState.lignes.map(l => l.key));
    const parCle = new Map();
    aromes.forEach(a => formats.forEach(f => {
        const key = stockCellKey(a.nom, f.nom);
        if (dejaLa.has(key) || parCle.has(key)) return;
        const lots = livraisonLotsPour(key, livraisonState.minJours, livraisonState.autresParLot, today).filter(l => !l.tropCourt);
        const libre = lots.reduce((s, l) => s + l.libre, 0);
        if (libre > 0) parCle.set(key, { key, arome: a, format: f, libre });
    }));
    return [...parCle.values()].sort((x, y) => `${x.arome.nom} ${x.format.nom}`.localeCompare(`${y.arome.nom} ${y.format.nom}`, 'fr'));
};

const montrerHorsCommandeLivraison = () => {
    const bloc = document.getElementById('livHorsCommande');
    if (!bloc || !livraisonState) return;
    const options = livraisonArticlesHorsCommande();
    bloc.hidden = false;
    bloc.innerHTML = options.length === 0
        ? '<p class="liv-vide">Aucun autre article n\'a de bouteilles libres.</p>'
        : `<label for="livHorsSelect">Article hors commande</label>
           <div class="liv-hors-row">
               <select id="livHorsSelect">${options.map(o => `<option value="${escapeHtml(o.key)}">${escapeHtml(`${o.arome.nom} ${o.format.nom} — ${o.libre} bt libres`)}</option>`).join('')}</select>
               <button type="button" class="btn btn-secondary" data-click="livraison-hors-commande-ajouter">Ajouter</button>
           </div>`;
    document.getElementById('livHorsSelect')?.focus();
};

const ajouterHorsCommandeLivraison = () => {
    const key = document.getElementById('livHorsSelect')?.value;
    const choix = livraisonArticlesHorsCommande().find(o => o.key === key);
    if (!choix) return;
    const ligne = {
        id: `h${Date.now()}`,
        key,
        aromeId: choix.arome.id,
        formatId: choix.format.id,
        aromeNom: choix.arome.nom,
        formatNom: choix.format.nom,
        contenanceCl: choix.format.contenanceCl,
        commande: 0,
        horsCommande: true,
        enPlusOuvert: true,
        offert: false,
        lots: livraisonLotsPour(key, livraisonState.minJours, livraisonState.autresParLot, dateOnly(new Date())),
        qte: {}
    };
    livraisonState.lignes.push(ligne);
    const bloc = document.getElementById('livHorsCommande');
    if (bloc) {
        bloc.hidden = true;
        bloc.innerHTML = '';
    }
    document.getElementById('livLignes')?.insertAdjacentHTML('beforeend', livraisonLigneHtml(ligne));
    majPiedLivraison();
    document.getElementById(`livPlus-${ligne.id}`)?.focus();
};

const retirerLigneLivraison = (id) => {
    if (!livraisonState) return;
    livraisonState.lignes = livraisonState.lignes.filter(l => l.id !== id || !l.horsCommande);
    document.querySelector(`.liv-ligne[data-ligne="${id}"]`)?.remove();
    majPiedLivraison();
};

// Numéro du reliquat : « 00048-2 », puis « -3 »… (parseInt l'ignore pour la
// numérotation des commandes)
const prochainNumeroReliquat = (numero) => {
    const base = String(numero || '').split('-')[0];
    let max = 1;
    (DB.get('commandes') || []).forEach(c => {
        const [b, suffixe] = String(c.numero || '').split('-');
        if (b === base && /^\d+$/.test(suffixe || '')) max = Math.max(max, parseInt(suffixe, 10));
    });
    return `${base}-${max + 1}`;
};

const showLivraisonBouteillesModal = (commandeId) => {
    const commandes = DB.get('commandes') || [];
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const clients = DB.get('clients') || [];

    const cmd = commandes.find(c => c.id === commandeId);
    if (!cmd) {
        showToast('Commande non trouvée', 'error');
        return;
    }
    if (cmd.statut !== 'produite') {
        showToast('Seule une commande produite peut être livrée', 'error');
        return;
    }

    const client = clients.find(cl => cl.id === cmd.clientId);
    const clientName = client ? getClientLabel(client) : 'Client inconnu';
    const minJours = clientDureeVieMin(client);
    const today = dateOnly(new Date());

    // Bouteilles prévues pour les AUTRES commandes (règle d'attribution commune)
    const { parLot } = planAttributionCommandes(today);
    const autresParLot = new Map();
    parLot.forEach((liste, lotId) => {
        const autres = liste.filter(r => r.commande.id !== commandeId);
        if (autres.length) autresParLot.set(lotId, autres);
    });

    // Une ligne par arôme × format commandé (quantités cumulées)
    const parCle = new Map();
    getItems(cmd).forEach(item => {
        if (item.enPlus) return;
        const itemKey = `${item.aromeId}|${item.formatId}`;
        const arome = aromes.find(a => a.id === item.aromeId);
        const format = resolveCommandeFormat(item, formats)?.format;
        if (!parCle.has(itemKey)) {
            parCle.set(itemKey, {
                id: `l${parCle.size}`,
                aromeId: item.aromeId,
                formatId: item.formatId,
                aromeNom: arome?.nom || '?',
                formatNom: format?.nom || '?',
                contenanceCl: format?.contenanceCl,
                key: stockCellKey(arome?.nom || '', format?.nom || ''),
                commande: 0,
                horsCommande: false,
                enPlusOuvert: false,
                offert: false,
                lots: [],
                qte: {}
            });
        }
        parCle.get(itemKey).commande += Number(item.quantite) || 0;
    });
    const lignes = [...parCle.values()];
    lignes.forEach(l => {
        l.lots = livraisonLotsPour(l.key, minJours, autresParLot, today);
        remplirLigneLivraison(l, l.commande);
    });

    livraisonState = { commandeId, commandeAttendue: cmd, clientAttendu: client, minJours, autresParLot, lignes, reliquatNumero: `#${prochainNumeroReliquat(getCommandeNumero(cmd))}` };

    modal.show(`Livrer #${getCommandeNumero(cmd)} · ${clientName}`, `
        <div class="liv-modal">
            <p class="text-muted liv-intro">Livraison prévue ${escapeHtml(formatDate(cmd.dateLivraison))}${minJours ? ` · durée de vie minimale du client : ${minJours} j` : ''}</p>
            <div id="livLignes">${lignes.map(livraisonLigneHtml).join('')}</div>
            <div id="livHorsCommande" class="liv-hors" hidden></div>
            <p id="livReliquatNote" class="trace-alert" hidden></p>
        </div>
    `, `
        ${rowMenuHtml('livraison', '<button type="button" data-click="livraison-hors-commande">Ajouter un article hors commande</button>')}
        <span id="livRecap" class="liv-recap"></span>
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-success" id="confirm-livraison-btn" data-click="livraison-confirmer">Livrer</button>
    `, 'large');
    majPiedLivraison();
};

const confirmerLivraison = async () => {
    const state = livraisonState;
    if (!state) return;
    const btn = document.getElementById('confirm-livraison-btn');
    if (btn?.disabled) return;

    const allocations = [];
    const extras = [];
    let total = 0;
    let partielle = false;
    for (const ligne of state.lignes) {
        const e = livraisonEtatLigne(ligne);
        if (e.depasse) {
            showToast(`${ligne.aromeNom} ${ligne.formatNom} : ${e.alloue} bt pour ${ligne.commande} commandées. Pour livrer plus, passez par ⋯ → « Ajouter des bouteilles en plus ».`, 'error');
            return;
        }
        for (const l of ligne.lots) {
            const q = ligne.qte[l.lot.id] || 0;
            if (!q) continue;
            if (!Number.isInteger(q) || q < 0 || q > l.max || l.tropCourt) {
                showToast(`Quantité invalide sur le lot #${formatLotNumero(getLotNumero(l.lot))}`, 'error');
                return;
            }
            allocations.push({
                lotId: l.lot.id,
                quantite: q,
                itemKey: `${ligne.aromeId}|${ligne.formatId}`,
                expectedArome: ligne.aromeNom,
                expectedFormat: ligne.formatNom,
                expectedCl: ligne.contenanceCl,
                lotAttendu: l.lot
            });
        }
        if (e.enPlus > 0) extras.push({ aromeId: ligne.aromeId, formatId: ligne.formatId, quantite: e.enPlus, offert: !!ligne.offert });
        if (e.reliquat > 0) partielle = true;
        total += e.alloue;
    }
    if (total === 0) {
        showToast('Aucune bouteille à livrer : saisissez au moins une quantité', 'error');
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Livraison en cours…';
    }
    try {
        const session = _appSessionGen;
        const { commandeAttendue, clientAttendu } = state;
        const options = { extras, partielle, commandeAttendue, clientAttendu };
        if (partielle) {
            options.reliquatId = generateId();
            options.reliquatNumero = prochainNumeroReliquat(getCommandeNumero(commandeAttendue));
        }
        // UNE transaction Firestore multi-documents atomique
        const resultat = await deliverCommandeTransaction(state.commandeId, allocations, options);
        if (session !== _appSessionGen || livraisonState !== state) return;
        livraisonState = null;
        modal.hide();
        showToast(`Commande livrée : ${total} bt, stock déduit`);
        if (resultat?.reliquat) {
            showToast(`Reliquat #${resultat.reliquat.numero} créé : ${getItems(resultat.reliquat).reduce((s, i) => s + (Number(i.quantite) || 0), 0)} bt en attente`, 'warning');
        }
        renderCurrentView();
        confirmDialog('Générer un bulletin de livraison maintenant ?').then(ok => {
            if (!ok) return;
            prepareCommandeBLExport(state.commandeId);
        });
    } catch (e) {
        console.error('Échec de la transaction de livraison :', e);
        const isNetworkError = e && (
            e.code === 'unavailable' ||
            e.code === 'deadline-exceeded' ||
            /firestore.*(network|unavailable|timeout)/i.test(e.message || '') ||
            /ERR_NETWORK|ERR_CONNECTION|fetch/i.test(e.message || '')
        );
        const isAuthError = e && (e.code === 'permission-denied' || e.code === 'unauthenticated');
        const isConcurrencyError = e && (e.code === 'aborted' || e.code === 'failed-precondition');
        if (isAuthError) {
            showToast('Session expirée ou refusée par le serveur. Reconnectez-vous puis réessayez la livraison. Aucun stock n\'a été déduit.', 'error');
        } else if (isConcurrencyError) {
            showToast('La commande ou les lots ont été modifiés sur un autre appareil. Rechargez la page et réessayez. Aucun stock n\'a été déduit.', 'error');
        } else if (isNetworkError) {
            showToast('Connexion interrompue. Synchronisez puis vérifiez le statut de la commande avant de réessayer.', 'error');
        } else {
            showToast(e.message || 'Erreur lors de la livraison. Aucune modification effectuée.', 'error');
        }
        if (btn) {
            btn.disabled = false;
            majPiedLivraison();
        }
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
            ? { label: 'Livrée', date: commande.dateLivraisonEffective ? formatJourTrace(commande.dateLivraisonEffective) : formatDate(commande.dateLivraison), rel: commande.numeroBL ? `BL ${commande.numeroBL}` : '' }
            : { label: 'Livraison prévue', date: commande.dateLivraison ? formatDate(commande.dateLivraison) : 'sans date', rel: livraisonRel, retard: jours !== null && jours < 0 }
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
    return { cout: items.length && !manquants.size ? total : null, manquants: [...manquants] };
};

const bilanMatiereCommandeHtml = (commande, montant, ouverte, aromes, formats) => {
    const items = getItems(commande);
    const lots = commande.lotsUtilises || [];
    const quantite = items.reduce((s, item) => s + Number(item.quantite), 0);
    const complet = lots.length > 0 && lots.reduce((s, lot) => s + Number(lot.quantite), 0) === quantite
        && lots.every(lot => Number(lot.quantite) > 0 && estMontantConnu(lot.coutMatiereUnitaire));
    const { cout, manquants } = ouverte ? estimerCoutCommande(items, aromes, formats) : {
        cout: complet ? lots.reduce((s, lot) => s + lot.quantite * lot.coutMatiereUnitaire, 0) : null,
        manquants: []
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

    // Couverture prévisionnelle par le stock (règle d'attribution v13.0), par ligne
    const couverture = new Map();
    if (ouverte) {
        const prevu = planAttributionCommandes().plan.get(id);
        const itemsPlan = prevu ? getItems(prevu.commande) : [];
        (prevu?.lignes || []).forEach(l => couverture.set(itemsPlan.indexOf(l.item), l));
    }
    const couvertureHtml = (idx) => {
        const l = couverture.get(idx);
        if (!l) return '';
        if (l.manque <= 0) return '<span class="cmd-line-cover is-ok">✓ Couvert par le stock</span>';
        const enStock = l.demande - l.manque;
        const texte = commande.statut === 'produite'
            ? `Stock insuffisant : manque ${twinFmtInt(l.manque)} bt`
            : `${enStock > 0 ? `${twinFmtInt(enStock)} bt en stock · ` : ''}${twinFmtInt(l.manque)} bt à produire`;
        return `<span class="cmd-line-cover${commande.statut === 'produite' ? ' is-danger' : ' is-todo'}">${escapeHtml(texte)}</span>`;
    };

    const lignesHtml = items.map((item, idx) => {
        const arome = aromes.find(a => a.id === item.aromeId);
        const format = resolveCommandeFormat(item, formats)?.format;
        const prix = montant.items[idx];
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
                    ${couvertureHtml(idx)}
                </div>
                <span class="cmd-line-qty">${item.enPlus ? '+' : ''}${escapeHtml(twinFmtInt(item.quantite))} bt</span>
                ${prixHtml ? `<div class="cmd-line-amount">${prixHtml}</div>` : ''}
            </li>`;
    }).join('');

    const totalBt = items.filter(i => !i.enPlus).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const enPlusBt = items.filter(i => i.enPlus).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const nbAromes = new Set(items.map(i => i.aromeId)).size;

    // Livraison partielle : liens entre la commande livrée et son reliquat
    const lienCommande = (cid, libelle) => {
        const c = commandes.find(x => x.id === cid);
        return c ? `<p class="trace-note cmd-link-note">${escapeHtml(libelle)} <button type="button" class="trace-journey-link" data-click="show-commande-details" data-id="${escapeHtml(c.id)}">#${escapeHtml(getCommandeNumero(c))}</button> (${escapeHtml(getCommandeStatutLabel(c.statut).toLowerCase())})</p>` : '';
    };

    const lotsHtml = (commande.lotsUtilises || []).length === 0 ? '' : `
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
        </section>`;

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

    const btn = (cls, action, label) => `<button class="btn ${cls}" data-click="${action}" data-id="${escapeHtml(id)}">${label}</button>`;
    const annuler = `<button class="btn btn-ghost btn-ghost-danger modal-footer-start" data-click="confirm-annuler-commande" data-id="${escapeHtml(id)}">Annuler la commande</button>`;
    const fermer = '<button class="btn btn-secondary" onclick="modal.hide()">Fermer</button>';
    let actionsHtml = fermer;
    if (commande.statut === 'en_attente') {
        actionsHtml = annuler + btn('btn-secondary', 'duplicate-commande', 'Dupliquer') + btn('btn-secondary', 'edit-commande', 'Modifier')
            + btn('btn-success', 'marquer-commande-produite', 'Marquer produite');
    } else if (commande.statut === 'produite') {
        actionsHtml = annuler + btn('btn-secondary', 'duplicate-commande', 'Dupliquer') + btn('btn-secondary', 'edit-commande', 'Modifier')
            + btn('btn-success', 'livrer-commande', 'Livrer');
    } else if (commande.statut === 'livrée') {
        actionsHtml = btn('btn-ghost modal-footer-start', 'restaurer-commande', 'Restaurer') + btn('btn-secondary', 'duplicate-commande', 'Dupliquer')
            + fermer + btn('btn-primary', 'commande-bl', 'Bulletin de livraison');
    } else if (commande.statut === 'annulee') {
        actionsHtml = fermer + btn('btn-primary', 'restaurer-commande', 'Restaurer');
    }
    modal.show(`Commande #${getCommandeNumero(commande)}`, modalBody, actionsHtml);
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
            <button type="button" class="btn btn-secondary" onclick="exportArchivesExcel()">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Exporter Excel
            </button>`)}
        <div class="card">

            <div class="filters">
                <select id="filterArchiveYear" onchange="DB.setFilter('archive_year', this.value); renderArchives()">
                    <option value="">Toutes les années</option>
                    ${years.map(y => `<option value="${y}" ${savedFilterYear === y ? 'selected' : ''}>${y}</option>`).join('')}
                </select>
                <select id="filterArchiveClient" onchange="DB.setFilter('archive_client', this.value); renderArchives()">
                    <option value="">Tous les clients</option>
                    ${clients.filter(c => c.actif).map(c => `<option value="${escapeHtml(c.id)}" ${savedFilterClient === c.id ? 'selected' : ''}>${escapeHtml(c.societe || c.nom)}</option>`).join('')}
                </select>
                <select id="filterArchiveStatut" onchange="DB.setFilter('archive_statut', this.value); renderArchives()">
                    <option value="">Tous les statuts</option>
                    <option value="livrée" ${savedFilterStatut === 'livrée' ? 'selected' : ''}>Livrées</option>
                    <option value="annulee" ${savedFilterStatut === 'annulee' ? 'selected' : ''}>Annulées</option>
                </select>
            </div>

            <div class="table-container" id="archivesTableContainer">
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
                                        <td>${formatDate(cmd.dateLivraison)}</td>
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
