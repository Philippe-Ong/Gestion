// =============================================================================
// Synchronisation V11 — état local : configuration Firebase, état V11, file
// d'opérations hors ligne, fusion à trois voies, n° de lot réservés, validation
// des identifiants. Chargé juste après app-core.js.
// =============================================================================

// Configuration Firebase (v14.9, auparavant dans index.html). Les clés Firebase côté client
// sont publiques par conception : n'ajoutez PAS de clés serveur ici. L'authentification
// utilise un compte technique fixe (Email/Password) ; le mot de passe est saisi sur l'écran
// de verrouillage, jamais stocké dans le code. La session est conservée par
// browserLocalPersistence, ce qui permet un démarrage hors ligne.
window.firebaseReady = false;

const FIREBASE_AUTH_EMAIL = 'gestion@thecol.ch';

const firebaseConfig = {
    apiKey: "AIzaSyDnENEDX6e9P3KLkuY85qTpSNuAUy3Cb7Y",
    authDomain: "thecol-gestion.firebaseapp.com",
    projectId: "thecol-gestion",
    storageBucket: "thecol-gestion.firebasestorage.app",
    messagingSenderId: "882272705805",
    appId: "1:882272705805:web:542b45499ff27b12a4e444",
    measurementId: "G-E67CGE3Y57"
};

// V11 — Firestore collaborative sync (one document per record)
const V11 = {
    VERSION: 11,
    SYNC_META_COLLECTION: 'syncMeta',
    SCHEMA_DOC: 'schema',
    TABLES_COLLECTION: 'tables',
    RECORDS_SUBCOLLECTION: 'records',
    LOCK_DOC: 'migrationLock',
    LOCK_EXPIRY_MS: 30000,
    QUEUE_KEY: 'thecol_v11_queue',
    READY_KEY: 'thecol_v11_ready',
    VERSIONS_KEY: 'thecol_v11_versions',
    // Internal state
    _sessionId: generateId(),  // unique per session for lock ownership
    _syncIssues: new Map(),
    _liveTables: new Set(),
    _lastConfirmedAt: null,
    _queueSize: 0,
    _listeners: {},            // { table: unsubscribeFn }
    _localCache: {},           // { table: [records] } — shadow copy for snapshot merge
    _versions: {},             // { table: { recordId: _version } } — last known remote version per record
    _debounceTimer: null,
    _pendingRender: false,   // rendu différé car un champ de saisie dans #content est actif
    _isReady: false,
    _flushPromise: null,       // serializes v11FlushQueue calls
    _legacyWritesPending: 0,
    _bootPromise: null,        // serializes v11BootFirebase calls
    _conflictNotified: new Set(), // Set of "table/recordId" notified once per session
    _bootstrapping: false,    // true during boot before first remote load when ready locally
    _migrating: false,         // true during migration (lock acquired → finally)
    _memoryProtectedTables: new Set(), // tables whose queue could not be persisted; no pull/snapshot
    _base: {},                 // { table: { recordId: record } } — dernier état serveur connu (fusion 3 voies)
    _majMaxSession: null,      // plus grande heure serveur (ms) lue pendant cette session
    _conflicts: []             // journal des conflits de champs détectés pendant la session
};

// Early init: enable v11 queuing BEFORE bootLocal runs so all local changes go to queue.
// Read persisted ready flag to set _isReady, but always set _bootstrapping so writes queue.
if (localStorage.getItem(V11.READY_KEY) === '1') {
    V11._isReady = true;
}
V11._bootstrapping = true;

const SHARED_LOGOUT_KEY = 'thecol_logout_pending';
const SHARED_LOGOUT_DONE = 'done';
const deconnexionPartageeEnCours = () => localStorage.getItem(SHARED_LOGOUT_KEY) !== null;

// Helpers pour le suivi des tables non synchronisées (hors-band, pas dans ALL_TABLES)
const getDirtyTables = () => {
    try { return JSON.parse(localStorage.getItem('thecol_dirty_tables') || '[]'); }
    catch { return []; }
};
const markDirty = (key) => {
    const dirty = getDirtyTables();
    if (!dirty.includes(key)) { dirty.push(key); localStorage.setItem('thecol_dirty_tables', JSON.stringify(dirty)); }
};
const unmarkDirty = (key) => {
    const dirty = getDirtyTables().filter(k => k !== key);
    localStorage.setItem('thecol_dirty_tables', JSON.stringify(dirty));
};

