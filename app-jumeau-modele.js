// =============================================================================
// Jumeau numérique 3D (v12.0) — TWIN-3D
// L'atelier ThéCol reconstruit en 3D à partir des données synchronisées :
// cuves (besoins de production), entrepôt (lots par arôme × format), quai
// d'expédition (commandes actives), magasin (consommables) et équipe
// (pointages du jour). Three.js est embarqué dans vendor/three/ et chargé à la
// demande via import() : aucun coût pour les autres pages, fonctionne hors ligne.
// =============================================================================

const TWIN_ZONES = [
    { id: 'production', label: 'Production', key: '1', bounds: [-11.6, -7.6, -2.0, -1.3], token: '--primary' },
    { id: 'stock', label: 'Entrepôt', key: '2', bounds: [2.0, -7.6, 11.6, -1.3], token: '--info' },
    { id: 'expedition', label: 'Expédition', key: '3', bounds: [2.0, 1.7, 11.6, 7.6], token: '--warning' },
    { id: 'magasin', label: 'Consommables', key: '4', bounds: [-11.6, 1.7, -2.0, 7.6], token: '--warning-dark' },
    { id: 'equipe', label: 'Équipe', key: '5', bounds: [-1.5, 1.7, 1.5, 7.6], token: '--success' }
];
const TWIN_VIEW_OVERVIEW = { target: [0.2, -0.6, 0.2], pos: [2.6, 23.5, 19.5] };
const TWIN_STAFF_COLORS = ['#5D7B3E', '#2E72B8', '#B9770E', '#8E44AD', '#C0392B', '#16A085', '#D35400', '#34495E'];

const twinClamp = (v, min, max) => Math.min(max, Math.max(min, v));
const twinFmtInt = (n) => Math.round(Number(n) || 0).toLocaleString('fr-CH');
const twinFmtLitres = (l) => `${(Math.round((Number(l) || 0) * 10) / 10).toLocaleString('fr-CH')} L`;
const twinFmtDuration = (minutes) => {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
};
const twinDaysUntil = (dateStr) => {
    if (!dateStr || !isValidDateOnly(dateStr)) return null;
    return Math.round((dateOnly(dateStr).getTime() - dateOnly(new Date()).getTime()) / 86400000);
};
const twinRelativeDay = (days) => {
    if (days === null) return 'sans date';
    if (days === 0) return "aujourd'hui";
    if (days === 1) return 'demain';
    if (days === -1) return 'hier';
    return days > 0 ? `dans ${days} j` : `en retard de ${-days} j`;
};
// Caisse IFCO 60 × 40 cm : 50 bouteilles de 25 cl, 40 de 50 cl ou 16 de 1 L
const twinCrateSize = (contenanceCl) => (contenanceCl <= 30 ? 50 : contenanceCl <= 60 ? 40 : 16);

// --- Modèle : projection des tables métier vers les objets de l'atelier ---
// buildTwinModel assemble les zones ci-dessous ; chacune lit les tables déjà
// chargées (contexte `t`) et ne modifie rien.

// Noms d'arômes et de formats affichés, indexés par nom normalisé (arômes actifs,
// formats par contenance croissante, puis ceux des lots)
const twinNoms = (aromes, formats) => {
    const aromeNames = new Map();
    const formatNames = new Map();
    aromes.filter(a => a.actif !== false).forEach(a => twinAjouterNom(aromeNames, a.nom));
    [...formats]
        .sort((a, b) => (Number(a.contenanceCl) || 0) - (Number(b.contenanceCl) || 0))
        .forEach(f => twinAjouterNom(formatNames, f.nom));
    return { aromeNames, formatNames };
};
const twinAjouterNom = (map, nom) => {
    const k = normalizeName(nom);
    if (k && !map.has(k)) map.set(k, nom);
};

