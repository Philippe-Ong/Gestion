// Jeu de données de référence des tests : une petite entreprise complète, datée
// autour du lundi 15 juin 2026 (heure figée par tests/outils/charger.js).
// Couvre les cas limites des règles métier : lots OK, DLV proche, invendables,
// expirés, bloqués, épuisés ; commandes en retard, urgentes, produites, livrées,
// annulées ; pointages de nuit, en cours et départ oublié ; ingrédients suivis par
// lot, contenants, stock négatif ; journal comptable avec créances et dettes.
'use strict';

const planComptable = () => {
    const places = { actif: 15, passif: 18, charge: 19, produit: 16 };
    const comptes = Object.entries(places).flatMap(([classe, n]) =>
        Array.from({ length: n }, () => ({ classe, numero: '', nom: '', remarque: '', ouverture: 0 })));
    const definir = (classe, rang, numero, nom, ouverture = 0) => {
        const debut = comptes.findIndex(c => c.classe === classe);
        Object.assign(comptes[debut + rang], { numero, nom, ouverture });
    };
    definir('actif', 0, '1000', 'Caisse', 500);
    definir('actif', 1, '1001', 'Banque', 12000);
    definir('actif', 2, '1010', 'Créances clients', 0);
    definir('actif', 3, '1200', 'Stock de marchandises', 3000);
    definir('passif', 0, '2010', 'Dettes fournisseurs', 0);
    definir('passif', 1, '2800', 'Capital', 15500);
    definir('charge', 0, '4000', 'Achats de matières');
    definir('charge', 1, '6000', 'Loyer');
    definir('charge', 2, '5000', 'Salaires');
    definir('produit', 0, '3000', 'Ventes de boissons');
    definir('produit', 1, '3400', 'Autres produits');
    return comptes;
};

