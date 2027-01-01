// =============================================================================
// Comptabilité — import et export du classeur Excel « Comptabilité SàRL »
// (modèle « compta », app-modeles.js). Chargé après app-compta.js.
// =============================================================================

const ouvrirImportCompta = () => {
    let input = document.getElementById('comptaImportFile');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'comptaImportFile';
        input.accept = '.xlsx,.xlsm,.xls';
        input.hidden = true;
        input.setAttribute('data-change', 'compta-import-fichier');
        document.body.appendChild(input);
    }
    input.click();
};

const lireComptaExcel = async (input) => {
    const fichier = input.files?.[0];
    input.value = '';
    if (!fichier) return;
    if (typeof XLSX === 'undefined') { showToast('Erreur: Bibliothèque Excel non chargée', 'error'); return; }
    let analyse;
    try {
        const wb = XLSX.read(await fichier.arrayBuffer(), { type: 'array', dense: true, cellFormula: false, cellHTML: false, cellText: false, cellStyles: false });
        analyse = analyserComptaClasseur(wb);
    } catch (e) {
        console.error('Import comptabilité :', e);
        showToast('Fichier illisible', 'error');
        return;
    }
    if (!analyse) { showToast('Classeur non reconnu : feuilles « Plan de Compte » et « Journal » introuvables', 'error'); return; }
    comptaImport = { fichier: fichier.name, ...analyse };
    showComptaImportModal();
};

const comptaValeurDate = (v) => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return comptaSerialVersIso(v);
    if (v instanceof Date && !Number.isNaN(v.getTime())) return toLocalDayKey(v.getTime());
    const s = String(v ?? '').trim();
    let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(s);
    if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
};
const comptaValeurNombre = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v ?? '').replace(/[’'\s]/g, '').replace(',', '.');
    return s && Number.isFinite(Number(s)) ? Number(s) : null;
};
const comptaValeurTexte = (v) => (v === null || v === undefined ? '' : String(v).trim());
const comptaValeurCompte = (v) => (typeof v === 'number' ? String(Math.round(v)) : comptaValeurTexte(v));

// Lecture des feuilles du modèle Buchhaltung v2.4 (positions fixes)
const analyserComptaClasseur = (wb) => {
    const norm = (s) => paletteNorm(s).replace(/[^a-z]/g, '');
    const nomFeuille = (debut) => wb.SheetNames.find(n => norm(n).startsWith(debut));
    const lignes = (debut) => {
        const nom = nomFeuille(debut);
        const ws = nom ? wb.Sheets[nom] : null;
        if (!ws || !ws['!ref']) return null;
        const plage = XLSX.utils.decode_range(ws['!ref']);
        const data = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true, range: { s: { r: 0, c: 0 }, e: { r: plage.e.r, c: Math.min(plage.e.c, 11) } } });
        return (r, c) => data[r - 1]?.[c] ?? null; // r : ligne Excel (1…), c : colonne (A = 0)
    };
    const plan = lignes('plandecompte');
    const journal = lignes('journal');
    if (!plan || !journal) return null;
    const base = lignes('donneedebase');
    const ouverture = lignes('bilandouverture');
    const creances = lignes('creance');
    const dettes = lignes('dette');

    const comptes = [];
    COMPTA_CLASSES.forEach(cl => {
        for (let k = 0; k < cl.places; k++) {
            const r = cl.lignePlan + k;
            const ouv = !ouverture ? 0 : cl.id === 'actif' ? comptaValeurNombre(ouverture(10 + k, 4)) : cl.id === 'passif' ? comptaValeurNombre(ouverture(10 + k, 10)) : 0;
            comptes.push({ classe: cl.id, numero: comptaValeurCompte(plan(r, 2)), nom: comptaValeurTexte(plan(r, 3)), remarque: comptaValeurTexte(plan(r, 4)), ouverture: comptaRound(ouv || 0) });
        }
    });

    const ecritures = [];
    for (let r = COMPTA_XLSX.journal[0]; r <= COMPTA_XLSX.journal[1]; r++) {
        const brut = [0, 1, 3, 5, 6, 7].map(c => journal(r, c));
        if (brut.every(v => v === null || v === '')) continue;
        // Ligne « Total » du journal (plus haut que 1620 si des lignes ont été supprimées) : fin des écritures
        if ([0, 1, 2].every(i => brut[i] === null || brut[i] === '') && /^total$/i.test(comptaValeurTexte(brut[3]))) break;
        ecritures.push({
            ligne: r,
            date: comptaValeurDate(brut[0]),
            debit: comptaValeurCompte(brut[1]),
            credit: comptaValeurCompte(brut[2]),
            libelle: comptaValeurTexte(brut[3]),
            montant: comptaRound(comptaValeurNombre(brut[4]) ?? 0),
            montantEur: comptaValeurNombre(brut[5])
        });
    }

    // Exercice : période de « Donnée de base », sinon l'année la plus présente du journal
    let debut = base ? comptaValeurDate(base(10, 1)) : '';
    let fin = base ? comptaValeurDate(base(10, 3)) : '';
    if (!debut || !fin) {
        const annees = new Map();
        ecritures.forEach(e => { const a = Number(e.date.slice(0, 4)); if (a > 2000) annees.set(a, (annees.get(a) || 0) + 1); });
        const annee = [...annees.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || new Date().getFullYear();
        debut = `${annee}-01-01`;
        fin = `${annee}-12-31`;
    }
    const annee = Number(fin.slice(0, 4));

    // Pièces ouvertes listées dans les feuilles Créance-client et Dette fournisseur
    const lirePieces = (get, [r0, r1], cols) => {
        const res = new Map();
        if (!get) return res;
        for (let r = r0; r <= r1; r++) {
            const n = comptaValeurNombre(get(r, 0));
            if (!n || !Number.isInteger(n)) continue;
            const p = { soldeFichier: comptaValeurNombre(get(r, get === creances ? 2 : 4)) };
            Object.entries(cols).forEach(([k, c]) => {
                const v = get(r, c);
                const t = ['echeance', 'rappel1', 'rappel2', 'payeLe'].includes(k) ? comptaValeurDate(v) : comptaValeurTexte(v);
                if (t) p[k] = t;
            });
            res.set(n, p);
        }
        return res;
    };
    const piecesC = creances ? lirePieces(creances, COMPTA_XLSX.creances, { texte: 5, tiers: 6, echeance: 7, payeLe: 8, rappel1: 9, rappel2: 10 }) : null;
    const piecesD = dettes ? lirePieces(dettes, COMPTA_XLSX.dettes, { texte: 2, tiers: 3, echeance: 7, payeLe: 8 }) : null;

    // Comptes de créances et de dettes : ceux des pièces listées
    const parLigne = new Map(ecritures.map(e => [e.ligne, e]));
    const plusFrequent = (pieces, champ) => {
        const n = new Map();
        (pieces || new Map()).forEach((_, ligne) => { const v = parLigne.get(ligne)?.[champ]; if (v) n.set(v, (n.get(v) || 0) + 1); });
        return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    };
    const parNom = (classe, re) => comptes.find(c => c.classe === classe && comptaCompteActif(c) && re.test(c.nom))?.numero || '';
    const compteCreances = plusFrequent(piecesC, 'debit') || parNom('actif', /cr[ée]ances?/i);
    const compteDettes = plusFrequent(piecesD, 'credit') || parNom('passif', /dettes?/i);
    const compteBanque = parNom('actif', /banque/i) || parNom('actif', /poste/i);

    const anomalies = [];
    const nums = new Set(comptes.filter(comptaCompteActif).map(c => c.numero));
    ecritures.forEach(e => {
        const motifs = [];
        if (!e.date) motifs.push('date manquante');
        else if (e.date < debut || e.date > fin) motifs.push(`date ${comptaDate(e.date)} hors de l'exercice`);
        if (!nums.has(e.debit)) motifs.push(e.debit ? `compte ${e.debit} inconnu` : 'débit manquant');
        if (!nums.has(e.credit)) motifs.push(e.credit ? `compte ${e.credit} inconnu` : 'crédit manquant');
        if (!e.montant) motifs.push('montant manquant');
        if (motifs.length) anomalies.push({ ligne: e.ligne, texte: `${comptaDate(e.date)} · ${e.libelle}`.replace(/^ · /, ''), motif: motifs.join(', ') });
    });
    piecesC?.forEach((_, n) => { if (!parLigne.has(n)) anomalies.push({ ligne: n, texte: 'Créance-client', motif: `facture ${n} absente du journal` }); });
    piecesD?.forEach((_, n) => { if (!parLigne.has(n)) anomalies.push({ ligne: n, texte: 'Dette fournisseur', motif: `dette ${n} absente du journal` }); });
    anomalies.sort((a, b) => a.ligne - b.ligne);

    return {
        annee,
        exercice: {
            id: `exercice-${annee}`, annee, debut, fin,
            entreprise: base ? comptaValeurTexte(base(7, 1)) : '', siege: base ? comptaValeurTexte(base(8, 1)) : '',
            comptes, compteCreances, compteDettes, compteBanque
        },
        ecritures, piecesC, piecesD, anomalies
    };
};