// V11 — Persistent offline operation queue (localStorage)
const v11Groupe = op => ['stock', 'reglement', 'hygiene', 'pointage'].includes(op.type);

const v11ValidConflictFields = fields => Array.isArray(fields) && fields.length > 0
    && fields.every(field => typeof field === 'string' && field !== 'id');

const v11GetQueue = () => {
    try {
        const queue = JSON.parse(localStorage.getItem(V11.QUEUE_KEY) ?? '[]');
        if (!Array.isArray(queue) || queue.some(op => !op || !op.table || !op.recordId || !op.id ||
            (op.resolvedFields !== undefined && !v11ValidConflictFields(op.resolvedFields)) ||
            (op.blockedReason === 'field-conflict' && (op.type !== 'upsert'
                || op.record?.id !== op.recordId || op.base?.id !== op.recordId
                || op.fieldConflict?.remote?.id !== op.recordId || !v11ValidConflictFields(op.fieldConflict.fields))) ||
            (op.type === 'reglement' && (!Array.isArray(op.exercices) || !op.exercices.length)) ||
            (v11Groupe(op) && (!Array.isArray(op.changes) || !op.changes.length ||
                op.changes.some(c => !c || !ALL_TABLES.includes(c.table) || !c.recordId ||
                    (c.record !== null && c.record?.id !== c.recordId) || (c.base !== null && c.base?.id !== c.recordId)))))) {
            throw new Error('File locale invalide');
        }
        V11._queueSize = queue.length;
        return queue;
    } catch (e) {
        console.error('[V11] Lecture de la file impossible', e);
        if (V11._memoryProtectedTables.size < ALL_TABLES.length) {
            ALL_TABLES.forEach(v11ProtectTable);
            showToast('File locale illisible. Synchronisation suspendue pour préserver les données de cet appareil.', 'error');
        }
        return [];
    }
};

