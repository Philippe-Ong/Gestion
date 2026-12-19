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

const v11JournalChangeDeNumero = ({ table, base, record }) => table === 'compta_ecritures' && record
    && (!base || base.annee !== record.annee || base.ligne !== record.ligne);

const v11JournalLigneValide = ligne => Number.isSafeInteger(ligne)
    && ligne >= COMPTA_XLSX.journal[0] && ligne <= COMPTA_XLSX.journal[1];

const v11PreparerJournal = async annee => {
    if (!Number.isSafeInteger(annee) || annee <= 0) throw new Error('Exercice du journal invalide');
    const { doc, getDoc, getDocsFromServer, query, where } = window.firebaseApi;
    const ref = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, 'journal-' + annee);
    const snap = await getDoc(ref);
    if (!v11ServerSnapshot(snap)) throw new Error('Index du journal non confirmé');
    if (snap.exists()) return { ref };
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
    return { ref, initial: { derniere, lignes } };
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

// Data Storage with Firebase sync
// Tableau rendu par DB.get → contenu brut de la table au moment de la lecture (v14.9).
// Si la table a changé avant DB.set (instantané du serveur, autre onglet, autre écriture),
// seules les fiches que l'appelant a modifiées, ajoutées ou retirées sont appliquées à la
// table actuelle : un tableau gardé pendant une attente n'écrase plus les autres fiches.
const DB_LECTURES = new WeakMap();

const dbRebaser = (key, data) => {
    const lecture = DB_LECTURES.get(data);
    if (!lecture || lecture.key !== key) return data;
    const lu = lecture.raw;
    const actuel = localStorage.getItem('thecol_' + key);
    if (actuel === lu || actuel === null) return data;
    let avant;
    let frais;
    try {
        avant = JSON.parse(lu || '[]');
        frais = JSON.parse(actuel);
    } catch {
        return data;
    }
    if (!Array.isArray(avant) || !Array.isArray(frais)) return data;
    const aId = r => r && typeof r === 'object' && typeof r.id === 'string' && r.id;
    const lus = new Map(avant.filter(aId).map(r => [r.id, r]));
    const resultat = frais.slice();
    const positions = new Map(resultat.map((r, i) => [aId(r) ? r.id : null, i]));
    const gardes = new Set();
    for (const record of data) {
        if (!aId(record)) {
            resultat.push(record);
            continue;
        }
        gardes.add(record.id);
        const ancien = lus.get(record.id);
        if (ancien && v11Equal(ancien, record)) continue;
        const i = positions.get(record.id);
        if (i === undefined) {
            positions.set(record.id, resultat.length);
            resultat.push(record);
        } else {
            resultat[i] = ancien ? v11MergeRecord(ancien, record, resultat[i]).record : record;
        }
    }
    const retires = new Set([...lus.keys()].filter(id => !gardes.has(id)));
    console.info('[DB] Table « ' + key + ' » modifiée depuis sa lecture : seules les fiches changées sont appliquées');
    return retires.size ? resultat.filter(r => !(aId(r) && retires.has(r.id))) : resultat;
};

const DB = {
    // Prevents re-entrant sync when a snapshot writes to localStorage
    _skipSync: false,

    get: (key) => {
        const data = localStorage.getItem('thecol_' + key);
        if (!data) return [];
        try {
            const parsed = JSON.parse(data);
            if (!Array.isArray(parsed)) return [];
            DB_LECTURES.set(parsed, { key, raw: data });
            return parsed;
        } catch (e) {
            console.error('Error parsing data for key ' + key, e);
            showToast('Données corrompues pour « ' + key + ' ». Restaurez depuis Firebase.', 'error');
            return [];
        }
    },

    set: (key, data, edition = null) => {
        const ecrit = Array.isArray(data) ? dbRebaser(key, data) : data;
        const ok = DB._ecrire(key, ecrit, edition);
        if (ok === true && ecrit === data) DB_LECTURES.set(data, { key, raw: localStorage.getItem('thecol_' + key) });
        else if (Array.isArray(data)) DB_LECTURES.delete(data);
        return ok;
    },

    _ecrire: (key, data, edition = null) => {
        // Contrat : renvoie true si l'écriture locale a réussi ET que la préparation
        // de la synchronisation n'a rencontré aucun échec (tableau valide, validation
        // V11 OK, queue persistée pour cette table, pas d'exception dans le calcul
        // différentiel). Renvoie false dans tous les autres cas. Les appelants
        // existants qui ignoraient la valeur de retour continuent à fonctionner
        // inchangés ; les appelants transactionnels (importAllData) peuvent
        // s'appuyer dessus pour décider d'un rollback.
        // 0. Validate input
        if (!Array.isArray(data)) {
            console.error('[V11] DB.set: data must be an array for', key, typeof data);
            showToast('Erreur interne : les données doivent être un tableau', 'error');
            return false;
        }

        const v11Active = !DB._skipSync && (V11._isReady || V11._bootstrapping || V11._migrating);
        const storageKey = 'thecol_' + key;
        if (V11._memoryProtectedTables.has(key)) {
            showToast(`Enregistrement refusé pour « ${key} ». Exportez les données et vérifiez le stockage avant de recharger la page.`, 'error');
            return false;
        }
        try {
            if (deconnexionPartageeEnCours()) return false;
            const raw = localStorage.getItem(storageKey);
            const next = JSON.stringify(data);
            if (v11Active) {
                const validation = v11ValidateTable(key, data);
                if (!validation.valid) {
                    v11MarkTableInvalid(key);
                    localStorage.setItem(storageKey, next);
                    showToast(`Données invalides dans « ${key} » (${validation.reason}). Synchronisation suspendue pour cette table.`, 'error');
                    return false;
                }
                const wasInvalid = v11GetInvalidTables().includes(key);
                const prev = JSON.parse(raw ?? '[]');
                const queue = v11PrepareQueue(key, prev, data, wasInvalid, false, edition);
                if (deconnexionPartageeEnCours()) return false;
                localStorage.setItem(storageKey, next);
                if (queue && !v11SetQueue(queue)) {
                    v11ProtectTable(key);
                    if (raw === null) localStorage.removeItem(storageKey);
                    else localStorage.setItem(storageKey, raw);
                    showToast(`Enregistrement annulé pour « ${key} ». File précédente conservée. Libérez de l’espace puis rechargez la page.`, 'error');
                    return false;
                }
                if (wasInvalid) v11ClearTableInvalid(key);
                if (queue && window.firebaseReady && window.firebaseDb) setTimeout(() => v11FlushQueue(), 0);
                return true;
            }
            localStorage.setItem(storageKey, next);
        } catch (e) {
            if (e.pendingStock) {
                showToast(e.message, 'warning');
                return false;
            }
            console.error('[V11] Échec du stockage local', key, e);
            if (v11Active) v11ProtectTable(key);
            showToast(`Échec de l’enregistrement de « ${key} ». Exportez les données et vérifiez le stockage avant de recharger la page.`, 'error');
            return false;
        }
        if (!DB._skipSync) {
            // Legacy path (pre-migration): count invalid records
            const invalidRecords = data.filter(r => !r.id || typeof r.id !== 'string' || r.id.trim() === '');
            const invalidCount = invalidRecords.length;
            if (invalidCount > 0) {
                console.error('[V11] DB.set: enregistrement(s) sans ID valide dans', key, invalidRecords);
                showToast(
                    `${invalidCount} enregistrement(s) sans ID valide dans « ${key} ». Synchronisation refusée.`,
                    'error'
                );
            }

            if (window.firebaseReady && window.firebaseDb && invalidCount === 0) {
                DB.syncToFirebase(key, data);
            } else {
                // Offline or invalid data: mark dirty for legacy path
                markDirty(key);
            }
        }

        return true;
    },

    setMany: (changesLus, action = '') => {
        const tables = Object.keys(changesLus);
        if (!tables.length) return true;
        const changes = Object.fromEntries(tables.map(table => {
            const data = changesLus[table];
            if (!Array.isArray(data)) return [table, data];
            const ecrit = dbRebaser(table, data);
            DB_LECTURES.delete(data);
            return [table, ecrit];
        }));
        if (DB._skipSync || !(V11._isReady || V11._bootstrapping || V11._migrating)) {
            showToast('Enregistrement suspendu pendant l’initialisation de la synchronisation.', 'warning');
            return false;
        }
        const protectedBefore = new Set(V11._memoryProtectedTables);
        const activeListeners = Object.keys(V11._listeners);
        let snapshot;
        const cache = {};
        const versions = {};
        try {
            if (deconnexionPartageeEnCours()) return false;
            const queue = v11GetQueue();
            for (const table of tables) {
                if (!ALL_TABLES.includes(table) || !v11ValidateTable(table, changes[table]).valid) {
                    showToast(`Enregistrement refusé. Vérifiez les données de « ${table} ».`, 'error');
                    return false;
                }
                const blocked = v11PendingRecords(queue.filter(op => op.blockedReason)).filter(c => c.table === table);
                const current = blocked.length ? DB.get(table) : [];
                const conflict = blocked.some(op => v11Equal(
                    current.find(r => r.id === op.recordId),
                    changes[table].find(r => r.id === op.recordId)
                ) === false);
                if (V11._memoryProtectedTables.has(table) || conflict) {
                    showToast(`Enregistrement suspendu. Vérifiez la synchronisation de « ${table} ».`, 'error');
                    return false;
                }
            }
            for (const table of tables) {
                if (V11._localCache[table]) cache[table] = V11._localCache[table];
                if (V11._versions[table]) versions[table] = V11._versions[table];
            }
            snapshot = snapshotLocalStorage([
                ...tables.map(table => 'thecol_' + table),
                V11.QUEUE_KEY, V11.VERSIONS_KEY, V11_INVALID_TABLES_KEY
            ]);
            if (deconnexionPartageeEnCours()) return false;
            if (action) return v11SaveGroup(action, changes, snapshot, queue);
            for (const table of tables) {
                if (DB.set(table, changes[table]) !== true) throw new Error(`Écriture refusée pour « ${table} »`);
            }
            return true;
        } catch (e) {
            console.error('[V11] Enregistrement groupé impossible', e);
            if (!snapshot) {
                showToast('État initial illisible. Enregistrement annulé.', 'error');
                return false;
            }
            for (const table of tables) {
                if (cache[table]) V11._localCache[table] = cache[table];
                else delete V11._localCache[table];
                if (versions[table]) V11._versions[table] = versions[table];
                else delete V11._versions[table];
            }
            if (!restoreLocalStorageSnapshot(snapshot)) {
                tables.forEach(v11ProtectTable);
                showToast('Retour à l’état initial incomplet. Synchronisation suspendue. Vérifiez les données avant toute nouvelle saisie.', 'error');
                return false;
            }
            V11._memoryProtectedTables = protectedBefore;
            v11GetQueue();
            for (const table of activeListeners) {
                if (!V11._listeners[table] && !v11StartListener(table)) V11._syncIssues.set(table, 'abonnement indisponible');
            }
            v11UpdateSyncStatus();
            showToast('Enregistrement annulé. Les données locales et la file ont retrouvé leur état initial.', 'error');
            return false;
        }
    },

    // Called by real-time listeners — updates localStorage WITHOUT triggering sync
    _applyRemoteSnapshot: (key, records) => {
        // Ne jamais écraser localStorage d'une table invalidée
        if (V11._memoryProtectedTables.has(key) || v11GetInvalidTables().includes(key)) return false;

        const prevFlag = DB._skipSync;
        DB._skipSync = true;
        try {
            if (deconnexionPartageeEnCours()) return false;
            localStorage.setItem('thecol_' + key, JSON.stringify(records));
            V11._localCache[key] = records;
            return true;
        } catch (e) {
            console.error('[V11] Error applying remote snapshot for', key, e);
            v11ProtectTable(key);
            showToast(`Stockage impossible pour « ${key} ». Synchronisation suspendue pour cette table.`, 'error');
            return false;
        } finally {
            DB._skipSync = prevFlag;
        }
    },

    syncToFirebase: async (key, data) => {
        V11._legacyWritesPending++;
        try {
            markDirty(key);
            if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi || deconnexionPartageeEnCours()) return false;
            const { setDoc, doc } = window.firebaseApi;
            await setDoc(doc(window.firebaseDb, 'data', key), { data: data, updatedAt: new Date().toISOString() });
            if (localStorage.getItem('thecol_' + key) === JSON.stringify(data)) unmarkDirty(key);
            else markDirty(key);
            return true;
        } catch(e) {
            console.error('Firebase sync error:', e);
            try {
                markDirty(key);
            } catch (storageError) {
                console.error('Suivi de la synchronisation locale impossible :', storageError);
                v11ProtectTable(key);
            }
            showToast('Synchronisation cloud échouée pour « ' + key + ' » — données enregistrées localement uniquement.', 'error');
            return false;
        } finally {
            V11._legacyWritesPending--;
        }
    },

    loadFromFirebase: async (showNotification = true, skipTables = []) => {
        if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return;
        if (V11._isReady === true) return;
        const session = _appSessionGen;
        try {
            const { getDocs, collection } = window.firebaseApi;
            const snapshot = await getDocs(collection(window.firebaseDb, 'data'));
            if (session !== _appSessionGen || !window.firebaseReady || deconnexionPartageeEnCours()) return;
            const hasData = !snapshot.empty;
            snapshot.forEach(docSnap => {
                if (skipTables.includes(docSnap.id)) return;
                const cloudData = docSnap.data().data;
                if (Array.isArray(cloudData)) {
                    localStorage.setItem('thecol_' + docSnap.id, JSON.stringify(cloudData));
                }
            });
            if (hasData) {
                if (showNotification) showToast('Données synchronisées depuis le cloud');
            } else if (showNotification) {
                showToast('Aucune donnée dans le cloud');
            }
        } catch(e) {
            console.error('Firebase load error:', e);
        }
    },

    init: () => {
        ALL_TABLES.forEach(table => {
            if (!localStorage.getItem('thecol_' + table)) {
                localStorage.setItem('thecol_' + table, '[]');
            }
        });
    },

    // UI filter persistence — keeps storage keys uniform under "thecol_filter_<name>".
    getFilter: (name) => localStorage.getItem('thecol_filter_' + name) || '',
    setFilter: (name, value) => localStorage.setItem('thecol_filter_' + name, value || '')
};

const requireNumberingConnection = () => {
    if (!navigator.onLine || !window.firebaseReady || !window.firebaseDb || !window.firebaseApi || !V11._isReady || V11._bootstrapping || V11._migrating || !window.firebaseAuth?.isAuthenticated()) {
        throw new Error('La création d’une commande ou d’un BL nécessite une connexion et une synchronisation active.');
    }
};

const checkNumberingContext = (table, candidate, recordId, session) => {
    requireNumberingConnection();
    if (session !== _appSessionGen) {
        const error = new Error('La session a changé. Rouvrez le document avant de réessayer.');
        error.numbering = true;
        throw error;
    }
    const pending = v11PendingRecords().some(op => (
        op.table === table && (
            op.recordId === candidate.id || op.recordId === recordId ||
            (table === 'livraisons' && (op.record?.commandeId === candidate.commandeId || op.base?.commandeId === candidate.commandeId))
        )
    ) || (table === 'livraisons' && op.table === 'commandes' && op.recordId === candidate.commandeId));
    if (pending || V11._memoryProtectedTables.has(table) || V11._memoryProtectedTables.has('commandes')) {
        const error = new Error('Synchronisez les modifications de ce document avant de le créer ou de l’exporter.');
        error.numbering = true;
        throw error;
    }
};

