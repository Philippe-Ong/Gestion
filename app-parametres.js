const conflitExaminable = op => !!op.blockedReason && (v11Groupe(op) || op.blockedReason === 'journal-number');

const conflitChampsExaminable = op => op.blockedReason === 'field-conflict'
    && Array.isArray(op.fieldConflict?.fields) && op.fieldConflict.fields.length > 0;

const CONFLIT_CHAMPS_LIBELLES = new Map(Object.entries({
    nom: 'Nom',
    prenom: 'Prénom',
    societe: 'Société',
    adresse: 'Adresse',
    npa: 'NPA et localité',
    coord: 'Téléphone, e-mail',
    tarifs: 'Catégorie de tarif',
    prix25cl: 'Prix 25 cl',
    prix50cl: 'Prix 50 cl',
    prix100cl: 'Prix 1 l',
    modeFact: 'Mode de facturation',
    dureeVieMinJours: 'Durée de vie minimale à la livraison',
    clientId: 'Client',
    dateLivraison: 'Date de livraison',
    items: 'Articles',
    contenanceCl: 'Contenance (cl)'
}));

const decrireFicheEnConflit = op => {
    const fiche = op.fieldConflict.remote;
    const nom = [fiche?.prenom, fiche?.nom].filter(valeur => typeof valeur === 'string' && valeur).join(' ');
    const designation = [fiche?.societe, nom, fiche?.libelle, fiche?.titre, fiche?.numero, fiche?.numeroBL, fiche?.numLot]
        .find(valeur => (typeof valeur === 'string' && valeur) || typeof valeur === 'number');
    return `${IMPORT_TABLE_LABELS[op.table] || op.table} · ${designation ?? op.recordId}`;
};

const decrireValeurEnConflit = (fiche, champ, clients) => {
    if (!fiche || !Object.hasOwn(fiche, champ)) return 'Champ absent';
    const valeur = fiche[champ];
    if (valeur === null) return 'Valeur nulle (null)';
    if (typeof valeur === 'boolean') return valeur ? 'Vrai' : 'Faux';
    if (champ === 'clientId' && typeof valeur === 'string') {
        const client = clients.find(fiche => fiche.id === valeur);
        const nom = client?.societe || client?.nom;
        if (typeof nom === 'string' && nom.trim()) return `${nom} (${JSON.stringify(valeur)})`;
    }
    return JSON.stringify(valeur, null, 2);
};

const ouvrirConflitChamps = id => {
    const session = _appSessionGen;
    const conflitCourant = () => v11GetQueue().find(op => op.id === id && conflitChampsExaminable(op));
    const op = conflitCourant();
    if (!op) {
        showToast('Ce conflit n’est plus dans la file de synchronisation.', 'warning');
        renderCurrentView();
        return;
    }
    const { fields: champs, remote: serveur } = op.fieldConflict;
    const clients = champs.includes('clientId') ? DB.get('clients') : [];
    const versions = [
        { choix: 'local', libelle: 'Saisie de cet appareil', fiche: op.record },
        { choix: 'remote', libelle: 'Version reçue du serveur', fiche: serveur }
    ];
    modal.show('Résoudre le conflit de synchronisation', `
        <form id="choixConflitChamps" class="form-sheet">
            <div>
                <strong>${escapeHtml(decrireFicheEnConflit(op))}</strong>
                <p class="text-muted">Choisissez la valeur à garder pour chaque champ modifié sur les deux appareils.</p>
            </div>
            ${champs.map((champ, index) => `
                <fieldset class="form-section">
                    <legend><strong>${escapeHtml(champ === 'nom' && op.table === 'clients'
                        ? 'Prénom et nom' : CONFLIT_CHAMPS_LIBELLES.get(champ) || champ)}</strong></legend>
                    <div class="choice-cards">
                        ${versions.map(({ choix, libelle, fiche }) => `
                            <label class="choice-card">
                                <input type="radio" name="champ-${index}" value="${choix}" required>
                                <span class="choice-card-title">${libelle}</span>
                                <span class="choice-card-text conflit-champ-valeur">${escapeHtml(decrireValeurEnConflit(fiche, champ, clients))}</span>
                            </label>
                        `).join('')}
                    </div>
                </fieldset>
            `).join('')}
            <p id="erreurConflitChamps" class="text-warning" role="alert" hidden></p>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button id="validerConflitChamps" type="submit" form="choixConflitChamps" class="btn btn-primary">Enregistrer les choix</button>
    `, 'large');

    const formulaire = document.getElementById('choixConflitChamps');
    const bouton = document.getElementById('validerConflitChamps');
    const erreur = formulaire.querySelector('#erreurConflitChamps');
    const afficherErreur = message => {
        erreur.textContent = message;
        erreur.hidden = false;
    };
    formulaire.addEventListener('submit', async event => {
        event.preventDefault();
        if (session !== _appSessionGen || !formulaire.isConnected || bouton.disabled) return;
        erreur.hidden = true;
        if (!v11Equal(conflitCourant(), op)) {
            afficherErreur('Ce conflit a changé. Fermez cette fenêtre, puis rouvrez-le pour voir les versions actuelles.');
            return;
        }
        const donnees = new FormData(formulaire);
        const choix = champs.map((champ, index) => [champ, donnees.get(`champ-${index}`)]);
        if (choix.some(([, valeur]) => valeur !== 'local' && valeur !== 'remote')) {
            afficherErreur('Sélectionnez une valeur pour chaque champ.');
            return;
        }
        bouton.disabled = true;
        try {
            const enregistre = await v11ResolveFieldConflict(id, op, Object.fromEntries(choix));
            if (session !== _appSessionGen || !formulaire.isConnected) return;
            if (!enregistre) {
                afficherErreur('Les choix n’ont pas été enregistrés. Vérifiez le conflit et réessayez.');
                return;
            }
            modal.hide();
            showToast('Choix enregistré dans la file de synchronisation.');
            renderCurrentView();
        } catch (e) {
            console.error('Résolution du conflit de synchronisation impossible', e);
            if (session === _appSessionGen && formulaire.isConnected) {
                afficherErreur('Impossible d’enregistrer les choix. Le conflit reste dans la file.');
            }
        } finally {
            bouton.disabled = false;
        }
    });
};

CLICK_HANDLERS['ouvrir-conflit-champs'] = el => ouvrirConflitChamps(el.dataset.id);

const examinerRefusStock = async id => {
    const session = _appSessionGen;
    const op = v11GetQueue().find(item => item.id === id && conflitExaminable(item));
    if (!op) return;
    try {
        const verification = {
            hygiene: 'Vérifiez les fiches d’hygiène.',
            reglement: 'Vérifiez les écritures dans le journal.',
            pointage: 'Comparez les heures de cette saisie aux plages du collaborateur avant de faire une correction dans Pointage.'
        }[op.blockedReason === 'journal-number' ? 'reglement' : op.type] || 'Vérifiez le stock physique et le journal.';
        const accepted = await confirmDialog(
            `${op.message} ${verification} Enregistrez une copie JSON de ce mouvement refusé avant son retrait de la file. Les données du serveur seront conservées.`,
            { title: 'Classer le mouvement refusé', confirmLabel: 'Exporter et classer', cancelLabel: 'Garder dans la file', danger: true }
        );
        if (!accepted || session !== _appSessionGen) return;
        const actuelle = () => v11GetQueue().find(item => item.id === id);
        if (!v11Equal(actuelle(), op)) {
            showToast('La file a changé. Vérifiez à nouveau le mouvement.', 'warning');
            return;
        }
        const blob = new Blob([JSON.stringify(op, null, 2)], { type: 'application/json' });
        if (!await downloadBlob(blob, `mouvement-refuse-${id}.json`, session)) return;
        const queue = v11GetQueue();
        const index = queue.findIndex(item => item.id === id);
        if (!v11Equal(queue[index], op)) {
            showToast('La file a changé pendant l’export. Vérifiez le mouvement avant de le classer.', 'warning');
            return;
        }
        queue.splice(index, 1);
        if (!v11SetQueue(queue)) {
            showToast('Le mouvement est toujours dans la file. Vérifiez le stockage local.', 'error');
            return;
        }
        showToast('Mouvement refusé retiré de la file locale.');
        renderCurrentView();
    } catch (e) {
        console.error('Classement du mouvement impossible', e);
        showToast('Classement impossible. Vérifiez les téléchargements et la file locale.', 'error');
    }
};

// Modifications simples refusées (fiche supprimée ailleurs, état d'origine inconnu,
// identifiant pris) : regroupées par table et motif, à recréer ou à abandonner en bloc
const CONFLITS_FICHE_MOTIFS = {
    'remote-deleted': 'fiche(s) supprimée(s) sur un autre appareil',
    'base-unknown': "état d'origine inconnu",
    'id-collision': 'identifiant déjà pris par une autre fiche'
};
const conflitFicheExaminable = op => !v11Groupe(op) && op.type === 'upsert' && !!op.record
    && Object.hasOwn(CONFLITS_FICHE_MOTIFS, op.blockedReason);

const conflitsFicheGroupes = (ops) => {
    const groupes = new Map();
    ops.filter(conflitFicheExaminable).forEach(op => {
        const cle = `${op.table}|${op.blockedReason}`;
        if (!groupes.has(cle)) groupes.set(cle, { table: op.table, motif: op.blockedReason, ops: [] });
        groupes.get(cle).ops.push(op);
    });
    return [...groupes.values()];
};

