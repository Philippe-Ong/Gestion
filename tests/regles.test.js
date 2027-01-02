// Règles métier vérifiées à la main : chaque valeur attendue se recalcule sur papier.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chargerApp } = require('./outils/charger');
const { jeuDeDonnees } = require('./donnees');

const app = chargerApp({ tables: jeuDeDonnees() });
const { evaluer, json } = app;
const appel = (expression) => json(evaluer(expression));

test('le chargement des scripts ne journalise aucune erreur', () => {
    assert.deepEqual(app.journal.erreurs, []);
});

test('parseHHMM lit « HH:MM » et refuse le reste', () => {
    assert.equal(evaluer("parseHHMM('08:30')"), 510);
    assert.equal(evaluer("parseHHMM(' 7:05 ')"), 425);
    assert.equal(evaluer("parseHHMM('23:59')"), 1439);
    assert.equal(evaluer("parseHHMM('24:00')"), null);
    assert.equal(evaluer("parseHHMM('12:60')"), null);
    assert.equal(evaluer("parseHHMM('8h30')"), null);
    assert.equal(evaluer('parseHHMM(830)'), null);
});

test('archives des BL : un mois après la date du BL, sauf choix à la main', () => {
    assert.equal(evaluer("blDateArchivageAuto({ dateBL: '2026-05-15' })"), '2026-06-15');
    assert.equal(evaluer("blDateArchivageAuto({ dateBL: '2025-12-20' })"), '2026-01-20');
    assert.equal(evaluer("blDateArchivageAuto({ dateBL: '2026-01-31' })"), '2026-02-28');
    assert.equal(evaluer("blDateArchivageAuto({ dateBL: '2024-01-31' })"), '2024-02-29');
    assert.equal(evaluer('blDateArchivageAuto({})'), null);
    // aujourd'hui : 15.06.2026
    assert.equal(evaluer("blArchive({ dateBL: '2026-05-15' })"), true);
    assert.equal(evaluer("blArchive({ dateBL: '2026-05-16' })"), false);
    assert.equal(evaluer("blArchive({ dateBL: '2026-05-01', archive: false })"), false);
    assert.equal(evaluer("blArchive({ dateBL: '2026-06-10', archive: true })"), true);
    assert.equal(evaluer('blArchive({})'), false);
});

test('computePointageMinutes : nuit résolue avant la pause', () => {
    assert.equal(evaluer('computePointageMinutes(22 * 60, 2 * 60, 0)'), 240);
    assert.equal(evaluer('computePointageMinutes(9 * 60, 9 * 60 + 15, 30)'), null);
    assert.equal(evaluer('computePointageMinutes(null, 600, 0)'), null);
});

test('pointageDuree : pause déduite, plage en cours jusqu’à maintenant, départ oublié à 0', () => {
    // Maintenant : lundi 15.06.2026 10:30
    assert.deepEqual(appel("DB.get('pointages').map(p => [p.id, pointageDuree(p)])"), [
        ['p1', 150], // 08:00 → maintenant
        ['p2', 510], // 07:30 → 16:45 − 45 min
        ['p3', 240], // 22:00 → 02:30 (nuit) − 30 min
        ['p4', 0], // ouvert depuis samedi 09:00 : départ oublié
        ['p5', 240],
        ['p6', 240] // 13:00 → 17:15 − 15 min
    ]);
});

test('départs oubliés et plage en cours', () => {
    assert.deepEqual(appel("pointagesAClore(DB.get('pointages')).map(p => p.id)"), ['p4']);
    assert.equal(evaluer("findPointageEnCours(DB.get('pointages'), 'e1', '2026-06-15')?.id"), 'p1');
    assert.equal(evaluer("findPointageEnCours(DB.get('pointages'), 'e2', '2026-06-15')"), null);
});

test('pointageIntervalle : une plage de nuit déborde sur le lendemain', () => {
    const p3 = "DB.get('pointages').find(p => p.id === 'p3')";
    assert.deepEqual(appel(`pointageIntervalle(${p3}, '2026-06-11')`), [1320, 1590]);
    assert.deepEqual(appel(`pointageIntervalle(${p3}, '2026-06-12')`), [-120, 150]);
});

test('escapeHtml et safeColor neutralisent les saisies', () => {
    assert.equal(evaluer(`escapeHtml('<a href="x">l\\'été & co</a>')`), '&lt;a href=&quot;x&quot;&gt;l&#39;été &amp; co&lt;/a&gt;');
    assert.equal(evaluer('escapeHtml(null)'), '');
    assert.equal(evaluer("safeColor('b03060')"), '#b03060');
    assert.equal(evaluer("safeColor('#abc')"), '#abc');
    assert.equal(evaluer("safeColor('red;background:url(x)')"), '#cccccc');
    assert.equal(evaluer("safeColor('')"), '#cccccc');
});

