// =============================================================================
// Inventaire comptable : import et export du classeur Excel de l'utilisateur
// (consommables à gauche, immobilisés à droite).
// =============================================================================

// --- Inventaire comptable : import et export Excel (v14.7) ---
// Même disposition que le classeur de l'utilisateur : à gauche les
// consommables (Nom, Quantité, Prix, unité, n° de pièce, année, Total CHF), à
// droite les immobilisés (même colonnes). L'import ajoute les articles absents ;
// un nom déjà présent n'est modifié que si « Remplacer l'ancien inventaire » est
// coché (v15.3) : il prend alors les valeurs du fichier, et les articles absents du
// fichier sont supprimés, ou renommés quand ils correspondent à une ligne du fichier
// (« Sucre » → « Paquet de sucre 1kg », v15.4), recettes comprises.
let inventaireImport = null;
// Minuscules sans accents, espaces gardés (normalizeName les retire)
const invNormTexte = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

const invImportNombre = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v ?? '').trim().replace(/\.-$/, '').replace(/[’'\s]/g, '').replace(',', '.');
    if (s === '' || !/^-?\d*\.?\d+$/.test(s)) return null;
    return Number(s);
};
// « 1549,37 / 2304 », « 21.- / 10 », 5.8 → prix unitaire ; « set », « - » → null
const invImportPrix = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
    const parts = String(v ?? '').split('/');
    if (parts.length > 2) return null;
    const montant = invImportNombre(parts[0]);
    const diviseur = parts.length === 2 ? invImportNombre(parts[1]) : 1;
    if (montant == null || montant < 0 || !diviseur || diviseur <= 0) return null;
    return montant / diviseur;
};
// Unité lue dans le fichier ; null si la case est vide ou inconnue
const invImportUniteLue = (v) => {
    const s = invNormTexte(v);
    if (!s) return null;
    if (/^(pce|pces|piece|pieces|pc|pcs)$/.test(s)) return 'pcs';
    if (/^\d+\s*(pce|pces|pc|pcs)$/.test(s)) return 'paquet';
    if (s === 'gr') return 'g';
    const u = normalizeUnit(s);
    return CANONICAL_UNITS.find(c => normalizeName(c) === normalizeName(u)) || null;
};
const invImportUnite = (v) => invImportUniteLue(v) || 'pcs';
const invImportType = (nom, immobilise) => {
    if (immobilise) return 'equipement';
    const n = invNormTexte(nom);
    if (/eponge|savon|detergent|anti ?-?calc|degraissant|desinfectant|vaisselle|brilsec|poubelle|sacco|rouleaux? papier|charlotte|gant|brosse|demineralis|panosse|lave/.test(n)) return 'entretien';
    if (/^(bouteille|bouchon|etiquette|carton|caisse|sac papier|sachet|couvercle|capsule)|etiquette/.test(n)) return 'emballage';
    if (/carnet|carte de visite|calibration|gobelet|papier|stylo|enveloppe/.test(n)) return 'fourniture';
    return 'ingredient';
};
const analyserInventaireExcel = (wb) => {
    const lignes = [];
    wb.SheetNames.forEach(nomFeuille => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[nomFeuille], { header: 1, raw: true, defval: null });
        rows.forEach((row, r) => {
            row.forEach((cell, c) => {
                if (invNormTexte(cell) !== 'nom') return;
                if (!/^quanti/.test(invNormTexte(row[c + 1]))) return;
                // Titre du bloc au-dessus de l'en-tête : « immobilisés » → équipement
                const titre = rows.slice(Math.max(0, r - 3), r).map(x => String(x?.[c] ?? '')).join(' ');
                const immobilise = /immobilis/.test(invNormTexte(titre));
                for (let i = r + 1; i < rows.length; i++) {
                    const x = rows[i] || [];
                    const nom = String(x[c] ?? '').replace(/\s+/g, ' ').trim();
                    if (!nom) continue;
                    if (/^(total|- )/i.test(nom)) continue;
                    const quantite = invImportNombre(x[c + 1]);
                    const unite = invImportUnite(x[c + 3]);
                    const type = invImportType(nom, immobilise);
                    lignes.push({
                        cle: `${nomFeuille}|${i}|${c}`,
                        nom,
                        quantite: quantite != null && quantite >= 0 ? quantite : 0,
                        prix: invImportPrix(x[c + 2]),
                        unite,
                        uniteSource: String(x[c + 3] ?? '').trim(),
                        refPiece: x[c + 4] == null || x[c + 4] === '-' ? '' : String(x[c + 4]).trim(),
                        refAnnee: x[c + 5] == null || x[c + 5] === '-' ? '' : String(x[c + 5]).trim(),
                        type,
                        immobilise
                    });
                }
            });
        });
    });
    return lignes;
};