const parametresConflitsFicheHtml = (ops) => conflitsFicheGroupes(ops).map(g => `
                    <div class="settings-item">
                        <div class="settings-item-info">
                            <strong>« ${escapeHtml(g.table)} » · ${escapeHtml(dashPlural(g.ops.length, 'modification'))} en attente</strong>
                            <div class="text-warning">${escapeHtml(CONFLITS_FICHE_MOTIFS[g.motif])}</div>
                        </div>
                        <div class="settings-item-actions">
                            ${g.motif === 'remote-deleted' ? `<button type="button" class="btn btn-sm btn-secondary" data-click="conflits-fiche-recreer" data-table="${escapeHtml(g.table)}">Recréer sur le serveur</button>` : ''}
                            <button type="button" class="btn btn-sm btn-secondary" data-click="conflits-fiche-abandonner" data-table="${escapeHtml(g.table)}" data-motif="${escapeHtml(g.motif)}">Abandonner</button>
                        </div>
                    </div>`).join('');

// Recréer : chaque fiche repart comme une création (sans état d'origine) et reprend
// sa place dans la table locale ; le serveur la refuse encore si l'identifiant est pris
const recreerConflitsFiche = async (table) => {
    const session = _appSessionGen;
    const avant = v11GetQueue().filter(op => op.table === table && op.blockedReason === 'remote-deleted' && conflitFicheExaminable(op));
    if (!avant.length) return;
    const ok = await confirmDialog(`Recréer sur le serveur ${dashPlural(avant.length, 'fiche')} de « ${table} » supprimée(s) sur un autre appareil, avec la version de cet appareil ?`, { confirmLabel: 'Recréer' });
    if (!ok || session !== _appSessionGen) return;
    const queue = v11GetQueue();
    const ids = new Set(avant.map(op => op.id));
    const cibles = queue.filter(op => ids.has(op.id) && op.blockedReason === 'remote-deleted');
    if (cibles.length !== avant.length) { showToast('La file a changé. Vérifiez à nouveau les conflits.', 'warning'); renderCurrentView(); return; }
    cibles.forEach(op => {
        op.base = null;
        op.baseCaptured = true;
        delete op.blockedReason;
        delete op.blockedAt;
        delete op.message;
    });
    if (!v11SetQueue(queue)) { showToast('La file locale n’a pas pu être mise à jour.', 'error'); return; }
    const parId = new Map(cibles.map(op => [op.recordId, op.record]));
    const locale = DB.get(table).filter(r => !parId.has(r.id));
    DB._applyRemoteSnapshot(table, [...locale, ...[...parId.values()].map(v11Clone)]);
    cibles.forEach(op => V11._conflictNotified.delete('blocked/' + op.id));
    showToast(`${dashPlural(cibles.length, 'fiche')} en cours d’envoi`);
    renderCurrentView();
    await v11FlushQueue();
    if (session === _appSessionGen) renderCurrentView();
};

// Abandonner : copie JSON des modifications, puis retrait de la file (le serveur garde son état)
const abandonnerConflitsFiche = async (table, motif) => {
    const session = _appSessionGen;
    const avant = v11GetQueue().filter(op => op.table === table && op.blockedReason === motif && conflitFicheExaminable(op));
    if (!avant.length) return;
    const ok = await confirmDialog(`Abandonner ${dashPlural(avant.length, 'modification')} de « ${table} » (${CONFLITS_FICHE_MOTIFS[motif]}) ? Une copie JSON est enregistrée d'abord ; les données du serveur sont conservées.`,
        { title: 'Abandonner les modifications', confirmLabel: 'Exporter et abandonner', cancelLabel: 'Garder dans la file', danger: true });
    if (!ok || session !== _appSessionGen) return;
    const blob = new Blob([JSON.stringify(avant, null, 2)], { type: 'application/json' });
    if (!await downloadBlob(blob, `modifications-abandonnees-${table}.json`, session)) return;
    const ids = new Set(avant.map(op => op.id));
    const queue = v11GetQueue();
    const reste = queue.filter(op => !(ids.has(op.id) && op.blockedReason === motif));
    if (queue.length - reste.length !== avant.length) { showToast('La file a changé pendant l’export. Vérifiez à nouveau les conflits.', 'warning'); renderCurrentView(); return; }
    if (!v11SetQueue(reste)) { showToast('Les modifications sont toujours dans la file. Vérifiez le stockage local.', 'error'); return; }
    showToast(`${dashPlural(avant.length, 'modification')} abandonnée(s)`);
    renderCurrentView();
};

CLICK_HANDLERS['conflits-fiche-recreer'] = el => recreerConflitsFiche(el.dataset.table);
CLICK_HANDLERS['conflits-fiche-abandonner'] = el => abandonnerConflitsFiche(el.dataset.table, el.dataset.motif);

// Settings
// --- Page Paramètres : une carte par sujet ---
// Fiche d'une liste des paramètres ; sur téléphone, ses actions sont dans le glissement
const ligneParametreHtml = (infoHtml, actionsHtml) => `
                        <li class="glisse">
                            <div class="settings-item">${infoHtml}
                            <div class="settings-item-actions seulement-bureau">${actionsHtml}</div>
                            </div>
                            ${glisseActionsHtml(actionsHtml)}
                        </li>`;

const parametresCarteEmployes = (employes) => `
            <div class="settings-card">
                <div class="settings-card-header">
                    <h3>Employés</h3>
                    <button class="btn btn-sm btn-primary" data-click="show-employe-modal">+ Ajouter</button>
                </div>
                <ul class="settings-list">
                    ${employes.length === 0 ? '<li class="settings-item text-muted">Aucun employé</li>' :
                      employes.map(e => `
                        ${ligneParametreHtml(`
                            <div class="settings-item-info">
                                <span class="color-dot" style="background: var(--primary)"></span>
                                <span>${escapeHtml(e.prenom)} ${escapeHtml(e.nom)}</span>
                                ${e.actif ? '' : '<span class="badge badge-default">Inactif</span>'}
                            </div>`, `
                                 <button class="btn btn-sm btn-secondary" data-click="show-employe-modal" data-id="${escapeHtml(e.id)}">Modifier</button>
                                 ${rowMenuHtml(`${e.prenom || ''} ${e.nom || ''}`, `<button type="button" class="is-danger" data-click="delete-employe" data-id="${escapeHtml(e.id)}">Supprimer</button>`)}`)}
                      `).join('')}
                </ul>
            </div>`;

const parametresCarteAromes = (aromes) => `
            <div class="settings-card">
                <div class="settings-card-header">
                    <h3>Arômes</h3>
                     <button class="btn btn-sm btn-primary" data-click="show-arome-modal">+ Ajouter</button>
                </div>
                <ul class="settings-list">
                    ${aromes.length === 0 ? '<li class="settings-item text-muted">Aucun arôme</li>' :
                      aromes.map(a => `
                        ${ligneParametreHtml(`
                            <div class="settings-item-info">
                                <span class="color-dot" style="background: ${safeColor(a.couleur)}"></span>
                                <span>${escapeHtml(a.nom)}</span>
                                ${a.terroirFribourg ? '<span class="badge badge-default">Terroir Fribourg</span>' : ''}
                                ${a.actif ? '' : '<span class="badge badge-default">Inactif</span>'}
                            </div>`, `
                                 <button class="btn btn-sm btn-secondary" data-click="show-arome-modal" data-id="${escapeHtml(a.id)}">Modifier</button>
                                 ${rowMenuHtml(a.nom, `<button type="button" class="is-danger" data-click="delete-arome" data-id="${escapeHtml(a.id)}">Supprimer</button>`)}`)}
                      `).join('')}
                </ul>
            </div>`;

const parametresCarteRecettes = (recettes, aromes) => `
            <div class="settings-card">
                <div class="settings-card-header">
                    <h3>Recettes</h3>
                    <div style="display: flex; gap: 8px;">
                        <button class="btn btn-sm btn-secondary" data-click="recettes-noms">Noms de l’inventaire</button>
                        <button class="btn btn-sm btn-primary" data-click="show-recette-modal">+ Ajouter</button>
                    </div>
                </div>
                <ul class="settings-list">
                    ${recettes.length === 0 ? '<li class="settings-item text-muted">Aucune recette</li>' :
                      recettes.map(r => {
                          const arome = aromes.find(a => a.id === r.aromeId);
                          const ingredientCount = Array.isArray(r.ingredients) ? r.ingredients.length : 0;
                          return `
                            ${ligneParametreHtml(`
                                <div class="settings-item-info">
                                    <span class="color-dot" style="background: ${safeColor(arome?.couleur)}"></span>
                                    <span>${escapeHtml(r.nom)}</span>
                                    <span class="text-muted">(${ingredientCount} ingrédient${ingredientCount > 1 ? 's' : ''})</span>
                                </div>`, `
                                    <button class="btn btn-sm btn-secondary" data-click="show-recette-modal" data-id="${escapeHtml(r.id)}">Modifier</button>
                                    ${rowMenuHtml(r.nom, `<button type="button" class="is-danger" data-click="delete-recette" data-id="${escapeHtml(r.id)}">Supprimer</button>`)}`)}
                          `;
                      }).join('')}
                </ul>
            </div>`;

