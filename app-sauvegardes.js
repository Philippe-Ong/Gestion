// Contenu d'une sauvegarde : toutes les tables et les opérations pas encore envoyées
const fichierSauvegarde = () => {
    const data = {};
    ALL_TABLES.forEach(table => {
        data[table] = DB.get(table) || [];
    });
    const queue = v11GetQueue();
    data.syncConflicts = queue.filter(op => op.blockedReason);
    data.syncPending = queue.filter(op => !op.blockedReason);
    return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
};

// Téléchargement de la sauvegarde JSON
const exportAllData = async () => {
    const date = new Date().toISOString().split('T')[0];
    if (!await downloadBlob(fichierSauvegarde(), `sauvegarde_${date}.json`)) return false;
    noterSauvegarde();
    showToast('Sauvegarde exportée');
    return true;
};

// =============================================================================
// Copie hebdomadaire et rappel (v15.5)
// Sur un PC avec Chrome ou Edge, un dossier choisi une fois reçoit une copie JSON
// par semaine ; ailleurs, la sauvegarde se télécharge. La date de la dernière
// sauvegarde est partagée par tous les appareils (syncMeta/mouvement-sauvegarde,
// identifiant permis par les règles Firestore publiées).
// =============================================================================
const SAUVEGARDE_BASE = 'thecol-sauvegardes';
const SAUVEGARDE_DATE_KEY = 'thecol_sauvegarde_derniere';
const SAUVEGARDE_DELAI_MS = CONSTANTS.SAUVEGARDE_JOURS * 86400000;
// dossier : { acces, ecriteLe } de cet appareil ; verifiee : date du serveur lue
const Sauvegarde = { dossier: null, verifiee: false, minuteur: null, enCours: null };

const sauvegardeDossierPossible = () => typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined'
    && !window.Capacitor?.isNativePlatform?.();
const sauvegardeRef = () => window.firebaseApi.doc(window.firebaseDb, V11.SYNC_META_COLLECTION, 'mouvement-sauvegarde');
const sauvegardeDerniere = () => Number(localStorage.getItem(SAUVEGARDE_DATE_KEY)) || 0;
const sauvegardeAncienne = (date) => Date.now() - date >= SAUVEGARDE_DELAI_MS;

const noterSauvegarde = () => {
    try { localStorage.setItem(SAUVEGARDE_DATE_KEY, String(Date.now())); } catch (e) { console.warn('[sauvegarde] date :', e); }
    if (!navigator.onLine || !window.firebaseReady) return;
    Promise.resolve(window.firebaseApi.setDoc(sauvegardeRef(), { updatedAt: v11Maj() }))
        .catch(e => console.warn('[sauvegarde] date partagée :', e));
};

const garderDossierSauvegarde = async (dossier) => {
    Sauvegarde.dossier = dossier;
    await baseAppareil(SAUVEGARDE_BASE, 'dossier', 'readwrite', s => s.put(dossier, 'dossier'))
        .catch(e => console.warn('[sauvegarde] dossier non mémorisé :', e));
};

// Écrit une copie dans le dossier choisi. `demander` : après un clic seulement, le
// navigateur peut alors redemander l'accès. false si le dossier n'est pas accessible
const copierDansDossier = async ({ demander = false } = {}) => {
    const { dossier } = Sauvegarde;
    if (!dossier) return false;
    const droit = { mode: 'readwrite' };
    try {
        let acces = await dossier.acces.queryPermission(droit);
        if (acces !== 'granted' && demander) acces = await dossier.acces.requestPermission(droit);
        if (acces !== 'granted') return false;
        const heure = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
        const fichier = await dossier.acces.getFileHandle(`sauvegarde_${getLocalDateISOString()}_${heure}.json`, { create: true });
        // Le fichier n'est remplacé qu'à la fermeture : une écriture interrompue ne laisse pas de copie partielle
        const flux = await fichier.createWritable();
        await flux.write(fichierSauvegarde());
        await flux.close();
    } catch (e) {
        console.warn('[sauvegarde] copie dans le dossier :', e);
        return false;
    }
    await garderDossierSauvegarde({ ...dossier, ecriteLe: Date.now() });
    noterSauvegarde();
    return true;
};

// Sauvegarde demandée par l'utilisateur : dans le dossier choisi, sinon téléchargée
const enregistrerSauvegarde = async () => {
    if (!await copierDansDossier({ demander: true })) return exportAllData();
    showToast(`Sauvegarde enregistrée dans « ${Sauvegarde.dossier.acces.name} »`);
    return true;
};

const rafraichirRappelSauvegarde = () => {
    if (!document.querySelector('.modal-overlay.active')) renderCurrentView();
};