const createNumberedRecord = async (table, candidate, commandeAttendue = null) => {
    if (!['commandes', 'livraisons'].includes(table)) throw new Error('Type de document invalide.');
    requireNumberingConnection();
    const session = _appSessionGen;
    try {
        checkNumberingContext(table, candidate, candidate.id, session);
        const { doc, collection, getDocs, runTransaction } = window.firebaseApi;
        const sources = table === 'livraisons' ? ['livraisons', 'commandes', 'history'] : ['commandes'];
        // Une table suivie en direct a déjà sa copie du serveur sur l'appareil : on ne relit
        // que les autres (quota de lectures). Le compteur, lu dans la transaction, garantit
        // l'unicité du numéro ; ces fiches ne servent qu'au plancher et au BL existant.
        const aLire = sources.filter(source => !V11._liveTables.has(source) || V11._syncIssues.has(source));
        const snapshots = await Promise.all(aLire.map(source => getDocs(collection(window.firebaseDb, V11.TABLES_COLLECTION, source, V11.RECORDS_SUBCOLLECTION))));
        const remote = {};
        sources.forEach(source => {
            const index = aLire.indexOf(source);
            if (index === -1) {
                remote[source] = DB.get(source);
                return;
            }
            const docs = [];
            snapshots[index].forEach(entry => docs.push(entry));
            const validation = v11ValidateSnapshotBuffer(docs, source);
            if (!validation.valid) throw new Error(validation.reason);
            remote[source] = validation.records;
        });
        const field = table === 'commandes' ? 'numero' : 'numeroBL';
        const records = sources.flatMap(source => [...remote[source], ...DB.get(source)]);
        const maximum = records.reduce((max, record) => {
            const match = /^(\d+)(?:-\d+)*$/.exec(String(record[field] || ''));
            const number = match ? Number(match[1]) : 0;
            return Number.isSafeInteger(number) && number > max ? number : max;
        }, 0);
        const existing = table === 'livraisons' ? remote.livraisons.find(record => record.commandeId === candidate.commandeId) : null;
        checkNumberingContext(table, candidate, existing?.id || candidate.id, session);
        const counterRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, `numbering-${table}`);
        const result = await runTransaction(window.firebaseDb, async transaction => {
            const commandeRef = table === 'livraisons'
                ? doc(window.firebaseDb, V11.TABLES_COLLECTION, 'commandes', V11.RECORDS_SUBCOLLECTION, candidate.commandeId)
                : null;
            const commandeSnap = commandeRef ? await transaction.get(commandeRef) : null;
            const commande = commandeSnap?.exists() ? commandeSnap.data().record : null;
            if (commandeRef && (!commande || commande.id !== candidate.commandeId)) throw new Error('Commande distante introuvable.');
            const deliveryKey = String(commande?.dateLivraisonEffective || commande?.blGenerationId || 'initial').replace(/[^a-zA-Z0-9_-]/g, '');
            const key = table === 'livraisons' ? `${candidate.commandeId}-${deliveryKey}` : candidate.id;
            const reservationRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, `number-${table}-${key}`);
            const reservation = await transaction.get(reservationRef);
            const counter = await transaction.get(counterRef);
            const reserved = reservation.exists() ? reservation.data() : null;
            const recordId = reserved?.recordId || existing?.id || candidate.id;
            const recordRef = doc(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION, recordId);
            const current = await transaction.get(recordRef);
            checkNumberingContext(table, candidate, recordId, session);
            if (current.exists()) {
                const data = current.data();
                if (!data.record || data.record.id !== recordId || !data.record[field]) throw new Error('Document distant invalide.');
                if (commande && data.record.commandeId !== commande.id) throw new Error('BL distant incohérent.');
                if (!reserved) transaction.set(reservationRef, { recordId, numero: data.record[field] });
                let linked = null;
                if (commande && commande.numeroBL !== data.record.numeroBL) {
                    linked = { record: { ...commande, numeroBL: data.record.numeroBL }, version: Date.now() };
                    transaction.set(commandeRef, { record: linked.record, updatedAt: v11Maj(), _version: linked.version });
                }
                return { record: data.record, version: data._version, linked };
            }
            if (commandeAttendue && (commande?.statut !== 'livrée' || !v11Equal(commandeAttendue, commande))) {
                throw new Error('La livraison a changé. Rouvrez la commande avant de créer le BL.');
            }
            const lastNumber = counter.exists() ? counter.data().lastNumber : 0;
            if (!Number.isSafeInteger(lastNumber) || lastNumber < 0) throw new Error('Compteur distant invalide.');
            const nextNumber = Math.max(lastNumber, maximum) + 1;
            if (!Number.isSafeInteger(nextNumber)) throw new Error('Limite de numérotation atteinte.');
            const memorised = commande?.numeroBL && !remote.livraisons.some(record => record.numeroBL === commande.numeroBL && record.commandeId !== commande.id)
                ? commande.numeroBL : null;
            const numero = reserved?.numero || memorised || String(nextNumber).padStart(5, '0');
            if (!/^\d+$/.test(String(numero))) throw new Error('Numéro réservé invalide.');
            const record = { ...candidate, id: recordId, [field]: String(numero) };
            const version = Date.now();
            transaction.set(counterRef, { lastNumber: Math.max(lastNumber, maximum, Number(numero)) });
            transaction.set(reservationRef, { recordId, numero: String(numero) });
            transaction.set(recordRef, { record, updatedAt: v11Maj(), _version: version });
            const linked = commande ? { record: { ...commande, numeroBL: record.numeroBL }, version } : null;
            if (linked) transaction.set(commandeRef, { record: linked.record, updatedAt: v11Maj(), _version: version });
            return { record, version, linked };
        });
        if (session !== _appSessionGen || !window.firebaseReady) return null;
        checkNumberingContext(table, candidate, result.record.id, session);
        const current = DB.get(table);
        const index = current.findIndex(record => record.id === result.record.id);
        if (index === -1) current.push(result.record);
        else current[index] = result.record;
        v11SetBase(table, result.record.id, result.record);
        if (!V11._versions[table]) V11._versions[table] = {};
        V11._versions[table][result.record.id] = result.version;
        if (result.linked) {
            const linked = result.linked;
            v11SetBase('commandes', linked.record.id, linked.record);
            if (!V11._versions.commandes) V11._versions.commandes = {};
            V11._versions.commandes[linked.record.id] = linked.version;
            if (!v11PendingRecords().some(op => op.table === 'commandes' && op.recordId === linked.record.id)) {
                const commandes = DB.get('commandes');
                const index = commandes.findIndex(record => record.id === linked.record.id);
                if (index === -1) commandes.push(linked.record);
                else commandes[index] = linked.record;
                DB._applyRemoteSnapshot('commandes', commandes);
            }
        }
        v11SaveVersions();
        DB._applyRemoteSnapshot(table, current);
        return result.record;
    } catch (e) {
        console.error('Attribution du numéro impossible :', e);
        if (e.numbering) throw e;
        throw new Error('Création impossible : vérifiez votre connexion et réessayez. Aucun nouveau numéro local n’a été attribué.');
    }
};

const v11SyncSummary = () => {
    const issues = new Map(V11._syncIssues);
    for (const table of v11GetInvalidTables()) issues.set(table, 'données locales invalides');
    for (const table of V11._memoryProtectedTables) issues.set(table, 'stockage local à vérifier');
    const live = navigator.onLine && V11._isReady && V11._liveTables.size === ALL_TABLES.length
        && !issues.size && !V11._queueSize;
    const parts = [live ? 'En direct' : !navigator.onLine ? 'Hors ligne' : issues.size ? 'Synchronisation incomplète' : 'En attente du serveur'];
    if (!live) parts.push(`${V11._liveTables.size} tables sur ${ALL_TABLES.length} suivies en direct`);
    if (issues.size) parts.push(Array.from(issues, ([table, reason]) => `${table} (${reason})`).join(', '));
    parts.push(`${V11._queueSize} opération(s) en attente`);
    if (V11._lastConfirmedAt) parts.push(`Dernière réponse du serveur le ${V11._lastConfirmedAt.toLocaleString('fr-CH')}`);
    return { live, issues, message: parts.join('. ') + '.' };
};

const v11UpdateSyncStatus = () => {
    try {
        const { issues, message } = v11SyncSummary();
        const btn = document.getElementById('syncBtn');
        if (btn) {
            btn.title = message;
            btn.setAttribute('aria-label', 'Synchroniser. ' + message);
            if (!btn.disabled) btn.textContent = issues.size ? '⚠ Sync' : V11._queueSize ? `Sync (${V11._queueSize})` : 'Sync';
        }
        const info = document.getElementById('syncDetails');
        if (info) info.textContent = message;
        if (document.getElementById('twinLive') && Twin.model) twinRenderLive(Twin.model);
    } catch (e) {
        console.error('[V11] Affichage de la synchronisation impossible', e);
    }
};

window.addEventListener('offline', () => {
    V11._liveTables.clear();
    v11UpdateSyncStatus();
});
window.addEventListener('online', v11UpdateSyncStatus);

// Manual sync function — v11-aware flow when ready
window.forceFirebaseSync = async () => {
    const syncBtn = document.getElementById('syncBtn');
    const restoreBtn = setBusy(syncBtn, 'Sync…');
    modal.show('Synchronisation',
        '<div style="text-align:center; padding: 20px;" aria-busy="true"><p><span class="spinner" aria-hidden="true"></span> Synchronisation en cours avec le Cloud...</p><p>Veuillez patienter.</p></div>',
        '');
    document.getElementById('modalClose').style.display = 'none'; // Lock modal during sync
    try {
        // Ensure Firebase is available; attempt dynamic init if absent
        if (!window.firebaseReady || !window.firebaseDb) {
            const ok = await window.initFirebase?.();
            if (!ok || !window.firebaseReady || !window.firebaseDb) {
                showToast('Connexion à Firebase impossible. Vérifiez la connexion et la session.', 'error');
                return;
            }
        }

        const queue = v11GetQueue();
        const hasV11Pending = V11._bootstrapping || V11._migrating || queue.length > 0 || V11._isReady;

        if (hasV11Pending) {
            await v11BootFirebase(true);
        } else {
            // Legacy flow (pre-migration, aucune trace v11)
            const dirty = getDirtyTables();
            const failedTables = [];
            if (dirty.length > 0) {
                // Validate ALL dirty tables' raw local data BEFORE any push
                const validated = v11ValidateDirtyTables(dirty);
                if (!validated.valid) {
                    showToast(validated.reason + ' Synchronisation légacy refusée. Corrigez les données locales puis réessayez.', 'error');
                    failedTables.push(...dirty.filter(t => ALL_TABLES.includes(t)));
                } else {
                    for (const key of dirty) {
                        if (!ALL_TABLES.includes(key)) continue;
                        // Use cached validated raw data, never DB.get (silently returns [] on corruption)
                        const data = validated.cache[key] || [];
                        const success = await DB.syncToFirebase(key, data);
                        if (!success) failedTables.push(key);
                    }
                    if (failedTables.length > 0) {
                        showToast(`${failedTables.length} table(s) locale(s) non synchronisée(s) — pull partiel`, 'warning');
                    }
                }
            }
            await DB.loadFromFirebase(!failedTables.length, failedTables);
            renderCurrentView();
        }
    } catch(e) {
        console.error('[Sync] Erreur synchronisation:', e);
        showToast('Erreur lors de la synchronisation', 'error');
    } finally {
        document.getElementById('modalClose').style.display = 'block';
        modal.hide();
        restoreBtn();
        v11UpdateSyncStatus();
    }
};

// =============================================================================
// V11 — Firestore collaborative sync: queue flush, per-record API, migration,
//        real-time listeners
// =============================================================================

// --- Queue flush (transactional per-record with conflict detection) ---
// Serialized: only one flush promise at a time. After each success, removes
// ONLY the successful op by op.id from the latest queue snapshot.
const v11CommandeStatutEnConflit = (op, remote) =>
    op.table === 'commandes' && op.type === 'upsert' && op.base?.statut && remote?.statut
    && remote.statut !== op.base.statut && remote.statut !== op.record?.statut
    && (op.base.statut !== op.record?.statut || ['livrée', 'annulee'].includes(remote.statut));

const v11MergeQueuedRecord = (op, remote) => {
    const merge = v11MergeRecord(op.base, op.record, remote);
    for (const field of op.resolvedFields || []) {
        const current = v11Field(remote, field);
        if (!v11Equal(current, v11Field(op.base, field)) && !v11Equal(current, v11Field(op.record, field))
            && !merge.conflicts.includes(field)) {
            merge.conflicts.push(field);
        }
    }
    return merge;
};

const v11NotifyBlockedOp = (op) => {
    const conflictKey = 'blocked/' + op.id;
    if (V11._conflictNotified.has(conflictKey)) return;
    V11._conflictNotified.add(conflictKey);
    if (v11Groupe(op)) {
        showToast(`Mouvement refusé. ${op.message} Détails conservés dans la sauvegarde des conflits.`, 'error');
        return;
    }
    if (op.blockedReason === 'journal-number') {
        showToast(`${op.message} L’écriture reste dans la sauvegarde des conflits.`, 'error');
        return;
    }
    if (op.blockedReason === 'field-conflict') {
        showToast(`Conflit sur « ${op.table} ». Les deux versions sont disponibles dans Paramètres.`, 'warning');
        return;
    }
    const reason = op.blockedReason === 'remote-deleted'
        ? "l'enregistrement a été supprimé sur un autre appareil"
        : op.blockedReason === 'id-collision'
            ? "un autre enregistrement utilise déjà cet identifiant"
            : op.blockedReason === 'order-status'
                ? "le statut de la commande a changé sur un autre appareil"
                : "l'état d'origine de la modification est inconnu";
    showToast(`Conflit sur « ${op.table} » : ${reason}. Vos modifications restent conservées dans la file d'attente, sans modifier les données cloud.`, 'warning');
};

const v11BlockFieldConflict = (queue, op, fields, remote) => {
    op.blockedReason = 'field-conflict';
    op.blockedAt = new Date().toISOString();
    op.fieldConflict = { fields, remote: v11Clone(remote) };
    if (!v11SetQueue(queue)) {
        v11ProtectTable(op.table);
        showToast(`Le conflit sur « ${op.table} » n’a pas pu être sauvegardé. Votre saisie reste en attente.`, 'error');
        return;
    }
    const cache = DB.get(op.table).find(record => record.id === op.recordId);
    if (v11Equal(cache, op.record) || v11Equal(cache, v11MergeRecord(op.base, op.record, remote).record)) {
        v11ApplyMergedLocal(op.table, op.recordId, cache, remote);
    }
    V11._conflicts.push({ table: op.table, recordId: op.recordId, fields, at: op.blockedAt });
    v11NotifyBlockedOp(op);
    _renderCurrentViewSafe();
};