const jeuDeDonnees = () => ({
    employees: [
        { id: 'e1', nom: 'Martin', prenom: 'Alice', tauxHoraire: 28, actif: true },
        { id: 'e2', nom: 'Rossier', prenom: 'Bruno', tauxHoraire: 25.5, actif: true },
        { id: 'e3', nom: 'Dupont', prenom: 'Claire', tauxHoraire: 24, actif: false }
    ],
    aromes: [
        { id: 'a1', nom: 'Hibiscus', couleur: '#b03060', actif: true },
        { id: 'a2', nom: 'Menthe', couleur: '#3cb371', actif: true },
        { id: 'a3', nom: 'Pêche', couleur: '#ffa07a', actif: true, terroirFribourg: true },
        { id: 'a4', nom: 'Citron', couleur: '#f0e68c', actif: false }
    ],
    formats: [
        { id: 'f1', nom: '25cl', contenanceCl: 25 },
        { id: 'f2', nom: '50cl', contenanceCl: 50 },
        { id: 'f3', nom: '1L', contenanceCl: 100 }
    ],
    recettes: [
        { id: 'r1', aromeId: 'a1', nom: 'Hibiscus', ingredients: [
            { nom: 'Eau', quantite: 1, unite: 'L' },
            { nom: 'Sucre', quantite: 60, unite: 'g' },
            { nom: 'Hibiscus', quantite: 8, unite: 'g' },
            { nom: 'Acide citrique', quantite: 2, unite: 'g' }
        ] },
        { id: 'r2', aromeId: 'a2', nom: 'Menthe', ingredients: [
            { nom: 'Eau', quantite: 1, unite: 'L' },
            { nom: 'Sucre', quantite: 50, unite: 'g' },
            { nom: 'Menthe', quantite: 5, unite: 'g' }
        ] },
        { id: 'r3', aromeId: 'a3', nom: 'Pêche', ingredients: [
            { nom: 'Eau', quantite: 1, unite: 'L' },
            { nom: 'Sucre', quantite: 55, unite: 'g' },
            { nom: 'Thé noir', quantite: 6, unite: 'g' },
            { nom: 'Arôme pêche', quantite: 1, unite: 'mL' },
            { nom: 'Acide citrique', quantite: 2, unite: 'g' }
        ] }
    ],
    clients: [
        { id: 'c1', nom: 'Café du Lac', adresse: 'Quai 1, 1700 Fribourg', email: 'cafe@exemple.ch', telephone: '026 000 00 01', actif: true, dureeVieMinJours: 30, prix: { '25cl': '2.50', '50cl': '3.80', '1L': '6.50' } },
        { id: 'c2', nom: 'Épicerie Bio', adresse: 'Rue 2, 1630 Bulle', email: 'bio@exemple.ch', telephone: '', actif: true },
        { id: 'c3', nom: 'Hôtel des Alpes', adresse: 'Route 3, 1637 Charmey', email: '', telephone: '026 000 00 03', actif: false }
    ],
    lots: [
        { id: 'l1', numLot: '000101', arome: 'Hibiscus', format: '50cl', quantite: 40, dateProduction: '2026-06-01', dlv: '2026-09-01', dlc: '2026-10-01' },
        { id: 'l2', numLot: '000102', arome: 'Hibiscus', format: '25cl', quantite: 24, dateProduction: '2026-05-20', dlv: '2026-06-19', dlc: '2026-07-20' },
        { id: 'l3', numLot: '000095', arome: 'Menthe', format: '50cl', quantite: 12, dateProduction: '2026-04-01', dlv: '2026-06-10', dlc: '2026-07-01' },
        { id: 'l4', numLot: '000090', arome: 'Menthe', format: '1L', quantite: 5, dateProduction: '2026-03-01', dlv: '2026-05-01', dlc: '2026-06-01' },
        { id: 'l5', numLot: '000103', arome: 'Pêche', format: '50cl', quantite: 30, dateProduction: '2026-06-05', dlv: '2026-09-05', dlc: '2026-10-05', bloque: true, motifBlocage: 'Goût anormal', dateBlocage: '2026-06-12T09:00:00.000Z' },
        { id: 'l6', numLot: '000104', arome: 'Pêche', format: '1L', quantite: 18, dateProduction: '2026-06-08', dlv: '2026-09-08', dlc: '2026-10-08' },
        { id: 'l7', numLot: '000100', arome: 'Hibiscus', format: '1L', quantite: 0, dateProduction: '2026-05-25', dlv: '2026-08-25', dlc: '2026-09-25' },
        { id: 'l8', numLot: '000080', arome: 'Menthe', format: '25cl', quantite: 10, dateProduction: '2026-05-01', dlc: '2026-07-05' }
    ],
    commandes: [
        { id: 'k1', numero: '250', clientId: 'c1', dateCommande: '2026-06-01', dateLivraison: '2026-06-12', statut: 'en_attente',
            items: [{ aromeId: 'a1', formatId: 'f2', quantite: 30 }, { aromeId: 'a2', formatId: 'f2', quantite: 20 }] },
        { id: 'k2', numero: '251', clientId: 'c2', dateCommande: '2026-06-10', dateLivraison: '2026-06-17', statut: 'en_attente',
            items: [{ aromeId: 'a1', formatId: 'f1', quantite: 24 }, { aromeId: 'a3', formatId: 'f3', quantite: 30 }] },
        { id: 'k3', numero: '252', clientId: 'c1', dateCommande: '2026-06-12', dateLivraison: '2026-06-26', statut: 'en_attente',
            items: [{ aromeId: 'a3', formatId: 'f2', quantite: 60 }, { aromeId: 'a2', formatId: 'f1', quantite: 48 }] },
        { id: 'k4', numero: '249', clientId: 'c2', dateCommande: '2026-05-28', dateLivraison: '2026-06-16', statut: 'produite',
            items: [{ aromeId: 'a1', formatId: 'f2', quantite: 10 }] },
        { id: 'k5', numero: '240', clientId: 'c1', dateCommande: '2026-05-10', dateLivraison: '2026-05-20', statut: 'livrée',
            items: [{ aromeId: 'a1', formatId: 'f2', quantite: 20 }],
            lotsUtilises: [{ lotId: 'l1', numLot: '000101', arome: 'Hibiscus', format: '50cl', dateProduction: '2026-06-01', dlv: '2026-09-01', dlc: '2026-10-01', quantite: 20 }],
            dateLivraisonEffective: '2026-05-20T08:00:00.000Z', numeroBL: '120' },
        { id: 'k6', numero: '245', clientId: 'c2', dateCommande: '2026-05-15', dateLivraison: '2026-05-30', statut: 'annulee',
            items: [{ aromeId: 'a2', formatId: 'f3', quantite: 6 }] },
        { id: 'k7', numero: '253', clientId: 'c2', dateCommande: '2026-06-14', dateLivraison: '', statut: 'en_attente',
            items: [{ aromeId: 'a2', formatId: 'f3', quantite: 4 }] }
    ],
    pointages: [
        { id: 'p1', employeId: 'e1', date: '2026-06-15', heureDebut: '08:00', heureFin: '', pause: 0 },
        { id: 'p2', employeId: 'e1', date: '2026-06-12', heureDebut: '07:30', heureFin: '16:45', pause: 45, notes: 'Production hibiscus' },
        { id: 'p3', employeId: 'e2', date: '2026-06-11', heureDebut: '22:00', heureFin: '02:30', pause: 30 },
        { id: 'p4', employeId: 'e2', date: '2026-06-13', heureDebut: '09:00', heureFin: '', pause: 0 },
        { id: 'p5', employeId: 'e1', date: '2026-06-01', heureDebut: '08:00', heureFin: '12:00', pause: 0 },
        { id: 'p6', employeId: 'e1', date: '2026-06-01', heureDebut: '13:00', heureFin: '17:15', pause: 15 }
    ],
    inventaire: [
        { id: 'i1', nom: 'Eau', unite: 'L', quantite: 0, seuilAlerte: 0, categorie: 'consommable', type: 'ingredient', prixAchat: 0.002 },
        { id: 'i2', nom: 'Sucre', unite: 'kg', quantite: 12.5, seuilAlerte: 10, categorie: 'consommable', type: 'ingredient', prixAchat: 1.2,
            lots: [
                { id: 'il1', numLot: 'S-24', fournisseur: 'Sucrerie Aarberg', quantite: 4.5, dlc: '2026-12-31', dateReception: '2026-03-01', prixUnitaire: 1.1 },
                { id: 'il2', numLot: 'S-25', fournisseur: 'Sucrerie Aarberg', quantite: 8, dlc: '2027-03-31', dateReception: '2026-05-01', prixUnitaire: 1.25 }
            ] },
        { id: 'i3', nom: 'Hibiscus', unite: 'kg', quantite: 0.3, seuilAlerte: 0.5, categorie: 'consommable', type: 'ingredient', prixAchat: 18,
            lots: [{ id: 'il3', numLot: 'H-7', fournisseur: 'Herboristerie', quantite: 0.3, dlc: '2027-01-15', dateReception: '2026-02-10', prixUnitaire: 18 }] },
        { id: 'i4', nom: 'Menthe', unite: 'kg', quantite: -0.2, seuilAlerte: 0.2, categorie: 'consommable', type: 'ingredient' },
        { id: 'i5', nom: 'Acide citrique', unite: 'kg', quantite: 2, seuilAlerte: 0.5, categorie: 'consommable', type: 'ingredient', prixAchat: 6 },
        { id: 'i6', nom: 'Acide citrique terroir', unite: 'kg', quantite: 0.4, seuilAlerte: 0.1, categorie: 'consommable', type: 'ingredient', prixAchat: 14 },
        { id: 'i7', nom: 'Thé noir', unite: 'g', quantite: 900, seuilAlerte: 200, categorie: 'consommable', type: 'ingredient', prixAchat: 0.05 },
        { id: 'i8', nom: 'Arôme pêche', unite: 'L', quantite: 0.05, seuilAlerte: 0.1, categorie: 'consommable', type: 'ingredient', prixAchat: 90 },
        { id: 'i9', nom: 'Bouteilles vides 25cl', unite: 'pcs', quantite: 300, seuilAlerte: 100, categorie: 'consommable', type: 'emballage', prixAchat: 0.35 },
        { id: 'i10', nom: 'Bouteilles vides 50cl', unite: 'pcs', quantite: 80, seuilAlerte: 100, categorie: 'consommable', type: 'emballage', prixAchat: 0.45 },
        { id: 'i11', nom: 'Bouteilles vides 1L', unite: 'pcs', quantite: 25, seuilAlerte: 20, categorie: 'consommable', type: 'emballage', prixAchat: 0.7 },
        { id: 'i12', nom: 'Bouchons 25cl', unite: 'pcs', quantite: 500, seuilAlerte: 100, categorie: 'consommable', type: 'emballage', prixAchat: 0.04 },
        { id: 'i13', nom: 'Bouchons 50cl/100cl', unite: 'pcs', quantite: 90, seuilAlerte: 100, categorie: 'consommable', type: 'emballage', prixAchat: 0.05 },
        { id: 'i14', nom: 'Détergent alcalin', unite: 'L', quantite: 3, seuilAlerte: 1, categorie: 'consommable', type: 'entretien' },
        { id: 'i15', nom: 'Cuve inox 25 L', unite: 'pcs', quantite: 4, seuilAlerte: 0, categorie: 'equipement', prixAchat: 240 }
    ],
    livraisons: [
        { id: 'bl1', numeroBL: '120', commandeId: 'k5', clientId: 'c1', dateBL: '2026-05-20',
            destinataire: { societe: 'Café du Lac', adresse: 'Quai 1', npa: '1700', localite: 'Fribourg' },
            lignes: [{ aromeId: 'a1', formatId: 'f2', aromeNom: 'Hibiscus', formatNom: '50cl', quantite: 20 }],
            caissesVertesLivrees: 1, facturationMode: 'email', facturationDestinataire: 'cafe@exemple.ch', notes: 'Livrer avant 9 h',
            lotsTraces: [{ lotId: 'l1', numLot: '000101', arome: 'Hibiscus', format: '50cl', dlv: '2026-09-01', dlc: '2026-10-01', quantite: 20 }] },
        { id: 'bl2', numeroBL: '121', commandeId: 'k4', clientId: 'c2', dateBL: '2026-06-16',
            lignes: [{ aromeId: 'a1', formatId: 'f2', quantite: 10 }, { aromeId: 'a2', formatId: 'f1', quantite: 2, offert: true }],
            facturationMode: '', lotsTraces: [] }
    ],
    history: [
        { id: 'PROD-1748736000000-ab12', lotId: 'l1', numLot: '000101', arome: 'Hibiscus', format: '50cl', quantity: 60, productionDate: '2026-06-01', dateAdded: '2026-06-01T09:00:00.000Z', type: 'production', productionId: 'prod-1', litres: 30, employe: 'Alice Martin' },
        { id: 'PROD-1748736000001-ab13', lotId: 'l2', numLot: '000102', arome: 'Hibiscus', format: '25cl', quantity: 24, productionDate: '2026-05-20', dateAdded: '2026-05-20T09:00:00.000Z', type: 'production', productionId: 'prod-0', litres: 6 },
        { id: 'VENTE-1749000000000-cd34', lotId: 'l3', numLot: '000095', arome: 'Menthe', format: '50cl', quantity: 4, productionDate: '2026-04-01', dateAdded: '2026-06-04T14:00:00.000Z', type: 'vente', client: 'Café du Lac' },
        { id: 'SORTIE-1749100000000-ef56', lotId: 'l4', numLot: '000090', arome: 'Menthe', format: '1L', quantity: 2, productionDate: '2026-03-01', dateAdded: '2026-06-05T10:00:00.000Z', type: 'sortie', motif: 'casse' },
        { id: 'AJUST-1749200000000-gh78', lotId: 'l6', numLot: '000104', arome: 'Pêche', format: '1L', quantity: -2, productionDate: '2026-06-08', dateAdded: '2026-06-09T10:00:00.000Z', type: 'ajustement', motif: 'comptage' }
    ],
    todos: [
        { id: 't1', texte: 'Commander des bouteilles 50cl', fait: false, date: '2026-06-14' },
        { id: 't2', texte: 'Nettoyer la cuve 3', fait: true, date: '2026-06-10' }
    ],
    compta_exercices: [
        { id: 'exercice-2026', annee: 2026, entreprise: 'ThéCol Sàrl', siege: 'Fribourg', debut: '2026-01-01', fin: '2026-12-31',
            comptes: planComptable(), compteCreances: '1010', compteDettes: '2010', compteBanque: '1001' }
    ],
    compta_ecritures: [
        { id: 'ecr-1', annee: 2026, ligne: 12, date: '2026-01-31', debit: '6000', credit: '1001', libelle: 'Loyer janvier', montant: 1200 },
        { id: 'ecr-2', annee: 2026, ligne: 13, date: '2026-02-10', debit: '1010', credit: '3000', libelle: 'Facture Café du Lac', montant: 845.5,
            piece: { texte: 'Boissons février', tiers: 'Café du Lac', echeance: '2026-03-12' },
            reglements: [{ date: '2026-03-01', ecritureId: 'ecr-4', montant: 500 }] },
        { id: 'ecr-3', annee: 2026, ligne: 14, date: '2026-02-15', debit: '4000', credit: '2010', libelle: 'Sucre et hibiscus', montant: 312.4,
            piece: { texte: 'Facture 88', tiers: 'Herboristerie', echeance: '2026-03-15' } },
        { id: 'ecr-4', annee: 2026, ligne: 15, date: '2026-03-01', debit: '1001', credit: '1010', libelle: 'Acompte Café du Lac', montant: 500 },
        { id: 'ecr-5', annee: 2026, ligne: 16, date: '2026-04-30', debit: '5000', credit: '1001', libelle: 'Salaires avril', montant: 4100 },
        { id: 'ecr-6', annee: 2026, ligne: 17, date: '2026-05-20', debit: '1010', credit: '3000', libelle: 'Facture BL 120', montant: 76, livraisonId: 'bl1',
            piece: { texte: 'BL 120', tiers: 'Café du Lac', echeance: '2026-06-19' } },
        { id: 'ecr-7', annee: 2026, ligne: 18, date: '2026-05-25', debit: '9999', credit: '1000', libelle: 'Compte inconnu', montant: 10 }
    ],
    hygiene: []
});

