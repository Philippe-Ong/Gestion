// =============================================================================
// Livraison d'une commande : transaction Firestore atomique (lots, commande,
// reliquat, BL) et fenêtre de livraison (lots proposés, en plus, offert, reliquat).
// =============================================================================

// --- Transaction atomique de livraison — multi-documents Firestore ---
// Exécute UNE transaction Firestone pour :
//  1. Lire la commande (exiger existence + statut « produite »)
//  2. Lire chaque lot alloué (exiger stock, DLC, arome/format)
//  3. Écrire commande → « livrée » avec lotsUtilises
//  4. Mettre à jour ou supprimer les lots
//  5. Retirer les étiquettes de l'inventaire (jamais sous 0, jamais bloquant)
//  Toute divergence annule la transaction sans modifier aucun document.
//
// allocations attend : [{ lotId, quantite, expectedArome, expectedFormat }]
// Les quantités sont agrégées en interne par lotId pour éviter double décrément.
// options (v13.0) : extras [{ aromeId, formatId, quantite, offert }] — bouteilles
// livrées en plus de la commande, incluses dans les allocations ; partielle —
// autorise à livrer moins que commandé, le reste devient un reliquat « en attente »
// (reliquatId, reliquatNumero) écrit dans la même transaction.
// etiquettesGachees { itemId: nombre } (v15.4) — étiquettes perdues, retirées en plus
// d'une par bouteille et d'une par bouchon.
// Renvoie { lotsUtilises, reliquat, etiquettesIgnorees }.

const normaliserLivraison = (s) => (s || '').toString().toLowerCase().trim();

// Firebase prêt, synchronisation prête, session authentifiée, réseau disponible
const verifierConnexionLivraison = () => {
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
    // Refus immédiat si hors ligne
    if (navigator.onLine === false) {
        throw new Error(
            'Vous êtes hors ligne. La livraison nécessite une connexion réseau ' +
            'pour garantir l\'intégrité du stock. Réessayez une fois connecté. ' +
            'Aucune donnée locale n\'a été modifiée.'
        );
    }
};

// Cumuls des allocations par lot (pour le décrément, avec les arôme et format
// attendus) et par article, et des bouteilles en plus par article. Un même lot
// ne doit servir qu'à un seul couple (arôme, format).
const agregerAllocationsLivraison = (allocations, extras) => {
    const lotsAgg = new Map();  // lotId → { totalQty, aromes: Set, formats: Set, lotAttendu }
    const itemAgg = new Map();  // itemKey → totalQty
    for (const a of allocations) {
        itemAgg.set(a.itemKey, (itemAgg.get(a.itemKey) || 0) + a.quantite);
        if (!lotsAgg.has(a.lotId)) {
            lotsAgg.set(a.lotId, { totalQty: 0, aromes: new Set(), formats: new Set(), lotAttendu: a.lotAttendu });
        }
        const la = lotsAgg.get(a.lotId);
        la.totalQty += a.quantite;
        la.aromes.add(normaliserLivraison(a.expectedArome));
        la.formats.add(normaliserLivraison(a.expectedFormat));
    }
    const extrasAgg = new Map();  // itemKey → { quantite, offert }
    for (const x of extras) {
        const q = Number(x.quantite);
        if (!Number.isInteger(q) || q <= 0) throw new Error('Quantité de bouteilles en plus invalide. Livraison annulée.');
        const k = `${x.aromeId}|${x.formatId}`;
        const prev = extrasAgg.get(k);
        extrasAgg.set(k, { quantite: (prev?.quantite || 0) + q, offert: !!x.offert });
    }
    return { lotsAgg, itemAgg, extrasAgg };
};

const verifierLotsCompatiblesLivraison = (lotsAgg) => {
    for (const [lotId, la] of lotsAgg) {
        if (la.aromes.size > 1 || la.formats.size > 1) {
            throw new Error(
                `Le lot #${formatLotNumero(lotId)} est alloué à des articles incompatibles ` +
                '(arômes ou formats différents). Corrigez les allocations et réessayez.'
            );
        }
    }
};

// Commande distante : elle existe, est « produite » et n'a pas changé depuis
// l'ouverture de la livraison (client, date, numéro, articles).
const lireCommandeALivrer = async (transaction, commandeId, commandeAttendue) => {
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
    return { cmdRef, commande };
};

