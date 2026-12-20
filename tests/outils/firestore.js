// Firestore en mémoire, limité à ce que l'app utilise : documents, requêtes
// simples (where, orderBy, limit, startAfter), transactions, lots d'écriture,
// écouteurs et heure serveur. Les écritures sont appliquées dans l'ordre, sans
// concurrence. `ecritures` garde la trace de chaque écriture faite par l'app.
'use strict';

class Timestamp {
    constructor(ms) {
        this.ms = ms;
        this.seconds = Math.floor(ms / 1000);
        this.nanoseconds = (ms % 1000) * 1e6;
    }
    static fromMillis(ms) { return new Timestamp(ms); }
    static fromDate(date) { return new Timestamp(date.getTime()); }
    toMillis() { return this.ms; }
    toDate() { return new Date(this.ms); }
    toJSON() { return { horodatage: new Date(this.ms).toISOString() }; }
}

const HEURE_SERVEUR = Object.freeze({ heureServeur: true });

const cloner = (v) => {
    if (v instanceof Timestamp) return v;
    if (Array.isArray(v)) return v.map(cloner);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloner(x)]));
    return v;
};

const lireChamp = (data, chemin) => chemin.split('.').reduce((o, k) => (o == null ? undefined : o[k]), data);

const comparable = (v) => (v instanceof Timestamp ? v.ms : v);
const comparer = (a, b) => {
    const x = comparable(a);
    const y = comparable(b);
    if (x === y) return 0;
    if (x === undefined || x === null) return -1;
    if (y === undefined || y === null) return 1;
    return x < y ? -1 : 1;
};

const respecte = (data, { champ, op, valeur }) => {
    const v = lireChamp(data, champ);
    if (op === 'in') return valeur.some(x => comparer(v, x) === 0);
    if (op === 'not-in') return v !== undefined && !valeur.some(x => comparer(v, x) === 0);
    if (op === 'array-contains') return Array.isArray(v) && v.some(x => comparer(x, valeur) === 0);
    if (v === undefined) return false;
    const c = comparer(v, valeur);
    switch (op) {
        case '==': return c === 0;
        case '!=': return c !== 0;
        case '<': return c < 0;
        case '<=': return c <= 0;
        case '>': return c > 0;
        case '>=': return c >= 0;
        default: throw new Error(`Opérateur Firestore non géré : ${op}`);
    }
};