test('unités : alias, familles et conversions', () => {
    assert.equal(evaluer("normalizeUnit('Litres')"), 'L');
    assert.equal(evaluer("normalizeUnit('batons')"), 'bâton');
    assert.equal(evaluer("areUnitsCompatible('g', 'kg')"), true);
    assert.equal(evaluer("areUnitsCompatible('g', 'L')"), false);
    assert.equal(evaluer("convertQuantity(1500, 'g', 'kg')"), 1.5);
    assert.equal(evaluer("convertQuantity(0.25, 'L', 'mL')"), 250);
    assert.equal(evaluer("convertQuantity(3, 'rouleau', 'paquet')"), null);
});

test('statut des lots : DLV d’abord, repli DLC pour les anciens lots', () => {
    assert.deepEqual(appel("DB.get('lots').map(l => [l.id, getLotStatus(l), isLotSellable(l)])"), [
        ['l1', 'ok', true],
        ['l2', 'warning', true], // DLV 19.06 : moins de 7 jours
        ['l3', 'invendable', false], // DLV 10.06 passée, DLC 01.07 valide
        ['l4', 'expired', false], // DLC 01.06 passée
        ['l5', 'ok', false], // bloqué : statut de date OK mais jamais vendable
        ['l6', 'ok', true],
        ['l7', 'ok', true], // épuisé : la quantité n'entre pas dans le statut
        ['l8', 'warning', true] // sans DLV, DLC 05.07 : moins de 30 jours
    ]);
});

test('createStockPool sert la DLV la plus proche et respecte la durée de vie exigée', () => {
    // Hibiscus 25cl : seul l2 (DLV 19.06) ; livré le 18.06 il est encore vendable, le 20.06 non
    assert.equal(evaluer("createStockPool(DB.get('lots')).available('Hibiscus-25cl', '2026-06-18')"), 24);
    assert.equal(evaluer("createStockPool(DB.get('lots')).available('Hibiscus-25cl', '2026-06-20')"), 0);
    // Exiger 30 jours de vente après le 16.06 écarte l2 mais pas l1 (DLV 01.09)
    assert.equal(evaluer("createStockPool(DB.get('lots')).available('Hibiscus-25cl', '2026-06-16', 30)"), 0);
    assert.equal(evaluer("createStockPool(DB.get('lots')).available('Hibiscus-50cl', '2026-06-16', 30)"), 40);
    // Le lot bloqué l5 ne compte jamais
    assert.equal(evaluer("createStockPool(DB.get('lots')).available('Pêche-50cl', '2026-06-16')"), 0);
    const pris = appel("(() => { const p = createStockPool(DB.get('lots')); return [p.take('Hibiscus-50cl', 25, '2026-06-16'), p.take('Hibiscus-50cl', 25, '2026-06-16')]; })()");
    assert.deepEqual(pris, [25, 15]);
});

test('récipients de production : cuves de 25 L, casserole pour un petit reste', () => {
    const recipients = (litres) => appel(`getProductionRecipients(${litres}).map(r => [r.type, r.capacite, r.litres])`);
    assert.deepEqual(recipients(0), []);
    assert.deepEqual(recipients(12.3), [['cuve', 25, 12.5]]);
    assert.deepEqual(recipients(28), [['cuve', 25, 25], ['casserole', 4, 3]]);
    assert.deepEqual(recipients(60), [['cuve', 25, 20], ['cuve', 25, 20], ['cuve', 25, 20]]);
});

test('production : bouteilles en plus des commandes et casserole remplacée par une cuve', () => {
    const plan = (options) => appel(`(() => {
        const p = buildProductionPlan({ selection: new Set(), ${options} });
        return p.brassins.map(b => [b.aromeNom, b.bouteilles, b.volume, b.recipients.map(r => [r.posteKind, r.litres])]);
    })()`);
    const nom = evaluer("DB.get('aromes').find(a => a.id === 'a1').nom");
    // 56 bouteilles de 50 cl = 28 L, sans aucune commande retenue
    assert.deepEqual(plan("enPlus: { 'a1|f2': 56 }"), [[nom, 56, 28, [['cuve', 25], ['casserole', 3]]]]);
    const cle = evaluer(`normalizeName(${JSON.stringify(nom)})`);
    assert.deepEqual(plan(`enPlus: { 'a1|f2': 56 }, cuvesSeules: new Set(['${cle}'])`), [[nom, 56, 28, [['cuve', 14], ['cuve', 14]]]]);
    // Les bouteilles en plus s'ajoutent au manque des commandes
    const total = (options) => appel(`buildProductionPlan({ ${options} }).totaux.bouteilles`);
    assert.equal(total("enPlus: { 'a1|f2': 7 }"), total('') + 7);
});

