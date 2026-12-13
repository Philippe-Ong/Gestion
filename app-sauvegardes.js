// Export all data to JSON
const exportAllData = async () => {
    const data = {};
    ALL_TABLES.forEach(table => {
        data[table] = DB.get(table) || [];
    });
    const queue = v11GetQueue();
    data.syncConflicts = queue.filter(op => op.blockedReason);
    data.syncPending = queue.filter(op => !op.blockedReason);
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const date = new Date().toISOString().split('T')[0];
    if (!await downloadBlob(blob, `sauvegarde_${date}.json`)) return false;
    showToast('Sauvegarde exportée');
    return true;
};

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
                const sauvegardeExportee = await exportAllData();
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
