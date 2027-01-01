// =============================================================================
// Pointage : import Excel des heures (classeur tenu à la main, une ligne par plage).
// =============================================================================

// --- Import Excel des heures (v13.4) ---
// Classeur tenu à la main : une ligne par plage avec la date, la personne,
// l'heure de début et l'heure de fin, plus au besoin une pause et une
// description (reprise en note). Les colonnes sont reconnues par leur en-tête,
// sur la première feuille qui a une date, un début et une fin ; le relevé
// exporté par l'application se relit de la même façon. Chaque personne du
// fichier est rattachée à un employé (par défaut celui qui porte ce nom).
// L'import ne fait qu'ajouter des plages : une plage déjà enregistrée (même
// employé, jour, début et fin) est sautée, une plage qui en chevauche une
// autre (enregistrée, ou plus haut dans le fichier) aussi ; rien n'est modifié
// ni supprimé. Un fichier complété depuis peut donc être réimporté.
// « Remplacer les heures de cette période » (v15.3) supprime d'abord les plages
// enregistrées des personnes importées, du premier au dernier jour du fichier.

const POINTAGE_IMPORT_NOUVEAU = '__nouveau__';
let pointageImport = null; // fichier analysé : { fichier, feuille, lignes, selection }

// Texte comparable : minuscules, sans accents ni ponctuation
const ptgImportNorm = (v) => String(v ?? '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ptgImportVide = (cell) => !cell || cell.t === 'e' || cell.v === null || cell.v === undefined || String(cell.v).trim() === '';
const ptgImportTexte = (cell) => (ptgImportVide(cell) ? '' : String(typeof cell.v === 'string' ? cell.v : (cell.w ?? cell.v)).trim());

// Jour AAAA-MM-JJ : date Excel (numéro de série) ou texte « 18.05.2026 »,
// « 18/05/26 », « 2026-05-18 ». '' si la cellule est vide, null si illisible.
const ptgImportJour = (cell, date1904 = false) => {
    if (ptgImportVide(cell)) return '';
    let y; let m; let d;
    if (typeof cell.v === 'number') {
        const jour = new Date((date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + Math.floor(cell.v) * 86400000);
        [y, m, d] = [jour.getUTCFullYear(), jour.getUTCMonth() + 1, jour.getUTCDate()];
    } else if (cell.v instanceof Date) {
        [y, m, d] = [cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate()];
    } else {
        const s = String(cell.v).trim();
        const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
        const ch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(s);
        if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
        else if (ch) [y, m, d] = [Number(ch[3]) + (ch[3].length === 2 ? 2000 : 0), Number(ch[2]), Number(ch[1])];
        else return null;
    }
    const jour = new Date(y, m - 1, d, 12);
    return y >= 2000 && y <= 2100 && jour.getMonth() === m - 1 && jour.getDate() === d ? toLocalDayKey(jour.getTime()) : null;
};

// Heure HH:MM : fraction de jour Excel (1 = 24:00, gardé comme une fin à minuit,
// 00:00) ou texte « 9:10 », « 09.10 h », « 9h10 », « 9h ». '' si vide, null si illisible.
const ptgImportHeure = (cell) => {
    if (ptgImportVide(cell)) return '';
    let minutes;
    if (typeof cell.v === 'number') {
        // Au-delà d'un jour, seule une date avec heure (numéro de série) porte une heure
        if (!(cell.v >= 0) || (cell.v > 1 && cell.v < 1000)) return null;
        minutes = Math.round((cell.v - Math.floor(cell.v)) * 1440) % 1440;
    } else if (cell.v instanceof Date) {
        minutes = cell.v.getHours() * 60 + cell.v.getMinutes();
    } else {
        const m = /^(\d{1,2})\s*(?:[:.h]\s*(\d{2}))?(?:[:.]\d{2})?\s*h?$/i.exec(String(cell.v).trim());
        const total = m ? Number(m[1]) * 60 + Number(m[2] || 0) : NaN;
        if (!m || Number(m[2] || 0) > 59 || !(total <= 1440)) return null;
        minutes = total % 1440;
    }
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

// Pause en minutes : nombre de minutes, fraction de jour (< 1) ou texte
// « 30 », « 30 min », « 0:30 ». 0 si vide, null si illisible.
const ptgImportPause = (cell) => {
    if (ptgImportVide(cell)) return 0;
    if (typeof cell.v === 'number') return cell.v >= 0 ? Math.round(cell.v < 1 ? cell.v * 1440 : cell.v) : null;
    const min = /^(\d+)\s*(?:min|mn|m)?$/i.exec(String(cell.v).trim());
    if (min) return Number(min[1]);
    const h = ptgImportHeure(cell);
    return h ? parseHHMM(h) : null;
};

// Colonnes d'une ligne d'en-tête ; null s'il y manque la date, le début ou la fin
const ptgImportColonnes = (ws, r, range) => {
    const entetes = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
        entetes.push({ c, h: ptgImportNorm(ptgImportTexte(ws[XLSX.utils.encode_cell({ r, c })])) });
    }
    const col = (re) => entetes.find(x => x.h && re.test(x.h))?.c ?? -1;
    const cols = {
        date: col(/^(date|jour)\b/),
        debut: col(/\b(debut|arrivee|entree)\b/),
        fin: col(/\b(fin|depart|sortie)\b/),
        employe: col(/\b(employe|employee|personne|collaborat\w*)\b/),
        prenom: col(/\bprenom\b/),
        nom: col(/^nom\b/),
        id: col(/^id$/),
        pause: col(/\bpause\b/),
        note: col(/\b(description|notes?|remarques?|commentaires?|taches?|activites?)\b/)
    };
    return cols.date >= 0 && cols.debut >= 0 && cols.fin >= 0 ? cols : null;
};

// Lignes sous l'en-tête ; celles sans date ni heures (vides, formules sans
// valeur, totaux) sont ignorées, les autres gardent leur numéro de ligne Excel
const ptgImportLignes = (ws, r0, range, cols, date1904) => {
    const lignes = [];
    for (let r = r0 + 1; r <= range.e.r; r++) {
        const cell = (c) => (c >= 0 ? ws[XLSX.utils.encode_cell({ r, c })] : undefined);
        const texte = (c) => ptgImportTexte(cell(c));
        if ([cols.date, cols.debut, cols.fin].every(c => ptgImportVide(cell(c)))) continue;
        const personne = texte(cols.employe) || [texte(cols.prenom), texte(cols.nom)].filter(Boolean).join(' ')
            || (texte(cols.id) ? `ID ${texte(cols.id)}` : '');
        const date = ptgImportJour(cell(cols.date), date1904);
        const heureDebut = ptgImportHeure(cell(cols.debut));
        const heureFin = ptgImportHeure(cell(cols.fin));
        const pause = ptgImportPause(cell(cols.pause));
        let erreur = '';
        if (date === '') erreur = 'date manquante';
        else if (date === null) erreur = 'date illisible';
        else if (!personne) erreur = 'personne manquante';
        else if (heureDebut === '') erreur = 'heure de début manquante';
        else if (heureDebut === null) erreur = 'heure de début illisible';
        else if (heureFin === '') erreur = 'heure de fin manquante';
        else if (heureFin === null) erreur = 'heure de fin illisible';
        else if (heureDebut === heureFin) erreur = 'plage vide';
        else if (pause === null) erreur = 'pause illisible';
        else if (computePointageMinutes(parseHHMM(heureDebut), parseHHMM(heureFin), pause) === null) erreur = 'pause plus longue que la plage';
        lignes.push({
            ligne: r + 1, personne, cle: ptgImportNorm(personne),
            date: date || '', heureDebut: heureDebut || '', heureFin: heureFin || '', pause: pause || 0,
            notes: texte(cols.note), erreur
        });
    }
    return lignes;
};

// Feuille d'heures d'un classeur : la première dont une des 20 premières lignes
// est un en-tête reconnu ; null si aucune
const analyserPointagesExcel = (wb) => {
    const date1904 = !!wb.Workbook?.WBProps?.date1904;
    for (const feuille of wb.SheetNames) {
        const ws = wb.Sheets[feuille];
        if (!ws?.['!ref']) continue;
        const range = XLSX.utils.decode_range(ws['!ref']);
        for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 19); r++) {
            const cols = ptgImportColonnes(ws, r, range);
            if (cols) return { feuille, lignes: ptgImportLignes(ws, r, range, cols, date1904) };
        }
    }
    return null;
};