test('production : poste choisi dans la liste, échange et litres qui ne tiennent pas', () => {
    const poste = (kind, capacite, recipient = null) => ({ kind, capacite, recipient });
    const calcul = (litres, cible) => appel(`(() => {
        const rs = ${JSON.stringify(litres)}.map(l => ({ litres: l, capacite: 25 }));
        const source = { capacite: 25, recipient: rs[0] };
        const cible = ${JSON.stringify(cible)};
        if (cible.recipient === 'autre du brassin') cible.recipient = rs[1];
        return litresApresDeplacement({ recipients: rs }, source, cible);
    })()`);
    assert.deepEqual(calcul([13, 13], poste('cuve', 25)), [13, 13]);
    assert.deepEqual(calcul([13, 13], poste('casserole', 9)), [9, 17]); // le surplus passe dans l'autre cuve
    assert.equal(calcul([21, 21], poste('casserole', 9)), null);
    assert.equal(calcul([12], poste('casserole', 9)), null);
    assert.deepEqual(calcul([8], poste('casserole', 9)), [8]);
    assert.deepEqual(calcul([20, 3], poste('casserole', 4, 'autre du brassin')), [4, 19]); // échange dans le brassin
    assert.equal(calcul([5], poste('cuve', 25, { litres: 26 })), null); // l'autre brassin ne tiendrait pas
});

test('comptabilité : soldes, résultat et écritures sur un compte inconnu', () => {
    const r = appel("comptaCalcul(DB.get('compta_exercices')[0], DB.get('compta_ecritures'))");
    const solde = (numero) => r.comptes.find(c => c.numero === numero).solde;
    assert.equal(solde('1001'), 12000 - 1200 + 500 - 4100); // banque
    assert.equal(solde('1010'), 845.5 - 500 + 76); // créances
    assert.equal(solde('1000'), 490); // caisse créditée par l'écriture inconnue
    assert.equal(r.produits, 921.5);
    assert.equal(r.charges, 5612.4);
    assert.equal(r.resultat, -4690.9);
    assert.deepEqual(r.inconnues.map(e => e.id), ['ecr-7']);
});

test('comptabilité : solde d’une pièce avec acompte', () => {
    const solde = appel("comptaSoldePiece(DB.get('compta_ecritures')[1], DB.get('compta_ecritures'))");
    assert.equal(solde.verse, 500);
    assert.equal(solde.solde, 345.5);
    assert.equal(solde.manuel, false);
});

test('recettes : les anciens noms retrouvent l’article du classeur d’inventaire', () => {
    const proposer = (nom, stock = {}) => evaluer(`articlePourIngredient({ nom: ${JSON.stringify(nom)}, unite: 'g' }, ${JSON.stringify([
        'Bâton de cannelle', 'Paquet de sucre 1kg', 'Thé noir', 'Infusion orange sanguine', 'Infusion mûre sauvage', 'Infusion sureau',
        'Acide citrique classique', 'Acide citrique terroir', 'Herbe de alpes', 'Infusion hibiscus', 'Poire à botzi', 'Fleurs de Pensée',
        'Coing', 'Verveine citronnée', 'Menthe', 'Romarin'
    ].map((n, i) => ({ id: `x${i}`, nom: n, unite: 'kg', quantite: 1, categorie: 'consommable', type: 'ingredient' }))
        .concat(Object.entries(stock).map(([n, quantite]) => ({ id: n, nom: n, unite: 'kg', quantite, categorie: 'consommable', type: 'ingredient' }))))})?.nom || null`);
    assert.equal(proposer('Sucre'), 'Paquet de sucre 1kg');
    assert.equal(proposer('Hibiscus'), 'Infusion hibiscus');
    assert.equal(proposer('Mûres sauvages'), 'Infusion mûre sauvage');
    assert.equal(proposer('Sureau'), 'Infusion sureau');
    assert.equal(proposer('Herbes des alpes'), 'Herbe de alpes');
    assert.equal(proposer('Verveine'), 'Verveine citronnée');
    assert.equal(proposer('Acide citrique'), 'Acide citrique classique');
    assert.equal(proposer('Poire à botzi'), 'Poire à botzi');
    assert.equal(proposer('Citron'), null);
    // Ancien article encore présent : gardé s'il a du stock, sinon l'article actuel
    assert.equal(proposer('Sucre', { Sucre: 0 }), 'Paquet de sucre 1kg');
    assert.equal(proposer('Sucre', { Sucre: 3 }), 'Sucre');
});