const v11ResolveFieldConflict = (id, expected, choices) => {
    if (!window.firebaseReady || deconnexionPartageeEnCours()) return false;
    const rawQueue = localStorage.getItem(V11.QUEUE_KEY);
    const queue = v11GetQueue();
    const index = queue.findIndex(op => op.id === id && op.blockedReason === 'field-conflict');
    const op = queue[index];
    if (!op || v11OpProtected(op) || !v11Equal(op, expected)) return false;
    const { fields, remote } = op.fieldConflict;
    if (!choices || !fields.every(field => Object.hasOwn(choices, field) && ['local', 'remote'].includes(choices[field]))) return false;

    const merged = new Map(Object.entries(v11MergeRecord(op.base, op.record, remote).record));
    for (const field of fields) {
        const source = choices[field] === 'local' ? op.record : remote;
        if (Object.hasOwn(source, field)) merged.set(field, v11Clone(source[field]));
        else merged.delete(field);
    }
    const updated = {
        ...op, id: generateId(), timestamp: Date.now(), record: Object.fromEntries(merged),
        base: v11Clone(remote), baseCaptured: true, knownVersion: null,
        resolvedFields: [...new Set([...(op.resolvedFields || []), ...fields])]
    };
    delete updated.blockedReason;
    delete updated.blockedAt;
    delete updated.fieldConflict;
    queue[index] = updated;
    if (deconnexionPartageeEnCours() || rawQueue !== localStorage.getItem(V11.QUEUE_KEY)) return false;
    if (!v11SetQueue(queue)) {
        showToast('Le choix n’a pas pu être enregistré. Les deux versions restent disponibles.', 'error');
        return false;
    }
    v11ApplyMergedLocal(op.table, op.recordId, remote, updated.record);
    if (window.firebaseDb) setTimeout(() => v11FlushQueue(), 0);
    return true;
};

const v11StockRefusal = (message) => {
    const error = new Error(message);
    error.stockConflict = true;
    throw error;
};

const v11ApplyReception = (base, local, remote) => {
    const refuse = () => v11StockRefusal(`Réception à vérifier pour « ${base.nom} ». L’article ou le même lot a changé.`);
    if (!remote || !local || base.nom !== remote.nom || base.unite !== remote.unite || base.categorie !== remote.categorie) refuse();
    const delta = arrondiInv(Number(local.quantite) - Number(base.quantite));
    if (!(delta > 0) || !Number.isFinite(Number(remote.quantite))) refuse();
    const updated = { ...remote, quantite: arrondiInv(Number(remote.quantite) + delta) };
    if (!isLotSuiviArticle(base)) return updated;

    const avant = base.lots || [];
    const modifies = (local.lots || []).filter((lot, index) => !v11Equal(lot, avant[index]));
    if (modifies.length !== 1 || !modifies[0].id) refuse();
    const lot = modifies[0];
    const lots = remote.lots || [];
    const origine = l => memeOrigineIngredient(l, lot.numLot, lot.fournisseur);
    if (!v11Equal(avant.filter(origine), lots.filter(origine))) refuse();
    const initial = avant.find(l => l.id === lot.id);
    if (arrondiInv(Number(lot.quantite) - Number(initial?.quantite || 0)) !== delta) refuse();
    if (!initial && lots.some(l => l.id === lot.id)) refuse();
    updated.lots = initial ? lots.map(l => l.id === lot.id ? lot : l) : [...lots, lot];
    return updated;
};

const v11ApplyInventoryDelta = (base, local, remote) => {
    const refuse = () => v11StockRefusal(`Stock ou lots fournisseur à vérifier pour « ${base.nom} ».`);
    if (!remote || !local || base.unite !== remote.unite || base.nom !== remote.nom) refuse();
    const applyQuantity = (before, after, current) => {
        const previous = Number(before);
        const localAmount = Number(after);
        const available = Number(current);
        if (![previous, localAmount, available].every(Number.isFinite)) refuse();
        const next = arrondiInv(available + localAmount - previous);
        if (next < 0 && next < available && next < localAmount) refuse();
        return next;
    };
    const updated = { ...remote, quantite: applyQuantity(base.quantite, local.quantite, remote.quantite) };
    if ((local.lots?.length || 0) !== (base.lots?.length || 0)) refuse();
    if (base.lots?.length && !Array.isArray(remote.lots)) refuse();
    if (remote.lots) updated.lots = remote.lots.map(lot => ({ ...lot }));
    for (const [index, lot] of (base.lots || []).entries()) {
        const after = local.lots[index];
        if (lot.quantite === after.quantite) continue;
        const matches = updated.lots.filter(l => lot.id ? l.id === lot.id :
            l.numLot === lot.numLot && l.fournisseur === lot.fournisseur && l.dateReception === lot.dateReception);
        const target = matches[0];
        if (matches.length !== 1 || target.numLot !== lot.numLot || target.fournisseur !== lot.fournisseur ||
            target.dateLimite !== lot.dateLimite || target.dateRetrait !== lot.dateRetrait) refuse();
        target.quantite = applyQuantity(lot.quantite, after.quantite, target.quantite);
        if (target.quantite < 0) refuse();
    }
    const untracked = item => arrondiInv(item.quantite - invLotsEnStock(item).reduce((s, l) => s + Number(l.quantite), 0));
    if (untracked(updated) < Math.min(0, untracked(remote), untracked(local))) refuse();
    return updated;
};

const v11InitialLotNumber = async counterRef => {
    const { getDoc, getDocs } = window.firebaseApi;
    const counter = await getDoc(counterRef);
    if (!v11ServerSnapshot(counter)) throw new Error('Compteur de lots non confirmé');
    if (counter.exists()) return 0;
    const sources = ['lots', 'history', 'commandes', 'livraisons'];
    const values = await Promise.all(sources.map(async table => {
        const snap = await getDocs(v11GetRecordsCollRef(table));
        if (!v11ServerSnapshot(snap)) throw new Error('Lecture des numéros historiques non confirmée');
        const docs = [];
        snap.forEach(doc => docs.push(doc));
        const valid = v11ValidateSnapshotBuffer(docs, table);
        if (!valid.valid) throw new Error(valid.reason);
        return valid.records;
    }));
    // Données du serveur seulement (ni réservations ni compteur locaux)
    return maxLotNumero(...values, [], 0);
};

const v11LotLockRef = numero => window.firebaseApi.doc(
    window.firebaseDb, V11.SYNC_META_COLLECTION, 'blocage-lot-' + encodeURIComponent(normLotNumero(numero))
);

const v11ReadLotLocks = async (transaction, lots) => {
    const numbers = [...new Set(lots.map(lot => normLotNumero(getLotNumero(lot))))];
    const locks = new Map();
    await Promise.all(numbers.map(async number => {
        const snap = await transaction.get(v11LotLockRef(number));
        if (snap.exists()) locks.set(number, snap.data());
    }));
    return locks;
};

const v11StockRecord = (op, change, remote, locks) => {
    const { table, base, record } = change;
    if (table === 'inventaire' && op.action === 'réception' && base && !v11Equal(base, remote)) {
        return v11ApplyReception(base, record, remote);
    }
    if (table === 'inventaire' && base && !v11Equal(base, remote) &&
        (op.action === 'production' || op.action === 'annulation de production')) {
        return v11ApplyInventoryDelta(base, record, remote);
    }
    if (table === 'lots') {
        const source = base || record;
        const lock = locks.get(normLotNumero(getLotNumero(source)));
        const blocking = op.action === 'blocage';
        const releasing = op.action === 'déblocage';
        if (blocking || releasing) {
            if (!remote) return null;
            if (normLotNumero(getLotNumero(source)) !== normLotNumero(getLotNumero(remote))) {
                v11StockRefusal('Le numéro du lot a changé.');
            }
            if (blocking) {
                return { ...remote, bloque: true, dateBlocage: record.dateBlocage, motifBlocage: record.motifBlocage };
            }
            if (remote.dateBlocage !== base.dateBlocage || (lock && lock.dateBlocage !== base.dateBlocage)) {
                v11StockRefusal('Le blocage du lot a changé. Vérifiez le rappel.');
            }
            const released = { ...remote };
            delete released.bloque;
            delete released.motifBlocage;
            delete released.dateBlocage;
            return released;
        }
        if (lock && ['vente', 'production', 'ajout'].includes(op.action)) v11StockRefusal('Ce numéro de lot est bloqué.');
        if (op.action === 'restitution' && lock) {
            if (!v11Equal(base, remote)) v11StockRefusal('Le lot à restituer a changé.');
            return { ...record, bloque: true, dateBlocage: lock.dateBlocage, motifBlocage: lock.motifBlocage };
        }
    }
    if (table === 'lots' && (op.action === 'vente' || op.action === 'sortie')) {
        if (!remote || !base) v11StockRefusal('Le lot n’est plus disponible.');
        const amount = Number(base.quantite) - Number(record?.quantite ?? 0);
        const available = Number(remote.quantite);
        if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(available) || available < amount) {
            v11StockRefusal(`Stock insuffisant sur le lot #${formatLotNumero(getLotNumero(remote))}.`);
        }
        if (normLotNumero(getLotNumero(base)) !== normLotNumero(getLotNumero(remote))
            || ['arome', 'format', 'dateProduction'].some(key => base[key] !== remote[key])) {
            v11StockRefusal('L’identité du lot a changé.');
        }
        if (op.action === 'vente' && (!isLotSellable(remote) || numeroLotBloque(remote))) {
            v11StockRefusal('Le lot est bloqué ou sa date de vente est dépassée.');
        }
        return available === amount ? null : { ...remote, quantite: available - amount };
    }
    if (op.type === 'hygiene' && base?.type === 'production' && !v11Equal(base, remote)) {
        if (op.action === 'relevé' && remote && !remote.cloture) {
            const sansDerniereMesure = ({ derniereMesureId, ...production }) => production;
            if (v11Equal(sansDerniereMesure(base), sansDerniereMesure(remote))) return record;
        }
        v11StockRefusal('La production a changé sur un autre appareil. Vérifiez les cuves et les relevés d’hygiène.');
    }
    if (table === 'compta_ecritures' && !v11Equal(base, remote)) {
        v11StockRefusal('Le solde ou une écriture a changé sur un autre appareil. Vérifiez le journal et les règlements.');
    }
    if (!v11Equal(base, remote)) v11StockRefusal(`Une fiche de « ${table} » a changé sur un autre appareil.`);
    return record;
};

const v11TraceAuditUtile = ({ before, after }) => before && !v11Equal(before, after);

const v11ModificationStockTracee = (table, action, before, after) => {
    if (table === 'history') return true;
    if (table === 'lots') {
        return action
            ? ['correction', 'suppression', 'retrait des lots périmés', 'annulation de production', 'blocage', 'déblocage'].includes(action)
            : after === null;
    }
    if (table !== 'inventaire') return false;
    if (!action) return after === null || before?.quantite !== after?.quantite;
    return ['correction de lot fournisseur', 'retrait de lot fournisseur', 'conversion d’unité'].includes(action);
};

const v11RefTraceAudit = (table, id) => {
    const scope = table === 'pointages' ? 'pointages' : 'stock';
    return window.firebaseApi.doc(window.firebaseDb, 'auditJournals', scope, 'records', id);
};

const v11EcrireTracesAudit = (transaction, operationId, changes, date) => {
    const version = Date.parse(date);
    changes.forEach((change, index) => {
        if (!v11TraceAuditUtile(change)) return;
        const { table, recordId, before, after } = change;
        const id = operationId + ':' + index;
        const action = after === null ? 'suppression' : 'modification';
        const record = { id, operationId, table, recordId, action, before, after, date };
        transaction.set(v11RefTraceAudit(table, id), {
            record, _version: version, updatedAt: date, confirmedAt: window.firebaseApi.serverTimestamp()
        });
    });
};

const v11CommitGroup = async (op, session) => {
    if (op.type === 'pointage') return v11CommitPointageGroup(op, session);
    const { doc, runTransaction } = window.firebaseApi;
    const db = window.firebaseDb;
    const proofRef = doc(db, V11.SYNC_META_COLLECTION, 'mouvement-' + op.id);
    const refs = op.changes.map(c => v11GetRecordRef(c.table, c.recordId));
    const counterRef = doc(db, V11.SYNC_META_COLLECTION, 'numbering-lots');
    const numerotation = !!op.provisional || !!op.reservations?.length;
    const initial = numerotation ? await v11InitialLotNumber(counterRef) : 0;
    const reservationRef = op.provisional && op.reservation ? v11GetRecordRef('hygiene', op.reservation) : null;
    const changementsJournal = op.type === 'reglement'
        ? op.changes.flatMap((change, i) => v11JournalChangeDeNumero(change) ? [i] : []) : [];
    const anneesJournal = [...new Set(changementsJournal.map(i => op.changes[i].record.annee))];
    const sourcesJournal = await Promise.all(anneesJournal.map(v11PreparerJournal));
    await v11SignalerSuppressions(refs.filter((_, i) => !op.changes[i].record));
    if (session !== _appSessionGen || !window.firebaseReady) return null;
    return runTransaction(db, async transaction => {
        const [proof, ...docs] = await Promise.all([proofRef, ...refs].map(ref => transaction.get(ref)));
        const current = docs.map((snap, index) => {
            if (!snap.exists()) return null;
            const value = snap.data();
            if (value?.record?.id !== op.changes[index].recordId) throw new Error('Document distant invalide');
            return value.record;
        });
        if (proof.exists()) {
            const saved = proof.data();
            return { records: current, conflict: saved.conflict, numero: saved.numero, numerosJournal: saved.numerosJournal, renumerotes: saved.renumerotes };
        }
        const exercices = op.type === 'reglement' ? await Promise.all(op.exercices.map(async attendu => {
            const snap = await transaction.get(v11GetRecordRef('compta_exercices', attendu.id));
            const ex = snap.exists() && snap.data().record;
            return ex && v11Equal(attendu, v11ContexteComptable(ex, op.changes));
        })) : [];
        let numero = null;
        let compteur = null;
        let renumerotes = [];
        if (numerotation) {
            const counter = await transaction.get(counterRef);
            const previous = counter.exists() ? counter.data().lastNumber : initial;
            if (!Number.isSafeInteger(previous) || previous < 0) throw new Error('Compteur de lots invalide');
            if (op.provisional) {
                // Un n° réservé à « Confirmer » est déjà sous le compteur : il revient à ce lot
                const source = op.changes.find(c => c.table === 'lots')?.record;
                const reserve = reservationRef ? v11NumeroReserve(await transaction.get(reservationRef), source) : 0;
                const next = reserve || Math.max(Number(op.provisional), previous + 1);
                if (!Number.isSafeInteger(next) || next <= 0) throw new Error('Compteur de lots invalide');
                numero = String(next).padStart(6, '0');
                compteur = Math.max(previous, next);
            } else {
                ({ renumerotes, max: compteur } = v11RenumeroterReservations(op.reservations, previous));
            }
        }
        const changes = numero ? op.changes.map(change => {
            if (!['lots', 'history'].includes(change.table) || !change.record) return change;
            return { ...change, record: { ...change.record, numLot: numero } };
        }) : renumerotes.length ? op.changes.map(change => (change.table === 'hygiene'
            ? { ...change, record: v11RenommerCuves(change.record, renumerotes) } : change)) : op.changes;
        const lotChanges = changes.filter(c => c.table === 'lots');
        const locks = await v11ReadLotLocks(transaction, lotChanges.map(c => c.record || c.base));
        const lecturesJournal = await Promise.all(sourcesJournal.map(source => v11LireJournal(transaction, source)));
        const journaux = new Map(anneesJournal.map((annee, i) => [annee, lecturesJournal[i]]));
        if (session !== _appSessionGen || !window.firebaseReady || v11OpProtected(op)) return null;
        let records;
        const numerosJournal = [];
        let traces;
        const version = Date.now();
        const updatedAt = new Date(version).toISOString();
        try {
            if (exercices.some(ok => !ok)) v11StockRefusal('Le plan comptable ou l’exercice a changé. Vérifiez l’écriture.');
            records = changes.map((change, i) => v11StockRecord(op, change, current[i], locks));
            for (const i of changementsJournal) {
                const record = { ...records[i] };
                const erreur = v11ReserverLigneJournal(journaux.get(record.annee), record, true);
                if (erreur) v11StockRefusal(erreur);
                records[i] = record;
                numerosJournal.push({ id: record.id, annee: record.annee, avant: changes[i].record.ligne, ligne: record.ligne });
            }
            traces = changes.map(({ table, recordId }, index) => ({
                table, recordId, before: current[index], after: records[index]
            })).filter(trace => v11TraceAuditUtile(trace)
                && v11ModificationStockTracee(trace.table, op.action, trace.before, trace.after));
            const ecritures = records.length + traces.length + lecturesJournal.length + 1
                + (compteur !== null ? 1 : 0) + (op.action === 'blocage' || op.action === 'déblocage' ? 1 : 0);
            if (ecritures > 500) v11StockRefusal('Ce mouvement dépasse la capacité d’une transaction avec son journal.');
        } catch (error) {
            if (!error.stockConflict) throw error;
            transaction.set(proofRef, { action: op.action, conflict: error.message, updatedAt });
            return { records: current, conflict: error.message };
        }
        if (compteur !== null) transaction.set(counterRef, { lastNumber: compteur });
        lecturesJournal.forEach(({ ref, index }) => transaction.set(ref, index));
        if (op.action === 'blocage' || op.action === 'déblocage') {
            const lot = lotChanges[0].record;
            const ref = v11LotLockRef(getLotNumero(lot));
            if (lot.bloque) transaction.set(ref, { dateBlocage: lot.dateBlocage, motifBlocage: lot.motifBlocage });
            else transaction.delete(ref);
        }
        records.forEach((record, index) => {
            if (record === null) transaction.delete(refs[index]);
            else transaction.set(refs[index], { record, _version: version, updatedAt: v11Maj() });
        });
        v11EcrireTracesAudit(transaction, op.id, traces, updatedAt);
        transaction.set(proofRef, {
            action: op.action, updatedAt, numero,
            ...(numerosJournal.length ? { numerosJournal } : {}), ...(renumerotes.length ? { renumerotes } : {})
        });
        return { records, version, numero, numerosJournal, renumerotes, compteur };
    });
};

