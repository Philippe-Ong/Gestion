// Rendu de chaque page, onglet et fenêtre principale dans un vrai DOM (linkedom),
// avec le jeu de données de référence. Vérifie qu'aucun rendu ne lève d'erreur
// ni n'en journalise, et compare le HTML produit à son instantané : un
// refactoring sans changement visible laisse ces fichiers identiques.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chargerApp } = require('./outils/charger');
const { instantaneHtml } = require('./outils/instantane');
const { jeuDeDonnees, fileAvecConflits } = require('./donnees');

// Pages : [nom, page, filtres, autres clés du stockage local, expression évaluée avant]
// Deux productions contrôlées : une en cours, une terminée avec un pH hors limite
const HYGIENE_EXEMPLE = `localStorage.setItem('thecol_hygiene', ${JSON.stringify(JSON.stringify([
    ...[['hp1', '2026-06-11', ''], ['hp2', '2026-06-03', '2026-06-03T16:00:00.000Z']].map(([id, date, cloture]) => ({
        id, type: 'production', versionHygiene: 2, date, confirmeLe: `${date}T06:00:00.000Z`, cloture,
        cuves: [{ id: `${id}-c1`, poste: 'cuve-1', posteKind: 'cuve', posteNumero: 1, fournee: 1, arome: 'Hibiscus', litres: 25 }]
    })),
    ...[['hm1', 'hp1', 'temp', 96, 'Alice Martin'], ['hm2', 'hp1', 'tete', 78, 'Bob Favre'], ['hm3', 'hp2', 'ph', 4.8, 'Alice Martin']].map(([id, productionId, controle, valeur, par]) => ({
        id, type: 'mesure', versionHygiene: 2, productionId, cuveId: `${productionId}-c1`, controle, valeur, par, date: '2026-06-11', heure: '2026-06-11T09:00:00.000Z'
    }))
]))})`;

// Étiquettes : trois arômes, un format manquant, un arôme inconnu, bouchons et dates
const ETIQUETTES_EXEMPLE = `DB._applyRemoteSnapshot('inventaire', [...DB.get('inventaire'), ...[
    ['Etiquette 25cl hibiscus', 900], ['Etiquette 50cl hibiscus', 20], ['Etiquette 100cl hibiscus', 100],
    ['Etiquette 50cl menthe', 265], ['Etiquette 25cl pêches', 400], ['Etiquette 25cl Noël', 100],
    ['Etiquette bouchon (feuille)', 6500], ['Rouleau étiquette date', 3, 'rouleau']
].map(([nom, quantite, unite = 'pcs'], i) => ({ id: 'e' + (i + 1), nom, quantite, unite, seuilAlerte: 0, categorie: 'consommable', type: 'emballage', prixAchat: { montant: 0.13, unite } }))])`;

