// Instantanés des calculs métier sur le jeu de données de référence : stock,
// attribution des lots, plan de production, déduction d'inventaire, jumeau,
// comptabilité. Un refactoring ne doit en changer aucun.
'use strict';
const test = require('node:test');
const { chargerApp } = require('./outils/charger');
const { instantaneJson } = require('./outils/instantane');
const { jeuDeDonnees } = require('./donnees');

const app = chargerApp({ tables: jeuDeDonnees() });
const calcul = (nom, expression) => test(nom, () => instantaneJson(`metier/${nom}`, app.json(app.evaluer(expression))));

calcul('stock-vue-ensemble', 'buildStockOverview()');
calcul('attribution-commandes', 'planAttributionCommandes()');
calcul('attribution-forcer-produite', "planAttributionCommandes(new Date(), { forceProduite: 'k2' })");
calcul('production-auto', 'buildProductionPlan()');
calcul('production-selection', "buildProductionPlan({ selection: new Set(['k2']) })");
calcul('production-manuel', "buildProductionPlan({ mode: 'manuel', manuel: { 'a1|f2': 40, 'a3|f1': 100, 'a2|f3': 12 } })");
calcul('deduction-inventaire', `(() => {
    const formats = DB.get('formats');
    const produit = [{ format: formats[2], quantite: 30 }, { format: formats[0], quantite: 20 }];
    const simulation = JSON.parse(JSON.stringify(DB.get('inventaire')));
    const reelle = JSON.parse(JSON.stringify(DB.get('inventaire')));
    return {
        simulation: deduireInventaireProduction(simulation, 'Pêche', produit, 35),
        inventaireSimule: simulation,
        reelle: deduireInventaireProduction(reelle, 'Hibiscus', produit, 35, { plancher: true }),
        inventaireReel: reelle,
        emballagesInsuffisants: (() => {
            const court = DB.get('inventaire').map(i => ({ ...i, quantite: { i10: 12, i13: -3 }[i.id] ?? i.quantite }));
            const { contenants, warnings } = deduireInventaireProduction(court, 'Pêche', [{ format: formats[1], quantite: 20 }], 10, { plancher: true });
            return { contenants, warnings, stocks: court.filter(i => ['i10', 'i13'].includes(i.id)).map(i => i.quantite) };
        })()
    };
})()`);
calcul('jumeau-modele', 'buildTwinModel()');
calcul('compta-calcul', "comptaCalcul(DB.get('compta_exercices')[0], DB.get('compta_ecritures'))");
calcul('lots-numerotation', "({ max: maxLotNumero(DB.get('lots'), DB.get('history')), prochain: nextLotNumero(DB.get('lots'), DB.get('history')) })");
calcul('pointages-durees', "DB.get('pointages').map(p => ({ id: p.id, duree: pointageDuree(p), intervalle: pointageIntervalle(p, p.date) }))");