const v11ConfirmLotNumber = (op, numero, queue) => {
    const source = op.changes.find(c => c.table === 'lots').record;
    const ids = new Set(op.changes.filter(c => c.table === 'lots').map(c => c.recordId));
    for (const pending of queue) {
        if (pending.type !== 'stock' || pending.blockedReason || pending.provisional) continue;
        for (const change of pending.changes) {
            if (change.table !== 'lots') continue;
            const lot = change.record || change.base;
            if (lot.numLot === op.provisional && lot.arome === source.arome && lot.dateProduction === source.dateProduction) {
                ids.add(lot.id);
            }
        }
    }
    const rename = (table, record) => {
        if (!record || record.numLot !== op.provisional) return record;
        const id = table === 'lots' ? record.id : record.lotId;
        return ids.has(id) ? { ...record, numLot: numero } : record;
    };
    for (const pending of queue) {
        if (pending.type !== 'stock' || pending.blockedReason) continue;
        for (const change of pending.changes) {
            if (change.table !== 'lots' && change.table !== 'history') continue;
            change.record = rename(change.table, change.record);
            change.base = rename(change.table, change.base);
        }
    }
    for (const table of ['lots', 'history']) {
        const rows = DB.get(table).map(record => rename(table, record));
        if (!DB._applyRemoteSnapshot(table, rows)) return false;
    }
    showToast(`Lot ${source.arome} du ${formatDate(source.dateProduction)}. Numéro confirmé #${numero} (provisoire #${op.provisional}).`, 'warning');
    return true;
};

const v11ReporterNumerosJournal = (attributions, queue, ecritures) => {
    const renumerotees = new Map(attributions.filter(a => a.avant !== a.ligne).map(a => [a.id, a]));
    if (!renumerotees.size) return;
    const renumeroter = ecriture => {
        const change = ecriture && renumerotees.get(ecriture.id);
        return change && ecriture.annee === change.annee && ecriture.ligne === change.avant
            ? { ...ecriture, ligne: change.ligne } : ecriture;
    };
    const exercices = comptaExercices();
    const libelles = new Map();
    const reporterLibelle = ecriture => {
        if (!ecriture) return ecriture;
        const libelle = libelles.get(ecriture.id)?.get(ecriture.libelle);
        return libelle ? { ...ecriture, libelle } : ecriture;
    };
    for (const op of queue) {
        if (op.blockedReason || op.type !== 'reglement') continue;
        const pieces = op.changes.flatMap(c => {
            const avant = c.record;
            const apres = renumeroter(avant);
            if (avant === apres) return [];
            const ex = exercices.find(e => e.annee === avant.annee);
            const type = ex && comptaEstFacture(avant, ex) ? 'creance' : ex && comptaEstDette(avant, ex) ? 'dette' : '';
            return type ? [{ avant, apres, type }] : [];
        });
        for (const c of op.changes) {
            const avant = c.record;
            c.base = reporterLibelle(renumeroter(c.base));
            c.record = reporterLibelle(renumeroter(avant));
            if (!avant) continue;
            for (const piece of pieces) {
                if (comptaLieeAuPaiement(piece.avant, avant.id) && avant.libelle === comptaLibelleReglement(piece.avant, piece.type, avant.annee)) {
                    const libelle = comptaLibelleReglement(piece.apres, piece.type, avant.annee);
                    c.record = { ...c.record, libelle };
                    if (!libelles.has(avant.id)) libelles.set(avant.id, new Map());
                    libelles.get(avant.id).set(avant.libelle, libelle);
                }
            }
            const courante = ecritures.get(c.recordId);
            if (c.record !== avant && v11Equal(avant, courante)) ecritures.set(c.recordId, c.record);
        }
    }
    for (const [id, ecriture] of ecritures) ecritures.set(id, reporterLibelle(renumeroter(ecriture)));
};

const v11SettleGroup = (op, result) => {
    const queue = v11GetQueue();
    const pending = queue.find(item => item.id === op.id);
    if (!pending || pending.blockedReason || v11OpProtected(op)) return;
    if (result.conflict) {
        const motifs = { hygiene: 'hygiene-conflict', reglement: 'payment-conflict', pointage: 'pointage-conflict' };
        pending.blockedReason = motifs[op.type] || 'stock-conflict';
        pending.blockedAt = new Date().toISOString();
        pending.message = result.conflict;
    } else {
        queue.splice(queue.indexOf(pending), 1);
        if (result.numero && result.numero !== op.provisional && !v11ConfirmLotNumber(op, result.numero, queue)) return;
        if (result.renumerotes?.length && !v11ReporterReservations(result.renumerotes, queue)) return;
        if (Number.isSafeInteger(result.compteur) && result.compteur > compteurLotsConnu()) {
            try { localStorage.setItem(LOTS_COMPTEUR_KEY, String(result.compteur)); } catch { /* plancher facultatif */ }
        }
    }
    const waiting = new Set(v11PendingRecords(queue.filter(item => !item.blockedReason)).map(c => c.table + '/' + c.recordId));
    const tables = new Map();
    if (result.numerosJournal?.length) {
        const ecritures = new Map(DB.get('compta_ecritures').map(e => [e.id, e]));
        v11ReporterNumerosJournal(result.numerosJournal, queue, ecritures);
        tables.set('compta_ecritures', ecritures);
    }
    op.changes.forEach(({ table, recordId }, index) => {
        const record = result.records[index];
        v11SetBase(table, recordId, record);
        if (!V11._versions[table]) V11._versions[table] = {};
        if (record && result.version) V11._versions[table][recordId] = result.version;
        else delete V11._versions[table][recordId];
        if (waiting.has(table + '/' + recordId)) return;
        if (!tables.has(table)) tables.set(table, new Map(DB.get(table).map(row => [row.id, row])));
        const rows = tables.get(table);
        if (record) rows.set(recordId, record);
        else rows.delete(recordId);
    });
    for (const [table, records] of tables) {
        if (!DB._applyRemoteSnapshot(table, [...records.values()])) return;
    }
    if (!v11SetQueue(queue)) {
        for (const { table } of op.changes) v11ProtectTable(table);
        showToast('Le mouvement reste en attente. Vérifiez le stockage de cet appareil.', 'error');
        return;
    }
    if (result.conflict) {
        V11._conflicts.push({ table: op.table, recordId: op.recordId, fields: [result.conflict], at: pending.blockedAt });
        v11NotifyBlockedOp(pending);
    }
    if (result.conflict || result.numerosJournal?.length || op.changes.some((change, i) => !v11Equal(change.record, result.records[i]))) {
        _renderCurrentViewSafe();
    }
};