const v11SetQueue = (queue) => {
    try {
        localStorage.setItem(V11.QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {
        console.error('[V11] Queue write error:', e);
        return false;
    }
    V11._queueSize = queue.length;
    v11UpdateSyncStatus();
    return true;
};

const v11SaveVersions = () => {
    try { localStorage.setItem(V11.VERSIONS_KEY, JSON.stringify(V11._versions)); }
    catch (e) { console.error('[V11] Versions save error:', e); }
};
const v11LoadVersions = () => {
    try {
        const raw = localStorage.getItem(V11.VERSIONS_KEY);
        if (raw) V11._versions = JSON.parse(raw);
        // Ensure object structure
        for (const table of ALL_TABLES) {
            if (!V11._versions[table] || typeof V11._versions[table] !== 'object') V11._versions[table] = {};
        }
    } catch (e) { console.warn('[V11] Load versions error:', e); }
};

/* Merge semantics for the operation queue:
   - upsert after delete for same recordId → remove delete, keep upsert
   - delete after upsert for same recordId → keep delete, remove upsert
   Two successive upserts for same recordId → keep the latest (replace in place)
*/
const v11MergeOp = (queue, newOp, positions, baseLocale = null) => {
    const idx = positions
        ? (positions.get(newOp.recordId) ?? -1)
        : queue.findIndex(op => op.table === newOp.table && op.recordId === newOp.recordId);
    if (idx !== -1) {
        const existing = queue[idx];
        const existingHasBase = Object.prototype.hasOwnProperty.call(existing, 'base');
        const originalBase = existingHasBase ? existing.base : null;
        const baseCaptured = existing.baseCaptured === true || !!existing.base;
        if (existing.blockedReason) newOp.blockedReason = existing.blockedReason;
        // delete after upsert → keep the delete, preserve knownVersion + base
        if (newOp.type === 'delete' && existing.type === 'upsert') {
            newOp.id = generateId(); // fresh id so flush removal is safe
            newOp.knownVersion = existing.knownVersion;
            newOp.base = originalBase;
            newOp.baseCaptured = baseCaptured;
            queue[idx] = newOp;
            return;
        }
        // upsert after delete → replace delete with upsert, preserve knownVersion + base
        if (newOp.type === 'upsert' && existing.type === 'delete') {
            newOp.id = generateId(); // fresh id so flush removal is safe
            newOp.knownVersion = existing.knownVersion;
            newOp.base = originalBase;
            newOp.baseCaptured = baseCaptured;
            // Recréation (v15.1) : si la suppression en attente a déjà été appliquée par le
            // serveur sans que l'appareil le sache, la fiche absente est créée, pas refusée
            newOp.recreation = true;
            queue[idx] = newOp;
            return;
        }
        // upsert after upsert → keep the OLDEST knownVersion AND the OLDEST base
        // (état serveur au moment de la première modification locale), et créer un
        // nouvel op.id pour que le flush ne retire que l'opération fusionnée.
        if (newOp.type === 'upsert' && existing.type === 'upsert') {
            const oldestKnownVersion = existing.knownVersion !== null ? existing.knownVersion : newOp.knownVersion;
            if (baseLocale && originalBase && newOp.base) {
                const base = new Map(Object.entries(originalBase));
                for (const field of v11ChangedFields(baseLocale, newOp.record)) {
                    if (!v11Equal(v11Field(originalBase, field), v11Field(existing.record, field))) continue;
                    if (Object.hasOwn(newOp.base, field)) base.set(field, newOp.base[field]);
                    else base.delete(field);
                }
                newOp.base = Object.fromEntries(base);
            } else {
                newOp.base = originalBase;
            }
            if (baseLocale) newOp.record = v11MergeRecord(baseLocale, newOp.record, existing.record).record;
            newOp.id = generateId(); // fresh id so flush removal is safe
            newOp.knownVersion = oldestKnownVersion;
            newOp.baseCaptured = baseCaptured;
            if (existing.resolvedFields) newOp.resolvedFields = existing.resolvedFields;
            if (existing.recreation) newOp.recreation = true;
            queue[idx] = newOp;
            return;
        }
        // delete after delete → no-op, already deleted
        return;
    }
    positions?.set(newOp.recordId, queue.length);
    queue.push(newOp);
};

// --- V11 — Fusion à trois voies (base serveur / local / distant) ---
// Empêche d'écraser un champ modifié par un autre appareil :
//   - champ modifié seulement localement  → valeur locale
//   - champ modifié seulement à distance  → valeur distante
//   - champ modifié des deux côtés avec la même valeur → valeur commune
//   - champ modifié différemment des deux côtés → conflit explicite (locale conservée)
const v11Clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// Égalité profonde indépendante de l'ordre des clés (JSON.stringify en dépendrait).
const v11Equal = (a, b) => {
    if (a === b) return true;
    if (a === null || b === null || a === undefined || b === undefined) return false;
    if (typeof a !== typeof b) return false;
    if (typeof a !== 'object') return false;
    const aArr = Array.isArray(a);
    if (aArr !== Array.isArray(b)) return false;
    if (aArr) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!v11Equal(a[i], b[i])) return false;
        return true;
    }
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
        if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
        if (!v11Equal(a[k], b[k])) return false;
    }
    return true;
};

const v11Field = (record, name) => Object.hasOwn(record || {}, name) ? record[name] : undefined;

const v11ChangedFields = (base, record) => [...new Set([...Object.keys(base), ...Object.keys(record)])]
    .filter(field => !v11Equal(v11Field(base, field), v11Field(record, field)));

// Retourne { record, conflicts } où conflicts liste les champs divergents.
const v11MergeRecord = (base, local, remote) => {
    const conflicts = [];
    if (!base) return { record: v11Clone(local), conflicts };
    if (!local) return { record: v11Clone(remote), conflicts };
    if (!remote) return { record: v11Clone(local), conflicts };
    const out = new Map();
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const k of keys) {
        const hasB = Object.prototype.hasOwnProperty.call(base, k);
        const hasL = Object.prototype.hasOwnProperty.call(local, k);
        const hasR = Object.prototype.hasOwnProperty.call(remote, k);
        const b = hasB ? base[k] : undefined;
        const l = hasL ? local[k] : undefined;
        const r = hasR ? remote[k] : undefined;
        if (l === undefined && r === undefined) continue;
        const localChanged = !v11Equal(l, b);
        const remoteChanged = !v11Equal(r, b);
        if (!localChanged) {
            if (hasR) out.set(k, v11Clone(r));
        } else if (!remoteChanged) {
            if (hasL) out.set(k, v11Clone(l));
        } else if (v11Equal(l, r)) {
            if (hasL) out.set(k, v11Clone(l));
        } else {
            if (hasL) out.set(k, v11Clone(l));
            conflicts.push(k);
        }
    }
    return { record: Object.fromEntries(out), conflicts };
};