const parametresCarteClients = (clients) => `
            <div class="settings-card" style="grid-column: 1 / -1;">
                <div class="settings-card-header">
                    <h3>Clients</h3>
                    <div style="display: flex; gap: 8px; align-items: center;">
                        <input type="file" id="importClientsFile" accept=".xlsx,.xls" style="display:none" data-change="import-clients-excel">
                        <button class="btn btn-sm btn-primary" data-click="show-client-modal">+ Ajouter</button>
                        ${rowMenuHtml('tous les clients', `
                            <button type="button" data-click="export-clients-excel">Exporter Excel</button>
                            <button type="button" data-click="trigger-import-clients">Importer Excel</button>
                            <button type="button" class="is-danger" data-click="reset-clients">Effacer les clients sans commande</button>`)}
                    </div>
                </div>
                <ul class="settings-list">
                    ${clients.length === 0 ? '<li class="settings-item text-muted">Aucun client</li>' :
                      clients.map(c => `
                        ${ligneParametreHtml(`
                            <div class="settings-item-info">
                                <div><button type="button" class="client-name-link" data-click="show-client-details" data-id="${escapeHtml(c.id)}"><strong>${escapeHtml(c.societe || '')}</strong> ${escapeHtml(c.nom || '')}</button></div>
                                <div class="text-muted" style="font-size:12px;">${escapeHtml(c.adresse || '')} ${escapeHtml(c.npa || '')}</div>
                                ${c.actif ? '' : `<span class="badge badge-default">${c.ponctuel ? 'Ponctuel' : 'Inactif'}</span>`}
                            </div>`, `
                                <button class="btn btn-sm btn-secondary" data-click="show-client-details" data-id="${escapeHtml(c.id)}">Fiche</button>
                                ${rowMenuHtml(c.societe || c.nom || 'client', `
                                    <button type="button" data-click="show-client-modal" data-id="${escapeHtml(c.id)}">Modifier</button>
                                    <button type="button" class="is-danger" data-click="delete-client" data-id="${escapeHtml(c.id)}">Supprimer</button>`)}`)}
                      `).join('')}
                </ul>
            </div>`;

const parametresCarteSauvegarde = (syncConflicts) => `
            <div class="settings-card" style="grid-column: 1 / -1;">
                <div class="settings-card-header">
                    <h3>Sauvegarde & Restauration</h3>
                </div>
                <p id="syncDetails" role="status" class="text-muted" style="padding: 12px 12px 0;">${escapeHtml(v11SyncSummary().message)}</p>
                <div style="display: flex; gap: 12px; flex-wrap: wrap; padding: 12px;">
                    <button class="btn btn-primary" data-click="export-all-data">💾 Sauvegarder tout (JSON)</button>
                    <button class="btn btn-secondary" data-click="import-data-choisir">📂 Restaurer depuis JSON</button>
                    <input type="file" id="importDataFile" accept=".json" style="display:none" data-change="import-data">
                </div>
                ${sauvegardeEtatHtml()}${syncConflicts.length > 0 ? `<p class="text-warning" style="padding: 0 12px 12px;">${syncConflicts.length} modification(s) en conflit à vérifier. La sauvegarde JSON inclut les opérations en attente et les conflits.</p>` : ''}
                ${syncConflicts.filter(conflitChampsExaminable).map(op => `
                    <div class="settings-item">
                        <div class="settings-item-info">
                            <strong>${escapeHtml(decrireFicheEnConflit(op))}</strong>
                            <div class="text-warning">Deux versions · ${op.fieldConflict.fields.length} champ(s) à comparer</div>
                        </div>
                        <button type="button" class="btn btn-sm btn-secondary" data-click="ouvrir-conflit-champs" data-id="${escapeHtml(op.id)}">Comparer</button>
                    </div>
                `).join('')}
                ${syncConflicts.filter(conflitExaminable).map(parametresConflitHtml).join('')}
                ${parametresConflitsFicheHtml(syncConflicts)}
            </div>`;

const parametresCarteCompte = () => `
            <div class="settings-card" style="grid-column: 1 / -1;">
                <div class="settings-card-header">
                    <h3>Compte</h3>
                </div>
                <div style="padding: 12px;">
                    <button class="btn btn-secondary" id="logoutBtnSettings" type="button">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                        Déconnexion
                    </button>
                </div>
            </div>`;

// Mouvement refusé par le serveur (stock, pointage, hygiène, journal) : fiches
// concernées et motif, avec le bouton « Examiner »
const parametresConflitHtml = (op) => {
    const changements = v11ChangesOf(op);
    const lots = changements.filter(c => c.table === 'lots').map(c => {
        const lot = c.base || c.record;
        const delta = Number(c.record?.quantite || 0) - Number(c.base?.quantite || 0);
        return `#${formatLotNumero(getLotNumero(lot))} · ${lot.arome} ${lot.format} (${delta > 0 ? '+' : ''}${delta} bt)`;
    });
    if (op.type === 'pointage') {
        const equipe = new Map(pointageEquipe().map(m => [m.id, m.nom]));
        op.changes.filter(c => c.table === 'pointages').forEach(c => {
            const plage = c.record || c.base;
            lots.push(`${equipe.get(plage.employeId) || plage.employeId || 'Employé inconnu'} · ${formatDate(plage.date)} · ${pointagePlageLabel(plage)}`);
        });
    }
    if (op.type === 'hygiene') {
        op.changes.forEach(c => {
            const r = c.record || c.base;
            lots.push(r.type === 'production' ? `Production du ${hygFmtJour(r.date)}` :
                [HYGIENE_REGLES[r.controle]?.label || 'Nettoyage', r.valeur, r.cuveId, r.par].filter(x => x != null && x !== '').join(' · '));
        });
    }
    if (op.type === 'reglement' || op.blockedReason === 'journal-number') {
        changements.filter(c => c.table === 'compta_ecritures').forEach(c => {
            const e = c.record || c.base;
            lots.push(`N° ${e.annee}-${e.ligne} · ${comptaFmt(e.montant)} CHF`);
        });
    }
    return `<div class="settings-item">
        <div class="settings-item-info">
            <strong>${escapeHtml(formatDateTime(op.timestamp))} · ${escapeHtml(op.action || 'Numéro de journal')}</strong>
            <div>${escapeHtml(lots.join(', '))}</div>
            <div class="text-warning">${escapeHtml(op.message || 'Mouvement refusé')}</div>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-click="examiner-refus-stock" data-id="${escapeHtml(op.id)}">Examiner</button>
    </div>`;
};

const renderParametres = () => {
    const aromes = DB.get('aromes') || [];
    const html = `
        <div class="settings-grid">
${[
        parametresCarteEmployes(DB.get('employees') || []),
        parametresCarteAromes(aromes),
        parametresCarteRecettes(DB.get('recettes') || [], aromes),
        parametresCarteClients(DB.get('clients') || []),
        parametresCarteModeles(),
        parametresCarteSauvegarde(v11GetQueue().filter(op => op.blockedReason)),
        parametresCarteCompte()
    ].join('\n\n')}
        </div>
    `;

    safeRender(html);
    actualiserListeModeles();

    // Attacher l'écouteur du bouton Déconnexion (rendu via innerHTML)
    const logoutSettingsBtn = document.getElementById('logoutBtnSettings');
    if (logoutSettingsBtn) {
        logoutSettingsBtn.addEventListener('click', window.handleLogout);
    }
};

const lireFicheEmploye = form => {
    const data = new FormData(form);
    return { nom: data.get('nom'), prenom: data.get('prenom'), actif: data.has('actif') };
};

// Settings - Employes
const showEmployeModal = (id = null) => {
    const employes = DB.get('employees');
    const emp = id ? employes.find(e => e.id === id) : null;

    modal.show(id ? 'Modifier employé' : 'Nouvel employé', `
        <form id="employeForm">
            <div class="form-row">
                <div class="form-group">
                    <label>Nom</label>
                    <input type="text" name="nom" value="${escapeHtml(emp?.nom || '')}" required>
                </div>
                <div class="form-group">
                    <label>Prénom</label>
                    <input type="text" name="prenom" value="${escapeHtml(emp?.prenom || '')}" required>
                </div>
            </div>
            <div class="form-row">

                <div class="form-group">
                    <label class="checkbox-label">
                        <input type="checkbox" name="actif" ${emp?.actif !== false ? 'checked' : ''}>
                        Actif
                    </label>
                </div>
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-employe" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `);
    if (emp) {
        const form = document.getElementById('employeForm');
        memoriserEditionFiche(form, emp, lireFicheEmploye(form));
    }
};

const saveEmploye = (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('employeForm');
        if (!form?.reportValidity()) return;
        const valeurs = lireFicheEmploye(form);
        if (id) {
            if (!enregistrerEditionFiche('employees', form, id, valeurs)) return;
        } else if (!DB.set('employees', [...DB.get('employees'), { id: generateId(), ...valeurs }])) return;

        modal.hide();
        showToast('Employé enregistré');
        renderParametres();
    } catch (e) {
        console.error('Error saving employee:', e);
        showToast('Erreur lors de l\'enregistrement de l\'employé', 'error');
    } finally {
        if (reenable) reenable();
    }
};