// File V11 avec des opérations refusées par le serveur (Paramètres > conflits)
const fileAvecConflits = () => {
    const d = jeuDeDonnees();
    const lot = d.lots[0];
    return [
        { id: 'op1', type: 'stock', table: 'lots', recordId: lot.id, action: 'Vente directe', timestamp: '2026-06-14T08:00:00.000Z', blockedReason: 'stock', message: 'Stock insuffisant sur le serveur',
            changes: [{ table: 'lots', recordId: lot.id, base: lot, record: { ...lot, quantite: lot.quantite - 5 } }] },
        { id: 'op2', type: 'pointage', table: 'pointages', recordId: 'p9', action: 'Heures de travail', timestamp: '2026-06-14T09:00:00.000Z', blockedReason: 'overlap', message: 'Plage déjà saisie',
            changes: [{ table: 'pointages', recordId: 'p9', base: null, record: { id: 'p9', employeId: 'e1', date: '2026-06-12', heureDebut: '08:00', heureFin: '12:00', pause: 0 } }] },
        { id: 'op3', type: 'reglement', table: 'compta_ecritures', recordId: 'ecr-9', exercices: [2026], action: 'Règlement', timestamp: '2026-06-14T10:00:00.000Z', blockedReason: 'journal-number',
            changes: [{ table: 'compta_ecritures', recordId: 'ecr-9', base: null, record: { id: 'ecr-9', annee: 2026, ligne: 19, montant: 345.5 } }] },
        { id: 'op4', type: 'upsert', table: 'clients', recordId: 'c1', timestamp: '2026-06-14T11:00:00.000Z', blockedReason: 'field-conflict',
            base: d.clients[0], record: { ...d.clients[0], telephone: '026 111 11 11' },
            fieldConflict: { fields: ['telephone', 'email'], remote: { ...d.clients[0], email: 'nouveau@exemple.ch' } } }
    ];
};

module.exports = { jeuDeDonnees, fileAvecConflits, MAINTENANT: '2026-06-15T10:30:00+02:00' };
