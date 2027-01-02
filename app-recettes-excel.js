// =============================================================================
// Recettes : import et export Excel (v15.6, demande de Philippe). Même classeur dans
// les deux sens : « Recettes » porte une ligne par ingrédient (quantité pour 1 litre)
// et c'est elle qui est relue ; « Calculateur » reprend son classeur « Adaptateur de
// recettes » : « Pour produire : X litres », « Il faut : », en formules.
// =============================================================================

const RECETTES_XLSX = { entetes: ['Arôme', 'Ingrédient', 'Quantité pour 1 litre', 'Unité'], litres: 10, lignesBloc: 10, blocsParRang: 3 };
const RECETTES_COULEURS = ['#5D7B3E', '#C2475A', '#D98E32', '#6A5A9E', '#3F7F93', '#A65A2E', '#8A9A3B', '#B0578D'];
let recettesImport = null;

// --- Lecture du classeur ---
const ouvrirImportRecettes = () => choisirFichierExcel('recettesImportFile', 'recettes-import-fichier');

// Recettes du fichier : [{ nom, ingredients: [{ nom, quantite, unite }], erreur }], ou null
// sans tableau « Arôme, Ingrédient, Quantité, Unité »
const analyserRecettesExcel = (wb) => {
    const recettes = new Map();
    let tableau = false;
    wb.SheetNames.forEach(nomFeuille => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[nomFeuille], { header: 1, raw: true, defval: null, blankrows: true });
        const titres = rows.findIndex(row => ['arome', 'ingredient', 'unite'].every(t => row.some(c => invNormTexte(c) === t)) && row.some(c => /^quantite/.test(invNormTexte(c))));
        if (titres < 0) return;
        tableau = true;
        const colonne = (test) => rows[titres].findIndex(c => test.test(invNormTexte(c)));
        const [cArome, cIngredient, cQuantite, cUnite] = [/^arome$/, /^ingredient$/, /^quantite/, /^unite$/].map(colonne);
        const texte = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
        let arome = '';
        rows.slice(titres + 1).forEach((row) => {
            const nom = texte(row[cIngredient]);
            arome = texte(row[cArome]) || arome;
            const vide = !nom && invNormTexte(row[cQuantite]) === '';
            if (!arome || (vide && !texte(row[cArome]))) return;
            const cle = normalizeName(arome);
            if (!recettes.has(cle)) recettes.set(cle, { cle, nom: arome.slice(0, 80), ingredients: [], erreur: '' });
            if (vide) return;
            const recette = recettes.get(cle);
            const quantite = invImportNombre(row[cQuantite]);
            const unite = invImportUniteLue(row[cUnite]);
            if (!nom) recette.erreur ||= 'ingrédient sans nom';
            else if (quantite == null || quantite <= 0) recette.erreur ||= `quantité à corriger pour ${nom}`;
            else if (!unite) recette.erreur ||= `unité à corriger pour ${nom}`;
            else recette.ingredients.push({ nom: nom.slice(0, 80), quantite: Math.round(quantite * 1e6) / 1e6, unite: displayUnit(unite) });
        });
    });
    return tableau ? [...recettes.values()] : null;
};

const lireRecettesExcel = async (input) => {
    const fichier = input.files?.[0];
    input.value = '';
    if (!fichier) return;
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    const session = _appSessionGen;
    let recettes;
    try {
        recettes = analyserRecettesExcel(XLSX.read(await fichier.arrayBuffer(), { type: 'array' }));
    } catch (e) {
        console.error('Import des recettes :', e);
        showToast('Fichier illisible', 'error');
        return;
    }
    if (session !== _appSessionGen) return;
    if (!recettes?.length) {
        showToast(recettes ? 'Aucune recette dans ce fichier' : 'Aucun tableau Arôme, Ingrédient, Quantité et Unité dans ce fichier', 'error');
        return;
    }
    recettesImport = { fichier: fichier.name, recettes, decoches: new Set(), supprimes: new Set() };
    showRecettesImportModal();
};

// --- Comparaison avec les recettes de l'app ---
const recetteArticles = () => (DB.get('inventaire') || []).filter(i => i.categorie !== 'equipement');