// Employé d'une personne du fichier : même nom complet, sinon même prénom,
// sinon même nom de famille (actifs d'abord) ; '' si aucun
const ptgImportCorrespondance = (personne, employees) => {
    const cle = ptgImportNorm(personne);
    if (!cle) return '';
    const n = ptgImportNorm;
    const tries = [...employees.filter(e => e.actif), ...employees.filter(e => !e.actif)];
    return (tries.find(e => n(`${e.prenom || ''} ${e.nom || ''}`) === cle || n(`${e.nom || ''} ${e.prenom || ''}`) === cle)
        || tries.find(e => n(e.prenom) === cle)
        || tries.find(e => n(e.nom) === cle))?.id || '';
};

// Sort de chaque ligne, pour un choix d'employés (clé de la personne → id, ''
// pour ne pas importer) et les plages enregistrées `toutes` : nouvelles,
// déjà enregistrées, chevauchements, à corriger, ignorées
const planPointageImport = (lignes, choix, toutes, now = new Date()) => {
    const today = toLocalDayKey(now.getTime());
    const parJour = new Map();
    const ranger = (p) => {
        const k = `${p.employeId}|${p.date}`;
        if (!parJour.has(k)) parJour.set(k, []);
        parJour.get(k).push(p);
    };
    toutes.forEach(ranger);
    const plan = { nouvelles: [], presentes: [], conflits: [], incompletes: [], ecartees: [] };
    lignes.forEach(l => {
        // Personne non importée : ses lignes sont ignorées, même incomplètes
        const employeId = choix.get(l.cle) || '';
        if (l.cle && !employeId) {
            plan.ecartees.push(l);
            return;
        }
        if (l.erreur || l.date > today) {
            plan.incompletes.push({ ...l, motif: l.erreur || 'jour à venir' });
            return;
        }
        const plage = { employeId, date: l.date, heureDebut: l.heureDebut, heureFin: l.heureFin, pause: l.pause };
        if (l.notes) plage.notes = l.notes;
        const voisines = pointageJoursVoisins(l.date)
            .flatMap(d => parJour.get(`${employeId}|${d}`) || []);
        if (voisines.some(p => p.date === l.date && p.heureDebut === l.heureDebut && p.heureFin === l.heureFin)) {
            plan.presentes.push(l);
            return;
        }
        const iv = pointageIntervalle(plage, l.date, now);
        const autre = voisines.find(p => {
            const j = pointageIntervalle(p, l.date, now);
            return j && pointageIntervallesChevauchent(j, iv);
        });
        if (autre) {
            plan.conflits.push({ ...l, avec: autre });
            return;
        }
        plan.nouvelles.push({ ligne: l, plage });
        ranger({ ...plage, ligneFichier: l.ligne });
    });
    return plan;
};

