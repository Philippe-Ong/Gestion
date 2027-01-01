// =============================================================================
// Comptabilité — saisie : écritures du journal, règlement d'une facture ou d'une
// dette, pièce, exercice (données de base, plan comptable, bilan d'ouverture).
// =============================================================================

// --- Saisie d'une écriture ---
const comptaOptionsComptes = (ex, choisi, { vide = true, classes = null } = {}) => {
    const comptes = (ex.comptes || []).filter(comptaCompteActif);
    const num = comptaNum(choisi);
    const connu = comptes.some(c => comptaNum(c.numero) === num);
    const groupes = COMPTA_CLASSES.filter(cl => !classes || classes.includes(cl.id)).map(cl => {
        const liste = comptes.filter(c => c.classe === cl.id);
        return liste.length ? `<optgroup label="${escapeHtml(cl.label)}">${liste.map(c => `<option value="${escapeHtml(comptaNum(c.numero))}"${comptaNum(c.numero) === num ? ' selected' : ''}>${escapeHtml(`${c.numero} ${c.nom}`)}</option>`).join('')}</optgroup>` : '';
    }).join('');
    return `${vide ? '<option value="">Choisir un compte</option>' : ''}${num && !connu ? `<option value="${escapeHtml(num)}" selected>${escapeHtml(`${num} (compte inconnu)`)}</option>` : ''}${groupes}`;
};

// Écriture de départ de la fenêtre : la source (copie), une copie sans pièce ni
// règlement pour une duplication, ou une écriture vide. Une écriture nouvelle ou
// dupliquée reprend la dernière date saisie si elle est dans l'exercice, sinon
// aujourd'hui, sinon la fin de l'exercice.
const comptaEcritureDepart = (ex, source, dupliquer) => {
    const today = getLocalDateISOString();
    const dateDefaut = comptaDerniereDate && comptaDerniereDate >= ex.debut && comptaDerniereDate <= ex.fin
        ? comptaDerniereDate : (today >= ex.debut && today <= ex.fin ? today : ex.fin);
    const e = source ? { ...source } : { date: dateDefaut, debit: '', credit: '', libelle: '', montant: '', montantEur: '' };
    if (dupliquer) { e.date = dateDefaut; delete e.regle; delete e.reglements; delete e.piece; }
    return e;
};

// Changer de date recharge les comptes de l'exercice de cette date ; Entrée enregistre ;
// les montants sont remis au format suisse en quittant le champ
const brancherComptaEcritureForm = (form, edition) => {
    form.elements.date.addEventListener('change', () => {
        const exercice = comptaExercicePourDate(form.elements.date.value);
        if (!exercice) return;
        for (const champ of ['debit', 'credit']) {
            const select = form.elements[champ];
            select.innerHTML = comptaOptionsComptes(exercice, select.value);
        }
        majComptaEcriturePiece();
    });
    suivreComptaExerciceManquant(form);
    form.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || ev.isComposing || !ev.target.matches?.('input')) return;
        ev.preventDefault();
        enregistrerComptaEcriture({ suite: !edition });
    });
    form.addEventListener('focusout', (ev) => {
        if (!ev.target.matches?.('#cptEcrMontant, #cptEcrEur')) return;
        const v = comptaLireMontant(ev.target.value);
        if (v !== null && ev.target.value.trim()) ev.target.value = comptaFmt(v);
    });
};

const showComptaEcritureModal = ({ id = '', dupliquer = false } = {}) => {
    const ex = comptaExerciceCourant();
    if (!ex) return;
    const toutes = DB.get('compta_ecritures') || [];
    const source = id ? toutes.find(e => e.id === id) : null;
    if (id && !source) {
        showToast('Écriture introuvable (supprimée sur un autre appareil ?)', 'error');
        renderCurrentView();
        return;
    }
    const edition = !!source && !dupliquer;
    const exE = edition ? (comptaExercices().find(x => x.annee === source.annee) || ex) : ex;
    const e = comptaEcritureDepart(ex, source, dupliquer);
    const titre = edition ? `Écriture · ${comptaNumeroAffiche(source, exE.annee)}` : 'Nouvelle écriture';
    const libelles = [...new Set(comptaEcrituresDe(ex.annee, toutes).sort((a, b) => b.ligne - a.ligne).map(x => String(x.libelle || '').trim()).filter(Boolean))].slice(0, 300);
    modal.show(titre, `
        <form id="comptaEcrForm" class="cpt-form cpt-ecr" data-id="${edition ? escapeHtml(source.id) : ''}" novalidate>
            <div class="form-group cpt-ecr-date">
                <label for="cptEcrDate">Date</label>
                <input type="date" id="cptEcrDate" name="date" value="${escapeHtml(e.date || '')}" required>
            </div>
            <div class="cpt-ecr-paire">
                <div class="form-group">
                    <label for="cptEcrDebit">Débit</label>
                    <select id="cptEcrDebit" name="debit" data-change="compta-ecr-comptes">${comptaOptionsComptes(exE, e.debit)}</select>
                </div>
                <span class="cpt-ecr-fleche" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></span>
                <div class="form-group">
                    <label for="cptEcrCredit">Crédit</label>
                    <select id="cptEcrCredit" name="credit" data-change="compta-ecr-comptes">${comptaOptionsComptes(exE, e.credit)}</select>
                </div>
            </div>
            <div class="form-group">
                <label for="cptEcrLibelle">Libellé</label>
                <input type="text" id="cptEcrLibelle" name="libelle" value="${escapeHtml(e.libelle || '')}" list="cptEcrLibelles" autocomplete="off">
                <datalist id="cptEcrLibelles">${libelles.map(l => `<option value="${escapeHtml(l)}"></option>`).join('')}</datalist>
            </div>
            <div class="cpt-ecr-montants">
                <div class="form-group">
                    <label for="cptEcrMontant">Montant</label>
                    <div class="cpt-montant"><input type="text" id="cptEcrMontant" name="montant" inputmode="decimal" autocomplete="off" value="${e.montant === '' || e.montant === undefined ? '' : escapeHtml(comptaFmt(e.montant))}" placeholder="0,00" required><span class="cpt-montant-unite" aria-hidden="true">CHF</span></div>
                </div>
                <div class="form-group" id="cptEcrEurGroupe"${Number(e.montantEur) ? '' : ' hidden'}>
                    <label for="cptEcrEur">Montant en euros</label>
                    <div class="cpt-montant"><input type="text" id="cptEcrEur" name="montantEur" inputmode="decimal" autocomplete="off" value="${Number(e.montantEur) ? escapeHtml(comptaFmt(e.montantEur)) : ''}" placeholder="0,00"><span class="cpt-montant-unite" aria-hidden="true">EUR</span></div>
                </div>
                ${Number(e.montantEur) ? '' : '<button type="button" class="btn btn-ghost btn-sm cpt-ecr-eur" data-click="compta-ecr-eur">+ EUR</button>'}
            </div>
            <div id="cptEcrPiece"></div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        ${edition ? '' : '<button type="button" class="btn btn-secondary" data-click="compta-ecriture-enregistrer" data-suite="1">Enregistrer et nouvelle</button>'}
        <button type="button" class="btn btn-primary" data-click="compta-ecriture-enregistrer">Enregistrer</button>
    `);
    const form = document.getElementById('comptaEcrForm');
    if (form) {
        form.__piece = e.piece || null;
        form.__initiale = edition ? source : null;
        form.__regle = edition ? toutes.find(x => comptaLieeAuPaiement(x, source.id))?.id || '' : '';
        brancherComptaEcritureForm(form, edition);
    }
    majComptaEcriturePiece();
    if (!edition) setTimeout(() => document.getElementById(e.date ? (e.debit ? 'cptEcrMontant' : 'cptEcrDebit') : 'cptEcrDate')?.focus(), 30);
};