const v11FlushQueue = async () => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return;
    // Hors ligne : la file attend l'événement « online »
    if (navigator.onLine === false) return;
    if (!V11._isReady) return;
    // Serialize: if a flush is already in progress, return its promise
    if (V11._flushPromise) return V11._flushPromise;

    const { runTransaction, doc } = window.firebaseApi;
    const files = v11GetQueue();
    const rawQueue = files.map(op => {
        if (op.blockedReason || v11Groupe(op) || op.table !== 'pointages') return op;
        const { type, table, recordId, record, base, ...meta } = op;
        return {
            ...meta, type: 'pointage', table, recordId, action: 'synchronisation du pointage',
            changes: [{ type, table, recordId, record: record || null, base: base || null }]
        };
    });
    if (rawQueue.some((op, i) => op !== files[i]) && !v11SetQueue(rawQueue)) return;
    const session = _appSessionGen;
    const unprotectedQueue = rawQueue.filter(op => !v11OpProtected(op));

    unprotectedQueue.filter(op => op.blockedReason).forEach(v11NotifyBlockedOp);
    const startQueue = unprotectedQueue.filter(op => !op.blockedReason);
    if (startQueue.length === 0) return;

    const promise = (async () => {
        const successfulIds = new Set();

        const deferred = new Set();
        for (const op of startQueue) {
            if (session !== _appSessionGen || !window.firebaseReady) return;
            if (v11OpProtected(op)) continue;
            try {
                if (v11Groupe(op)) {
                    const keys = v11ClesSerialisation(op);
                    if (keys.some(key => deferred.has(key))) {
                        keys.forEach(key => deferred.add(key));
                        continue;
                    }
                    const latest = v11GetQueue().find(item => item.id === op.id);
                    if (!latest || latest.blockedReason) continue;
                    const result = await v11CommitGroup(latest, session);
                    if (session !== _appSessionGen || !window.firebaseReady) return;
                    if (result) v11SettleGroup(latest, result);
                    if (!result || v11OpProtected(op)) keys.forEach(key => deferred.add(key));
                    continue;
                }
                const ref = doc(window.firebaseDb, V11.TABLES_COLLECTION, op.table, V11.RECORDS_SUBCOLLECTION, op.recordId);
                const traceRef = op.base && v11ModificationStockTracee(op.table, '', op.base, op.record ?? null)
                    ? v11RefTraceAudit(op.table, op.id + ':0') : null;
                const sourceJournal = v11JournalChangeDeNumero(op) ? await v11PreparerJournal(op.record.annee) : null;
                if (session !== _appSessionGen || !window.firebaseReady) return;
                if (op.type === 'delete') {
                    await v11SignalerSuppressions([ref]);
                    if (session !== _appSessionGen || !window.firebaseReady) return;
                }
                const newVersion = Date.now();
                const updatedAt = new Date(newVersion).toISOString();
                const result = await runTransaction(window.firebaseDb, async (transaction) => {
                    const [snap, trace] = await Promise.all([
                        transaction.get(ref), traceRef && transaction.get(traceRef)
                    ]);
                    if (session !== _appSessionGen || !window.firebaseReady || v11OpProtected(op)) return { action: 'suspended' };
                    const remoteRecord = snap.exists() && snap.data().record ? snap.data().record : null;
                    if (trace?.exists()) {
                        const record = trace.data().record;
                        if (record?.operationId !== op.id || record.table !== op.table || record.recordId !== op.recordId) {
                            throw new Error('Trace d’audit incohérente.');
                        }
                        return { action: 'audit-replayed', merged: remoteRecord, confirmedVersion: snap.data()?._version };
                    }
                    const base = op.base || null;
                    const hasCapturedBase = op.baseCaptured === true || !!base;

                    if (op.type === 'delete') {
                        if (!snap.exists()) return { action: 'noop', conflicts: [] };
                        if (!base || (remoteRecord && !v11Equal(remoteRecord, base))) {
                            // Modifié ailleurs depuis notre base : ne pas détruire ces modifications.
                            return { action: 'blocked-delete', conflicts: [], merged: remoteRecord };
                        }
                        transaction.delete(ref);
                        if (traceRef) v11EcrireTracesAudit(transaction, op.id, [{
                            table: op.table, recordId: op.recordId, before: remoteRecord, after: null
                        }], updatedAt);
                        return { action: 'deleted', conflicts: [] };
                    }

                    if (!op.record) return { action: 'noop', conflicts: [] };

                    let merge;
                    if (!snap.exists()) {
                        if (base || !hasCapturedBase) {
                            return { action: 'blocked-upsert', reason: base ? 'remote-deleted' : 'base-unknown', merged: null };
                        }
                        merge = { record: v11Clone(op.record), conflicts: [] };
                    } else {
                        if (!base) {
                            if (v11Equal(op.record, remoteRecord)) return { action: 'noop', conflicts: [] };
                            return { action: 'blocked-upsert', reason: hasCapturedBase ? 'id-collision' : 'base-unknown', merged: remoteRecord };
                        }
                        if (v11CommandeStatutEnConflit(op, remoteRecord)) {
                            return { action: 'blocked-upsert', reason: 'order-status', merged: remoteRecord };
                        }
                        if (sourceJournal && (base.annee !== remoteRecord.annee || base.ligne !== remoteRecord.ligne)) {
                            return { action: 'blocked-upsert', reason: 'journal-number', message: 'Le numéro de cette écriture a changé sur un autre appareil.', merged: remoteRecord };
                        }
                        merge = v11MergeQueuedRecord(op, remoteRecord);
                        if (merge.conflicts.length) return { action: 'field-conflict', remote: remoteRecord };
                        if (v11Equal(merge.record, remoteRecord)) {
                            return { action: 'noop', merged: remoteRecord, confirmedVersion: snap.data()._version };
                        }
                    }
                    if (sourceJournal && v11JournalChangeDeNumero({ table: op.table, base: remoteRecord, record: merge.record })) {
                        const journal = await v11LireJournal(transaction, sourceJournal);
                        if (session !== _appSessionGen || !window.firebaseReady || v11OpProtected(op)) return { action: 'suspended' };
                        const erreur = v11ReserverLigneJournal(journal, merge.record, false);
                        if (erreur) return { action: 'blocked-upsert', reason: 'journal-number', message: erreur, merged: remoteRecord };
                        transaction.set(journal.ref, journal.index);
                    }
                    transaction.set(ref, { record: merge.record, updatedAt: v11Maj(), _version: newVersion });
                    if (traceRef && v11ModificationStockTracee(op.table, '', remoteRecord, merge.record)) {
                        v11EcrireTracesAudit(transaction, op.id, [{
                            table: op.table, recordId: op.recordId, before: remoteRecord, after: merge.record
                        }], updatedAt);
                    }
                    return { action: snap.exists() ? 'merged' : 'created', merged: merge.record, confirmedVersion: newVersion };
                });

                if (session !== _appSessionGen || !window.firebaseReady) return;
                if (result.action === 'suspended' || V11._memoryProtectedTables.has(op.table)) continue;
                const conflictKey = `${op.table}/${op.recordId}`;

                if (result.action === 'field-conflict') {
                    const queue = v11GetQueue();
                    const pending = queue.find(item => item.type === 'upsert' && item.table === op.table
                        && item.recordId === op.recordId && !item.blockedReason);
                    if (pending?.base) {
                        const { conflicts } = v11MergeQueuedRecord(pending, result.remote);
                        if (conflicts.length) v11BlockFieldConflict(queue, pending, conflicts, result.remote);
                    }
                    continue;
                }

                if (result.action === 'blocked-upsert') {
                    const latestQueue = v11GetQueue();
                    const pending = latestQueue.find(item => item.table === op.table && item.recordId === op.recordId);
                    if (pending && pending.type === 'upsert') {
                        pending.blockedReason = result.reason;
                        pending.blockedAt = new Date().toISOString();
                        if (result.message) pending.message = result.message;
                        if (!v11SetQueue(latestQueue)) {
                            v11ProtectTable(op.table);
                            showToast(`Le conflit sur « ${op.table} » n'a pas pu être sauvegardé. Exportez vos données avant de recharger la page.`, 'error');
                            continue;
                        }
                        const current = DB.get(op.table).filter(record => record.id !== op.recordId);
                        if (result.merged) current.push(v11Clone(result.merged));
                        DB._applyRemoteSnapshot(op.table, current);
                        v11SetBase(op.table, op.recordId, result.merged);
                        if (!result.merged) delete V11._versions[op.table]?.[op.recordId];
                        V11._conflicts.push({ table: op.table, recordId: op.recordId, fields: [result.reason], at: pending.blockedAt });
                        v11NotifyBlockedOp(pending);
                    }
                    continue;
                }

                if (result.action === 'blocked-delete') {
                    v11SetBase(op.table, op.recordId, result.merged);
                    V11._conflicts.push({ table: op.table, recordId: op.recordId, fields: ['(suppression)'], at: new Date().toISOString() });
                    if (!V11._conflictNotified.has(conflictKey)) {
                        V11._conflictNotified.add(conflictKey);
                        showToast(`Suppression annulée sur « ${op.table} » : l'enregistrement a été modifié sur un autre appareil.`, 'warning');
                    }
                    // Rétablir l'enregistrement local (il avait été retiré par DB.set).
                    const cur = DB.get(op.table);
                    if (!cur.some(r => r && r.id === op.recordId)) {
                        cur.push(v11Clone(result.merged));
                        DB._applyRemoteSnapshot(op.table, cur);
                    }
                    successfulIds.add(op.id);
                    continue;
                }

                if (result.action === 'noop' && !result.merged) {
                    successfulIds.add(op.id);
                    continue;
                }

                const pendingQueue = v11GetQueue();
                const pending = pendingQueue.find(item => item.table === op.table && item.recordId === op.recordId && item.id !== op.id);
                if (pending && pending.type === 'upsert' && !pending.blockedReason) {
                    const localBefore = v11Clone(pending.record);
                    if (result.merged) {
                        if (op.type === 'upsert') {
                            const rebased = v11MergeQueuedRecord({ ...pending, base: op.record }, result.merged);
                            if (rebased.conflicts.length) {
                                pending.base = v11Clone(op.record);
                                pending.baseCaptured = true;
                                v11BlockFieldConflict(pendingQueue, pending, rebased.conflicts, result.merged);
                                continue;
                            }
                            pending.record = rebased.record;
                        }
                        pending.base = v11Clone(result.merged);
                        pending.knownVersion = result.confirmedVersion ?? null;
                    } else {
                        pending.base = null;
                        pending.knownVersion = null;
                    }
                    pending.baseCaptured = true;
                    if (v11SetQueue(pendingQueue)) {
                        v11ApplyMergedLocal(op.table, op.recordId, localBefore, pending.record);
                    } else {
                        v11ProtectTable(op.table);
                        showToast(`Les modifications récentes de « ${op.table} » n'ont pas pu être préparées pour la synchronisation. Exportez vos données avant de recharger la page.`, 'error');
                    }
                }

                // La base devient l'état réellement écrit sur le serveur.
                if (result.action === 'audit-replayed' && !pending) {
                    const current = DB.get(op.table);
                    const local = current.find(record => record.id === op.recordId) ?? null;
                    if (v11Equal(local, op.record ?? null) && !v11Equal(local, result.merged)) {
                        const records = current.filter(record => record.id !== op.recordId);
                        if (result.merged) records.push(v11Clone(result.merged));
                        DB._applyRemoteSnapshot(op.table, records);
                    }
                }
                if (result.action === 'deleted' || (result.action === 'audit-replayed' && !result.merged)) {
                    v11SetBase(op.table, op.recordId, null);
                } else if (result.merged) {
                    v11SetBase(op.table, op.recordId, result.merged);
                    if (op.type === 'upsert') v11ApplyMergedLocal(op.table, op.recordId, op.record, result.merged);
                }

                // Update local version map
                if (result.confirmedVersion !== undefined) {
                    if (!V11._versions[op.table]) V11._versions[op.table] = {};
                    V11._versions[op.table][op.recordId] = result.confirmedVersion;
                } else if (op.type === 'delete' || result.action === 'audit-replayed') {
                    delete V11._versions[op.table]?.[op.recordId];
                }

                successfulIds.add(op.id);
            } catch (e) {
                v11ClesSerialisation(op).forEach(key => deferred.add(key));
                console.error('[V11] Transaction error for', op.table, op.recordId, e);
            }
        }

        // Remove ONLY the successfully flushed operations by their op.id
        // from the LATEST queue (ops added/merged during await survive).
        const latestQueue = v11GetQueue();
        const remaining = latestQueue.filter(op => !successfulIds.has(op.id) || V11._memoryProtectedTables.has(op.table));
        if (remaining.length !== latestQueue.length && !v11SetQueue(remaining)) {
            latestQueue.filter(op => successfulIds.has(op.id)).forEach(op => v11ProtectTable(op.table));
            showToast('Envoi effectué, mais la file locale n’a pas pu être mise à jour. Vérifiez le stockage.', 'error');
        }
        const pendingCount = remaining.filter(op => !op.blockedReason && !v11OpProtected(op)).length;
        if (pendingCount > 0) showToast(`${pendingCount} opération(s) en attente de synchronisation`, 'warning');

        // Persist updated versions
        v11SaveVersions();
    })();

    V11._flushPromise = promise;
    try {
        await promise;
    } finally {
        V11._flushPromise = null;
        // Détecter les opérations réellement nouvelles ajoutées PENDANT le flush
        // (id absent de startQueue). Planifier exactement un flush additionnel
        // si nécessaire — jamais de retry serré des mêmes opérations en échec.
        const latestQueue = v11GetQueue();
        const startIds = new Set(startQueue.map(op => op.id));
        const hasNewOps = latestQueue.some(op => !op.blockedReason && !v11OpProtected(op) && !startIds.has(op.id));
        if (hasNewOps && window.firebaseReady && window.firebaseDb && V11._isReady) {
            setTimeout(() => v11FlushQueue(), 0);
        }
    }
};

// --- V11 Firestore record helpers ---
const v11GetRecordRef = (table, recordId) => {
    const { doc } = window.firebaseApi;
    return doc(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION, recordId);
};
const v11GetRecordsCollRef = (table) => {
    const { collection } = window.firebaseApi;
    return collection(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION);
};

// V11 — Validate ALL documents from a snapshot in a buffer before apply.
// Returns { valid: true, records, versions } or { valid: false, reason: '...' }
// Rules per document: `record` must be a non-null object, `record.id` validated
// via v11ValidateId, unique per buffer, equal to docSnap.id, `_version` finite number.
const v11ValidateSnapshotBuffer = (snapDocs, table) => {
    const records = [];
    const versions = {};
    const seenIds = new Set();
    for (const docSnap of snapDocs) {
        const data = docSnap.data();
        // `record` must be a non-null object
        if (!data || typeof data.record !== 'object' || data.record === null) {
            return { valid: false, reason: `Document ${docSnap.id} : « record » absent ou non-objet.` };
        }
        // `record.id` must exist
        const recId = data.record.id;
        if (!recId || typeof recId !== 'string' || recId.trim() === '') {
            return { valid: false, reason: `Document ${docSnap.id} : « record.id » absent ou invalide.` };
        }
        // Must equal docSnap.id
        if (recId.trim() !== docSnap.id) {
            return { valid: false, reason: `Document ${docSnap.id} : « record.id » (« ${recId} ») ≠ docSnap.id.` };
        }
        // Validate id format
        const idErr = v11ValidateId(recId, seenIds);
        if (idErr) {
            return { valid: false, reason: `Document ${docSnap.id} : ${idErr}` };
        }
        // Duplicate within buffer (v11ValidateId handles uniqueness via seenIds)
        // _version must be a finite number
        if (typeof data._version !== 'number' || !isFinite(data._version)) {
            return { valid: false, reason: `Document ${docSnap.id} : « _version » non numérique ou non finie.` };
        }
        records.push(data.record);
        versions[recId] = data._version;
    }
    return { valid: true, records, versions };
};

const v11ServerSnapshot = (snap) => !snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites;

const v11ApplyTableSnapshot = (table, snap, manual = false) => {
    if (!v11ServerSnapshot(snap) || V11._memoryProtectedTables.has(table) || v11GetInvalidTables().includes(table)) return null;
    const docs = [];
    snap.forEach(doc => docs.push(doc));
    const result = v11ValidateSnapshotBuffer(docs, table);
    if (!result.valid) {
        console.error('[V11] Données distantes invalides', table, result.reason);
        V11._syncIssues.set(table, 'données distantes invalides');
        return null;
    }
    if (getDirtyTables().includes(table)) {
        if (!manual) {
            V11._syncIssues.set(table, 'synchronisation manuelle requise');
            return null;
        }
        const local = v11ValidateDirtyTables([table]);
        if (!local.valid) {
            V11._syncIssues.set(table, 'données locales invalides');
            return null;
        }
        const pending = v11PrepareQueue(table, result.records, local.cache[table], false, true);
        if (pending && !v11SetQueue(pending)) {
            v11ProtectTable(table);
            return null;
        }
        unmarkDirty(table);
    }
    const working = new Map(result.records.map(record => [record.id, record]));
    v11RejouerFile(table, working);
    if (!DB._applyRemoteSnapshot(table, Array.from(working.values()))) return null;
    V11._versions[table] = result.versions;
    v11SaveVersions();
    v11SetBaseFromRemote(table, result.records);
    V11._lastConfirmedAt = new Date();
    V11._syncIssues.delete(table);
    return result.records;
};

// Rejoue sur l'état distant les opérations locales encore en file (ou seulement
// celles des fiches de « fiches ») : l'écran montre les saisies pas encore envoyées.
const v11RejouerFile = (table, working, fiches = null) => {
    const concernee = id => !fiches || fiches.has(id);
    for (const op of v11GetQueue()) {
        if (op.blockedReason) continue;
        if (v11Groupe(op)) {
            for (const change of op.changes) {
                if (change.table !== table || !concernee(change.recordId)) continue;
                if (!change.record) working.delete(change.recordId);
                else {
                    const remote = working.get(change.recordId);
                    const record = table === 'lots' && remote?.bloque && !change.record.bloque
                        ? { ...change.record, bloque: true } : change.record;
                    working.set(change.recordId, record);
                }
            }
            continue;
        }
        if (op.table !== table || !concernee(op.recordId)) continue;
        if (op.type === 'delete') {
            working.delete(op.recordId);
        } else if (op.record) {
            const remote = working.get(op.recordId);
            if (v11CommandeStatutEnConflit(op, remote)) continue;
            working.set(op.recordId, remote ? v11MergeRecord(op.base || null, op.record, remote).record : op.record);
        }
    }
};

// --- Lecture différentielle (v14.9) ---
// Chaque fiche écrite porte updatedAt = heure du serveur. À l'ouverture, une table déjà
// lue en entier sur cet appareil ne relit que les fiches modifiées depuis la dernière
// lecture (curseur), puis compare le nombre de fiches du serveur à celui qu'elle connaît :
// une différence (suppression manquée, écriture d'une ancienne version) relit la table
// entière. Avant une suppression, la fiche est horodatée pour que les appareils
// connectés la voient passer, puis disparaître. Le Sync manuel et une lecture complète
// de plus de 7 jours relisent tout.
const V11_CURSEURS_KEY = 'thecol_v11_curseurs';
const V11_CHEVAUCHEMENT_MS = 5 * 60 * 1000;
const V11_LECTURE_COMPLETE_MAX_MS = 7 * 24 * 3600 * 1000;

const v11Maj = () => window.firebaseApi.serverTimestamp();
const v11MajMs = data => (typeof data?.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : null);

const v11LireCurseurs = () => {
    try {
        const curseurs = JSON.parse(localStorage.getItem(V11_CURSEURS_KEY) || '{}');
        return curseurs && typeof curseurs === 'object' && !Array.isArray(curseurs) ? curseurs : {};
    } catch {
        return {};
    }
};

const v11EcrireCurseur = (table, curseur) => {
    try {
        const curseurs = v11LireCurseurs();
        if (curseur) curseurs[table] = curseur;
        else delete curseurs[table];
        localStorage.setItem(V11_CURSEURS_KEY, JSON.stringify(curseurs));
    } catch (e) {
        console.warn('[V11] Curseur de lecture non enregistré', table, e);
    }
};

// Plus grande heure serveur lue dans une table, mémorisée avec l'heure de la lecture complète
const v11AvancerCurseur = (table, docs, complet = false) => {
    let maj = null;
    for (const docSnap of docs) {
        const ms = v11MajMs(docSnap.data());
        if (ms !== null && (maj === null || ms > maj)) maj = ms;
    }
    const actuel = v11LireCurseurs()[table] || {};
    const suivant = { ...actuel };
    if (maj !== null && !(actuel.maj >= maj)) suivant.maj = maj;
    if (complet) suivant.complet = Date.now();
    v11EcrireCurseur(table, suivant);
    if (maj !== null && (V11._majMaxSession === null || maj > V11._majMaxSession)) {
        V11._majMaxSession = maj;
        v11CompleterCurseurs();
    }
};

// Table suivie en entier sans aucune fiche horodatée par le serveur (jamais modifiée depuis
// la v14.9) : la plus grande heure serveur vue pendant la session lui sert de curseur. Son
// abonnement complet reçoit toute écriture : le chevauchement couvre celles en chemin.
const v11CompleterCurseurs = () => {
    if (V11._majMaxSession === null) return;
    const curseurs = v11LireCurseurs();
    let change = false;
    for (const table of V11._liveTables) {
        const curseur = curseurs[table];
        if (curseur && Number.isFinite(curseur.complet) && !Number.isFinite(curseur.maj)) {
            curseurs[table] = { ...curseur, maj: V11._majMaxSession };
            change = true;
        }
    }
    if (!change) return;
    try { localStorage.setItem(V11_CURSEURS_KEY, JSON.stringify(curseurs)); }
    catch (e) { console.warn('[V11] Curseurs de lecture non enregistrés', e); }
};