// Plages que le fichier remplace : celles des personnes importées, du premier au
// dernier jour importable du fichier, sauf une plage en cours
const ptgImportRemplacees = (lignes, choix, toutes, now = new Date()) => {
    const { nouvelles } = planPointageImport(lignes, choix, [], now);
    const jours = nouvelles.map(x => x.plage.date).sort();
    const personnes = new Set(nouvelles.map(x => x.plage.employeId));
    const debut = jours[0] || '';
    const fin = jours[jours.length - 1] || '';
    return {
        debut, fin,
        plages: toutes.filter(p => personnes.has(p.employeId) && p.date >= debut && p.date <= fin && (p.heureFin || pointageOubli(p, now)))
    };
};

// Plan de l'import, avec ou sans remplacement ; une plage identique garde sa fiche
const planImportHeures = (imp, choix, toutes, now = new Date()) => {
    if (!imp.remplacer) return { ...planPointageImport(imp.lignes, choix, toutes, now), supprimees: [] };
    const { debut, fin, plages } = ptgImportRemplacees(imp.lignes, choix, toutes, now);
    const retirees = new Set(plages);
    const plan = planPointageImport(imp.lignes, choix, toutes.filter(p => !retirees.has(p)), now);
    plan.nouvelles.forEach(x => {
        const meme = plages.find(p => retirees.has(p) && p.employeId === x.plage.employeId && p.date === x.plage.date
            && p.heureDebut === x.plage.heureDebut && p.heureFin === x.plage.heureFin);
        if (!meme) return;
        retirees.delete(meme);
        x.id = meme.id;
    });
    return { ...plan, supprimees: [...retirees], debut, fin };
};