// Champs de pièce selon les comptes choisis : client d'une facture, objet d'une
// dette, ou facture / dette que l'écriture règle
const majComptaEcriturePiece = () => {
    const form = document.getElementById('comptaEcrForm');
    const zone = document.getElementById('cptEcrPiece');
    if (!form || !zone) return;
    const ex = comptaExercicePourDate(form.elements.date.value) || comptaExerciceCourant();
    if (!ex) return;
    const debit = form.elements.debit.value;
    const credit = form.elements.credit.value;
    const id = form.getAttribute('data-id') || '';
    const piece = form.__piece || {};
    const garde = (name) => zone.querySelector(`[name="${name}"]`)?.value;
    const val = (name, defaut) => escapeHtml(garde(name) ?? defaut ?? '');
    const html = [];
    if (debit && debit === comptaNum(ex.compteCreances)) {
        html.push(`
            <fieldset class="cpt-ecr-piece">
                <legend>Facture client</legend>
                <div class="form-row">
                    <div class="form-group"><label for="cptPieceTexte">Client</label><input type="text" id="cptPieceTexte" name="pieceTexte" value="${val('pieceTexte', piece.texte)}"></div>
                    <div class="form-group"><label for="cptPieceEcheance">Payable jusqu'à</label><input type="date" id="cptPieceEcheance" name="pieceEcheance" value="${val('pieceEcheance', piece.echeance)}"></div>
                </div>
            </fieldset>`);
    }
    if (credit && credit === comptaNum(ex.compteDettes)) {
        html.push(`
            <fieldset class="cpt-ecr-piece">
                <legend>Dette</legend>
                <div class="form-row">
                    <div class="form-group"><label for="cptPieceTexte2">Objet</label><input type="text" id="cptPieceTexte2" name="pieceTexte" value="${val('pieceTexte', piece.texte)}"></div>
                    <div class="form-group"><label for="cptPieceTiers">En faveur de</label><input type="text" id="cptPieceTiers" name="pieceTiers" value="${val('pieceTiers', piece.tiers)}"></div>
                </div>
            </fieldset>`);
    }
    const choixRegle = (type, label) => {
        const toutes = DB.get('compta_ecritures') || [];
        const exercices = comptaExercices();
        const dernier = exercices[exercices.length - 1] || ex;
        const ouvertes = comptaPiecesOuvertes(dernier, type, toutes, exercices);
        const lie = form.__regle ? toutes.find(x => x.id === form.__regle) : null;
        const liste = lie && !ouvertes.includes(lie) ? [lie, ...ouvertes] : ouvertes;
        const choisi = garde('regle') ?? (lie?.id || '');
        const attentes = comptaNumerosEnAttente();
        return `
            <fieldset class="cpt-ecr-piece">
                <legend>Règlement</legend>
                <div class="form-group">
                <label for="cptEcrRegle">${escapeHtml(label)}</label>
                <select id="cptEcrRegle" name="regle" data-change="compta-ecr-regle">
                    <option value="">Aucune</option>
                    ${liste.filter(x => x.id !== id).map(x => `<option value="${escapeHtml(x.id)}"${x.id === choisi ? ' selected' : ''}>${escapeHtml(`${comptaNumeroAffiche(x, ex.annee, attentes)} · ${comptaDate(x.date)} · ${comptaPieceTexte(x, type)} · ${comptaFmt(comptaSoldePiece(x, toutes).solde)}`)}</option>`).join('')}
                </select>
                </div>
            </fieldset>`;
    };
    if (credit && credit === comptaNum(ex.compteCreances)) html.push(choixRegle('creance', 'Facture réglée'));
    if (debit && debit === comptaNum(ex.compteDettes)) html.push(choixRegle('dette', 'Dette réglée'));
    zone.innerHTML = html.join('');
};

// Choix d'une facture ou d'une dette réglée : montant et libellé proposés
const preRemplirComptaReglement = () => {
    const form = document.getElementById('comptaEcrForm');
    const ex = comptaExercicePourDate(form?.elements.date.value) || comptaExerciceCourant();
    if (!form || !ex) return;
    const toutes = DB.get('compta_ecritures');
    const cible = toutes.find(x => x.id === form.elements.regle?.value);
    if (!cible) return;
    const type = comptaNum(form.elements.credit.value) === comptaNum(ex.compteCreances) ? 'creance' : 'dette';
    if (!form.elements.montant.value) form.elements.montant.value = comptaFmt(comptaSoldePiece(cible, toutes).solde);
    if (!form.elements.libelle.value.trim()) form.elements.libelle.value = comptaLibelleReglement(cible, type, ex.annee);
};

const comptaLibelleReglement = (piece, type, annee) => {
    const ref = `${comptaNumeroPiece(piece, annee)} du ${comptaDateCourte(piece.date)}`;
    return type === 'creance' ? `${comptaPieceTexte(piece, 'creance')} paye la facture ${ref}` : `paiement facture ${ref}`;
};

const lireComptaEcritureForm = (form) => {
    const montant = String(form.elements.montant.value).trim();
    const eur = String(form.elements.montantEur.value).trim();
    return {
        date: form.elements.date.value,
        debit: comptaNum(form.elements.debit.value),
        credit: comptaNum(form.elements.credit.value),
        libelle: form.elements.libelle.value.trim(),
        montant: montant === '' ? NaN : (comptaLireMontant(montant) ?? NaN),
        montantEur: eur === '' ? null : (comptaLireMontant(eur) ?? NaN),
        pieceTexte: form.elements.pieceTexte?.value.trim(),
        pieceEcheance: form.elements.pieceEcheance?.value || '',
        pieceTiers: form.elements.pieceTiers?.value.trim(),
        regle: form.elements.regle?.value || ''
    };
};