test('inventaire : affichage au dixième, précision complète pour les dosages', () => {
    assert.equal(evaluer('invFmtNombre(12.46)'), '12,5');
    assert.equal(evaluer('invFmtNombre(0.04)'), '0,04');
    assert.equal(evaluer('invFmtNombre(-0.04)'), '-0,04');
    assert.equal(evaluer('invFmtPrecis(0.123456)'), '0,1235');
    assert.equal(evaluer('arrondiInv(0.1 + 0.2)'), 0.3);
});

test('comptabilité : un exercice clôturé ne reporte plus ses pièces ni ses écarts', () => {
    const detail = (cloture) => appel(`(() => {
        const base = DB.get('compta_exercices')[0];
        const ex25 = { ...base, id: 'exercice-2025', annee: 2025, debut: '2025-01-01', fin: '2025-12-31', ${cloture ? "cloture: '2026-02-01'," : ''} comptes: base.comptes.map(c => ({ ...c, ouverture: 0 })) };
        const ex26 = { ...base, comptes: base.comptes.map(c => ({ ...c, ouverture: c.numero === '1010' ? 300 : 0 })) };
        const ecritures = [
            { id: 'a', annee: 2025, ligne: 12, date: '2025-12-10', debit: '1010', credit: '3000', libelle: 'Facture X', montant: 300 },
            { id: 'b', annee: 2026, ligne: 12, date: '2026-01-10', debit: '1001', credit: '1010', libelle: 'X paye la facture 2025-12', montant: 200 },
            { id: 'c', annee: 2026, ligne: 13, date: '2026-01-20', debit: '1001', credit: '1010', libelle: 'X paye le solde', montant: 100 }
        ];
        ecritures[0].reglements = [{ date: '2026-01-20', ecritureId: 'c', montant: 100 }];
        const d = comptaDetailEcart(ex26, 'creance', ecritures, [ex25, ex26], comptaCalcul(ex26, ecritures.filter(e => e.annee === 2026)));
        return { sansPiece: d.sansPiece, report: d.report, encaisseAnterieur: d.encaisseAnterieur, ecartOuverture: d.ecartOuverture,
            ouvertes: comptaPiecesOuvertes(ex26, 'creance', ecritures, [ex25, ex26]).map(e => e.id) };
    })()`);
    // Ouvert : la facture 2025 reste à 300 au 31.12.2025, le paiement de 200 n'y est pas rattaché
    assert.deepEqual(detail(false), { sansPiece: 200, report: 300, encaisseAnterieur: 0, ecartOuverture: 0, ouvertes: ['a'] });
    // Clôturé : l'ouverture (300) est soldée par les deux paiements (200 cité, 100 rattaché)
    assert.deepEqual(detail(true), { sansPiece: 0, report: 0, encaisseAnterieur: 300, ecartOuverture: 0, ouvertes: [] });
});

test('comptabilité : un écart ignoré sort de la liste et de l’avertissement', () => {
    const r = appel(`(() => {
        const ex = DB.get('compta_exercices')[0];
        const ecritures = [
            { id: 'p', annee: 2026, ligne: 12, date: '2026-03-01', debit: '2010', credit: '1001', libelle: 'Remboursement Noah', montant: 50, ecartIgnore: true },
            { id: 'q', annee: 2026, ligne: 13, date: '2026-03-02', debit: '2010', credit: '1001', libelle: 'Autre paiement', montant: 20 }
        ];
        const d = comptaDetailEcart(ex, 'dette', ecritures, [ex], comptaCalcul(ex, ecritures));
        return { liste: d.paiements.map(x => x.e.id), sansPiece: d.sansPiece, ignores: d.ignores.map(e => e.id), ignore: d.ignore };
    })()`);
    assert.deepEqual(r, { liste: ['q'], sansPiece: 20, ignores: ['p'], ignore: -50 });
});