const PAGES = [
    ['tableau-de-bord', 'dashboard'],
    ['jumeau', 'jumeau'],
    ['stock', 'stock'],
    ['stock-recherche', 'stock', { stockQuery: '000101' }],
    ['stock-recherche-epuise', 'stock', { stockQuery: '000095' }, {}, "localStorage.setItem('thecol_lots', JSON.stringify(JSON.parse(localStorage.getItem('thecol_lots')).filter(l => l.id !== 'l3')))"],
    ['stock-cellule', 'stock', {}, {}, "DB.setFilter('stockCell', stockCellKey('Hibiscus', '50cl'))"],
    ['stock-cellule-vide', 'stock', {}, {}, "DB.setFilter('stockCell', stockCellKey('Menthe', '25cl'))"],
    ['stock-dlv-proche', 'stock', { stockStatut: 'warning' }],
    ['stock-sans-resultat', 'stock', { stockQuery: 'introuvable' }],
    ['stock-vide', 'stock', {}, {}, "localStorage.setItem('thecol_lots', '[]')"],
    ['historique', 'historique'],
    ['historique-ventes', 'historique', { histType: 'vente' }],
    ['historique-hibiscus-30-jours', 'historique', { histArome: 'Hibiscus', histPeriod: '30' }],
    ['historique-recherche', 'historique', { histQuery: '000101', histFormat: '50cl' }],
    ['historique-filtres-ouverts', 'historique', { histType: 'sortie' }, {}, 'historiqueFiltresOuverts = true'],
    ['historique-sans-resultat', 'historique', { histQuery: 'introuvable' }],
    ['pointage-semaine', 'pointage'],
    ['pointage-mois', 'pointage', { pointage_vue: 'mois' }],
    ['pointage-annee', 'pointage', { pointage_vue: 'annee' }],
    ['pointage-annee-sans-heure', 'pointage', { pointage_vue: 'annee' }, {}, 'pointageAnneeAffiche = 2025'],
    ['commandes', 'commandes'],
    ['commandes-en-attente', 'commandes', { statut: 'en_attente' }],
    ['commandes-client', 'commandes', { commandeClient: 'c1' }],
    ['commandes-jour', 'commandes', {}, {}, "weekCalendarSelectedDate = '2026-06-17'"],
    ['commandes-sans-resultat', 'commandes', { statut: 'produite', commandeClient: 'c1' }],
    ['commandes-mode-archives', 'commandes', {}, { thecol_show_archives: true }],
    ['archives', 'archives'],
    ['livraisons', 'livraisons'],
    ['livraisons-recherche-lot', 'livraisons', { livraison_search: 'lot 000101' }],
    ['livraisons-client', 'livraisons', { livraison_client: 'c2' }],
    ['livraisons-annee', 'livraisons', { livraison_year: '2025' }],
    ['livraisons-un-bl-archive', 'livraisons', {}, {}, "archiverLivraison('bl1', true)"],
    ['livraisons-archives', 'livraisons', { livraison_archives: 'oui' }, {}, "archiverLivraison('bl1', true)"],
    ['livraisons-archives-vides', 'livraisons', { livraison_archives: 'oui' }],
    ['livraisons-archivage-auto', 'livraisons', {}, {}, "localStorage.setItem('thecol_livraisons', JSON.stringify(JSON.parse(localStorage.getItem('thecol_livraisons')).map(l => (l.id === 'bl1' ? { ...l, dateBL: '2026-05-15' } : l))))"],
    ['livraisons-archives-auto', 'livraisons', { livraison_archives: 'oui' }, {}, "localStorage.setItem('thecol_livraisons', JSON.stringify(JSON.parse(localStorage.getItem('thecol_livraisons')).map(l => (l.id === 'bl1' ? { ...l, dateBL: '2026-05-15' } : l))))"],
    ['production-auto', 'production'],
    ['production-manuel', 'production', { productionMode: 'manuel' }],
    ['production-journal', 'production', { production_vue: 'journal' }],
    ['production-recipients-deplaces', 'production', {}, {}, `(() => {
        navigateTo('production');
        const postes = [...productionPlannerState.postes.entries()];
        const [plein, source] = postes.find(([, p]) => p.recipient);
        const [vide] = postes.find(([, p]) => !p.recipient && p.capacite >= source.recipient.litres);
        choisirPosteProduction(plein);
        choisirPosteProduction(vide);
    })()`],
    ['production-en-plus-cuves', 'production', {}, {}, `(() => {
        navigateTo('production');
        productionEnPlusOuvert = true;
        productionBouteillesEnPlus = { 'a1|f2': 56 };
        productionSelectedCommandes = new Set();
        computeProductionPlan();
        basculerCasseroleProduction(productionPlannerState.brassins[0].key);
    })()`],
    ['production-poste-choisi', 'production', {}, {}, `(() => {
        navigateTo('production');
        productionEnPlusOuvert = false;
        productionBouteillesEnPlus = { 'a1|f2': 56 };
        productionSelectedCommandes = new Set();
        computeProductionPlan();
        const cle = productionPlannerState.brassins[0].key;
        if (!productionCuvesSeules.has(cle)) basculerCasseroleProduction(cle);
        choisirPosteRecipient('1-cuve-2', '1-casserole-1');
    })()`],
    ['production-volumes-regles', 'production', {}, {}, `(() => {
        navigateTo('production');
        const b = productionPlannerState.brassins.find(x => x.recipients.length > 1);
        if (!b) throw new Error('aucun brassin à plusieurs récipients');
        productionVolumes[b.key] = b.recipients.map((r, i) => i === 0 ? Math.max(0.5, r.litres - 1) : i === 1 ? r.litres + 1 : r.litres);
    })()`],
    ['inventaire', 'inventaire'],
    ['inventaire-ingredients', 'inventaire', { inventaire_type: 'ingredient' }],
    ['inventaire-emballages', 'inventaire', { inventaire_type: 'emballage' }],
    ['inventaire-etiquettes', 'inventaire', { inventaire_type: 'emballage' }, {}, ETIQUETTES_EXEMPLE],
    ['inventaire-equipement', 'inventaire', { inventaire_type: 'equipement' }],
    ['inventaire-equipement-ouvert', 'inventaire', { inventaire_equip: 'open' }],
    ['inventaire-recherche', 'inventaire', { inventaire_search: 'aarberg' }],
    ['inventaire-recherche-equipement', 'inventaire', { inventaire_search: 'cuve' }],
    ['inventaire-sans-resultat', 'inventaire', { inventaire_search: 'introuvable' }],
    ['inventaire-vide', 'inventaire', {}, {}, "localStorage.setItem('thecol_inventaire', '[]')"],
    ['hygiene-productions', 'hygiene'],
    ['hygiene-historique', 'hygiene', { hygiene_vue: 'historique' }],
    ['hygiene-historique-productions', 'hygiene', { hygiene_vue: 'historique' }, {}, HYGIENE_EXEMPLE],
    ['hygiene-fiches', 'hygiene', { hygiene_vue: 'fiches' }],
    ...['journal', 'grand-livre', 'bilan', 'resultat', 'creances', 'dettes', 'plan', 'stats']
        .map(vue => [`compta-${vue}`, 'comptabilite', { compta_vue: vue }]),
    ['parametres', 'parametres'],
    ['parametres-recettes-isolees', 'parametres', {}, {}, "localStorage.setItem('thecol_recettes', JSON.stringify([...JSON.parse(localStorage.getItem('thecol_recettes')), { id: 'r8', aromeId: 'a1', nom: 'Hibiscus', ingredients: [] }, { id: 'r9', aromeId: 'parti', nom: 'Ancien', ingredients: [] }]))"],
    ['parametres-conflits', 'parametres', {}, { thecol_v11_queue: fileAvecConflits() }]
];