const choisirFichierExcel = (id, change) => {
    let input = document.getElementById(id);
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = id;
        input.accept = '.xlsx,.xlsm,.xls,.ods';
        input.hidden = true;
        input.setAttribute('data-change', change);
        document.body.appendChild(input);
    }
    input.click();
};
const ouvrirImportInventaire = () => choisirFichierExcel('inventaireImportFile', 'inventaire-import-fichier');

const lireInventaireExcel = async (input) => {
    const fichier = input.files?.[0];
    input.value = '';
    if (!fichier) return;
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    let lignes;
    try {
        lignes = analyserInventaireExcel(XLSX.read(await fichier.arrayBuffer(), { type: 'array' }));
    } catch (e) {
        console.error('Import de l’inventaire :', e);
        showToast('Fichier illisible', 'error');
        return;
    }
    if (!lignes.length) {
        showToast('Aucune colonne Nom et Quantité dans ce fichier', 'error');
        return;
    }
    inventaireImport = { fichier: fichier.name, lignes };
    showInventaireImportModal();
};

// L'export écrit une ligne « Sucre (lot S-24) » par lot qui a son propre prix : à la
// relecture, ces lignes reviennent dans leur article, avec la quantité de chaque lot.
const invImportRegrouperLots = (lignes, items) => {
    const lotsLus = new Map();
    const pris = new Set();
    const autres = [];
    lignes.forEach(l => {
        const m = /^(.+) \(lot (.+)\)$/.exec(l.nom);
        const item = m && !findInventaireItemByName(items, l.nom) && findInventaireItemByName(items, m[1]);
        const lot = item && invLotsEnStock(item).find(x => String(x.numLot).trim() === m[2].trim() && !pris.has(x));
        const quantite = lot ? convertQuantity(l.quantite, l.unite, item.unite) : null;
        if (quantite === null) {
            autres.push({ ...l });
            return;
        }
        pris.add(lot);
        const e = lotsLus.get(item.id) || { item, ligne: l, lots: [] };
        e.lots.push({ cle: invCleLot(lot), quantite: arrondiInv(quantite) });
        lotsLus.set(item.id, e);
    });
    lotsLus.forEach(({ item, ligne, lots }) => {
        const unite = displayUnit(item.unite);
        const surLots = lots.reduce((s, l) => s + l.quantite, 0);
        const reste = autres.find(l => normalizeName(l.nom) === normalizeName(item.nom));
        const quantite = reste ? convertQuantity(reste.quantite, reste.unite, unite) : 0;
        if (quantite === null) return;
        const prix = reste?.prix == null ? null : reste.prix * convertQuantity(1, unite, reste.unite);
        const groupe = { ...(reste || ligne), nom: item.nom, quantite: arrondiInv(quantite + surLots), prix, unite, uniteSource: unite, lots };
        if (reste) Object.assign(reste, groupe);
        else autres.push(groupe);
    });
    return autres;
};