const creerFirestore = ({ maintenant }) => {
    const documents = new Map();     // chemin → données
    const ecritures = [];             // { type, chemin, donnees? }
    const ecouteurs = new Set();
    const db = { type: 'firestore' };

    const segments = (args) => args.flatMap(s => String(s).split('/')).filter(Boolean);
    const docRef = (chemin) => {
        const parts = chemin.split('/');
        return { type: 'document', path: chemin, id: parts[parts.length - 1], parentPath: parts.slice(0, -1).join('/') };
    };
    let auto = 0;
    const doc = (parent, ...rest) => {
        if (parent?.type === 'collection') {
            const id = rest.length ? rest.join('/') : `auto-${String(++auto).padStart(4, '0')}`;
            return docRef(`${parent.path}/${id}`);
        }
        return docRef(segments(rest).join('/'));
    };
    const collection = (parent, ...rest) => {
        const base = parent?.type === 'document' ? [parent.path] : [];
        return { type: 'collection', path: [...base, ...segments(rest)].join('/') };
    };
    const query = (ref, ...contraintes) => ({
        type: 'query', path: ref.path, contraintes: [...(ref.contraintes || []), ...contraintes]
    });
    const where = (champ, op, valeur) => ({ genre: 'where', champ, op, valeur });
    const orderBy = (champ, sens = 'asc') => ({ genre: 'orderBy', champ, sens });
    const limit = (n) => ({ genre: 'limit', n });
    const startAfter = (...valeurs) => ({ genre: 'startAfter', valeurs });

    const instantane = (chemin) => {
        const ref = docRef(chemin);
        const data = documents.get(chemin);
        return {
            id: ref.id, ref,
            exists: () => data !== undefined,
            data: () => (data === undefined ? undefined : cloner(data)),
            get: (champ) => (data === undefined ? undefined : cloner(lireChamp(data, champ)))
        };
    };

    const executer = (q) => {
        const contraintes = q.contraintes || [];
        let docs = [...documents.keys()]
            .filter(chemin => docRef(chemin).parentPath === q.path)
            .sort()
            .map(chemin => ({ chemin, data: documents.get(chemin) }));
        for (const c of contraintes.filter(c => c.genre === 'where')) docs = docs.filter(d => respecte(d.data, c));
        const tris = contraintes.filter(c => c.genre === 'orderBy');
        if (tris.length) {
            docs.sort((a, b) => {
                for (const t of tris) {
                    const r = comparer(lireChamp(a.data, t.champ), lireChamp(b.data, t.champ));
                    if (r) return t.sens === 'desc' ? -r : r;
                }
                return 0;
            });
        }
        const apres = contraintes.find(c => c.genre === 'startAfter');
        if (apres) {
            const [premier] = apres.valeurs;
            const index = premier?.ref
                ? docs.findIndex(d => d.chemin === premier.ref.path)
                : docs.findIndex(d => comparer(lireChamp(d.data, tris[0].champ), premier) > 0) - 1;
            docs = index >= -1 ? docs.slice(index + 1) : [];
        }
        const lim = contraintes.find(c => c.genre === 'limit');
        if (lim) docs = docs.slice(0, lim.n);
        return docs.map(d => instantane(d.chemin));
    };

    const resultat = (docs, changements) => ({
        docs, size: docs.length, empty: docs.length === 0,
        forEach: (fn) => docs.forEach(fn),
        docChanges: () => changements || docs.map((d, i) => ({ type: 'added', doc: d, oldIndex: -1, newIndex: i })),
        metadata: { fromCache: false, hasPendingWrites: false }
    });

    const resoudre = (v) => {
        if (v === HEURE_SERVEUR || (v && v.heureServeur === true)) return Timestamp.fromMillis(maintenant());
        if (v instanceof Timestamp) return v;
        if (Array.isArray(v)) return v.map(resoudre);
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resoudre(x)]));
        return v;
    };
    const fusionner = (cible, source) => {
        const out = { ...cible };
        for (const [k, v] of Object.entries(source)) {
            out[k] = v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp)
                && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])
                ? fusionner(out[k], v) : v;
        }
        return out;
    };

    const notifier = () => {
        for (const e of ecouteurs) e.envoyer();
    };
    const appliquer = (ecriture, trace = true) => {
        const { type, ref } = ecriture;
        const avant = documents.get(ref.path);
        if (type === 'set') {
            const donnees = resoudre(cloner(ecriture.donnees));
            documents.set(ref.path, ecriture.options?.merge && avant ? fusionner(avant, donnees) : donnees);
        } else if (type === 'update') {
            if (avant === undefined) {
                const err = new Error(`Document absent : ${ref.path}`);
                err.code = 'not-found';
                throw err;
            }
            const donnees = cloner(avant);
            for (const [chemin, v] of Object.entries(resoudre(cloner(ecriture.donnees)))) {
                const cles = chemin.split('.');
                let o = donnees;
                for (const k of cles.slice(0, -1)) o = (o[k] && typeof o[k] === 'object') ? o[k] : (o[k] = {});
                o[cles[cles.length - 1]] = v;
            }
            documents.set(ref.path, donnees);
        } else if (type === 'delete') {
            documents.delete(ref.path);
        }
        if (trace) {
            ecritures.push(type === 'delete'
                ? { type, chemin: ref.path }
                : { type, chemin: ref.path, donnees: cloner(documents.get(ref.path)) });
        }
    };
    const appliquerTout = (liste) => {
        // Comme Firestore : tout ou rien
        const sauvegarde = new Map(documents);
        const longueur = ecritures.length;
        try {
            for (const e of liste) appliquer(e);
        } catch (err) {
            documents.clear();
            for (const [k, v] of sauvegarde) documents.set(k, v);
            ecritures.length = longueur;
            throw err;
        }
        if (liste.length) notifier();
    };

    const getDoc = async (ref) => instantane(ref.path);
    const getDocs = async (q) => resultat(executer(q));
    const setDoc = async (ref, donnees, options) => appliquerTout([{ type: 'set', ref, donnees, options }]);
    const updateDoc = async (ref, donnees) => appliquerTout([{ type: 'update', ref, donnees }]);
    const deleteDoc = async (ref) => appliquerTout([{ type: 'delete', ref }]);
    const ecrivain = (liste) => ({
        set(ref, donnees, options) { liste.push({ type: 'set', ref, donnees, options }); return this; },
        update(ref, donnees) { liste.push({ type: 'update', ref, donnees }); return this; },
        delete(ref) { liste.push({ type: 'delete', ref }); return this; }
    });
    let transactions = 0;
    const runTransaction = async (_db, fn) => {
        transactions++;
        const liste = [];
        const tx = { ...ecrivain(liste), get: async (ref) => instantane(ref.path) };
        const r = await fn(tx);
        appliquerTout(liste);
        return r;
    };
    const writeBatch = () => {
        const liste = [];
        return { ...ecrivain(liste), commit: async () => appliquerTout(liste) };
    };
    const getCountFromServer = async (q) => {
        const n = executer(q).length;
        return { data: () => ({ count: n }) };
    };
    const onSnapshot = (cible, suivant) => {
        const estDoc = cible.type === 'document';
        let precedent = new Map();
        const e = {
            actif: true,
            envoyer() {
                if (!this.actif) return;
                if (estDoc) {
                    suivant(instantane(cible.path));
                    return;
                }
                const docs = executer(cible);
                const courant = new Map(docs.map(d => [d.ref.path, JSON.stringify(documents.get(d.ref.path))]));
                const changements = [];
                docs.forEach((d, i) => {
                    if (!precedent.has(d.ref.path)) changements.push({ type: 'added', doc: d, oldIndex: -1, newIndex: i });
                    else if (precedent.get(d.ref.path) !== courant.get(d.ref.path)) changements.push({ type: 'modified', doc: d, oldIndex: i, newIndex: i });
                });
                for (const chemin of precedent.keys()) {
                    if (!courant.has(chemin)) changements.push({ type: 'removed', doc: instantane(chemin), oldIndex: 0, newIndex: -1 });
                }
                const premier = precedent.size === 0 && e.premier !== false;
                e.premier = false;
                precedent = courant;
                if (changements.length || premier) suivant(resultat(docs, changements));
            }
        };
        ecouteurs.add(e);
        queueMicrotask(() => e.envoyer());
        return () => { e.actif = false; ecouteurs.delete(e); };
    };

    const api = {
        doc, collection, query, where, orderBy, limit, startAfter,
        getDoc, getDocs, getDocFromServer: getDoc, getDocsFromServer: getDocs,
        setDoc, updateDoc, deleteDoc, writeBatch, runTransaction, onSnapshot,
        serverTimestamp: () => HEURE_SERVEUR, getCountFromServer, Timestamp
    };

    return {
        api, db, documents, ecritures,
        get transactions() { return transactions; },
        // Écriture directe (préparation d'un test), hors trace
        ecrire: (chemin, donnees) => appliquer({ type: 'set', ref: docRef(chemin), donnees }, false),
        lire: (chemin) => cloner(documents.get(chemin)),
        // Écritures de l'app en JSON (horodatages en ISO)
        traceJson: () => JSON.parse(JSON.stringify(ecritures))
    };
};

module.exports = { creerFirestore, Timestamp };