const deleteEmploye = (id) => {
    const pointages = DB.get('pointages');
    const hasPointages = pointages.some(p => p.employeId === id);

    if (hasPointages) {
        showToast('Impossible de supprimer cet employé : il a des pointages enregistrés. Vous pouvez le désactiver à la place.', 'error');
        return;
    }

    confirmDialog('Êtes-vous sûr de vouloir supprimer cet employé ?', { danger: true }).then(ok => {
        if (!ok) return;
        const employes = DB.get('employees').filter(e => e.id !== id);
        if (!DB.set('employees', employes)) return;
        showToast('Employé supprimé');
        renderParametres();
    });
};

// Settings - Aromes
const showAromeModal = (id = null) => {
    const aromes = DB.get('aromes');
    const arome = id ? aromes.find(a => a.id === id) : null;

    modal.show(id ? 'Modifier arôme' : 'Nouvel arôme', `
        <form id="aromeForm">
            <div class="form-group">
                <label>Nom</label>
                <input type="text" name="nom" value="${escapeHtml(arome?.nom || '')}" required>
            </div>
            <div class="form-group">
                <label>Couleur (code hex)</label>
                <input type="color" name="couleur" value="${escapeHtml(arome?.couleur || '#5D7B3E')}" style="height: 40px; padding: 4px;">
            </div>
            <div class="form-group">
                <label class="checkbox-label">
                    <input type="checkbox" name="actif" ${arome?.actif !== false ? 'checked' : ''}>
                    Actif
                </label>
            </div>
            <div class="form-group">
                <label class="checkbox-label">
                    <input type="checkbox" name="terroirFribourg" ${arome?.terroirFribourg ? 'checked' : ''}>
                    Terroir Fribourg
                </label>
            </div>
            ${id ? '' : ingredientsFormHtml(recetteModele())}
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-arome" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `, id ? '' : 'large');
    const form = document.getElementById('aromeForm');
    form.elements.terroirFribourg.addEventListener('change', (e) => {
        actualiserAcideRecette(form, e.target.checked);
    });
};

const saveArome = (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('aromeForm');
        if (!form?.reportValidity()) return;
        const formData = new FormData(form);
        const aromes = DB.get('aromes');
        const aromeId = id || (form.dataset.nouvelAromeId ||= generateId());
        const index = aromes.findIndex(a => a.id === aromeId);
        if (id && index < 0) {
            showToast('Cet arôme n’est plus disponible.', 'error');
            return;
        }
        const ancienNom = aromes[index]?.nom;
        const arome = {
            ...aromes[index],
            id: aromeId,
            nom: formData.get('nom'),
            couleur: formData.get('couleur'),
            actif: formData.has('actif'),
            terroirFribourg: formData.has('terroirFribourg')
        };
        let ingredients = null;
        if (!id && formData.getAll('ingredientQuantite').some(q => q !== '')) {
            ingredients = lireIngredientsRecette(form, arome);
            if (!ingredients) return;
        }
        if (index < 0) aromes.push(arome);
        else aromes[index] = arome;
        if (!DB.set('aromes', aromes)) return;
        // Répercute le renommage sur les lots/historique/livraisons (référencés par nom)
        if (id && ancienNom && ancienNom !== arome.nom) {
            cascadeRenameLots('arome', ancienNom, arome.nom);
        }
        if (ingredients && !enregistrerRecetteArome(form, arome, ingredients)) return;

        modal.hide();
        showToast(ingredients ? 'Arôme et recette enregistrés' : 'Arôme enregistré');
        renderParametres();
    } catch (e) {
        console.error('Error saving arome:', e);
        showToast('Erreur lors de l\'enregistrement de l\'arôme', 'error');
    } finally {
        if (reenable) reenable();
    }
};

const deleteArome = (id) => {
    const commandes = DB.get('commandes');
    const recettes = DB.get('recettes');

    const isUsedInCommandes = commandes.some(c => getItems(c).some(i => i.aromeId === id));
    const isUsedInRecettes = recettes.some(r => r.aromeId === id);

    if (isUsedInCommandes || isUsedInRecettes) {
        showToast('Impossible de supprimer cet arôme : il est utilisé dans des commandes ou des recettes. Vous pouvez le désactiver à la place.', 'error');
        return;
    }

    confirmDialog('Êtes-vous sûr de vouloir supprimer cet arôme ?', { danger: true }).then(ok => {
        if (!ok) return;
        const aromes = DB.get('aromes').filter(a => a.id !== id);
        if (!DB.set('aromes', aromes)) return;
        showToast('Arôme supprimé');
        renderParametres();
    });
};

// Settings - Recettes
// Nom d'un ingrédient tel qu'il est écrit dans l'inventaire (« Sucre » → « Paquet de sucre 1kg »)
const nomDansInventaire = (nom, unite = 'g') =>
    articlePourIngredient({ nom, unite }, (DB.get('inventaire') || []).filter(i => i.categorie !== 'equipement'))?.nom || nom;

const recetteModele = (terroir = false) => [
    { nom: 'Eau', unite: 'L' },
    { nom: nomDansInventaire('Sucre'), unite: 'g' },
    { nom: nomDansInventaire('Thé noir'), unite: 'g' },
    { nom: terroir ? NOM_ACIDE_TERROIR : nomDansInventaire(NOM_ACIDE_CITRIQUE), unite: 'g' }
];

const ingredientRowHtml = (ing = {}) => `
    <div class="ingredient-row">
        <input type="text" name="ingredientNom" value="${escapeHtml(ing.nom || '')}" placeholder="Ingrédient" aria-label="Ingrédient" list="ingredientSuggestions">
        <input type="number" name="ingredientQuantite" value="${ing.quantite == null ? '' : safeNumAttr(ing.quantite)}" placeholder="Qté" aria-label="Quantité par litre" min="0" step="any" inputmode="decimal">
        <input type="text" name="ingredientUnite" value="${escapeHtml(displayUnit(ing.unite) || '')}" placeholder="Unité" aria-label="Unité" list="ingredientUnites">
        <button type="button" class="btn btn-sm btn-ghost btn-ghost-danger" data-click="retirer-ingredient" aria-label="Retirer cet ingrédient">×</button>
    </div>`;

const ingredientsFormHtml = (ingredients) => {
    const inventaire = DB.get('inventaire');
    const noms = inventaire.filter(isIngredientArticle).map(i => i.nom);
    return `
        <fieldset class="form-group recette-ingredients">
            <legend>Ingrédients pour 1 litre</legend>
            <datalist id="ingredientSuggestions">${noms.map(n => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
            <datalist id="ingredientUnites">${CANONICAL_UNITS.map(u => `<option value="${escapeHtml(u)}"></option>`).join('')}</datalist>
            <div class="recette-ingredient-rows">
                ${ingredients.map(ing => ingredientRowHtml(ing)).join('')}
            </div>
            <button type="button" class="btn btn-sm btn-secondary mt-4" data-click="ajouter-ingredient">+ Ajouter un ingrédient</button>
        </fieldset>`;
};

const addIngredient = (form) => {
    const container = form?.querySelector('.recette-ingredient-rows');
    if (!container) return;
    container.insertAdjacentHTML('beforeend', ingredientRowHtml());
    container.lastElementChild.querySelector('input').focus();
};

const actualiserAcideRecette = (form, terroir) => {
    form.querySelectorAll('[name="ingredientNom"]').forEach(input => {
        if (estAcideCitrique(input.value)) input.value = terroir ? NOM_ACIDE_TERROIR : nomDansInventaire(NOM_ACIDE_CITRIQUE);
    });
};

const lireIngredientsRecette = (form, arome) => {
    const ingredients = [];
    for (const row of form.querySelectorAll('.ingredient-row')) {
        const nom = row.querySelector('[name="ingredientNom"]').value.trim();
        const quantiteSaisie = row.querySelector('[name="ingredientQuantite"]').value;
        const uniteSaisie = row.querySelector('[name="ingredientUnite"]').value;
        if (!nom || !quantiteSaisie || !uniteSaisie.trim()) {
            showToast('Veuillez compléter tous les ingrédients.', 'error');
            return null;
        }
        const quantite = Number(quantiteSaisie);
        if (!Number.isFinite(quantite) || quantite <= 0) {
            showToast(`La quantité de ${nom} doit être supérieure à zéro.`, 'error');
            return null;
        }
        const unite = displayUnit(uniteSaisie);
        if (!isValidUnit(unite)) {
            showToast(`Unité invalide pour ${nom} (${uniteSaisie}).`, 'error');
            return null;
        }
        ingredients.push({ nom: arome.terroirFribourg && estAcideCitrique(nom) ? NOM_ACIDE_CITRIQUE : nom, quantite, unite });
    }
    return ingredients;
};