// Mots utiles d'un nom d'article, pour rapprocher « Hibiscus » et « Infusion hibiscus »
const INV_MOTS_VIDES = new Set(['de', 'des', 'du', 'la', 'le', 'les', 'd', 'l', 'a', 'au', 'en', 'infusion', 'paquet', 'vide', 'kg']);
const invImportMots = (nom) => [...new Set(invNormTexte(nom).replace(/\d+\s*(kg|g|gr)\b/g, ' ').split(/[^a-z0-9]+/)
    .map(m => m.replace(/s$/, '')).filter(m => m && !INV_MOTS_VIDES.has(m)))];

// Ligne du fichier qui ressemble le plus à un article absent : même type, unités
// convertibles, tous les mots de l'un dans l'autre, le moins de mots en plus
const invImportSuggestion = (item, libres) => {
    const mots = invImportMots(item.nom);
    if (!mots.length || isWaterIngredient(item.nom)) return null;
    const notes = libres.filter(l => l.type === invTypeArticle(item) && areUnitsCompatible(l.unite, item.unite)).map(l => {
        const autres = invImportMots(l.nom);
        const [court, long] = mots.length <= autres.length ? [mots, autres] : [autres, mots];
        return { l, ecart: court.length && court.every(m => long.includes(m)) ? long.length - court.length : Infinity };
    }).filter(x => x.ecart <= 1).sort((x, y) => x.ecart - y.ecart);
    return notes.length && notes[0].ecart !== notes[1]?.ecart ? notes[0].l : null;
};

// Lignes du fichier face à l'inventaire actuel, et articles que le fichier ne contient pas
// (« Remplacer » les relie à une ligne : choix.liens, id de l'article → clé de la ligne)
const comparerImportInventaire = (imp, items) => {
    const vus = new Set();
    const trouves = new Set();
    const lignes = invImportRegrouperLots(imp.lignes, items).map(l => {
        const doublon = vus.has(normalizeName(l.nom));
        vus.add(normalizeName(l.nom));
        return { ...l, deja: null, doublon };
    });
    const rattacher = (l, item) => {
        trouves.add(item.id);
        l.deja = item;
        // Unité vide ou inconnue dans le fichier : celle de l'article
        if (!invImportUniteLue(l.uniteSource)) l.unite = displayUnit(item.unite);
    };
    // Même nom, puis nom équivalent (« Bouteilles vides 50cl » et « Bouteilles 50cl »)
    [normalizeName, cleArticleInventaire].forEach(cle => lignes.forEach(l => {
        const item = l.deja || l.doublon ? null : items.find(i => !trouves.has(i.id) && cle(i.nom) === cle(l.nom));
        if (item) rattacher(l, item);
    }));
    const absents = items.filter(i => !trouves.has(i.id));
    const liens = new Map();
    const libres = lignes.filter(l => !l.deja && !l.doublon);
    if (imp.choix.remplacer) {
        const relier = (item, l) => {
            if (!l || l.deja) return;
            liens.set(item.id, l.cle);
            rattacher(l, item);
        };
        // Les choix de la fenêtre d'abord, puis les rapprochements proposés
        absents.forEach(i => { if (imp.choix.liens[i.id]) relier(i, libres.find(l => l.cle === imp.choix.liens[i.id])); });
        absents.forEach(i => { if (imp.choix.liens[i.id] === undefined) relier(i, invImportSuggestion(i, libres.filter(l => !l.deja))); });
    }
    return { lignes, absents, liens, libres };
};

// Un fichier sans bloc d'immobilisés ne dit rien de l'équipement (et inversement) :
// ces articles ne sont pas cochés d'avance pour la suppression
const invImportAbsentCoche = (imp, item) =>
    imp.choix.absents[item.id] ?? (!isWaterIngredient(item.nom) && imp.lignes.some(l => !!l.immobilise === (item.categorie === 'equipement')));