const enregistrerComptaEcriture = ({ suite = false } = {}) => {
    const form = document.getElementById('comptaEcrForm');
    if (!form) return;
    const v = lireComptaEcritureForm(form);
    const exercices = comptaExercices();
    if (!comptaIsoValide(v.date)) { showToast('Date invalide', 'error'); form.elements.date.focus(); return; }
    const exE = comptaExercicePourDate(v.date, exercices);
    if (!exE) { showToast(`Aucun exercice pour le ${comptaDate(v.date)}`, 'error'); form.elements.date.focus(); return; }
    if (!v.debit || !v.credit) { showToast('Choisissez le compte au débit et au crédit', 'error'); return; }
    if (v.debit === v.credit) { showToast('Le débit et le crédit doivent être deux comptes différents', 'error'); return; }
    if (!Number.isFinite(v.montant) || v.montant === 0) { showToast('Montant invalide', 'error'); form.elements.montant.focus(); return; }
    if (v.montantEur !== null && !Number.isFinite(v.montantEur)) { showToast('Montant en euros invalide', 'error'); form.elements.montantEur.focus(); return; }

    // Relecture au moment d'écrire (autre appareil)
    const toutes = DB.get('compta_ecritures') || [];
    const id = form.getAttribute('data-id') || '';
    const avant = id ? toutes.find(x => x.id === id) : null;
    if (id && !avant) { showToast('Écriture supprimée sur un autre appareil', 'error'); modal.hide(); renderCurrentView(); return; }
    if (avant && form.__initiale && (!v11Equal(avant, form.__initiale) ||
        (toutes.find(x => comptaLieeAuPaiement(x, id))?.id || '') !== form.__regle)) {
        showToast('Cette écriture a changé. Rouvrez le journal pour la vérifier.', 'warning');
        return;
    }
    const changeExercice = avant && avant.annee !== exE.annee;
    const ligne = avant && !changeExercice ? avant.ligne : comptaProchaineLigne(exE.annee, toutes);
    if (ligne > COMPTA_XLSX.journal[1]) { showToast(`Le journal ${exE.annee} est plein (${COMPTA_XLSX.journal[1] - COMPTA_XLSX.journal[0] + 1} écritures)`, 'error'); return; }

    const ecriture = { ...(avant || {}), id: avant?.id || generateId(), annee: exE.annee, ligne, date: v.date, debit: v.debit, credit: v.credit, libelle: v.libelle, montant: v.montant };
    if (v.montantEur) ecriture.montantEur = v.montantEur; else delete ecriture.montantEur;
    if (comptaEstFacture(ecriture, exE) || comptaEstDette(ecriture, exE)) {
        const piece = { ...(ecriture.piece || {}) };
        if (v.pieceTexte !== undefined) piece.texte = v.pieceTexte;
        if (comptaEstFacture(ecriture, exE)) piece.echeance = v.pieceEcheance;
        if (v.pieceTiers !== undefined) piece.tiers = v.pieceTiers;
        Object.keys(piece).forEach(k => { if (!piece[k]) delete piece[k]; });
        if (Object.keys(piece).length) ecriture.piece = piece; else delete ecriture.piece;
    }
    const liees = toutes.filter(x => comptaLieeAuPaiement(x, id));
    if (liees.length > 1 || (liees.length && !form.elements.regle)) {
        showToast('Vérifiez les pièces liées avant de modifier les comptes du règlement.', 'error');
        return;
    }
    const estPaiement = !!v.regle || liees.length > 0;
    if (avant && (avant.regle || avant.reglements?.length) && (estPaiement || changeExercice ||
        ['date', 'montant', 'debit', 'credit'].some(k => String(avant[k]) !== String(ecriture[k])))) {
        showToast('Vérifiez les règlements liés avant de modifier cette pièce.', 'error');
        return;
    }
    if (estPaiement) {
        if (!comptaEnregistrerPaiement(toutes, ecriture, v.regle, exercices)) return;
    } else {
        const suivantes = avant ? toutes.map(x => x.id === id ? ecriture : x) : [...toutes, ecriture];
        if (!DB.setMany({ compta_ecritures: suivantes }, 'saisie d’écriture')) return;
    }
    comptaDerniereDate = v.date;
    if (exE.annee !== comptaExerciceCourant()?.annee) DB.setFilter('compta_annee', String(exE.annee));
    if (estPaiement) showToast('Règlement en attente de synchronisation.', 'warning');
    else if (!avant || changeExercice) showToast('Écriture enregistrée. Numéro en attente de synchronisation.', 'warning');
    else showToast('Modification de l’écriture en attente de synchronisation.');
    renderCurrentView();
    if (suite) showComptaEcritureModal();
    else modal.hide();
};

const supprimerComptaEcriture = async (id) => {
    const e = (DB.get('compta_ecritures') || []).find(x => x.id === id);
    if (!e) return;
    if (e.regle?.ecritureId || e.reglements?.length) {
        showToast('Cette pièce a des paiements liés. Vérifiez ces écritures avant de la supprimer.', 'error');
        return;
    }
    const ok = await confirmDialog(`Supprimer l'écriture n° ${e.ligne} (${comptaFmt(e.montant)} CHF) ?`, { danger: true, confirmLabel: 'Supprimer' });
    if (!ok) return;
    const toutes = DB.get('compta_ecritures') || [];
    if (!v11Equal(e, toutes.find(x => x.id === id))) {
        showToast('Cette écriture a changé. Rouvrez le journal avant de la supprimer.', 'warning');
        return;
    }
    if (toutes.some(x => comptaLieeAuPaiement(x, id))) {
        if (!comptaEnregistrerPaiement(toutes, null, '', comptaExercices(), id)) return;
        showToast('Suppression du règlement en attente de synchronisation.', 'warning');
    } else {
        if (!DB.set('compta_ecritures', toutes.filter(x => x.id !== id))) return;
        showToast(`Écriture n° ${e.ligne} supprimée`);
    }
    renderCurrentView();
};

const renumeroterComptaEcriture = (id) => {
    const toutes = DB.get('compta_ecritures') || [];
    const e = toutes.find(x => x.id === id);
    if (!e) return;
    const ligne = comptaProchaineLigne(e.annee, toutes);
    if (ligne > COMPTA_XLSX.journal[1]) {
        showToast(`Le journal ${e.annee} est plein.`, 'error');
        return;
    }
    if (!DB.setMany({ compta_ecritures: toutes.map(x => x.id === id ? { ...x, ligne } : x) }, 'renumérotation du journal')) return;
    showToast('Nouveau numéro en attente de synchronisation.', 'warning');
    renderCurrentView();
};

// --- Règlement d'une facture ou d'une dette depuis sa liste ------------------------------
const showComptaReglerModal = (id) => {
    const ex = comptaExerciceCourant();
    const toutes = DB.get('compta_ecritures');
    const piece = toutes.find(x => x.id === id);
    if (!ex || !piece) return;
    const etat = comptaSoldePiece(piece, toutes);
    if (etat.solde <= 0) { showToast('Aucun solde à régler.', 'warning'); return; }
    const exP = comptaExercices().find(x => x.annee === piece.annee);
    if (!exP) { showToast('Exercice de la pièce introuvable.', 'error'); return; }
    const type = comptaEstFacture(piece, exP) ? 'creance' : 'dette';
    const today = getLocalDateISOString();
    const exercicePaiement = comptaExercicePourDate(today) || ex;
    const compteDefaut = comptaNum(exercicePaiement.compteBanque) || '';
    modal.show(`${type === 'creance' ? 'Encaisser la facture' : 'Payer la dette'} · ${comptaNumeroAffiche(piece, ex.annee)}`, `
        <form id="comptaReglerForm" class="cpt-form cpt-ecr" data-id="${escapeHtml(piece.id)}" novalidate>
            <p class="cpt-form-resume"><strong>${escapeHtml(comptaPieceTexte(piece, type))}</strong><span>${escapeHtml(`${comptaDate(piece.date)} · total ${comptaFmt(piece.montant)} CHF · reste ${comptaFmt(etat.solde)} CHF`)}</span></p>
            <div class="form-row">
                <div class="form-group"><label for="cptRegDate">Date</label><input type="date" id="cptRegDate" name="date" value="${escapeHtml(today)}" required></div>
                <div class="form-group"><label for="cptRegMontant">Acompte ou solde</label><div class="cpt-montant"><input type="text" id="cptRegMontant" name="montant" inputmode="decimal" autocomplete="off" value="${escapeHtml(comptaFmt(etat.solde))}" required><span class="cpt-montant-unite" aria-hidden="true">CHF</span></div></div>
            </div>
            <div class="form-group">
                <label for="cptRegCompte">${type === 'creance' ? 'Encaissé sur' : 'Payé depuis'}</label>
                <select id="cptRegCompte" name="compte">${comptaOptionsComptes(exercicePaiement, compteDefaut, { vide: false, classes: ['actif', 'passif'] })}</select>
            </div>
            <div class="form-group">
                <label for="cptRegLibelle">Libellé</label>
                <input type="text" id="cptRegLibelle" name="libelle" value="${escapeHtml(comptaLibelleReglement(piece, type, exercicePaiement.annee))}">
            </div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="compta-regler-enregistrer">Enregistrer</button>
    `);
    const form = document.getElementById('comptaReglerForm');
    if (form) {
        form.pieceInitiale = piece;
        form.elements.date.addEventListener('change', () => {
            const exercice = comptaExercicePourDate(form.elements.date.value);
            if (exercice) form.elements.compte.innerHTML = comptaOptionsComptes(exercice, exercice.compteBanque, { vide: false, classes: ['actif', 'passif'] });
        });
        suivreComptaExerciceManquant(form);
    }
};

