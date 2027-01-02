// Parcours complets sur un Firestore en mémoire : livraison (transaction), création
// et modification de commande (numérotation), envoi de la file, conflit de champ,
// facture (écriture du journal). L'instantané de chaque parcours garde les
// écritures Firestore dans l'ordre, les fiches locales changées, la file restante
// et les messages affichés : un refactoring les laisse identiques.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirSession } = require('./outils/session');
const { jeuDeDonnees } = require('./donnees');
const { instantaneJson } = require('./outils/instantane');

const bilan = (s) => ({
    firestore: s.firestore.traceJson(),
    local: s.changementsLocaux(),
    file: s.file(),
    messages: s.toasts()
});

const envoyer = async (s) => {
    await s.evaluer('v11FlushQueue()');
    await s.attendre(20);
};

// Facture d'un BL livré : prix saisis pour les articles sans tarif client
const facturer = async (s, livraisonId) => {
    s.evaluer(`showFactureModal('${livraisonId}')`);
    for (const champ of s.ctx.document.querySelectorAll('#factureForm [name="articlePrix"]')) {
        if (!champ.value) await s.saisir(champ, '4.50');
    }
    await s.cliquer('[data-click="facture-enregistrer"]');
    await envoyer(s);
};

// Fenêtre d'import de l'inventaire, avec les lignes lues dans un classeur
const ouvrirImport = (s, lignes) => {
    const lues = lignes.map((l, i) => ({ cle: `F|${i}|0`, refPiece: '', refAnnee: '', type: 'ingredient', immobilise: false, ...l }));
    s.evaluer(`inventaireImport = { fichier: 'inventaire.xlsx', lignes: ${JSON.stringify(lues)}.map(l => ({ ...l, unite: invImportUnite(l.uniteSource) })) }; showInventaireImportModal()`);
};

// Fenêtre d'import des heures, avec les lignes lues dans un classeur
const ouvrirImportHeures = (s, lignes) => {
    const lues = lignes.map(([personne, date, heureDebut, heureFin, pause = 0], i) =>
        ({ ligne: i + 2, personne, cle: personne.toLowerCase(), date, heureDebut, heureFin, pause, notes: '', erreur: '' }));
    s.evaluer(`pointageImport = { fichier: 'heures.xlsx', feuille: 'Heures', selection: null, lignes: ${JSON.stringify(lues)}.map(l => ({ ...l, cle: ptgImportNorm(l.personne) })) }; showPointageImportModal()`);
};

// Fenêtre d'import de la comptabilité 2026 : plan de l'app, écritures d'un classeur
const ouvrirImportJournal = (s, ecritures) => {
    const lues = ecritures.map(([ligne, date, debit, credit, libelle, montant]) => ({ ligne, date, debit, credit, libelle, montant, montantEur: null }));
    s.evaluer(`{ const { cloture, ...exercice } = structuredClone(DB.get('compta_exercices').find(x => x.annee === 2026));
        comptaImport = { fichier: 'compta.xlsx', annee: 2026, exercice, ecritures: ${JSON.stringify(lues)}, piecesC: null, piecesD: null, anomalies: [] }; }
        showComptaImportModal()`);
};
const remplacerJournal = async (s, ecritures) => {
    ouvrirImportJournal(s, ecritures);
    await s.cocher('[name="remplacer"]');
    await s.cliquer('[data-click="compta-import-confirmer"]');
    await s.attendre(20);
};

// Fiche changée sur le serveur par un autre appareil
const modifierDistant = (s, table, id, champs) => {
    const chemin = `tables/${table}/records/${id}`;
    const distant = s.firestore.lire(chemin);
    s.firestore.ecrire(chemin, { ...distant, record: { ...distant.record, ...champs }, _version: 2 });
};

// Production du premier brassin du planificateur
const produire = async (s) => {
    s.evaluer("navigateTo('production'); showProductionModal(productionPlannerState.brassins[0].key)");
    await s.cliquer('[data-click="production-valider"]');
    await s.attendre(20);
    for (let i = 0; i < 3 && s.ctx.document.getElementById('__confirmOkBtn'); i++) {
        await s.confirmer();
        await s.attendre(20);
    }
    await envoyer(s);
};

// « Confirmer » de l'atelier (Production) : contrôles d'hygiène du jour, n° de lot réservés
const confirmerHygiene = async (s) => {
    s.evaluer("navigateTo('production')");
    await s.cliquer('[data-click="hyg-confirmer"]');
    await s.attendre(20);
    if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
    await s.attendre(20);
    await envoyer(s);
};

// Lot créé à la main (« + Lot » du Stock)
const creerLot = async (s, champs) => {
    s.evaluer('showNouveauLotModal()');
    for (const [nom, valeur] of Object.entries(champs)) await s.saisir(`#lotForm [name="${nom}"]`, valeur);
    await s.cliquer('[data-click="save-lot"]');
    await s.attendre(20);
    await envoyer(s);
};

// Étiquettes de l'inventaire : 50cl Hibiscus (trop peu pour 10 bouteilles) et bouchons
const avecEtiquettes = (t) => ({
    ...t,
    inventaire: [
        ...t.inventaire,
        { id: 'e1', nom: 'Etiquette 50cl hibiscus', unite: 'pcs', quantite: 7, seuilAlerte: 0, categorie: 'consommable', type: 'emballage', prixAchat: { montant: 0.2, unite: 'pcs' } },
        { id: 'e2', nom: 'Etiquette bouchon (feuille)', unite: 'pcs', quantite: 300, seuilAlerte: 0, categorie: 'consommable', type: 'emballage', prixAchat: { montant: 0.1, unite: 'pcs' } }
    ]
});
const stockEtiquettes = (s) => JSON.parse(s.evaluer("JSON.stringify(DB.get('inventaire').filter(i => /^e[12]$/.test(i.id)).map(i => i.quantite))"));
const livrerK4 = async (s) => {
    s.evaluer("showLivraisonBouteillesModal('k4')");
    await s.cliquer('#confirm-livraison-btn');
    await s.attendre(20);
    await s.confirmer(false);
    await s.attendre(20);
};
const vendreL1 = async (s, quantite) => {
    s.evaluer("showVendreModal('l1')");
    await s.saisir('#sortieQuantite', quantite);
    await s.cliquer('[data-click="vendre-lot"]');
    await s.attendre(20);
    if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
    await s.attendre(20);
};