const invImportLigneBloquee = (imp, l) => l.doublon || (!!l.deja && !imp.choix.remplacer);
const invImportLigneCochee = (imp, l) => !invImportLigneBloquee(imp, l) && (imp.choix.lignes[l.cle] ?? true);
// Un ingrédient qui a des lots en stock garde son type, comme dans sa fiche
const invImportTypeFige = (l) => !!l.deja && isLotSuiviArticle(l.deja) && invLotsEnStock(l.deja).length > 0;
const invImportTypeChoisi = (imp, l) => invImportTypeFige(l) ? 'ingredient'
    : imp.choix.types[l.cle] || (l.deja ? invTypeArticle(l.deja) : l.type);

// Choix de la fenêtre gardés dans inventaireImport : elle est redessinée quand on
// coche « Remplacer » ou qu'on annule la confirmation
const lireChoixImportInventaire = () => {
    const imp = inventaireImport;
    const form = document.getElementById('invImportForm');
    if (!imp || !form) return false;
    imp.choix.quantites = !!document.getElementById('invImportQte')?.checked;
    imp.choix.remplacer = !!document.getElementById('invImportRemplacer')?.checked;
    form.querySelectorAll('input[name="importer"]').forEach(el => { if (!el.disabled) imp.choix.lignes[el.value] = !!el.checked; });
    form.querySelectorAll('input[name="supprimer"]').forEach(el => { if (!el.disabled) imp.choix.absents[el.value] = !!el.checked; });
    // Une ligne choisie pour un article est retirée à celui qui l'avait
    form.querySelectorAll('select[data-article]').forEach(el => {
        const id = el.dataset.article;
        if (el.value === el.dataset.avant) return;
        if (el.value) Object.keys(imp.choix.liens).forEach(k => { if (imp.choix.liens[k] === el.value) imp.choix.liens[k] = ''; });
        imp.choix.liens[id] = el.value;
    });
    form.querySelectorAll('select[name]').forEach(el => { if (!el.disabled) imp.choix.types[el.name.slice('type-'.length)] = el.value; });
    return true;
};

const basculerRemplacementInventaire = () => {
    if (lireChoixImportInventaire()) showInventaireImportModal();
};