// Lien « paye la facture 599 du 02.10 » → écriture 599 (pour retrouver le paiement)
const comptaReferencesPieces = (libelle) => {
    const refs = [];
    const s = String(libelle || '');
    for (const m of s.matchAll(/fact\w*\s+(?:[a-zà-ÿ]+\s+){0,3}(?:n[°o.]\s*)?(\d{1,4})(?![\d.-])/gi)) refs.push(Number(m[1]));
    for (const m of s.matchAll(/(?:^|[\s(])(\d{1,4})\s+du\s+\d{1,2}\.\d{1,2}/g)) refs.push(Number(m[1]));
    return [...new Set(refs)];
};

// « facture 2025-557 du 03.12.25 », « 2025.505 » → pièce 557 / 505 de l'exercice 2025
const comptaReferencesAnterieures = (libelle) => {
    const refs = [];
    for (const m of String(libelle || '').matchAll(/(?:^|[^\d])(20\d{2})\s*[-.]\s*(\d{1,4})(?![\d])(?!\.\d)/g)) refs.push({ annee: Number(m[1]), ligne: Number(m[2]) });
    return refs;
};

// Remplacement de l'exercice (v15.3) : une écriture enregistrée est la même que celle du
// fichier si le n°, les comptes et le montant sont les mêmes ; elle garde alors son BL, sa
// pièce, son écart ignoré et ses paiements d'un autre exercice. Le n° garde toujours son id
// (l'index du journal du serveur le lui réserve).
const comptaPlanRemplacement = (imp, toutes) => {
    const anciennes = comptaEcrituresDe(imp.annee, toutes);
    const parLigne = new Map(anciennes.map(e => [e.ligne, e]));
    const gardees = new Set(imp.ecritures.filter(l => {
        const e = parLigne.get(l.ligne);
        return e && comptaNum(e.debit) === l.debit && comptaNum(e.credit) === l.credit && comptaRound(e.montant) === comptaRound(l.montant);
    }).map(l => parLigne.get(l.ligne)));
    const disparues = anciennes.filter(e => !gardees.has(e));
    const ids = new Set(anciennes.map(e => e.id));
    const idsDisparus = new Set(disparues.map(e => e.id));
    const autres = toutes.filter(e => e.annee !== imp.annee);
    const idsAutres = new Set(autres.map(e => e.id));
    const reprendre = (e) => {
        const ancienne = parLigne.get(e.ligne);
        if (!ancienne) return ids.has(e.id) || idsAutres.has(e.id) ? { ...e, id: generateId() } : e;
        if (!gardees.has(ancienne)) return { ...e, id: ancienne.id };
        const reprise = { ...e, id: ancienne.id };
        ['livraisonId', 'ecartIgnore', 'piece'].forEach(k => { if (ancienne[k] !== undefined) reprise[k] = ancienne[k]; });
        const versements = comptaVersements(ancienne, toutes).filter(v => !idsDisparus.has(v.ecritureId));
        return versements.some(v => idsAutres.has(v.ecritureId)) ? comptaAffecter(reprise, versements) : reprise;
    };
    return { autres, disparues, reprendre };
};

// Plan d'import sur les données enregistrées à cet instant : ajout et mise à jour ; avec
// `remplacer`, l'exercice du fichier repart de zéro et ses autres écritures disparaissent
const planComptaImport = (imp, enregistrees, exercices, { remplacerModifiees = false, remplacerPlan = false, remplacer = false } = {}) => {
    const remplacement = remplacer ? comptaPlanRemplacement(imp, enregistrees) : null;
    const toutes = remplacement ? remplacement.autres : enregistrees;
    remplacerPlan = remplacerPlan || remplacer;
    const existant = exercices.find(x => x.annee === imp.annee) || null;
    const ex = existant && !remplacerPlan ? existant : {
        ...(existant || {}), ...imp.exercice,
        ...(existant ? { compteCreances: imp.exercice.compteCreances || existant.compteCreances, compteDettes: imp.exercice.compteDettes || existant.compteDettes, compteBanque: imp.exercice.compteBanque || existant.compteBanque } : {})
    };
    const planDiffere = !!existant && JSON.stringify((existant.comptes || []).map(c => [comptaNum(c.numero), c.nom || '', c.remarque || '', comptaRound(c.ouverture)]))
        !== JSON.stringify(imp.exercice.comptes.map(c => [c.numero, c.nom, c.remarque, comptaRound(c.ouverture)]));
    // Une ligne « Total » importée par une version précédente (sans date ni comptes) est retirée
    const ligneTotal = (e) => !e.date && !comptaNum(e.debit) && !comptaNum(e.credit) && /^total$/i.test(String(e.libelle || '').trim());
    const actuelles = comptaEcrituresDe(imp.annee, toutes).filter(e => !ligneTotal(e));
    const parLigne = new Map(actuelles.map(e => [e.ligne, e]));
    const pareil = (a, b) => a.date === b.date && comptaNum(a.debit) === b.debit && comptaNum(a.credit) === b.credit
        && String(a.libelle || '') === b.libelle && comptaRound(a.montant) === comptaRound(b.montant) && comptaRound(a.montantEur) === comptaRound(b.montantEur);
    const nouvelles = [];
    const modifiees = [];
    const presentes = [];
    imp.ecritures.forEach(l => {
        const e = parLigne.get(l.ligne);
        if (!e) nouvelles.push(l);
        else if (pareil(e, l)) presentes.push(e);
        else modifiees.push({ avant: e, l });
    });

    // Écritures résultantes de l'exercice
    const resultat = new Map(actuelles.map(e => [e.id, { ...e }]));
    const construire = (l, base = null) => {
        const e = { ...(base || {}), id: base?.id || `ecr-${imp.annee}-${l.ligne}`, annee: imp.annee, ligne: l.ligne, date: l.date, debit: l.debit, credit: l.credit, libelle: l.libelle, montant: l.montant };
        if (l.montantEur) e.montantEur = comptaRound(l.montantEur); else delete e.montantEur;
        return e;
    };
    nouvelles.forEach(l => {
        let e = remplacement ? remplacement.reprendre(construire(l)) : construire(l);
        if (resultat.has(e.id)) e = { ...e, id: generateId() };
        resultat.set(e.id, e);
    });
    const aVerifier = new Set();
    if (remplacerModifiees) modifiees.forEach(({ avant, l }) => {
        if (avant.reglements?.length || avant.regle?.ecritureId || toutes.some(p => comptaLieeAuPaiement(p, avant.id))) {
            aVerifier.add(avant.ligne);
            return;
        }
        resultat.set(avant.id, construire(l, avant));
    });

    // Créances et dettes : ouvertes si listées dans le fichier, sinon réglées
    const liste = [...resultat.values()];
    const parLigneRes = new Map(liste.map(e => [e.ligne, e]));
    const nouveauxIds = new Set(nouvelles.map(l => parLigneRes.get(l.ligne)?.id));
    let regleesDepuis = 0;
    // Une pièce absente de la liste du fichier n'est réglée que si son écriture est
    // dans le fichier (une facture saisie dans l'app après ce classeur reste ouverte)
    const lignesFichier = new Set(imp.ecritures.map(l => l.ligne));
    const appliquer = (type, pieces) => {
        const estPiece = (e) => (type === 'creance' ? comptaEstFacture(e, ex) : comptaEstDette(e, ex));
        const paiements = liste.filter(e => (type === 'creance' ? comptaNum(e.credit) === comptaNum(ex.compteCreances) : comptaNum(e.debit) === comptaNum(ex.compteDettes)));
        liste.filter(estPiece).forEach(e => {
            const p = pieces.get(e.ligne);
            const nouvelle = nouveauxIds.has(e.id);
            if (p) {
                const { payeLe, soldeFichier, ...piece } = p;
                if (nouvelle || !e.piece) e.piece = { ...(e.piece || {}), ...piece };
            }
            if (e.regle || !lignesFichier.has(e.ligne)) return;
            const candidats = paiements.filter(x => x.id !== e.id && x.date >= e.date && x.montant > 0
                && comptaNum(x.debit) !== comptaNum(x.credit) && comptaReferencesPieces(x.libelle).includes(e.ligne));
            if (candidats.length) {
                const affectations = candidats.map(x => ({ ecritureId: x.id, date: x.date, montant: x.montant }));
                const reste = comptaCentimes(e.montant) - candidats.reduce((s, x) => s + comptaCentimes(x.montant), 0);
                const ambigus = candidats.some(x => comptaReferencesPieces(x.libelle).length !== 1 ||
                    toutes.some(piece => piece.id !== e.id && comptaLieeAuPaiement(piece, x.id)));
                const incoherent = p && !p.payeLe && p.soldeFichier != null && comptaCentimes(p.soldeFichier) !== reste;
                const fermerSelonFichier = () => {
                    // Absente de la liste du fichier : réglée dans Excel, même si les paiements du
                    // journal ne la couvrent pas exactement (paiement groupé, n° cité deux fois, reste)
                    if (p || e.reglements?.length) return;
                    e.regle = { date: candidats.map(x => x.date).sort().pop() || '', ecritureId: '' };
                    if (!nouvelle) regleesDepuis++;
                };
                if (ambigus || incoherent || reste < 0 || e.reglements?.some(v => !candidats.some(x => x.id === v.ecritureId))) {
                    aVerifier.add(e.ligne);
                    fermerSelonFichier();
                    return;
                }
                if (reste > 0 && !p && !e.reglements?.length) {
                    aVerifier.add(e.ligne);
                    fermerSelonFichier();
                    return;
                }
                Object.assign(e, comptaAffecter(e, affectations));
                if (!nouvelle && e.regle) regleesDepuis++;
                return;
            }
            if (e.reglements?.length) return;
            if (p && !p.payeLe) {
                if (p.soldeFichier != null && comptaCentimes(p.soldeFichier) !== comptaCentimes(e.montant)) aVerifier.add(e.ligne);
                return;
            }
            if (!nouvelle) regleesDepuis++;
            e.regle = { date: p?.payeLe || '', ecritureId: '' };
        });
    };
    if (ex.compteCreances && imp.piecesC) appliquer('creance', imp.piecesC);
    if (ex.compteDettes && imp.piecesD) appliquer('dette', imp.piecesD);

    // Pièces des exercices précédents déjà dans l'app, réglées par un paiement de ce fichier
    // qui les cite avec l'année (« facture 2025-557 ») pour le montant exact restant
    const anterieures = [];
    const lieesAilleurs = new Set(toutes.flatMap(piece => comptaVersements(piece, toutes).map(v => v.ecritureId)));
    const parAnnee = new Map(exercices.map(x => [x.annee, x]));
    liste.filter(x => nouveauxIds.has(x.id) && x.montant > 0 && comptaNum(x.debit) !== comptaNum(x.credit) && !lieesAilleurs.has(x.id)).forEach(x => {
        const refs = comptaReferencesAnterieures(x.libelle).filter(r => r.annee < imp.annee);
        if (refs.length !== 1) return;
        const exP = parAnnee.get(refs[0].annee);
        const piece = exP && toutes.find(e => e.annee === refs[0].annee && e.ligne === refs[0].ligne);
        if (!piece || anterieures.some(a => a.id === piece.id)) return;
        const type = comptaEstFacture(piece, exP) ? 'creance' : comptaEstDette(piece, exP) ? 'dette' : '';
        if (!type || x.date < piece.date) return;
        const compte = comptaNum(type === 'creance' ? ex.compteCreances : ex.compteDettes);
        if (!compte || comptaNum(type === 'creance' ? x.credit : x.debit) !== compte) return;
        const etat = comptaSoldePiece(piece, toutes);
        if (etat.manuel || comptaCentimes(etat.solde) !== comptaCentimes(x.montant)) return;
        anterieures.push(comptaAffecter(piece, [...etat.versements, { ecritureId: x.id, date: x.date, montant: x.montant }]));
    });

    const totauxRetires = comptaEcrituresDe(imp.annee, toutes).filter(ligneTotal).length;
    const idsResultat = new Set(liste.map(e => e.id));
    const disparues = remplacement?.disparues || [];
    const supprimees = disparues.filter(e => !idsResultat.has(e.id));
    return { ex, existant, disparues, supprimees, planDiffere, nouvelles, modifiees, presentes, regleesDepuis, liste, anterieures, totauxRetires, aVerifier: [...aVerifier] };
};

const showComptaImportModal = () => {
    const imp = comptaImport;
    if (!imp) return;
    modal.show('Importer la comptabilité', `
        <form id="comptaImportForm" class="ptg-import cpt-import" novalidate>
            <p class="ptg-import-file">
                <strong>${escapeHtml(imp.fichier)}</strong>
                <span>${escapeHtml(`Exercice ${imp.annee} · ${dashPlural(imp.ecritures.length, 'écriture')} · ${comptaDate(imp.exercice.debut)} – ${comptaDate(imp.exercice.fin)}`)}</span>
            </p>
            <dl class="ptg-import-bilan" id="cptImpBilan"></dl>
            <div id="cptImpOptions"></div>
            <div id="cptImpVerifier"></div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" id="cptImpOk" data-click="compta-import-confirmer">Importer</button>
    `);
    majComptaImport();
};

const lireComptaImportOptions = () => {
    const form = document.getElementById('comptaImportForm');
    // Case absente de la fenêtre : dernier choix (fenêtre rouverte après la confirmation)
    const lire = (nom) => {
        const el = form?.querySelector(`[name="${nom}"]`);
        return el ? !!el.checked : !!comptaImport?.options?.[nom];
    };
    const options = { remplacer: lire('remplacer'), remplacerModifiees: lire('remplacerModifiees'), remplacerPlan: lire('remplacerPlan') };
    if (comptaImport) comptaImport.options = options;
    return options;
};

const majComptaImport = () => {
    const imp = comptaImport;
    const form = document.getElementById('comptaImportForm');
    if (!imp || !form) return;
    const options = lireComptaImportOptions();
    const plan = planComptaImport(imp, DB.get('compta_ecritures') || [], comptaExercices(), options);
    const calc = comptaCalcul(plan.ex, plan.liste);
    const ouvertes = (type) => plan.liste.filter(e => (type === 'creance' ? comptaEstFacture(e, plan.ex) : comptaEstDette(e, plan.ex)) && comptaOuverteAu(e, plan.ex.fin, plan.liste));
    const somme = (l) => comptaFmt(l.reduce((s, e) => s + comptaSoldePiece(e, plan.liste, plan.ex.fin).solde, 0));
    const rang = (label, valeur) => `<div class="ptg-import-bilan-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(valeur)}</dd></div>`;
    const oc = ouvertes('creance');
    const od = ouvertes('dette');
    document.getElementById('cptImpBilan').innerHTML = [
        rang('Exercice', plan.existant ? `${imp.annee} (déjà présent)` : `${imp.annee} (nouveau)`),
        rang('Plan comptable', `${dashPlural(plan.ex.comptes.filter(comptaCompteActif).length, 'compte')}`),
        rang('À importer', plan.nouvelles.length ? dashPlural(plan.nouvelles.length, 'écriture') : 'aucune écriture'),
        plan.supprimees.length ? rang('À supprimer', dashPlural(plan.supprimees.length, 'écriture')) : '',
        plan.presentes.length ? rang('Déjà enregistrées', twinFmtInt(plan.presentes.length)) : '',
        plan.modifiees.length ? rang('Modifiées dans le fichier', twinFmtInt(plan.modifiees.length)) : '',
        plan.aVerifier.length ? rang('Règlements à vérifier dans le journal', plan.aVerifier.join(', ')) : '',
        plan.regleesDepuis ? rang('Réglées depuis', dashPlural(plan.regleesDepuis, 'pièce')) : '',
        plan.anterieures.length ? rang('Pièces des exercices précédents réglées', twinFmtInt(plan.anterieures.length)) : '',
        plan.totauxRetires ? rang('Ligne « Total » retirée du journal', twinFmtInt(plan.totauxRetires)) : '',
        rang('Factures ouvertes', `${twinFmtInt(oc.length)} · ${somme(oc)} CHF`),
        rang('Dettes ouvertes', `${twinFmtInt(od.length)} · ${somme(od)} CHF`),
        rang(comptaResultatLabel(calc.resultat), `${comptaFmt(Math.abs(calc.resultat))} CHF`)
    ].join('');

    const opts = document.getElementById('cptImpOptions');
    const coche = (name, label, checked) => `<label class="cpt-check"><input type="checkbox" name="${name}" data-change="compta-import-option"${checked ? ' checked' : ''}> ${escapeHtml(label)}</label>`;
    opts.innerHTML = [
        plan.existant ? coche('remplacer', `Remplacer l'exercice ${imp.annee}`, options.remplacer) : '',
        plan.modifiees.length ? coche('remplacerModifiees', `Remplacer les ${plan.modifiees.length} écritures modifiées`, options.remplacerModifiees) : '',
        plan.existant && plan.planDiffere && !options.remplacer ? coche('remplacerPlan', "Remplacer le plan comptable et le bilan d'ouverture", options.remplacerPlan) : ''
    ].join('');

    const zone = document.getElementById('cptImpVerifier');
    const ouvert = !!zone.querySelector('details')?.open;
    zone.innerHTML = imp.anomalies.length ? `
        <details class="ptg-import-details"${ouvert ? ' open' : ''}>
            <summary>Lignes à vérifier <span class="stock-section-meta">${escapeHtml(twinFmtInt(imp.anomalies.length))}</span></summary>
            <ul class="ptg-import-issues">${imp.anomalies.map(a => `
                <li><span>${escapeHtml(`Ligne ${a.ligne}${a.texte ? ` · ${a.texte}` : ''}`)}</span><span class="ptg-import-issue-why">${escapeHtml(a.motif)}</span></li>`).join('')}
            </ul>
        </details>` : '';

    const aFaire = plan.nouvelles.length + (options.remplacerModifiees ? plan.modifiees.length : 0) + plan.regleesDepuis + plan.anterieures.length + plan.totauxRetires + (!plan.existant || options.remplacerPlan || options.remplacer ? 1 : 0);
    const ok = document.getElementById('cptImpOk');
    if (ok) {
        ok.disabled = aFaire === 0;
        ok.textContent = options.remplacer ? `Remplacer l'exercice ${imp.annee}` : plan.nouvelles.length ? `Importer ${dashPlural(plan.nouvelles.length, 'écriture')}` : 'Importer';
    }
};

// Remplacement de l'exercice du fichier : mêmes règles que sa suppression pour les écritures
// qui disparaissent (refusé si un paiement les relie à un autre exercice, factures retirées
// de leurs BL, lien enlevé des articles d'inventaire)
const remplacerComptaExercice = async (imp, options) => {
    const session = _appSessionGen;
    const preparer = () => {
        const exercices = DB.get('compta_exercices') || [];
        const toutes = DB.get('compta_ecritures') || [];
        const livraisons = DB.get('livraisons') || [];
        const inventaire = DB.get('inventaire') || [];
        const plan = planComptaImport(imp, toutes, exercices.slice().sort((a, b) => a.annee - b.annee), options);
        const autres = toutes.filter(e => e.annee !== imp.annee);
        const liens = comptaLiensSuppressionExercice(imp.annee, [...autres, ...plan.disparues], livraisons, inventaire);
        return { exercices, livraisons, inventaire, plan, autres, liens };
    };
    const refuser = ({ liens }) => {
        if (!liens.autresAnnees.length) return false;
        showToast(`Un paiement relie cet exercice à l'écriture n° ${comptaNumeroPiece(liens.autresAnnees[0], imp.annee)}. Supprimez d'abord ce paiement.`, 'error');
        return true;
    };
    const avant = preparer();
    if (refuser(avant)) return;
    const nbFactures = avant.liens.factures.length;
    const ok = await confirmDialog(`Remplacer l'exercice ${imp.annee} ? ${dashPlural(avant.plan.supprimees.length, 'écriture supprimée', 'écritures supprimées')}, ${twinFmtInt(avant.plan.nouvelles.length)} dans le fichier.`
        + (nbFactures ? ` ${nbFactures === 1 ? 'Une facture est retirée de son BL' : `${nbFactures} factures sont retirées de leurs BL`}.` : ''),
    { danger: true, confirmLabel: 'Remplacer', sauvegarde: true });
    if (session !== _appSessionGen) return;
    if (!ok) {
        showComptaImportModal();
        return;
    }
    // Relecture au moment d'écrire
    const { exercices, livraisons, inventaire, plan, autres, liens } = preparer();
    if (refuser({ liens })) return;
    if (plan.supprimees.length !== avant.plan.supprimees.length || liens.factures.length !== nbFactures) {
        showToast('Cet exercice a changé. Vérifiez le bilan avant de le remplacer.', 'warning');
        showComptaImportModal();
        return;
    }
    const anterieures = new Map(plan.anterieures.map(e => [e.id, e]));
    const factures = new Set(liens.factures.map(l => l.id));
    const pieces = new Set(liens.pieces.map(i => i.id));
    const changements = {
        compta_exercices: [...exercices.filter(x => x.annee !== imp.annee), plan.ex],
        compta_ecritures: [...autres.map(e => anterieures.get(e.id) || e), ...plan.liste]
    };
    if (factures.size) changements.livraisons = livraisons.map(l => { if (!factures.has(l.id)) return l; const { facture, ...reste } = l; return reste; });
    if (pieces.size) changements.inventaire = inventaire.map(i => { if (!pieces.has(i.id)) return i; const { ecritureId, ...reste } = i; return reste; });
    if (!DB.setMany(changements)) return;
    terminerImportCompta(imp, `Exercice ${imp.annee} remplacé`);
};

const terminerImportCompta = (imp, message) => {
    DB.setFilter('compta_annee', String(imp.annee));
    comptaImport = null;
    modal.hide();
    showToast(message);
    if (window.location.hash.slice(1).split('?')[0] === 'comptabilite') renderCurrentView();
    else gotoPage('comptabilite');
};

const importerComptaExcel = async () => {
    const imp = comptaImport;
    if (!imp) return;
    if (lireComptaImportOptions().remplacer && (DB.get('compta_exercices') || []).some(x => x.annee === imp.annee)) {
        await remplacerComptaExercice(imp, comptaImport.options);
        return;
    }
    // Relecture au moment d'importer
    const exercices = DB.get('compta_exercices') || [];
    const toutes = DB.get('compta_ecritures') || [];
    const options = { ...lireComptaImportOptions(), remplacer: false };
    const plan = planComptaImport(imp, toutes, exercices.slice().sort((a, b) => a.annee - b.annee), options);
    if (!plan.existant || options.remplacerPlan) {
        const autres = exercices.filter(x => x.annee !== imp.annee);
        if (!DB.set('compta_exercices', [...autres, plan.ex])) return;
    }
    const ids = new Set([...plan.liste, ...plan.anterieures].map(e => e.id));
    const suivantes = [...toutes.filter(e => e.annee !== imp.annee && !ids.has(e.id)), ...plan.anterieures, ...plan.liste];
    if (!DB.set('compta_ecritures', suivantes)) return;
    terminerImportCompta(imp, plan.nouvelles.length ? `${dashPlural(plan.nouvelles.length, 'écriture')} importée${plan.nouvelles.length > 1 ? 's' : ''}` : 'Comptabilité mise à jour');
};

// =============================================================================
// Export dans le classeur Excel (même format que « Comptabilité SàRL »)
// =============================================================================
const comptaXmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const comptaXmlValeur = (v) => (typeof v === 'number' ? String(comptaRound(v)) : v);

// Écrit des valeurs dans les cellules existantes du modèle. valeurs : Map réf → { v, cache }
// - cellule à formule : la formule est gardée, v devient sa valeur en cache
// - cellule simple : v la remplace (nombre ou texte) ; une réf. absente est une erreur
// - cache : n'écrit que sur une cellule à formule
const comptaXmlCellules = (xml, valeurs) => {
    const vues = new Set();
    const res = xml.replace(/<c r="([A-Z]+[0-9]+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (m, ref, attrs, inner) => {
        const val = valeurs.get(ref);
        if (!val) return m;
        vues.add(ref);
        const s = (/\ss="\d+"/.exec(attrs) || [''])[0];
        const formule = inner ? (/<f[^>]*\/>|<f[^>]*>[\s\S]*?<\/f>/.exec(inner) || [null])[0] : null;
        const v = val.v;
        if (formule) {
            if (v === null || v === undefined || v === '') return m;
            if (typeof v === 'number') return `<c r="${ref}"${s}>${formule}<v>${comptaXmlValeur(v)}</v></c>`;
            if (val.erreur) return `<c r="${ref}"${s} t="e">${formule}<v>${comptaXmlEsc(v)}</v></c>`;
            return `<c r="${ref}"${s} t="str">${formule}<v>${comptaXmlEsc(v)}</v></c>`;
        }
        if (val.cache) return m;
        if (v === null || v === undefined || v === '') return `<c r="${ref}"${s}/>`;
        if (typeof v === 'number') return `<c r="${ref}"${s}><v>${comptaXmlValeur(v)}</v></c>`;
        return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${comptaXmlEsc(v)}</t></is></c>`;
    });
    const manquantes = [...valeurs.entries()].filter(([ref, val]) => !val.cache && !vues.has(ref)).map(([ref]) => ref);
    return manquantes.reduce((xml, ref) => comptaXmlAjouterCellule(xml, ref, valeurs.get(ref).v), res);
};

// Cellule absente du modèle (le classeur d'origine en a quelques-unes, ex. C25 de
// Créance-client) : ajoutée dans sa ligne, à sa place, avec le style de la même colonne
// sur la ligne au-dessus
const comptaXmlColonne = (lettres) => [...lettres].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const comptaXmlAjouterCellule = (xml, ref, v) => {
    const [, col, ligneTxt] = /^([A-Z]+)(\d+)$/.exec(ref);
    const ligne = Number(ligneTxt);
    const dessus = new RegExp(`<c r="${col}${ligne - 1}"([^>]*?)(?:/>|>)`).exec(xml);
    const styleDessus = dessus ? (/\ss="\d+"/.exec(dessus[1]) || [''])[0] : '';
    const cellule = v === null || v === undefined || v === ''
        ? `<c r="${ref}"${styleDessus}/>`
        : typeof v === 'number'
            ? `<c r="${ref}"${styleDessus}><v>${comptaXmlValeur(v)}</v></c>`
            : `<c r="${ref}"${styleDessus} t="inlineStr"><is><t xml:space="preserve">${comptaXmlEsc(v)}</t></is></c>`;
    const reLigne = new RegExp(`<row r="${ligne}"([^>]*?)(/>|>([\\s\\S]*?)</row>)`);
    const m = reLigne.exec(xml);
    if (!m) throw new Error(`ligne ${ligne} absente du modèle`);
    if (m[2] === '/>') return xml.replace(m[0], () => `<row r="${ligne}"${m[1]}>${cellule}</row>`);
    const cellules = m[3];
    const n = comptaXmlColonne(col);
    let pos = cellules.length;
    for (const c of cellules.matchAll(/<c r="([A-Z]+)\d+"/g)) {
        if (comptaXmlColonne(c[1]) > n) { pos = c.index; break; }
    }
    return xml.replace(m[0], () => `<row r="${ligne}"${m[1]}>${cellules.slice(0, pos)}${cellule}${cellules.slice(pos)}</row>`);
};

const comptaCompteXlsx = (num) => (/^\d+$/.test(comptaNum(num)) ? Number(comptaNum(num)) : comptaNum(num));

// Lignes 12…1619 du Journal, générées à partir de la ligne 12 du modèle (formules du
// grand livre recopiées ligne par ligne, comme dans le classeur d'origine)
const comptaJournalXml = (xml, ecritures, calc, versLigne) => {
    const m = /<row r="12"[^>]*>([\s\S]*?)<\/row>/.exec(xml);
    if (!m) throw new Error('ligne 12 du journal absente du modèle');
    const ouverture = m[0].slice(0, m[0].indexOf('>') + 1);
    const cellules = [...m[1].matchAll(/<c r="([A-Z]+)12"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)];
    const iSuite = cellules.findIndex(c => c[1] === 'I');
    if (iSuite < 0) throw new Error('colonnes du journal inattendues');
    const tete = new Map(cellules.slice(0, iSuite).map(c => [c[1], { s: (/\ss="\d+"/.exec(c[2]) || [''])[0], f: c[3] ? (/<f>([\s\S]*?)<\/f>/.exec(c[3]) || [])[1] : null }]));
    const decoupe = (txt) => txt.split(/([A-Z])12(?![0-9])/);
    const recoud = (parts, r) => { let s = ''; for (let i = 0; i < parts.length; i++) s += i % 2 ? parts[i] + r : parts[i]; return s; };
    const suite = decoupe(cellules.slice(iSuite).map(c => c[0]).join(''));
    const formules = new Map([...tete].filter(([, c]) => c.f).map(([col, c]) => [col, decoupe(c.f)]));
    const parLigne = new Map(ecritures.map(e => [e.ligne, e]));
    const cell = (col, r, v) => {
        const s = tete.get(col)?.s || '';
        if (v === null || v === undefined || v === '') return `<c r="${col}${r}"${s}/>`;
        if (typeof v === 'number') return `<c r="${col}${r}"${s}><v>${comptaXmlValeur(v)}</v></c>`;
        return `<c r="${col}${r}"${s} t="inlineStr"><is><t xml:space="preserve">${comptaXmlEsc(v)}</t></is></c>`;
    };
    const formule = (col, r, nom) => {
        const s = tete.get(col)?.s || '';
        const f = recoud(formules.get(col), r);
        if (nom === undefined) return `<c r="${col}${r}"${s}><f>${f}</f></c>`;
        if (nom === null) return `<c r="${col}${r}"${s} t="e"><f>${f}</f><v>#N/A</v></c>`;
        return `<c r="${col}${r}"${s} t="str"><f>${f}</f><v>${comptaXmlEsc(nom)}</v></c>`;
    };
    const nomDe = (num) => (num ? (calc.parNum.get(comptaNum(num))?.nom ?? null) : undefined);
    const out = [];
    const [r0, r1] = COMPTA_XLSX.journal;
    for (let r = r0; r <= r1; r++) {
        const e = parLigne.get(r);
        out.push(ouverture.replace(' r="12"', ` r="${r}"`));
        out.push(cell('A', r, e && comptaIsoValide(e.date) ? comptaIsoVersSerial(e.date) : ''));
        out.push(cell('B', r, e ? comptaCompteXlsx(e.debit) : ''));
        out.push(formules.has('C') ? formule('C', r, e ? nomDe(e.debit) : undefined) : cell('C', r, ''));
        out.push(cell('D', r, e ? comptaCompteXlsx(e.credit) : ''));
        out.push(formules.has('E') ? formule('E', r, e ? nomDe(e.credit) : undefined) : cell('E', r, ''));
        out.push(cell('F', r, e ? e.libelle || '' : ''));
        out.push(cell('G', r, e ? comptaRound(e.montant) : ''));
        out.push(cell('H', r, e && Number(e.montantEur) ? comptaRound(e.montantEur) : ''));
        out.push(recoud(suite, r));
        out.push('</row>');
    }
    let res = xml.slice(0, m.index) + out.join('') + xml.slice(m.index + m[0].length);
    // Ouverture du fichier sur les dernières écritures, comme le classeur tenu à la main
    const suivante = Math.min(r1, Math.max(r0, versLigne));
    res = res.replace(/<selection activeCell="A12" sqref="A12"\/>/, `<selection activeCell="A${suivante}" sqref="A${suivante}"/>`)
        .replace(/<sheetView tabSelected="1"/, `<sheetView tabSelected="1" topLeftCell="A${Math.max(1, suivante - 20)}"`);
    return res;
};

// Valeurs de toutes les feuilles (et valeurs en cache des formules, pour un affichage
// correct même en « mode protégé » d'Excel, qui ne recalcule pas)
const comptaValeursExport = (ex, ecritures, calc, toutes, exercices) => {
    const V = () => new Map();
    const set = (map, ref, v, opts = {}) => map.set(ref, { v, ...opts });
    const cache = (map, ref, v, opts = {}) => { if (v !== '' && v !== null && v !== undefined) map.set(ref, { v, cache: true, ...opts }); };
    const debutTxt = comptaDate(ex.debut);
    const finTxt = comptaDate(ex.fin);
    const entete1 = `${ex.entreprise || ''}, ${ex.siege || ''}`;
    const entete3 = `Rechnungsperiode: ${debutTxt} – ${finTxt}`;
    const entetes = (map) => { cache(map, 'A1', entete1); cache(map, 'A3', entete3); return map; };
    const f = { base: entetes(V()), plan: entetes(V()), ouverture: entetes(V()), journal: entetes(V()), bilan: entetes(V()), resultat: entetes(V()), paye: entetes(V()), creances: entetes(V()), dettes: entetes(V()) };

    // Donnée de base
    set(f.base, 'B7', ex.entreprise || '');
    set(f.base, 'B8', ex.siege || '');
    set(f.base, 'B10', debutTxt);
    set(f.base, 'D10', finTxt);

    // Plan de compte, bilan d'ouverture, bilan final, compte de résultat
    let place = 0;
    COMPTA_CLASSES.forEach(cl => {
        for (let k = 0; k < cl.places; k++, place++) {
            const c = calc.comptes[place] || { numero: '', nom: '', remarque: '', ouverture: 0, actif: false, solde: null };
            const r = cl.lignePlan + k;
            set(f.plan, `C${r}`, c.numero ? comptaCompteXlsx(c.numero) : '');
            set(f.plan, `D${r}`, c.nom || '');
            set(f.plan, `E${r}`, c.remarque || '');
            const num = c.numero ? comptaCompteXlsx(c.numero) : '';
            if (cl.id === 'actif' || cl.id === 'passif') {
                const rb = 10 + k;
                const [cn, cnom, cv] = cl.id === 'actif' ? ['B', 'C', 'E'] : ['H', 'I', 'K'];
                set(f.ouverture, `${cv}${rb}`, c.ouverture ? comptaRound(c.ouverture) : '');
                cache(f.ouverture, `${cn}${rb}`, num);
                cache(f.ouverture, `${cnom}${rb}`, c.nom || '');
                cache(f.bilan, `${cn}${rb}`, num);
                cache(f.bilan, `${cnom}${rb}`, c.nom || '');
                if (c.actif) cache(f.bilan, `${cv}${rb}`, c.solde);
            } else {
                const rr = 10 + k;
                const [cn, cnom, cv] = cl.id === 'charge' ? ['B', 'C', 'E'] : ['H', 'I', 'K'];
                cache(f.resultat, `${cn}${rr}`, num);
                cache(f.resultat, `${cnom}${rr}`, c.nom || '');
                if (c.actif) cache(f.resultat, `${cv}${rr}`, c.solde);
            }
        }
    });
    cache(f.ouverture, 'E30', calc.ouvertureActifs);
    cache(f.ouverture, 'K30', calc.ouverturePassifs);
    const r = calc.resultat;
    const perte = r < 0 ? -r : 0;
    const benefice = r > 0 ? r : 0;
    cache(f.bilan, 'D7', `Bilan Final ${finTxt}`);
    if (calc.passifs > calc.actifs) cache(f.bilan, 'C28', 'Perte');
    if (calc.passifs < calc.actifs) cache(f.bilan, 'I28', 'Bénéfices');
    if (perte) cache(f.bilan, 'E28', perte);
    if (benefice) cache(f.bilan, 'K28', benefice);
    cache(f.bilan, 'E31', comptaRound(calc.actifs + perte));
    cache(f.bilan, 'K31', comptaRound(calc.passifs + benefice));
    cache(f.resultat, 'D7', `Erfolgsrechnung ${debutTxt} - ${finTxt}`);
    if (benefice) { cache(f.resultat, 'C29', 'Bénéfices'); cache(f.resultat, 'E29', benefice); }
    if (perte) { cache(f.resultat, 'I29', 'Perte'); cache(f.resultat, 'K29', perte); }
    cache(f.resultat, 'E32', comptaRound(calc.charges + benefice));
    cache(f.resultat, 'K32', comptaRound(calc.produits + perte));
    cache(f.journal, 'A11', debutTxt);
    cache(f.journal, 'G11', calc.ouvertureActifs);

    // Créance-client et Dette fournisseur : pièces ouvertes à la fin de l'exercice
    const ouvertes = (type) => comptaPieces(ex, type, toutes, exercices).filter(e => comptaOuverteAu(e, ex.fin, toutes)).map(e => ({ ...e, montant: comptaSoldePiece(e, toutes, ex.fin).solde })).sort((a, b) => a.annee - b.annee || a.ligne - b.ligne);
    const oc = ouvertes('creance');
    const od = ouvertes('dette');
    const [c0, c1] = COMPTA_XLSX.creances;
    const [d0, d1] = COMPTA_XLSX.dettes;
    if (oc.length > c1 - c0 + 1) throw new Error(`trop de factures ouvertes pour la feuille Créance-client (${oc.length})`);
    if (od.length > d1 - d0 + 1) throw new Error(`trop de dettes ouvertes pour la feuille Dette fournisseur (${od.length})`);
    const numPiece = (e) => (e.annee === ex.annee ? e.ligne : `${e.annee}-${e.ligne}`);
    const dateXl = (iso) => (comptaIsoValide(iso) ? comptaIsoVersSerial(iso) : '');
    let totalC = 0;
    oc.forEach((e, i) => {
        const rr = c0 + i;
        const montant = comptaRound(e.montant);
        totalC += montant;
        set(f.creances, `A${rr}`, numPiece(e));
        set(f.creances, `B${rr}`, dateXl(e.date));
        set(f.creances, `C${rr}`, montant);
        set(f.creances, `F${rr}`, comptaPieceTexte(e, 'creance'));
        set(f.creances, `G${rr}`, e.piece?.tiers || '');
        set(f.creances, `H${rr}`, dateXl(e.piece?.echeance));
        set(f.creances, `J${rr}`, dateXl(e.piece?.rappel1));
        set(f.creances, `K${rr}`, dateXl(e.piece?.rappel2));
        cache(f.creances, `D${rr}`, montant / 107.6 * 100);
        cache(f.creances, `E${rr}`, montant / 107.6 * 7.6);
        cache(f.creances, `L${rr}`, montant);
    });
    cache(f.creances, 'C5', comptaRound(totalC));
    cache(f.creances, 'L498', comptaRound(totalC));
    cache(f.creances, 'A4', ` Zur Zeit ausstehende Rechnungen: ${comptaRound(totalC)} CHF`);
    let totalD = 0;
    od.forEach((e, i) => {
        const rr = d0 + i;
        const montant = comptaRound(e.montant);
        totalD += montant;
        set(f.dettes, `A${rr}`, numPiece(e));
        set(f.dettes, `B${rr}`, dateXl(e.date));
        set(f.dettes, `C${rr}`, comptaPieceTexte(e, 'dette'));
        set(f.dettes, `D${rr}`, comptaPieceTiers(e, 'dette'));
        set(f.dettes, `E${rr}`, montant);
        set(f.dettes, `H${rr}`, dateXl(e.piece?.echeance));
    });
    cache(f.dettes, 'E7', comptaRound(totalD));
    return f;
};

// Le modèle vide n'a pas de lignes d'écritures après la première : un classeur rempli en a
const comptaModeleRempli = async (zip) => {
    const xml = await zip.file(COMPTA_XLSX.feuilles.journal).async('string');
    const [premiere, derniere] = COMPTA_XLSX.journal;
    return Array.from(xml.matchAll(/<row r="(\d+)"/g), m => Number(m[1])).some(n => n > premiere && n <= derniere);
};

const exporterComptaExcel = async (btn) => {
    const ex = comptaExerciceCourant();
    if (!ex) return;
    if (typeof JSZip === 'undefined') { showToast('Erreur: Bibliothèque ZIP non chargée', 'error'); return; }
    const toutes = DB.get('compta_ecritures') || [];
    const exercices = comptaExercices();
    const ecritures = comptaEcrituresDe(ex.annee, toutes);
    if (comptaNumerosEnAttente().some(c => [c.base, c.record].some(e => e && e.annee <= ex.annee))) {
        showToast('Synchronisez le journal avant d’exporter les numéros des écritures.', 'warning');
        return;
    }
    const lignes = new Set();
    for (const e of ecritures) {
        if (e.ligne < COMPTA_XLSX.journal[0] || e.ligne > COMPTA_XLSX.journal[1]) { showToast(`Écriture n° ${e.ligne} hors des lignes du journal Excel`, 'error'); return; }
        if (lignes.has(e.ligne)) { showToast(`N° ${e.ligne} en double dans le journal : donnez-lui un nouveau numéro avant l'export`, 'error'); return; }
        lignes.add(e.ligne);
    }
    const session = _appSessionGen;
    const restaurer = setBusy(btn, 'Export…');
    try {
        const zip = await ouvrirModele('compta');
        const calc = comptaCalcul(ex, ecritures);
        const valeurs = comptaValeursExport(ex, ecritures, calc, toutes, exercices);
        for (const [cle, chemin] of Object.entries(COMPTA_XLSX.feuilles)) {
            const fichier = zip.file(chemin);
            if (!fichier) throw new Error(`feuille absente du modèle : ${chemin}`);
            let xml = await fichier.async('string');
            // valeurs d'abord (modèle léger), puis les 1608 lignes du journal
            xml = comptaXmlCellules(xml, valeurs[cle] || new Map());
            if (cle === 'journal') xml = comptaJournalXml(xml, ecritures, calc, Math.max(COMPTA_XLSX.journal[0] - 1, ...ecritures.map(e => e.ligne)) + 1);
            zip.file(chemin, xml);
        }
        const blob = await zip.generateAsync({
            type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 },
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        if (await downloadBlob(blob, `Comptabilité SàRL ${ex.annee}.xlsx`, session)) {
            showToast(`Comptabilité ${ex.annee} exportée`);
        }
    } catch (e) {
        console.error('Export comptabilité :', e);
        showToast(`Export impossible : ${e.message || e}`, 'error');
    } finally {
        restaurer();
    }
};
