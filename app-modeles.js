// =============================================================================
// Modèles Excel (v15.5) — bulletin de livraison, facture et comptabilité. Ils sont
// rangés dans Firestore, derrière le mot de passe, et non dans les fichiers du site.
// Importés une fois dans Paramètres, ils servent à tous les appareils ; chaque
// appareil en garde une copie (IndexedDB) pour exporter sans réseau, effacée à la
// déconnexion. Chargé avant app-bl-export.js.
// =============================================================================

// `feuilles` reconnaît le modèle à l'import ; `rempli` refuse un document déjà rempli,
// dont les données repartiraient dans chaque export.
const MODELES = {
    bl: {
        nom: 'Bulletin de livraison',
        feuilles: ['Bulletin de livraison'],
        parties: () => ['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml']
    },
    facture: {
        nom: 'Facture',
        feuilles: ['Facture'],
        parties: () => ['xl/worksheets/sheet1.xml', 'xl/styles.xml'],
        rempli: (zip) => factureModeleRempli(zip)
    },
    compta: {
        nom: 'Comptabilité',
        feuilles: ['Donnée de base', 'Plan de Compte', 'Bilan d\'ouverture', 'Journal', 'Bilan Final',
            'Compte de résultat', 'Bulletin de paye', 'Créance-client', 'Dette fournisseurr'],
        parties: () => Object.values(COMPTA_XLSX.feuilles),
        rempli: (zip) => comptaModeleRempli(zip)
    }
};
const MODELES_BASE = 'thecol-modeles';
const MODELE_TAILLE_MAX = 700 * 1024;   // un document Firestore contient au plus 1 Mio

// Modèles lus pendant la session : { contenu (base64), importeLe } ; `etats` pour la carte des Paramètres
const Modeles = { session: -1, lus: new Map(), etats: {} };
const modelesSession = () => {
    if (Modeles.session !== _appSessionGen) {
        Modeles.session = _appSessionGen;
        Modeles.lus = new Map();
        Modeles.etats = {};
    }
    return Modeles;
};

// Les règles Firestore publiées autorisent déjà les identifiants « mouvement-… » de syncMeta
const modeleRef = (cle) => window.firebaseApi.doc(window.firebaseDb, V11.SYNC_META_COLLECTION, `mouvement-modele-${cle}`);

const avecDelaiModele = (promesse, ms) => {
    let minuterie;
    const limite = new Promise((_, reject) => { minuterie = setTimeout(() => reject(new Error('Délai dépassé')), ms); });
    return Promise.race([promesse, limite]).finally(() => clearTimeout(minuterie));
};

// --- Copie de l'appareil ---------------------------------------------------------------

// Base IndexedDB de l'appareil à un seul magasin (modèles, dossier de sauvegarde)
const baseAppareil = (nom, magasin, mode, action) => new Promise((resolve, reject) => {
    const ouverture = indexedDB.open(nom, 1);
    ouverture.onupgradeneeded = () => ouverture.result.createObjectStore(magasin);
    ouverture.onerror = () => reject(ouverture.error);
    ouverture.onsuccess = () => {
        const base = ouverture.result;
        const transaction = base.transaction(magasin, mode);
        const demande = action(transaction.objectStore(magasin));
        transaction.oncomplete = () => { base.close(); resolve(demande.result); };
        transaction.onabort = () => { base.close(); reject(transaction.error); };
    };
});

const copieModeles = (mode, action) => baseAppareil(MODELES_BASE, 'modeles', mode, action);

// La copie n'est qu'un secours : son absence n'empêche jamais un export en ligne
const lireCopieModele = (cle) => copieModeles('readonly', s => s.get(cle)).then(m => m || null, () => null);
const garderCopieModele = (cle, modele) => copieModeles('readwrite', s => s.put(modele, cle))
    .catch(e => console.warn('[modèles] copie de l’appareil :', e));

const oublierModeles = () => new Promise(resolve => {
    Modeles.session = -1;
    try {
        const demande = indexedDB.deleteDatabase(MODELES_BASE);
        demande.onsuccess = demande.onerror = demande.onblocked = () => resolve();
    } catch (_) {
        resolve();   // navigateur sans IndexedDB : rien à effacer
    }
});