const v11GetBase = (table, recordId) => {
    const t = V11._base[table];
    if (!t) return null;
    const rec = t[recordId];
    return rec === undefined ? null : rec;
};

const v11SetBase = (table, recordId, record) => {
    if (!V11._base[table]) V11._base[table] = {};
    if (record === null || record === undefined) delete V11._base[table][recordId];
    else V11._base[table][recordId] = v11Clone(record);
};

const v11SetBaseFromRemote = (table, records) => {
    const map = {};
    for (const r of (records || [])) {
        if (r && typeof r.id === 'string' && r.id) map[r.id] = v11Clone(r);
    }
    V11._base[table] = map;
};

// Aligne le cache local sur le résultat fusionné, uniquement si l'enregistrement
// local n'a pas été modifié entre-temps (sinon le listener réconciliera).
const v11ApplyMergedLocal = (table, recordId, localBefore, merged) => {
    if (v11Equal(localBefore, merged)) return;
    const current = DB.get(table);
    const idx = current.findIndex(r => r && r.id === recordId);
    if (idx === -1) return;
    if (!v11Equal(current[idx], localBefore)) return;
    current[idx] = v11Clone(merged);
    DB._applyRemoteSnapshot(table, current);
};

const v11StopListener = (table) => {
    V11._liveTables.delete(table);
    const unsubscribe = V11._listeners[table];
    delete V11._listeners[table];
    if (typeof unsubscribe === 'function') {
        try { unsubscribe(); }
        catch (e) { console.error('[V11] Arrêt de l’abonnement impossible', table, e); }
    }
};

const v11ProtectTable = (table) => {
    V11._memoryProtectedTables.add(table);
    v11EcrireCurseur(table, null);
    v11StopListener(table);
    v11UpdateSyncStatus();
};

const v11ChangesOf = op => v11Groupe(op) ? op.changes : [op];

const v11PendingRecords = (queue = v11GetQueue()) => queue.flatMap(v11ChangesOf);

const v11ClesSerialisation = op => {
    const cles = v11ChangesOf(op).map(c => c.table + '/' + c.recordId);
    if (op.type === 'pointage') cles.push(...v11ClesSerialisationPointage(op));
    return cles;
};

const v11OpProtected = op => v11ChangesOf(op).some(change => V11._memoryProtectedTables.has(change.table));

const v11TableDiff = (table, prev, data, wasInvalid = false, force = false) => {
    const previous = new Map(prev.filter(Boolean).map(r => [r.id, r]));
    const changes = [];
    for (const record of data) {
        const old = previous.get(record.id);
        if (wasInvalid || force || !old || !v11Equal(old, record)) {
            changes.push({ table, recordId: record.id, type: 'upsert', record, base: old || null });
        }
        previous.delete(record.id);
    }
    if (!wasInvalid) {
        for (const old of previous.values()) {
            if (typeof old.id === 'string' && old.id.trim()) {
                changes.push({ table, recordId: old.id, type: 'delete', record: null, base: old });
            }
        }
    }
    return changes;
};