const PIECE_EXEMPLE = "DB.setMany({ inventaire: DB.get('inventaire').map(i => (i.id === 'i2' ? { ...i, refPiece: '45', refAnnee: '2026' } : i)) })";

// Fenêtres : [nom, expression qui l'ouvre]
const FENETRES = [
    ['commande-details', "showCommandeDetails('k2')"],
    ['commande-nouvelle', 'showCommandeModal()'],
    ['commande-edition', "showCommandeModal('k3')"],
    ['lot-tracabilite', "showLotTraceModal('l1')"],
    ...['l1', 'l3', 'l4', 'l5'].map(id => [`fiche-lot-${id}`, `showLotFiche('${id}')`]),
    ...['l1', 'l4', 'l6'].map(id => [`fiche-historique-${id}`, `showHistoriqueFiche('${id}')`]),
    ['hygiene-details', `${HYGIENE_EXEMPLE}; showHygieneDetails('hp1')`],
    ['fiche-manque', "showManqueFiche([...buildStockOverview().cells.values()].find(c => stockCellManque(c) > 0).key)"],
    ['fiche-production', 'showProductionFiche(getProductionsJournal()[0].key)'],
    ['fiche-article-lots', "showArticleFiche('i2')"],
    ['fiche-article', "showArticleFiche(DB.get('inventaire').find(i => !isLotSuiviArticle(i)).id)"],
    // Pièce comptable : dans la fiche, jamais dans la liste
    ['fiche-article-piece', `${PIECE_EXEMPLE}; showArticleFiche('i2')`],
    ['fiche-article-etiquette', `${ETIQUETTES_EXEMPLE}; showArticleFiche('e2')`],
    ['inventaire-article-etiquette', `${ETIQUETTES_EXEMPLE}; showInventaireModal('consommable', 'e1')`],
    ['livraison-etiquettes', `${ETIQUETTES_EXEMPLE}; showLivraisonBouteillesModal('k4')`],
    ['commande-details-etiquettes', `${ETIQUETTES_EXEMPLE}; showCommandeDetails('k4')`],
    ['lot-rappel', "showLotRappelModal('000101')"],
    ['lot-vente', "showVendreModal('l6')"],
    ['livraison-details', "showLivraisonDetails('bl1')"],
    ['livraison-details-sans-trace', "showLivraisonDetails('bl2')"],
    ['facture', "showFactureModal('bl2')"],
    ['facture-resume', "showFactureModal('bl1')"],
    ['client-details', "showClientDetails('c1')"],
    ['arome', "showAromeModal('a3')"],
    ['arome-sans-recette', "showAromeModal('a4')"],
    ['arome-nouveau', 'showAromeModal()'],
    ['reinitialisation', 'showReinitialisationModal()'],
    ['recettes-noms', 'showRecettesNomsModal()'],
    ['inventaire-article', "showInventaireModal('consommable', 'i2')"],
    ['inventaire-lots', "showInventaireLotsModal('i2')"],
    ['pointage-jour', "showPointageJourModal({ employeId: 'e1', date: '2026-06-12' })"],
    ['compta-ecriture', "showComptaEcritureModal({ id: 'ecr-2' })"],
    ['compta-ecriture-nouvelle', 'showComptaEcritureModal()'],
    ['compta-ecriture-duplication', "showComptaEcritureModal({ id: 'ecr-3', dupliquer: true })"],
    ['compta-ecriture-dette', "showComptaEcritureModal({ id: 'ecr-3' })"],
    ['compta-piece', "showComptaPieceModal('ecr-2')"],
    ['production-brassin', "(navigateTo('production'), showProductionModal(productionPlannerState.brassins[0].key))"],
    ['commande-details-produite', "showCommandeDetails('k4')"],
    ['commande-details-livree', "showCommandeDetails('k5')"],
    ['commande-details-annulee', "showCommandeDetails('k6')"],
    ['lot-vente-reserve', "showVendreModal('l1')"],
    ['client-edition', "showClientModal('c1')"],
    ['client-nouveau', 'showClientModal()'],
    ['production-statistiques', 'showProductionStatsModal()'],
    ['bl-preparation', "showPrepareBLExportModal('bl2')"],
    ['commande-duplication', "duplicateCommande('k3')"],
    ['client-details-commandes-ouvertes', "showClientDetails('c2')"],
    ['client-details-inactif', "showClientDetails('c3')"],
    ['client-details-ponctuel', "(DB.set('clients', [...DB.get('clients'), { id: 'c4', societe: 'Fête du village', nom: 'Jean Dupont', ponctuel: true, actif: false, tarifs: 'prive', coord: 'jean@exemple.ch 079 000 00 00', modeFact: 'email', npa: '1630', localite: 'Bulle' }]), showClientDetails('c4'))"],
    ['client-edition-inactif', "showClientModal('c3')"],
    ...['l3', 'l4', 'l5', 'l6', 'l7', 'l8'].map(id => [`lot-tracabilite-${id}`, `showLotTraceModal('${id}')`]),
    ...['000095', '000090', '000103', '000104', '000100'].map(num => [`lot-rappel-${num}`, `showLotRappelModal('${num}')`])
];