// Ingrédients du fichier aux noms de l'inventaire, face à ceux de la recette actuelle :
// { ingredients, ecarts: [{ texte, absent }] }, sans écart quand rien ne change
const comparerIngredientsRecette = (lus, actuels, arome, articles) => {
    const restants = [...actuels];
    const retirer = (test) => {
        const i = restants.findIndex(test);
        return i < 0 ? null : restants.splice(i, 1)[0];
    };
    const acide = (nom) => arome?.terroirFribourg && estAcideCitrique(nom) ? NOM_ACIDE_TERROIR : nom;
    const qte = (i) => invFmtQtePrecis(i.quantite, i.unite);
    const articleDe = (ing) => isWaterIngredient(ing.nom) ? null : articlePourIngredient(ing, articles);
    // Les noms déjà dans la recette d'abord : ils restent tels quels
    const lignes = lus.map(lu => ({ lu: { ...lu, nom: acide(lu.nom) } }));
    lignes.forEach(l => { l.avant = retirer(a => normalizeName(a.nom) === normalizeName(l.lu.nom)); });
    const ingredients = [];
    const ecarts = [];
    lignes.forEach(({ lu, avant }) => {
        const article = articleDe(lu);
        const nom = avant ? avant.nom : acide(article?.nom || lu.nom);
        avant ||= article && retirer(a => articleDe(a) === article);
        const ing = { ...lu, nom };
        ingredients.push({ ...ing, nom: arome?.terroirFribourg && estAcideCitrique(nom) ? NOM_ACIDE_CITRIQUE : nom });
        const absent = !article && !isWaterIngredient(nom);
        const converti = avant && convertQuantity(ing.quantite, ing.unite, avant.unite);
        if (avant && avant.nom === nom && converti != null && Math.abs(converti - avant.quantite) < 1e-6) return;
        ecarts.push({ texte: avant ? `${avant.nom === nom ? nom : `${avant.nom} → ${nom}`} : ${qte(avant)} → ${qte(ing)}` : `${nom} : ${qte(ing)}`, absent });
    });
    restants.forEach(a => ecarts.push({ texte: `${a.nom} : retiré`, absent: false }));
    return { ingredients, ecarts };
};

// { lignes: [{ cle, nom, arome, ingredients, ecarts, erreur }], absents: [{ arome, raison }] }
const comparerImportRecettes = (imp, aromes, recettes) => {
    const articles = recetteArticles();
    const pris = new Set();
    const exacts = new Map(aromes.map(a => [normalizeName(a.nom), a]));
    const libres = aromes.filter(a => !imp.recettes.some(r => r.cle === normalizeName(a.nom)));
    const lignes = imp.recettes.map(r => {
        const arome = exacts.get(r.cle) || aromeParMots(motsEtiquette(r.nom), libres, true);
        const ligne = { cle: r.cle, nom: arome?.nom || r.nom, nomFichier: r.nom, arome, erreur: r.erreur, ingredients: [], ecarts: [] };
        if (arome && pris.has(arome.id)) ligne.erreur ||= 'deux recettes du fichier pour cet arôme';
        if (arome) pris.add(arome.id);
        if (ligne.erreur || !r.ingredients.length) return ligne;
        const actuelle = arome && recetteAvecAcideTerroir(recetteDeArome(recettes, arome.id), arome);
        return { ...ligne, ...comparerIngredientsRecette(r.ingredients, actuelle?.ingredients || [], arome, articles) };
    });
    const commandes = new Set((DB.get('commandes') || []).flatMap(c => getItems(c).map(i => i.aromeId)));
    const enStock = new Set((DB.get('lots') || []).filter(l => Number(l.quantite) > 0).map(l => normalizeName(l.arome)));
    const absents = aromes.filter(a => !pris.has(a.id)).map(arome => ({
        arome,
        raison: commandes.has(arome.id) ? 'dans des commandes' : enStock.has(normalizeName(arome.nom)) ? 'en stock' : ''
    }));
    return { lignes, absents };
};

const recettesImportables = ({ lignes }) => lignes.filter(l => !l.erreur && l.ecarts.length);
const comparerImportRecettesCourant = () => comparerImportRecettes(recettesImport, DB.get('aromes') || [], DB.get('recettes') || []);