const v11PrepareQueue = (table, prev, data, wasInvalid = false, force = false, edition = null) => {
    const queue = v11GetQueue();
    if (V11._memoryProtectedTables.has(table)) throw new Error('Table protégée');
    const changes = v11TableDiff(table, prev, data, wasInvalid, force);
    if (edition) {
        const { base, record } = edition;
        const index = changes.findIndex(change => change.recordId === record.id);
        if (index !== -1) changes.splice(index, 1);
        if (!v11Equal(base, record)) changes.push({ table, recordId: record.id, type: 'upsert', record, base });
    }
    if (!changes.length) return null;
    const positions = new Map();
    const reserved = new Set();
    queue.forEach((op, index) => {
        if (v11Groupe(op)) {
            for (const item of op.changes) if (item.table === table) reserved.add(item.recordId);
        } else if (op.table === table) positions.set(op.recordId, index);
    });
    for (const change of changes) {
        const { recordId } = change;
        if (queue[positions.get(recordId)]?.blockedReason === 'field-conflict') {
            const error = new Error('Cette fiche est en conflit. Choisissez d’abord les valeurs à conserver dans Paramètres.');
            error.pendingStock = true;
            throw error;
        }
        if (reserved.has(recordId)) {
            const error = new Error(`Un mouvement concernant « ${table} » attend la synchronisation. Vérifiez la file avant de réessayer.`);
            error.pendingStock = true;
            throw error;
        }
        const knownVersion = V11._versions[table]?.[recordId] ?? null;
        const editionExplicite = edition?.record.id === recordId;
        v11MergeOp(queue, {
            ...change, id: generateId(), timestamp: Date.now(), knownVersion,
            base: editionExplicite ? change.base : v11GetBase(table, recordId) || change.base, baseCaptured: true
        }, positions, change.base);
    }
    return queue;
};

const v11ContexteComptable = (ex, changements) => {
    const numeros = new Set(changements.flatMap(c => [c.base, c.record]).filter(e => e?.annee === ex.annee)
        .flatMap(e => [comptaNum(e.debit), comptaNum(e.credit)]));
    return {
        id: ex.id, annee: ex.annee, debut: ex.debut, fin: ex.fin,
        creances: comptaNum(ex.compteCreances), dettes: comptaNum(ex.compteDettes),
        comptes: ex.comptes.filter(c => comptaCompteActif(c) && numeros.has(comptaNum(c.numero)))
            .map(c => [comptaNum(c.numero), c.classe, c.nom])
    };
};

const v11JournalChangeDeNumero = ({ table, base, record, recreation }) => table === 'compta_ecritures' && record
    && (!!recreation || !base || base.annee !== record.annee || base.ligne !== record.ligne);

const v11JournalLigneValide = ligne => Number.isSafeInteger(ligne)
    && ligne >= COMPTA_XLSX.journal[0] && ligne <= COMPTA_XLSX.journal[1];

const v11RefJournal = annee => {
    if (!Number.isSafeInteger(annee) || annee <= 0) throw new Error('Exercice du journal invalide');
    const { doc } = window.firebaseApi;
    return doc(window.firebaseDb, V11.SYNC_META_COLLECTION, 'journal-' + annee);
};

const v11PreparerJournal = async annee => {
    const ref = v11RefJournal(annee);
    const snap = await window.firebaseApi.getDoc(ref);
    if (!v11ServerSnapshot(snap)) throw new Error('Index du journal non confirmé');
    if (snap.exists()) return { ref };
    return { ref, initial: await v11IndexJournalServeur(annee) };
};

// Index des numéros du journal d'un exercice, recalculé depuis les écritures du serveur
const v11IndexJournalServeur = async annee => {
    const { getDocsFromServer, query, where } = window.firebaseApi;
    const existantes = await getDocsFromServer(query(v11GetRecordsCollRef('compta_ecritures'), where('record.annee', '==', annee)));
    if (!v11ServerSnapshot(existantes)) throw new Error('Numéros du journal non confirmés');
    const docs = [];
    existantes.forEach(lecture => docs.push(lecture));
    const validation = v11ValidateSnapshotBuffer(docs, 'compta_ecritures');
    if (!validation.valid) throw new Error(validation.reason);
    const lignes = {};
    let derniere = COMPTA_XLSX.journal[0] - 1;
    for (const e of validation.records) {
        if (e.annee !== annee || !v11JournalLigneValide(e.ligne)) continue;
        (lignes[e.ligne] ??= []).push(e.id);
        derniere = Math.max(derniere, e.ligne);
    }
    return { derniere, lignes };
};

const v11LireJournal = async (transaction, { ref, initial }) => {
    const snap = await transaction.get(ref);
    const index = snap.exists() ? snap.data() : initial;
    if (!index || !Number.isSafeInteger(index.derniere) || !index.lignes || typeof index.lignes !== 'object' || Array.isArray(index.lignes)) {
        throw new Error('Index des numéros du journal invalide');
    }
    return { ref, index };
};