const enregistrerComptaReglement = () => {
    const form = document.getElementById('comptaReglerForm');
    if (!form) return;
    const id = form.getAttribute('data-id');
    const date = form.elements.date.value;
    const montant = comptaLireMontant(form.elements.montant.value) || 0;
    const compte = comptaNum(form.elements.compte.value);
    const libelle = form.elements.libelle.value.trim();
    const exercices = comptaExercices();
    if (!comptaIsoValide(date)) { showToast('Date invalide', 'error'); return; }
    const exE = comptaExercicePourDate(date, exercices);
    if (!exE) { showToast(`Aucun exercice pour le ${comptaDate(date)}`, 'error'); return; }
    if (!montant) { showToast('Montant invalide', 'error'); return; }
    if (!compte) { showToast('Choisissez un compte', 'error'); return; }
    const toutes = DB.get('compta_ecritures') || [];
    const piece = toutes.find(x => x.id === id);
    if (!piece) { showToast('Pièce supprimée sur un autre appareil', 'error'); modal.hide(); renderCurrentView(); return; }
    if (form.pieceInitiale && !v11Equal(form.pieceInitiale, piece)) {
        showToast('La pièce ou son solde a changé. Rouvrez le règlement.', 'warning');
        return;
    }
    const exP = exercices.find(x => x.annee === piece.annee);
    if (!exP) { showToast('Exercice de la pièce introuvable.', 'error'); return; }
    const estC = comptaEstFacture(piece, exP);
    const ligne = comptaProchaineLigne(exE.annee, toutes);
    if (ligne > COMPTA_XLSX.journal[1]) { showToast(`Le journal ${exE.annee} est plein`, 'error'); return; }
    const ecriture = {
        id: generateId(), annee: exE.annee, ligne, date, libelle, montant,
        debit: estC ? compte : comptaNum(exE.compteDettes),
        credit: estC ? comptaNum(exE.compteCreances) : compte
    };
    if (!comptaEnregistrerPaiement(toutes, ecriture, id, exercices)) return;
    const reste = comptaRound(comptaSoldePiece(piece, toutes).solde - montant);
    modal.hide();
    showToast(`Règlement en attente de synchronisation · ${reste ? 'reste ' + comptaFmt(reste) + ' CHF' : 'pièce soldée'}`, 'warning');
    renderCurrentView();
};

const marquerComptaRegle = (id) => {
    const toutes = DB.get('compta_ecritures') || [];
    const piece = toutes.find(x => x.id === id);
    if (!piece || piece.regle || piece.reglements?.length) {
        showToast('Vérifiez le solde et les paiements déjà enregistrés.', 'warning');
        return;
    }
    const suivantes = toutes.map(x => x.id === id ? { ...x, regle: { date: getLocalDateISOString(), ecritureId: '' } } : x);
    if (!DB.setMany({ compta_ecritures: suivantes }, 'clôture manuelle')) return;
    showToast('Clôture manuelle en attente de synchronisation.', 'warning');
    renderCurrentView();
};

const rouvrirComptaPiece = async (id) => {
    const e = (DB.get('compta_ecritures') || []).find(x => x.id === id);
    if (!e?.regle) return;
    if (e.regle.ecritureId || e.reglements?.length) {
        showToast('Corrigez ou supprimez le paiement lié dans le journal.', 'warning');
        return;
    }
    const toutes = DB.get('compta_ecritures') || [];
    const suivantes = toutes.map(x => x.id === id ? comptaAffecter(x, []) : x);
    if (!DB.setMany({ compta_ecritures: suivantes }, 'réouverture manuelle')) return;
    showToast('Réouverture en attente de synchronisation.', 'warning');
    renderCurrentView();
};

// --- Pièce (colonnes des feuilles Créance-client / Dette fournisseur) -------------------
const showComptaPieceModal = (id) => {
    const e = (DB.get('compta_ecritures') || []).find(x => x.id === id);
    const ex = comptaExerciceCourant();
    if (!e || !ex) return;
    const exP = comptaExercices().find(x => x.annee === e.annee) || ex;
    const estC = comptaEstFacture(e, exP);
    const type = estC ? 'creance' : 'dette';
    const p = e.piece || {};
    const champ = (id2, name, label, value, typeInput = 'text') => `<div class="form-group"><label for="${id2}">${escapeHtml(label)}</label><input type="${typeInput}" id="${id2}" name="${name}" value="${escapeHtml(value || '')}"></div>`;
    modal.show(`${estC ? 'Facture' : 'Dette'} · ${comptaNumeroAffiche(e, ex.annee)}`, `
        <form id="comptaPieceForm" class="cpt-form" data-id="${escapeHtml(e.id)}" novalidate>
            <p class="cpt-form-resume"><strong>${escapeHtml(e.libelle || '')}</strong><span>${escapeHtml(`${comptaDate(e.date)} · ${comptaFmt(e.montant)} CHF`)}</span></p>
            <div class="form-row">
                ${champ('cptPTexte', 'texte', estC ? 'Client' : 'Objet', p.texte || comptaPieceTexte(e, type))}
                ${champ('cptPTiers', 'tiers', estC ? 'De' : 'En faveur de', p.tiers || comptaPieceTiers(e, type))}
            </div>
            <div class="form-row">
                ${champ('cptPEcheance', 'echeance', estC ? "Payable jusqu'à" : 'Échue le', p.echeance, 'date')}
                ${estC ? champ('cptPRappel1', 'rappel1', '1er rappel', p.rappel1, 'date') : ''}
                ${estC ? champ('cptPRappel2', 'rappel2', '2e rappel', p.rappel2, 'date') : ''}
            </div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="compta-piece-enregistrer">Enregistrer</button>
    `);
};

const enregistrerComptaPiece = () => {
    const form = document.getElementById('comptaPieceForm');
    if (!form) return;
    const id = form.getAttribute('data-id');
    const piece = {};
    ['texte', 'tiers', 'echeance', 'rappel1', 'rappel2'].forEach(k => {
        const v = form.elements[k]?.value.trim();
        if (v) piece[k] = v;
    });
    const toutes = DB.get('compta_ecritures') || [];
    if (!toutes.some(x => x.id === id)) { showToast('Pièce supprimée sur un autre appareil', 'error'); modal.hide(); renderCurrentView(); return; }
    if (!DB.set('compta_ecritures', toutes.map(x => {
        if (x.id !== id) return x;
        const y = { ...x, piece };
        if (!Object.keys(piece).length) delete y.piece;
        return y;
    }))) return;
    modal.hide();
    showToast('Pièce enregistrée');
    renderCurrentView();
};

