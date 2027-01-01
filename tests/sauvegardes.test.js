// Sauvegardes (app-sauvegardes.js) : copie hebdomadaire dans un dossier du PC, rappel
// après 7 jours, date partagée, copie avant une suppression.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirSession } = require('./outils/session');
const { brancherFichiers } = require('./outils/fichiers');
const { brancherIndexedDB } = require('./outils/modeles');
const { Timestamp } = require('./outils/firestore');

const JOUR = 86400000;
const DATE = 'syncMeta/mouvement-sauvegarde';

class Dossier {
    constructor({ acces = 'granted', accorde = true } = {}) { Object.assign(this, { name: 'Copies ThéCol', acces, accorde, fichiers: {}, demandes: 0 }); }
    async queryPermission() { return this.acces; }
    async requestPermission() { this.demandes++; if (this.accorde) this.acces = 'granted'; return this.acces; }
    async getFileHandle(nom) {
        let contenu;
        return { createWritable: async () => ({ write: async (b) => { contenu = await b.text(); }, close: async () => { this.fichiers[nom] = contenu; } }) };
    }
}

const ouvrir = ({ dossier = null, ecriteLe = 0, serveur = null } = {}) => {
    const s = ouvrirSession();
    const fichiers = brancherFichiers(s.ctx);
    const bases = brancherIndexedDB(s.ctx);
    // Le faux IndexedDB copie les valeurs : les méthodes du dossier ne passent que par ici
    if (dossier) bases.set('thecol-sauvegardes', new Map([['dossier', { acces: dossier, ecriteLe }]]));
    s.ctx.showDirectoryPicker = async () => dossier;
    if (serveur) s.firestore.ecrire(DATE, { updatedAt: Timestamp.fromMillis(serveur) });
    s.evaluer("ALL_TABLES.forEach(t => V11._liveTables.add(t)); window._appStarted = true; window.location.hash = '#dashboard'; navigateTo('dashboard')");
    return { s, fichiers, dossier, maintenant: s.ctx.Date.now() };
};
const rappel = (s) => s.ctx.document.querySelector('[data-click="sauvegarde-maintenant"]');

test('le dossier reçoit une copie complète par semaine, sans clic', async () => {
    const { s, dossier, maintenant } = ouvrir({ dossier: new Dossier() });
    await s.evaluer('verifierSauvegarde()');
    await s.evaluer('verifierSauvegarde()');
    const noms = Object.keys(dossier.fichiers);
    assert.equal(noms.length, 1, 'une seule copie dans la semaine');
    assert.match(noms[0], /^sauvegarde_2026-06-15_\d{6}\.json$/);
    const copie = JSON.parse(dossier.fichiers[noms[0]]);
    assert.ok(s.evaluer(`validateImportData(${JSON.stringify(copie)}).valid`), 'copie restaurable');
    for (const table of s.evaluer('ALL_TABLES')) assert.deepEqual(copie[table], s.json(s.evaluer(`DB.get('${table}')`)), table);
    assert.equal(s.firestore.lire(DATE).updatedAt.toMillis(), maintenant, 'date partagée');
    assert.ok(!rappel(s));
    s.evaluer(`Sauvegarde.dossier.ecriteLe -= ${7 * JOUR}`);
    dossier.fichiers = {};
    await s.evaluer('verifierSauvegarde()');
    assert.equal(Object.keys(dossier.fichiers).length, 1, 'nouvelle copie après 7 jours');
});

test('aucune copie automatique tant que les données ne sont pas complètes', async () => {
    const { s, dossier } = ouvrir({ dossier: new Dossier() });
    s.evaluer("V11._liveTables.delete('lots')");
    await s.evaluer('verifierSauvegarde()');
    assert.deepEqual(dossier.fichiers, {});
    assert.ok(!rappel(s));
});