const showRecettesImportModal = () => {
    const imp = recettesImport;
    if (!imp) return;
    const comparaison = comparerImportRecettesCourant();
    const { lignes, absents } = comparaison;
    imp.montre = JSON.stringify(comparaison);
    const importables = recettesImportables(comparaison);
    const ligneHtml = (l) => {
        const actif = importables.includes(l);
        const autreNom = l.arome && normalizeName(l.nomFichier) !== normalizeName(l.nom) ? `« ${l.nomFichier} » dans le fichier` : '';
        const note = l.erreur || autreNom || (!l.ingredients.length ? 'sans recette dans le fichier' : !l.arome ? 'nouveau' : actif ? '' : 'identique');
        return `<li class="recette-import-ligne${actif ? '' : ' is-muted'}">
                <label class="checkbox-label"><input type="checkbox" name="importer" value="${escapeHtml(l.cle)}" ${actif ? (imp.decoches.has(l.cle) ? '' : 'checked') : 'disabled'}>
                <strong>${escapeHtml(l.nom)}</strong>${note ? ` <span class="${l.erreur ? 'inv-import-alerte' : 'text-muted'}">${escapeHtml(note)}</span>` : ''}</label>
                ${actif ? `<ul>${l.ecarts.map(e => `<li>${escapeHtml(e.texte)}${e.absent ? ' <span class="inv-import-alerte">absent de l’inventaire</span>' : ''}</li>`).join('')}</ul>` : ''}
            </li>`;
    };
    // À vérifier d'abord, puis ce qui change, puis le reste
    const rang = (l) => l.erreur ? 0 : importables.includes(l) ? 1 : 2;
    modal.show(`Importer · ${imp.fichier}`, `
        <form id="recettesImportForm">
            <ul class="recette-import">${[...lignes].sort((a, b) => rang(a) - rang(b)).map(ligneHtml).join('')}</ul>
            ${absents.length ? `<h3 class="inv-import-titre">Absents du fichier</h3>
            <ul class="recette-import">${absents.map(({ arome, raison }) => `<li class="recette-import-ligne${raison ? ' is-muted' : ''}">
                <label class="checkbox-label"><input type="checkbox" name="supprimer" value="${escapeHtml(arome.id)}" ${raison ? 'disabled' : imp.supprimes.has(arome.id) ? 'checked' : ''}>
                Supprimer ${escapeHtml(arome.nom)}${raison ? ` <span class="text-muted">${raison}</span>` : ''}</label></li>`).join('')}</ul>` : ''}
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="recettes-import-save">Importer</button>
    `, 'large');
};

const saveRecettesImport = async () => {
    const imp = recettesImport;
    const form = document.getElementById('recettesImportForm');
    if (!imp || !form) return;
    const cases = (nom, cochee) => new Set([...form.querySelectorAll(`[name="${nom}"]:not([disabled])`)].filter(c => c.checked === cochee).map(c => c.value));
    imp.decoches = cases('importer', false);
    imp.supprimes = cases('supprimer', true);
    const choisies = (comparaison) => recettesImportables(comparaison).filter(l => !imp.decoches.has(l.cle));
    const prevues = choisies(comparerImportRecettesCourant());
    if (!prevues.length && !imp.supprimes.size) {
        showToast('Aucune recette à importer', 'warning');
        return;
    }
    const modifiees = prevues.filter(l => l.arome).length;
    if (modifiees || imp.supprimes.size) {
        const session = _appSessionGen;
        const bilan = [modifiees && `${dashPlural(modifiees, 'arôme')} à modifier`, imp.supprimes.size && `${dashPlural(imp.supprimes.size, 'arôme')} à supprimer`].filter(Boolean).join(', ');
        const ok = await confirmDialog(`Importer les recettes ? ${bilan}.`, { danger: imp.supprimes.size > 0, confirmLabel: 'Importer', sauvegarde: true });
        if (session !== _appSessionGen) return;
        if (!ok) {
            showRecettesImportModal();
            return;
        }
    }

    // Relecture après l'attente : un autre appareil a pu changer une recette
    const aromes = DB.get('aromes') || [];
    const recettes = DB.get('recettes') || [];
    const comparaison = comparerImportRecettes(imp, aromes, recettes);
    if (JSON.stringify(comparaison) !== imp.montre) {
        showRecettesImportModal();
        showToast('Les recettes ont changé entre-temps : vérifiez la liste.', 'warning');
        return;
    }
    const lignes = choisies(comparaison);
    lignes.forEach(({ nom, arome, ingredients }) => {
        if (!arome) {
            const prises = new Set(aromes.map(a => String(a.couleur).toLowerCase()));
            arome = {
                id: generateId(), nom,
                couleur: RECETTES_COULEURS.find(c => !prises.has(c.toLowerCase())) || RECETTES_COULEURS[aromes.length % RECETTES_COULEURS.length],
                actif: true, terroirFribourg: false
            };
            aromes.push(arome);
        }
        const actuelle = recetteDeArome(recettes, arome.id);
        if (actuelle) Object.assign(actuelle, { nom: arome.nom, ingredients });
        else recettes.push({ id: generateId(), aromeId: arome.id, nom: arome.nom, ingredients });
    });
    const supprimes = new Set(comparaison.absents.filter(a => !a.raison && imp.supprimes.has(a.arome.id)).map(a => a.arome.id));
    // Retirés sur place : DB.setMany garde ainsi les fiches ajoutées entre-temps ailleurs
    const enlever = (table, test) => {
        for (let i = table.length - 1; i >= 0; i--) if (test(table[i])) table.splice(i, 1);
    };
    enlever(aromes, a => supprimes.has(a.id));
    enlever(recettes, r => supprimes.has(r.aromeId));
    if (!DB.setMany({ aromes, recettes }, 'import de recettes')) return;
    recettesImport = null;
    modal.hide();
    showToast([
        lignes.length && dashPlural(lignes.length, 'recette importée', 'recettes importées'),
        supprimes.size && dashPlural(supprimes.size, 'arôme supprimé', 'arômes supprimés')
    ].filter(Boolean).join(', '));
    renderCurrentView();
};