// --- Lecture ---------------------------------------------------------------------------

const lireModeleServeur = async (cle) => {
    const donnees = (await window.firebaseApi.getDoc(modeleRef(cle))).data();
    return donnees?.contenu ? { contenu: donnees.contenu, importeLe: v11MajMs(donnees) } : null;
};

// Le serveur d'abord (une lecture par session), la copie de l'appareil s'il ne répond pas
const chargerModele = async (cle) => {
    const { session, lus, etats } = modelesSession();
    if (lus.has(cle)) return lus.get(cle);
    const copie = await lireCopieModele(cle);
    let absent = false;
    if (navigator.onLine && window.firebaseReady) {
        try {
            const modele = await avecDelaiModele(lireModeleServeur(cle), copie ? 3000 : 10000);
            if (modele) {
                if (session === _appSessionGen) {
                    lus.set(cle, modele);
                    etats[cle] = modele;
                    await garderCopieModele(cle, modele);
                }
                return modele;
            }
            absent = true;
        } catch (e) {
            console.warn('[modèles] lecture du serveur :', e);
        }
    }
    etats[cle] = copie || { absent };
    if (copie) return copie;
    throw new Error(absent
        ? `Modèle « ${MODELES[cle].nom} » à importer dans Paramètres`
        : `Modèle « ${MODELES[cle].nom} » indisponible : vérifiez la connexion`);
};

// Classeur du modèle prêt à remplir, sans le nom des personnes qui l'ont préparé
const ouvrirModele = async (cle) => {
    if (typeof JSZip === 'undefined') throw new Error('Bibliothèque Excel non chargée');
    const { contenu } = await chargerModele(cle);
    const zip = await JSZip.loadAsync(contenu, { base64: true });
    const proprietes = await zip.file('docProps/core.xml')?.async('string');
    if (proprietes) {
        zip.file('docProps/core.xml', proprietes.replace(/(<(dc:creator|cp:lastModifiedBy)>)[^<]*(<\/\2>)/g, '$1ThéCol$3'), { createFolders: false });
    }
    return zip;
};

// Après l'ouverture de l'app : copie des modèles qui manquent à cet appareil
const prechargerModeles = async () => {
    if (typeof indexedDB === 'undefined') return;
    for (const cle of Object.keys(MODELES)) {
        if (!await lireCopieModele(cle)) await chargerModele(cle).catch(() => {});
    }
};

// --- Import et téléchargement (Paramètres) -----------------------------------------------

const analyserModele = async (fichier) => {
    if (fichier.size > MODELE_TAILLE_MAX) throw new Error('fichier trop lourd (700 Ko au maximum)');
    let zip;
    let feuilles;
    try {
        zip = await JSZip.loadAsync(await fichier.arrayBuffer());
        const classeur = new DOMParser().parseFromString(await zip.file('xl/workbook.xml').async('string'), 'text/xml');
        feuilles = Array.from(classeur.getElementsByTagName('sheet'), f => String(f.getAttribute('name')).trim());
    } catch (e) {
        throw new Error('classeur Excel illisible', { cause: e });
    }
    const cle = Object.keys(MODELES).find(c => MODELES[c].feuilles.join('|') === feuilles.join('|'));
    if (!cle || MODELES[cle].parties().some(nom => !zip.file(nom))) throw new Error('ce n’est pas un modèle de bulletin, de facture ou de comptabilité');
    if (await MODELES[cle].rempli?.(zip)) throw new Error('ce fichier contient déjà des données, importez le modèle vide');
    return { cle, contenu: await base64PourExport(fichier) };
};