test('étiquettes : le nom désigne un seul arôme et un format, ou le bouchon', () => {
    const lien = (nom, extra = {}) => app.json(app.evaluer(`etiquetteLien(${JSON.stringify({ id: 'x', nom, unite: 'pcs', ...extra })},
        ['Poire à botzi', 'Mûre sauvage', 'Herbes des alpes', 'Menthe', 'Menthe poivrée'].map((nom, i) => ({ id: 'a' + i, nom, actif: true })),
        [25, 50, 100].map(cl => ({ id: 'f' + cl, nom: cl === 100 ? '1L' : cl + 'cl', contenanceCl: cl })))`));
    assert.deepEqual(lien('Etiquette 25cl poire'), { aromeId: 'a0', formatId: 'f25' });
    assert.deepEqual(lien('Étiquettes 50 cl mûres sauvages '), { aromeId: 'a1', formatId: 'f50' });
    assert.deepEqual(lien('Etiquette 1L herbe'), { aromeId: 'a2', formatId: 'f100' });
    assert.deepEqual(lien('Etiquette 100cl menthe'), { aromeId: 'a3', formatId: 'f100' });
    assert.deepEqual(lien('Etiquette bouchon (feuille)'), { bouchon: true });
    assert.equal(lien('Etiquette 25cl Noël'), null);
    assert.equal(lien('Etiquette 25cl'), null);
    assert.equal(lien('Rouleau étiquette date', { unite: 'rouleau' }), null);
    assert.equal(lien('Etiqueteuse', { categorie: 'equipement' }), null);
    assert.equal(lien('Etiquette 25cl poire', { etiquette: 'aucune' }), null);
    assert.deepEqual(lien('Autocollant rond', { etiquette: 'a3|f25' }), { aromeId: 'a3', formatId: 'f25' });
});

test('étiquettes : Noël désigne l’arôme « Orange sanguine et cannelle »', () => {
    const lien = (...aromes) => app.json(app.evaluer(`etiquetteLien({ id: 'x', nom: 'Etiquette 100cl Noël ', unite: 'pcs' },
        ${JSON.stringify(aromes.map((nom, i) => ({ id: 'a' + i, nom, actif: true })))}, [{ id: 'f100', nom: '1L', contenanceCl: 100 }])`))?.aromeId ?? null;
    assert.equal(lien('Hibiscus', 'Orange sanguine et cannelle'), 'a1');
    assert.equal(lien('Orange sanguine', 'Orange sanguine & cannelle'), 'a1');
    assert.equal(lien('Orange sanguine canelle', 'Menthe'), 'a0');
    // Un arôme nommé « Noël » passe avant ; sans aucun des deux, pas de lien
    assert.equal(lien('Orange sanguine et cannelle', 'Thé de Noël'), 'a1');
    assert.equal(lien('Hibiscus', 'Cannelle'), null);
});

test('étiquettes : alerte sous 100 sans seuil choisi, arrêt à 0, manquantes tracées', () => {
    const seuil = (item) => app.evaluer(`invSeuil(${JSON.stringify({ nom: 'Etiquette 25cl poire', unite: 'pcs', ...item })})`);
    assert.equal(seuil({}), 100);
    assert.equal(seuil({ seuilAlerte: 40 }), 40);
    assert.equal(seuil({ seuilAlerte: 0, sansAlerte: true }), 0);
    assert.equal(seuil({ nom: 'Bouteilles 25cl' }), 0);
    const retrait = (quantite, n) => app.json(app.evaluer(
        `retirerEtiquette({ id: 'e', nom: 'E', unite: 'pcs', quantite: ${quantite}, prixAchat: { montant: 0.13, unite: 'pcs' } }, ${n})`));
    const ligne = { itemId: 'e', article: 'E', prixUnitaire: 0.13 };
    assert.deepEqual(retrait(20, 12), { stock: 8, trace: [{ ...ligne, quantite: 12 }] });
    assert.deepEqual(retrait(10, 12), { stock: 0, trace: [{ ...ligne, quantite: 10 }, { ...ligne, quantite: 2, horsStock: true }] });
});

test('étiquettes : leur prix entre dans le coût estimé d’une commande', () => {
    const tables = jeuDeDonnees();
    const cout = (inventaire) => {
        const a = chargerApp({ tables: { ...tables, inventaire } });
        return a.json(a.evaluer("estimerCoutCommande(getItems(DB.get('commandes').find(c => c.id === 'k4')), DB.get('aromes'), DB.get('formats'))"));
    };
    const etiquette = (id, nom, montant) => ({ id, nom, unite: 'pcs', quantite: 50, categorie: 'consommable', type: 'emballage', prixAchat: { montant, unite: 'pcs' } });
    const prix = (i) => ({ ...i, prixAchat: { montant: 1, unite: i.unite } });
    const base = tables.inventaire.map(prix);
    const sans = cout(base);
    const avec = cout([...base, etiquette('e1', 'Etiquette 50cl hibiscus', 0.19), etiquette('e2', 'Etiquette bouchon', 0.11)]);
    assert.deepEqual(sans.manquants, []);
    assert.equal(Math.round((avec.cout - sans.cout) * 100), 300); // 10 bouteilles × (0.19 + 0.11)
});