// Entrepôt : une pile par arôme × format en stock (l'entrepôt ne montre que ce
// qui est en stock ; ce qui manque pour les commandes se lit en Production)
const twinModeleStock = (t) => {
    const { lots, formats, aromeNames, formatNames, now } = t;
    // Demande des commandes actives : la règle d'attribution commune (commandes
    // « produites » d'abord, puis par date de livraison, durée de vie client),
    // comme la page Stock et le plan de production
    const demand = new Map();
    t.attribution.plan.forEach(({ lignes }) => lignes.forEach(l => {
        const key = `${normalizeName(l.arome.nom)}|${normalizeName(l.format.nom)}`;
        demand.set(key, (demand.get(key) || 0) + l.demande);
    }));

    const groups = new Map();
    lots.forEach(lot => {
        if ((Number(lot.quantite) || 0) <= 0) return;
        twinAjouterNom(aromeNames, lot.arome);
        twinAjouterNom(formatNames, lot.format);
        const key = `${normalizeName(lot.arome)}|${normalizeName(lot.format)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(lot);
    });

    const slotKeys = new Set(groups.keys());
    const slotList = [...slotKeys];
    const rowKeys = [...aromeNames.keys()].filter(ak => slotList.some(k => k.startsWith(`${ak}|`)));
    const colKeys = [...formatNames.keys()].filter(fk => slotList.some(k => k.endsWith(`|${fk}`)));

    const stacks = [];
    rowKeys.forEach((ak, row) => colKeys.forEach((fk, col) => {
        const key = `${ak}|${fk}`;
        if (!slotKeys.has(key)) return;
        const arome = aromeNames.get(ak);
        const format = formatNames.get(fk);
        const contenanceCl = resolveFormatContenance(format, formats);
        const lotsInfo = (groups.get(key) || [])
            .slice()
            .sort((a, b) => String(a.dlv || a.dlc || '').localeCompare(String(b.dlv || b.dlc || '')))
            .map(lot => ({
                id: lot.id,
                numero: getLotNumero(lot),
                quantite: Number(lot.quantite) || 0,
                dlv: lot.dlv || '',
                dlc: lot.dlc || '',
                dateProduction: lot.dateProduction || '',
                status: getLotStatus(lot, now),
                bloque: !!lot.bloque,
                sellable: isLotSellable(lot, now)
            }));
        const total = lotsInfo.reduce((s, l) => s + l.quantite, 0);
        const sellable = lotsInfo.filter(l => l.sellable).reduce((s, l) => s + l.quantite, 0);
        const expired = lotsInfo.filter(l => l.status === 'expired').length;
        const invendable = lotsInfo.filter(l => l.status === 'invendable').length;
        const warning = lotsInfo.filter(l => l.status === 'warning').length;
        const demande = demand.get(key) || 0;
        stacks.push({
            id: `stack:${key}`, zone: 'stock', kind: 'stack', row, col,
            arome, format, couleur: t.aromeColor(arome), contenanceCl, crateSize: twinCrateSize(contenanceCl),
            total, sellable, demande, expired, invendable, warning, lots: lotsInfo,
            status: expired ? 'expired' : invendable ? 'invendable' : warning ? 'warning' : 'ok',
            label: `${arome} · ${format}`,
            sub: `${twinFmtInt(sellable)} bt vendables`
        });
    }));
    return { stacks, grid: { rows: rowKeys.map(k => aromeNames.get(k)), cols: colKeys.map(k => formatNames.get(k)) } };
};

// Production : plan de production commun (page Production) — brassins par
// échéance, récipients placés sur les postes de l'atelier fournée après fournée ;
// la 1re fournée occupe l'atelier, les suivantes sont « en attente »
const twinModeleProduction = (t) => {
    const { aromeColor } = t;
    const plan = buildProductionPlan({ referenceDate: t.now, attribution: t.attribution });
    const productionAromes = plan.brassins.map(b => {
        const couleur = aromeColor(b.aromeNom);
        return {
            arome: b.aromeNom, couleur, litres: Math.round(b.litres * 10) / 10, hasRecette: !!b.recette,
            besoins: b.besoins.map(x => ({ format: x.formatNom, bouteilles: x.aProduire, litres: x.aProduire * x.contenanceCl / 100 })),
            bouteilles: b.bouteilles,
            urgency: b.echeance ?? 9999,
            recipients: b.recipients.map(r => ({
                ...r, arome: b.aromeNom, couleur, hasRecette: !!b.recette,
                poste: r.fournee === 1 ? r.poste : null
            }))
        };
    });
    const enAttente = productionAromes.flatMap(p => p.recipients.filter(r => r.fournee > 1));
    const premiere = plan.fournees[0] || atelierPostesVides();
    const twinRecipient = (r) => r && productionAromes.flatMap(p => p.recipients)
        .find(x => x.fournee === 1 && x.posteKind === r.posteKind && x.posteNumero === r.posteNumero);
    const equipementItem = (kind, numero, capacite, r) => ({
        id: `equip:${kind}-${numero}`, zone: 'production', kind, numero, capacite,
        arome: r?.arome || '', couleur: r?.couleur || '', litres: r?.litres || 0,
        fill: r ? twinClamp(r.litres / capacite, 0, 1) : 0,
        ingredients: r?.ingredients || [], hasRecette: r ? r.hasRecette : true,
        status: r ? 'planned' : 'idle',
        label: kind === 'cuve' ? `Cuve ${numero} · ${capacite} L` : `Casserole ${capacite} L · plaque ${numero}`,
        sub: r ? `${r.arome} · ${twinFmtLitres(r.litres)}` : (kind === 'cuve' ? 'Libre' : 'Plaque éteinte')
    });
    const equipement = [
        ...premiere.cuves.map(p => equipementItem('cuve', p.numero, p.capacite, twinRecipient(p.recipient))),
        ...premiere.casseroles.map(p => equipementItem('casserole', p.numero, p.capacite, twinRecipient(p.recipient)))
    ];
    const production = {
        aromes: productionAromes,
        enAttente,
        litres: Math.round(productionAromes.reduce((sum, p) => sum + p.litres, 0) * 10) / 10,
        bouteilles: productionAromes.reduce((sum, p) => sum + p.bouteilles, 0),
        postesOccupes: equipement.filter(e => e.status === 'planned').length
    };
    return { plan, productionAromes, enAttente, equipement, production };
};

// Expédition : commandes en attente ou produites, la plus proche d'abord
const twinModeleCommandes = ({ commandes, clients, aromes, formats }) => commandes
    .filter(c => c.statut === 'en_attente' || c.statut === 'produite')
    .map(cmd => {
        const client = clients.find(c => c.id === cmd.clientId);
        const days = twinDaysUntil(cmd.dateLivraison);
        const items = getItems(cmd).map(item => {
            const arome = aromes.find(a => a.id === item.aromeId);
            const format = resolveCommandeFormat(item, formats)?.format;
            return {
                arome: arome?.nom || '—',
                format: format?.nom || '—',
                contenanceCl: format ? (Number(format.contenanceCl) || resolveFormatContenance(format.nom, formats) || 50) : 50,
                quantite: Number(item.quantite) || 0,
                couleur: safeColor(arome?.couleur)
            };
        });
        const totalBt = items.reduce((s, i) => s + i.quantite, 0);
        const late = days !== null && days < 0;
        const urgent = !late && cmd.statut === 'en_attente' && days !== null && days <= 3;
        let montant;
        try { montant = getCommandeMontant(cmd, clients, formats); } catch (_) { montant = null; }
        const numero = getCommandeNumero(cmd);
        return {
            id: `order:${cmd.id}`, zone: 'expedition', kind: 'order', commandeId: cmd.id,
            numero, client: getClientLabel(client), statut: cmd.statut,
            dateLivraison: cmd.dateLivraison || '', days, late, urgent, totalBt, items, montant,
            status: late ? 'late' : urgent ? 'urgent' : cmd.statut === 'produite' ? 'ready' : 'waiting',
            label: `#${numero} · ${getClientLabel(client)}`,
            sub: `${twinFmtInt(totalBt)} bt · livraison ${twinRelativeDay(days)}`
        };
    })
    .sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));