// =============================================================================
// Exercice : données de base, plan comptable, bilan d'ouverture, nouvel exercice
// =============================================================================
const comptaEnregistrerExercice = (annee, maj) => {
    const exercices = DB.get('compta_exercices') || [];
    const ex = exercices.find(x => x.annee === annee);
    if (!ex) { showToast('Exercice supprimé sur un autre appareil', 'error'); modal.hide(); renderCurrentView(); return false; }
    return DB.set('compta_exercices', exercices.map(x => (x.annee === annee ? maj({ ...x, comptes: (x.comptes || []).map(c => ({ ...c })) }) : x)));
};

const showComptaDonneesModal = () => {
    const ex = comptaExerciceCourant();
    if (!ex) return;
    const sel = (id, name, label, valeur, classes) => `<div class="form-group"><label for="${id}">${escapeHtml(label)}</label><select id="${id}" name="${name}">${comptaOptionsComptes(ex, valeur, { classes })}</select></div>`;
    modal.show(`Données de base ${ex.annee}`, `
        <form id="comptaDonneesForm" class="cpt-form" novalidate>
            <div class="form-row">
                <div class="form-group"><label for="cptDEntreprise">Nom de l'entreprise</label><input type="text" id="cptDEntreprise" name="entreprise" value="${escapeHtml(ex.entreprise || '')}"></div>
                <div class="form-group"><label for="cptDSiege">Siège</label><input type="text" id="cptDSiege" name="siege" value="${escapeHtml(ex.siege || '')}"></div>
            </div>
            <div class="form-row">
                <div class="form-group"><label for="cptDDebut">Début de l'exercice</label><input type="date" id="cptDDebut" name="debut" value="${escapeHtml(ex.debut)}" required></div>
                <div class="form-group"><label for="cptDFin">Fin de l'exercice</label><input type="date" id="cptDFin" name="fin" value="${escapeHtml(ex.fin)}" required></div>
            </div>
            <div class="form-row">
                ${sel('cptDCreances', 'compteCreances', 'Compte des créances clients', ex.compteCreances, ['actif'])}
                ${sel('cptDDettes', 'compteDettes', 'Compte des dettes', ex.compteDettes, ['passif'])}
            </div>
            ${sel('cptDBanque', 'compteBanque', 'Compte de paiement', ex.compteBanque, ['actif', 'passif'])}
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="compta-exercice-donnees-enregistrer">Enregistrer</button>
    `);
};

const enregistrerComptaDonnees = () => {
    const form = document.getElementById('comptaDonneesForm');
    const ex = comptaExerciceCourant();
    if (!form || !ex) return;
    const f = form.elements;
    if (!comptaIsoValide(f.debut.value) || !comptaIsoValide(f.fin.value) || f.fin.value < f.debut.value) { showToast('Période invalide', 'error'); return; }
    const autre = comptaExercices().find(x => x.annee !== ex.annee && f.debut.value <= x.fin && f.fin.value >= x.debut);
    if (autre) { showToast(`La période chevauche l'exercice ${autre.annee}`, 'error'); return; }
    if (!comptaEnregistrerExercice(ex.annee, x => ({
        ...x, entreprise: f.entreprise.value.trim(), siege: f.siege.value.trim(), debut: f.debut.value, fin: f.fin.value,
        compteCreances: comptaNum(f.compteCreances.value), compteDettes: comptaNum(f.compteDettes.value), compteBanque: comptaNum(f.compteBanque.value)
    }))) return;
    modal.hide();
    showToast('Données de base enregistrées');
    renderCurrentView();
};

const showComptaCompteModal = (place) => {
    const ex = comptaExerciceCourant();
    const c = ex?.comptes?.[place];
    if (!c) return;
    const classe = COMPTA_CLASSES.find(x => x.id === c.classe);
    modal.show(`${classe?.label || 'Compte'} — ${c.numero ? `compte ${c.numero}` : 'nouveau compte'}`, `
        <form id="comptaCompteForm" class="cpt-form" data-place="${place}" novalidate>
            <div class="form-row">
                <div class="form-group"><label for="cptCNumero">Numéro</label><input type="text" id="cptCNumero" name="numero" inputmode="numeric" value="${escapeHtml(c.numero || '')}"></div>
                <div class="form-group"><label for="cptCNom">Nom du compte</label><input type="text" id="cptCNom" name="nom" value="${escapeHtml(c.nom || '')}"></div>
            </div>
            <div class="form-group"><label for="cptCRemarque">Remarque</label><input type="text" id="cptCRemarque" name="remarque" value="${escapeHtml(c.remarque || '')}"></div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="compta-compte-enregistrer">Enregistrer</button>
    `);
};

const enregistrerComptaCompte = async () => {
    const form = document.getElementById('comptaCompteForm');
    const ex0 = comptaExerciceCourant();
    if (!form || !ex0) return;
    const place = Number(form.getAttribute('data-place'));
    const numero = comptaNum(form.elements.numero.value);
    const nom = form.elements.nom.value.trim();
    const remarque = form.elements.remarque.value.trim();
    if (numero && !/^\d{1,6}$/.test(numero)) { showToast('Le numéro de compte ne contient que des chiffres', 'error'); return; }
    if (numero && (ex0.comptes || []).some((c, i) => i !== place && comptaNum(c.numero) === numero)) { showToast(`Le compte ${numero} existe déjà`, 'error'); return; }
    const ancien = comptaNum(ex0.comptes?.[place]?.numero);
    const annee = ex0.annee;
    const concernees = ancien && ancien !== numero
        ? comptaEcrituresDe(annee).filter(e => comptaNum(e.debit) === ancien || comptaNum(e.credit) === ancien).length : 0;
    let reporter = false;
    if (concernees && numero) {
        modal.hide();
        reporter = await confirmDialog(`Reporter le nouveau numéro ${numero} sur ${concernees > 1 ? `les ${concernees} écritures` : "l'écriture"} du compte ${ancien} ?`, { confirmLabel: 'Reporter', cancelLabel: 'Ne pas reporter' });
    }
    if (!comptaEnregistrerExercice(annee, x => {
        x.comptes[place] = { ...x.comptes[place], numero, nom, remarque };
        ['compteCreances', 'compteDettes', 'compteBanque'].forEach(k => { if (ancien && comptaNum(x[k]) === ancien && numero) x[k] = numero; });
        return x;
    })) return;
    if (reporter) {
        // Relecture après la confirmation
        const toutes = DB.get('compta_ecritures') || [];
        DB.set('compta_ecritures', toutes.map(e => {
            if (e.annee !== annee) return e;
            const d = comptaNum(e.debit) === ancien ? numero : e.debit;
            const k = comptaNum(e.credit) === ancien ? numero : e.credit;
            return d === e.debit && k === e.credit ? e : { ...e, debit: d, credit: k };
        }));
    }
    modal.hide();
    showToast(`Compte ${numero || ancien} enregistré`);
    renderCurrentView();
};

