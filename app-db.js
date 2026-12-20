// =============================================================================
// Stockage local (DB) : lecture et écriture des tables dans localStorage, file V11,
// numérotation des commandes et BL, état de la synchronisation et Sync manuel.
// =============================================================================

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

// Fiches du serveur qui fixent le plancher de la numérotation. Une table suivie en
// direct a déjà sa copie du serveur sur l'appareil : on ne relit que les autres (quota
// de lectures). Le compteur, lu dans la transaction, garantit l'unicité du numéro ;
// ces fiches ne servent qu'au plancher et au BL existant.
const numerotationFichesServeur = async (sources) => {
    const { collection, getDocs } = window.firebaseApi;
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
    return remote;
};

// Plus grand numéro déjà utilisé (« 00123 » ou « 00123-2 » comptent pour 123)
const numerotationPlancher = (records, field) => records.reduce((max, record) => {
    const match = /^(\d+)(?:-\d+)*$/.exec(String(record[field] || ''));
    const number = match ? Number(match[1]) : 0;
    return Number.isSafeInteger(number) && number > max ? number : max;
}, 0);

// Fiche numérotée par le serveur (et la commande liée d'un BL) reprise sur l'appareil
// comme référence de synchronisation ; la commande locale n'est remplacée que si elle
// n'a pas de modification en attente
const appliquerNumerotation = (table, result) => {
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
            const i = commandes.findIndex(record => record.id === linked.record.id);
            if (i === -1) commandes.push(linked.record);
            else commandes[i] = linked.record;
            DB._applyRemoteSnapshot('commandes', commandes);
        }
    }
    v11SaveVersions();
    DB._applyRemoteSnapshot(table, current);
};

const createNumberedRecord = async (table, candidate, commandeAttendue = null) => {
    if (!['commandes', 'livraisons'].includes(table)) throw new Error('Type de document invalide.');
    requireNumberingConnection();
    const session = _appSessionGen;
    try {
        checkNumberingContext(table, candidate, candidate.id, session);
        const { doc, runTransaction } = window.firebaseApi;
        const sources = table === 'livraisons' ? ['livraisons', 'commandes', 'history'] : ['commandes'];
        const remote = await numerotationFichesServeur(sources);
        const field = table === 'commandes' ? 'numero' : 'numeroBL';
        const maximum = numerotationPlancher(sources.flatMap(source => [...remote[source], ...DB.get(source)]), field);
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
        appliquerNumerotation(table, result);
        return result.record;
    } catch (e) {
        console.error('Attribution du numéro impossible :', e);
        if (e.numbering) throw e;
        throw new Error('Création impossible : vérifiez votre connexion et réessayez. Aucun nouveau numéro local n’a été attribué.', { cause: e });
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