// --- Écriture du classeur ---
// Écrit en XML : la version libre de SheetJS n'enregistre pas les couleurs
const recettesXlsxColonne = (c) => (c >= 26 ? String.fromCharCode(64 + Math.floor(c / 26)) : '') + String.fromCharCode(65 + (c % 26));
const recettesXlsxTexte = (v) => escapeHtml(xmlSafeText(v));
// Cellule : { v } valeur, { f, v } formule avec son résultat, { s } style
const recettesXlsxFeuille = ({ lignes, largeurs, entete = '', pied = '', onglet = '' }) => {
    const cellule = ({ v, f, s = 0 }, ref) => {
        const style = s ? ` s="${s}"` : '';
        const nombre = typeof v === 'number';
        if (f) return `<c r="${ref}"${style}${nombre ? '' : ' t="str"'}><f>${recettesXlsxTexte(f)}</f><v>${nombre ? v : recettesXlsxTexte(v)}</v></c>`;
        if (v == null || v === '') return s ? `<c r="${ref}"${style}/>` : '';
        return nombre ? `<c r="${ref}"${style}><v>${v}</v></c>` : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${recettesXlsxTexte(v)}</t></is></c>`;
    };
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView${onglet} workbookViewId="0">${entete}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${largeurs.map((l, i) => `<col min="${i + 1}" max="${i + 1}" width="${l}" customWidth="1"/>`).join('')}</cols><sheetData>${lignes.map((cellules, r) => cellules?.length ? `<row r="${r + 1}">${cellules.map((c, i) => c ? cellule(c, `${recettesXlsxColonne(i)}${r + 1}`) : '').join('')}</row>` : '').join('')}</sheetData>${pied}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToHeight="0"/></worksheet>`;
};

// Styles : 1 gras, 2 litres à produire (à saisir), 3 quantité à peser, 4 titre de colonne, 5 unité
const RECETTES_XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBFEE0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA9FDB5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" indent="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const recettesPourExcel = (aromes, recettes) => aromes.map(a => ({
    nom: a.nom,
    ingredients: (recetteAvecAcideTerroir(recetteDeArome(recettes, a.id), a)?.ingredients || [])
        .map(i => ({ nom: i.nom, quantite: Number(i.quantite), unite: displayUnit(i.unite) }))
})).sort(invParNom);

// Une recette par bloc. Chaque ligne du bloc lit la ligne suivante de l'arôme dans
// « Recettes » : une quantité corrigée ou une ligne insérée y est reprise.
const recettesCalculateur = (liste) => {
    const hauteur = Math.max(RECETTES_XLSX.lignesBloc, ...liste.map(r => r.ingredients.length + 2));
    const lignes = [];
    const poser = (r, c, cellule) => { (lignes[r] ||= [])[c] = cellule; };
    const arrondi = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
    liste.forEach(({ nom, ingredients }, n) => {
        const r0 = Math.floor(n / RECETTES_XLSX.blocsParRang) * (hauteur + 4);
        const c0 = (n % RECETTES_XLSX.blocsParRang) * 5;
        const ref = (c, r, fixe = true) => `${fixe ? '$' : ''}${recettesXlsxColonne(c0 + c)}${fixe ? '$' : ''}${r + 1}`;
        const titre = ref(0, r0);
        poser(r0, c0, { v: nom, s: 1 });
        poser(r0 + 1, c0, { v: 'Pour produire :' });
        poser(r0 + 1, c0 + 1, { v: RECETTES_XLSX.litres, s: 2 });
        poser(r0 + 1, c0 + 2, { v: 'litres', s: 5 });
        poser(r0 + 2, c0, { v: 'Il faut :' });
        for (let k = 0; k < hauteur; k++) {
            const r = r0 + 3 + k;
            const rang = `MATCH(${titre},Recettes!$A:$A,0)+${k}`;
            const lire = (col) => `INDEX(Recettes!$${col}:$${col},${rang})`;
            const [iNom, iQte, iUnite] = [0, 1, 2].map(c => ref(c, r, false));
            const ing = ingredients[k];
            const qte = ing ? arrondi(ing.quantite * RECETTES_XLSX.litres, 3) : '';
            poser(r, c0, { f: `IFERROR(IF(${lire('A')}=${titre},${lire('B')}&"",""),"")`, v: ing?.nom || '' });
            poser(r, c0 + 1, { f: `IFERROR(IF(${iNom}="","",ROUND(${lire('C')}*${ref(1, r0 + 1)},3)),"")`, v: qte, s: ing ? 3 : 0 });
            poser(r, c0 + 2, { f: `IF(${iNom}="","",${lire('D')}&"")`, v: ing?.unite || '', s: 5 });
            poser(r, c0 + 3, { f: `IFERROR(IF(${iUnite}="g",IF(${iQte}>=1000,"soit "&ROUND(${iQte}/1000,3)&" kg",""),""),"")`, v: ing?.unite === 'g' && qte >= 1000 ? `soit ${arrondi(qte / 1000, 3)} kg` : '' });
        }
    });
    const bloc = [26, 10, 9, 14, 3];
    return recettesXlsxFeuille({ lignes: Array.from(lignes, l => l && Array.from(l)), largeurs: Array.from({ length: RECETTES_XLSX.blocsParRang }, () => bloc).flat(), onglet: ' showGridLines="0" tabSelected="1"' });
};

const recettesTableau = (liste) => {
    const lignes = [RECETTES_XLSX.entetes.map(v => ({ v, s: 4 }))];
    liste.forEach(({ nom, ingredients }) => {
        if (!ingredients.length) lignes.push([{ v: nom }]);
        ingredients.forEach(i => lignes.push([{ v: nom }, { v: i.nom }, { v: i.quantite }, { v: i.unite, s: 5 }]));
    });
    return recettesXlsxFeuille({
        lignes, largeurs: [30, 32, 22, 12],
        entete: '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
        pied: `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D2:D1000"><formula1>"${CANONICAL_UNITS.map(recettesXlsxTexte).join(',')}"</formula1></dataValidation></dataValidations>`
    });
};

const classeurRecettes = (liste) => {
    const zip = new JSZip();
    const xml = (corps) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${corps}`;
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    zip.file('[Content_Types].xml', xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`));
    zip.file('_rels/.rels', xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`));
    zip.file('xl/workbook.xml', xml(`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Calculateur" sheetId="1" r:id="rId1"/><sheet name="Recettes" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`));
    zip.file('xl/_rels/workbook.xml.rels', xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${rel}/styles" Target="styles.xml"/></Relationships>`));
    zip.file('xl/styles.xml', RECETTES_XLSX_STYLES);
    zip.file('xl/worksheets/sheet1.xml', recettesCalculateur(liste));
    zip.file('xl/worksheets/sheet2.xml', recettesTableau(liste));
    return zip;
};

const exporterRecettesExcel = async () => {
    if (typeof JSZip === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
    const liste = recettesPourExcel(DB.get('aromes') || [], DB.get('recettes') || []);
    if (!liste.length) { showToast('Aucun arôme à exporter', 'warning'); return; }
    const session = _appSessionGen;
    try {
        const blob = await classeurRecettes(liste).generateAsync({
            type: 'blob', compression: 'DEFLATE',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        if (await downloadBlob(blob, `recettes_${getLocalDateISOString()}.xlsx`, session)) showToast('Recettes exportées');
    } catch (e) {
        console.error('Export des recettes :', e);
        if (session === _appSessionGen) showToast('Impossible de générer le fichier Excel.', 'error');
    }
};
