// =============================================================================
// Zone dangereuse des Paramètres (v15.6, demande de l'utilisateur) : remise à zéro
// de chaque partie de l'app, séparément ou ensemble, après vérification du mot de
// passe auprès de Firebase. L'effacement passe par DB.setMany : il vaut pour tous
// les appareils. Les numéros repartent après le plus grand encore utilisé par une
// fiche conservée, donc à 1 quand il n'en reste aucune : un même numéro de lot ou
// de BL ne désigne jamais deux choses.
// =============================================================================
const REINIT_PARTIES = {
    inventaire: { titre: 'Inventaire', tables: ['inventaire'], compte: t => dashPlural(t.inventaire.length, 'article') },
    lots: { titre: 'Stock et historique', tables: ['lots', 'history'], compte: t => `${dashPlural(t.lots.length, 'lot')}, ${dashPlural(t.history.length, 'mouvement')}` },
    commandes: { titre: 'Commandes et BL', tables: ['commandes', 'livraisons'], compte: t => `${dashPlural(t.commandes.length, 'commande')}, ${t.livraisons.length} BL` },
    hygiene: { titre: 'Hygiène', tables: ['hygiene'], compte: t => dashPlural(t.hygiene.length, 'contrôle') },
    pointages: { titre: 'Pointage', tables: ['pointages'], compte: t => dashPlural(t.pointages.length, 'plage') },
    // L'exercice après ses écritures : le serveur recalcule alors l'index de son journal
    compta: { titre: 'Comptabilité', tables: ['compta_ecritures', 'compta_exercices'], compte: t => `${dashPlural(t.compta_exercices.length, 'exercice')}, ${dashPlural(t.compta_ecritures.length, 'écriture')}` },
    clients: { titre: 'Clients', tables: ['clients'], compte: t => dashPlural(t.clients.length, 'client') },
    aromes: { titre: 'Arômes et recettes', tables: ['aromes', 'recettes'], compte: t => `${dashPlural(t.aromes.length, 'arôme')}, ${dashPlural(t.recettes.length, 'recette')}` },
    employees: { titre: 'Employés', tables: ['employees'], compte: t => dashPlural(t.employees.length, 'employé') },
    todos: { titre: 'Tâches de l’accueil', tables: ['todos'], compte: t => dashPlural(t.todos.length, 'tâche') }
};
const REINIT_NUMEROS = {
    numerosLots: 'Numéros de lot',
    numerosDocuments: 'Numéros de commande et de BL'
};

const REINIT_VERROUS_MAX = 5000;
const REINIT_ATTENTE_DIRECT_MS = 15000;

const reinitTables = () => Object.fromEntries(ALL_TABLES.map(table => [table, DB.get(table) || []]));

// Tables telles qu'elles seront après l'effacement des parties choisies
const reinitApres = (choix, tables) => {
    const apres = { ...tables };
    for (const [cle, { tables: effacees }] of Object.entries(REINIT_PARTIES)) {
        if (choix.has(cle)) effacees.forEach(table => { apres[table] = []; });
    }
    // Sans comptabilité : plus de facture sur les BL ni de pièce liée aux articles
    if (choix.has('compta')) {
        apres.livraisons = apres.livraisons.map(l => { if (!l.facture) return l; const { facture, ...reste } = l; return reste; });
        apres.inventaire = apres.inventaire.map(i => { if (!i.ecritureId) return i; const { ecritureId, ...reste } = i; return reste; });
    }
    return apres;
};

// Ce qui empêche d'effacer une partie seule : { partie: phrase } (mêmes règles que les suppressions fiche par fiche)
const reinitObstacles = (choix, tables) => {
    const apres = reinitApres(choix, tables);
    const obstacles = {};
    if (choix.has('commandes') && !choix.has('compta')) {
        const ecritures = tables.compta_ecritures;
        const n = tables.livraisons.filter(l => factureEcriture(l, ecritures) || ecritures.some(e => e.livraisonId === l.id)).length;
        if (n) obstacles.commandes = `${n} BL ${n > 1 ? 'facturés' : 'facturé'} : cochez aussi «\u00a0Comptabilité\u00a0»`;
    }
    if (choix.has('clients')) {
        const ids = new Set(tables.clients.map(c => c.id));
        if (apres.commandes.some(c => ids.has(c.clientId))) obstacles.clients = 'Utilisés par des commandes : cochez aussi «\u00a0Commandes et BL\u00a0»';
    }
    if (choix.has('aromes')) {
        const ids = new Set(tables.aromes.map(a => a.id));
        if (apres.commandes.some(c => getItems(c).some(i => ids.has(i.aromeId)))) obstacles.aromes = 'Utilisés par des commandes : cochez aussi «\u00a0Commandes et BL\u00a0»';
        else if (apres.lots.length) obstacles.aromes = 'Utilisés par des lots : cochez aussi «\u00a0Stock et historique\u00a0»';
    }
    if (choix.has('employees') && apres.pointages.length) obstacles.employees = 'Utilisés par des heures : cochez aussi «\u00a0Pointage\u00a0»';
    return obstacles;
};

