// =============================================================================
// Synchronisation V11 — réception : instantanés Firestore, lecture différentielle,
// migration, écouteurs temps réel, chargement du SDK et démarrage de la synchronisation.
// =============================================================================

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

    // Verrou de migration : libéré par le finally extérieur, après la migration (réussie ou non)
    try {
        const locked = await v11AcquireMigrationLock();
        if (!locked) return { success: false, error: 'LOCK_FAILED' };
    } catch (e) {
        console.error('[V11] Lock acquisition threw:', e);
        return { success: false, error: 'LOCK_THREW' };
    }
    V11._migrating = true;   // all writes go to queue during migration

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
        try {
            await v11ReleaseMigrationLock();
        } catch (releaseErr) {
            console.error('[V11] Échec libération verrou de migration:', releaseErr);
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

// Compteur de lots du serveur suivi en direct (une lecture par ouverture) : après une remise
// à zéro des numéros, les autres appareils oublient leur ancien plancher
let arreterSuiviCompteurLots = null;
const suivreCompteurLots = () => {
    if (arreterSuiviCompteurLots || !window.firebaseReady || !window.firebaseApi) return;
    const { doc, onSnapshot } = window.firebaseApi;
    const session = _appSessionGen;
    arreterSuiviCompteurLots = onSnapshot(doc(window.firebaseDb, V11.SYNC_META_COLLECTION, 'numbering-lots'), { includeMetadataChanges: true }, snap => {
        if (session !== _appSessionGen || !v11ServerSnapshot(snap) || !snap.exists()) return;
        const n = snap.data().lastNumber;
        if (Number.isSafeInteger(n) && n >= 0) noterCompteurLots(n);
    }, e => {
        console.warn('[V11] compteur de lots :', e);
        arreterSuiviCompteurLots = null;
    });
};
const arreterCompteurLots = () => {
    arreterSuiviCompteurLots?.();
    arreterSuiviCompteurLots = null;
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
        setPersistence, browserLocalPersistence, initializeAuth, inMemoryPersistence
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
            oublierModeles();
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
        // Redemande le mot de passe (zone dangereuse des Paramètres) dans une session à part,
        // gardée en mémoire : réauthentifier la session de l'app changerait son jeton, et
        // Firestore couperait puis relancerait tous les écouteurs (v15.8)
        verifierMotDePasse: async (password) => {
            const nom = 'verification';
            const existante = getApps().find(a => a.name === nom);
            const verification = existante ? getAuth(existante)
                : initializeAuth(initializeApp(firebaseConfig, nom), { persistence: inMemoryPersistence });
            await signInWithEmailAndPassword(verification, FIREBASE_AUTH_EMAIL, password);
            await signOut(verification);
        },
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