const html = (app, id) => app.evaluer(`document.getElementById(${JSON.stringify(id)})?.innerHTML ?? ''`);

for (const [nom, page, filtres = {}, stockage = {}, avant = ''] of PAGES) {
    test(`page ${nom}`, () => {
        const app = chargerApp({ tables: jeuDeDonnees(), filtres, stockage, dom: true });
        if (avant) app.evaluer(avant);
        app.evaluer(`navigateTo(${JSON.stringify(page)})`);
        assert.deepEqual(app.journal.erreurs, []);
        const titre = app.evaluer("document.getElementById('pageTitle').textContent");
        instantaneHtml(`pages/${nom}`, `<title>${titre}</title>${html(app, 'content')}`);
    });
}

for (const [nom, ouvrir] of FENETRES) {
    test(`fenêtre ${nom}`, () => {
        const app = chargerApp({ tables: jeuDeDonnees(), dom: true });
        app.evaluer(ouvrir);
        assert.deepEqual(app.journal.erreurs, []);
        const titre = app.evaluer("document.getElementById('modalTitle').textContent");
        assert.ok(titre, 'la fenêtre a un titre');
        instantaneHtml(`fenetres/${nom}`, `<title>${titre}</title>${html(app, 'modalBody')}<footer>${html(app, 'modalFooter')}</footer>`);
    });
}

test('inventaire : la pièce comptable n’est pas dans la liste', () => {
    const app = chargerApp({ tables: jeuDeDonnees(), dom: true });
    app.evaluer(PIECE_EXEMPLE);
    app.evaluer("navigateTo('inventaire')");
    assert.doesNotMatch(html(app, 'content'), /pièce 45/i);
});

// Panneau d'information du jumeau 3D, pour chaque objet de l'atelier
test('jumeau : panneau de chaque objet', () => {
    const app = chargerApp({ tables: jeuDeDonnees(), dom: true });
    const rendu = app.evaluer(`(() => {
        Twin.model = buildTwinModel();
        return Twin.model.items.map(item => '<section data-objet="' + escapeHtml(item.id) + '">' + twinInspectorBody(item) + '</section>').join('');
    })()`);
    assert.deepEqual(app.journal.erreurs, []);
    instantaneHtml('fenetres/jumeau-objets', rendu);
});