// Plus grand numéro encore utilisé après l'effacement, et qui l'utilise
const reinitNumeros = (apres) => {
    const lots = {
        'le stock': [apres.lots, [], [], [], []],
        'l’historique': [[], apres.history, [], [], []],
        'les commandes': [[], [], apres.commandes, [], []],
        'les BL': [[], [], [], apres.livraisons, []],
        'l’hygiène': [[], [], [], [], apres.hygiene]
    };
    const bl = { 'les BL': apres.livraisons, 'les commandes': apres.commandes, 'l’historique': apres.history };
    const resumer = (sources, lire) => {
        const maxima = Object.entries(sources).map(([nom, source]) => [nom, lire(source)]).filter(([, n]) => n > 0);
        return { max: Math.max(0, ...maxima.map(([, n]) => n)), par: maxima.map(([nom]) => nom) };
    };
    return {
        lots: resumer(lots, source => maxLotNumero(...source, 0)),
        commandes: resumer({ 'les commandes': apres.commandes }, source => numerotationPlancher(source, 'numero')),
        livraisons: resumer(bl, source => numerotationPlancher(source, 'numeroBL'))
    };
};

const reinitChoix = () => new Set([...document.querySelectorAll('#reinitForm [name="partie"]:checked')].map(c => c.value));
const reinitTitre = (cle) => REINIT_NUMEROS[cle] || REINIT_PARTIES[cle].titre;

const reinitLigneHtml = (cle, compte, vide = false) => `
            <li>
                <label class="reinit-ligne">
                    <input type="checkbox" name="partie" value="${cle}" data-change="reinit-choix"${vide ? ' disabled' : ''}>
                    <span class="reinit-nom">${escapeHtml(reinitTitre(cle))}</span>
                    <span class="text-muted" data-compte="${cle}">${escapeHtml(compte)}</span>
                </label>
                <p class="reinit-note" data-note="${cle}" role="status" hidden></p>
            </li>`;