// Articles livrés (part commandée, puis bouteilles en plus) et reliquat, d'après
// la commande distante. La part « commandée » d'un article (alloué − en plus) ne
// dépasse jamais la commande ; un article hors commande n'est livrable qu'en
// bouteilles en plus déclarées ; sans livraison partielle, rien ne manque.
const repartirArticlesLivraison = (commande, itemAgg, extrasAgg, partielle) => {
    const remoteItems = getItems(commande);
    const remoteItemsMap = new Map(); // "aromeId|formatId" → quantite total
    for (const item of remoteItems) {
        const key = `${item.aromeId}|${item.formatId}`;
        if (!Number.isSafeInteger(Number(item.quantite)) || Number(item.quantite) <= 0) {
            throw new Error('La quantité commandée est invalide sur le serveur. Vérifiez la commande.');
        }
        remoteItemsMap.set(key, (remoteItemsMap.get(key) || 0) + Number(item.quantite));
    }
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
    return { itemsLivres, itemsReliquat };
};

// Client distant inchangé depuis l'ouverture : minimum de durée de vie,
// coordonnées de livraison et tarifs des articles livrés.
const verifierClientLivraison = (client, clientAttendu, commandeAttendue, aLivrer, formatsDistants) => {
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
    const tarifs = diagnoseCommandeMontant(aLivrer, [client], formatsDistants);
    if (clientAttendu) {
        const attendus = diagnoseCommandeMontant(aLivrer, [clientAttendu], formatsDistants);
        const idx = tarifs.items.findIndex((t, i) => !aLivrer.items[i].offert && t.priceUsed !== attendus.items[i].priceUsed);
        if (idx >= 0) {
            const prix = t => t.priceUsed == null ? 'non renseigné' : `${t.priceUsed.toFixed(2)} CHF`;
            throw new Error(`Tarif ${tarifs.items[idx].formatNom} modifié de ${prix(attendus.items[idx])} à ${prix(tarifs.items[idx])}. Rouvrez la livraison.`);
        }
    }
    return { minJours, destinataire, tarifs };
};

// Lot distant livrable : même arôme et format que l'article, non bloqué, DLV et
// DLC valides et assez longues pour le client, inchangé depuis l'ouverture
// (numéro, DLV, DLC) et stock suffisant.
const verifierLotLivrable = (lot, lotId, la, { today, limiteMin, minJours }) => {
    const numero = formatLotNumero(lot.numLot || lotId);
    const remoteNorm = normaliserLivraison(lot.arome) + '|' + normaliserLivraison(lot.format);
    const expectedNorm = [...la.aromes][0] + '|' + [...la.formats][0];
    if (remoteNorm !== expectedNorm) {
        throw new Error(
            `Le lot #${numero} ne correspond plus à l'article commandé ` +
            `(attendu « ${expectedNorm} », trouvé « ${remoteNorm} » à distance). Livraison annulée.`
        );
    }
    // Lot bloqué (rappel, suspicion qualité) — jamais livrable
    if (numeroLotBloque(lot)) {
        throw new Error(
            `Le lot #${numero} est bloqué` +
            `${lot.motifBlocage ? ` (${lot.motifBlocage})` : ''}. Livraison annulée.`
        );
    }
    if (lot.dlv) {
        const dlvDate = dateOnly(lot.dlv);
        if (Number.isNaN(dlvDate.getTime()) || dlvDate < today) {
            throw new Error(`Le lot #${numero} a une DLV expirée (${lot.dlv}). Livraison annulée.`);
        }
    }
    if (!lot.dlc) {
        throw new Error(`Le lot #${numero} n'a pas de DLC et ne peut pas être livré.`);
    }
    const dlcDate = dateOnly(lot.dlc);
    if (Number.isNaN(dlcDate.getTime()) || dlcDate < today) {
        throw new Error(`Le lot #${numero} a une DLC expirée (${lot.dlc}). Livraison annulée.`);
    }

    const numeroLot = formatLotNumero(getLotNumero(lot));
    const limiteLot = stockSaleLimit(lot);
    if (limiteLot > dlcDate.getTime()) {
        throw new Error(`La DLV du lot #${numeroLot} dépasse sa DLC. Vérifiez les dates.`);
    }
    if (!Number.isFinite(limiteMin) || limiteLot < limiteMin) {
        const limite = lot.dlv ? 'DLV' : 'DLC';
        throw new Error(`Lot #${numeroLot} trop court. ${limite} au ${formatDate(lot.dlv || lot.dlc)}, minimum client de ${minJours} jours.`);
    }
    const attendu = la.lotAttendu;
    if (attendu && normLotNumero(getLotNumero(attendu)) !== normLotNumero(getLotNumero(lot))) {
        throw new Error(`Lot renuméroté de #${formatLotNumero(getLotNumero(attendu))} à #${numeroLot}. Rouvrez la livraison.`);
    }
    for (const champ of ['dlv', 'dlc']) {
        if (attendu && (attendu[champ] || '') !== (lot[champ] || '')) {
            const afficher = valeur => valeur ? formatDate(valeur) : 'absente';
            throw new Error(`${champ.toUpperCase()} du lot #${numeroLot} modifiée de ${afficher(attendu[champ])} à ${afficher(lot[champ])}. Rouvrez la livraison.`);
        }
    }
    const disponible = Number(lot.quantite);
    if (!Number.isSafeInteger(disponible) || disponible < la.totalQty) {
        throw new Error(
            `Stock insuffisant sur le lot #${numero} : ` +
            `disponible ${disponible}, requis ${la.totalQty}. Livraison annulée.`
        );
    }
    return disponible;
};