const invImportLigneHtml = (imp, l) => {
    const bloque = invImportLigneBloquee(imp, l);
    const cle = escapeHtml(l.cle);
    const type = invImportTypeChoisi(imp, l);
    const note = l.doublon ? 'en double dans le fichier'
        : !l.deja ? ''
        : imp.choix.remplacer ? `remplace ${normalizeName(l.deja.nom) === normalizeName(l.nom) ? '' : `${invMajuscule(l.deja.nom)} · `}${invFmtQtePrecis(invStockDepart(l.deja), l.deja.unite)}` : 'déjà dans l’inventaire';
    return `<tr class="${bloque ? 'is-muted' : ''}">
        <td><input type="checkbox" name="importer" value="${cle}" ${bloque ? 'disabled' : invImportLigneCochee(imp, l) ? 'checked' : ''} aria-label="${escapeHtml(`Importer ${l.nom}`)}"></td>
        <td>${escapeHtml(invMajuscule(l.nom))}${note ? ` <span class="text-muted">${escapeHtml(note)}</span>` : ''}</td>
        <td class="text-right">${escapeHtml(invFmtQtePrecis(l.quantite, l.unite))}${l.uniteSource && invImportUnite(l.uniteSource) === 'paquet' && !/^pa/i.test(l.uniteSource) ? ` <span class="text-muted">(${escapeHtml(l.uniteSource)})</span>` : ''}</td>
        <td class="text-right">${l.prix == null ? '—' : escapeHtml(formatChfUnitaire(arrondiInv(l.prix)))}</td>
        <td><select name="type-${cle}" aria-label="${escapeHtml(`Type de ${l.nom}`)}" ${bloque || invImportTypeFige(l) ? 'disabled' : ''}>${Object.entries(INV_TYPES).map(([k, d]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${escapeHtml(d.titre)}</option>`).join('')}</select></td>
    </tr>`;
};

// Articles de l'inventaire actuel que le fichier ne contient pas : cochés, ils sont supprimés
const invImportAbsentsHtml = (imp, { absents, liens, libres }) => {
    if (!imp.choix.remplacer || !absents.length) return '';
    const enProduction = new Set([
        ...(DB.get('recettes') || []).flatMap(r => (r.ingredients || []).map(i => cleArticleInventaire(i.nom))),
        ...CONTAINER_CONSOMMABLES.map(c => cleArticleInventaire(c.nom))
    ]);
    const parNom = libres.slice().sort(invParNom);
    return `
        <h3 class="inv-import-titre">Absents du fichier</h3>
        <div class="table-container inv-import-table inv-import-absents">
            <table class="table">
                <thead><tr><th scope="col">Supprimer</th><th scope="col">Article</th><th scope="col" class="text-right">Stock</th><th scope="col">Nouveau nom</th></tr></thead>
                <tbody>
                    ${absents.slice().sort(invParNom).map(i => `<tr>
                        <td><input type="checkbox" name="supprimer" value="${escapeHtml(i.id)}" ${liens.has(i.id) ? 'disabled' : invImportAbsentCoche(imp, i) ? 'checked' : ''} aria-label="${escapeHtml(`Supprimer ${i.nom}`)}"></td>
                        <td>${escapeHtml(invMajuscule(i.nom))}${enProduction.has(cleArticleInventaire(i.nom)) && !liens.has(i.id) ? ' <span class="inv-import-alerte">utilisé en production</span>' : ''}</td>
                        <td class="text-right">${escapeHtml(invFmtQtePrecis(invStockDepart(i), i.unite))}</td>
                        <td><select data-article="${escapeHtml(i.id)}" data-avant="${escapeHtml(liens.get(i.id) || '')}" data-change="inventaire-import-remplacer" aria-label="${escapeHtml(`Nouveau nom de ${i.nom}`)}"><option value="">Sans nouveau nom</option>${parNom.map(l => `<option value="${escapeHtml(l.cle)}"${liens.get(i.id) === l.cle ? ' selected' : ''}>${escapeHtml(invMajuscule(l.nom))}</option>`).join('')}</select></td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
};

const showInventaireImportModal = () => {
    const imp = inventaireImport;
    if (!imp) return;
    imp.choix ||= { quantites: true, remplacer: false, lignes: {}, absents: {}, types: {}, liens: {} };
    const items = DB.get('inventaire') || [];
    const comparaison = comparerImportInventaire(imp, items);
    const { lignes } = comparaison;
    const nouvelles = lignes.filter(l => !l.deja && !l.doublon).length;
    const { remplacer, quantites } = imp.choix;
    modal.show(`Importer · ${imp.fichier}`, `
        <form id="invImportForm">
            ${items.length ? `<label class="checkbox-label inv-import-option"><input type="checkbox" id="invImportRemplacer" data-change="inventaire-import-remplacer" ${remplacer ? 'checked' : ''}> Remplacer l’ancien inventaire</label>` : ''}
            <label class="checkbox-label inv-import-option"><input type="checkbox" id="invImportQte" ${quantites ? 'checked' : ''}> Reprendre les quantités du fichier</label>
            <div class="table-container inv-import-table">
                <table class="table">
                    <thead><tr><th scope="col" aria-label="Importer"></th><th scope="col">Article</th><th scope="col" class="text-right">Quantité</th><th scope="col" class="text-right">Prix</th><th scope="col">Type</th></tr></thead>
                    <tbody>
                        ${lignes.map(l => invImportLigneHtml(imp, l)).join('')}
                    </tbody>
                </table>
            </div>
            ${invImportAbsentsHtml(imp, comparaison)}
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="inventaire-import-save">${remplacer ? 'Remplacer l’inventaire' : `Importer ${nouvelles} article${nouvelles > 1 ? 's' : ''}`}</button>
    `, 'large');
};

const invImportArticle = (l, type, avecQte) => {
    const equipement = type === 'equipement';
    return {
        id: generateId(),
        categorie: equipement ? 'equipement' : 'consommable',
        ...(equipement ? {} : { type }),
        nom: invMajuscule(l.nom).slice(0, 80),
        quantite: avecQte ? arrondiInv(l.quantite) : 0,
        unite: l.unite,
        seuilAlerte: 0,
        ...(l.prix != null ? { prixAchat: { montant: Math.round(l.prix * 1e6) / 1e6, unite: l.unite } } : {}),
        ...(l.refPiece ? { refPiece: l.refPiece.slice(0, 40) } : {}),
        ...(l.refAnnee ? { refAnnee: l.refAnnee.slice(0, 12) } : {})
    };
};

// Quantité du fichier sur un article gardé. Les lots écrits dans le fichier prennent
// leur quantité ; pour le reste, une baisse puise dans les autres lots dans l'ordre
// d'utilisation et une hausse va au stock sans n° de lot (règle des ajustements).
const invImportStock = (item, quantite, lotsLus = []) => {
    const lots = invLotsEnStock(item);
    if (isLotSuiviArticle(item) && lots.length) {
        const lus = new Map(lotsLus.map(l => [l.cle, l.quantite]));
        const listes = lots.filter(l => lus.has(invCleLot(l)));
        const autres = lots.filter(l => !lus.has(invCleLot(l)));
        const avant = Math.max(0, arrondiInv(invStockDepart(item) - listes.reduce((s, l) => s + Number(l.quantite), 0)));
        const apres = Math.max(0, arrondiInv(quantite - lotsLus.reduce((s, l) => s + l.quantite, 0)));
        if (apres < avant) consommerLotsIngredient({ ...item, quantite: avant, lots: autres }, avant - apres, true);
        listes.forEach(l => { l.quantite = lus.get(invCleLot(l)); });
    }
    item.quantite = arrondiInv(quantite);
};

// Article déjà présent, repris du fichier : son nom devient celui du fichier, sa fiche reste (seuil, site d'achat, lots,
// productions qui le citent), ses quantité, prix, type et pièce sont ceux du fichier.
const invImportRemplacer = (item, l, type, avecQte) => {
    const source = displayUnit(l.unite);
    if (convertQuantity(1, source, item.unite) === null) {
        // Unités sans conversion (kg → sachet) : l'article repart dans l'unité du fichier
        item.unite = source;
        item.quantite = 0;
        item.seuilAlerte = 0;
        delete item.lots;
        delete item.prixAchat;
    }
    const unite = displayUnit(item.unite);
    item.nom = invMajuscule(l.nom).slice(0, 80);
    item.categorie = type === 'equipement' ? 'equipement' : 'consommable';
    if (type === 'equipement') delete item.type;
    else item.type = type;
    if (avecQte) invImportStock(item, convertQuantity(l.quantite, source, unite), l.lots);
    if (l.prix != null) item.prixAchat = { montant: Math.round(l.prix * convertQuantity(1, unite, source) * 1e6) / 1e6, unite };
    if (l.refPiece || l.refAnnee) {
        const ref = invRefComptable(item, DB.get('compta_ecritures') || []);
        if (ref.piece !== l.refPiece || ref.annee !== l.refAnnee) {
            delete item.ecritureId;
            item.refPiece = l.refPiece.slice(0, 40);
            item.refAnnee = l.refAnnee.slice(0, 12);
        }
    }
};

const invImportBilan = ({ ajoutes, remplaces, supprimes }) => [
    [supprimes, 'supprimé'], [remplaces, 'remplacé'], [ajoutes, 'ajouté']
].filter(([n]) => n).map(([n, mot], i) => `${i ? n : invNombreArticles(n)} ${mot}${n > 1 ? 's' : ''}`).join(', ');

const saveInventaireImport = async () => {
    if (!lireChoixImportInventaire()) return;
    const session = _appSessionGen;
    const imp = inventaireImport;
    const { remplacer, quantites } = imp.choix;
    let aSupprimer = new Set();
    if (remplacer) {
        const { lignes, absents, liens } = comparerImportInventaire(imp, DB.get('inventaire') || []);
        const choisies = lignes.filter(l => invImportLigneCochee(imp, l));
        aSupprimer = new Set(absents.filter(i => !liens.has(i.id) && invImportAbsentCoche(imp, i)).map(i => i.id));
        const remplaces = choisies.filter(l => l.deja).length;
        if (remplaces || aSupprimer.size) {
            const bilan = invImportBilan({ ajoutes: choisies.length - remplaces, remplaces, supprimes: aSupprimer.size });
            const ok = await confirmDialog(`Remplacer l’inventaire ? ${bilan}.`, { danger: true, confirmLabel: 'Remplacer', sauvegarde: true });
            if (session !== _appSessionGen) return;
            if (!ok) {
                showInventaireImportModal();
                return;
            }
        }
    }

    // Relecture après l'attente : l'inventaire a pu changer sur un autre appareil
    const items = DB.get('inventaire') || [];
    const { lignes } = comparerImportInventaire(imp, items);
    const nb = { ajoutes: 0, remplaces: 0, supprimes: 0 };
    const renommes = new Map();
    lignes.filter(l => invImportLigneCochee(imp, l)).forEach(l => {
        const type = invImportTypeChoisi(imp, l);
        if (l.deja) {
            const avant = normalizeName(l.deja.nom);
            invImportRemplacer(l.deja, l, type, quantites);
            if (normalizeName(l.deja.nom) !== avant) renommes.set(avant, l.deja.nom);
            aSupprimer.delete(l.deja.id);
            nb.remplaces += 1;
        } else {
            items.push(invImportArticle(l, type, quantites));
            nb.ajoutes += 1;
        }
    });
    // Retirés sur place : DB.set garde ainsi les articles ajoutés entre-temps ailleurs
    for (let i = items.length - 1; i >= 0; i--) {
        if (!aSupprimer.has(items[i].id)) continue;
        items.splice(i, 1);
        nb.supprimes += 1;
    }
    if (!nb.ajoutes && !nb.remplaces && !nb.supprimes) {
        showToast('Aucun article à importer', 'warning');
        return;
    }
    const recettes = DB.get('recettes') || [];
    const changements = renommerDansRecettes(recettes, renommes) ? { inventaire: items, recettes } : { inventaire: items };
    if (!DB.setMany(changements, remplacer ? 'remplacement d’inventaire' : 'import d’inventaire')) return;
    if (remplacer) localStorage.setItem('thecol_migr_contenants', '1');
    inventaireImport = null;
    modal.hide();
    showToast(remplacer ? `Inventaire remplacé · ${invImportBilan(nb)}`
        : `${nb.ajoutes} article${nb.ajoutes > 1 ? 's importés' : ' importé'}`);
    renderCurrentView();
};

// Export « Inventaire comptable » : valeur = quantité × prix d'achat de référence
// (prix du lot pour les lots d'ingrédients qui en ont un)
const exporterInventaireComptable = async () => {
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    const items = DB.get('inventaire') || [];
    const parNom = (a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr');
    const ordre = Object.keys(INV_TYPES);
    const tri = (a, b) => ordre.indexOf(invTypeArticle(a)) - ordre.indexOf(invTypeArticle(b)) || parNom(a, b);
    const consommables = items.filter(i => i.categorie !== 'equipement').sort(tri);
    const immobilises = items.filter(i => i.categorie === 'equipement').sort(parNom);
    const date = new Date().toLocaleDateString('fr-CH');
    const ecrituresCompta = DB.get('compta_ecritures') || [];
    const ws = {};
    const set = (r, c, v) => {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (v && typeof v === 'object' && 'f' in v) ws[ref] = { t: 'n', f: v.f };
        else if (typeof v === 'number') ws[ref] = { t: 'n', v };
        else if (v != null && v !== '') ws[ref] = { t: 's', v: String(v) };
    };
    const lignesArticle = (article) => {
        const ref = invRefComptable(article, ecrituresCompta);
        const item = { ...article, nom: invMajuscule(article.nom), refPiece: ref.piece, refAnnee: ref.annee };
        const unite = displayUnit(item.unite || '');
        const stock = Math.max(0, Number(item.quantite) || 0);
        const prixArticle = prixAchatDansUnite(item, unite);
        // Lots d'ingrédients à prix propre : une ligne par prix
        const lots = isLotSuiviArticle(item) ? invLotsEnStock(item).filter(l => estMontantConnu(prixAchatDansUnite(item, unite, l)) && l.prixAchat) : [];
        if (!lots.length) return [{ nom: item.nom, quantite: stock, prix: prixArticle, unite, piece: item.refPiece, annee: item.refAnnee }];
        const surLots = lots.reduce((s, l) => s + Number(l.quantite), 0);
        const reste = arrondiInv(stock - surLots);
        return [
            ...lots.map(l => ({ nom: `${item.nom} (lot ${l.numLot})`, quantite: Number(l.quantite), prix: prixAchatDansUnite(item, unite, l), unite, piece: item.refPiece, annee: item.refAnnee })),
            ...(reste > 0 ? [{ nom: item.nom, quantite: reste, prix: prixArticle, unite, piece: item.refPiece, annee: item.refAnnee }] : [])
        ];
    };
    const bloc = (c0, titre, articles, libelleTotal) => {
        set(0, c0, titre);
        set(1, c0 + 4, 'Référence comptable');
        ['Nom', 'Quantité', 'Prix', 'unité', 'numéro de pièce', 'année', 'Total CHF'].forEach((h, k) => set(2, c0 + k, h));
        const col = (k) => XLSX.utils.encode_col(c0 + k);
        let r = 3;
        articles.flatMap(lignesArticle).forEach(l => {
            set(r, c0, l.nom);
            set(r, c0 + 1, arrondiInv(l.quantite));
            if (estMontantConnu(l.prix)) set(r, c0 + 2, Math.round(l.prix * 1e6) / 1e6);
            set(r, c0 + 3, l.unite === 'pcs' ? 'pce' : l.unite);
            const piece = invImportNombre(l.piece);
            set(r, c0 + 4, piece != null && String(piece) === String(l.piece) ? piece : l.piece);
            const annee = invImportNombre(l.annee);
            set(r, c0 + 5, annee != null && String(annee) === String(l.annee) ? annee : l.annee);
            set(r, c0 + 6, { f: `IF(${col(2)}${r + 1}="","",${col(1)}${r + 1}*${col(2)}${r + 1})` });
            r += 1;
        });
        set(r, c0 + 5, libelleTotal);
        set(r, c0 + 6, { f: `SUM(${col(6)}4:${col(6)}${Math.max(4, r)})` });
        return r;
    };
    const fin = Math.max(
        bloc(0, `Inventaire des consommables au ${date}`, consommables, 'Total stock'),
        bloc(10, `Évaluation de valeur des immobilisés au ${date}`, immobilises, 'Total matériel')
    );
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: fin, c: 16 } });
    ws['!cols'] = [34, 10, 10, 10, 14, 8, 12, 3, 3, 3, 34, 10, 10, 10, 14, 8, 12].map(wch => ({ wch }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventaire');
    if (await exporterClasseurExcel(wb, `inventaire_comptable_${getLocalDateISOString()}.xlsx`)) showToast('Inventaire comptable exporté');
};