const showReinitialisationModal = () => {
    const tables = reinitTables();
    modal.show('Remettre à zéro', `
        <form id="reinitForm" data-no-submit>
            <label class="reinit-ligne reinit-tout">
                <input type="checkbox" id="reinitTout" data-change="reinit-tout">
                <span class="reinit-nom">Tout sélectionner</span>
            </label>
            <ul class="reinit-liste">
                ${Object.entries(REINIT_PARTIES).map(([cle, p]) => reinitLigneHtml(cle, p.compte(tables), !p.tables.some(t => tables[t].length))).join('')}
                ${Object.keys(REINIT_NUMEROS).map(cle => reinitLigneHtml(cle, '')).join('')}
            </ul>
            <label class="cpt-check"><input type="checkbox" id="reinitSauvegarde" checked> Enregistrer une sauvegarde avant</label>
            <div class="form-group">
                <label for="reinitMotDePasse">Mot de passe de l’application</label>
                <input type="password" id="reinitMotDePasse" autocomplete="current-password" required>
                <p id="reinitErreur" class="reinit-erreur" role="alert" hidden></p>
            </div>
        </form>`, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-danger" id="reinitBtn" data-click="reinitialiser" disabled>Effacer définitivement</button>`);
    majReinitialisation();
};

// Notes, prochains numéros et bouton selon les cases cochées
const majReinitialisation = () => {
    const choix = reinitChoix();
    const tables = reinitTables();
    const obstacles = reinitObstacles(choix, tables);
    const numeros = reinitNumeros(reinitApres(choix, tables));
    const notes = { ...obstacles };
    const suivant = ({ max }, chiffres) => String(max + 1).padStart(chiffres, '0');
    const utilise = ({ par }) => `numéros encore utilisés par ${par.join(', ')}`;
    if (choix.has('numerosLots') && numeros.lots.max) notes.numerosLots = `Ne repart pas à 1 : ${utilise(numeros.lots)}`;
    const documents = numeros.livraisons.max ? numeros.livraisons : numeros.commandes;
    if (choix.has('numerosDocuments') && documents.max) notes.numerosDocuments = `Ne repart pas à 1 : ${utilise(documents)}`;
    document.querySelector('[data-compte="numerosLots"]').textContent = choix.has('numerosLots') ? `prochain : #${suivant(numeros.lots, 6)}` : '';
    document.querySelector('[data-compte="numerosDocuments"]').textContent = choix.has('numerosDocuments')
        ? `prochains : commande ${suivant(numeros.commandes, 5)}, BL ${suivant(numeros.livraisons, 5)}` : '';
    document.querySelectorAll('#reinitForm [data-note]').forEach(el => {
        el.textContent = notes[el.dataset.note] || '';
        el.hidden = !el.textContent;
    });
    const cases = [...document.querySelectorAll('#reinitForm [name="partie"]')].filter(c => !c.disabled);
    document.getElementById('reinitTout').checked = cases.every(c => c.checked);
    document.getElementById('reinitBtn').disabled = !choix.size || Object.keys(obstacles).length > 0;
};

const reinitErreur = (message) => {
    const el = document.getElementById('reinitErreur');
    if (!el) { showToast(message, 'error'); return; }
    el.textContent = message;
    el.hidden = !message;
};

// Compteurs du serveur ramenés au plus grand numéro conservé. Les verrous des lots bloqués
// dont le numéro va resservir sont levés, sinon le nouveau lot serait refusé.
const reinitCompteurs = async (choix, numeros) => {
    const { doc, getDoc, writeBatch } = window.firebaseApi;
    const ref = (table) => doc(window.firebaseDb, V11.SYNC_META_COLLECTION, `numbering-${table}`);
    const ecritures = [];
    if (choix.has('numerosLots')) {
        const compteur = await getDoc(ref('lots'));
        if (!v11ServerSnapshot(compteur)) throw new Error('Compteur de lots non confirmé');
        const ancien = Math.max(compteur.exists() ? Number(compteur.data().lastNumber) || 0 : 0, compteurLotsConnu());
        const fin = Math.min(ancien, numeros.lots.max + REINIT_VERROUS_MAX);
        for (let n = numeros.lots.max + 1; n <= fin; n++) ecritures.push(lot => lot.delete(v11LotLockRef(n)));
        ecritures.push(lot => lot.set(ref('lots'), { lastNumber: numeros.lots.max }));
    }
    if (choix.has('numerosDocuments')) {
        for (const table of ['commandes', 'livraisons']) ecritures.push(lot => lot.set(ref(table), { lastNumber: numeros[table].max }));
    }
    for (let i = 0; i < ecritures.length; i += 400) {
        const lot = writeBatch(window.firebaseDb);
        ecritures.slice(i, i + 400).forEach(ecrire => ecrire(lot));
        await lot.commit();
    }
    if (choix.has('numerosLots')) noterCompteurLots(numeros.lots.max);
};

// Mêmes fiches, quel que soit leur ordre ou celui de leurs champs
const reinitMemesFiches = (a, b) => {
    const parId = new Map(b.map(r => [r.id, r]));
    return a.length === b.length && a.every(r => v11Equal(r, parId.get(r.id)));
};

// La synchronisation peut se relancer pendant la vérification ou la sauvegarde : on attend
// son retour « En direct » (v15.8). Renvoie false au bout du délai ou si « actif » s'arrête.
const reinitAttendreDirect = async (actif) => {
    const fin = Date.now() + REINIT_ATTENTE_DIRECT_MS;
    while (actif()) {
        if (v11SyncSummary().live) return true;
        if (Date.now() >= fin) return false;
        await new Promise(r => setTimeout(r, 200));
    }
    return false;
};

// Effacement : rien n'est touché tant que le mot de passe, la sauvegarde et les compteurs
// n'ont pas réussi, et l'app doit être à jour avec le serveur (sinon des fiches y resteraient)
const reinitialiser = async (bouton) => {
    const choix = reinitChoix();
    const champ = document.getElementById('reinitMotDePasse');
    const session = _appSessionGen;
    const avant = JSON.parse(JSON.stringify(reinitTables()));
    if (!choix.size || Object.keys(reinitObstacles(choix, reinitTables())).length) return;
    reinitErreur('');
    if (!champ.value) { reinitErreur('Veuillez saisir le mot de passe.'); champ.focus(); return; }
    if (!v11SyncSummary().live) { reinitErreur('La synchronisation doit être « En direct » et sans opération en attente.'); return; }
    const sauvegarder = document.getElementById('reinitSauvegarde').checked;
    const restaurer = setBusy(bouton, 'Vérification…');
    const actif = () => session === _appSessionGen && document.getElementById('reinitForm') && document.getElementById('modalOverlay').classList.contains('active');
    try {
        try {
            await window.firebaseAuth.verifierMotDePasse(champ.value);
        } catch (e) {
            console.error('[remise à zéro] mot de passe', e?.code);
            if (actif()) { reinitErreur(messageErreurAuth(e?.code)); champ.value = ''; champ.focus(); }
            return;
        }
        if (!actif()) return;
        if (sauvegarder && !await enregistrerSauvegarde()) {
            reinitErreur('Rien n’a été effacé : la sauvegarde n’a pas été enregistrée.');
            return;
        }
        if (!actif()) return;
        if (!await reinitAttendreDirect(actif)) {
            if (actif()) reinitErreur('Rien n’a été effacé : la synchronisation n’est pas revenue «\u00a0En direct\u00a0». Réessayez dans un instant.');
            return;
        }
        // Seules les parties à effacer comptent : ce qui change ailleurs est conservé tel quel
        const tables = reinitTables();
        const changees = Object.entries(REINIT_PARTIES)
            .filter(([cle, p]) => choix.has(cle) && p.tables.some(t => !reinitMemesFiches(avant[t], tables[t])))
            .map(([, p]) => p.titre);
        if (changees.length || Object.keys(reinitObstacles(choix, tables)).length) {
            majReinitialisation();
            reinitErreur(`Rien n’a été effacé : des données viennent de changer${changees.length ? ` (${changees.join(', ')})` : ''}. Vérifiez et recommencez.`);
            return;
        }
        const apres = reinitApres(choix, tables);
        try {
            await reinitCompteurs(choix, reinitNumeros(apres));
        } catch (e) {
            console.error('[remise à zéro] compteurs', e);
            if (actif()) reinitErreur('Rien n’a été effacé : les numéros n’ont pas pu être remis à zéro. Réessayez.');
            return;
        }
        if (session !== _appSessionGen) return;
        const changements = Object.fromEntries([...ALL_TABLES.filter(t => t !== 'compta_exercices'), 'compta_exercices']
            .filter(t => tables[t].length && JSON.stringify(apres[t]) !== JSON.stringify(tables[t])).map(t => [t, apres[t]]));
        if (!DB.setMany(changements)) return;
        if (choix.has('inventaire')) DB.setFilter('inventaire_comptage', '');
        if (choix.has('compta')) DB.setFilter('compta_annee', '');
        modal.hide();
        showToast(`Remis à zéro : ${[...choix].map(reinitTitre).join(', ')}`);
        renderCurrentView();
    } finally {
        restaurer();
        if (actif()) majReinitialisation();
    }
};

const parametresCarteDanger = () => `
            <div class="settings-card settings-card--danger" style="grid-column: 1 / -1;">
                <div class="settings-card-header">
                    <h3>Zone dangereuse</h3>
                    <button type="button" class="btn btn-sm btn-ghost btn-ghost-danger" data-click="reinit-ouvrir">Remettre à zéro…</button>
                </div>
            </div>`;

CLICK_HANDLERS['reinit-ouvrir'] = () => showReinitialisationModal();
CLICK_HANDLERS['reinitialiser'] = (el) => reinitialiser(el);
CHANGE_HANDLERS['reinit-choix'] = () => majReinitialisation();
CHANGE_HANDLERS['reinit-tout'] = (el) => {
    document.querySelectorAll('#reinitForm [name="partie"]').forEach(c => { if (!c.disabled) c.checked = el.checked; });
    majReinitialisation();
};