// La lecture différentielle n'est sûre que si la table locale vient d'une lecture complète
// de ce compte, sur cet appareil, et n'a été modifiée depuis que par la file V11.
const v11CurseurUtilisable = (table) => {
    const curseur = v11LireCurseurs()[table];
    if (!curseur || !Number.isFinite(curseur.maj) || !Number.isFinite(curseur.complet)) return null;
    if (Date.now() - curseur.complet > V11_LECTURE_COMPLETE_MAX_MS || curseur.complet > Date.now() + 60000) return null;
    if (localStorage.getItem('thecol_' + table) === null || !V11._versions[table]) return null;
    if (getDirtyTables().includes(table) || v11GetInvalidTables().includes(table)) return null;
    return curseur;
};

// Horodate les fiches avant leur suppression : les appareils connectés les voient
// changer, puis quitter le résultat de leur lecture différentielle (suppression).
const v11SignalerSuppressions = async (refs) => {
    const { updateDoc } = window.firebaseApi || {};
    if (!refs.length || typeof updateDoc !== 'function') return;
    let delai;
    await Promise.race([
        Promise.all(refs.map(ref => updateDoc(ref, { updatedAt: v11Maj() }).catch(() => {}))),
        new Promise(resolve => { delai = setTimeout(resolve, 5000); })
    ]);
    clearTimeout(delai);
};

// Applique des fiches distantes modifiées (et des suppressions confirmées) à la table
// locale, sans toucher aux autres fiches, puis rejoue la file pour les fiches concernées.
const v11FusionnerDistant = (table, records, versions, supprimes = []) => {
    if (V11._memoryProtectedTables.has(table) || v11GetInvalidTables().includes(table)) return false;
    const touchees = new Set([...records.map(r => r.id), ...supprimes]);
    if (!touchees.size) return true;
    const working = new Map(DB.get(table).filter(r => r && typeof r.id === 'string').map(r => [r.id, r]));
    for (const id of supprimes) working.delete(id);
    for (const record of records) working.set(record.id, record);
    v11RejouerFile(table, working, touchees);
    if (!DB._applyRemoteSnapshot(table, Array.from(working.values()))) return false;
    if (!V11._versions[table]) V11._versions[table] = {};
    for (const record of records) {
        V11._versions[table][record.id] = versions[record.id];
        v11SetBase(table, record.id, record);
    }
    for (const id of supprimes) {
        delete V11._versions[table][id];
        v11SetBase(table, id, null);
    }
    v11SaveVersions();
    return true;
};

const v11ApplyDeltaSnapshot = (table, snap) => {
    if (!v11ServerSnapshot(snap) || V11._memoryProtectedTables.has(table) || v11GetInvalidTables().includes(table)) return null;
    const docs = [];
    snap.forEach(doc => docs.push(doc));
    const result = v11ValidateSnapshotBuffer(docs, table);
    if (!result.valid) {
        console.error('[V11] Données distantes invalides', table, result.reason);
        V11._syncIssues.set(table, 'données distantes invalides');
        return null;
    }
    if (!v11FusionnerDistant(table, result.records, result.versions)) return null;
    v11AvancerCurseur(table, docs);
    V11._lastConfirmedAt = new Date();
    V11._syncIssues.delete(table);
    return result.records;
};

// Une fiche sortie du résultat différentiel a été supprimée (ou réécrite par une ancienne
// version de l'application) : une lecture de la fiche tranche.
const v11VerifierDisparues = async (table, ids, actif) => {
    const { getDocFromServer } = window.firebaseApi;
    for (const id of ids) {
        try {
            const snap = await getDocFromServer(v11GetRecordRef(table, id));
            if (!actif()) return;
            if (!snap.exists()) {
                if (V11._versions[table]?.[id] !== undefined || DB.get(table).some(r => r?.id === id)) {
                    v11FusionnerDistant(table, [], {}, [id]);
                }
                continue;
            }
            const result = v11ValidateSnapshotBuffer([snap], table);
            if (result.valid) v11FusionnerDistant(table, result.records, result.versions);
        } catch (e) {
            console.warn('[V11] Vérification de suppression impossible', table, id, e);
        }
    }
    if (actif()) _renderCurrentViewSafe();
};

// Nombre de fiches du serveur = nombre de fiches connues ? (1 lecture par tranche de 1000)
const v11CompteConforme = async (table) => {
    const { getCountFromServer } = window.firebaseApi;
    if (typeof getCountFromServer !== 'function') return false;
    const snap = await getCountFromServer(v11GetRecordsCollRef(table));
    return snap.data().count === Object.keys(V11._versions[table] || {}).length;
};

const v11LoadTableRecords = async (table, manual = false) => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return null;
    if (V11._memoryProtectedTables.has(table) || v11GetInvalidTables().includes(table)) return null;
    try {
        const sessionGen = _appSessionGen;
        const snap = await window.firebaseApi.getDocs(v11GetRecordsCollRef(table));
        if (sessionGen !== _appSessionGen || !window.firebaseReady) return null;
        return v11ApplyTableSnapshot(table, snap, manual);
    } catch (e) {
        console.error('[V11] Error loading table records for', table, e);
        return null;
    }
};

// --- V11 Migration ---
const v11GetSchemaDocRef = () => {
    const { doc } = window.firebaseApi;
    return doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.SCHEMA_DOC);
};

const v11CheckMigrationStatus = async () => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return { migrated: false, error: new Error('Firebase indisponible') };
    try {
        const { getDoc } = window.firebaseApi;
        const snap = await getDoc(v11GetSchemaDocRef());
        if (!v11ServerSnapshot(snap)) throw new Error('Schéma distant non confirmé');
        if (snap.exists()) {
            const data = snap.data();
            if (data.version === V11.VERSION && data.ready === true) {
                return { migrated: true, partial: false, data };
            }
            return { migrated: false, partial: true, data };
        }
        return { migrated: false, partial: false, data: null };
    } catch (e) {
        console.error('[V11] Migration status check error:', e);
        return { migrated: false, partial: false, error: e };
    }
};

const v11AcquireMigrationLock = async () => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return false;
    try {
        const { runTransaction, doc } = window.firebaseApi;
        const lockRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.LOCK_DOC);
        const schemaRef = v11GetSchemaDocRef();
        const result = await runTransaction(window.firebaseDb, async (transaction) => {
            // 1. Check if schema already ready in the SAME transaction
            const schemaSnap = await transaction.get(schemaRef);
            if (schemaSnap.exists()) {
                const sd = schemaSnap.data();
                if (sd.version === V11.VERSION && sd.ready === true) {
                    throw new Error('ALREADY_READY');
                }
            }

            // 2. Check lock
            const snap = await transaction.get(lockRef);
            if (snap.exists()) {
                const data = snap.data();
                const now = Date.now();
                const lockTime = data.lockedAt ? new Date(data.lockedAt).getTime() : 0;
                if (data.locked === true && (now - lockTime) < V11.LOCK_EXPIRY_MS) {
                    if (data.owner === V11._sessionId) {
                        // Our own stale lock — allow re-acquire (lease expired)
                    } else {
                        throw new Error('LOCKED');
                    }
                }
            }
            transaction.set(lockRef, {
                locked: true,
                owner: V11._sessionId,
                lockedAt: new Date().toISOString(),
                version: V11.VERSION
            });
            return true;
        });
        return result;
    } catch (e) {
        if (e.message === 'LOCKED') {
            console.error('[V11] Migration lock held by another client');
            showToast('Migration déjà en cours sur un autre appareil. Réessayez dans quelques instants.', 'warning');
        } else if (e.message === 'ALREADY_READY') {
            // Schema already ready — not an error
            return false;
        } else {
            console.error('[V11] Lock acquisition error:', e);
        }
        return false;
    }
};

const v11ReleaseMigrationLock = async () => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return;
    try {
        const { runTransaction, doc } = window.firebaseApi;
        const lockRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.LOCK_DOC);
        await runTransaction(window.firebaseDb, async (transaction) => {
            const snap = await transaction.get(lockRef);
            if (snap.exists()) {
                const data = snap.data();
                // Only delete if we own the lock — never clear another client's lock
                if (data.owner === V11._sessionId) {
                    transaction.delete(lockRef);
                }
            }
            // If lock doesn't exist or we don't own it, no-op
        });
    } catch (e) {
        console.error('[V11] Lock release error:', e);
    }
};

// Helper: refresh lease on the migration lock (called before each table/chunk)
const v11RefreshLease = async () => {
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return false;
    try {
        const { runTransaction, doc } = window.firebaseApi;
        const lockRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.LOCK_DOC);
        await runTransaction(window.firebaseDb, async (transaction) => {
            const snap = await transaction.get(lockRef);
            if (!snap.exists()) {
                throw new Error('LOCK_LOST');
            }
            const data = snap.data();
            if (data.owner !== V11._sessionId) {
                throw new Error('LOCK_LOST');
            }
            transaction.set(lockRef, {
                locked: true,
                owner: V11._sessionId,
                lockedAt: new Date().toISOString(),
                version: V11.VERSION
            });
        });
        return true;
    } catch (e) {
        if (e.message === 'LOCK_LOST') {
            console.error('[V11] Lease refresh failed — lock perdu ou inexistant');
            showToast('Verrou de migration perdu. Migration annulée.', 'error');
        } else {
            console.error('[V11] Lease refresh error:', e);
        }
        return false;
    }
};