const choisirDossierSauvegarde = async () => {
    let acces;
    try {
        acces = await window.showDirectoryPicker({ id: 'thecol-sauvegardes', mode: 'readwrite', startIn: 'documents' });
    } catch (e) {
        if (e?.name !== 'AbortError') {
            console.error('Choix du dossier de sauvegarde :', e);
            showToast('Dossier inaccessible', 'error');
        }
        return;
    }
    Sauvegarde.dossier = { acces, ecriteLe: 0 };
    modal.hide();
    if (await copierDansDossier({ demander: true })) showToast(`Sauvegarde enregistrée dans « ${acces.name} »`);
    else {
        Sauvegarde.dossier = null;
        showToast('Écriture impossible dans ce dossier', 'error');
    }
    rafraichirRappelSauvegarde();
};

// Clic sur le rappel : copie immédiate, ou choix du dossier la première fois
const sauvegarderMaintenant = async () => {
    if (Sauvegarde.dossier || !sauvegardeDossierPossible()) {
        if (await enregistrerSauvegarde()) rafraichirRappelSauvegarde();
        return;
    }
    modal.show('Sauvegarde', '<p>Choisissez un dossier de cet ordinateur : il recevra une copie chaque semaine.</p>', `
        <button type="button" class="btn btn-secondary" data-click="sauvegarde-telecharger">Télécharger seulement</button>
        <button type="button" class="btn btn-primary" data-click="sauvegarde-dossier">Choisir un dossier</button>`);
};

const telechargerSauvegarde = async () => {
    modal.hide();
    if (await exportAllData()) rafraichirRappelSauvegarde();
};

// Rappel de l'Accueil et du jumeau, sur ordinateur : null s'il n'y a rien à faire
const sauvegardeRappel = () => {
    if (!Sauvegarde.verifiee || window.Capacitor?.isNativePlatform?.() || window.matchMedia?.('(max-width: 768px)').matches) return null;
    const derniere = sauvegardeDerniere();
    if (!sauvegardeAncienne(derniere) || !ALL_TABLES.some(table => (DB.get(table) || []).length)) return null;
    return {
        level: 'warning',
        title: 'Sauvegarde à faire',
        text: derniere ? `Dernière sauvegarde le ${formatDate(derniere)}` : 'Aucune sauvegarde enregistrée',
        attrs: { 'data-click': 'sauvegarde-maintenant' }
    };
};

// Ouverture de l'app, puis toutes les heures : copie de la semaine dans le dossier,
// seulement quand toutes les tables sont à jour avec le serveur
const verifierSauvegarde = () => {
    Sauvegarde.enCours ||= (async () => {
        const session = _appSessionGen;
        const donneesCompletes = () => session === _appSessionGen && window.firebaseReady && navigator.onLine && V11._isReady
            && V11._liveTables.size === ALL_TABLES.length && !V11._syncIssues.size && !V11._memoryProtectedTables.size;
        if (!donneesCompletes()) return;
        if (!Sauvegarde.dossier && sauvegardeDossierPossible()) {
            Sauvegarde.dossier = await baseAppareil(SAUVEGARDE_BASE, 'dossier', 'readonly', s => s.get('dossier')).catch(() => null) || null;
        }
        const avant = JSON.stringify(sauvegardeRappel());
        if (Sauvegarde.dossier && sauvegardeAncienne(Sauvegarde.dossier.ecriteLe) && donneesCompletes()) await copierDansDossier();
        if (sauvegardeAncienne(sauvegardeDerniere())) {
            try {
                const partagee = v11MajMs((await window.firebaseApi.getDoc(sauvegardeRef())).data());
                if (session !== _appSessionGen) return;
                if (partagee > sauvegardeDerniere()) localStorage.setItem(SAUVEGARDE_DATE_KEY, String(partagee));
            } catch (e) {
                console.warn('[sauvegarde] lecture de la date :', e);
                return;
            }
        }
        if (session !== _appSessionGen) return;
        Sauvegarde.verifiee = true;
        if (JSON.stringify(sauvegardeRappel()) !== avant) rafraichirRappelSauvegarde();
    })().finally(() => { Sauvegarde.enCours = null; });
    return Sauvegarde.enCours;
};

const demarrerSauvegardes = () => {
    Sauvegarde.minuteur ||= setInterval(verifierSauvegarde, 3600000);
    return verifierSauvegarde();
};

const sauvegardeEtatHtml = () => {
    const derniere = sauvegardeDerniere();
    const dossier = Sauvegarde.dossier?.acces.name;
    if (!derniere && !dossier && !sauvegardeDossierPossible()) return '';
    return ligneParametreHtml(`
                            <div class="settings-item-info">
                                <span>${dossier ? `Copie chaque semaine dans « ${escapeHtml(dossier)} »` : 'Dernière sauvegarde'}</span>
                                <span class="text-muted">${derniere ? `${dossier ? 'Dernière sauvegarde le ' : ''}${formatDate(derniere)}` : 'Aucune'}</span>
                            </div>`, sauvegardeDossierPossible() ? `
                                <button class="btn btn-sm btn-secondary" data-click="sauvegarde-dossier">${dossier ? 'Changer de dossier' : 'Choisir un dossier'}</button>` : '');
};