const importerModeles = async (event) => {
    const fichiers = Array.from(event.target.files || []);
    event.target.value = '';
    if (!fichiers.length) return;
    if (typeof JSZip === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
    if (!navigator.onLine || !window.firebaseReady) { showToast('Connexion nécessaire pour importer un modèle', 'warning'); return; }
    const session = _appSessionGen;
    const nouveaux = new Map();
    for (const fichier of fichiers) {
        try {
            const { cle, contenu } = await analyserModele(fichier);
            nouveaux.set(cle, contenu);
        } catch (e) {
            showToast(`« ${fichier.name} » : ${e.message}`, 'error');
        }
    }
    if (!nouveaux.size) return;
    const cles = [...nouveaux.keys()];
    const existants = await Promise.all(cles.map(cle => chargerModele(cle).then(() => true, () => false)));
    if (session !== _appSessionGen) return;
    const remplaces = cles.filter((_, i) => existants[i]).map(cle => `« ${MODELES[cle].nom} »`);
    if (remplaces.length) {
        const ok = await confirmDialog(`Remplacer ${remplaces.length > 1 ? 'les modèles' : 'le modèle'} ${remplaces.join(', ')} sur tous les appareils ?`,
            { title: 'Modèles Excel', confirmLabel: 'Remplacer' });
        if (!ok || session !== _appSessionGen) return;
    }
    try {
        const lot = window.firebaseApi.writeBatch(window.firebaseDb);
        for (const [cle, contenu] of nouveaux) lot.set(modeleRef(cle), { contenu, updatedAt: v11Maj() });
        await avecDelaiModele(lot.commit(), 30000);
    } catch (e) {
        console.error('Import des modèles :', e);
        if (session === _appSessionGen) showToast('Enregistrement des modèles non confirmé. Vérifiez la connexion et réessayez.', 'error');
        return;
    }
    if (session !== _appSessionGen) return;
    const { lus, etats } = modelesSession();
    for (const [cle, contenu] of nouveaux) {
        const modele = { contenu, importeLe: Date.now() };
        lus.set(cle, modele);
        etats[cle] = modele;
        await garderCopieModele(cle, modele);
    }
    showToast(cles.length > 1 ? `${cles.length} modèles enregistrés` : `Modèle « ${MODELES[cles[0]].nom} » enregistré`);
    afficherListeModeles();
};

const telechargerModele = async (cle) => {
    const session = _appSessionGen;
    try {
        const { contenu } = await chargerModele(cle);
        const octets = Uint8Array.from(atob(contenu), c => c.charCodeAt(0));
        await downloadBlob(new Blob([octets], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
            `Modèle ${MODELES[cle].nom}.xlsx`, session);
    } catch (e) {
        showToast(e.message, 'error');
    }
};

const listeModelesHtml = () => {
    const { etats } = modelesSession();
    return Object.entries(MODELES).map(([cle, { nom }]) => {
        const etat = etats[cle];
        const detail = !etat ? ''
            : etat.contenu ? (etat.importeLe ? `<span class="text-muted">Importé le ${formatDate(etat.importeLe)}</span>` : '')
                : etat.absent ? '<span class="badge badge-warning">À importer</span>' : '<span class="text-muted">Indisponible sans connexion</span>';
        return ligneParametreHtml(`
                            <div class="settings-item-info">
                                <span>${escapeHtml(nom)}</span>
                                ${detail}
                            </div>`, etat?.contenu ? `
                                <button class="btn btn-sm btn-secondary" data-click="modele-telecharger" data-id="${cle}">Télécharger</button>` : '');
    }).join('');
};

const afficherListeModeles = () => {
    const liste = document.getElementById('listeModeles');
    if (liste) liste.innerHTML = listeModelesHtml();
};

// État des modèles affiché dès qu'il est connu, sans retarder la page
const actualiserListeModeles = async () => {
    await Promise.allSettled(Object.keys(MODELES).map(chargerModele));
    afficherListeModeles();
};

const parametresCarteModeles = () => `
            <div class="settings-card" style="grid-column: 1 / -1;">
                <div class="settings-card-header">
                    <h3>Modèles Excel</h3>
                    <input type="file" id="importModelesFile" accept=".xlsx" multiple style="display:none" data-change="modeles-importer">
                    <button class="btn btn-sm btn-primary" data-click="modeles-choisir">Importer</button>
                </div>
                <ul class="settings-list" id="listeModeles">${listeModelesHtml()}</ul>
            </div>`;

CHANGE_HANDLERS['modeles-importer'] = (el, e) => importerModeles(e);
CLICK_HANDLERS['modeles-choisir'] = () => document.getElementById('importModelesFile').click();
CLICK_HANDLERS['modele-telecharger'] = (el) => telechargerModele(el.dataset.id);