const v11RunMigration = async () => {
    // Check status first
    const status = await v11CheckMigrationStatus();
    if (status.error) return { success: false, error: 'STATUS_UNAVAILABLE' };
    if (status.migrated) {
        console.log('[V11] Migration already complete');
        return { success: true, alreadyMigrated: true };
    }

    // Acquire lock — only set lockAcquired after true confirmation
    let lockAcquired = false;
    let lockError = null;
    try {
        const locked = await v11AcquireMigrationLock();
        if (!locked) return { success: false, error: 'LOCK_FAILED' };
        lockAcquired = true;
        V11._migrating = true;   // all writes go to queue during migration
    } catch (e) {
        lockError = e;
    } finally {
        if (lockAcquired) {
            // Will be released in the outer finally after migration completes or fails
        } else if (lockError) {
            console.error('[V11] Lock acquisition threw:', lockError);
            return { success: false, error: 'LOCK_THREW' };
        } else {
            return { success: false, error: 'LOCK_FAILED' };
        }
    }

    const { doc, getDoc, getDocs, collection, runTransaction } = window.firebaseApi;
    const lockRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.LOCK_DOC);
    const CHUNK_MAX = 499; // max records per chunk; +1 lock mutation = 500 Firestore limit

    try {
        // Step 1: Push dirty legacy tables (v10 unsynced changes) — VALIDATE FIRST
        const dirty = getDirtyTables();
        const dirtySet = new Set(dirty);
        // Pre-validate ALL dirty tables' raw local data before any push
        // Cache validated data for reuse in Step 2 merge logic.
        const dirtyCache = {};
        if (dirty.length > 0) {
            const validated = v11ValidateDirtyTables(dirty);
            if (!validated.valid) {
                showToast(validated.reason + ' Migration annulée, données locales intactes.', 'error');
                return { success: false, error: 'DIRTY_VALIDATION_FAILED:' + validated.table, table: validated.table };
            }
            Object.assign(dirtyCache, validated.cache);
            // Push only validated dirty tables using cached raw data, never DB.get
            for (const key of dirty) {
                if (!ALL_TABLES.includes(key)) continue;
                try {
                    const data = dirtyCache[key] || [];
                    const ok = await DB.syncToFirebase(key, data);
                    if (!ok) {
                        console.error('[V11] Échec push dirty pre-migration pour', key, '— impossible de garantir cohérence cloud. Migration annulée.');
                        showToast(
                            `Échec de synchronisation cloud de la table « ${key} ». Migration annulée, données legacy intactes.`,
                            'error'
                        );
                        return { success: false, error: 'DIRTY_PUSH_FAILED:' + key, table: key };
                    }
                } catch (e) {
                    console.error('[V11] Pre-migration push threw for', key, e);
                    showToast(
                        `Erreur lors de la synchronisation de « ${key} » vers le cloud. Migration annulée, données legacy intactes.`,
                        'error'
                    );
                    return { success: false, error: 'DIRTY_PUSH_THREW:' + key, table: key };
                }
            }
        }

        // Step 2: Validate ALL records and build merged maps
        // Read localStorage RAW — never pass through DB.get which normalizes [] for corruption.
        // Reuse dirtyCache for tables already validated and pushed.
        // Distinguish: missing key → []; parse error → abort; not array → abort.
        const allTablesValid = [];
        for (const table of ALL_TABLES) {
            let localData = [];
            if (table in dirtyCache) {
                // Reuse cached validated data from Step 1
                localData = dirtyCache[table];
            } else {
                const raw = localStorage.getItem('thecol_' + table);
                if (raw !== null) {
                    try {
                        const parsed = JSON.parse(raw);
                        if (!Array.isArray(parsed)) {
                            showToast(`Données locales corrompues pour « ${table} » : tableau attendu. Migration annulée.`, 'error');
                            console.error('[V11] Table', table, 'local data is not an array');
                            return { success: false, error: 'INVALID_LOCAL_DATA', table };
                        }
                        localData = parsed;
                    } catch (e) {
                        showToast(`Données locales corrompues pour « ${table} » : JSON invalide. Migration annulée.`, 'error');
                        console.error('[V11] Table', table, 'local data malformed JSON:', e);
                        return { success: false, error: 'MALFORMED_LOCAL_DATA', table };
                    }
                } // else: key missing → empty array (permit)
            }

            // Read legacy cloud data (base for merge) — fail-closed
            let legacyData = [];
            try {
                const legacySnap = await getDoc(doc(window.firebaseDb, 'data', table));
                if (legacySnap.exists()) {
                    const d = legacySnap.data().data;
                    if (!Array.isArray(d)) {
                        // Legacy doc exists but data is NOT an array → abort immediately.
                        // No cleanup/write/ready after an invalid source.
                        showToast(
                            `Données legacy cloud corrompues pour « ${table} » (tableau attendu). Migration annulée, données legacy intactes.`,
                            'error'
                        );
                        console.error('[V11] Legacy doc for', table, 'exists but data is not an array:', typeof d);
                        return { success: false, error: 'LEGACY_NOT_ARRAY:' + table, table };
                    }
                    legacyData = d;
                }
            } catch (e) {
                console.error('[V11] Erreur lecture legacy doc pour', table, e);
                showToast(
                    `Erreur lors de la lecture des données legacy pour « ${table} ». Migration annulée, données legacy intactes.`,
                    'error'
                );
                return { success: false, error: 'LEGACY_READ_FAILED:' + table, table };
            }

            // Validate IDs using the centralized helper
            const validateIds = (records, sourceLabel) => {
                const seen = new Set();
                for (const rec of records) {
                    const err = v11ValidateId(rec && rec.id, seen);
                    if (err) {
                        showToast(
                            `${err} dans les données ${sourceLabel} de « ${table} ». Migration annulée, données legacy intactes.`,
                            'error'
                        );
                        console.error(`[V11] ${err} dans ${sourceLabel} de`, table, rec);
                        return { valid: false };
                    }
                }
                return { valid: true };
            };

            const legOk = validateIds(legacyData, 'legacy (cloud)');
            if (!legOk.valid) {
                return { success: false, error: 'INVALID_LEGACY_ID:' + table, table };
            }

            const hasPendingOps = v11PendingRecords().some(op => op.table === table);
            const useLocal = dirtySet.has(table) || hasPendingOps || legacyData.length === 0;

            if (useLocal && !(table in dirtyCache)) {
                // Only validate if not already validated via dirty cache
                const locOk = validateIds(localData, 'locales');
                if (!locOk.valid) {
                    return { success: false, error: 'INVALID_LOCAL_ID:' + table, table };
                }
            }

            // Build merged map: start with cloud legacy as base
            const mergedMap = new Map();
            for (const rec of legacyData) {
                mergedMap.set(rec.id, rec);
            }
            if (useLocal) {
                for (const rec of localData) {
                    mergedMap.set(rec.id, rec);
                }
            }

            const merged = Array.from(mergedMap.values());

            allTablesValid.push({ table, merged, legacyPreserved: legacyData.length > 0 });
        }

        // Step 3: For each table, DELETE stale v11 records that are NOT in the final merged set
        // (handles partial migration reprise — cleans up orphaned docs)
        // Each chunk uses runTransaction to atomically verify lock + perform mutations + renew lease.
        for (const { table, merged } of allTablesValid) {
            // Refresh lease before each table
            const leaseOk = await v11RefreshLease();
            if (!leaseOk) {
                return { success: false, error: 'LEASE_LOST', table };
            }

            // List existing v11 records for this table
            let existingIds = new Set();
            try {
                const collRef = collection(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION);
                const snap = await getDocs(collRef);
                existingIds = new Set();
                snap.forEach(docSnap => { existingIds.add(docSnap.id); });
            } catch (e) {
                console.error('[V11] Erreur liste enregistrements v11 pour', table, e);
                showToast(
                    `Erreur lors de la lecture des enregistrements v11 pour « ${table} ». Migration annulée, données legacy intactes.`,
                    'error'
                );
                return { success: false, error: 'V11_RECORDS_READ_FAILED:' + table, table };
            }

            // Determine stale IDs: existing but not in final merged set
            const mergedIdSet = new Set(merged.map(r => r.id));
            const staleIds = [];
            for (const id of existingIds) {
                if (!mergedIdSet.has(id)) staleIds.push(id);
            }

            // Delete stale records in transactional chunks (max 499 + 1 lock mutation)
            if (staleIds.length > 0) {
                console.log(`[V11] Cleaning ${staleIds.length} stale record(s) from`, table);
                for (let i = 0; i < staleIds.length; i += CHUNK_MAX) {
                    const chunk = staleIds.slice(i, i + CHUNK_MAX);
                    try {
                        await runTransaction(window.firebaseDb, async (transaction) => {
                            // Verify lock ownership + lease INSIDE transaction
                            const ls = await transaction.get(lockRef);
                            if (!ls.exists()) throw new Error('LOCK_LOST');
                            const ld = ls.data();
                            if (ld.owner !== V11._sessionId) throw new Error('LOCK_LOST');
                            const lockT = ld.lockedAt ? new Date(ld.lockedAt).getTime() : 0;
                            if (Date.now() - lockT >= V11.LOCK_EXPIRY_MS) throw new Error('LOCK_EXPIRED');

                            for (const id of chunk) {
                                const ref = doc(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION, id);
                                transaction.delete(ref);
                            }

                            // Renew lock in same transaction
                            transaction.set(lockRef, {
                                locked: true,
                                owner: V11._sessionId,
                                lockedAt: new Date().toISOString(),
                                version: V11.VERSION
                            });
                        });
                    } catch (e) {
                        if (e.message === 'LOCK_LOST' || e.message === 'LOCK_EXPIRED') {
                            console.error('[V11] Lease perdu pendant nettoyage', table, '-', e.message);
                            showToast('Verrou de migration perdu ou expiré. Migration annulée.', 'error');
                        } else {
                            console.error('[V11] Stale cleanup transaction error for', table, e);
                            showToast('Erreur lors du nettoyage des enregistrements obsolètes. Migration annulée.', 'error');
                        }
                        return { success: false, error: 'CLEANUP_FAILED:' + e.message, table };
                    }
                }
            }
        }

        // Step 4: Write merged records for all tables — transactional chunks (max 499 + lock)
        for (const { table, merged } of allTablesValid) {
            // Refresh lease before each table's write phase
            const leaseOk = await v11RefreshLease();
            if (!leaseOk) {
                return { success: false, error: 'LEASE_LOST', table };
            }

            for (let i = 0; i < merged.length; i += CHUNK_MAX) {
                const chunk = merged.slice(i, i + CHUNK_MAX);
                try {
                    let hasWrites = false;
                    await runTransaction(window.firebaseDb, async (transaction) => {
                        // Verify lock ownership + lease INSIDE transaction
                        const ls = await transaction.get(lockRef);
                        if (!ls.exists()) throw new Error('LOCK_LOST');
                        const ld = ls.data();
                        if (ld.owner !== V11._sessionId) throw new Error('LOCK_LOST');
                        const lockT = ld.lockedAt ? new Date(ld.lockedAt).getTime() : 0;
                        if (Date.now() - lockT >= V11.LOCK_EXPIRY_MS) throw new Error('LOCK_EXPIRED');

                        for (const record of chunk) {
                            // Use centralized validator — never create op with invalid ID
                            const idErr = v11ValidateId(record.id);
                            if (idErr) {
                                console.error('[V11] BUG: ID invalide après validation dans', table, record.id, '-', idErr);
                                continue;
                            }
                            const ref = doc(window.firebaseDb, V11.TABLES_COLLECTION, table, V11.RECORDS_SUBCOLLECTION, record.id);
                            const now = Date.now();
                            transaction.set(ref, {
                                record,
                                updatedAt: v11Maj(),
                                _version: now
                            });
                            if (!V11._versions[table]) V11._versions[table] = {};
                            V11._versions[table][record.id] = now;
                            hasWrites = true;
                        }

                        // Renew lock in same transaction (total = chunk.length + 1 ≤ 500)
                        transaction.set(lockRef, {
                            locked: true,
                            owner: V11._sessionId,
                            lockedAt: new Date().toISOString(),
                            version: V11.VERSION
                        });
                    });
                    // v11SaveVersions outside the transaction (Firestore has no callback after commit)
                    if (hasWrites) {
                        v11SaveVersions();
                    }
                } catch (e) {
                    if (e.message === 'LOCK_LOST' || e.message === 'LOCK_EXPIRED') {
                        console.error('[V11] Lease perdu pendant écriture', table, '-', e.message);
                        showToast('Verrou de migration perdu ou expiré. Migration annulée.', 'error');
                    } else {
                        console.error('[V11] Write transaction error for', table, 'chunk', i, e);
                        showToast('Erreur lors de l\'écriture des données migrées. Migration annulée.', 'error');
                    }
                    return { success: false, error: 'WRITE_FAILED:' + e.message, table, chunk: i };
                }
            }
            console.log('[V11] Table migrée:', table, merged.length, 'enregistrements');
        }

        // Step 5: Mark schema as ready via transaction — verify lease + ownership atomically
        try {
            await runTransaction(window.firebaseDb, async (transaction) => {
                // Re-read schema inside transaction
                const schemaSnap = await transaction.get(v11GetSchemaDocRef());
                if (schemaSnap.exists()) {
                    const sd = schemaSnap.data();
                    if (sd.version === V11.VERSION && sd.ready === true) {
                        // Already ready — not a failure
                        return;
                    }
                }
                // Re-verify lock: owner + lease
                const lRef = doc(window.firebaseDb, V11.SYNC_META_COLLECTION, V11.LOCK_DOC);
                const lockSnap = await transaction.get(lRef);
                if (!lockSnap.exists()) throw new Error('LOCK_LOST');
                const lData = lockSnap.data();
                if (lData.owner !== V11._sessionId) throw new Error('LOCK_LOST');
                const lockTime = lData.lockedAt ? new Date(lData.lockedAt).getTime() : 0;
                if (Date.now() - lockTime >= V11.LOCK_EXPIRY_MS) throw new Error('LOCK_EXPIRED');
                // Write ready
                transaction.set(v11GetSchemaDocRef(), {
                    version: V11.VERSION,
                    ready: true,
                    migratedAt: new Date().toISOString(),
                    tables: ALL_TABLES
                });
                // Renew lock alongside schema ready (atomic)
                transaction.set(lRef, {
                    locked: true,
                    owner: V11._sessionId,
                    lockedAt: new Date().toISOString(),
                    version: V11.VERSION
                });
            });
        } catch (e) {
            if (e.message === 'LOCK_LOST' || e.message === 'LOCK_EXPIRED') {
                console.error('[V11] Schema ready transaction failed:', e.message);
                showToast(
                    'Verrou de migration perdu ou expiré lors de la finalisation. Migration annulée, données legacy intactes.',
                    'error'
                );
            } else {
                console.error('[V11] Schema ready transaction error:', e);
                showToast(
                    'Erreur lors de la finalisation de la migration. Les documents legacy sont conservés.',
                    'error'
                );
            }
            return { success: false, error: 'SCHEMA_READY_FAILED:' + e.message };
        }

        localStorage.setItem(V11.READY_KEY, '1');
        v11SaveVersions();
        console.log('[V11] Migration terminée');
        showToast('Migration v11 terminée avec succès', 'success');
        return { success: true };
    } catch (e) {
        console.error('[V11] Migration error:', e);
        showToast('Erreur lors de la migration des données. Les documents legacy sont conservés intacts.', 'error');
        return { success: false, error: e.message };
    } finally {
        V11._migrating = false;
        if (lockAcquired) {
            try {
                await v11ReleaseMigrationLock();
            } catch (releaseErr) {
                console.error('[V11] Échec libération verrou de migration:', releaseErr);
            }
        }
    }
};

// --- V11 Real-time listeners ---
// surPremier(ok) : appelé une fois, au premier instantané du serveur appliqué (true)
// ou à son échec (false). Le démarrage s'en sert comme lecture initiale de la table.
const v11StartListener = (table, surPremier = null, { complet = false } = {}) => {
    let premierSignale = false;
    const signalerPremier = ok => {
        if (premierSignale) return;
        premierSignale = true;
        if (surPremier) surPremier(ok);
    };
    if (!window.firebaseReady || !window.firebaseDb || !window.firebaseApi) return null;
    // If a listener already exists, unsubscribe first (idempotent relogin/restart)
    v11StopListener(table);

    if (V11._memoryProtectedTables.has(table)) {
        console.warn('[V11] Table protégée en mémoire, listener refusé pour', table);
        return null;
    }
    // Skip invalidated tables — réactivation possible via DB.set valide
    if (v11GetInvalidTables().includes(table)) {
        console.warn('[V11] Table invalidée, listener refusé pour', table);
        return null;
    }
    try {
        const { onSnapshot, query, where, Timestamp } = window.firebaseApi;
        const collRef = v11GetRecordsCollRef(table);
        const curseur = !complet && typeof Timestamp?.fromMillis === 'function' ? v11CurseurUtilisable(table) : null;
        const differentiel = !!curseur;
        const source = differentiel
            ? query(collRef, where('updatedAt', '>', Timestamp.fromMillis(Math.max(0, curseur.maj - V11_CHEVAUCHEMENT_MS))))
            : collRef;
        const sessionGen = _appSessionGen;
        let unsubscribe;
        let presents = null;     // fiches du dernier résultat différentiel du serveur
        let verifie = !differentiel;
        const stop = () => unsubscribe?.();
        V11._listeners[table] = stop;
        const current = () => sessionGen === _appSessionGen && window.firebaseReady && V11._listeners[table] === stop;
        unsubscribe = onSnapshot(source, { includeMetadataChanges: true }, (snapshot) => {
            if (!current() || !window._appStarted || V11._memoryProtectedTables.has(table)) {
                signalerPremier(false);
                return;
            }
            if (!v11ServerSnapshot(snapshot)) {
                V11._liveTables.delete(table);
                v11UpdateSyncStatus();
                return;
            }
            let disparues = [];
            try {
                if (differentiel) {
                    const records = v11ApplyDeltaSnapshot(table, snapshot);
                    if (!records) {
                        V11._liveTables.delete(table);
                        v11UpdateSyncStatus();
                        signalerPremier(false);
                        return;
                    }
                    const ids = new Set(records.map(r => r.id));
                    if (presents) disparues = [...presents].filter(id => !ids.has(id));
                    presents = ids;
                } else {
                    if (!v11ApplyTableSnapshot(table, snapshot)) {
                        V11._liveTables.delete(table);
                        v11UpdateSyncStatus();
                        signalerPremier(false);
                        return;
                    }
                    const docs = [];
                    snapshot.forEach(d => docs.push(d));
                    v11AvancerCurseur(table, docs, true);
                }
                if (verifie) V11._liveTables.add(table);
            } catch (e) {
                console.error('[V11] Notification non appliquée', table, e);
                V11._liveTables.delete(table);
                V11._syncIssues.set(table, 'lecture impossible');
                v11UpdateSyncStatus();
                signalerPremier(false);
                return;
            }
            if (disparues.length) v11VerifierDisparues(table, disparues, current);
            if (!verifie) {
                // Premier résultat différentiel : le serveur a-t-il autant de fiches que cet appareil ?
                verifie = true;
                v11CompteConforme(table).then(conforme => {
                    if (!current()) return signalerPremier(false);
                    if (conforme) {
                        V11._liveTables.add(table);
                        v11UpdateSyncStatus();
                        return signalerPremier(true);
                    }
                    console.warn('[V11] Nombre de fiches différent du serveur, relecture complète de', table);
                    if (!v11StartListener(table, signalerPremier, { complet: true })) signalerPremier(false);
                }, e => {
                    if (!current()) return signalerPremier(false);
                    console.warn('[V11] Comptage impossible, relecture complète de', table, e);
                    if (!v11StartListener(table, signalerPremier, { complet: true })) signalerPremier(false);
                });
            } else {
                v11UpdateSyncStatus();
                signalerPremier(true);
            }

            // Debounced re-render of current view — différé si un champ dans
            // #content est actif (saisie en cours) ; le snapshot est déjà
            // appliqué à localStorage, seul le re-render visuel est reporté.
            if (V11._debounceTimer) clearTimeout(V11._debounceTimer);
            V11._debounceTimer = setTimeout(() => {
                V11._debounceTimer = null;
                if (sessionGen !== _appSessionGen) return;
                const hash = window.location.hash.slice(1) || 'jumeau';
                const page = hash.split('?')[0];
                if (page !== 'jumeau' && page !== 'dashboard' && page !== 'stock' && page !== 'commandes' &&
                    page !== 'pointage' && page !== 'livraisons' && page !== 'production' &&
                    page !== 'inventaire' && page !== 'parametres' && page !== 'archives' &&
                    page !== 'historique' && page !== 'comptabilite' && page !== 'hygiene') return;
                _renderCurrentViewSafe();
            }, 300);
        }, (error) => {
            if (!current()) {
                signalerPremier(false);
                return;
            }
            console.error('[V11] Snapshot error for table', table, error);
            v11StopListener(table);
            V11._syncIssues.set(table, v11QuotaAtteint(error) ? V11_QUOTA : 'abonnement interrompu');
            v11UpdateSyncStatus();
            // Au démarrage, le résumé de la synchronisation signale l'échec une seule fois
            if (surPremier && !premierSignale) signalerPremier(false);
            else showToast(`Suivi en direct interrompu pour « ${table} ». Relancez la synchronisation.`, 'warning');
        });
        if (typeof unsubscribe !== 'function' || !current()) {
            v11StopListener(table);
            return null;
        }
        return stop;
    } catch (e) {
        v11StopListener(table);
        console.error('[V11] Failed to start listener for', table, e);
        return null;
    }
};