// Menu de chaque personne : clé → valeur choisie ; puis employé visé (un
// nouvel employé est propre à chaque personne)
const lireSelectionImport = (form) => new Map([...form.querySelectorAll('select[data-cle]')]
    .map(s => [s.getAttribute('data-cle'), s.value]));
const choixImport = (selection) => new Map([...selection]
    .map(([cle, v]) => [cle, v === POINTAGE_IMPORT_NOUVEAU ? `${POINTAGE_IMPORT_NOUVEAU}${cle}` : v]));

// Champ de fichier commun au bouton de la page et à la palette
const ouvrirImportPointages = () => {
    let input = document.getElementById('pointageImportFile');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'pointageImportFile';
        input.accept = '.xlsx,.xlsm,.xls,.ods,.csv';
        input.hidden = true;
        input.setAttribute('data-change', 'pointage-import-fichier');
        document.body.appendChild(input);
    }
    input.click();
};

const lirePointagesExcel = async (input) => {
    const fichier = input.files?.[0];
    input.value = ''; // le même fichier, complété, pourra être choisi à nouveau
    if (!fichier) return;
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    let analyse;
    try {
        analyse = analyserPointagesExcel(XLSX.read(await fichier.arrayBuffer(), { type: 'array' }));
    } catch (e) {
        console.error('Import des heures :', e);
        showToast('Fichier illisible', 'error');
        return;
    }
    if (!analyse) {
        showToast('Aucune feuille avec les colonnes Date, Heure début et Heure fin', 'error');
        return;
    }
    if (analyse.lignes.length === 0) {
        showToast('Aucune heure dans ce fichier', 'warning');
        return;
    }
    pointageImport = { fichier: fichier.name, ...analyse, selection: null };
    showPointageImportModal();
};

// Fenêtre « Importer des heures » : personnes du fichier et employé de chacune,
// puis le bilan de l'import
const showPointageImportModal = () => {
    const imp = pointageImport;
    if (!imp) return;
    const employees = DB.get('employees') || [];
    const tries = [...employees.filter(e => e.actif), ...employees.filter(e => !e.actif)];
    const nomDe = (e) => `${e.prenom || ''} ${e.nom || ''}`.trim() || 'Employé';
    const personnes = [];
    imp.lignes.forEach(l => {
        if (!l.cle) return;
        const p = personnes.find(x => x.cle === l.cle);
        if (p) p.lignes++;
        else personnes.push({ cle: l.cle, nom: l.personne, lignes: 1 });
    });
    personnes.sort((a, b) => b.lignes - a.lignes);
    const dates = imp.lignes.map(l => l.date).filter(Boolean).sort();
    const periode = dates.length ? `${formatDate(dates[0])} – ${formatDate(dates[dates.length - 1])}` : '';
    const personneHtml = (p) => {
        const defaut = ptgImportCorrespondance(p.nom, employees);
        const valeurs = new Set(['', ...employees.map(e => e.id), ...(defaut ? [] : [POINTAGE_IMPORT_NOUVEAU])]);
        const memo = imp.selection?.get(p.cle);
        const choisi = memo !== undefined && valeurs.has(memo) ? memo : defaut;
        const option = (value, label) => `<option value="${escapeHtml(value)}"${value === choisi ? ' selected' : ''}>${escapeHtml(label)}</option>`;
        return `
            <li class="ptg-row ptg-import-person">
                <span class="ptg-row-main">
                    <span class="ptg-row-name">${escapeHtml(p.nom)}</span>
                    <span class="ptg-row-sub" data-role="sub"></span>
                </span>
                <select data-cle="${escapeHtml(p.cle)}" data-change="pointage-import-personne" aria-label="${escapeHtml(`Employé pour ${p.nom}`)}">
                    ${option('', 'Ne pas importer')}
                    ${tries.map(e => option(e.id, `${nomDe(e)}${e.actif ? '' : ' (inactif)'}`)).join('')}
                    ${defaut ? '' : option(POINTAGE_IMPORT_NOUVEAU, `Nouvel employé « ${p.nom} »`)}
                </select>
            </li>`;
    };
    modal.show('Importer des heures', `
        <form id="pointageImportForm" class="ptg-import" novalidate>
            <p class="ptg-import-file">
                <strong>${escapeHtml(imp.fichier)}</strong>
                <span>${escapeHtml([imp.feuille, dashPlural(imp.lignes.length, 'ligne'), periode].filter(Boolean).join(' · '))}</span>
            </p>
            ${personnes.length ? `<ul class="ptg-list ptg-import-people">${personnes.map(personneHtml).join('')}</ul>` : ''}
            ${(DB.get('pointages') || []).length ? `<label class="cpt-check"><input type="checkbox" id="ptgImpRemplacer" data-change="pointage-import-personne"${imp.remplacer ? ' checked' : ''}> Remplacer les heures de cette période</label>` : ''}
            <dl class="ptg-import-bilan" id="ptgImpBilan"></dl>
            <div id="ptgImpVerifier"></div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary ptg-import-ok" id="ptgImpOk" data-click="pointage-import-confirmer">Importer</button>
    `);
    majPointageImport();
};