const enregistrerRecetteArome = (form, arome, ingredients, id = '') => {
    const recettes = DB.get('recettes');
    const recetteId = id || (form.dataset.nouvelleRecetteId ||= generateId());
    const index = recettes.findIndex(r => r.id === recetteId);
    if (id && index < 0) {
        showToast('Cette recette n’est plus disponible.', 'error');
        return false;
    }
    if (recettes.some(r => r.aromeId === arome.id && r.id !== recetteId)) {
        showToast('Une recette existe déjà pour cet arôme.', 'error');
        return false;
    }
    const recette = { ...recettes[index], id: recetteId, aromeId: arome.id, nom: arome.nom, ingredients };
    if (index < 0) recettes.push(recette);
    else recettes[index] = recette;
    if (!DB.set('recettes', recettes)) return false;

    const inventaire = DB.get('inventaire');
    const manquants = recetteAvecAcideTerroir(recette, arome).ingredients
        .filter(i => !isWaterIngredient(i.nom) && !findInventaireItemByName(inventaire, i.nom));
    if (manquants.length) {
        showToast(`Ingrédients absents de l’inventaire : ${manquants.map(i => i.nom).join(', ')}.`, 'warning');
    }
    return true;
};

const showRecetteModal = (id = null) => {
    const aromes = DB.get('aromes');
    const recettes = DB.get('recettes');
    const recette = id ? recettes.find(r => r.id === id) : null;
    if (id && !recette) {
        showToast('Cette recette n’est plus disponible.', 'error');
        return;
    }
    const disponibles = recette
        ? aromes.filter(a => a.id === recette.aromeId)
        : aromes.filter(a => a.actif !== false && !recettes.some(r => r.aromeId === a.id));
    if (disponibles.length === 0) {
        showToast('Aucun arôme disponible pour cette recette.', 'warning');
        return;
    }
    const arome = disponibles[0];
    const ingredients = recette ? recetteAvecAcideTerroir(recette, arome).ingredients : recetteModele(arome.terroirFribourg);

    modal.show(id ? 'Modifier recette' : 'Nouvelle recette', `
        <form id="recetteForm">
            <div class="form-group">
                <label for="recetteArome">Arôme</label>
                <select id="recetteArome" name="aromeId" required ${id ? 'disabled' : ''}>
                    ${disponibles.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.nom)}</option>`).join('')}
                </select>
            </div>
            ${ingredientsFormHtml(ingredients || [])}
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="save-recette" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `, 'large');
    const form = document.getElementById('recetteForm');
    form.elements.aromeId.addEventListener('change', (e) => {
        actualiserAcideRecette(form, disponibles.find(a => a.id === e.target.value)?.terroirFribourg);
    });
};

const saveRecette = (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('recetteForm');
        const arome = form && DB.get('aromes').find(a => a.id === form.elements.aromeId.value);
        if (!arome) {
            showToast('Arôme de recette invalide.', 'error');
            return;
        }
        const ingredients = lireIngredientsRecette(form, arome);
        if (!ingredients || !enregistrerRecetteArome(form, arome, ingredients, id)) return;
        modal.hide();
        showToast('Recette enregistrée');
        renderParametres();
    } catch (e) {
        console.error('Erreur lors de l’enregistrement de la recette :', e);
        showToast('Erreur lors de l’enregistrement de la recette.', 'error');
    } finally {
        if (reenable) reenable();
    }
};

const deleteRecette = (id) => {
    confirmDialog('Êtes-vous sûr de vouloir supprimer cette recette ?', { danger: true }).then(ok => {
        if (!ok) return;
        const recettes = DB.get('recettes').filter(r => r.id !== id);
        if (!DB.set('recettes', recettes)) return;
        showToast('Recette supprimée');
        renderParametres();
    });
};

// Ingrédients des recettes sous les noms de l'inventaire (v15.6, demande de l'utilisateur) :
// une ligne par nom distinct. L'eau et l'acide des arômes « Terroir Fribourg » (choisi par
// l'arôme, recetteAvecAcideTerroir) n'y sont pas.
const ingredientsDesRecettes = () => {
    const aromes = DB.get('aromes') || [];
    const parNom = new Map();
    (DB.get('recettes') || []).forEach(recette => {
        const terroir = aromes.find(a => a.id === recette.aromeId)?.terroirFribourg;
        (recette.ingredients || []).forEach(ing => {
            if (isWaterIngredient(ing.nom) || (terroir && estAcideCitrique(ing.nom))) return;
            const cle = normalizeName(ing.nom);
            if (!parNom.has(cle)) parNom.set(cle, { cle, nom: ing.nom, unite: ing.unite, recettes: new Set() });
            parNom.get(cle).recettes.add(recette.nom);
        });
    });
    return [...parNom.values()];
};

// Article proposé : même nom ou nom équivalent, sinon le nom qui lui ressemble
// (« Hibiscus » et « Infusion hibiscus »), préféré aussi à un ancien article sans stock
const articlePourIngredient = (ing, articles) => {
    const reconnu = findInventaireItemByName(articles, ing.nom);
    if (reconnu && invStockDepart(reconnu) > 0) return reconnu;
    const autres = articles.filter(i => i !== reconnu && isLotSuiviArticle(i) && (!reconnu || invStockDepart(i) > 0));
    const proche = invImportSuggestion({ nom: ing.nom, unite: ing.unite, type: 'ingredient', categorie: 'consommable' },
        autres.map(article => ({ nom: article.nom, unite: article.unite, type: 'ingredient', article })));
    return proche?.article || reconnu;
};

const showRecettesNomsModal = () => {
    const articles = (DB.get('inventaire') || []).filter(i => i.categorie !== 'equipement').sort(invParNom);
    const lignes = ingredientsDesRecettes().map(ing => {
        const article = articlePourIngredient(ing, articles);
        return { ...ing, article, change: !article || article.nom !== ing.nom };
    }).sort((a, b) => Number(b.change) - Number(a.change) || invParNom(a, b));
    if (!lignes.length) {
        showToast('Aucun ingrédient dans les recettes', 'warning');
        return;
    }
    const ligneHtml = ({ cle, nom, unite, recettes, article }) => {
        const choix = articles.filter(i => i === article || (isLotSuiviArticle(i) && areUnitsCompatible(i.unite, unite)));
        return `<div class="recette-lien">
            <label for="recetteLien-${escapeHtml(cle)}"><strong>${escapeHtml(nom)}</strong><span class="text-muted">${escapeHtml([...recettes].join(', '))}</span></label>
            <select id="recetteLien-${escapeHtml(cle)}" data-ingredient="${escapeHtml(cle)}">
                ${article ? '' : '<option value="">Absent de l’inventaire</option>'}
                ${choix.map(i => `<option value="${escapeHtml(i.id)}"${i === article ? ' selected' : ''}>${escapeHtml(`${invMajuscule(i.nom)} · ${invFmtQte(invStockDepart(i), i.unite)}`)}</option>`).join('')}
                ${findInventaireItemByName(articles, nom) ? '' : `<option value="ajouter">${escapeHtml(`Ajouter « ${nom} » à l’inventaire`)}</option>`}
            </select>
        </div>`;
    };
    modal.show('Ingrédients des recettes', `<form id="recettesNomsForm" data-no-submit>${lignes.map(ligneHtml).join('')}</form>`, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="save-recettes-noms">Enregistrer</button>`, 'large');
};

const saveRecettesNoms = () => {
    const form = document.getElementById('recettesNomsForm');
    if (!form) return;
    const inventaire = DB.get('inventaire') || [];
    const recettes = DB.get('recettes') || [];
    const actuels = new Map(ingredientsDesRecettes().map(ing => [ing.cle, ing]));
    const renommes = new Map();
    let ajoutes = 0;
    form.querySelectorAll('select[data-ingredient]').forEach(select => {
        const ing = actuels.get(select.dataset.ingredient);
        if (!ing || !select.value) return;
        if (select.value === 'ajouter') {
            if (findInventaireItemByName(inventaire, ing.nom)) return;
            inventaire.push({ id: generateId(), categorie: 'consommable', type: 'ingredient', nom: ing.nom, quantite: 0, unite: displayUnit(ing.unite), seuilAlerte: 0 });
            ajoutes += 1;
            return;
        }
        const article = inventaire.find(i => i.id === select.value);
        if (article && article.nom !== ing.nom) renommes.set(ing.cle, article.nom);
    });
    const change = renommerDansRecettes(recettes, renommes);
    if (change || ajoutes) {
        if (!DB.setMany({ ...(change ? { recettes } : {}), ...(ajoutes ? { inventaire } : {}) }, 'ingrédients des recettes')) return;
    }
    modal.hide();
    showToast([
        renommes.size ? dashPlural(renommes.size, 'ingrédient renommé', 'ingrédients renommés') : '',
        ajoutes ? dashPlural(ajoutes, 'article ajouté', 'articles ajoutés') : ''
    ].filter(Boolean).join(' · ') || 'Aucun changement');
    renderCurrentView();
};

// Settings - Clients
const TARIF_CATEGORIE_LABELS = { custom: 'Personnalisé', distributeur: 'Distributeur', prive: 'Privé', restaurant: 'Restaurant' };

// Prix appliqué à un client pour une contenance : son prix, sinon celui de sa catégorie
const clientPrixEffectif = (client, key) => {
    const propre = parseFloat(String(client?.[key] || '').replace(',', '.'));
    if (propre > 0) return { prix: propre, source: 'client' };
    const preset = parseFloat(TARIF_PRESETS[normalizeTarifKey(client?.tarifs)]?.[key]);
    return preset > 0 ? { prix: preset, source: 'categorie' } : null;
};