// Saisie du bilan d'ouverture dans le bilan lui-même, comme la feuille « Bilan
// d'ouverture » du classeur : un champ par compte, totaux et écart en direct.
// Le brouillon survit à un re-rendu (synchronisation d'un autre appareil).
const comptaLireMontant = (v) => {
    const s = String(v ?? '').replace(/[\s'’]/g, '').replace(',', '.');
    if (!s) return 0;
    const n = Number(s);
    return Number.isFinite(n) ? comptaRound(n) : null;
};

const comptaOuvertureEditionHtml = ({ ex, calc }) => {
    const brouillon = comptaOuvertureBrouillon || new Map();
    const cote = (classe, titre) => ({
        classe, titre,
        rangs: calc.comptes.filter(c => c.classe === classe && c.actif).map(c => `
            <li class="cpt-t-row is-saisie">
                <label class="cpt-t-saisie-label" for="cptOuv${c.place}"><span class="cpt-t-num">${escapeHtml(c.numero)}</span><span class="cpt-t-nom">${escapeHtml(c.nom)}</span></label>
                <input type="text" inputmode="decimal" autocomplete="off" class="cpt-t-input" id="cptOuv${c.place}" data-place="${c.place}" data-classe="${classe}" value="${escapeHtml(brouillon.has(c.place) ? brouillon.get(c.place) : (c.ouverture ? comptaFmt(c.ouverture) : ''))}" placeholder="0,00">
            </li>`)
    });
    const cotes = [cote('actif', 'Actifs'), cote('passif', 'Passifs')];
    const hauteur = Math.max(...cotes.map(c => c.rangs.length));
    return `
        <section class="stock-section" id="cptOuvEdition">
            <div class="stock-section-head cpt-t-head">
                <h2 class="stock-section-title">Bilan d'ouverture au ${escapeHtml(comptaDate(ex.debut))}</h2>
            </div>
            <div class="cpt-t">
                ${cotes.map(c => `
                    <div class="cpt-t-cote">
                        <h3 class="cpt-t-titre">${escapeHtml(c.titre)}</h3>
                        <ul class="cpt-t-liste">
                            ${c.rangs.join('')}
                            ${'<li class="cpt-t-row is-vide" aria-hidden="true"></li>'.repeat(hauteur - c.rangs.length)}
                        </ul>
                        <div class="cpt-t-total"><span>Total</span><span class="cpt-t-montant" data-total="${c.classe}"></span></div>
                    </div>`).join('')}
            </div>
            <div class="cpt-t-actions">
                <p class="cpt-avert" id="cptOuvEcart" aria-live="polite" hidden></p>
                <button type="button" class="btn btn-secondary" data-click="compta-ouverture-annuler">Annuler</button>
                <button type="button" class="btn btn-primary" data-click="compta-ouverture-enregistrer">Enregistrer</button>
            </div>
        </section>`;
};

const majComptaOuvertureTotaux = () => {
    const zone = document.getElementById('cptOuvEdition');
    if (!zone) return null;
    const totaux = { actif: 0, passif: 0 };
    let invalide = false;
    comptaOuvertureBrouillon = new Map();
    zone.querySelectorAll('input[data-place]').forEach(el => {
        comptaOuvertureBrouillon.set(Number(el.dataset.place), el.value);
        const v = comptaLireMontant(el.value);
        el.classList.toggle('is-invalid', v === null);
        if (v === null) invalide = true;
        else totaux[el.dataset.classe] = comptaRound(totaux[el.dataset.classe] + v);
    });
    zone.querySelectorAll('[data-total]').forEach(el => { el.textContent = comptaFmt(totaux[el.dataset.total] || 0); });
    const ecart = comptaRound(totaux.actif - totaux.passif);
    const msg = document.getElementById('cptOuvEcart');
    if (msg) {
        msg.hidden = !ecart;
        msg.textContent = ecart ? `Écart de ${comptaFmt(Math.abs(ecart))} CHF : ${ecart > 0 ? 'les actifs dépassent les passifs' : 'les passifs dépassent les actifs'}` : '';
    }
    return { totaux, ecart, invalide };
};

const initComptaOuvertureEdition = () => {
    const zone = document.getElementById('cptOuvEdition');
    if (!zone) return;
    zone.addEventListener('input', majComptaOuvertureTotaux);
    // Entrée passe au compte suivant, comme dans le classeur ; au dernier, enregistre
    zone.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || !e.target.matches?.('input[data-place]')) return;
        e.preventDefault();
        const champs = [...zone.querySelectorAll('input[data-place]')];
        const suivant = champs[champs.indexOf(e.target) + 1];
        if (suivant) { suivant.focus(); suivant.select(); } else enregistrerComptaOuverture();
    });
    // Montant remis au format suisse en quittant le champ
    zone.addEventListener('focusout', (e) => {
        if (!e.target.matches?.('input[data-place]')) return;
        const v = comptaLireMontant(e.target.value);
        if (v !== null) e.target.value = v ? comptaFmt(v) : '';
        majComptaOuvertureTotaux();
    });
    majComptaOuvertureTotaux();
    if (comptaOuvertureFocus) {
        comptaOuvertureFocus = false;
        const premier = zone.querySelector('input[data-place]');
        premier?.focus();
        premier?.select();
    }
};

const ouvrirComptaOuverture = () => {
    DB.setFilter('compta_vue', 'bilan');
    DB.setFilter('compta_bilan_mode', 'ouverture');
    comptaOuvertureEdition = true;
    comptaOuvertureBrouillon = null;
    comptaOuvertureFocus = true;
    if (window.location.hash.slice(1).split('?')[0] === 'comptabilite') renderComptabilite();
    else gotoPage('comptabilite');
};

const fermerComptaOuverture = () => {
    comptaOuvertureEdition = false;
    comptaOuvertureBrouillon = null;
};

const enregistrerComptaOuverture = async () => {
    const zone = document.getElementById('cptOuvEdition');
    const ex = comptaExerciceCourant();
    if (!zone || !ex) return;
    const etat = majComptaOuvertureTotaux();
    if (etat.invalide) {
        showToast('Montant invalide', 'error');
        zone.querySelector('input.is-invalid')?.focus();
        return;
    }
    const valeurs = new Map([...zone.querySelectorAll('input[data-place]')].map(el => [Number(el.dataset.place), comptaLireMontant(el.value)]));
    const annee = ex.annee;
    if (etat.ecart) {
        const ok = await confirmDialog(`Le bilan d'ouverture n'est pas équilibré : actifs ${comptaFmt(etat.totaux.actif)}, passifs ${comptaFmt(etat.totaux.passif)}. Enregistrer quand même ?`, { confirmLabel: 'Enregistrer' });
        if (!ok) return;
    }
    // Relecture de l'exercice au moment d'écrire (comptaEnregistrerExercice)
    if (!comptaEnregistrerExercice(annee, x => {
        x.comptes.forEach((c, i) => { if (valeurs.has(i)) c.ouverture = valeurs.get(i); });
        return x;
    })) return;
    fermerComptaOuverture();
    showToast("Bilan d'ouverture enregistré");
    renderComptabilite();
};

// Bilan final d'un exercice tel que le suivant doit l'ouvrir : une place par compte du
// plan, résultat reporté sur le compte « Report » (2200 Report bénéficiaire)
const comptaBilanReporte = (ex, toutes) => {
    const calc = comptaCalcul(ex, comptaEcrituresDe(ex.annee, toutes));
    const report = calc.comptes.find(c => c.actif && c.classe === 'passif' && /report/i.test(c.nom));
    const comptes = calc.comptes.map(c => ({
        classe: c.classe, numero: c.numero, nom: c.nom || '', remarque: c.remarque || '',
        ouverture: comptaEstClasseBilan(c.classe) && c.actif ? comptaRound(c.solde + (report && c.place === report.place ? calc.resultat : 0)) : 0
    }));
    return { comptes, report, resultat: calc.resultat };
};

