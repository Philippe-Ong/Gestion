// =============================================================================
// Synchronisation V11 — envoi : vidage de la file locale vers Firestore
// (transactions par fiche ou par groupe, stock, journal comptable, conflits).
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

// Étiquettes d'une vente ou d'une livraison annulée (v15.4) : le mouvement s'ajoute au
// stock du serveur, jamais sous 0, et ne fait jamais refuser la vente
const v11ApplyEtiquettes = (base, local, remote) => (!remote || remote.unite !== base.unite ? remote : {
    ...remote,
    quantite: Math.max(0, arrondiInv(Number(remote.quantite) + Number(local.quantite) - Number(base.quantite)))
});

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
    if (table === 'inventaire' && base && !v11Equal(base, remote) && (op.action === 'vente' || op.action === 'restitution')) {
        return v11ApplyEtiquettes(base, record, remote);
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

// Numéro de lot d'un mouvement dans sa transaction : le n° provisoire d'une production
// devient définitif (un n° réservé à « Confirmer » revient à son lot, même sous le
// compteur), ou les n° réservés par l'hygiène sont renumérotés au-dessus du compteur.
// Renvoie { numero, compteur (nouvelle valeur), renumerotes }.
const v11NumeroterGroupe = async (transaction, op, { counterRef, initial, reservationRef }) => {
    const counter = await transaction.get(counterRef);
    const previous = counter.exists() ? counter.data().lastNumber : initial;
    if (!Number.isSafeInteger(previous) || previous < 0) throw new Error('Compteur de lots invalide');
    if (!op.provisional) {
        const { renumerotes, max } = v11RenumeroterReservations(op.reservations, previous);
        return { numero: null, compteur: max, renumerotes };
    }
    const source = op.changes.find(c => c.table === 'lots')?.record;
    const reserve = reservationRef ? v11NumeroReserve(await transaction.get(reservationRef), source) : 0;
    const next = reserve || Math.max(Number(op.provisional), previous + 1);
    if (!Number.isSafeInteger(next) || next <= 0) throw new Error('Compteur de lots invalide');
    return { numero: String(next).padStart(6, '0'), compteur: Math.max(previous, next), renumerotes: [] };
};

// Changements du mouvement avec le numéro définitif : sur les lots et l'historique,
// ou sur les cuves des contrôles d'hygiène renumérotés
const v11ChangesNumerotes = (changes, numero, renumerotes) => {
    if (numero) {
        return changes.map(change => {
            if (!['lots', 'history'].includes(change.table) || !change.record) return change;
            return { ...change, record: { ...change.record, numLot: numero } };
        });
    }
    if (renumerotes.length) {
        return changes.map(change => (change.table === 'hygiene'
            ? { ...change, record: v11RenommerCuves(change.record, renumerotes) } : change));
    }
    return changes;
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
        const { numero, compteur, renumerotes } = numerotation
            ? await v11NumeroterGroupe(transaction, op, { counterRef, initial, reservationRef })
            : { numero: null, compteur: null, renumerotes: [] };
        const changes = v11ChangesNumerotes(op.changes, numero, renumerotes);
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

// --- Suite d'une opération envoyée : file, base de fusion et versions locales ---

// Conflit de champ : l'opération en attente reste dans la file, bloquée
const v11ApresConflitChamps = (op, result) => {
    const queue = v11GetQueue();
    const pending = queue.find(item => item.type === 'upsert' && item.table === op.table
        && item.recordId === op.recordId && !item.blockedReason);
    if (pending?.base) {
        const { conflicts } = v11MergeQueuedRecord(pending, result.remote);
        if (conflicts.length) v11BlockFieldConflict(queue, pending, conflicts, result.remote);
    }
};

// Modification refusée par le serveur : bloquée dans la file, la fiche locale
// reprend l'état distant (ou disparaît s'il n'existe plus)
const v11ApresUpsertBloque = (op, result) => {
    const latestQueue = v11GetQueue();
    const pending = latestQueue.find(item => item.table === op.table && item.recordId === op.recordId);
    if (!pending || pending.type !== 'upsert') return;
    pending.blockedReason = result.reason;
    pending.blockedAt = new Date().toISOString();
    if (result.message) pending.message = result.message;
    if (!v11SetQueue(latestQueue)) {
        v11ProtectTable(op.table);
        showToast(`Le conflit sur « ${op.table} » n'a pas pu être sauvegardé. Exportez vos données avant de recharger la page.`, 'error');
        return;
    }
    const current = DB.get(op.table).filter(record => record.id !== op.recordId);
    if (result.merged) current.push(v11Clone(result.merged));
    DB._applyRemoteSnapshot(op.table, current);
    v11SetBase(op.table, op.recordId, result.merged);
    if (!result.merged) delete V11._versions[op.table]?.[op.recordId];
    V11._conflicts.push({ table: op.table, recordId: op.recordId, fields: [result.reason], at: pending.blockedAt });
    v11NotifyBlockedOp(pending);
};

// Suppression refusée (fiche modifiée ailleurs) : la fiche locale est rétablie
const v11ApresSuppressionBloquee = (op, result) => {
    const conflictKey = `${op.table}/${op.recordId}`;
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
};

// Une modification plus récente de la même fiche attend dans la file : elle
// repart de l'état écrit. Renvoie false si elle entre alors en conflit.
const v11RebaserOperationSuivante = (op, result, pendingQueue, pending) => {
    const localBefore = v11Clone(pending.record);
    if (result.merged) {
        if (op.type === 'upsert') {
            const rebased = v11MergeQueuedRecord({ ...pending, base: op.record }, result.merged);
            if (rebased.conflicts.length) {
                pending.base = v11Clone(op.record);
                pending.baseCaptured = true;
                v11BlockFieldConflict(pendingQueue, pending, rebased.conflicts, result.merged);
                return false;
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
    return true;
};

// Écriture faite : la base devient l'état réellement écrit sur le serveur.
// Renvoie false si l'opération suivante de la même fiche entre en conflit.
const v11ApresEcriture = (op, result) => {
    const pendingQueue = v11GetQueue();
    const pending = pendingQueue.find(item => item.table === op.table && item.recordId === op.recordId && item.id !== op.id);
    if (pending && pending.type === 'upsert' && !pending.blockedReason
        && !v11RebaserOperationSuivante(op, result, pendingQueue, pending)) return false;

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

    // Versions locales
    if (result.confirmedVersion !== undefined) {
        if (!V11._versions[op.table]) V11._versions[op.table] = {};
        V11._versions[op.table][op.recordId] = result.confirmedVersion;
    } else if (op.type === 'delete' || result.action === 'audit-replayed') {
        delete V11._versions[op.table]?.[op.recordId];
    }
    return true;
};

// Renvoie true quand l'opération est terminée et peut quitter la file
const v11ApresOperation = (op, result) => {
    switch (result.action) {
        case 'field-conflict':
            v11ApresConflitChamps(op, result);
            return false;
        case 'blocked-upsert':
            v11ApresUpsertBloque(op, result);
            return false;
        case 'blocked-delete':
            v11ApresSuppressionBloquee(op, result);
            return true;
        default:
            if (result.action === 'noop' && !result.merged) return true;
            return v11ApresEcriture(op, result);
    }
};

const v11SuppressionExercice = op => op.type === 'delete' && op.table === 'compta_exercices' && Number.isSafeInteger(op.base?.annee);

// Transaction d'une opération simple (upsert ou delete d'un enregistrement) :
// fusion à trois voies avec l'état distant ; refus quand l'écriture écraserait
// le travail d'un autre appareil (suppression d'une fiche modifiée, fiche
// supprimée ou créée ailleurs, statut de commande, numéro d'écriture changé).
const v11TransactionOperation = (op, session, { ref, traceRef, sourceJournal, newVersion, updatedAt }) => async (transaction) => {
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
        // Exercice supprimé : l'index de son journal ne garde que les écritures restées sur le
        // serveur, pour qu'un exercice recréé numérote de nouveau depuis la première ligne
        const journal = v11SuppressionExercice(op) && sourceJournal ? await transaction.get(sourceJournal.ref) : null;
        // Écriture supprimée : son n° redevient libre pour un import, sans être redonné à une facture
        const indexLigne = op.table === 'compta_ecritures' && Number.isSafeInteger(base.annee) && v11JournalLigneValide(base.ligne)
            ? await transaction.get(v11RefJournal(base.annee)) : null;
        transaction.delete(ref);
        if (indexLigne?.exists() && indexLigne.data().lignes?.[base.ligne]?.includes(op.recordId)) {
            const { [base.ligne]: titulaires, ...lignes } = indexLigne.data().lignes;
            const restants = titulaires.filter(id => id !== op.recordId);
            transaction.set(v11RefJournal(base.annee), { ...indexLigne.data(), lignes: restants.length ? { ...lignes, [base.ligne]: restants } : lignes });
        }
        if (journal?.exists()) transaction.set(sourceJournal.ref, sourceJournal.initial);
        if (traceRef) v11EcrireTracesAudit(transaction, op.id, [{
            table: op.table, recordId: op.recordId, before: remoteRecord, after: null
        }], updatedAt);
        return { action: 'deleted', conflicts: [] };
    }

    if (!op.record) return { action: 'noop', conflicts: [] };

    let merge;
    if (!snap.exists()) {
        if ((base && !op.recreation) || !hasCapturedBase) {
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
                const sourceJournal = v11JournalChangeDeNumero(op) ? await v11PreparerJournal(op.record.annee)
                    : v11SuppressionExercice(op) ? { ref: v11RefJournal(op.base.annee), initial: await v11IndexJournalServeur(op.base.annee) } : null;
                if (session !== _appSessionGen || !window.firebaseReady) return;
                if (op.type === 'delete') {
                    await v11SignalerSuppressions([ref]);
                    if (session !== _appSessionGen || !window.firebaseReady) return;
                }
                const newVersion = Date.now();
                const updatedAt = new Date(newVersion).toISOString();
                const result = await runTransaction(window.firebaseDb,
                    v11TransactionOperation(op, session, { ref, traceRef, sourceJournal, newVersion, updatedAt }));

                if (session !== _appSessionGen || !window.firebaseReady) return;
                if (result.action === 'suspended' || V11._memoryProtectedTables.has(op.table)) continue;
                if (v11ApresOperation(op, result)) successfulIds.add(op.id);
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