// Ligne de commande cliquable (fiche client)
const clientCommandeRowHtml = (cmd) => {
    const bt = getItems(cmd).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const date = cmd.statut === 'livrée' && cmd.dateLivraisonEffective ? formatJourTrace(cmd.dateLivraisonEffective) : formatDateLivraison(cmd);
    const jours = twinDaysUntil(cmd.dateLivraison);
    const quand = cmd.statut === 'livrée' ? `livrée le ${date}`
        : cmd.statut === 'annulee' ? `prévue le ${date}`
        : jours === null ? 'sans date'
        : jours < 0 ? `livraison ${date} · en retard de ${twinFmtInt(-jours)} j`
        : `livraison ${date} · ${jours === 0 ? "aujourd'hui" : jours === 1 ? 'demain' : `dans ${twinFmtInt(jours)} j`}`;
    return `
        <li>
            <button type="button" class="cmd-lot client-cmd" data-click="show-commande-details" data-id="${escapeHtml(cmd.id)}">
                <span class="stock-lot-num">#${escapeHtml(getCommandeNumero(cmd))}</span>
                <span class="client-cmd-when">${escapeHtml(quand)}</span>
                ${commandeStatusBadge(cmd)}
                <span class="cmd-line-qty">${escapeHtml(twinFmtInt(bt))} bt</span>
                ${dashIcon('chevron')}
            </button>
        </li>`;
};