// Quota de lectures du forfait gratuit épuisé (erreur 429) : rien n'est perdu, la file attend
const V11_QUOTA = 'quota Firebase atteint';
const V11_MESSAGE_QUOTA = 'Firebase a atteint son quota de lectures du jour. Les saisies restent sur cet appareil et partiront quand il répondra de nouveau.';
const v11QuotaAtteint = (erreur) => erreur?.code === 'resource-exhausted';

// Délai d'attente des premiers instantanés au démarrage (grosses tables, réseau lent)
const V11_PREMIERE_LECTURE_MS = 30000;

// Abonne les 15 tables. Avec attendre, résout quand chaque table a reçu son premier
// instantané du serveur, ou après le délai : une table encore sans réponse est signalée
// « lecture non confirmée » jusqu'à ce que son instantané arrive.
const v11StartAllListeners = async (attendre = false, complet = false) => {
    const premiers = ALL_TABLES.map(table => new Promise(resolve => {
        if (!v11StartListener(table, attendre ? resolve : null, { complet })) {
            if (!V11._syncIssues.has(table)) V11._syncIssues.set(table, 'abonnement indisponible');
            resolve(false);
        } else if (!attendre) resolve(true);
    }));
    if (!attendre) return;
    let delai;
    await Promise.race([
        Promise.all(premiers),
        new Promise(resolve => { delai = setTimeout(resolve, V11_PREMIERE_LECTURE_MS); })
    ]);
    clearTimeout(delai);
    for (const table of ALL_TABLES) {
        if (!V11._liveTables.has(table) && !V11._syncIssues.has(table)) V11._syncIssues.set(table, 'lecture non confirmée');
    }
    v11CompleterCurseurs();
};

// --- Re-render protection : ne pas remplacer #content pendant qu'une saisie
// est en cours à l'intérieur (les champs dans une modale hors #content sont
// ignorés). Le snapshot est déjà appliqué à localStorage, seul le re-render
// visuel est différé.
const _isContentFieldActive = () => {
    const active = document.activeElement;
    if (!active || active === document.body) return false;
    const content = document.getElementById('content');
    if (!content || !content.contains(active)) return false;
    const tag = (active.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (active.isContentEditable) return true;
    return false;
};

const _renderCurrentViewSafe = () => {
    // Session valide ?
    if (!window.firebaseReady || !window._appStarted) return;
    if (_isContentFieldActive()) {
        V11._pendingRender = true;
        return;
    }
    V11._pendingRender = false;
    renderCurrentView();
};

const _flushPendingRender = () => {
    if (!V11._pendingRender) return;
    V11._pendingRender = false;
    if (!window.firebaseReady || !window._appStarted) return;
    // L'utilisateur a peut-être déjà ouvert un nouveau champ dans #content
    // pendant le délai ; re-vérifier avant de remplacer le DOM.
    if (_isContentFieldActive()) {
        V11._pendingRender = true;
        return;
    }
    // Différer au prochain tick pour ne pas voler le focus tout de suite
    setTimeout(() => {
        if (!window.firebaseReady || !window._appStarted) { V11._pendingRender = false; return; }
        if (_isContentFieldActive()) {
            V11._pendingRender = true;
            return;
        }
        V11._pendingRender = false;
        renderCurrentView();
    }, 50);
};

// Quand un champ dans #content perd le focus, tenter de rejouer le rendu
// différé. Délégation au niveau document pour survivre aux re-renders.
// Le drapeau V11._pendingRender n'est positionné QUE par
// _renderCurrentViewSafe() lorsqu'un rendu doit avoir lieu mais qu'un champ
// de saisie actif dans #content l'empêche. Aucun listener focusin ne doit
// armer ce drapeau en dehors de ce chemin.
if (!window.__v11ContentBlurBound) {
    window.__v11ContentBlurBound = true;
    document.addEventListener('focusout', (e) => {
        const target = e.target;
        if (!target) return;
        const content = document.getElementById('content');
        if (!content || !content.contains(target)) return;
        const tag = (target.tagName || '').toUpperCase();
        const isField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
        if (!isField) return;
        // Idempotent : flusher seulement si un rendu est réellement en attente.
        // _flushPendingRender vérifie lui-même V11._pendingRender et sort sinon.
        if (!V11._pendingRender) return;
        // Attendre que le focus se soit posé ailleurs
        setTimeout(_flushPendingRender, 0);
    }, true);
}

const v11StopAllListeners = () => {
    if (V11._debounceTimer) { clearTimeout(V11._debounceTimer); V11._debounceTimer = null; }
    V11._pendingRender = false;
    Object.keys(V11._listeners).forEach(v11StopListener);
};

const firebaseIndisponible = (erreur) => {
    console.error('Vérification de la session impossible :', erreur);
    if (window.firebaseReady) return;
    lockShell();
    document.getElementById('loginLoading').style.display = 'none';
    document.getElementById('loginForm').style.display = 'none';
    document.getElementById('loginIndisponible').hidden = false;
};

const configureFirebase = (appSdk, firestoreSdk, authSdk) => {
    if (window.firebaseDb && window.firebaseAuth) return;
    const { initializeApp, getApps, getApp } = appSdk;
    const {
        getFirestore, doc, setDoc, getDoc, getDocs, getDocsFromServer, collection, query, where, orderBy, startAfter, limit,
        onSnapshot, deleteDoc, writeBatch, runTransaction, serverTimestamp,
        getDocFromServer, getCountFromServer, updateDoc, Timestamp
    } = firestoreSdk;
    const {
        getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
        setPersistence, browserLocalPersistence
    } = authSdk;

    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    const db = getFirestore(app);
    const auth = getAuth(app);
    setPersistence(auth, browserLocalPersistence).catch(() => {});

    const attente = setTimeout(() => firebaseIndisponible(new Error('Délai de vérification dépassé')), 12000);
    onAuthStateChanged(auth, (user) => {
        clearTimeout(attente);
        document.getElementById('loginIndisponible').hidden = true;
        if (!user) {
            resetAppSession();
            terminerDeconnexionPartagee();
            return;
        }

        if (deconnexionPartageeEnCours()) {
            lockShell();
            signOut(auth).catch(firebaseIndisponible);
            return;
        }

        window.firebaseReady = true;
        unlockShell();
        const loginScreen = document.getElementById('loginScreen');
        const loginPassword = document.getElementById('loginPassword');
        const loginError = document.getElementById('loginError');
        const loginBusy = document.getElementById('loginBusy');
        const loginBtn = document.getElementById('loginBtn');
        const syncBtn = document.getElementById('syncBtn');
        if (loginScreen) loginScreen.style.display = 'none';
        if (loginPassword) loginPassword.value = '';
        if (loginError) { loginError.textContent = ''; loginError.style.display = 'none'; }
        if (loginBusy) loginBusy.style.display = 'none';
        if (loginBtn) loginBtn.style.display = 'inline-flex';
        if (syncBtn) syncBtn.style.display = 'inline-flex';
        window.startApp();
    }, (e) => {
        clearTimeout(attente);
        if (window.firebaseReady) resetAppSession();
        firebaseIndisponible(e);
    });

    window.firebaseApi = {
        doc, setDoc, getDoc, getDocs, getDocsFromServer, collection, query, where, orderBy, startAfter, limit,
        onSnapshot, deleteDoc, writeBatch, runTransaction, serverTimestamp,
        getDocFromServer, getCountFromServer, updateDoc, Timestamp
    };
    window.firebaseDb = db;
    window.firebaseAuth = {
        signIn: (password) => signInWithEmailAndPassword(auth, FIREBASE_AUTH_EMAIL, password),
        signOut: () => signOut(auth),
        isAuthenticated: () => !!auth.currentUser
    };
};

let chargementFirebase = null;
const chargerFirebase = async () => {
    let attente;
    try {
        const modules = await Promise.race([
            Promise.all([
                import('./vendor/firebase/firebase-app.js'),
                import('./vendor/firebase/firebase-firestore.js'),
                import('./vendor/firebase/firebase-auth.js')
            ]),
            new Promise((_, reject) => {
                attente = setTimeout(() => reject(new Error('Délai de chargement dépassé')), 12000);
            })
        ]);
        configureFirebase(...modules);
        return true;
    } catch (e) {
        firebaseIndisponible(e);
        return false;
    } finally {
        clearTimeout(attente);
    }
};

window.initFirebase = () => {
    if (window.firebaseDb && window.firebaseAuth) return Promise.resolve(true);
    if (!chargementFirebase) {
        chargementFirebase = chargerFirebase().finally(() => { chargementFirebase = null; });
    }
    return chargementFirebase;
};

// --- V11 boot ---
const v11BootFirebase = async (manual = false) => {
    const sessionGen = _appSessionGen;
    // Serialize: if a boot is already in progress, return its promise
    if (V11._bootPromise) return V11._bootPromise;

    // Warn if any table is memory-protected (queue persistence failure)
    if (V11._memoryProtectedTables.size > 0) {
        console.warn('[V11]', V11._memoryProtectedTables.size, 'table(s) protégée(s) en mémoire :',
            [...V11._memoryProtectedTables].join(', '));
    }

    const promise = (async () => {
        // Load persisted versions from localStorage so we always have them even after reload
        v11LoadVersions();
        v11GetQueue();
        v11UpdateSyncStatus();

        // Bootstrap mode: if local ready flag is '1' before cloud check,
        // treat DB.set as v11 mode so local changes go to queue, not legacy/dirty.
        if (localStorage.getItem(V11.READY_KEY) === '1') {
            V11._bootstrapping = true;
            V11._isReady = true;
        }

        const waitForFirebase = (timeoutMs = 4000) => new Promise(resolve => {
            const deadline = Date.now() + timeoutMs;
            const check = () => {
                if (window.firebaseReady === true) return resolve(true);
                if (window.firebaseReady === false) return resolve(false);
                if (Date.now() >= deadline) return resolve(false);
                setTimeout(check, 100);
            };
            check();
        });

        const firebaseAvailable = await waitForFirebase();
        if (sessionGen !== _appSessionGen) return false;
        if (firebaseAvailable && navigator.onLine === false && V11._isReady) {
            // Hors ligne : les saisies restent dans la file, le retour du réseau relance le démarrage
            V11._bootstrapping = false;
            v11UpdateSyncStatus();
            return false;
        }
        if (!firebaseAvailable) {
            console.warn('[V11] Firebase indisponible — fonctionnement hors ligne');
            if (V11._isReady) {
                console.log('[V11] V11 mode actif hors ligne (déjà migré)');
                V11._bootstrapping = false;  // _isReady keeps v11Active true
            } else {
                // Première migration offline : on garde _bootstrapping=true
                // pour que les changements locaux continuent d'être mis en file d'attente
                console.log('[V11] V11 mode actif hors ligne (première migration)');
            }
            return;
        }

        try {
            // 1. Check if v11 is already ready
            const status = await v11CheckMigrationStatus();
            if (sessionGen !== _appSessionGen || !window.firebaseReady) return false;
            if (status.error) {
                if (V11._isReady) V11._bootstrapping = false;
                throw status.error;
            }
            const wasReady = status.migrated;

            if (!wasReady) {
                // If was in bootstrap mode but cloud says not ready -> migration incomplete
                // Transition: disable bootstrap _isReady temporarily for migration
                // (local changes already in queue survive because v11RunMigration reads queue)
                if (V11._bootstrapping) {
                    V11._isReady = false;
                    V11._bootstrapping = false;
                }

                // Run migration — it reads raw validated dirty data (never DB.get) and pushes it,
                // then validates ALL sources before merge. No push happens before validation.
                const result = await v11RunMigration();
                if (sessionGen !== _appSessionGen || !window.firebaseReady) return false;
                if (!result.success) {
                    console.error('[V11] Migration failed:', result.error);
                    showToast('Migration v11 échouée. Les données locales sont intactes.', 'error');
                    // Keep _bootstrapping = true so writes stay in queue,
                    // never dirty/pull legacy, until next v11Boot.
                    V11._bootstrapping = true;
                    return;
                }
            }

            // Mark v11 as ready for real
            V11._isReady = true;
            V11._bootstrapping = false;
            localStorage.setItem(V11.READY_KEY, '1');

            v11StopAllListeners();
            V11._syncIssues.clear();
            // Tables de l'ancien mode à reprendre : seul le Sync manuel les relit et les renvoie
            if (manual) {
                for (const table of getDirtyTables().filter(t => ALL_TABLES.includes(t))) {
                    const records = await v11LoadTableRecords(table, true);
                    if (sessionGen !== _appSessionGen || !window.firebaseReady) return false;
                    if (!records && !V11._syncIssues.has(table)) V11._syncIssues.set(table, 'lecture non confirmée');
                }
            }
            // Le premier instantané de chaque abonnement sert de lecture initiale : chaque
            // fiche modifiée depuis la dernière lecture n'est lue qu'une fois ; le Sync manuel relit tout
            await v11StartAllListeners(true, manual);
            if (sessionGen !== _appSessionGen || !window.firebaseReady) return false;

            await v11FlushQueue();
            if (sessionGen !== _appSessionGen || !window.firebaseReady) return false;
            const queue = v11GetQueue();
            const { issues } = v11SyncSummary();
            v11UpdateSyncStatus();
            _renderCurrentViewSafe();
            if (issues.size || queue.length) {
                if ([...issues.values()].includes(V11_QUOTA)) {
                    showToast(V11_MESSAGE_QUOTA, 'warning');
                    return false;
                }
                const details = issues.size ? ` Tables à vérifier dans les paramètres (${issues.size}).` : '';
                showToast(`Synchronisation incomplète.${details} ${queue.length} opération(s) en attente.`, 'warning');
                return false;
            }
            if (manual) showToast(`Lecture des ${ALL_TABLES.length} tables confirmée par le serveur.`, 'success');
            return true;
        } catch (e) {
            if (sessionGen !== _appSessionGen) return false;
            console.error('[V11] Boot error:', e);
            const quota = v11QuotaAtteint(e);
            V11._syncIssues.set('Firebase', quota ? V11_QUOTA : 'connexion non confirmée');
            v11UpdateSyncStatus();
            showToast(quota ? V11_MESSAGE_QUOTA : 'Synchronisation impossible. Vérifiez la connexion et relancez la synchronisation.', quota ? 'warning' : 'error');
            return false;
        }
    })();

    V11._bootPromise = promise;
    try {
        return await promise;
    } finally {
        if (V11._bootPromise === promise) V11._bootPromise = null;
    }
};

// Export v11 functions for testing
window.v11Debug = {
    getQueue: v11GetQueue,
    flushQueue: v11FlushQueue,
    mergeOp: v11MergeOp,
    runMigration: v11RunMigration,
    getVersions: () => V11._versions,
    saveVersions: v11SaveVersions,
    conflictNotified: () => V11._conflictNotified,
    conflicts: () => V11._conflicts,
    blocked: () => v11GetQueue().filter(op => op.blockedReason),
    base: () => V11._base,
    mergeRecord: v11MergeRecord,
    equal: v11Equal,
    status: () => ({
        isReady: V11._isReady,
        bootstrapping: V11._bootstrapping,
        sessionId: V11._sessionId,
        queueLength: v11GetQueue().length,
        blockedCount: v11GetQueue().filter(op => op.blockedReason).length,
        listeners: Object.keys(V11._listeners).length,
        liveTables: [...V11._liveTables],
        issues: Object.fromEntries(v11SyncSummary().issues),
        lastConfirmedAt: V11._lastConfirmedAt,
        hasFlushPromise: V11._flushPromise !== null
    })
};