CLICK_HANDLERS['sauvegarde-maintenant'] = () => sauvegarderMaintenant();
CLICK_HANDLERS['sauvegarde-dossier'] = () => choisirDossierSauvegarde();
CLICK_HANDLERS['sauvegarde-telecharger'] = () => telechargerSauvegarde();

const validateImportData = (data) => {
    const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    const hasField = (record, field) => Object.prototype.hasOwnProperty.call(record, field);
    const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
    if (!isRecord(data)) return { valid: false, reason: 'La sauvegarde doit être un objet' };

    const numericFields = {
        employees: ['tauxHoraire'],
        formats: ['contenanceCl'],
        lots: ['quantite'],
        pointages: ['pause'],
        inventaire: ['quantite', 'seuilAlerte'],
        livraisons: ['caissesVertesLivrees', 'caissesNoiresLivrees'],
        history: ['quantity'],
        compta_exercices: ['annee'],
        compta_ecritures: ['annee', 'ligne', 'montant'],
        hygiene: ['valeur']
    };
    const nestedFields = {
        recettes: { ingredients: true },
        inventaire: { lots: false },
        history: { ingredients: false },
        commandes: { items: true, lotsUtilises: false },
        livraisons: { lignes: true, lotsTraces: false }
    };
    const tables = ALL_TABLES.filter(table => hasField(data, table));
    if (tables.length === 0) return { valid: false, reason: 'Aucune table reconnue dans la sauvegarde' };

    for (const table of tables) {
        if (!Array.isArray(data[table])) {
            return { valid: false, reason: `« ${table} » doit être un tableau` };
        }
        for (const [index, record] of data[table].entries()) {
            const path = `${table}[${index}]`;
            if (!isRecord(record)) return { valid: false, reason: `« ${path} » doit être un objet` };
            if (table === 'commandes' && hasField(record, 'clientLivraison') && record.clientLivraison !== null && !isRecord(record.clientLivraison)) {
                return { valid: false, reason: `« ${path}.clientLivraison » doit être un objet` };
            }
            for (const field of numericFields[table] || []) {
                if (hasField(record, field) && !isNumber(record[field])) {
                    return { valid: false, reason: `« ${path}.${field} » doit être un nombre fini` };
                }
            }
            for (const [field, required] of Object.entries(nestedFields[table] || {})) {
                if (!required && !hasField(record, field)) continue;
                if (!Array.isArray(record[field])) {
                    return { valid: false, reason: `« ${path}.${field} » doit être un tableau` };
                }
                for (const [childIndex, child] of record[field].entries()) {
                    const childPath = `${path}.${field}[${childIndex}]`;
                    if (!isRecord(child)) return { valid: false, reason: `« ${childPath} » doit être un objet` };
                    if (hasField(child, 'quantiteRecue') && !isNumber(child.quantiteRecue)) {
                        return { valid: false, reason: `« ${childPath}.quantiteRecue » doit être un nombre fini` };
                    }
                    if (!isNumber(child.quantite)) {
                        return { valid: false, reason: `« ${childPath}.quantite » doit être un nombre fini` };
                    }
                }
            }
        }
    }
    return { valid: true, tables };
};

// Libellés des tables pour le bilan de restauration
const IMPORT_TABLE_LABELS = {
    employees: 'employés', aromes: 'arômes', formats: 'formats', recettes: 'recettes',
    clients: 'clients', lots: 'lots', commandes: 'commandes', pointages: 'pointages',
    inventaire: 'articles d\'inventaire', livraisons: 'BL', history: 'mouvements d\'historique', todos: 'tâches',
    compta_exercices: 'exercices comptables', compta_ecritures: 'écritures comptables',
    hygiene: 'contrôles d\'hygiène'
};

// Bilan d'une restauration par rapport aux données locales : ce que DB.set
// enverra au cloud (ajouts, modifications, suppressions par table).
const _importBilan = (data, tables, snapshot) => {
    let ajouts = 0;
    let modifications = 0;
    let suppressions = 0;
    const detail = [];
    for (const table of tables) {
        const records = JSON.parse(snapshot['thecol_' + table].raw ?? '[]');
        const actuels = new Map(records.map(r => [r.id, r]));
        const idsFichier = new Set();
        for (const rec of data[table]) {
            idsFichier.add(rec.id);
            const actuel = actuels.get(rec.id);
            if (!actuel) ajouts++;
            else if (JSON.stringify(actuel) !== JSON.stringify(rec)) modifications++;
        }
        const supprimes = [...actuels.keys()].filter(id => !idsFichier.has(id)).length;
        if (supprimes > 0) detail.push(`${supprimes} ${IMPORT_TABLE_LABELS[table] || table}`);
        suppressions += supprimes;
    }
    return { ajouts, modifications, suppressions, detailSuppressions: detail.join(', ') };
};