// Chiffres de la fiche client : commandes en cours (par date de livraison), livraisons
// de l'année, dernière livraison, historique (livrées et annulées, plus récentes
// d'abord) et arômes les plus livrés (toutes années)
const clientBilanCommandes = (commandes, clients, formats) => {
    const ouvertes = sortCommandesByDateLivraison(commandes.filter(c => c.statut === 'en_attente' || c.statut === 'produite'))
        .map(({ commande }) => commande);
    const dateLivree = (c) => c.dateLivraisonEffective || c.dateLivraison || '';
    const plusRecentes = (a, b) => (Date.parse(dateLivree(b)) || 0) - (Date.parse(dateLivree(a)) || 0);
    const livrees = commandes.filter(c => c.statut === 'livrée').sort(plusRecentes);
    const annee = new Date().getFullYear();
    const livreesAnnee = livrees.filter(c => String(dateLivree(c)).slice(0, 4) === String(annee));
    const btDe = (c) => getItems(c).reduce((s, i) => s + (Number(i.quantite) || 0), 0);
    const ventesAnnee = dashSum(dashBuildSales(livreesAnnee, clients, formats));

    const parArome = new Map();
    livrees.forEach(c => getItems(c).forEach(i => parArome.set(i.aromeId, (parArome.get(i.aromeId) || 0) + (Number(i.quantite) || 0))));
    const topAromes = [...parArome.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return {
        ouvertes,
        annee,
        btAnnee: livreesAnnee.reduce((s, c) => s + btDe(c), 0),
        ventesAnnee,
        caAnnee: ventesAnnee.caConnu ? ventesAnnee.ca : null,
        derniere: livrees[0] ? dateLivree(livrees[0]) : '',
        historique: commandes.filter(c => c.statut === 'livrée' || c.statut === 'annulee').sort(plusRecentes),
        topAromes
    };
};

const clientPrixHtml = client => [['prix25cl', '25 cl'], ['prix50cl', '50 cl'], ['prix100cl', '1 l']].map(([key, label]) => {
    const p = clientPrixEffectif(client, key);
    return `
            <div class="trace-date">
                <span class="trace-date-label">${escapeHtml(label)}</span>
                <span class="trace-date-value">${escapeHtml(p ? formatChf(p.prix) : '—')}</span>
                <span class="trace-date-rel">${escapeHtml(p ? (p.source === 'client' ? 'prix du client' : 'prix de la catégorie') : 'pas de prix')}</span>
            </div>`;
}).join('');

const clientAdresseHtml = client => `
            <div class="bl-dest">
                ${client.adresse || client.npa || client.localite
        ? [client.adresse, `${client.npa || ''} ${client.localite || ''}`.trim()].filter(Boolean).map(l => `<div class="rappel-client-info">${escapeHtml(l)}</div>`).join('')
        : '<div class="rappel-client-info text-muted">Pas d\'adresse enregistrée</div>'}
                <div class="rappel-client-info">${client.coord ? linkifyContact(client.coord) : '<span class="text-muted">Pas de coordonnées enregistrées</span>'}</div>
                ${client.modeFact ? `<div class="rappel-client-info">Facturation : ${escapeHtml(client.modeFact)}</div>` : ''}
            </div>`;

const clientChiffresHtml = ({ ouvertes, annee, btAnnee, ventesAnnee, caAnnee, derniere }) => {
    const kpi = (label, value, extra = '') => `<div class="trace-kpi${extra}"><span class="trace-kpi-value">${escapeHtml(value)}</span><span class="trace-kpi-label">${escapeHtml(label)}</span></div>`;
    return `
            <div class="trace-kpis bl-kpis">
                ${kpi('En cours', twinFmtInt(ouvertes.length))}
                ${kpi(`Livré en ${annee}`, `${twinFmtInt(btAnnee)} bt`)}
                ${kpi(`CA ${annee}${ventesAnnee.sansTarif && ventesAnnee.caConnu ? ' partiel' : ''}`, caAnnee === null ? '—' : formatChf(caAnnee), ' trace-kpi--stock')}
                ${kpi('Dernière livraison', derniere ? formatJourTrace(derniere) : '—')}
            </div>`;
};

const clientAromesHtml = (topAromes, aromes) => {
    if (!topAromes.length) return '';
    const maxArome = topAromes[0][1];
    return `
            <section class="trace-section">
                <h4 class="trace-section-title">Arômes les plus livrés</h4>
                <ul class="client-aromes">${topAromes.map(([aromeId, n]) => {
        const a = aromes.find(x => x.id === aromeId);
        return `
                        <li>
                            <span class="client-arome-name"><span class="aroma-tile-dot" style="background:${safeColor(a?.couleur)}"></span>${escapeHtml(a?.nom || '?')}</span>
                            <span class="client-arome-bar"><span style="width:${safeNumAttr(Math.max(4, Math.round(n / maxArome * 100)))}%;background:${safeColor(a?.couleur)}"></span></span>
                            <span class="cmd-line-qty">${escapeHtml(twinFmtInt(n))} bt</span>
                        </li>`;
    }).join('')}</ul>
            </section>`;
};

const clientHistoriqueHtml = historique => (historique.length ? `
            <section class="trace-section">
                <h4 class="trace-section-title">Historique <span class="trace-section-hint">${escapeHtml(historique.length > 6 ? `6 dernières sur ${twinFmtInt(historique.length)}` : dashPlural(historique.length, 'commande'))}</span></h4>
                <ul class="cmd-lots">${historique.slice(0, 6).map(clientCommandeRowHtml).join('')}</ul>
            </section>` : '');

const showClientDetails = (id) => {
    const clients = DB.get('clients') || [];
    const client = clients.find(c => c.id === id);
    if (!client) {
        showToast('Client introuvable', 'error');
        return;
    }
    const formats = DB.get('formats') || [];
    const aromes = DB.get('aromes') || [];
    const commandes = (DB.get('commandes') || []).filter(c => c.clientId === id);
    const nom = client.societe || client.nom || 'Client sans nom';
    const contact = client.societe && client.nom && client.nom !== client.societe ? client.nom : '';
    const categorie = normalizeTarifKey(client.tarifs);
    const initiales = String(nom).trim().split(/\s+/).slice(0, 2).map(m => m.charAt(0)).join('').toUpperCase() || '?';
    const bilan = clientBilanCommandes(commandes, clients, formats);
    const duree = clientDureeVieMin(client);
    const badge = client.actif !== false
        ? '<span class="trace-status trace-status--success">Actif</span>'
        : `<span class="trace-status trace-status--neutral">${client.ponctuel ? 'Ponctuel' : 'Inactif'}</span>`;

    modal.show(nom, `
        <div class="trace-sheet">
            <div class="trace-hero">
                <span class="trace-hero-swatch cmd-hero-avatar" aria-hidden="true">${escapeHtml(initiales)}</span>
                <div class="trace-hero-text">
                    <div class="trace-hero-name">${escapeHtml(nom)}</div>
                    <div class="trace-hero-sub">${escapeHtml([contact, `Tarif ${TARIF_CATEGORIE_LABELS[categorie] || 'personnalisé'}`].filter(Boolean).join(' · '))}</div>
                </div>
                ${badge}
            </div>
${clientAdresseHtml(client)}
${clientChiffresHtml(bilan)}

            <section class="trace-section">
                <h4 class="trace-section-title">Tarifs <span class="trace-section-hint">${escapeHtml(duree > 0 ? `DLV d'au moins ${twinFmtInt(duree)} j à la livraison` : 'aucune exigence de durée de vie')}</span></h4>
                <div class="trace-life"><div class="trace-dates">${clientPrixHtml(client)}</div></div>
            </section>

            <section class="trace-section">
                <h4 class="trace-section-title">Commandes en cours</h4>
                ${bilan.ouvertes.length ? `<ul class="cmd-lots">${bilan.ouvertes.map(clientCommandeRowHtml).join('')}</ul>` : '<p class="text-muted">Aucune commande en cours.</p>'}
            </section>

            ${clientAromesHtml(bilan.topAromes, aromes)}

            ${clientHistoriqueHtml(bilan.historique)}
        </div>
    `, `
        ${commandes.length === 0 ? `<button class="btn btn-ghost btn-ghost-danger modal-footer-start" data-click="delete-client" data-id="${escapeHtml(id)}">Supprimer</button>` : ''}
        <button class="btn btn-secondary" data-click="show-client-modal" data-id="${escapeHtml(id)}">Modifier</button>
        ${client.actif !== false ? `<button class="btn btn-primary" data-click="client-new-commande" data-id="${escapeHtml(id)}">+ Commande</button>` : '<button class="btn btn-secondary" data-click="close-modal">Fermer</button>'}
    `, 'large');
};

const showClientModal = (id = null) => {
    const clients = DB.get('clients') || [];
    const client = id ? clients.find(c => c.id === id) : null;
    const cat = normalizeTarifKey(client?.tarifs);
    const prixPreset = (valeur) => valeur === '' || valeur === undefined ? '—' : formatChf(parseFloat(valeur)).replace(/^CHF\s*/, '');
    const categories = ['custom', 'distributeur', 'prive', 'restaurant'].map(k => {
        const p = TARIF_PRESETS[k];
        const definis = p ? [['25 cl', p.prix25cl], ['50 cl', p.prix50cl], ['1 l', p.prix100cl]].filter(([, v]) => v) : [];
        const detail = !p ? 'Vos propres prix'
            : definis.length === 3 ? `CHF ${definis.map(([, v]) => prixPreset(v)).join(' · ')}`
            : definis.map(([l, v]) => `${l} CHF ${prixPreset(v)}`).join(' · ');
        return `
            <label class="choice-card">
                <input type="radio" name="tarifs" value="${k}" ${cat === k ? 'checked' : ''} data-change="tarif-preset">
                <span class="choice-card-title">${escapeHtml(TARIF_CATEGORIE_LABELS[k])}</span>
                <span class="choice-card-text">${escapeHtml(detail)}</span>
            </label>`;
    }).join('');
    const prix = (name, label) => `
        <div class="form-group">
            <label for="client_${name}">${escapeHtml(label)}</label>
            <div class="input-affix"><span class="input-affix-text" aria-hidden="true">CHF</span>
                <input type="text" id="client_${name}" name="${name}" inputmode="decimal" value="${escapeHtml(client?.[name] || '')}" placeholder="—" data-input="prix-client">
            </div>
        </div>`;

    modal.show(id ? 'Modifier le client' : 'Nouveau client', `
        <form id="clientForm" class="form-sheet">
            <fieldset class="form-section">
                <legend class="trace-section-title">Identité</legend>
                <div class="form-row">
                    <div class="form-group">
                        <label for="client_societe">Société</label>
                        <input type="text" id="client_societe" name="societe" autocomplete="organization" value="${escapeHtml(client?.societe || '')}" placeholder="Ex. Café du Lac">
                    </div>
                    <div class="form-group">
                        <label for="client_nom">Prénom et nom</label>
                        <input type="text" id="client_nom" name="nom" autocomplete="name" value="${escapeHtml(client?.nom || '')}" placeholder="Personne de contact">
                    </div>
                </div>
            </fieldset>

            <fieldset class="form-section">
                <legend class="trace-section-title">Adresse et contact</legend>
                <div class="form-group">
                    <label for="client_adresse">Adresse</label>
                    <input type="text" id="client_adresse" name="adresse" autocomplete="street-address" value="${escapeHtml(client?.adresse || '')}" placeholder="Rue et numéro">
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label for="client_npa">NPA et localité</label>
                        <input type="text" id="client_npa" name="npa" value="${escapeHtml(client?.npa || '')}" placeholder="1201 Genève">
                    </div>
                    <div class="form-group">
                        <label for="client_coord">Téléphone, e-mail</label>
                        <input type="text" id="client_coord" name="coord" value="${escapeHtml(client?.coord || '')}" placeholder="079 123 45 67 · nom@exemple.ch">
                    </div>
                </div>
            </fieldset>

            <fieldset class="form-section">
                <legend class="trace-section-title">Tarifs</legend>
                <div class="choice-cards">${categories}</div>
                <div class="form-row form-row--3">
                    ${prix('prix25cl', 'Prix 25 cl')}
                    ${prix('prix50cl', 'Prix 50 cl')}
                    ${prix('prix100cl', 'Prix 1 l')}
                </div>
            </fieldset>

            <fieldset class="form-section">
                <legend class="trace-section-title">Livraison et facturation</legend>
                <div class="form-row">
                    <div class="form-group">
                        <label for="client_modeFact">Mode de facturation</label>
                        <input type="text" id="client_modeFact" name="modeFact" value="${escapeHtml(client?.modeFact || '')}" placeholder="Ex. facture mensuelle">
                    </div>
                    <div class="form-group">
                        <label for="clientDureeVie">Durée de vie minimale à la livraison</label>
                        <div class="input-affix input-affix--end">
                            <input type="number" id="clientDureeVie" name="dureeVieMinJours" min="0" step="1" inputmode="numeric" value="${clientDureeVieMin(client) || ''}" placeholder="Aucune exigence">
                            <span class="input-affix-text" aria-hidden="true">jours</span>
                        </div>
                    </div>
                </div>
            </fieldset>

            <label class="switch-row">
                <span>
                    <span class="switch-row-title">Client actif</span>
                    <span class="switch-row-text">Un client inactif n'est plus proposé dans les nouvelles commandes.</span>
                </span>
                <input type="checkbox" name="actif" class="switch" ${client?.actif !== false ? 'checked' : ''}>
            </label>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-client" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `, 'large');
    if (client) {
        const form = document.getElementById('clientForm');
        memoriserEditionFiche(form, client, lireFicheClient(form));
    }
};

const lireFicheClient = form => {
    const data = new FormData(form);
    return {
        societe: data.get('societe') || '',
        nom: data.get('nom') || '',
        adresse: data.get('adresse') || '',
        npa: data.get('npa') || '',
        tarifs: data.get('tarifs') || '',
        prix25cl: data.get('prix25cl') || '',
        prix50cl: data.get('prix50cl') || '',
        prix100cl: data.get('prix100cl') || '',
        modeFact: data.get('modeFact') || '',
        coord: data.get('coord') || '',
        dureeVieMinJours: Math.max(0, parseInt(data.get('dureeVieMinJours'), 10) || 0),
        actif: data.has('actif')
    };
};

const saveClient = (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('clientForm');
        if (!form?.reportValidity()) return;
        const client = lireFicheClient(form);
        if (!client.societe.trim() && !client.nom.trim()) {
            showToast('Veuillez renseigner le nom ou la société du client', 'error');
            return;
        }

        if (id) {
            if (!enregistrerEditionFiche('clients', form, id, client)) return;
        } else if (!DB.set('clients', [...DB.get('clients'), { id: generateId(), ...client }])) return;

        modal.hide();
        showToast('Client enregistré');
        renderCurrentView();
    } catch (e) {
        console.error('Error saving client:', e);
        showToast('Erreur lors de l\'enregistrement du client', 'error');
    } finally {
        if (reenable) reenable();
    }
};

const deleteClient = (id) => {
    const commandes = DB.get('commandes');
    const isUsedInCommandes = commandes.some(c => c.clientId === id);

    if (isUsedInCommandes) {
        showToast('Impossible de supprimer ce client : il a des commandes associées. Vous pouvez le désactiver à la place.', 'error');
        return;
    }

    confirmDialog('Êtes-vous sûr de vouloir supprimer ce client ?', { danger: true }).then(ok => {
        if (!ok) return;
        const clients = DB.get('clients').filter(c => c.id !== id);
        if (!DB.set('clients', clients)) return;
        showToast('Client supprimé');
        renderCurrentView();
    });
};

// Excel: Export/Import Clients
const exportClientsExcel = async () => {
  if (typeof XLSX === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
  const clients = DB.get('clients') || [];
  const data = clients.map(c => ({
    Société: c.societe || '',
    'Prénom & Nom': c.nom || '',
    Adresse: c.adresse || '',
    'NPA & Localité': c.npa || '',
    Tarifs: c.tarifs || '',
    '25cl': c.prix25cl || '',
    '50cl': c.prix50cl || '',
    '100cl': c.prix100cl || '',
    'Mode facturation': c.modeFact || '',
    Coordonnées: c.coord || '',
    Actif: c.actif ? 'Oui' : 'Non'
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Clients');
  const date = new Date().toISOString().split('T')[0];
  if (await exporterClasseurExcel(wb, `clients_${date}.xlsx`)) showToast('Clients exportés (Excel)');
};

const lireClientsExcel = (data) => {
    const wb = XLSX.read(data, { type: 'array', cellFormula: false, cellHTML: false });
    const wsName = wb.SheetNames[0];
    const ws = wb.Sheets[wsName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1 });
    if (!rows || rows.length < 2) return { clients: [], colonnes: [] };
    const headers = rows[0].map(h => String(h).toLowerCase().trim());
    const findIdx = (names) => {
      for (let i = 0; i < names.length; i++) {
        const idx = headers.findIndex(h => h.includes(names[i]));
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const idx = {
      societe: findIdx(['société', 'societe']),
      nom: findIdx(['nom', 'prénom', 'prenom']),
      adresse: findIdx(['adresse']),
      npa: findIdx(['npa', 'localité', 'localite']),
      tarifs: findIdx(['tarif']),
      '25cl': findIdx(['25cl']),
      '50cl': findIdx(['50cl']),
      '100cl': findIdx(['100cl']),
      modeFact: findIdx(['mode', 'facturation']),
      coord: findIdx(['coordonnées', 'coordonnees', 'contact'])
    };
    if (idx.societe < 0 && idx.nom < 0) return { clients: [], colonnes: [] };
    const newClients = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length === 0) continue;
      const getVal = (i) => row[i] !== undefined ? String(row[i]).trim() : '';
      if (!getVal(idx.societe) && !getVal(idx.nom)) continue;
      newClients.push({
        id: generateId(),
        societe: idx.societe >= 0 ? getVal(idx.societe) : '',
        nom: idx.nom >= 0 ? getVal(idx.nom) : '',
        adresse: idx.adresse >= 0 ? getVal(idx.adresse) : '',
        npa: idx.npa >= 0 ? getVal(idx.npa) : '',
        tarifs: idx.tarifs >= 0 ? getVal(idx.tarifs) : '',
        prix25cl: idx['25cl'] >= 0 ? getVal(idx['25cl']) : '',
        prix50cl: idx['50cl'] >= 0 ? getVal(idx['50cl']) : '',
        prix100cl: idx['100cl'] >= 0 ? getVal(idx['100cl']) : '',
        modeFact: idx.modeFact >= 0 ? getVal(idx.modeFact) : '',
        coord: idx.coord >= 0 ? getVal(idx.coord) : '',
        actif: true
      });
    }
    const champs = { '25cl': 'prix25cl', '50cl': 'prix50cl', '100cl': 'prix100cl' };
    return { clients: newClients, colonnes: Object.keys(idx).filter(k => idx[k] >= 0).map(k => champs[k] || k) };
};

// Clients du fichier face à la liste actuelle : même société et même nom, sinon même
// libellé. Un client retrouvé garde sa fiche (id, commandes, durée de vie, actif) et prend
// les colonnes du fichier ; un absent n'est supprimé que s'il n'a pas de commande.
const planImportClients = (imp, actuels, commandes) => {
    if (!imp.remplacer) return { ajoutes: imp.clients, modifies: [], supprimes: [], gardes: [] };
    const pris = new Set();
    const cle = (c) => `${normalizeName(c.societe)}|${normalizeName(c.nom)}`;
    const libelle = (c) => normalizeName(c.societe || c.nom);
    const trouves = new Map();
    [cle, libelle].forEach(par => imp.clients.forEach(n => {
        if (trouves.has(n)) return;
        const ancien = actuels.find(c => !pris.has(c.id) && par(c) === par(n));
        if (!ancien) return;
        pris.add(ancien.id);
        trouves.set(n, ancien);
    }));
    const avecCommande = new Set(commandes.map(c => c.clientId));
    const absents = actuels.filter(c => !pris.has(c.id));
    return {
        ajoutes: imp.clients.filter(n => !trouves.has(n)),
        modifies: [...trouves].map(([n, ancien]) => ({ ...ancien, ...Object.fromEntries(imp.colonnes.map(k => [k, n[k]])) })),
        supprimes: absents.filter(c => !avecCommande.has(c.id)),
        gardes: absents.filter(c => avecCommande.has(c.id))
    };
};

let clientsImport = null; // { fichier, clients, colonnes, remplacer }

const showClientsImportModal = () => {
    const imp = clientsImport;
    if (!imp) return;
    const actuels = DB.get('clients') || [];
    const plan = planImportClients(imp, actuels, DB.get('commandes') || []);
    const rang = (label, liste) => liste.length ? `<div class="ptg-import-bilan-row"><dt>${escapeHtml(label)}</dt><dd>${twinFmtInt(liste.length)}</dd></div>` : '';
    modal.show('Importer des clients', `
        <p class="ptg-import-file"><strong>${escapeHtml(imp.fichier)}</strong><span>${escapeHtml(dashPlural(imp.clients.length, 'client'))}</span></p>
        ${actuels.length ? `<label class="cpt-check"><input type="checkbox" id="clientsImpRemplacer" data-change="import-clients-remplacer"${imp.remplacer ? ' checked' : ''}> Remplacer les clients actuels</label>` : ''}
        <dl class="ptg-import-bilan">
            ${rang('À ajouter', plan.ajoutes)}${rang('À mettre à jour', plan.modifies)}${rang('À supprimer', plan.supprimes)}${rang('Absents du fichier, gardés pour leurs commandes', plan.gardes)}
        </dl>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="import-clients-confirmer">${imp.remplacer ? 'Remplacer les clients' : `Importer ${escapeHtml(dashPlural(imp.clients.length, 'client'))}`}</button>
    `);
};

const basculerRemplacementClients = (el) => {
    if (!clientsImport) return;
    clientsImport.remplacer = !!el.checked;
    showClientsImportModal();
};

const importerClientsLus = async () => {
    const imp = clientsImport;
    if (!imp) return;
    const session = _appSessionGen;
    const preparer = () => planImportClients(imp, DB.get('clients') || [], DB.get('commandes') || []);
    const prevu = preparer();
    if (prevu.supprimes.length || prevu.modifies.length) {
        const ok = await confirmDialog(`Remplacer les clients ? ${twinFmtInt(prevu.supprimes.length)} à supprimer, ${twinFmtInt(prevu.modifies.length)} à mettre à jour, ${twinFmtInt(prevu.ajoutes.length)} à ajouter.`,
            { danger: true, confirmLabel: 'Remplacer', sauvegarde: true });
        if (session !== _appSessionGen) return;
        if (!ok) {
            showClientsImportModal();
            return;
        }
    }
    // Relecture après la confirmation ; seuls les clients annoncés sont supprimés
    const annonces = new Set(prevu.supprimes.map(c => c.id));
    const plan = preparer();
    const supprimes = new Set(plan.supprimes.map(c => c.id).filter(id => annonces.has(id)));
    const modifies = new Map(plan.modifies.map(c => [c.id, c]));
    if (!DB.set('clients', [...(DB.get('clients') || []).filter(c => !supprimes.has(c.id)).map(c => modifies.get(c.id) || c), ...plan.ajoutes])) return;
    clientsImport = null;
    modal.hide();
    showToast(imp.remplacer
        ? `Clients remplacés · ${supprimes.size} supprimé(s), ${modifies.size} mis à jour, ${plan.ajoutes.length} ajouté(s)`
        : `${plan.ajoutes.length} client(s) importé(s)`);
    renderCurrentView();
};

const importClientsExcel = async (event) => {
    const fichier = event.target.files?.[0];
    event.target.value = '';
    if (!fichier) return;
    if (typeof XLSX === 'undefined') {
        showToast('Bibliothèque Excel non chargée', 'error');
        return;
    }
    const session = _appSessionGen;
    try {
        const { clients, colonnes } = lireClientsExcel(await fichier.arrayBuffer());
        if (session !== _appSessionGen) return;
        if (!clients.length) {
            showToast('Aucun client détecté. Vérifiez les colonnes Société ou Nom.', 'error');
            return;
        }
        clientsImport = { fichier: fichier.name, clients, colonnes, remplacer: false };
        showClientsImportModal();
    } catch (e) {
        console.error('Import des clients :', e);
        showToast('Lecture du fichier clients impossible', 'error');
    }
};

// Effacement en masse des clients : seuls les clients sans commande sont
// supprimés (même règle que deleteClient). Les clients liés à une commande
// restent : commandes, BL et rappels de lot y font référence.
const resetClients = () => {
    const clientsCommandes = new Set((DB.get('commandes') || []).map(c => c.clientId));
    const clients = DB.get('clients') || [];
    const aEffacer = new Set(clients.filter(c => !clientsCommandes.has(c.id)).map(c => c.id));
    if (aEffacer.size === 0) {
        showToast(clients.length === 0
            ? 'Aucun client à effacer'
            : 'Aucun client à effacer : tous ont des commandes associées', 'warning');
        return;
    }
    const conserves = clients.length - aEffacer.size;
    const message = `Effacer ${aEffacer.size} client(s) sans commande ?`
        + (conserves > 0 ? ` ${conserves} client(s) lié(s) à des commandes seront conservé(s).` : '');
    confirmDialog(message, { danger: true, confirmLabel: 'Effacer', sauvegarde: true }).then(ok => {
        if (!ok) return;
        // Relecture après la confirmation : seuls les clients listés, et toujours
        // sans commande, sont effacés (un autre appareil a pu en ajouter entre-temps).
        const commandesActuelles = new Set((DB.get('commandes') || []).map(c => c.clientId));
        const actuels = DB.get('clients') || [];
        const restants = actuels.filter(c => !aEffacer.has(c.id) || commandesActuelles.has(c.id));
        if (!DB.set('clients', restants)) return;
        showToast(`${actuels.length - restants.length} client(s) effacé(s)`);
        renderParametres();
    });
};