// Lit et vérifie chaque lot alloué ; renvoie leur trace pour la commande
// (lotsUtilises) et leur nouvelle quantité.
const lireLotsLivraison = async (transaction, lotsAgg, limites) => {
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
        const disponible = verifierLotLivrable(lot, lotId, la, limites);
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
    return { lotsUtilises, updatedLots };
};

// Commande livrée : libellés et prix figés de chaque article livré
const commandeLivree = (commande, itemsLivres, articles, tarifs, lotsUtilises, destinataire, now) => ({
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
});

// Le reste d'une livraison partielle : une commande « en attente » liée
const reliquatLivraison = (commande, commandeId, reliquatId, reliquatNumero, itemsReliquat) => {
    const reliquat = { ...commande, id: reliquatId, numero: reliquatNumero || `${getCommandeNumero(commande)}-2`, statut: 'en_attente', items: itemsReliquat, reliquatDe: commandeId };
    ['lotsUtilises', 'dateLivraisonEffective', 'clientLivraison', 'numeroBL', 'blGenerationId', 'reliquatId', 'etiquettes'].forEach(f => delete reliquat[f]);
    return reliquat;
};

const deliverCommandeTransaction = async (commandeId, allocations, options = {}) => {
    const { extras = [], partielle = false, reliquatId = null, reliquatNumero = null } = options;
    verifierConnexionLivraison();

    // --- File d'attente : envoyer, puis exiger qu'aucune opération en attente ne cible la commande ou ses lots ---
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
    for (const [table, ids] of [...cibles, ['inventaire', (DB.get('inventaire') || []).filter(isEtiquette).map(i => i.id)]]) {
        bases.set(table, new Map([...ids].map(id => [id, v11GetBase(table, id)])));
    }

    const { runTransaction } = window.firebaseApi;
    const txVersion = Date.now();
    const { lotsAgg, itemAgg, extrasAgg } = agregerAllocationsLivraison(allocations, extras);
    if (partielle && !reliquatId) throw new Error('Identifiant de reliquat manquant. Livraison annulée.');
    verifierLotsCompatiblesLivraison(lotsAgg);

    // Les lots épuisés par la livraison seront supprimés : les horodater d'abord pour
    // que les autres appareils connectés voient la suppression (lecture différentielle)
    const quantitesLocales = new Map(DB.get('lots').map(l => [l.id, Number(l.quantite) || 0]));
    await v11SignalerSuppressions([...lotsAgg].filter(([lotId, la]) => (quantitesLocales.get(lotId) ?? 0) <= la.totalQty)
        .map(([lotId]) => v11GetRecordRef('lots', lotId)));

    // Transaction Firestore multi-documents
    const result = await runTransaction(window.firebaseDb, async (transaction) => {
        // --- 1. Commande, articles livrés, client et tarifs distants ---
        const { cmdRef, commande } = await lireCommandeALivrer(transaction, commandeId, commandeAttendue);
        const { itemsLivres, itemsReliquat } = repartirArticlesLivraison(commande, itemAgg, extrasAgg, partielle);
        const { client, formatsDistants, articles } = await lireReferencesLivraison(transaction, commande, itemsLivres, allocations, cibles);
        const { minJours, destinataire, tarifs } = verifierClientLivraison(
            client, clientAttendu, commandeAttendue, { ...commande, items: itemsLivres }, formatsDistants);
        if (itemsReliquat.length && (await transaction.get(v11GetRecordRef('commandes', reliquatId))).exists()) {
            throw new Error('Ce reliquat existe déjà. Rouvrez la commande.');
        }
        const now = new Date().toISOString();
        const today = dateOnly(now);

        // --- 2. Chaque lot distant ---
        const { lotsUtilises, updatedLots } = await lireLotsLivraison(transaction, lotsAgg,
            { today, limiteMin: limiteVenteClient(today, minJours), minJours });
        const blocages = await v11ReadLotLocks(transaction, updatedLots.map(entry => entry.lot));
        if (blocages.size) throw new Error('Un numéro de lot de cette livraison est bloqué. Livraison annulée.');

        const etiquettes = await lireEtiquettesLivraison(transaction, itemsLivres, options.etiquettesGachees);

        // --- 3. Commande livrée et reliquat ---
        const updatedCommande = commandeLivree(commande, itemsLivres, articles, tarifs, lotsUtilises, destinataire, now);
        if (etiquettes.trace.length) updatedCommande.etiquettes = etiquettes.trace;
        verifierSynchronisation();
        const lotsActuels = DB.get('lots');
        if (updatedLots.some(({ lot }) => numeroLotBloque(lot, lotsActuels))) {
            throw new Error('Un numéro de lot a été bloqué pendant la livraison. Livraison annulée.');
        }
        let reliquat = null;
        if (itemsReliquat.length > 0) {
            reliquat = reliquatLivraison(commande, commandeId, reliquatId, reliquatNumero, itemsReliquat);
            updatedCommande.reliquatId = reliquatId;
            transaction.set(v11GetRecordRef('commandes', reliquatId), {
                record: reliquat,
                updatedAt: v11Maj(),
                _version: txVersion
            });
        }
        transaction.set(cmdRef, {
            record: updatedCommande,
            updatedAt: v11Maj(),
            _version: txVersion
        });

        // --- 4. Écriture / suppression de chaque lot ---
        for (const { ref, lot, newQty } of updatedLots) {
            if (newQty <= 0) {
                transaction.delete(ref);
            } else {
                transaction.set(ref, {
                    record: { ...lot, quantite: newQty },
                    updatedAt: v11Maj(),
                    _version: txVersion + 1
                });
            }
        }

        // --- 5. Étiquettes collées, retirées de l'inventaire ---
        etiquettes.ecritures.forEach(({ ref, apres }) => transaction.set(ref, {
            record: apres,
            updatedAt: v11Maj(),
            _version: txVersion
        }));

        return {
            updatedCommande,
            reliquat,
            lotsUtilises,
            etiquettes,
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
        appliquerLivraisonLocale('inventaire', result.etiquettes.ecritures.map(({ id, apres }) => ({
            id, avant: bases.get('inventaire').get(id), apres
        })), txVersion);
        v11SaveVersions();
    }

    return { lotsUtilises: result.lotsUtilises, reliquat: result.reliquat, etiquettesIgnorees: result.etiquettes.ignorees };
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
                   aria-label="${escapeHtml(`Bouteilles du lot ${formatLotNumero(getLotNumero(l.lot))}`)}" data-input="livraison-qte">
        </li>`;
    }).join('');
    const enPlusHtml = (ligne.enPlusOuvert || ligne.horsCommande) ? `
        <div class="liv-en-plus">
            <label for="livPlus-${escapeHtml(ligne.id)}">${ligne.horsCommande ? 'Bouteilles livrées' : 'Bouteilles en plus'}</label>
            <input type="number" id="livPlus-${escapeHtml(ligne.id)}" min="0" step="1" inputmode="numeric" value="${e.enPlus || ''}"
                   data-ligne="${escapeHtml(ligne.id)}" data-input="livraison-en-plus">
            <label class="liv-offert"><input type="checkbox" ${ligne.offert ? 'checked' : ''} data-ligne="${escapeHtml(ligne.id)}" data-change="livraison-offert"> offertes</label>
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
    majEtiquettesLivraison();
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

    livraisonState = { commandeId, commandeAttendue: cmd, clientAttendu: client, minJours, autresParLot, lignes, gachees: {}, reliquatNumero: `#${prochainNumeroReliquat(getCommandeNumero(cmd))}` };

    modal.show(`Livrer #${getCommandeNumero(cmd)} · ${clientName}`, `
        <div class="liv-modal">
            <p class="text-muted liv-intro">Livraison prévue ${escapeHtml(formatDateLivraison(cmd))}${minJours ? ` · durée de vie minimale du client : ${minJours} j` : ''}</p>
            <div id="livLignes">${lignes.map(livraisonLigneHtml).join('')}</div>
            <div id="livHorsCommande" class="liv-hors" hidden></div>
            ${etiquettesLivraisonHtml()}
            <p id="livReliquatNote" class="trace-alert" hidden></p>
        </div>
    `, `
        ${rowMenuHtml('livraison', '<button type="button" data-click="livraison-hors-commande">Ajouter un article hors commande</button>')}
        <span id="livRecap" class="liv-recap"></span>
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-success" id="confirm-livraison-btn" data-click="livraison-confirmer">Livrer</button>
    `, 'large');
    majPiedLivraison();
    document.getElementById('livEtiquettes').open = etiquettesLivraison().some(l => l.manque > 0);
};

// Bouteilles saisies dans la fenêtre de livraison : allocations par lot, bouteilles
// en plus, total et reliquat éventuel ; null (avec un message) si la saisie est invalide
const allocationsLivraison = (state) => {
    const allocations = [];
    const extras = [];
    let total = 0;
    let partielle = false;
    for (const ligne of state.lignes) {
        const e = livraisonEtatLigne(ligne);
        if (e.depasse) {
            showToast(`${ligne.aromeNom} ${ligne.formatNom} : ${e.alloue} bt pour ${ligne.commande} commandées. Pour livrer plus, passez par ⋯ → « Ajouter des bouteilles en plus ».`, 'error');
            return null;
        }
        for (const l of ligne.lots) {
            const q = ligne.qte[l.lot.id] || 0;
            if (!q) continue;
            if (!Number.isInteger(q) || q < 0 || q > l.max || l.tropCourt) {
                showToast(`Quantité invalide sur le lot #${formatLotNumero(getLotNumero(l.lot))}`, 'error');
                return null;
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
        return null;
    }
    return { allocations, extras, total, partielle };
};

// Message d'un échec de la transaction de livraison, selon sa cause
const messageEchecLivraison = (e) => {
    const isNetworkError = e && (
        e.code === 'unavailable' ||
        e.code === 'deadline-exceeded' ||
        /firestore.*(network|unavailable|timeout)/i.test(e.message || '') ||
        /ERR_NETWORK|ERR_CONNECTION|fetch/i.test(e.message || '')
    );
    const isAuthError = e && (e.code === 'permission-denied' || e.code === 'unauthenticated');
    const isConcurrencyError = e && (e.code === 'aborted' || e.code === 'failed-precondition');
    if (isAuthError) return 'Session expirée ou refusée par le serveur. Reconnectez-vous puis réessayez la livraison. Aucun stock n\'a été déduit.';
    if (isConcurrencyError) return 'La commande ou les lots ont été modifiés sur un autre appareil. Rechargez la page et réessayez. Aucun stock n\'a été déduit.';
    if (isNetworkError) return 'Connexion interrompue. Synchronisez puis vérifiez le statut de la commande avant de réessayer.';
    return e.message || 'Erreur lors de la livraison. Aucune modification effectuée.';
};

const confirmerLivraison = async () => {
    const state = livraisonState;
    if (!state) return;
    const btn = document.getElementById('confirm-livraison-btn');
    if (btn?.disabled) return;

    const saisie = allocationsLivraison(state);
    if (!saisie) return;
    const { allocations, extras, total, partielle } = saisie;

    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Livraison en cours…';
    }
    try {
        const session = _appSessionGen;
        const { commandeAttendue, clientAttendu } = state;
        const options = { extras, partielle, commandeAttendue, clientAttendu, etiquettesGachees: state.gachees };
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
        avertirEtiquettesIgnorees(resultat?.etiquettesIgnorees || []);
        renderCurrentView();
        confirmDialog('Générer un bulletin de livraison maintenant ?').then(ok => {
            if (!ok) return;
            prepareCommandeBLExport(state.commandeId);
        });
    } catch (e) {
        console.error('Échec de la transaction de livraison :', e);
        showToast(messageEchecLivraison(e), 'error');
        if (btn) {
            btn.disabled = false;
            majPiedLivraison();
        }
    }
};