// Réserve : consommables avec leur niveau par rapport au seuil d'alerte
const twinModeleConsommables = ({ inventaire }) => inventaire
    .filter(i => i.categorie === 'consommable')
    .sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr'))
    .map(i => {
        const quantite = Number(i.quantite) || 0;
        const seuil = Number(i.seuilAlerte) || 0;
        const state = seuil > 0
            ? (quantite <= seuil ? 'critical' : quantite <= seuil * 2 ? 'low' : 'ok')
            : (quantite <= 0 ? 'empty' : 'unknown');
        return {
            id: `bin:${i.id}`, zone: 'magasin', kind: 'bin', itemId: i.id,
            nom: i.nom || 'Article', quantite, unite: i.unite, seuil, state, bouteilleCl: Number(i.bouteilleCl) || 0,
            level: seuil > 0 ? twinClamp(quantite / (seuil * 4), 0.06, 1) : (quantite > 0 ? 0.55 : 0),
            label: i.nom || 'Article',
            sub: `${quantite} ${displayUnit(i.unite)}${seuil > 0 ? ` · seuil ${seuil}` : ''}`
        };
    });

// Équipe : employés actifs, présents si une plage est en cours aujourd'hui
const twinModeleEquipe = ({ employees, pointages, todayKey, now }) => employees.filter(e => e.actif).map((emp, index) => {
    const todays = pointages.filter(p => p.employeId === emp.id && p.date === todayKey);
    const open = findPointageEnCours(pointages, emp.id, todayKey);
    const minutes = todays.reduce((s, p) => s + pointageDuree(p, now), 0);
    const nom = `${emp.prenom || ''} ${emp.nom || ''}`.trim() || 'Employé';
    return {
        id: `staff:${emp.id}`, zone: 'equipe', kind: 'staff', employeId: emp.id, nom,
        initiales: nom.split(/\s+/).map(p => p[0] || '').join('').slice(0, 2).toUpperCase(),
        present: !!open, since: open?.heureDebut || '', minutes,
        couleur: TWIN_STAFF_COLORS[index % TWIN_STAFF_COLORS.length],
        status: open ? 'present' : 'absent',
        label: nom,
        sub: open ? `Présent depuis ${open.heureDebut}` : (minutes > 0 ? `Parti · ${twinFmtDuration(minutes)} aujourd'hui` : 'Absent')
    };
});