test('accès au dossier à redonner : rappel, puis copie au clic', async () => {
    const { s, dossier, fichiers } = ouvrir({ dossier: new Dossier({ acces: 'prompt' }) });
    await s.evaluer('verifierSauvegarde()');
    assert.equal(dossier.demandes, 0, 'aucune question sans clic');
    assert.ok(rappel(s).textContent.includes('Aucune sauvegarde enregistrée'));
    await s.cliquer(rappel(s));
    await s.attendre(20);
    assert.equal(dossier.demandes, 1);
    assert.equal(Object.keys(dossier.fichiers).length, 1);
    assert.equal(fichiers.telechargements.length, 0);
    assert.ok(!rappel(s), 'rappel retiré');
});

test('accès refusé : la sauvegarde est téléchargée', async () => {
    const { s, fichiers } = ouvrir({ dossier: new Dossier({ acces: 'prompt', accorde: false }) });
    await s.evaluer('verifierSauvegarde()');
    await s.cliquer(rappel(s));
    await s.attendre(20);
    assert.deepEqual(fichiers.telechargements.map(t => t.nom), ['sauvegarde_2026-06-15.json']);
});

test('la date d’un autre appareil évite le rappel pendant 7 jours', async () => {
    const jour = (n) => ouvrir({ serveur: ouvrirSession().ctx.Date.now() - n * JOUR });
    const recente = jour(6);
    await recente.s.evaluer('verifierSauvegarde()');
    assert.ok(!rappel(recente.s));
    const ancienne = jour(8);
    await ancienne.s.evaluer('verifierSauvegarde()');
    assert.match(rappel(ancienne.s).textContent, /Dernière sauvegarde le 0?7\.0?6\.2026/);
});

test('premier clic : choix du dossier, première copie et carte des Paramètres', async () => {
    const { s, maintenant } = ouvrir();
    const choisi = new Dossier();
    s.ctx.showDirectoryPicker = async () => choisi;
    await s.evaluer('verifierSauvegarde()');
    await s.cliquer(rappel(s));
    await s.cliquer('#modal [data-click="sauvegarde-dossier"]');
    await s.attendre(20);
    assert.equal(Object.keys(choisi.fichiers).length, 1);
    assert.equal(s.evaluer('Sauvegarde.dossier.ecriteLe'), maintenant);
    s.evaluer("navigateTo('parametres')");
    assert.ok(s.ctx.document.getElementById('content').textContent.includes('Copie chaque semaine dans « Copies ThéCol »'));
});

test('suppression d’un exercice : copie d’abord, abandon si elle échoue, case décochable', async () => {
    const supprimer = async (preparer) => {
        const o = ouvrir();
        await preparer(o);
        o.s.evaluer("navigateTo('comptabilite')");
        await o.s.cliquer('[data-click="compta-exercice-supprimer"]');
        await o.s.attendre(10);
        return o;
    };
    const faite = await supprimer(() => {});
    await faite.s.confirmer();
    await faite.s.attendre(20);
    assert.equal(faite.fichiers.telechargements.length, 1);
    const copie = JSON.parse(await faite.fichiers.telechargements[0].blob.text());
    assert.equal(copie.compta_exercices.length, 1, 'copie prise avant la suppression');
    assert.equal(faite.s.evaluer("DB.get('compta_exercices').length"), 0);

    const ratee = await supprimer(({ s }) => { s.ctx.URL.createObjectURL = () => { throw new Error('disque plein'); }; });
    await ratee.s.confirmer();
    await ratee.s.attendre(20);
    assert.deepEqual(ratee.s.changementsLocaux(), {});
    assert.ok(ratee.s.toasts().some(t => t.includes('Action annulée')));

    const sans = await supprimer(() => {});
    await sans.s.cocher('#__confirmSauvegarde', false);
    await sans.s.confirmer();
    await sans.s.attendre(20);
    assert.equal(sans.fichiers.telechargements.length, 0);
    assert.equal(sans.s.evaluer("DB.get('compta_exercices').length"), 0);
});