// Écriture des tables restaurées, une fois la restauration confirmée.
const _importAppliquer = (data, tablesToImport) => {
    try {
        const changes = Object.fromEntries(tablesToImport.map(table => [table, data[table]]));
        if (!DB.setMany(changes)) return;
        showToast(`${tablesToImport.length} table(s) restaurée(s)`);
        router();
    } catch (err) {
        console.error('Import rollback:', err);
        showToast('Erreur lors de la restauration', 'error');
    }
};

const importAllData = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const session = _appSessionGen;
    const reader = new FileReader();
    reader.onerror = () => showToast('Lecture de la sauvegarde impossible.', 'error');
    reader.onload = async (e) => {
        if (session !== _appSessionGen) return;
        let data;
        try {
            data = JSON.parse(e.target.result);
        } catch (err) {
            console.error('Import:', err);
            showToast('Erreur: fichier invalide', 'error');
            return;
        }
        const importValidation = validateImportData(data);
        if (!importValidation.valid) {
            showToast(`Restauration annulée : ${importValidation.reason}.`, 'error');
            return;
        }
        const tablesToImport = importValidation.tables;

        for (const table of tablesToImport) {
            const validation = v11ValidateTable(table, data[table]);
            if (!validation.valid) {
                showToast(
                    `Restauration annulée : données invalides dans « ${table} » (${validation.reason}).`,
                    'error'
                );
                return;
            }
        }

        // Chaque table du fichier remplace la table actuelle sur tous les appareils :
        // bilan avant confirmation, puis sauvegarde de l'état actuel avant écriture.
        const keys = tablesToImport.map(table => 'thecol_' + table);
        const archived = [data.syncConflicts, data.syncPending].reduce((total, ops) => total + (Array.isArray(ops) ? ops.length : 0), 0);
        let changes = '';
        try {
            while (session === _appSessionGen) {
                const snapshot = snapshotLocalStorage(keys);
                const bilan = _importBilan(data, tablesToImport, snapshot);
                const ok = await confirmDialog(
                    changes + `Restaurer « ${file.name} » sur tous les appareils ? `
                    + `${bilan.ajouts} ajout(s), ${bilan.modifications} modification(s), ${bilan.suppressions} suppression(s)`
                    + `${bilan.detailSuppressions ? ` (${bilan.detailSuppressions})` : ''}. `
                    + (archived ? `Les ${archived} opération(s) archivées dans ce fichier ne seront pas rejouées. ` : '')
                    + 'Enregistrez d’abord une sauvegarde JSON de l’état actuel.',
                    { danger: true, confirmLabel: 'Restaurer', title: changes ? 'Vérifier le nouveau bilan' : 'Restaurer une sauvegarde' }
                );
                if (session !== _appSessionGen) return;
                if (!ok) {
                    showToast('Restauration annulée', 'warning');
                    return;
                }
                const tablesModifiees = () => tablesToImport.filter(table => {
                    const key = 'thecol_' + table;
                    return localStorage.getItem(key) !== snapshot[key].raw;
                });
                const changed = tablesModifiees();
                if (changed.length) {
                    const labels = changed.map(table => IMPORT_TABLE_LABELS[table] || table);
                    changes = `Données modifiées depuis le dernier bilan (${labels.join(', ')}). Vérifiez les nouvelles différences. `;
                    continue;
                }
                const restaurationBloquee = () => v11GetQueue().some(op =>
                    (op.blockedReason || v11Groupe(op)) && v11ChangesOf(op).some(c => tablesToImport.includes(c.table))
                ) || tablesToImport.some(table => V11._memoryProtectedTables.has(table));
                if (restaurationBloquee()) {
                    showToast('Restauration suspendue. Vérifiez les mouvements en attente, les conflits et le stockage des tables concernées.', 'error');
                    return;
                }
                const sauvegardeExportee = await enregistrerSauvegarde();
                if (session !== _appSessionGen) return;
                if (!sauvegardeExportee) {
                    showToast('Restauration annulée. Aucun export préalable n’a été confirmé.', 'warning');
                    return;
                }
                if (restaurationBloquee() || tablesModifiees().length) {
                    changes = 'Les données ont changé pendant l’export. Vérifiez le nouveau bilan. ';
                    continue;
                }
                _importAppliquer(data, tablesToImport);
                return;
            }
        } catch (err) {
            console.error('Import: préparation de la restauration impossible', err);
            showToast('Restauration annulée. Vérifiez les données locales et la sauvegarde.', 'error');
        }
    };
    reader.readAsText(file);
    event.target.value = '';
};