// Bilan recalculé à chaque choix, sur les plages enregistrées à cet instant
const majPointageImport = () => {
    const imp = pointageImport;
    const form = document.getElementById('pointageImportForm');
    if (!imp || !form) return;
    const now = new Date();
    imp.selection = lireSelectionImport(form);
    imp.remplacer = !!document.getElementById('ptgImpRemplacer')?.checked;
    const plan = planImportHeures(imp, choixImport(imp.selection), DB.get('pointages') || [], now);
    const duree = (liste) => twinFmtDuration(liste.reduce((s, x) => s + pointageDuree(x.plage, now), 0));
    form.querySelectorAll('select[data-cle]').forEach(sel => {
        const cle = sel.getAttribute('data-cle');
        const sub = sel.closest('.ptg-import-person')?.querySelector('[data-role="sub"]');
        if (!sub) return;
        const siennes = plan.nouvelles.filter(x => x.ligne.cle === cle);
        sub.textContent = !sel.value
            ? dashPlural(imp.lignes.filter(l => l.cle === cle).length, 'ligne')
            : siennes.length ? `${dashPlural(siennes.length, 'plage')} · ${duree(siennes)}` : 'Rien de nouveau';
    });

    const rang = (label, valeur) => `<div class="ptg-import-bilan-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(valeur)}</dd></div>`;
    const bilan = document.getElementById('ptgImpBilan');
    if (bilan) {
        bilan.innerHTML = [
            rang('À importer', plan.nouvelles.length ? `${dashPlural(plan.nouvelles.length, 'plage')} · ${duree(plan.nouvelles)}` : 'aucune plage'),
            plan.supprimees.length ? rang('À supprimer', dashPlural(plan.supprimees.length, 'plage')) : '',
            plan.presentes.length ? rang('Déjà enregistrées', twinFmtInt(plan.presentes.length)) : '',
            plan.conflits.length ? rang('Chevauchements', twinFmtInt(plan.conflits.length)) : '',
            plan.incompletes.length ? rang('À corriger', twinFmtInt(plan.incompletes.length)) : '',
            plan.ecartees.length ? rang('Ignorées', dashPlural(plan.ecartees.length, 'ligne')) : ''
        ].join('');
    }

    // Chevauchements et lignes à corriger, dans l'ordre du fichier
    const chevauche = (l) => {
        const p = l.avec;
        const quand = p.date !== l.date ? ` du ${formatDate(p.date)}` : '';
        return p.ligneFichier
            ? `chevauche la ligne ${p.ligneFichier} (${pointagePlageLabel(p)}${quand})`
            : `chevauche la plage ${pointagePlageLabel(p)}${quand} déjà enregistrée`;
    };
    const items = [
        ...plan.conflits.map(l => ({ l, motif: chevauche(l) })),
        ...plan.incompletes.map(l => ({ l, motif: l.motif }))
    ].sort((a, b) => a.l.ligne - b.l.ligne);
    const zone = document.getElementById('ptgImpVerifier');
    if (zone) {
        const ouvert = !!zone.querySelector('details')?.open;
        zone.innerHTML = items.length ? `
            <details class="ptg-import-details"${ouvert ? ' open' : ''}>
                <summary>Lignes à vérifier <span class="stock-section-meta">${twinFmtInt(items.length)}</span></summary>
                <ul class="ptg-import-issues">${items.map(({ l, motif }) => `
                    <li>
                        <span>${escapeHtml([`Ligne ${l.ligne}`, l.personne, l.date ? formatDate(l.date) : '', l.heureDebut && l.heureFin ? `${l.heureDebut} – ${l.heureFin}` : ''].filter(Boolean).join(' · '))}</span>
                        <span class="ptg-import-issue-why">${escapeHtml(motif)}</span>
                    </li>`).join('')}
                </ul>
            </details>` : '';
    }

    const ok = document.getElementById('ptgImpOk');
    if (ok) {
        ok.disabled = plan.nouvelles.length === 0;
        ok.textContent = imp.remplacer ? 'Remplacer les heures' : plan.nouvelles.length ? `Importer ${dashPlural(plan.nouvelles.length, 'plage')}` : 'Importer';
    }
};