// Alertes de l'atelier, de la plus grave à la moins grave
const twinModeleAlertes = ({ orders, stacks, productionAromes, equipement, enAttente, plan, bins }) => {
    const alerts = [];
    orders.forEach(o => {
        if (o.late) alerts.push({ level: 'danger', id: o.id, title: `Commande #${o.numero} en retard`, text: `${o.client} · prévue le ${formatDate(o.dateLivraison)}` });
        else if (o.urgent) alerts.push({ level: 'warning', id: o.id, title: `Livraison ${twinRelativeDay(o.days)} · #${o.numero}`, text: `${o.client} · encore à produire` });
    });
    stacks.forEach(s => {
        if (s.expired) alerts.push({ level: 'danger', id: s.id, title: `${s.label} : ${s.expired} lot${s.expired > 1 ? 's' : ''} expiré${s.expired > 1 ? 's' : ''}`, text: 'À retirer ou corriger dans le stock' });
        else if (s.invendable) alerts.push({ level: 'danger', id: s.id, title: `${s.label} : ${s.invendable} lot${s.invendable > 1 ? 's' : ''} invendable${s.invendable > 1 ? 's' : ''}`, text: 'DLV dépassée : sortie (échantillon, casse, destruction) uniquement' });
        else if (s.warning) alerts.push({ level: 'info', id: s.id, title: `${s.label} : DLV proche`, text: `${s.warning} lot${s.warning > 1 ? 's' : ''} à écouler en priorité` });
    });
    productionAromes.forEach(p => {
        const poste = equipement.find(e => e.arome === p.arome) || equipement[0];
        if (!poste) return;
        alerts.push({ level: 'warning', id: poste.id, title: `${p.arome} : ${twinFmtLitres(p.litres)} à produire`, text: `${twinFmtInt(p.bouteilles)} bt manquantes · ${p.recipients.map(r => r.poste || `fournée ${r.fournee}`).join(', ')}` });
    });
    if (enAttente.length && equipement[0]) {
        alerts.push({ level: 'info', id: equipement[0].id, title: `${enAttente.length} contenant${enAttente.length > 1 ? 's' : ''} en attente`, text: `Capacité de l'atelier atteinte : ${plan.fournees.length} fournées prévues` });
    }
    bins.forEach(b => {
        if (b.state === 'critical') alerts.push({ level: 'danger', id: b.id, title: `${b.nom} sous le seuil`, text: `${b.quantite} ${displayUnit(b.unite)} (seuil ${b.seuil})` });
        else if (b.state === 'low') alerts.push({ level: 'warning', id: b.id, title: `${b.nom} bientôt épuisé`, text: `${b.quantite} ${displayUnit(b.unite)} (seuil ${b.seuil})` });
    });
    const levelOrder = { danger: 0, warning: 1, info: 2 };
    alerts.sort((a, b) => levelOrder[a.level] - levelOrder[b.level]);
    return alerts;
};