const PARCOURS = {
    // Étiquettes (v15.4) : une par bouteille, arrêt à 0 ; celle du bouchon part à la production (v15.7)
    'livraison-etiquettes': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            s.evaluer("showLivraisonBouteillesModal('k4')");
            assert.equal(s.ctx.document.getElementById('livEtiquettesNote').textContent, 'Il manque des étiquettes : Etiquette 50cl hibiscus (3).');
            await s.cliquer('#confirm-livraison-btn');
            await s.attendre(20);
            await s.confirmer(false);
            await s.attendre(20);
            assert.deepEqual(stockEtiquettes(s), [0, 300]);
        }
    },
    'livraison-etiquettes-puis-restauration': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            await livrerK4(s);
            assert.deepEqual(stockEtiquettes(s), [0, 300]);
            s.evaluer("restaurerCommande('k4')");
            await s.attendre(20);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
            assert.deepEqual(stockEtiquettes(s), [7, 300]);
        }
    },
    // La fiche des étiquettes est en conflit : la livraison passe, son stock reste
    'livraison-etiquettes-en-attente': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            s.ctx.navigator.onLine = false;
            s.evaluer("DB.set('inventaire', DB.get('inventaire').map(i => (i.id === 'e1' ? { ...i, quantite: 9 } : i)))");
            modifierDistant(s, 'inventaire', 'e1', { quantite: 3 });
            s.ctx.navigator.onLine = true;
            await envoyer(s);
            await livrerK4(s);
            assert.deepEqual(stockEtiquettes(s), [3, 300]);
        }
    },
    // Un autre appareil a changé les deux stocks avant l'envoi de la vente
    'vente-etiquettes-stock-distant': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            s.ctx.navigator.onLine = false;
            await vendreL1(s, 5);
            assert.deepEqual(stockEtiquettes(s), [2, 300]);
            modifierDistant(s, 'inventaire', 'e1', { quantite: 3 });
            modifierDistant(s, 'inventaire', 'e2', { quantite: 1300 });
            s.ctx.navigator.onLine = true;
            await envoyer(s);
            assert.equal(s.firestore.lire('tables/inventaire/records/e1').record.quantite, 0);
            assert.equal(s.firestore.lire('tables/inventaire/records/e2').record.quantite, 1300);
        }
    },
    'sortie-sans-etiquettes': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            s.evaluer("showVendreModal('l1')");
            await s.saisir('#sortieMotif', 'casse');
            await s.saisir('#sortieQuantite', 5);
            await s.cliquer('[data-click="vendre-lot"]');
            await s.attendre(20);
            await s.confirmer();
            await s.attendre(20);
            assert.equal(s.evaluer("DB.get('lots').find(l => l.id === 'l1').quantite"), 35);
            assert.deepEqual(stockEtiquettes(s), [7, 300]);
        }
    },
    'livraison-complete': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
    },
    'livraison-partielle': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        await s.saisir('[data-input="livraison-qte"]', 6);
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
        await s.confirmer(false);
    },
    'livraison-hors-commande-offert': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        await s.cliquer('[data-click="livraison-hors-commande"]');
        await s.cliquer('[data-click="livraison-hors-commande-ajouter"]');
        const ligne = [...s.ctx.document.querySelectorAll('.liv-ligne')].pop();
        await s.saisir(ligne.querySelector('[data-input="livraison-en-plus"]'), 3);
        await s.cocher(ligne.querySelector('[data-change="livraison-offert"]'));
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
        await s.confirmer(false);
    },
    'livraison-hors-ligne': async (s) => {
        s.ctx.navigator.onLine = false;
        s.evaluer("showLivraisonBouteillesModal('k4')");
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    // Refus de la transaction : la commande, le lot ou le client a changé sur le serveur
    'livraison-refusee-commande-livree': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        modifierDistant(s, 'commandes', 'k4', { statut: 'livrée' });
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    'livraison-refusee-stock': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        modifierDistant(s, 'lots', 'l1', { quantite: 4 });
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    'livraison-refusee-lot-bloque': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        modifierDistant(s, 'lots', 'l1', { bloque: true, motifBlocage: 'Contrôle qualité' });
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    'livraison-refusee-dlv': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        modifierDistant(s, 'lots', 'l1', { dlv: '2026-06-20' });
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    'livraison-refusee-client': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        modifierDistant(s, 'clients', 'c2', { adresse: 'Route 9, 1700 Fribourg' });
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
    },
    'commande-creation': async (s) => {
        s.evaluer('showCommandeModal()');
        await s.saisir('#commandeForm select[name="clientId"]', 'c1');
        await s.saisir('#commandeForm input[name="dateLivraison"]', '2026-06-30');
        const champs = s.ctx.document.querySelectorAll('[data-input="commande-matrice"]');
        await s.saisir(champs[0], 12);
        await s.saisir(champs[3], 6);
        await s.cliquer('[data-click="save-commande"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'commande-client-ponctuel': async (s) => {
        s.evaluer('showCommandeModal()');
        await s.saisir('#commandeForm select[name="clientId"]', '__ponctuel__');
        await s.saisir('#commandeForm input[name="ponctuelNom"]', 'Marché de Noël');
        await s.saisir('#commandeForm input[name="ponctuelAdresse"]', 'Place 1, 1630 Bulle');
        await s.saisir('#commandeForm input[name="dateLivraison"]', '2026-06-28');
        await s.saisir(s.ctx.document.querySelectorAll('[data-input="commande-matrice"]')[2], 18);
        await s.cliquer('[data-click="save-commande"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'commande-modification': async (s) => {
        s.evaluer("showCommandeModal('k2')");
        await s.saisir('#commandeForm input[name="dateLivraison"]', '2026-06-19');
        const champs = s.ctx.document.querySelectorAll('[data-input="commande-matrice"]');
        await s.saisir(champs[1], 4);
        await s.cliquer('[data-click="save-commande"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'file-envoi': async (s) => {
        s.evaluer(`
            DB.set('clients', DB.get('clients').map(c => (c.id === 'c2' ? { ...c, nom: 'Épicerie Bio SA' } : c)));
            DB.set('lots', DB.get('lots').filter(l => l.id !== 'l6'));
            DB.set('todos', [...DB.get('todos'), { id: 't9', texte: 'Commander des bouchons', fait: false }]);
        `);
        await envoyer(s);
    },
    'conflit-champ': async (s) => {
        const chemin = 'tables/clients/records/c1';
        const distant = s.firestore.lire(chemin);
        s.firestore.ecrire(chemin, { ...distant, record: { ...distant.record, nom: 'Café du Centre (siège)' }, _version: 2 });
        s.evaluer("DB.set('clients', DB.get('clients').map(c => (c.id === 'c1' ? { ...c, nom: 'Café Central' } : c)))");
        await envoyer(s);
    },
    'production-validation': async (s) => {
        await produire(s);
    },
    'production-deux-fois': async (s) => {
        await produire(s);
        await produire(s);
    },
    'production-bouteilles-en-plus': async (s) => {
        // Premier récipient d'un brassin commande + 56 en plus, puis le reste : plus rien en plus à la fin
        s.evaluer("productionBouteillesEnPlus = { 'a1|f2': 56 }; navigateTo('production')");
        const cle = s.evaluer("productionPlannerState.brassins.find(b => b.besoins.some(x => x.enPlus)).key");
        for (const index of [0, null]) {
            s.evaluer(`showProductionModal(${JSON.stringify(cle)}, ${index})`);
            await s.cliquer('[data-click="production-valider"]');
            await s.attendre(20);
            for (let i = 0; i < 3 && s.ctx.document.getElementById('__confirmOkBtn'); i++) { await s.confirmer(); await s.attendre(20); }
            if (index === 0) assert.ok(s.evaluer("productionBouteillesEnPlus['a1|f2']") > 0);
        }
        assert.equal(s.evaluer("Object.keys(productionBouteillesEnPlus).length"), 0);
        assert.ok(!s.evaluer("computeProductionPlan().brassins.some(b => b.besoins.some(x => x.enPlus))"));
        await envoyer(s);
    },
    'production-lot-du-jour-bloque-pendant-la-saisie': async (s) => {
        s.evaluer("navigateTo('production'); showProductionModal(productionPlannerState.brassins[0].key)");
        s.evaluer(`DB.set('lots', [...DB.get('lots'), { id: 'lb', numLot: '000105', arome: productionPlannerState.brassins[0].aromeNom,
            format: '50cl', quantite: 6, dateProduction: getLocalDateISOString(), dlv: '2026-09-15', dlc: '2026-10-15', bloque: true, motifBlocage: 'Test' }])`);
        await s.cliquer('[data-click="production-valider"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'hygiene-confirmation': async (s) => {
        await confirmerHygiene(s);
    },
    'hygiene-confirmation-puis-production': async (s) => {
        await confirmerHygiene(s);
        await produire(s);
    },
    'hygiene-numero-pris-par-un-autre-appareil': async (s) => {
        s.firestore.ecrire('syncMeta/numbering-lots', { lastNumber: 110 });
        await confirmerHygiene(s);
    },
    // Emballages insuffisants : le stock s'arrête à 0, l'annulation rend ce qui a été retiré
    'production-emballages-insuffisants-puis-annulation': async (s) => {
        s.evaluer("DB.set('inventaire', DB.get('inventaire').map(i => (i.type === 'emballage' ? { ...i, quantite: 5 } : i)))");
        await envoyer(s);
        const emballages = () => s.evaluer("JSON.stringify(DB.get('inventaire').filter(i => i.type === 'emballage').map(i => i.quantite))");
        s.evaluer("navigateTo('production'); showProductionModal(productionPlannerState.brassins[0].key)");
        assert.match(s.ctx.document.getElementById('prodModalMatieres').textContent, /Bouteilles vides 50cl\s*Déduit5 pcs\s*Manque\d+ pcs/);
        s.evaluer('modal.hide()');
        await produire(s);
        assert.ok(JSON.parse(emballages()).every(q => q >= 0), emballages());
        assert.ok(JSON.parse(emballages()).includes(0));
        const id = s.evaluer("DB.get('history').find(h => h.productionId)?.productionId");
        s.evaluer(`annulerProduction(${JSON.stringify(id)})`);
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
        assert.ok(JSON.parse(emballages()).every(q => q === 5), emballages());
    },
    // Une étiquette de bouchon par bouteille produite (v15.7), rendue à l'annulation
    'production-etiquette-bouchon-puis-annulation': {
        donnees: avecEtiquettes,
        parcours: async (s) => {
            s.evaluer("navigateTo('production'); showProductionModal(productionPlannerState.brassins[0].key)");
            assert.match(s.ctx.document.getElementById('prodModalMatieres').textContent, /Etiquette bouchon \(feuille\)\s*Déduit\d+ pcs/);
            s.evaluer('modal.hide()');
            await produire(s);
            const id = s.evaluer("DB.get('history').find(h => h.productionId)?.productionId");
            const bouteilles = s.evaluer(`DB.get('history').filter(h => h.productionId === ${JSON.stringify(id)}).reduce((t, h) => t + h.quantity, 0)`);
            assert.ok(bouteilles > 0);
            assert.deepEqual(stockEtiquettes(s), [7, 300 - bouteilles]);
            s.evaluer(`annulerProduction(${JSON.stringify(id)})`);
            await s.attendre(20);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
            assert.deepEqual(stockEtiquettes(s), [7, 300]);
        }
    },
    'production-annulation': async (s) => {
        await produire(s);
        const id = s.evaluer("DB.get('history').find(h => h.productionId)?.productionId");
        s.evaluer(`annulerProduction(${JSON.stringify(id)})`);
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'commande-restauration': async (s) => {
        s.evaluer("restaurerCommande('k6')");
        await s.attendre(20);
        if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'commande-restauration-livree': async (s) => {
        s.evaluer("showLivraisonBouteillesModal('k4')");
        await s.cliquer('#confirm-livraison-btn');
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        s.evaluer("restaurerCommande('k4')");
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'commande-restauration-facturee': async (s) => {
        s.evaluer("restaurerCommande('k5')");
        await s.attendre(20);
        if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
        await s.attendre(20);
    },
    'lot-nouveau': async (s) => {
        await creerLot(s, { arome: 'Menthe', format: '50cl', quantite: 24, dateProduction: '2026-06-14' });
    },
    'lot-meme-production': async (s) => {
        await creerLot(s, { arome: 'Hibiscus', format: '50cl', quantite: 6, dateProduction: '2026-06-01' });
    },
    'lot-autre-format-memes-dates': async (s) => {
        await creerLot(s, { arome: 'Hibiscus', format: '1L', quantite: 12, dateProduction: '2026-06-01', dlv: '2026-08-01', dlc: '2026-09-01' });
    },
    'lot-production-bloquee': async (s) => {
        await creerLot(s, { arome: 'Pêche', format: '25cl', quantite: 12, dateProduction: '2026-06-05' });
    },
    // BL d'une commande livrée sans BL : n° gardé dans la commande, ou suivant du compteur
    'bl-creation-numero-de-la-commande': {
        donnees: (t) => ({ ...t, livraisons: t.livraisons.filter(l => l.id !== 'bl1'), compta_ecritures: t.compta_ecritures.filter(e => e.id !== 'ecr-6') }),
        parcours: async (s) => {
            await s.evaluer("getOrCreateBL('k5')");
            await envoyer(s);
        }
    },
    'bl-creation-nouveau-numero': {
        donnees: (t) => ({
            ...t,
            livraisons: t.livraisons.filter(l => l.id !== 'bl1'),
            compta_ecritures: t.compta_ecritures.filter(e => e.id !== 'ecr-6'),
            commandes: t.commandes.map(c => (c.id === 'k5' ? { ...c, numeroBL: '' } : c))
        }),
        parcours: async (s) => {
            s.firestore.ecrire('syncMeta/numbering-livraisons', { lastNumber: 130 });
            await s.evaluer("getOrCreateBL('k5')");
            await envoyer(s);
        }
    },
    'livraison-archivage': async (s) => {
        s.evaluer("navigateTo('livraisons')");
        await s.cliquer('[data-click="archiver-livraison"][data-id="bl1"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'livraison-desarchivage': {
        donnees: (t) => ({ ...t, livraisons: t.livraisons.map(l => (l.id === 'bl1' ? { ...l, archive: true } : l)) }),
        parcours: async (s) => {
            s.evaluer("navigateTo('livraisons')");
            await s.cliquer('[data-click="livraisons-archives"]');
            await s.cliquer('[data-click="archiver-livraison"][data-id="bl1"]');
            await s.attendre(20);
            await envoyer(s);
        }
    },
    'livraison-desarchivage-auto': {
        donnees: (t) => ({ ...t, livraisons: t.livraisons.map(l => (l.id === 'bl1' ? { ...l, dateBL: '2026-05-01' } : l)) }),
        parcours: async (s) => {
            s.evaluer("navigateTo('livraisons')");
            await s.cliquer('[data-click="livraisons-archives"]');
            await s.cliquer('[data-click="archiver-livraison"][data-id="bl1"]');
            await s.attendre(20);
            await envoyer(s);
        }
    },
    'vente-lot': async (s) => {
        s.evaluer("showVendreModal('l1')");
        await s.saisir('#sortieQuantite', 5);
        await s.saisir('#sortieClient', 'c1');
        await s.cliquer('[data-click="vendre-lot"]');
        await s.attendre(20);
        if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'client-modification': async (s) => {
        s.evaluer("showClientModal('c1')");
        await s.saisir('#modalBody [name="nom"]', 'Café Central');
        await s.saisir('#modalBody [name="adresse"]', 'Place 3, 1700 Fribourg');
        await s.cliquer('[data-click="save-client"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'inventaire-article': async (s) => {
        s.evaluer("showInventaireModal('consommable', 'i2')");
        await s.saisir('#modalBody [name="seuilAlerte"]', 12);
        await s.saisir('#modalBody [name="nom"]', 'Bouchons 28 mm');
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'inventaire-article-nouveau': async (s) => {
        s.evaluer("showInventaireModal('consommable')");
        await s.saisir('#invNom', 'gants nitrile');
        await s.saisir('#invType', 'entretien');
        await s.saisir('#invQte', 3);
        await s.saisir('#invUnite', 'pcs');
        await s.saisir('#invSeuil', 1);
        await s.saisir('#invUrl', 'www.exemple.ch/gants');
        await s.saisir('#invPrixNouveau', 12);
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'inventaire-article-conversion': async (s) => {
        s.evaluer("showInventaireModal('consommable', 'i7')");
        await s.saisir('#invUnite', 'kg');
        await s.saisir('#invSeuil', 0.2);
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'inventaire-article-doublon': async (s) => {
        s.evaluer("showInventaireModal('consommable', 'i5')");
        await s.saisir('#invNom', 'sucre');
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
    },
    // Remplacement complet : lignes par lot de l'export regroupées, unité convertie (kg → g),
    // unité vide, article nouveau, absents supprimés sauf un décoché, équipement absent du fichier gardé
    'inventaire-remplacement': async (s) => {
        s.evaluer("navigateTo('inventaire')");
        ouvrirImport(s, [
            { nom: 'Sucre (lot S-24)', quantite: 3, prix: 1.1, uniteSource: 'kg' },
            { nom: 'Sucre (lot S-25)', quantite: 8, prix: 1.25, uniteSource: 'kg' },
            { nom: 'hibiscus', quantite: 0.2, prix: 19, uniteSource: 'kg', refPiece: '45', refAnnee: '2026' },
            { nom: 'Thé noir', quantite: 1.2, prix: 40, uniteSource: 'kg' },
            { nom: 'Acide citrique', quantite: 5, prix: null, uniteSource: '' },
            { nom: 'Bouteilles vides 25cl', quantite: 240, prix: 0.4, uniteSource: 'pce', type: 'emballage' },
            { nom: 'Verveine', quantite: 2, prix: 30, uniteSource: 'kg' }
        ]);
        await s.cocher('#invImportRemplacer');
        await s.cocher('[name="supprimer"][value="i4"]', false);
        await s.cliquer('[data-click="inventaire-import-save"]');
        // Annuler la confirmation ramène à la fenêtre, choix gardés
        await s.confirmer(false);
        await s.attendre(20);
        assert.equal(s.element('[name="supprimer"][value="i4"]').hasAttribute('checked'), false);
        assert.equal(s.element('[name="supprimer"][value="i15"]').hasAttribute('checked'), false);
        assert.deepEqual(s.changementsLocaux(), {});
        await s.cliquer('[data-click="inventaire-import-save"]');
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    // Noms du classeur (v15.4) : bouteilles et bouchons reconnus, « Sucre » renommé avec ses
    // recettes, Menthe reliée à la main puis Hibiscus délié, « vendable » jamais pris pour du vide
    'inventaire-remplacement-noms': async (s) => {
        s.evaluer("navigateTo('inventaire')");
        ouvrirImport(s, [
            { nom: 'Paquet de sucre 1kg', quantite: 20, prix: 1, uniteSource: 'kg' },
            { nom: 'Infusion hibiscus', quantite: 400, prix: 0.02, uniteSource: 'gr' },
            { nom: 'Plante du jardin', quantite: 300, prix: 0.03, uniteSource: 'g' },
            { nom: 'Acide citrique classique', quantite: 1, prix: 5, uniteSource: 'kg' },
            { nom: 'Bouteille 50cl vendable', quantite: 7, prix: 3, uniteSource: 'pce', type: 'emballage' },
            { nom: 'Bouteilles 50cl', quantite: 100, prix: 0.4, uniteSource: 'pce', type: 'emballage' },
            { nom: 'Bouteilles 100cl', quantite: 60, prix: 0.6, uniteSource: 'pce', type: 'emballage' },
            { nom: 'Bouchon petit', quantite: 400, prix: 0.03, uniteSource: 'pce', type: 'emballage' },
            { nom: 'Bouchon grand', quantite: 200, prix: 0.04, uniteSource: 'pce', type: 'emballage' }
        ]);
        await s.cocher('#invImportRemplacer');
        const cle = (nom) => s.evaluer(`inventaireImport.lignes.find(l => l.nom === '${nom}').cle`);
        await s.saisir('select[data-article="i4"]', cle('Plante du jardin'));
        await s.saisir('select[data-article="i3"]', '');
        await s.cocher('[name="supprimer"][value="i3"]', false);
        await s.cliquer('[data-click="inventaire-import-save"]');
        await s.confirmer();
        await s.attendre(20);
        const nom = (code) => s.evaluer(`(() => { const items = DB.get('inventaire'); return ${code}?.nom || null; })()`);
        assert.equal(nom("getBottleInventoryItem(items, DB.get('formats').find(f => f.nom === '1L'))"), 'Bouteilles 100cl');
        assert.equal(nom("getBottleInventoryItem(items, DB.get('formats').find(f => f.nom === '50cl'))"), 'Bouteilles 50cl');
        assert.equal(nom("findInventaireItemByName(items, 'Bouchons 25cl')"), 'Bouchon petit');
        assert.equal(nom("getBottleInventoryItem(items.filter(i => i.nom !== 'Bouteilles 50cl'), DB.get('formats').find(f => f.nom === '50cl'))"), null);
        await envoyer(s);
    },
    // Renommer un ingrédient renomme aussi les recettes qui le citent
    'inventaire-article-renomme': async (s) => {
        s.evaluer("showInventaireModal('consommable', 'i3')");
        await s.saisir('#modalBody [name="nom"]', 'Infusion hibiscus');
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        await envoyer(s);
    },
    // Un arôme et sa recette dans une seule fenêtre : renommage et dosage enregistrés ensemble,
    // recette créée pour un arôme qui n'en avait pas, retirée avec toutes ses lignes, puis supprimée avec l'arôme
    'arome-recette': async (s) => {
        s.evaluer("navigateTo('parametres')");
        const recettes = () => s.evaluer("JSON.stringify(DB.get('recettes').map(r => [r.aromeId, r.nom, r.ingredients.length]))");
        await s.cliquer('[data-click="show-arome-modal"][data-id="a2"]');
        await s.saisir('#aromeForm [name="nom"]', 'Menthe douce');
        await s.saisir('#aromeForm .ingredient-row:nth-child(3) [name="ingredientQuantite"]', '6');
        await s.cliquer('[data-click="save-arome"]');
        assert.equal(recettes(), '[["a1","Hibiscus",4],["a2","Menthe douce",3],["a3","Pêche",5]]');
        // Couleur seule : la recette n'est pas réécrite
        await s.cliquer('[data-click="show-arome-modal"][data-id="a3"]');
        await s.saisir('#aromeForm [name="couleur"]', '#ffa000');
        await s.cliquer('[data-click="save-arome"]');
        // Recette incomplète refusée, puis complétée
        await s.cliquer('[data-click="show-arome-modal"][data-id="a4"]');
        await s.saisir('#aromeForm .ingredient-row:nth-child(1) [name="ingredientQuantite"]', '1');
        await s.cliquer('[data-click="save-arome"]');
        assert.equal(s.evaluer("DB.get('recettes').length"), 3);
        for (const [n, q] of [[2, 60], [3, 5], [4, 2]]) await s.saisir(`#aromeForm .ingredient-row:nth-child(${n}) [name="ingredientQuantite"]`, String(q));
        await s.cliquer('[data-click="save-arome"]');
        assert.equal(recettes(), '[["a1","Hibiscus",4],["a2","Menthe douce",3],["a3","Pêche",5],["a4","Citron",4]]');
        await s.cliquer('[data-click="show-arome-modal"][data-id="a4"]');
        for (let i = 0; i < 4; i++) await s.cliquer('#aromeForm [data-click="retirer-ingredient"]');
        await s.cliquer('[data-click="save-arome"]');
        assert.equal(s.evaluer("DB.get('recettes').length"), 3);
        // Arôme commandé : suppression refusée ; nouvel arôme supprimé avec sa recette
        await s.cliquer('[data-click="delete-arome"][data-id="a1"]');
        s.evaluer("DB.setMany({ aromes: [...DB.get('aromes'), { id: 'a9', nom: 'Essai', couleur: '#123456', actif: true }], recettes: [...DB.get('recettes'), { id: 'r9', aromeId: 'a9', nom: 'Essai', ingredients: [{ nom: 'Eau', quantite: 1, unite: 'L' }] }] })");
        s.evaluer('renderParametres()');
        await s.cliquer('[data-click="delete-arome"][data-id="a9"]');
        await s.confirmer();
        await s.attendre(20);
        assert.equal(s.evaluer("DB.get('aromes').some(a => a.id === 'a9') || DB.get('recettes').some(r => r.aromeId === 'a9')"), false);
        await envoyer(s);
    },
    // Fiche d'une étiquette enregistrée sans toucher au seuil commun : il n'est pas figé dessus
    'etiquette-seuil-commun': async (s) => {
        s.evaluer("DB.set('inventaire', [...DB.get('inventaire'), { id: 'e1', nom: 'Etiquette 25cl Noël', quantite: 100, unite: 'pcs', seuilAlerte: 0, categorie: 'consommable', type: 'emballage' }])");
        await s.attendre(20);
        s.evaluer("showInventaireModal('consommable', 'e1')");
        assert.equal(s.evaluer("document.getElementById('invSeuil').getAttribute('value')"), '100');
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        const fiche = () => s.evaluer("JSON.stringify((({ seuilAlerte, sansAlerte }) => ({ seuilAlerte, sansAlerte }))(DB.get('inventaire').find(i => i.id === 'e1')))");
        assert.equal(fiche(), '{"seuilAlerte":0}');
        s.evaluer("showInventaireModal('consommable', 'e1')");
        await s.saisir('#invSeuil', '250');
        await s.cliquer('[data-click="save-inventaire-item"]');
        await s.attendre(20);
        assert.equal(fiche(), '{"seuilAlerte":250}');
        await envoyer(s);
    },
    // Recettes aux anciens noms, inventaire aux noms du classeur : chaque ingrédient est relié
    // à l'article actuel, un choix est changé à la main, un absent est ajouté à l'inventaire
    'recettes-noms-inventaire': async (s) => {
        const noms = { i2: 'Paquet de sucre 1kg', i3: 'Infusion hibiscus', i4: 'Menthe', i5: 'Acide citrique classique', i7: 'Thé noir' };
        s.evaluer(`DB.set('inventaire', DB.get('inventaire').filter(i => i.id !== 'i8').map(i => ({ ...i, nom: ${JSON.stringify(noms)}[i.id] || i.nom }))
            .concat({ id: 'i30', nom: 'Menthe du jardin', quantite: 0.5, unite: 'kg', categorie: 'consommable', type: 'ingredient' }))`);
        await s.attendre(20);
        await envoyer(s);
        s.evaluer("navigateTo('parametres')");
        await s.cliquer('[data-click="recettes-noms"]');
        const choix = s.evaluer(`[...document.querySelectorAll('.recette-lien')].map(l => [l.querySelector('strong').textContent, l.querySelector('option[selected]')?.textContent || l.querySelector('option').textContent].join(' = '))`);
        assert.deepEqual([...choix], [
            'Acide citrique = Acide citrique classique · 2 kg',
            'Arôme pêche = Absent de l’inventaire',
            'Hibiscus = Infusion hibiscus · 0,3 kg',
            'Menthe = Menthe du jardin · 0,5 kg',
            'Sucre = Paquet de sucre 1kg · 12,5 kg',
            'Thé noir = Thé noir · 900 g'
        ]);
        await s.saisir('[data-ingredient="menthe"]', 'i4');
        await s.saisir('[data-ingredient="aromepeche"]', 'ajouter');
        await s.cliquer('[data-click="save-recettes-noms"]');
        await s.attendre(20);
        await envoyer(s);
    },
    // Sans « Remplacer », un nom déjà présent reste intact
    'inventaire-import-ajout': async (s) => {
        s.evaluer("navigateTo('inventaire')");
        ouvrirImport(s, [
            { nom: 'Sucre', quantite: 1, prix: 9, uniteSource: 'kg' },
            { nom: 'Verveine', quantite: 2, prix: 30, uniteSource: 'kg' }
        ]);
        await s.cliquer('[data-click="inventaire-import-save"]');
        await s.attendre(20);
        await envoyer(s);
    },
    // Heures remplacées du 01.06 au 13.06 pour les personnes du fichier : plage identique gardée
    // (p2, pause corrigée), autres supprimées, plage en cours d'aujourd'hui (p1) intacte
    'pointage-remplacement': async (s) => {
        const [e1, e2] = s.evaluer("DB.get('employees').filter(e => ['e1', 'e2'].includes(e.id)).map(e => `${e.prenom || ''} ${e.nom || ''}`.trim())");
        ouvrirImportHeures(s, [
            [e1, '2026-06-01', '08:00', '16:00', 30],
            [e1, '2026-06-12', '07:30', '16:45', 60],
            [e2, '2026-06-13', '09:00', '12:00']
        ]);
        await s.cocher('#ptgImpRemplacer');
        await s.cliquer('[data-click="pointage-import-confirmer"]');
        await s.confirmer(false);
        await s.attendre(20);
        assert.equal(s.element('#ptgImpRemplacer').checked, true);
        assert.deepEqual(s.changementsLocaux(), {});
        await s.cliquer('[data-click="pointage-import-confirmer"]');
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    // Exercice remplacé : même n° et même montant → facture du BL gardée ; n° réutilisé →
    // même id ; écritures absentes supprimées, factures et pièces déliées ; puis un n°
    // supprimé revient dans un second import sans conflit de numéro
    'compta-exercice-remplacement': {
        donnees: (t) => ({ ...t, inventaire: t.inventaire.map(i => (i.id === 'i2' ? { ...i, ecritureId: 'ecr-3' } : i)) }),
        parcours: async (s) => {
            await facturer(s, 'bl2');
            const base = [
                [12, '2026-01-31', '6000', '1001', 'Loyer janvier', 1200],
                [13, '2026-02-10', '1010', '3000', 'Facture Café du Lac', 900],
                [17, '2026-05-20', '1010', '3000', 'Facture BL 120 (corrigé)', 76]
            ];
            await remplacerJournal(s, base);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
            await remplacerJournal(s, [...base, [19, '2026-06-20', '6000', '1001', 'Loyer juin', 1200]]);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
        }
    },
    // Une écriture qui disparaîtrait est réglée par un paiement de 2027 : refusé
    'compta-exercice-remplacement-refuse': {
        donnees: (t) => ({
            ...t,
            compta_exercices: [...t.compta_exercices, { ...t.compta_exercices[0], id: 'exercice-2027', annee: 2027, debut: '2027-01-01', fin: '2027-12-31' }],
            compta_ecritures: [
                ...t.compta_ecritures.map(e => (e.id === 'ecr-3' ? { ...e, reglements: [{ date: '2027-01-15', ecritureId: 'ecr-20', montant: 312.4 }] } : e)),
                { id: 'ecr-20', annee: 2027, ligne: 12, date: '2027-01-15', debit: '2010', credit: '1001', libelle: 'Paiement Herboristerie', montant: 312.4 }
            ]
        }),
        parcours: async (s) => {
            await remplacerJournal(s, [[12, '2026-01-31', '6000', '1001', 'Loyer janvier', 1200]]);
            assert.deepEqual(s.changementsLocaux(), {});
            // La même écriture dans le fichier garde son paiement de 2027
            await remplacerJournal(s, [[14, '2026-02-15', '4000', '2010', 'Sucre et hibiscus', 312.4]]);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
        }
    },
    // Clients : fiche retrouvée mise à jour, absent sans commande supprimé, avec commande gardé
    'clients-remplacement': {
        donnees: (t) => ({ ...t, clients: [...t.clients, { id: 'c9', nom: 'Ancien prospect', adresse: '', actif: true }] }),
        parcours: async (s) => {
            s.evaluer(`clientsImport = { fichier: 'clients.xlsx', colonnes: ['nom', 'adresse'], remplacer: false, clients: [
                { id: 'n1', societe: '', nom: 'Café du Lac', adresse: 'Quai 5', npa: '', actif: true },
                { id: 'n2', societe: '', nom: 'Buvette du Port', adresse: 'Port 1', npa: '', actif: true }] }; showClientsImportModal()`);
            await s.cocher('#clientsImpRemplacer');
            await s.cliquer('[data-click="import-clients-confirmer"]');
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
        }
    },
    'reception-emballage': async (s) => {
        s.evaluer("showReceptionModal('i9')");
        await s.saisir('#recQte', 100);
        await s.cliquer('[data-click="inventaire-reception-save"]:not([data-suite])');
        await s.attendre(20);
        await envoyer(s);
    },
    'reception-ingredient-nouveau-lot': async (s) => {
        s.evaluer("showReceptionModal('i3')");
        await s.saisir('#recQte', 1.5);
        await s.saisir('#recLot', 'H-8');
        await s.saisir('#recFournisseur', 'Herboristerie');
        await s.saisir('#recLimite', '2027-06-30');
        await s.saisir('#recPrix', 20);
        await s.cliquer('[data-click="inventaire-reception-save"][data-suite]');
        await s.attendre(20);
        await envoyer(s);
    },
    'reception-ingredient-lot-existant': async (s) => {
        s.evaluer("showReceptionModal('i2')");
        await s.saisir('#recQte', 5);
        await s.saisir('#recLot', 's-25');
        await s.saisir('#recFournisseur', 'Sucrerie Aarberg');
        await s.cliquer('[data-click="inventaire-reception-save"]:not([data-suite])');
        await s.attendre(20);
        await envoyer(s);
    },
    'reception-ingredient-meme-numero': async (s) => {
        s.evaluer("showReceptionModal('i2')");
        await s.saisir('#recQte', 2);
        await s.saisir('#recLot', 'S-25');
        await s.saisir('#recFournisseur', 'Sucrerie Aarberg');
        await s.saisir('#recLimite', '2027-04-30');
        await s.cliquer('[data-click="inventaire-reception-save"]:not([data-suite])');
        await s.attendre(20);
        await s.cocher('#recLotConflit input');
        await s.cliquer('[data-click="inventaire-reception-save"]:not([data-suite])');
        await s.attendre(20);
        await envoyer(s);
    },
    'pointage-jour': async (s) => {
        s.evaluer("showPointageJourModal({ employeId: 'e1', date: '2026-06-12' })");
        await s.saisir('#modalBody [name="fin"]', '17:15');
        await s.saisir('#modalBody [name="pause"]', 30);
        await s.cliquer('[data-click="save-pointage-jour"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'compta-ecriture': async (s) => {
        s.evaluer("showComptaEcritureModal({ id: 'ecr-5' })");
        await s.saisir('#modalBody [name="libelle"]', 'Salaires avril (corrigé)');
        await s.saisir('#modalBody [name="montant"]', '4123.40');
        await s.cliquer('[data-click="compta-ecriture-enregistrer"]');
        await s.attendre(20);
        await envoyer(s);
    },
    'compta-ecriture-reglee': async (s) => {
        s.evaluer("showComptaEcritureModal({ id: 'ecr-2' })");
        await s.saisir('#modalBody [name="montant"]', '900');
        await s.cliquer('[data-click="compta-ecriture-enregistrer"]');
        await s.attendre(20);
    },
    'file-suppression-refusee': async (s) => {
        modifierDistant(s, 'clients', 'c3', { email: 'nouveau@exemple.ch' });
        s.evaluer("DB.set('clients', DB.get('clients').filter(c => c.id !== 'c3'))");
        await envoyer(s);
    },
    'file-fiche-supprimee-ailleurs': async (s) => {
        s.firestore.documents.delete('tables/clients/records/c3');
        s.evaluer("DB.set('clients', DB.get('clients').map(c => (c.id === 'c3' ? { ...c, nom: 'Hôtel du Parc' } : c)))");
        await envoyer(s);
    },
    // Écriture supprimée ailleurs puis modifiée ici : « Recréer sur le serveur » (Paramètres)
    'file-fiche-supprimee-recreee': async (s) => {
        s.firestore.documents.delete('tables/compta_ecritures/records/ecr-5');
        s.evaluer("DB.set('compta_ecritures', DB.get('compta_ecritures').map(e => (e.id === 'ecr-5' ? { ...e, libelle: 'Salaires avril (corrigé)' } : e)))");
        await envoyer(s);
        s.evaluer("navigateTo('parametres')");
        await s.cliquer('[data-click="conflits-fiche-recreer"]');
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    // Exercice supprimé ici, suppressions appliquées par le serveur mais pas confirmées à
    // l'appareil (réseau coupé), puis écriture réimportée : elle est recréée, pas refusée
    'compta-suppression-non-confirmee-puis-recreation': async (s) => {
        s.evaluer("DB.set('compta_ecritures', DB.get('compta_ecritures').filter(e => e.id !== 'ecr-5'))");
        s.firestore.documents.delete('tables/compta_ecritures/records/ecr-5');
        s.evaluer("DB.set('compta_ecritures', [...DB.get('compta_ecritures'), { id: 'ecr-5', annee: 2026, ligne: 16, date: '2026-04-30', debit: '5000', credit: '1001', libelle: 'Salaires avril', montant: 4100 }])");
        await envoyer(s);
    },
    // Même conflit, abandonné : copie JSON puis retrait de la file
    'file-fiche-supprimee-abandonnee': async (s) => {
        s.firestore.documents.delete('tables/compta_ecritures/records/ecr-5');
        s.evaluer("DB.set('compta_ecritures', DB.get('compta_ecritures').map(e => (e.id === 'ecr-5' ? { ...e, libelle: 'Salaires avril (corrigé)' } : e)))");
        await envoyer(s);
        s.evaluer("navigateTo('parametres')");
        await s.cliquer('[data-click="conflits-fiche-abandonner"]');
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
    },
    'file-statut-commande-change': async (s) => {
        modifierDistant(s, 'commandes', 'k2', { statut: 'annulee' });
        s.evaluer("DB.set('commandes', DB.get('commandes').map(c => (c.id === 'k2' ? { ...c, statut: 'produite' } : c)))");
        await envoyer(s);
    },
    'file-champs-differents': async (s) => {
        modifierDistant(s, 'clients', 'c1', { email: 'cafe@exemple.ch' });
        s.evaluer("DB.set('clients', DB.get('clients').map(c => (c.id === 'c1' ? { ...c, adresse: 'Place 3, 1700 Fribourg' } : c)))");
        await envoyer(s);
    },
    'facture-creation': async (s) => {
        await facturer(s, 'bl2');
    },
    'facture-frais-et-autres-lignes': async (s) => {
        s.evaluer("showFactureModal('bl1')");
        await s.saisir('#factureDate', '2026-06-10');
        for (const champ of s.ctx.document.querySelectorAll('#factureForm [name="articlePrix"]')) {
            if (!champ.value) await s.saisir(champ, '4.50');
        }
        await s.saisir('#factureLivraison', 'km50');
        await s.saisir('#facture-caissesVertesRendues', 1);
        await s.cocher('#factureForm [name="poste"]');
        await s.cliquer('[data-click="facture-ajouter-ligne"]');
        const autres = s.ctx.document.querySelectorAll('#factureAutres input');
        if (autres.length >= 2) {
            await s.saisir(autres[0], 'Verres consignés');
            await s.saisir(autres[autres.length - 1], '12');
        }
        await s.cliquer('[data-click="facture-enregistrer"]');
        await s.attendre(20);
        if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'facture-modification': async (s) => {
        await facturer(s, 'bl2');
        s.evaluer("showFactureModal('bl2', { edition: true })");
        await s.saisir('#factureDate', '2026-06-20');
        await s.saisir('#factureCompte', s.ctx.document.querySelector('#factureCompte option:last-child').value);
        const quantite = s.ctx.document.querySelector('#factureArticles [name="articleQuantite"]');
        await s.saisir(quantite, 8);
        await s.cliquer('[data-click="facture-enregistrer"]');
        await s.attendre(20);
        if (s.ctx.document.getElementById('__confirmOkBtn')) await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    },
    'facture-prix-manquant': async (s) => {
        s.evaluer("showFactureModal('bl2')");
        await s.cliquer('[data-click="facture-enregistrer"]');
        await s.attendre(20);
    },
    'facture-hors-exercice': async (s) => {
        s.evaluer("showFactureModal('bl2')");
        for (const champ of s.ctx.document.querySelectorAll('#factureForm [name="articlePrix"]')) {
            if (!champ.value) await s.saisir(champ, '4.50');
        }
        await s.saisir('#factureDate', '2030-01-10');
        await s.cliquer('[data-click="facture-enregistrer"]');
        await s.attendre(20);
    },
    // Facture datée de 2027 : l'exercice manquant se crée dans la fenêtre, la saisie reste
    'facture-exercice-suivant': async (s) => {
        s.evaluer("showFactureModal('bl2')");
        for (const champ of s.ctx.document.querySelectorAll('#factureForm [name="articlePrix"]')) {
            if (!champ.value) await s.saisir(champ, '4.50');
        }
        await s.saisir('#factureDate', '2027-01-10');
        await s.cliquer('[data-click="facture-enregistrer"]');
        assert.ok(s.element('.cpt-exercice-manquant').textContent.includes("Créer l'exercice 2027"));
        assert.deepEqual(s.changementsLocaux(), {});
        await s.cliquer('[data-click="compta-exercice-manquant"]');
        assert.ok(!s.ctx.document.querySelector('.cpt-exercice-manquant'));
        await s.cliquer('[data-click="facture-enregistrer"]');
        await s.attendre(20);
        await envoyer(s);
    },
    // Écritures de 2026 saisies après la création de 2027 : avertissement, puis bilan repris,
    // avec un compte que 2027 n'avait pas encore
    'compta-ouverture-reprise': async (s) => {
        s.evaluer(`{
            const exercices = DB.get('compta_exercices');
            const libre = exercices[0].comptes.find(c => c.classe === 'passif' && !c.numero);
            Object.assign(libre, { numero: '2200', nom: 'Report bénéficiaire' });
            DB.set('compta_exercices', exercices);
        }`);
        s.evaluer("creerComptaExercice()");
        await s.confirmer();
        s.evaluer("DB.setFilter('compta_vue', 'bilan'); window._appStarted = true; window.location.hash = '#comptabilite'; navigateTo('comptabilite')");
        assert.ok(!s.ctx.document.querySelector('.cpt-ouverture-ecart'));
        s.evaluer(`{
            const exercices = DB.get('compta_exercices');
            const place = exercices.find(x => x.annee === 2026).comptes.findIndex(c => c.classe === 'actif' && !c.numero);
            Object.assign(exercices.find(x => x.annee === 2026).comptes[place], { numero: '1099', nom: 'Compte de dépôt' });
            DB.set('compta_exercices', exercices);
            DB.set('compta_ecritures', [...DB.get('compta_ecritures'),
                { id: 'ecr-tard', annee: 2026, ligne: 60, date: '2026-12-31', debit: '6000', credit: '1001', libelle: 'Loyer décembre', montant: 1200 },
                { id: 'ecr-depot', annee: 2026, ligne: 61, date: '2026-12-31', debit: '1099', credit: '1001', libelle: 'Dépôt', montant: 500 }]);
            renderComptabilite();
        }`);
        assert.ok(s.element('.cpt-ouverture-ecart').textContent.includes('1099 Compte de dépôt 0'));
        await s.cliquer('[data-click="compta-ouverture-reprendre"]');
        await s.confirmer();
        await s.attendre(20);
        assert.ok(!s.ctx.document.querySelector('.cpt-ouverture-ecart'));
        const totaux = s.json(s.evaluer(`(() => { const t = DB.get('compta_ecritures');
            const [a, b] = comptaExercices().map(x => comptaCalcul(x, comptaEcrituresDe(x.annee, t)));
            return { final: a.actifs, ecart: a.ecart, ouverture: b.ouvertureActifs, passifs: b.ouverturePassifs, depot: b.parNum.get('1099').ouverture }; })()`));
        assert.equal(totaux.ouverture, totaux.final);
        assert.equal(totaux.passifs, totaux.final - totaux.ecart, 'bénéfice ou perte reporté');
        assert.equal(totaux.depot, 500);
        await envoyer(s);
    },
    // Exercice 2026 retiré après une facture : écritures supprimées, facture retirée de son BL,
    // lien de la pièce d'inventaire enlevé, index du journal 2026 recalculé (vide)
    'compta-exercice-suppression': {
        donnees: (t) => ({ ...t, inventaire: t.inventaire.map(i => (i.id === 'i2' ? { ...i, ecritureId: 'ecr-3' } : i)) }),
        parcours: async (s) => {
            await facturer(s, 'bl2');
            s.evaluer("navigateTo('comptabilite')");
            await s.cliquer('[data-click="compta-exercice-supprimer"]');
            await s.attendre(20);
            await s.confirmer();
            await s.attendre(20);
            await envoyer(s);
        }
    },
    // Un paiement de 2027 règle une facture de 2026 : la suppression de 2026 est refusée
    'compta-exercice-suppression-refusee': {
        donnees: (t) => ({
            ...t,
            compta_exercices: [...t.compta_exercices, { ...t.compta_exercices[0], id: 'exercice-2027', annee: 2027, debut: '2027-01-01', fin: '2027-12-31' }],
            compta_ecritures: [
                ...t.compta_ecritures.map(e => (e.id === 'ecr-3' ? { ...e, reglements: [{ date: '2027-01-15', ecritureId: 'ecr-20', montant: 312.4 }] } : e)),
                { id: 'ecr-20', annee: 2027, ligne: 12, date: '2027-01-15', debit: '2010', credit: '1001', libelle: 'Paiement Herboristerie', montant: 312.4 }
            ]
        }),
        parcours: async (s) => {
            s.evaluer("DB.setFilter('compta_annee', '2026'); navigateTo('comptabilite')");
            await s.cliquer('[data-click="compta-exercice-supprimer"]');
            await s.attendre(20);
        }
    },
    'facture-suppression': async (s) => {
        await facturer(s, 'bl2');
        s.evaluer("supprimerFacture('bl2')");
        await s.attendre(20);
        await s.confirmer();
        await s.attendre(20);
        await envoyer(s);
    }
};

// Un parcours est une fonction, ou { donnees: jeu de départ modifié, parcours }
for (const [nom, definition] of Object.entries(PARCOURS)) {
    const { donnees = t => t, parcours } = typeof definition === 'function' ? { parcours: definition } : definition;
    test(`parcours : ${nom}`, async () => {
        const s = ouvrirSession({ tables: donnees(jeuDeDonnees()) });
        // Téléchargements sans effet (sauvegarde faite avant une suppression)
        s.ctx.Blob = Blob;
        s.ctx.URL = class extends URL { static createObjectURL() { return 'blob:test'; } static revokeObjectURL() {} };
        await parcours(s);
        instantaneJson(`parcours/${nom}`, { ...bilan(s), erreurs: s.journal.erreurs });
    });
}