const importerPointagesExcel = async () => {
    const imp = pointageImport;
    const form = document.getElementById('pointageImportForm');
    if (!imp || !form) return;
    const now = new Date();
    const selection = lireSelectionImport(form);
    imp.selection = selection;
    imp.remplacer = !!document.getElementById('ptgImpRemplacer')?.checked;
    const prevu = planImportHeures(imp, choixImport(selection), DB.get('pointages') || [], now);
    if (prevu.nouvelles.length && prevu.supprimees.length) {
        const session = _appSessionGen;
        const rejetees = prevu.incompletes.length + prevu.conflits.length;
        const ok = await confirmDialog(`Remplacer les heures du ${formatDate(prevu.debut)} au ${formatDate(prevu.fin)} ? `
            + `${dashPlural(prevu.supprimees.length, 'plage supprimée', 'plages supprimées')}, ${twinFmtInt(prevu.nouvelles.length)} dans le fichier.`
            + (rejetees ? ` ${dashPlural(rejetees, 'ligne à vérifier ne sera pas importée', 'lignes à vérifier ne seront pas importées')}.` : ''),
        { danger: true, confirmLabel: 'Remplacer', sauvegarde: true });
        if (session !== _appSessionGen) return;
        if (!ok) {
            showPointageImportModal();
            return;
        }
    }
    // Relecture au moment d'importer : les employés et les plages ajoutés ou
    // retirés entre-temps (ici ou sur un autre appareil) sont pris en compte
    const employees = DB.get('employees') || [];
    if ([...selection.values()].some(v => v && v !== POINTAGE_IMPORT_NOUVEAU && !employees.some(e => e.id === v))) {
        showToast('Un employé choisi a été supprimé sur un autre appareil : vérifiez les correspondances', 'error');
        showPointageImportModal();
        return;
    }
    const toutes = DB.get('pointages') || [];
    const plan = planImportHeures(imp, choixImport(selection), toutes, now);
    if (plan.nouvelles.length === 0) {
        showToast('Aucune nouvelle plage à importer', 'warning');
        majPointageImport();
        return;
    }
    // Nouveaux employés : seulement ceux qui ont des plages à importer
    const crees = new Map();
    plan.nouvelles.forEach(({ ligne, plage }) => {
        if (!plage.employeId.startsWith(POINTAGE_IMPORT_NOUVEAU) || crees.has(plage.employeId)) return;
        const [prenom, ...nom] = ligne.personne.split(/\s+/);
        crees.set(plage.employeId, { id: generateId(), nom: nom.join(' '), prenom, actif: true });
    });
    const nouvelles = plan.nouvelles.map(({ id, plage }) => ({
        id: id || generateId(), ...plage, employeId: crees.get(plage.employeId)?.id || plage.employeId
    }));
    const retirees = new Set([...plan.supprimees.map(p => p.id), ...nouvelles.map(p => p.id)]);
    const changements = { pointages: [...toutes.filter(p => !retirees.has(p.id)), ...nouvelles] };
    if (crees.size) changements.employees = [...employees, ...crees.values()];
    if (!DB.setMany(changements, imp.remplacer ? 'remplacement des heures' : 'import des heures')) return;

    pointageImport = null;
    modal.hide();
    showToast([
        dashPlural(nouvelles.length, 'plage importée', 'plages importées'),
        plan.supprimees.length ? dashPlural(plan.supprimees.length, 'supprimée') : '',
        crees.size ? dashPlural(crees.size, 'employé créé', 'employés créés') : '',
        'synchronisation en attente'
    ].filter(Boolean).join(' · '));
    pointageAfficherJour(nouvelles.reduce((max, p) => (p.date > max ? p.date : max), ''));
    renderCurrentView();
};