const twinModeleIndicateurs = ({ production, equipement, enAttente, stacks, orders, bins, staff }) => ({
    aProduireL: production.litres,
    aProduireBt: production.bouteilles,
    postesOccupes: production.postesOccupes,
    postesTotal: equipement.length,
    enAttente: enAttente.length,
    stockVendable: stacks.reduce((s, x) => s + x.sellable, 0),
    lotsExpires: stacks.reduce((s, x) => s + x.expired, 0),
    lotsInvendables: stacks.reduce((s, x) => s + x.invendable, 0),
    lotsWarning: stacks.reduce((s, x) => s + x.warning, 0),
    commandes: orders.length,
    urgentes: orders.filter(o => o.urgent).length,
    enRetard: orders.filter(o => o.late).length,
    pretes: orders.filter(o => o.statut === 'produite').length,
    consoCritiques: bins.filter(b => b.state === 'critical').length,
    consoBas: bins.filter(b => b.state === 'low').length,
    consoTotal: bins.length,
    presents: staff.filter(s => s.present).length,
    effectif: staff.length
});

const buildTwinModel = () => {
    const now = new Date();
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const findArome = (nom) => aromes.find(a => normalizeName(a.nom) === normalizeName(nom));
    const t = {
        now,
        todayKey: getLocalDateISOString(),
        lots: lotsAvecBlocages(DB.get('lots')),
        commandes: (DB.get('commandes') || []).filter(c => c.statut !== 'annulee' && c.statut !== 'livrée'),
        aromes, formats,
        clients: DB.get('clients') || [],
        inventaire: DB.get('inventaire') || [],
        employees: DB.get('employees') || [],
        pointages: DB.get('pointages') || [],
        aromeColor: (nom) => safeColor(findArome(nom)?.couleur || DEFAULT_COULEURS[String(nom || '').toLowerCase()]),
        attribution: planAttributionCommandes(now),
        ...twinNoms(aromes, formats)
    };
    const { stacks, grid } = twinModeleStock(t);
    const { plan, productionAromes, enAttente, equipement, production } = twinModeleProduction(t);
    const orders = twinModeleCommandes(t);
    const bins = twinModeleConsommables(t);
    const staff = twinModeleEquipe(t);
    const alerts = twinModeleAlertes({ orders, stacks, productionAromes, equipement, enAttente, plan, bins });
    const kpis = twinModeleIndicateurs({ production, equipement, enAttente, stacks, orders, bins, staff });
    const items = [...equipement, ...stacks, ...orders, ...bins, ...staff];
    return {
        builtAt: now, equipement, production, stacks, orders, bins, staff, alerts, kpis, items,
        byId: new Map(items.map(i => [i.id, i])),
        grid
    };
};
