// Session connectée pour les tests de parcours : l'app (DOM réel, jeu de données
// de référence) branchée sur un Firestore en mémoire qui contient déjà les mêmes
// fiches, comme après une première synchronisation complète.
'use strict';

const { chargerApp } = require('./charger');
const { creerFirestore, Timestamp } = require('./firestore');
const { jeuDeDonnees } = require('../donnees');

const UN_JOUR = 24 * 3600 * 1000;

const ouvrirSession = ({ tables = jeuDeDonnees(), ...options } = {}) => {
    const app = chargerApp({ tables, dom: true, ...options });
    const { ctx, evaluer, json } = app;
    const maintenant = ctx.Date.now();
    const firestore = creerFirestore({ maintenant: () => ctx.Date.now() });
    const toutes = evaluer('ALL_TABLES');
    for (const table of toutes) {
        for (const record of evaluer(`DB.get(${JSON.stringify(table)})`)) {
            firestore.ecrire(`tables/${table}/records/${record.id}`, {
                record: json(record), _version: 1, updatedAt: Timestamp.fromMillis(maintenant - UN_JOUR)
            });
        }
    }
    ctx.firebaseApi = firestore.api;
    ctx.firebaseDb = firestore.db;
    ctx.firebaseAuth = { isAuthenticated: () => true, signOut: async () => {}, signIn: async () => {} };
    ctx.firebaseReady = true;
    ctx.navigator.onLine = true;
    evaluer(`
        V11._isReady = true;
        V11._bootstrapping = false;
        for (const table of ALL_TABLES) {
            const lignes = DB.get(table);
            v11SetBaseFromRemote(table, lignes);
            V11._versions[table] = Object.fromEntries(lignes.map(r => [r.id, 1]));
        }
    `);

    evaluer('initEventDelegation()');

    const initiales = Object.fromEntries(toutes.map(t => [t, json(evaluer(`DB.get(${JSON.stringify(t)})`))]));

    // Fiches ajoutées, modifiées ou retirées localement depuis l'ouverture
    const changementsLocaux = () => {
        const out = {};
        for (const table of toutes) {
            const avant = new Map(initiales[table].map(r => [r.id, r]));
            const apres = new Map(json(evaluer(`DB.get(${JSON.stringify(table)})`)).map(r => [r.id, r]));
            const ajoutees = [...apres.values()].filter(r => !avant.has(r.id));
            const modifiees = [...apres.values()].filter(r => avant.has(r.id) && JSON.stringify(avant.get(r.id)) !== JSON.stringify(r));
            const retirees = [...avant.keys()].filter(id => !apres.has(id));
            if (ajoutees.length || modifiees.length || retirees.length) out[table] = { ajoutees, modifiees, retirees };
        }
        return out;
    };

    const toasts = () => [...ctx.document.querySelectorAll('#toastContainer .toast')]
        .map(t => `${t.className.replace('toast ', '')} : ${t.textContent.trim()}`);
    const file = () => json(evaluer('v11GetQueue()'));
    const modale = () => ctx.document.getElementById('modal');
    // Laisse passer les promesses et minuteries courtes de l'app
    const attendre = (ms = 0) => new Promise(r => setTimeout(r, ms));

    // Gestes de l'utilisateur, relayés par la délégation d'événements de l'app
    const element = (cible) => {
        const el = typeof cible === 'string' ? ctx.document.querySelector(cible) : cible;
        if (!el) throw new Error(`Élément introuvable : ${cible}`);
        return el;
    };
    const emettre = (el, type) => el.dispatchEvent(new ctx.Event(type, { bubbles: true }));
    const cliquer = async (cible) => {
        emettre(element(cible), 'click');
        await attendre();
    };
    const saisir = async (cible, valeur) => {
        const el = element(cible);
        if (el.tagName === 'SELECT') {
            // linkedom : la valeur d'une liste suit l'option marquée « selected »
            const options = [...el.querySelectorAll('option')];
            if (!options.some(o => o.value === String(valeur))) throw new Error(`Option absente : ${valeur}`);
            for (const o of options) o.toggleAttribute('selected', o.value === String(valeur));
        } else {
            el.value = String(valeur);
        }
        emettre(el, 'input');
        emettre(el, 'change');
        await attendre();
    };
    const cocher = async (cible, coche = true) => {
        const el = element(cible);
        el.checked = coche;
        emettre(el, 'change');
        await attendre();
    };
    // Répond à la fenêtre de confirmation ouverte (confirmDialog)
    const confirmer = (ok = true) => cliquer(ok ? '#__confirmOkBtn' : '#__confirmCancelBtn');

    return { ...app, firestore, changementsLocaux, toasts, file, modale, attendre, element, cliquer, saisir, cocher, confirmer };
};

module.exports = { ouvrirSession };