// Exercice qui suit le dernier, prêt à enregistrer, avec le texte de confirmation
const comptaExerciceSuivant = (exercices, toutes) => {
    const dernier = exercices[exercices.length - 1] || null;
    const annee = dernier ? dernier.annee + 1 : new Date().getFullYear();
    let comptes = comptaPlanVide();
    let message = `Créer l'exercice ${annee} avec un plan comptable vide ?`;
    if (dernier) {
        const { report, resultat, ...reporte } = comptaBilanReporte(dernier, toutes);
        comptes = reporte.comptes;
        message = `Créer l'exercice ${annee} ? Le plan comptable de ${dernier.annee} est repris et son bilan final devient le bilan d'ouverture`
            + (resultat && report ? `, ${resultat > 0 ? 'bénéfice' : 'perte'} de ${comptaFmt(Math.abs(resultat))} CHF reporté${resultat > 0 ? '' : 'e'} sur ${report.numero} ${report.nom}.` : '.');
    }
    const ex = {
        id: `exercice-${annee}`, annee, entreprise: dernier?.entreprise || '', siege: dernier?.siege || '',
        debut: `${annee}-01-01`, fin: `${annee}-12-31`, comptes,
        compteCreances: dernier?.compteCreances || '', compteDettes: dernier?.compteDettes || '', compteBanque: dernier?.compteBanque || ''
    };
    return { ex, message };
};

// Relit les données au moment d'écrire
const ajouterComptaExercice = (annee) => {
    const { ex } = comptaExerciceSuivant(comptaExercices(), DB.get('compta_ecritures') || []);
    const actuels = DB.get('compta_exercices') || [];
    if (ex.annee !== annee || actuels.some(x => x.annee === annee)) { showToast(`L'exercice ${annee} existe déjà`, 'warning'); return false; }
    if (!DB.set('compta_exercices', [...actuels, ex])) return false;
    DB.setFilter('compta_annee', String(annee));
    showToast(`Exercice ${annee} créé`);
    renderCurrentView();
    return true;
};

const creerComptaExercice = async () => {
    const { ex, message } = comptaExerciceSuivant(comptaExercices(), DB.get('compta_ecritures') || []);
    const ok = await confirmDialog(message, { confirmLabel: 'Créer' });
    if (ok) ajouterComptaExercice(ex.annee);
};

// Date sans exercice dans une fenêtre de saisie (facture, écriture, règlement) : propose
// de créer l'exercice suivant sans fermer la fenêtre ni perdre la saisie
const majComptaExerciceManquant = (form) => {
    form.querySelector('.cpt-exercice-manquant')?.remove();
    const date = form.elements.date.value;
    const exercices = comptaExercices();
    if (!comptaIsoValide(date) || !exercices.length || comptaExercicePourDate(date, exercices)) return;
    const { ex, message } = comptaExerciceSuivant(exercices, DB.get('compta_ecritures') || []);
    if (date < ex.debut || date > ex.fin) return;
    form.insertAdjacentHTML('afterbegin', `
        <div class="cpt-avert cpt-exercice-manquant" role="status">
            <p>Aucun exercice pour le ${escapeHtml(comptaDate(date))}. ${escapeHtml(message)}</p>
            <button type="button" class="btn btn-sm btn-secondary" data-click="compta-exercice-manquant" data-annee="${ex.annee}">Créer l'exercice ${ex.annee}</button>
        </div>`);
};

const suivreComptaExerciceManquant = (form) => {
    form.elements.date.addEventListener('change', () => majComptaExerciceManquant(form));
    majComptaExerciceManquant(form);
};

const creerComptaExerciceManquant = (el) => {
    const form = el.closest('form');
    if (!form || !ajouterComptaExercice(Number(el.getAttribute('data-annee')))) return;
    // Les listes de comptes suivent la date, comme après un changement de date
    form.elements.date.dispatchEvent(new Event('change', { bubbles: true }));
};

// Bilan d'ouverture comparé au bilan final de l'exercice précédent (v15.5) : les écritures
// ajoutées ensuite à celui-ci ne suivent pas seules. Comparaison par numéro de compte ;
// null sans exercice précédent
const comptaEcartsOuverture = (ex, exercices, toutes) => {
    const precedent = exercices.find(x => x.annee === ex.annee - 1);
    if (!precedent) return null;
    const totaux = (comptes) => {
        const parNumero = new Map();
        comptes.filter(c => comptaEstClasseBilan(c.classe) && comptaCompteActif(c)).forEach(c => {
            const numero = comptaNum(c.numero);
            const avant = parNumero.get(numero);
            parNumero.set(numero, { ...(avant || c), numero, ouverture: comptaRound((avant?.ouverture || 0) + (Number(c.ouverture) || 0)) });
        });
        return parNumero;
    };
    const attendus = totaux(comptaBilanReporte(precedent, toutes).comptes);
    const actuels = totaux(ex.comptes || []);
    const ecarts = [...new Set([...attendus.keys(), ...actuels.keys()])].map(numero => ({
        numero, compte: attendus.get(numero) || actuels.get(numero), nouveau: !actuels.has(numero),
        avant: actuels.get(numero)?.ouverture || 0, apres: attendus.get(numero)?.ouverture || 0
    })).filter(e => e.avant !== e.apres);
    return { precedent, attendus, ecarts };
};

const comptaEcartsOuvertureTexte = (ecarts) => {
    const premiers = ecarts.slice(0, 3).map(e => `${e.numero} ${e.compte.nom} ${comptaFmt(e.avant)} au lieu de ${comptaFmt(e.apres)}`).join(', ');
    return premiers + (ecarts.length > 3 ? ` et ${dashPlural(ecarts.length - 3, 'autre compte', 'autres comptes')}` : '');
};

const comptaEcartsOuvertureHtml = (ex, exercices, toutes) => {
    const etat = comptaEcartsOuverture(ex, exercices, toutes);
    if (!etat?.ecarts.length || etat.precedent.cloture) return '';
    return `
        <div class="cpt-avert cpt-ouverture-ecart">
            <p>Bilan d'ouverture différent du bilan final de ${etat.precedent.annee} : ${escapeHtml(comptaEcartsOuvertureTexte(etat.ecarts))}</p>
            <button type="button" class="btn btn-sm btn-secondary" data-click="compta-ouverture-reprendre">Reprendre le bilan de ${etat.precedent.annee}</button>
        </div>`;
};

// Un compte apparu dans l'exercice précédent prend la même place du plan si elle est
// libre, sinon la première place libre de sa classe ; null si la classe est pleine
const comptaReprendreOuverture = (ex, { attendus }, comptesPrecedents) => {
    const comptes = (ex.comptes || []).map(c => ({ ...c, ...(comptaEstClasseBilan(c.classe) ? { ouverture: 0 } : {}) }));
    for (const [numero, attendu] of attendus) {
        let place = comptes.findIndex(c => c.classe === attendu.classe && comptaCompteActif(c) && comptaNum(c.numero) === numero);
        if (place < 0) {
            if (!attendu.ouverture) continue;
            const libre = (c) => c?.classe === attendu.classe && !comptaNum(c.numero) && !String(c.nom || '').trim();
            const origine = comptesPrecedents.findIndex(c => c.classe === attendu.classe && comptaNum(c.numero) === numero);
            place = libre(comptes[origine]) ? origine : comptes.findIndex(libre);
            if (place < 0 || comptes.some(c => comptaNum(c.numero) === numero)) return null;
            comptes[place] = { ...comptes[place], numero, nom: attendu.nom, remarque: attendu.remarque || '' };
        }
        comptes[place].ouverture = attendu.ouverture;
    }
    return { ...ex, comptes };
};

