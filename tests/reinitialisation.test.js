// Zone dangereuse des Paramètres (app-reinitialisation.js) : mot de passe, remises à
// zéro séparées, numéros, refus ; sur un Firestore en mémoire
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirSession } = require('./outils/session');

const ouvrir = async () => {
    const s = ouvrirSession();
    s.ctx.essais = [];
    s.ctx.firebaseAuth.verifierMotDePasse = async (mdp) => {
        s.ctx.essais.push(mdp);
        if (mdp !== 'bon') throw Object.assign(new Error('non'), { code: 'auth/invalid-credential' });
    };
    s.evaluer("ALL_TABLES.forEach(t => V11._liveTables.add(t)); window._appStarted = true; window.location.hash = '#parametres'; navigateTo('parametres')");
    await s.cliquer('[data-click="reinit-ouvrir"]');
    return s;
};
const choisir = async (s, ...cles) => { for (const cle of cles) await s.cocher(`#reinitForm [value="${cle}"]`); };
const note = (s, cle) => s.ctx.document.querySelector(`[data-note="${cle}"]`).textContent;
const compte = (s, cle) => s.ctx.document.querySelector(`[data-compte="${cle}"]`).textContent;
const bloque = (s) => s.ctx.document.getElementById('reinitBtn').disabled;
const erreur = (s) => s.ctx.document.getElementById('reinitErreur').textContent;
const effacer = async (s, mdp, { sauvegarde = false } = {}) => {
    s.ctx.document.getElementById('reinitSauvegarde').checked = sauvegarde;
    s.ctx.document.getElementById('reinitMotDePasse').value = mdp;
    await s.cliquer('[data-click="reinitialiser"]');
    await s.attendre(30);
};
const envoyer = async (s) => { for (let i = 0; i < 40 && s.file().length; i++) { await s.evaluer('v11FlushQueue()'); await s.attendre(5); } };
const taille = (s, table) => s.evaluer(`DB.get('${table}').length`);
const serveur = (s, table) => [...s.firestore.documents.keys()].filter(c => c.startsWith(`tables/${table}/records/`)).length;

test('mot de passe vide ou faux : rien n’est effacé', async () => {
    const s = await ouvrir();
    assert.ok(bloque(s), 'aucune case cochée');
    await choisir(s, 'inventaire');
    const avant = taille(s, 'inventaire');
    await effacer(s, '');
    assert.match(erreur(s), /saisir le mot de passe/);
    await effacer(s, 'faux');
    assert.equal(erreur(s), 'Mot de passe incorrect.');
    assert.deepEqual([...s.ctx.essais], ['faux']);
    assert.equal(taille(s, 'inventaire'), avant);
    assert.equal(s.file().length, 0);
    assert.equal(s.firestore.ecritures.length, 0);
});

test('une seule partie : l’inventaire, et rien d’autre', async () => {
    const s = await ouvrir();
    await choisir(s, 'inventaire');
    await effacer(s, 'bon');
    await envoyer(s);
    assert.deepEqual(Object.keys(s.changementsLocaux()), ['inventaire']);
    assert.equal(taille(s, 'inventaire'), 0);
    assert.equal(serveur(s, 'inventaire'), 0);
    assert.ok(serveur(s, 'lots') > 0);
});

test('sauvegarde demandée mais refusée : rien n’est effacé', async () => {
    const s = await ouvrir();
    s.ctx.URL = { createObjectURL: () => { throw new Error('disque plein'); } };
    await choisir(s, 'inventaire');
    await effacer(s, 'bon', { sauvegarde: true });
    assert.match(erreur(s), /sauvegarde n’a pas été enregistrée/);
    assert.ok(taille(s, 'inventaire') > 0);
});

test('numéros de lot : suite des numéros conservés, 1 quand il n’en reste aucun', async () => {
    const s = await ouvrir();
    s.firestore.ecrire('syncMeta/numbering-lots', { lastNumber: 150 });
    s.firestore.ecrire('syncMeta/blocage-lot-3', { dateBlocage: '2026-01-01' });
    s.evaluer('noterCompteurLots(150)');
    const max = s.evaluer('maxLotNumero(DB.get("lots"), DB.get("history"), undefined, undefined, undefined, 0)');
    await choisir(s, 'numerosLots');
    assert.equal(compte(s, 'numerosLots'), `prochain : #${String(max + 1).padStart(6, '0')}`);
    assert.match(note(s, 'numerosLots'), /encore utilisés par le stock/);
    await choisir(s, 'lots', 'commandes', 'compta', 'hygiene', 'numerosDocuments');
    assert.equal(compte(s, 'numerosLots'), 'prochain : #000001');
    assert.equal(compte(s, 'numerosDocuments'), 'prochains : commande 00001, BL 00001');
    assert.equal(note(s, 'numerosLots'), '');
    await effacer(s, 'bon');
    await envoyer(s);
    assert.equal(s.file().length, 0);
    assert.deepEqual(s.firestore.lire('syncMeta/numbering-lots'), { lastNumber: 0 });
    assert.deepEqual(s.firestore.lire('syncMeta/numbering-commandes'), { lastNumber: 0 });
    assert.equal(s.firestore.documents.has('syncMeta/blocage-lot-3'), false);
    assert.equal(s.evaluer("nextLotNumero(DB.get('lots'), DB.get('history'))"), '000001');
    for (const t of ['lots', 'history', 'commandes', 'livraisons', 'compta_ecritures', 'compta_exercices', 'hygiene']) assert.equal(serveur(s, t), 0, t);
    assert.ok(taille(s, 'clients') > 0 && taille(s, 'inventaire') > 0);
    // La commande suivante prend le n° 00001
    const numero = await s.evaluer("createNumberedRecord('commandes', { id: 'neuve', clientId: 'c1', items: [], statut: 'en_attente' }).then(r => r.numero)");
    assert.equal(numero, '00001');
});