const v11ReserverLigneJournal = (journal, ecriture, automatique) => {
    const { index } = journal;
    const ligne = automatique ? index.derniere + 1 : ecriture.ligne;
    if (!v11JournalLigneValide(ligne)) {
        return automatique ? `Le journal ${ecriture.annee} est plein.` : 'Le numéro est hors des lignes du journal Excel.';
    }
    const titulaires = index.lignes[ligne] || [];
    if (titulaires.some(id => id !== ecriture.id)) {
        return `Le n° ${ecriture.annee}-${ligne} appartient déjà à une autre écriture.`;
    }
    index.lignes[ligne] = [ecriture.id];
    index.derniere = Math.max(index.derniere, ligne);
    ecriture.ligne = ligne;
    return '';
};

// --- N° de lot réservés à « Confirmer » (cuves de l'Hygiène, v14.7) ---
// La confirmation réserve, pour un arôme sans lot connu, un n° au-delà de tous ceux connus.
// Le serveur relève le compteur de lots jusqu'à ce n° (renuméroté s'il est déjà pris), puis
// le donne au lot produit, quel que soit l'ordre dans lequel les brassins sont validés.
const v11NouvellesReservations = (changes, hygieneAvant) => {
    const max = maxLotNumero(DB.get('lots'), DB.get('history'), undefined, undefined, hygieneAvant);
    const reservations = new Map();
    for (const { table, record } of changes) {
        if (table !== 'hygiene' || record?.type !== 'production' || !Array.isArray(record.cuves)) continue;
        for (const cuve of record.cuves) {
            const numero = String(cuve.numLot ?? '').trim();
            if (!/^\d+$/.test(numero) || parseInt(numero, 10) <= max || reservations.has(normLotNumero(numero))) continue;
            reservations.set(normLotNumero(numero), { numero, arome: cuve.arome, hygieneId: record.id });
        }
    }
    return [...reservations.values()];
};

// Fiche d'hygiène du jour qui a réservé le n° de ce lot (même arôme, même date)
const v11ReservationDuLot = (lot) => {
    const numero = normLotNumero(lot?.numLot);
    const fiche = (DB.get('hygiene') || []).find(r => r.type === 'production' && r.date === lot.dateProduction
        && Array.isArray(r.cuves) && r.cuves.some(c => c.arome === lot.arome && normLotNumero(c.numLot) === numero));
    return fiche ? fiche.id : '';
};

// N° que la fiche d'hygiène du serveur réserve pour ce lot (0 : aucun)
const v11NumeroReserve = (snap, lot) => {
    const fiche = snap?.exists() ? snap.data().record : null;
    if (!lot || fiche?.type !== 'production' || fiche.date !== lot.dateProduction || !Array.isArray(fiche.cuves)) return 0;
    const cuve = fiche.cuves.find(c => c.arome === lot.arome && /^\d+$/.test(String(c.numLot ?? '').trim()));
    return cuve ? parseInt(String(cuve.numLot).trim(), 10) : 0;
};

// Réservations déjà prises sur le serveur : n° suivants, dans l'ordre
const v11RenumeroterReservations = (reservations, previous) => {
    let max = previous;
    const renumerotes = [];
    [...reservations].sort((a, b) => Number(a.numero) - Number(b.numero)).forEach(r => {
        const numero = parseInt(r.numero, 10);
        if (numero > max) { max = numero; return; }
        max += 1;
        renumerotes.push({ ...r, apres: String(max).padStart(6, '0') });
    });
    return { renumerotes, max };
};

const v11RenommerCuves = (fiche, renumerotes) => {
    if (fiche?.type !== 'production' || !Array.isArray(fiche.cuves)) return fiche;
    const noms = new Map(renumerotes.filter(r => r.hygieneId === fiche.id).map(r => [normLotNumero(r.numero), r.apres]));
    if (!noms.size || !fiche.cuves.some(c => noms.has(normLotNumero(c.numLot)))) return fiche;
    return { ...fiche, cuves: fiche.cuves.map(c => (noms.has(normLotNumero(c.numLot)) ? { ...c, numLot: noms.get(normLotNumero(c.numLot)) } : c)) };
};