const reprendreComptaOuverture = async () => {
    const session = _appSessionGen;
    const annee = comptaExerciceCourant()?.annee;
    const lire = () => {
        const exercices = comptaExercices();
        const ex = exercices.find(x => x.annee === annee);
        return ex ? { ex, etat: comptaEcartsOuverture(ex, exercices, DB.get('compta_ecritures') || []) } : {};
    };
    const avant = lire().etat;
    if (!avant?.ecarts.length) { renderCurrentView(); return; }
    const ok = await confirmDialog(`Reprendre le bilan final de ${avant.precedent.annee} comme bilan d'ouverture ${annee} ? ${dashPlural(avant.ecarts.length, 'compte change', 'comptes changent')}.`, { confirmLabel: 'Reprendre' });
    if (!ok || session !== _appSessionGen) return;
    // Relecture après la confirmation
    const { ex, etat } = lire();
    if (!etat?.ecarts.length) { renderCurrentView(); return; }
    const suivant = comptaReprendreOuverture(ex, etat, etat.precedent.comptes || []);
    if (!suivant) {
        const manquant = etat.ecarts.find(e => e.nouveau);
        showToast(`Ajoutez d'abord le compte ${manquant ? `${manquant.numero} ${manquant.compte.nom}` : 'manquant'} au plan comptable ${annee}`, 'error');
        return;
    }
    if (!comptaEnregistrerExercice(annee, () => suivant)) return;
    fermerComptaOuverture();
    showToast(`Bilan d'ouverture ${annee} repris de ${etat.precedent.annee}`);
    renderCurrentView();
};

// Suppression de l'exercice affiché avec ses écritures : les factures de ces écritures
// sont retirées de leurs BL et les pièces de l'inventaire perdent leur lien. Refusée
// quand un paiement relie une de ses écritures à une écriture d'un autre exercice.
const comptaLiensSuppressionExercice = (annee, ecritures, livraisons, inventaire) => {
    const ids = new Set(ecritures.filter(e => e.annee === annee).map(e => e.id));
    const autresAnnees = ecritures.filter(e => e.annee !== annee && (comptaVersements(e, ecritures).some(v => ids.has(v.ecritureId))
        || [...ids].some(id => comptaLieeAuPaiement(ecritures.find(x => x.id === id), e.id))));
    return {
        ids,
        autresAnnees,
        factures: livraisons.filter(l => ids.has(l.facture?.ecritureId) || ecritures.some(e => ids.has(e.id) && e.livraisonId === l.id)),
        pieces: inventaire.filter(i => ids.has(i.ecritureId))
    };
};

const supprimerComptaExercice = async () => {
    const session = _appSessionGen;
    const ex = comptaExerciceCourant();
    if (!ex) return;
    const annee = ex.annee;
    const avant = comptaLiensSuppressionExercice(annee, DB.get('compta_ecritures') || [], DB.get('livraisons') || [], DB.get('inventaire') || []);
    if (avant.autresAnnees.length) {
        const n = avant.autresAnnees[0];
        showToast(`Un paiement relie cet exercice à l'écriture n° ${comptaNumeroPiece(n, annee)}. Supprimez d'abord ce paiement.`, 'error');
        return;
    }
    const nb = avant.ids.size;
    const message = `Supprimer l'exercice ${annee}${nb ? ` et ${nb === 1 ? 'son écriture' : `ses ${nb} écritures`}` : ''} ?`
        + (avant.factures.length ? ` ${avant.factures.length === 1 ? 'La facture est retirée de son BL' : `Les ${avant.factures.length} factures sont retirées de leurs BL`}.` : '');
    const ok = await confirmDialog(message, { danger: true, confirmLabel: 'Supprimer', sauvegarde: true });
    if (!ok || session !== _appSessionGen) return;
    // Relecture au moment d'écrire
    const exercices = DB.get('compta_exercices') || [];
    const ecritures = DB.get('compta_ecritures') || [];
    const livraisons = DB.get('livraisons') || [];
    const inventaire = DB.get('inventaire') || [];
    const liens = comptaLiensSuppressionExercice(annee, ecritures, livraisons, inventaire);
    if (!exercices.some(x => x.annee === annee) || liens.autresAnnees.length || liens.ids.size !== nb || liens.factures.length !== avant.factures.length) {
        showToast('Cet exercice a changé. Rouvrez la comptabilité avant de le supprimer.', 'warning');
        renderCurrentView();
        return;
    }
    const factures = new Set(liens.factures.map(l => l.id));
    const pieces = new Set(liens.pieces.map(i => i.id));
    const changements = {};
    if (liens.ids.size) changements.compta_ecritures = ecritures.filter(e => !liens.ids.has(e.id));
    if (factures.size) changements.livraisons = livraisons.map(l => { if (!factures.has(l.id)) return l; const { facture, ...reste } = l; return reste; });
    if (pieces.size) changements.inventaire = inventaire.map(i => { if (!pieces.has(i.id)) return i; const { ecritureId, ...reste } = i; return reste; });
    // L'exercice en dernier : le serveur recalcule alors l'index des numéros de son journal
    changements.compta_exercices = exercices.filter(x => x.annee !== annee);
    if (!DB.setMany(changements)) return;
    const restants = comptaExercices();
    DB.setFilter('compta_annee', restants.length ? String(restants[restants.length - 1].annee) : '');
    comptaJournalTout = false;
    fermerComptaOuverture();
    showToast(`Exercice ${annee} supprimé`);
    renderCurrentView();
};

// Clôture (v15.1) : un exercice clôturé ne fait plus passer ses pièces ouvertes, ses écarts
// ni ses paiements dans les exercices suivants (traité comme un exercice hors de l'app)
const basculerClotureComptaExercice = async () => {
    const session = _appSessionGen;
    const ex = comptaExerciceCourant();
    if (!ex) return;
    const annee = ex.annee;
    const fermer = !ex.cloture;
    const exercices = comptaExercices();
    const suivant = exercices.find(x => x.annee === annee + 1);
    const perime = fermer && suivant && comptaEcartsOuverture(suivant, exercices, DB.get('compta_ecritures') || []).ecarts.length;
    const ok = await confirmDialog(fermer
        ? `Clôturer l'exercice ${annee} ? Les exercices suivants ne reprennent plus ses factures et dettes ouvertes ni leurs écarts : seul leur bilan d'ouverture compte.`
            + (perime ? ` Attention, le bilan d'ouverture ${suivant.annee} est différent du bilan final de ${annee}.` : '')
        : `Rouvrir l'exercice ${annee} ? Ses factures et dettes ouvertes reviennent dans les exercices suivants.`,
    { confirmLabel: fermer ? 'Clôturer' : 'Rouvrir' });
    if (!ok || session !== _appSessionGen) return;
    if (!comptaEnregistrerExercice(annee, x => {
        if (fermer) return { ...x, cloture: getLocalDateISOString() };
        const { cloture, ...reste } = x;
        return reste;
    })) return;
    showToast(fermer ? `Exercice ${annee} clôturé` : `Exercice ${annee} rouvert`);
    renderCurrentView();
};

// Écarts ignorés (v15.1) : paiement sans pièce ou pièce réglée à la main, accepté tel quel
const ignorerComptaEcarts = (ids, ignorer) => {
    if (!ids.length) return;
    const cibles = new Set(ids);
    const toutes = DB.get('compta_ecritures') || [];
    if (!DB.set('compta_ecritures', toutes.map(e => {
        if (!cibles.has(e.id)) return e;
        if (ignorer) return { ...e, ecartIgnore: true };
        const { ecartIgnore, ...reste } = e;
        return reste;
    }))) return;
    showToast(ignorer ? (ids.length > 1 ? `${ids.length} écarts ignorés` : 'Écart ignoré') : 'Écarts rétablis');
    renderCurrentView();
};
