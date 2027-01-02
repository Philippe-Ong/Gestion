// Exports : chaque fichier téléchargé est comparé à son instantané. Les classeurs
// faits depuis un modèle (BL, facture, comptabilité) sont dézippés partie par
// partie ; les classeurs XLSX et les PDF sont gardés tels que l'app les décrit
// (cellules, appels de dessin), sans dépendre des bibliothèques.
'use strict';
const test = require('node:test');
const { ouvrirSession } = require('./outils/session');
const { brancherFichiers } = require('./outils/fichiers');
const { enregistrerModeles } = require('./outils/modeles');
const { instantaneJson } = require('./outils/instantane');
const { jeuDeDonnees } = require('./donnees');

// BL de 30 articles (plus d'une page), un nom d'arôme sur plusieurs lignes,
// facture par e-mail à deux destinataires et caisses IFCO
const avecLongBL = () => {
    const tables = jeuDeDonnees();
    const lignes = Array.from({ length: 30 }, (_, i) => ({
        aromeNom: i === 4 ? 'Hibiscus, gingembre et citron vert de Fribourg en édition limitée' : `Arôme ${String(i + 1).padStart(2, '0')}`,
        formatNom: ['25 cl', '50 cl', '1 L'][i % 3],
        quantite: 6 + (i % 4) * 6
    }));
    tables.livraisons.push({
        id: 'bl9', numeroBL: '130', commandeId: 'k5', clientId: 'c1', dateBL: '2026-06-14', lignes,
        facturationMode: 'email', facturationDestinataire: 'compta@exemple.ch\nchef@exemple.ch',
        caissesVertesLivrees: 3, caissesNoiresLivrees: 2
    });
    return tables;
};

const facturer = async (s, livraisonId) => {
    s.evaluer(`showFactureModal('${livraisonId}')`);
    for (const champ of s.ctx.document.querySelectorAll('#factureForm [name="articlePrix"]')) {
        if (!champ.value) await s.saisir(champ, '4.50');
    }
    await s.cliquer('[data-click="facture-enregistrer"]');
    await s.evaluer('v11FlushQueue()');
    await s.attendre(20);
};

const EXPORTS = {
    'bl-excel': (s) => s.evaluer("exportBLExcel('bl2')"),
    'bl-pdf': (s) => s.evaluer("exportBLPDF('bl2')"),
    'bl-excel-long': { tables: avecLongBL, exporter: (s) => s.evaluer("exportBLExcel('bl9')") },
    'bl-pdf-long': { tables: avecLongBL, exporter: (s) => s.evaluer("exportBLPDF('bl9')") },
    'facture-excel': async (s) => {
        await facturer(s, 'bl2');
        await s.evaluer("exportFactureExcel('bl2')");
    },
    'facture-pdf': async (s) => {
        await facturer(s, 'bl2');
        await s.evaluer("exportFacturePDF('bl2')");
    },
    'rappel-lot': (s) => s.evaluer("exportLotRappelExcel('000101')"),
    'pointage-mois': (s) => s.evaluer('exportPointagesMois()'),
    'pointage-annee': (s) => s.evaluer('exportPointagesAnnee()'),
    'inventaire-comptable': (s) => s.evaluer('exporterInventaireComptable()'),
    'recettes': (s) => s.evaluer('exporterRecettesExcel()'),
    'comptabilite': (s) => s.evaluer('exporterComptaExcel(null)'),
    'hygiene-fiches': (s) => s.evaluer('exporterFichesHygiene()'),
    'archives-commandes': (s) => s.evaluer('exportArchivesExcel()'),
    'clients': (s) => s.evaluer('exportClientsExcel()'),
    'sauvegarde': (s) => s.evaluer('exportAllData()')
};

for (const [nom, cas] of Object.entries(EXPORTS)) {
    const { tables = jeuDeDonnees, exporter } = typeof cas === 'function' ? { exporter: cas } : cas;
    test(`export : ${nom}`, async () => {
        const s = ouvrirSession({ tables: tables() });
        const fichiers = brancherFichiers(s.ctx);
        enregistrerModeles(s);
        await exporter(s);
        for (let i = 0; i < 200 && !fichiers.telechargements.length; i++) await s.attendre(10);
        await s.attendre(20);
        const contenus = [];
        for (let i = 0; i < fichiers.telechargements.length; i++) contenus.push(await fichiers.lire(i));
        instantaneJson(`exports/${nom}`, { fichiers: contenus, messages: s.toasts(), erreurs: s.journal.erreurs });
    });
}