// Après une renumérotation : fiche locale et mouvements d'hygiène en attente
const v11ReporterReservations = (renumerotes, queue) => {
    for (const pending of queue) {
        if (pending.type !== 'hygiene' || pending.blockedReason) continue;
        for (const change of pending.changes) {
            if (change.table !== 'hygiene') continue;
            change.record = v11RenommerCuves(change.record, renumerotes);
            change.base = v11RenommerCuves(change.base, renumerotes);
        }
    }
    if (!DB._applyRemoteSnapshot('hygiene', DB.get('hygiene').map(r => v11RenommerCuves(r, renumerotes)))) return false;
    renumerotes.forEach(r => showToast(`Cuves ${r.arome} : n° de lot #${r.apres} (le #${formatLotNumero(r.numero)} était déjà pris).`, 'warning'));
    return true;
};

const v11SaveGroup = (action, data, snapshot, queue) => {
    const tables = Object.keys(data);
    const changes = tables.flatMap(table => {
        const raw = snapshot['thecol_' + table].raw;
        return v11TableDiff(table, JSON.parse(raw ?? '[]'), data[table]);
    });
    if (!changes.length) return true;
    if (tables.some(table => v11GetInvalidTables().includes(table) || getDirtyTables().includes(table))) {
        throw new Error('Données locales à synchroniser avant ce mouvement');
    }
    const keys = new Set(changes.map(c => c.table + '/' + c.recordId));
    if (queue.some(op => !v11Groupe(op) && keys.has(op.table + '/' + op.recordId))) {
        showToast('Une modification de ces données attend la synchronisation. Relancez Sync avant de réessayer.', 'warning');
        return false;
    }
    const main = changes.find(c => c.table === 'lots') || changes[0];
    const op = {
        id: generateId(), type: 'stock', action, table: main.table, recordId: main.recordId,
        timestamp: Date.now(), changes
    };
    if (changes.some(c => c.table === 'pointages')) op.type = 'pointage';
    if (tables.length === 1 && main.table === 'hygiene') op.type = 'hygiene';
    // Écritures du journal, seules ou avec la facture de leur BL : le serveur réserve leurs numéros
    if (op.type === 'stock' && changes.some(c => c.table === 'compta_ecritures')) {
        op.type = 'reglement';
        const annees = new Set(changes.filter(c => c.table === 'compta_ecritures')
            .flatMap(c => [c.base?.annee, c.record?.annee]).filter(Boolean));
        op.exercices = comptaExercices().filter(ex => annees.has(ex.annee)).map(ex => v11ContexteComptable(ex, changes));
        if (op.exercices.length !== annees.size) throw new Error('Exercice de l’écriture introuvable');
    }
    if (action === 'production' || action === 'ajout') {
        const number = main.record?.numLot;
        const existing = JSON.parse(snapshot.thecol_lots.raw || '[]');
        if (number && !existing.some(l => normLotNumero(getLotNumero(l)) === normLotNumero(number))) {
            op.provisional = number;
            const reservation = action === 'production' && v11ReservationDuLot(main.record);
            if (reservation) op.reservation = reservation;
        }
    }
    if (op.type === 'hygiene') {
        const reservations = v11NouvellesReservations(changes, JSON.parse(snapshot.thecol_hygiene.raw || '[]'));
        if (reservations.length) op.reservations = reservations;
    }
    const ops = op.type === 'pointage' ? v11GroupesPointage(op) : [op];
    if (deconnexionPartageeEnCours()) return false;
    if (!v11SetQueue([...queue, ...ops])) throw new Error('Mouvement non enregistré dans la file');
    for (const table of tables) localStorage.setItem('thecol_' + table, JSON.stringify(data[table]));
    if (window.firebaseReady && window.firebaseDb) setTimeout(() => v11FlushQueue(), 0);
    return true;
};

// --- V11 — Centralized Firestore ID validation ---
// Returns null if valid, or a French error string if invalid.
// When `seen` is provided, also checks uniqueness.
const v11ValidateId = (id, seen) => {
    if (!id || typeof id !== 'string' || id.trim() === '') {
        return 'ID absent ou invalide';
    }
    const trimmed = id.trim();
    // Strict trim check — the persisted id must equal its trimmed form
    if (id !== trimmed) {
        return `L'ID « ${id} » contient des espaces en début ou fin`;
    }
    if (trimmed.includes('/')) {
        return `L'ID « ${trimmed} » contient '/' (invalide pour Firestore)`;
    }
    if (trimmed === '.' || trimmed === '..') {
        return `L'ID « ${trimmed} » est interdit (Firestore)`;
    }
    if (/^__.*__$/.test(trimmed)) {
        return `L'ID « ${trimmed} » utilise le préfixe réservé __`;
    }
    // Allow-list : lettres, chiffres, _, :, -, . (1-128 caractères)
    if (!/^[a-zA-Z0-9_:\-.]{1,128}$/.test(trimmed)) {
        return `L'ID « ${trimmed} » contient des caractères non autorisés. Seuls les lettres, chiffres, _, :, -, . sont acceptés (1-128 caractères). Données conservées localement mais synchronisation bloquée.`;
    }
    if (seen) {
        if (seen.has(trimmed)) {
            return `ID dupliqué « ${trimmed} »`;
        }
        seen.add(trimmed);
    }
    return null; // valid
};