test('un autre appareil oublie son ancien compteur de lots après une remise à zéro', async () => {
    const s = await ouvrir();
    s.evaluer("['lots', 'history', 'commandes', 'livraisons', 'hygiene'].forEach(t => localStorage.setItem('thecol_' + t, '[]')); noterCompteurLots(150)");
    assert.equal(s.evaluer("nextLotNumero([], [])"), '000151');
    const { onSnapshot } = s.ctx.firebaseApi;
    s.ctx.firebaseApi.onSnapshot = (cible, options, suivant) => onSnapshot(cible, suivant);
    s.evaluer('suivreCompteurLots()');
    s.firestore.ecrire('syncMeta/numbering-lots', { lastNumber: 0 });
    await s.attendre(5);
    assert.equal(s.evaluer("nextLotNumero([], [])"), '000001');
    s.evaluer('arreterCompteurLots()');
});

test('parties liées : refus tant que l’autre partie n’est pas cochée', async () => {
    const s = await ouvrir();
    s.evaluer("DB.set('compta_ecritures', DB.get('compta_ecritures').map((e, i) => (i ? e : { ...e, livraisonId: DB.get('livraisons')[0].id })))");
    await envoyer(s);
    await choisir(s, 'commandes');
    assert.match(note(s, 'commandes'), /BL facturés? : cochez aussi «\sComptabilité\s»/);
    assert.ok(bloque(s));
    await choisir(s, 'compta');
    assert.equal(note(s, 'commandes'), '');
    assert.ok(!bloque(s));
    await s.cocher('#reinitForm [value="commandes"]', false);
    await choisir(s, 'clients', 'aromes', 'employees');
    for (const cle of ['clients', 'aromes', 'employees']) assert.match(note(s, cle), /cochez aussi/, cle);
    assert.ok(bloque(s));
});

test('tout : toutes les tables sauf les formats', async () => {
    const s = await ouvrir();
    await s.cocher('#reinitTout');
    assert.ok(!bloque(s));
    await effacer(s, 'bon');
    await envoyer(s);
    const restantes = s.evaluer('ALL_TABLES.filter(t => DB.get(t).length).join()');
    assert.equal(restantes, 'formats');
    assert.equal(s.file().length, 0);
});

test('pas à jour avec le serveur : refus avant de vérifier le mot de passe', async () => {
    const s = await ouvrir();
    await choisir(s, 'pointages');
    s.evaluer("V11._liveTables.delete('pointages')");
    await effacer(s, 'bon');
    assert.match(erreur(s), /En direct/);
    assert.equal(s.ctx.essais.length, 0);
    assert.ok(taille(s, 'pointages') > 0);
});

// Constaté par l'utilisateur en v15.7 : la synchronisation relancée par la vérification
// du mot de passe faisait croire à un changement de données
test('synchronisation relancée pendant la vérification : l’effacement attend son retour', async () => {
    const s = await ouvrir();
    await choisir(s, 'inventaire');
    s.ctx.firebaseAuth.verifierMotDePasse = async () => {
        s.evaluer("V11._liveTables.clear(); setTimeout(() => ALL_TABLES.forEach(t => V11._liveTables.add(t)), 50)");
        // Les fiches relues du serveur reviennent dans un autre ordre, champs compris
        s.evaluer("DB._applyRemoteSnapshot('inventaire', DB.get('inventaire').reverse().map(i => Object.fromEntries(Object.entries(i).reverse())))");
    };
    await effacer(s, 'bon');
    await s.attendre(300);
    assert.equal(taille(s, 'inventaire'), 0);
});

test('fiche modifiée pendant la vérification : refus seulement pour une partie à effacer', async () => {
    const s = await ouvrir();
    await choisir(s, 'inventaire');
    const modifier = (table) => `DB._applyRemoteSnapshot('${table}', DB.get('${table}').map((r, i) => (i ? r : { ...r, nom: 'Modifié', texte: 'Modifié' })))`;
    s.ctx.firebaseAuth.verifierMotDePasse = async () => { s.evaluer(modifier('inventaire')); };
    await effacer(s, 'bon');
    assert.match(erreur(s), /des données viennent de changer \(Inventaire\)/);
    assert.ok(taille(s, 'inventaire') > 0);
    s.ctx.firebaseAuth.verifierMotDePasse = async () => { s.evaluer(modifier('todos')); };
    await effacer(s, 'bon');
    assert.equal(taille(s, 'inventaire'), 0);
    assert.ok(taille(s, 'todos') > 0);
});