// V11 — Validate a full table's records before diff/queue.
// Returns { valid: true } or { valid: false, reason: '...' }
const v11ValidateTable = (table, data) => {
    if (!Array.isArray(data)) return { valid: false, reason: 'Les données doivent être un tableau' };
    const seen = new Set();
    for (const rec of data) {
        const err = v11ValidateId(rec && rec.id, seen);
        if (err) return { valid: false, reason: err };
    }
    return { valid: true };
};

// V11 — Validate dirty tables from raw localStorage BEFORE any push or merge.
// Reads raw JSON (never DB.get which silently returns [] on corruption),
// validates each record's ID, and caches the parsed data for reuse.
// Returns { valid: true, cache: { tableName: [records] } } on success,
// or { valid: false, reason: '...' } on first error (abort).
const v11ValidateDirtyTables = (dirtyTables) => {
    const cache = {};
    for (const key of dirtyTables) {
        if (!ALL_TABLES.includes(key)) continue;
        const raw = localStorage.getItem('thecol_' + key);
        let data = [];
        if (raw !== null) {
            try {
                const parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) {
                    return { valid: false, reason: `Données locales corrompues pour « ${key} » : tableau attendu.`, table: key };
                }
                data = parsed;
            } catch (e) {
                return { valid: false, reason: `Données locales corrompues pour « ${key} » : JSON invalide.`, table: key };
            }
        }
        // Validate every record ID
        const seen = new Set();
        for (const rec of data) {
            const err = v11ValidateId(rec && rec.id, seen);
            if (err) {
                return { valid: false, reason: `${err} dans les données locales de « ${key} ».`, table: key };
            }
        }
        cache[key] = data;
    }
    return { valid: true, cache };
};

// V11 — Track tables whose last DB.set had invalid records.
// Persisted so the constraint survives page reload.
const V11_INVALID_TABLES_KEY = 'thecol_v11_invalid_tables';
const v11GetInvalidTables = () => {
    try { return JSON.parse(localStorage.getItem(V11_INVALID_TABLES_KEY) || '[]'); }
    catch { return []; }
};
const v11MarkTableInvalid = (table) => {
    const list = v11GetInvalidTables();
    if (!list.includes(table)) { list.push(table); localStorage.setItem(V11_INVALID_TABLES_KEY, JSON.stringify(list)); }
    v11EcrireCurseur(table, null);
};
const v11ClearTableInvalid = (table) => {
    const list = v11GetInvalidTables().filter(t => t !== table);
    localStorage.setItem(V11_INVALID_TABLES_KEY, JSON.stringify(list));
};

const snapshotLocalStorage = (keys) => {
    const snap = {};
    for (const k of keys) {
        const raw = localStorage.getItem(k);
        snap[k] = { existed: raw !== null, raw };
    }
    return snap;
};
const restoreLocalStorageSnapshot = (snap) => {
    const keys = Object.keys(snap);
    const delta = key => (snap[key].raw?.length || 0) - (localStorage.getItem(key)?.length || 0);
    try {
        keys.sort((a, b) => delta(a) - delta(b));
        for (const key of keys) {
            const { raw, existed } = snap[key];
            if (localStorage.getItem(key) === raw) continue;
            try {
                if (existed) localStorage.setItem(key, raw);
                else localStorage.removeItem(key);
            } catch (e) {
                console.error('Stockage local, échec de restauration', key, e);
            }
        }
        return keys.every(key => localStorage.getItem(key) === snap[key].raw);
    } catch (e) {
        console.error('Stockage local, vérification impossible', e);
        return false;
    }
};
