// =============================================================================
// Factures (v14.8) : facture d'un bulletin de livraison, d'après le modèle Excel
// « Facture » (modèle « facture », app-modeles.js). La facture est une créance du
// journal comptable : son n° est la ligne de l'écriture (comme dans le classeur
// « Comptabilité SàRL »), attribué à la synchronisation.
// =============================================================================

// Emplacements du modèle Excel
const FACTURE_XLSX = {
    lignes: [16, 51],      // articles et autres lignes
    sousTotal: 52,
    frais: [53, 60],       // livraison, envoi par poste, caisses IFCO
    total: 61,
    paiement: 70           // conditions de paiement
};
const FACTURE_LIGNES_MAX = FACTURE_XLSX.lignes[1] - FACTURE_XLSX.lignes[0] + 1;
const FACTURE_DESCRIPTION = 'ThéCol - Thé Froid Artisanal';
const FACTURE_DELAI_JOURS = 30;

// Frais repris du modèle (lignes 41 à 48 de l'ancien classeur)
const FACTURE_LIVRAISONS = [
    { id: 'offerte', libelle: 'Livraison offerte', prix: 0 },
    { id: 'reduit', libelle: 'Livraison tarif réduit', prix: 5 },
    { id: 'km50', libelle: 'Livraison - 50 km', prix: 25 },
    { id: 'km75', libelle: 'Livraison - 75 km', prix: 35 },
    { id: 'plus75', libelle: 'Livraison + 75 km', prix: 45 },
    { id: 'aucune', libelle: 'Sans ligne de livraison', prix: null }
];
const FACTURE_CAISSES = {
    verte: { libelle: 'Différence livré/rendu : caisses IFCO vertes', prix: 1.5 },
    noire: { libelle: 'Différence livré/rendu : caisses IFCO noires', prix: 3.2 }
};
const FACTURE_POSTE = { libelle: 'Envoi de la facture par poste', prix: 1 };
const FACTURE_PAIEMENT = {
    normal: 'Paiement sous 30 jours, avec nos remerciements',
    prive: 'Votre commande sera expédiée après réception de votre paiement'
};
const FACTURE_BANQUE = [
    { texte: 'Coordonnées bancaires : ', gras: true },
    { texte: '' },
    { texte: 'Titulaire : ThéCol SàRL' },
    { texte: 'N° de compte : 30 01 745.878-07' },
    { texte: 'IBAN : CH45 0076 8300 1745 8780 7' },
    { texte: 'Adresse : Chemin de Messidor 61, 1723 Marly' }
];

const factureArrondi = (n) => Math.round((Number(n) || 0) * 100) / 100;
// Montant « 1'234.50 CHF », comme le format « #,##0.00 "CHF" » du modèle
const factureFmtChf = (n) => {
    const v = factureArrondi(n);
    const [ent, dec] = Math.abs(v).toFixed(2).split('.');
    return `${v < 0 ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '\u2019')}.${dec} CHF`;
};
const factureLireNombre = (v) => {
    const n = parseFloat(String(v ?? '').replace(/[\s'\u2019]/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
};
const factureAjouterJours = (iso, jours) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + jours));
    return d.toISOString().slice(0, 10);
};

// --- Lecture --------------------------------------------------------------------------

// Écriture de la facture d'un BL (absente si supprimée du journal)
const factureEcriture = (livraison, ecritures = DB.get('compta_ecritures') || []) =>
    livraison?.facture?.ecritureId ? ecritures.find(e => e.id === livraison.facture.ecritureId) || null : null;

const factureNumero = (ecriture) => (ecriture ? comptaNumeroAffiche(ecriture, ecriture.annee) : '');
const factureNumeroConfirme = (ecriture) => !!ecriture && factureNumero(ecriture) !== 'À confirmer';

// Un BL facturé garde sa facture : on ne le supprime pas (suppression, annulation ou
// restauration de la commande) tant que la facture existe. Une écriture effacée depuis le
// journal ne compte plus : le BL redevient « Facturer » et peut être supprimé.
const refuserSiBLFacture = (livraisons) => {
    const ecritures = DB.get('compta_ecritures') || [];
    const factures = livraisons.filter(l => factureEcriture(l, ecritures) || ecritures.some(e => e.livraisonId === l.id));
    if (!factures.length) return false;
    showToast(`${factures.length > 1 ? 'Ces BL sont facturés' : 'Ce BL est facturé'}. Supprimez d’abord la facture.`, 'warning');
    return true;
};

// État d'une facture : ouverte (solde) ou réglée
const factureEtat = (ecriture, ecritures = DB.get('compta_ecritures') || []) => {
    if (!ecriture) return null;
    const { solde } = comptaSoldePiece(ecriture, ecritures);
    if (Math.abs(solde) < 0.005) return { regle: true, texte: 'Réglée', solde: 0 };
    const echue = ecriture.piece?.echeance && ecriture.piece.echeance < getLocalDateISOString();
    return { regle: false, echue, texte: echue ? 'Échue' : 'Ouverte', solde };
};

const factureClientEstPrive = (livraison) => {
    const client = (DB.get('clients') || []).find(c => c.id === livraison.clientId);
    return normalizeTarifKey(client?.tarifs) === 'prive';
};

const factureDestinataire = (livraison) => {
    const commande = (DB.get('commandes') || []).find(c => c.id === livraison.commandeId);
    const d = destinataireBL(livraison, commande, DB.get('clients') || []) || {};
    return {
        societe: String(d.societe || '').trim(),
        nom: String(d.nom || '').trim(),
        adresse: String(d.adresse || '').trim(),
        localite: `${d.npa || ''} ${d.localite || ''}`.trim()
    };
};
const factureNomClient = (dest) => dest.societe || dest.nom || 'Client';

// Prix unitaire proposé : prix enregistré à la livraison, sinon tarif du client
const facturePrixArticle = (livraison, commande, ligne) => {
    const item = getItems(commande).find(i => i.aromeId === ligne.aromeId && i.formatId === ligne.formatId && !i.offert
        && estMontantConnu(i.prixVenteUnitaire));
    if (item) return item.prixVenteUnitaire;
    const r = diagnoseCommandeMontant({ clientId: livraison.clientId, items: [{ aromeId: ligne.aromeId, formatId: ligne.formatId, quantite: 1 }] },
        DB.get('clients') || [], DB.get('formats') || []);
    return r.items[0]?.priceUsed ?? null;
};

// Articles du BL regroupés par arôme × format (les bouteilles offertes à part, à 0 CHF)
const factureArticlesBL = (livraison) => {
    const commande = (DB.get('commandes') || []).find(c => c.id === livraison.commandeId);
    const groupes = new Map();
    for (const l of lignesBLFigees(livraison.lignes)) {
        const q = Number(l.quantite) || 0;
        if (q <= 0) continue;
        const cle = JSON.stringify([l.aromeNom, l.formatNom, !!l.offert]);
        const g = groupes.get(cle);
        if (g) { g.quantite += q; continue; }
        const prix = l.offert ? 0 : facturePrixArticle(livraison, commande, l);
        groupes.set(cle, {
            quantite: q,
            description: FACTURE_DESCRIPTION,
            ...(l.offert ? { offert: true } : {}),
            arome: l.aromeNom, format: l.formatNom,
            prix: prix == null ? null : prix
        });
    }
    return [...groupes.values()].sort((a, b) => a.arome.localeCompare(b.arome, 'fr') || a.format.localeCompare(b.format, 'fr', { numeric: true }));
};

// Frais calculés depuis les choix du formulaire
const factureFrais = (choix, livraison) => {
    const frais = [];
    const liv = FACTURE_LIVRAISONS.find(o => o.id === choix.livraison);
    if (liv && liv.prix !== null) frais.push({ quantite: 1, description: liv.libelle, prix: liv.prix });
    if (choix.poste) frais.push({ quantite: 1, description: FACTURE_POSTE.libelle, prix: FACTURE_POSTE.prix });
    [['verte', 'caissesVertesLivrees', 'caissesVertesRendues'], ['noire', 'caissesNoiresLivrees', 'caissesNoiresRendues']].forEach(([cle, livrees, rendues]) => {
        const ecart = (parseInt(livraison[livrees], 10) || 0) - (parseInt(choix[rendues], 10) || 0);
        if (ecart > 0) frais.push({ quantite: ecart, description: FACTURE_CAISSES[cle].libelle, prix: FACTURE_CAISSES[cle].prix });
    });
    return frais;
};

const factureTotal = (lignes, frais) => factureArrondi([...lignes, ...frais]
    .reduce((t, l) => t + (Number(l.quantite) || 0) * (Number(l.prix) || 0), 0));

// Compte de produit proposé : celui des dernières factures, sinon un compte « vente »
const factureCompteProduitParDefaut = (ex, ecritures) => {
    const produits = (ex.comptes || []).filter(c => c.classe === 'produit' && comptaCompteActif(c));
    const compte = (n) => produits.find(c => comptaNum(c.numero) === n);
    const recents = ecritures.filter(e => comptaEstFacture(e, ex) && compte(comptaNum(e.credit)))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.ligne || 0) - (a.ligne || 0));
    if (recents.length) return comptaNum(recents[0].credit);
    return comptaNum((produits.find(c => /vente/i.test(c.nom)) || produits[0])?.numero);
};

// Choix de la facture précédente du même client (livraison, envoi par poste)
const factureChoixPrecedents = (livraison) => (DB.get('livraisons') || [])
    .filter(l => l.id !== livraison.id && l.clientId && l.clientId === livraison.clientId && l.facture?.choix)
    .sort((a, b) => String(b.facture.date || '').localeCompare(String(a.facture.date || '')))[0]?.facture.choix || null;

// --- Formulaire -----------------------------------------------------------------------

const factureLigneAutreHtml = (l = {}) => `
    <tr class="facture-autre">
        <td><input type="text" name="autreDescription" value="${escapeHtml(l.description || '')}" aria-label="Description" placeholder="Description"></td>
        <td class="facture-col-qte"><input type="number" name="autreQuantite" min="0" step="1" inputmode="numeric" value="${escapeHtml(l.quantite ?? 1)}" aria-label="Quantité"></td>
        <td class="facture-col-prix"><input type="text" name="autrePrix" inputmode="decimal" value="${escapeHtml(l.prix ?? '')}" aria-label="Prix unitaire"></td>
        <td class="facture-col-montant" data-montant></td>
        <td class="facture-col-action"><button type="button" class="btn btn-ghost btn-ghost-danger btn-sm" data-click="facture-retirer-ligne" aria-label="Retirer la ligne">×</button></td>
    </tr>`;

// Valeurs de départ de la fenêtre : celles de la facture existante, sinon celles du
// BL (articles, mode de facturation) et des factures précédentes du client
const factureValeursInitiales = (livraison, ecriture, ecritures, exercices) => {
    const ancienne = livraison.facture || null;
    const precedents = factureChoixPrecedents(livraison);
    const date = (ecriture && ancienne?.date) || getLocalDateISOString();
    const ex = comptaExercicePourDate(date, exercices) || exercices[exercices.length - 1];
    const commande = (DB.get('commandes') || []).find(c => c.id === livraison.commandeId);
    return {
        date,
        echeance: ecriture?.piece?.echeance || factureAjouterJours(date, FACTURE_DELAI_JOURS),
        livreLe: ancienne?.livreLe || String(commande?.dateLivraisonEffective || '').slice(0, 10) || livraison.dateBL || '',
        choix: ancienne?.choix || {
            livraison: precedents?.livraison || 'offerte',
            poste: livraison.facturationMode === 'poste',
            caissesVertesRendues: 0,
            caissesNoiresRendues: 0
        },
        articles: ancienne?.articles || factureArticlesBL(livraison),
        autres: ancienne?.autres || [],
        produits: (ex.comptes || []).filter(c => c.classe === 'produit' && comptaCompteActif(c)),
        compteProduit: ecriture ? comptaNum(ecriture.credit) : factureCompteProduitParDefaut(ex, ecritures)
    };
};

const factureArticleLigneHtml = (a, i) => `
        <tr class="facture-article" data-index="${i}">
            <td><span class="facture-arome">${escapeHtml(a.arome)}</span> <span class="stock-group-format">· ${escapeHtml(a.format)}</span>${a.offert ? ' <span class="text-muted">offert</span>' : ''}</td>
            <td class="facture-col-qte"><input type="number" name="articleQuantite" min="0" step="1" inputmode="numeric" value="${escapeHtml(a.quantite)}" aria-label="${escapeHtml(`Quantité ${a.arome} ${a.format}`)}"></td>
            <td class="facture-col-prix"><input type="text" name="articlePrix" inputmode="decimal" value="${a.prix == null ? '' : escapeHtml(a.prix)}" aria-label="${escapeHtml(`Prix unitaire ${a.arome} ${a.format}`)}"${a.prix == null ? ' class="is-invalid"' : ''}></td>
            <td class="facture-col-montant" data-montant></td>
            <td class="facture-col-action"></td>
        </tr>`;

// Frais : livraison, caisses IFCO rendues (si le BL en a livré) et envoi par poste
const factureFraisHtml = (livraison, choix) => {
    const cv = parseInt(livraison.caissesVertesLivrees, 10) || 0;
    const cn = parseInt(livraison.caissesNoiresLivrees, 10) || 0;
    const compteur = (name, label, livrees, valeur) => `
        <div class="form-group">
            <label for="facture-${name}">${escapeHtml(label)} rendues <span class="text-muted">(${twinFmtInt(livrees)} livrées)</span></label>
            <input type="number" id="facture-${name}" name="${name}" min="0" step="1" inputmode="numeric" value="${safeNumAttr(valeur)}">
        </div>`;
    return `
            <section class="trace-section">
                <h4 class="trace-section-title">Frais</h4>
                <div class="form-row">
                    <div class="form-group">
                        <label for="factureLivraison">Livraison</label>
                        <select id="factureLivraison" name="livraison">
                            ${FACTURE_LIVRAISONS.map(o => `<option value="${o.id}"${o.id === choix.livraison ? ' selected' : ''}>${escapeHtml(o.prix === null ? o.libelle : `${o.libelle} · ${factureFmtChf(o.prix)}`)}</option>`).join('')}
                        </select>
                    </div>
                    ${cv ? compteur('caissesVertesRendues', 'Caisses vertes', cv, choix.caissesVertesRendues) : ''}
                    ${cn ? compteur('caissesNoiresRendues', 'Caisses noires', cn, choix.caissesNoiresRendues) : ''}
                </div>
                <label class="checkbox-label"><input type="checkbox" name="poste"${choix.poste ? ' checked' : ''}> ${escapeHtml(`${FACTURE_POSTE.libelle} · ${factureFmtChf(FACTURE_POSTE.prix)}`)}</label>
                <ul class="facture-frais" id="factureFrais"></ul>
            </section>`;
};

// Total recalculé à chaque saisie ; l'échéance suit la date tant qu'elle n'a pas été changée
const brancherFactureForm = (form, date) => {
    form.addEventListener('input', () => majFactureForm());
    form.addEventListener('change', (e) => {
        if (e.target.name === 'date') {
            const ech = form.elements.echeance;
            const avant = factureAjouterJours(e.target.dataset.avant || date, FACTURE_DELAI_JOURS);
            if (!ech.value || ech.value === avant) ech.value = factureAjouterJours(e.target.value, FACTURE_DELAI_JOURS);
            e.target.dataset.avant = e.target.value;
        }
        majFactureForm();
    });
    suivreComptaExerciceManquant(form);
    majFactureForm();
};

const showFactureModal = (livraisonId, { edition = false } = {}) => {
    const livraison = (DB.get('livraisons') || []).find(l => l.id === livraisonId);
    if (!livraison) { showToast('Livraison non trouvée', 'error'); return; }
    const ecritures = DB.get('compta_ecritures') || [];
    const ecriture = factureEcriture(livraison, ecritures);
    if (ecriture && !edition) { showFactureResume(livraisonId); return; }

    const exercices = comptaExercices();
    if (!exercices.length) {
        showToast('Créez d’abord l’exercice comptable dans Comptabilité', 'error');
        return;
    }
    const v = factureValeursInitiales(livraison, ecriture, ecritures, exercices);
    const prive = factureClientEstPrive(livraison);
    const dest = factureDestinataire(livraison);

    modal.show(ecriture ? `Modifier la facture ${factureNumero(ecriture)}` : `Facturer BL-${getBLNumero(livraison)}`, `
        <form id="factureForm" class="facture-form" data-id="${escapeHtml(livraisonId)}" novalidate>
            <div class="facture-client">
                <div class="rappel-client-name">${escapeHtml(factureNomClient(dest))}</div>
                ${[dest.societe ? dest.nom : '', dest.adresse, dest.localite].filter(Boolean).map(l => `<div class="rappel-client-info">${escapeHtml(l)}</div>`).join('')}
            </div>
            <div class="form-row">
                <div class="form-group"><label for="factureDate">Date de la facture</label><input type="date" id="factureDate" name="date" value="${escapeHtml(v.date)}" required></div>
                <div class="form-group"><label for="factureEcheance">Payable jusqu’au</label><input type="date" id="factureEcheance" name="echeance" value="${escapeHtml(v.echeance)}"></div>
                ${prive ? '' : `<div class="form-group"><label for="factureLivreLe">Livré le</label><input type="date" id="factureLivreLe" name="livreLe" value="${escapeHtml(v.livreLe)}"></div>`}
            </div>

            <section class="trace-section">
                <h4 class="trace-section-title">Articles</h4>
                <div>
                    <table class="facture-table">
                        <thead><tr><th>Article</th><th class="facture-col-qte">Qté</th><th class="facture-col-prix">Prix unitaire</th><th class="facture-col-montant">Montant</th><th class="facture-col-action"></th></tr></thead>
                        <tbody id="factureArticles">${v.articles.map(factureArticleLigneHtml).join('')}</tbody>
                        <tbody id="factureAutres">${v.autres.map(factureLigneAutreHtml).join('')}</tbody>
                    </table>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-click="facture-ajouter-ligne">Ajouter une ligne</button>
            </section>
${factureFraisHtml(livraison, v.choix)}

            <div class="form-row">
                <div class="form-group">
                    <label for="factureCompte">Compte de produit</label>
                    <select id="factureCompte" name="compte">
                        ${v.produits.map(c => `<option value="${escapeHtml(comptaNum(c.numero))}"${comptaNum(c.numero) === v.compteProduit ? ' selected' : ''}>${escapeHtml(`${comptaNum(c.numero)} ${c.nom}`)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="facture-total"><span>Total</span><strong id="factureTotal"></strong></div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="facture-enregistrer">${ecriture ? 'Enregistrer' : 'Créer la facture'}</button>
    `, 'large');

    const form = document.getElementById('factureForm');
    form.__livraison = livraison;
    form.__articles = v.articles;
    form.__ecriture = ecriture;
    brancherFactureForm(form, v.date);
};

// Lignes du formulaire : articles, autres lignes et frais
const lireFactureForm = (form) => {
    const livraison = form.__livraison;
    const articles = Array.from(form.querySelectorAll('.facture-article')).map(tr => {
        const a = form.__articles[Number(tr.getAttribute('data-index'))];
        return {
            ...a,
            quantite: parseInt(tr.querySelector('[name="articleQuantite"]').value, 10) || 0,
            prix: factureLireNombre(tr.querySelector('[name="articlePrix"]').value)
        };
    });
    const autres = Array.from(form.querySelectorAll('.facture-autre')).map(tr => ({
        description: tr.querySelector('[name="autreDescription"]').value.trim(),
        quantite: parseInt(tr.querySelector('[name="autreQuantite"]').value, 10) || 0,
        prix: factureLireNombre(tr.querySelector('[name="autrePrix"]').value)
    }));
    const choix = {
        livraison: form.elements.livraison.value,
        poste: form.elements.poste.checked,
        caissesVertesRendues: parseInt(form.elements.caissesVertesRendues?.value, 10) || 0,
        caissesNoiresRendues: parseInt(form.elements.caissesNoiresRendues?.value, 10) || 0
    };
    return {
        date: form.elements.date.value,
        echeance: form.elements.echeance.value,
        livreLe: form.elements.livreLe?.value || '',
        compte: comptaNum(form.elements.compte?.value),
        articles, autres, choix,
        frais: factureFrais(choix, livraison)
    };
};

const majFactureForm = () => {
    const form = document.getElementById('factureForm');
    if (!form) return;
    const v = lireFactureForm(form);
    const montant = (tr, q, p) => {
        const cell = tr.querySelector('[data-montant]');
        if (cell) cell.textContent = Number.isFinite(p) && q ? factureFmtChf(q * p) : '';
    };
    form.querySelectorAll('.facture-article').forEach((tr, i) => {
        montant(tr, v.articles[i].quantite, v.articles[i].prix);
        tr.querySelector('[name="articlePrix"]').classList.toggle('is-invalid', v.articles[i].quantite > 0 && !Number.isFinite(v.articles[i].prix));
    });
    form.querySelectorAll('.facture-autre').forEach((tr, i) => montant(tr, v.autres[i].quantite, v.autres[i].prix));
    document.getElementById('factureFrais').innerHTML = v.frais.map(f =>
        `<li><span>${escapeHtml(`${f.quantite} × ${f.description}`)}</span><span>${escapeHtml(factureFmtChf(f.quantite * f.prix))}</span></li>`).join('');
    const lignes = [...v.articles, ...v.autres].filter(l => l.quantite > 0 && Number.isFinite(l.prix));
    document.getElementById('factureTotal').textContent = factureFmtChf(factureTotal(lignes, v.frais));
};

const ajouterFactureLigne = () => {
    const tbody = document.getElementById('factureAutres');
    if (!tbody) return;
    tbody.insertAdjacentHTML('beforeend', factureLigneAutreHtml());
    tbody.lastElementChild.querySelector('input')?.focus();
    majFactureForm();
};

const retirerFactureLigne = (el) => {
    el.closest('tr')?.remove();
    majFactureForm();
};

// Lignes de la facture (articles vendus puis autres lignes) et total, après contrôle des
// dates, des prix, du nombre de lignes et du total ; null (avec un message) sinon
const factureLignesValidees = (form, v) => {
    const refuser = (message, champ) => { showToast(message, 'error'); champ?.focus(); return null; };
    if (!comptaIsoValide(v.date)) return refuser('Date de facture invalide', form.elements.date);
    if (v.echeance && !comptaIsoValide(v.echeance)) return refuser('Échéance invalide', form.elements.echeance);
    const sansPrix = v.articles.find(a => a.quantite > 0 && !Number.isFinite(a.prix));
    if (sansPrix) return refuser(`Prix manquant pour ${sansPrix.arome} ${sansPrix.format}`);
    const autreInvalide = v.autres.find(a => (a.description || a.quantite) && (!a.description || !Number.isFinite(a.prix)));
    if (autreInvalide) return refuser('Complétez la description et le prix des autres lignes, ou retirez-les');
    const lignes = [
        ...v.articles.filter(a => a.quantite > 0).map(a => ({ quantite: a.quantite, description: a.description, arome: a.arome, format: a.format, prix: factureArrondi(a.prix), ...(a.offert ? { offert: true } : {}) })),
        ...v.autres.filter(a => a.description && a.quantite > 0).map(a => ({ quantite: a.quantite, description: a.description, arome: '', format: '', prix: factureArrondi(a.prix) }))
    ];
    if (!lignes.length) return refuser('La facture ne contient aucune ligne');
    if (lignes.length > FACTURE_LIGNES_MAX) return refuser(`Une facture contient au plus ${FACTURE_LIGNES_MAX} lignes`);
    const total = factureTotal(lignes, v.frais);
    if (!(total > 0)) return refuser('Le total de la facture doit être positif');
    return { lignes, total };
};

// Exercice de la date de facture, avec son compte de créances et le compte de produit
// choisi ; null (avec un message) sinon
const factureExerciceValide = (v) => {
    const ex = comptaExercicePourDate(v.date, comptaExercices());
    if (!ex) { showToast(`Aucun exercice comptable pour le ${comptaDate(v.date)}`, 'error'); return null; }
    if (!comptaNum(ex.compteCreances)) { showToast('Choisissez le compte des créances clients dans Comptabilité', 'error'); return null; }
    if (!(ex.comptes || []).some(c => c.classe === 'produit' && comptaCompteActif(c) && comptaNum(c.numero) === v.compte)) {
        showToast(`Compte de produit introuvable dans l’exercice ${ex.annee}`, 'error');
        return null;
    }
    return ex;
};

// Facture figée dans le BL (livraisons[].facture) : ce que les exports reprennent
const factureFigee = (v, { ecritureId, lignes, total, dest, livraison }) => ({
    ecritureId,
    date: v.date,
    livreLe: v.livreLe,
    articles: v.articles.map(a => ({ ...a, prix: Number.isFinite(a.prix) ? factureArrondi(a.prix) : null })),
    autres: v.autres.filter(a => a.description).map(a => ({ ...a, prix: Number.isFinite(a.prix) ? factureArrondi(a.prix) : null })),
    choix: v.choix,
    lignes, frais: v.frais, total,
    destinataire: dest,
    prive: factureClientEstPrive(livraison)
});

const enregistrerFacture = () => {
    const form = document.getElementById('factureForm');
    if (!form) return;
    const livraisonId = form.getAttribute('data-id');
    const v = lireFactureForm(form);
    const saisie = factureLignesValidees(form, v);
    if (!saisie) return;
    const { lignes, total } = saisie;
    const ex = factureExerciceValide(v);
    if (!ex) return;
    const compteCreances = comptaNum(ex.compteCreances);

    // Relecture au moment d'écrire (autre appareil)
    const livraisons = DB.get('livraisons') || [];
    const livraison = livraisons.find(l => l.id === livraisonId);
    if (!livraison) { showToast('Livraison supprimée sur un autre appareil', 'error'); modal.hide(); renderCurrentView(); return; }
    const toutes = DB.get('compta_ecritures') || [];
    const avant = factureEcriture(livraison, toutes);
    if ((form.__ecriture?.id || null) !== (avant?.id || null) || (avant && !v11Equal(avant, form.__ecriture))) {
        showToast('Cette facture a changé. Rouvrez-la pour la vérifier.', 'warning');
        return;
    }
    if (avant && (avant.regle?.ecritureId || avant.regle?.date || avant.reglements?.length)) {
        showToast('Cette facture a déjà un paiement : modifiez-la depuis le journal comptable.', 'error');
        return;
    }
    const changeExercice = avant && avant.annee !== ex.annee;
    const ligne = avant && !changeExercice ? avant.ligne : comptaProchaineLigne(ex.annee, toutes);
    if (ligne > COMPTA_XLSX.journal[1]) { showToast(`Le journal ${ex.annee} est plein`, 'error'); return; }

    const dest = factureDestinataire(livraison);
    const ecriture = {
        ...(avant || {}),
        id: avant?.id || generateId(),
        annee: ex.annee, ligne, date: v.date,
        debit: compteCreances, credit: v.compte,
        libelle: `Facture ${factureNomClient(dest)} BL-${getBLNumero(livraison)}`,
        montant: total,
        piece: { ...(avant?.piece || {}), texte: factureNomClient(dest), echeance: v.echeance },
        livraisonId
    };
    Object.keys(ecriture.piece).forEach(k => { if (!ecriture.piece[k]) delete ecriture.piece[k]; });
    const facture = factureFigee(v, { ecritureId: ecriture.id, lignes, total, dest, livraison });
    const ok = DB.setMany({
        livraisons: livraisons.map(l => (l.id === livraisonId ? { ...l, facture } : l)),
        compta_ecritures: avant ? toutes.map(e => (e.id === avant.id ? ecriture : e)) : [...toutes, ecriture]
    }, avant ? 'modification de facture' : 'création de facture');
    if (!ok) return;
    showToast(avant && !changeExercice ? 'Facture modifiée' : 'Facture créée. Son numéro sera attribué à la synchronisation.', avant && !changeExercice ? 'success' : 'warning');
    renderCurrentView();
    showFactureResume(livraisonId);
};

// --- Fiche de la facture --------------------------------------------------------------

const showFactureResume = (livraisonId) => {
    const livraison = (DB.get('livraisons') || []).find(l => l.id === livraisonId);
    const ecritures = DB.get('compta_ecritures') || [];
    const ecriture = factureEcriture(livraison, ecritures);
    if (!livraison || !ecriture) { showFactureModal(livraisonId); return; }
    const f = livraison.facture;
    const etat = factureEtat(ecriture, ecritures);
    const numero = factureNumero(ecriture);
    const confirme = numero !== 'À confirmer';
    const paye = !!(ecriture.regle?.ecritureId || ecriture.regle?.date || ecriture.reglements?.length);
    const ligneHtml = (l) => `
        <tr>
            <td>
                <div>${escapeHtml(l.arome ? `${l.arome} · ${l.format}` : l.description)}${l.offert ? ' <span class="text-muted">offert</span>' : ''}</div>
                <div class="facture-detail">${escapeHtml(`${twinFmtInt(l.quantite)} × ${factureFmtChf(l.prix)}`)}</div>
            </td>
            <td class="facture-col-montant">${escapeHtml(factureFmtChf(l.quantite * l.prix))}</td>
        </tr>`;
    const menu = rowMenuHtml(`Facture ${numero}`, `
        ${paye ? '' : `<button type="button" data-click="facture-modifier" data-id="${escapeHtml(livraisonId)}">Modifier</button>`}
        <button type="button" data-click="facture-journal">Voir dans la comptabilité</button>
        ${paye ? '' : `<button type="button" class="is-danger" data-click="facture-supprimer" data-id="${escapeHtml(livraisonId)}">Supprimer la facture</button>`}`);
    modal.show(`Facture ${confirme ? `n° ${numero}` : '(n° à confirmer)'}`, `
        <div class="trace-sheet facture-resume">
            <div class="facture-entete">
                <div>
                    <div class="rappel-client-name">${escapeHtml(factureNomClient(f.destinataire || factureDestinataire(livraison)))}</div>
                    <div class="rappel-client-info">BL-${escapeHtml(String(getBLNumero(livraison)))}</div>
                </div>
                <span class="trace-status ${etat.regle ? 'trace-status--success' : etat.echue ? 'trace-status--danger' : 'trace-status--warning'}">${escapeHtml(etat.texte)}</span>
            </div>
            <div class="trace-dates">
                <div class="trace-date"><span class="trace-date-label">Date</span><span class="trace-date-value">${escapeHtml(comptaDate(ecriture.date))}</span></div>
                <div class="trace-date"><span class="trace-date-label">Payable jusqu’au</span><span class="trace-date-value">${escapeHtml(ecriture.piece?.echeance ? comptaDate(ecriture.piece.echeance) : '—')}</span></div>
                <div class="trace-date"><span class="trace-date-label">${etat.regle ? 'Montant' : 'Reste à payer'}</span><span class="trace-date-value">${escapeHtml(factureFmtChf(etat.regle ? ecriture.montant : etat.solde))}</span></div>
            </div>
            <div>
                <table class="facture-table">
                    <thead><tr><th>Article</th><th class="facture-col-montant">Montant</th></tr></thead>
                    <tbody>${(f.lignes || []).map(ligneHtml).join('')}</tbody>
                    ${(f.frais || []).length ? `<tbody class="facture-table-frais">${f.frais.map(ligneHtml).join('')}</tbody>` : ''}
                    <tfoot><tr><th>Total</th><th class="facture-col-montant">${escapeHtml(factureFmtChf(ecriture.montant))}</th></tr></tfoot>
                </table>
            </div>
            ${Math.abs(factureArrondi(f.total) - factureArrondi(ecriture.montant)) >= 0.01 ? `<p class="trace-alert">Le montant du journal (${escapeHtml(factureFmtChf(ecriture.montant))}) diffère de celui de la facture (${escapeHtml(factureFmtChf(f.total))}).</p>` : ''}
            ${confirme ? '' : '<p class="trace-alert">Numéro en attente de synchronisation : l’export sera possible une fois la facture synchronisée.</p>'}
        </div>
    `, `
        <span class="modal-footer-start">${menu}</span>
        <button class="btn btn-secondary" data-click="close-modal">Fermer</button>
        <button class="btn btn-secondary" data-click="facture-export-excel" data-id="${escapeHtml(livraisonId)}"${confirme ? '' : ' disabled'}>Exporter Excel</button>
        <button class="btn btn-primary" data-click="facture-export-pdf" data-id="${escapeHtml(livraisonId)}"${confirme ? '' : ' disabled'}>Exporter PDF</button>
    `, 'large');
};

const supprimerFacture = async (livraisonId) => {
    const session = _appSessionGen;
    const livraison = (DB.get('livraisons') || []).find(l => l.id === livraisonId);
    const ecriture = factureEcriture(livraison);
    if (!livraison) return;
    const ok = await confirmDialog(`Supprimer la facture ${ecriture ? factureNumero(ecriture) : ''} de BL-${getBLNumero(livraison)} et son écriture comptable ?`, { danger: true, confirmLabel: 'Supprimer' });
    if (!ok || session !== _appSessionGen) return;
    const livraisons = DB.get('livraisons') || [];
    const toutes = DB.get('compta_ecritures') || [];
    const actuelle = livraisons.find(l => l.id === livraisonId);
    const e = factureEcriture(actuelle, toutes);
    if (!actuelle || (ecriture && !v11Equal(ecriture, e))) {
        showToast('Cette facture a changé. Rouvrez-la avant de la supprimer.', 'warning');
        return;
    }
    if (e && (e.regle?.ecritureId || e.regle?.date || e.reglements?.length || toutes.some(x => comptaLieeAuPaiement(x, e.id)))) {
        showToast('Cette facture a un paiement lié : supprimez d’abord le paiement dans le journal.', 'error');
        return;
    }
    const { facture, ...sansFacture } = actuelle;
    if (!DB.setMany({
        livraisons: livraisons.map(l => (l.id === livraisonId ? sansFacture : l)),
        compta_ecritures: e ? toutes.filter(x => x.id !== e.id) : toutes
    }, 'suppression de facture')) return;
    modal.hide();
    showToast('Facture supprimée');
    renderCurrentView();
};

// --- Données d'export -----------------------------------------------------------------

const factureDonneesExport = (livraisonId) => {
    const livraison = (DB.get('livraisons') || []).find(l => l.id === livraisonId);
    const ecriture = factureEcriture(livraison);
    if (!livraison || !ecriture) { showToast('Facture introuvable', 'error'); return null; }
    if (!factureNumeroConfirme(ecriture)) { showToast('Numéro de facture en attente de synchronisation', 'warning'); return null; }
    const f = livraison.facture;
    const dest = f.destinataire || factureDestinataire(livraison);
    const lignes = f.lignes || [];
    const frais = (f.frais || []).slice(0, FACTURE_XLSX.frais[1] - FACTURE_XLSX.frais[0] + 1);
    const sousTotal = factureArrondi(lignes.reduce((t, l) => t + l.quantite * l.prix, 0));
    return {
        livraison, ecriture,
        numero: String(ecriture.ligne),
        date: ecriture.date,
        livreLe: f.prive ? '' : (f.livreLe || ''),
        prive: !!f.prive,
        destinataire: [dest.societe || dest.nom, dest.societe && dest.nom !== dest.societe ? dest.nom : '', dest.adresse, dest.localite].filter(Boolean),
        lignes, frais, sousTotal,
        total: factureArrondi(sousTotal + frais.reduce((t, l) => t + l.quantite * l.prix, 0)),
        paiement: f.prive ? FACTURE_PAIEMENT.prive : FACTURE_PAIEMENT.normal,
        nomFichier: `Facture-${ecriture.ligne}_${ecriture.date}`
    };
};

const telechargerFacture = async (blob, filename, message, session) => {
    if (!await downloadBlob(blob, filename, session)) return;
    showToast(message);
};

// --- Export Excel (modèle « facture ») ------------------------------------------------

// Facture déjà remplie : numéro, destinataire, articles ou frais présents dans la feuille
const factureModeleRempli = async (zip) => {
    const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
    for (const [, colonne, ligne, contenu] of xml.matchAll(/<c r="([A-F])(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const n = Number(ligne);
        const saisie = colonne === 'F' ? n === 5 || (n >= 8 && n <= 11)
            : [FACTURE_XLSX.lignes, FACTURE_XLSX.frais].some(([debut, fin]) => n >= debut && n <= fin);
        if (saisie && /<(?:v|t)\b[^>]*>[^<\s]/.test(contenu || '')) return true;
    }
    return false;
};

const exportFactureExcel = async (livraisonId) => {
    const session = _appSessionGen;
    if (typeof JSZip === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
    const d = factureDonneesExport(livraisonId);
    if (!d) return;
    let zip;
    try {
        zip = await ouvrirModele('facture');
    } catch (e) {
        console.error('Modèle de la facture :', e);
        showToast(e.message, 'error');
        return;
    }
    try {
        const parser = new DOMParser();
        const lire = async (nom) => {
            const doc = parser.parseFromString(await zip.file(nom).async('string'), 'text/xml');
            if (doc.getElementsByTagName('parsererror').length) throw new Error(`XML illisible : ${nom}`);
            return doc;
        };
        const sheet = await lire('xl/worksheets/sheet1.xml');
        const styles = await lire('xl/styles.xml');

        const lignesXml = new Map(Array.from(sheet.getElementsByTagName('row')).map(r => [Number(r.getAttribute('r')), r]));
        const cellule = (ref) => {
            const n = Number(ref.replace(/^[A-Z]+/, ''));
            const row = lignesXml.get(n);
            const c = row && Array.from(row.getElementsByTagName('c')).find(x => x.getAttribute('r') === ref);
            if (!c) throw new Error(`Cellule absente du modèle : ${ref}`);
            return c;
        };
        const vider = (c, garderFormule = false) => {
            ['t', 'vm', 'cm'].forEach(a => c.removeAttribute(a));
            Array.from(c.childNodes).forEach(n => { if (!(garderFormule && n.localName === 'f')) c.removeChild(n); });
        };
        const texte = (ref, valeur) => {
            const c = cellule(ref);
            vider(c);
            const s = xmlSafeText(valeur);
            if (!s) return;
            c.setAttribute('t', 'inlineStr');
            const is = sheet.createElementNS(NS, 'is');
            const t = sheet.createElementNS(NS, 't');
            t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
            t.textContent = s;
            is.appendChild(t);
            c.appendChild(is);
        };
        const nombre = (ref, valeur, garderFormule = false) => {
            const c = cellule(ref);
            vider(c, garderFormule);
            const v = sheet.createElementNS(NS, 'v');
            v.textContent = String(valeur);
            c.appendChild(v);
        };
        const afficher = (n) => lignesXml.get(n)?.removeAttribute('hidden');

        // Dates au format JJ.MM.AAAA (le format du modèle dépend de l'ordinateur)
        const cellXfs = styles.getElementsByTagName('cellXfs')[0];
        let numFmts = styles.getElementsByTagName('numFmts')[0];
        if (!numFmts) {
            numFmts = styles.createElementNS(NS, 'numFmts');
            styles.documentElement.insertBefore(numFmts, styles.documentElement.firstElementChild);
        }
        const fmts = Array.from(numFmts.getElementsByTagName('numFmt'));
        const fmtId = String(Math.max(163, ...fmts.map(f => Number(f.getAttribute('numFmtId')) || 0)) + 1);
        const fmt = styles.createElementNS(NS, 'numFmt');
        fmt.setAttribute('numFmtId', fmtId);
        fmt.setAttribute('formatCode', 'dd\\.mm\\.yyyy');
        numFmts.appendChild(fmt);
        numFmts.setAttribute('count', String(fmts.length + 1));
        const xfs = Array.from(cellXfs.getElementsByTagName('xf'));
        const date = (ref, iso) => {
            const serie = excelDateSerial(iso);
            if (serie === null) { texte(ref, ''); return; }
            const c = cellule(ref);
            const xf = xfs[Number(c.getAttribute('s')) || 0].cloneNode(true);
            xf.setAttribute('numFmtId', fmtId);
            xf.setAttribute('applyNumberFormat', '1');
            cellXfs.appendChild(xf);
            cellXfs.setAttribute('count', String(cellXfs.getElementsByTagName('xf').length));
            c.setAttribute('s', String(cellXfs.getElementsByTagName('xf').length - 1));
            nombre(ref, serie);
        };

        date('F4', d.date);
        nombre('F5', d.numero);
        if (d.livreLe) { texte('E6', 'Livré le'); date('F6', d.livreLe); }
        d.destinataire.filter(Boolean).forEach((l, i) => texte(`F${8 + i}`, l));

        const ecrireLigne = (r, l) => {
            afficher(r);
            nombre(`A${r}`, l.quantite);
            texte(`B${r}`, l.description);
            texte(`C${r}`, l.arome || '');
            texte(`D${r}`, l.format || '');
            nombre(`E${r}`, l.prix);
            nombre(`F${r}`, factureArrondi(l.quantite * l.prix), true);
        };
        d.lignes.forEach((l, i) => ecrireLigne(FACTURE_XLSX.lignes[0] + i, l));
        d.frais.forEach((l, i) => ecrireLigne(FACTURE_XLSX.frais[0] + i, l));
        nombre(`F${FACTURE_XLSX.sousTotal}`, d.sousTotal, true);
        nombre(`F${FACTURE_XLSX.total}`, d.total, true);
        texte(`B${FACTURE_XLSX.paiement}`, d.paiement);

        zip.file('xl/worksheets/sheet1.xml', serializeXlsxXml(sheet));
        zip.file('xl/styles.xml', serializeXlsxXml(styles));
        const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
        await telechargerFacture(blob, `${d.nomFichier}.xlsx`, 'Facture exportée en Excel', session);
    } catch (e) {
        console.error('exportFactureExcel', e);
        showToast('Erreur lors de l’export Excel de la facture', 'error');
    }
};

// --- Export PDF (mise en page du modèle Excel) ----------------------------------------

const FACTURE_PDF_IMAGES = {};
const chargerImageFacture = (chemin) => {
    if (!FACTURE_PDF_IMAGES[chemin]) {
        FACTURE_PDF_IMAGES[chemin] = fetch(chemin).then(r => {
            if (!r.ok) throw new Error(`Image introuvable : ${chemin}`);
            return r.blob();
        }).then(blob => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error(`Lecture impossible : ${chemin}`));
            reader.readAsDataURL(blob);
        })).catch(err => { delete FACTURE_PDF_IMAGES[chemin]; throw err; });
    }
    return FACTURE_PDF_IMAGES[chemin];
};

// Colonnes du modèle (pt) : A 34,5 · B 121,5 · C 84,75 · D 32,25 · E 60 · F 80,25.
// Comme l'impression Excel : zone A1:F77 (le QR TWINT des colonnes G-H n'y est
// pas, choix de Philippe), marges de 2,54 cm, ajustée à une page.
const FACTURE_PDF = {
    col: { A: 0, B: 34.5, C: 156, D: 240.75, E: 273, F: 333, G: 413.25 },
    ligneH: 14.4, pageL: 595.28, pageH: 841.89, margeX: 72, margeY: 72,
    vert: [0x38, 0x7E, 0x58]
};

// Outils de dessin aux coordonnées du modèle, réduits pour tenir sur une page.
// Hauteurs du modèle : en-tête 214,2 pt, lignes 14,4, total 14,25, pied 214,2
const pinceauFacture = (doc, police, d) => {
    const POLICE = police ? 'Carlito' : 'helvetica';
    const FACTEUR = police ? 1 : 0.9;
    const { col: COL, ligneH: H, pageL, pageH, margeX, margeY } = FACTURE_PDF;
    const PIED = 9 * H + 2.85 + 7.5 + 2.25 + 72;
    const hauteurTotale = 214.2 + (d.lignes.length + d.frais.length + 1) * H + 14.25 + PIED;
    const s = Math.min(1, (pageL - 2 * margeX) / COL.G, (pageH - 2 * margeY) / hauteurTotale);
    const X = (x) => margeX + x * s;
    const Y = (y) => margeY + y * s;

    const ecrire = (valeur, x, bas, opts = {}) => {
        const str = String(valeur ?? '');
        if (!str.trim()) return;
        doc.setFont(POLICE, opts.gras && police ? 'bold' : 'normal');
        let taille = (opts.taille || 11) * FACTEUR * s;
        doc.setFontSize(taille);
        if (opts.largeur) {
            const w = doc.getTextWidth(str);
            if (w > opts.largeur * s) { taille *= opts.largeur * s / w; doc.setFontSize(taille); }
        }
        const [r, g, b] = opts.couleur || [0, 0, 0];
        doc.setTextColor(r, g, b);
        doc.text(str, X(x), Y(bas) - 3.2 * s, { align: opts.align || 'left' });
        // Carlito n'a pas de graisse : gras simulé par un léger décalage
        if (opts.gras && police) doc.text(str, X(x) + 0.35 * s, Y(bas) - 3.2 * s, { align: opts.align || 'left' });
    };
    const image = (src, type, x, y, w, h) => doc.addImage(src, type, X(x), Y(y), w * s, h * s, undefined, 'FAST');
    const trait = (x1, y1, x2, y2) => doc.line(X(x1), Y(y1), X(x2), Y(y2));
    const cadre = (x, haut, w, h) => doc.rect(X(x), Y(haut), w * s, h * s);
    return { doc, s, ecrire, image, trait, cadre };
};

// En-tête (lignes 1 à 15) : images, date, numéro, date de livraison et destinataire
const dessinerEnteteFacture = ({ ecrire, image }, d, img) => {
    const { col: COL, ligneH: H } = FACTURE_PDF;
    image(img.logo, 'JPEG', 0.7, 2.9, 71.5, 71.9);
    image(img.titre, 'JPEG', 283.3, 9.2, 128.1, 40.5);
    image(img.slogan, 'PNG', 1.2, 78.5, 150, 19.2);
    image(img.contact, 'PNG', 1.5, 101.3, 132.5, 67.3);
    ecrire('Date :', COL.E + 2, 65.7);
    ecrire(comptaDate(d.date), COL.G - 2, 65.7, { align: 'right' });
    ecrire('FACTURE N°', COL.E + 2, 80.1);
    ecrire(d.numero, COL.G - 2, 80.1, { align: 'right' });
    if (d.livreLe) {
        ecrire('Livré le', COL.E + 2, 96.9);
        ecrire(comptaDate(d.livreLe), COL.G - 2, 96.9, { align: 'right' });
    }
    ecrire('À', COL.D + 9, 114, { taille: 14 });
    d.destinataire.forEach((l, i) => ecrire(l, COL.G - 2, 120.3 + i * H, { align: 'right', largeur: 250 }));
};

// Tableau : lignes, sous-total, frais et total. Renvoie le bas du total.
const dessinerTableauFacture = ({ doc, s, ecrire, trait, cadre }, d) => {
    const { col: COL, ligneH: H } = FACTURE_PDF;
    let y = 214.2;
    ecrire('QTT', COL.A + 2, y);
    ecrire('Description', COL.B + 2, y);
    ecrire('Prix unitaire', COL.E + 2, y);
    ecrire('Montant', COL.F + 2, y);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.6 * s);
    const ligne = (l) => {
        const bas = y + H;
        ecrire(l.quantite, (COL.A + COL.B) / 2, bas, { align: 'center' });
        ecrire(l.description, COL.B + 2, bas, { largeur: (l.arome ? COL.C - COL.B : COL.E - COL.B) - 4 });
        if (l.arome) ecrire(l.arome, COL.C + 2, bas, { largeur: COL.D - COL.C + 10 });
        if (l.format) ecrire(l.format, COL.E - 2, bas, { align: 'right', largeur: COL.E - COL.D - 4 });
        ecrire(factureFmtChf(l.prix), (COL.E + COL.F) / 2, bas, { align: 'center', largeur: COL.F - COL.E - 4 });
        ecrire(factureFmtChf(l.quantite * l.prix), (COL.F + COL.G) / 2, bas, { align: 'center', largeur: COL.G - COL.F - 4 });
        trait(COL.A, y, COL.G, y);
        trait(COL.A, bas, COL.G, bas);
        [COL.A, COL.B, COL.E, COL.F, COL.G].forEach(x => trait(x, y, x, bas));
        y = bas;
    };
    d.lignes.forEach(ligne);
    y += H;
    ecrire('Sous-total', COL.F - 2, y, { align: 'right', gras: true });
    ecrire(factureFmtChf(d.sousTotal), (COL.F + COL.G) / 2, y, { align: 'center', gras: true });
    [[COL.F, y - H, COL.G, y - H], [COL.F, y, COL.G, y], [COL.F, y - H, COL.F, y], [COL.G, y - H, COL.G, y]].forEach(t => trait(...t));
    d.frais.forEach(ligne);
    y += 14.25;
    ecrire('Total', COL.F - 2, y, { align: 'right', gras: true, taille: 12 });
    ecrire(factureFmtChf(d.total), (COL.F + COL.G) / 2, y, { align: 'center', gras: true, taille: 12 });
    cadre(COL.F, y - 14.25, COL.G - COL.F, 14.25);
    return y;
};

// Pied : coordonnées bancaires, conditions de paiement, montagne
const dessinerPiedFacture = ({ ecrire, image }, d, img, haut) => {
    const { col: COL, ligneH: H, vert } = FACTURE_PDF;
    FACTURE_BANQUE.forEach((l, i) => {
        const bas = haut + (i + 2) * H + (i >= 4 ? 2.85 : 0);
        ecrire(l.texte, COL.B + 2, bas, { couleur: vert, gras: l.gras });
    });
    ecrire(d.paiement, COL.B + 2, haut + 9 * H + 2.85, { couleur: vert });
    const hautMontagne = haut + 9 * H + 2.85 + 7.5 + 2.25;
    image(img.montagne, 'PNG', COL.D + 1.75, hautMontagne, 169, 72);
};

const exportFacturePDF = async (livraisonId) => {
    const session = _appSessionGen;
    const d = factureDonneesExport(livraisonId);
    if (!d) return;
    if (!window.jspdf?.jsPDF) {
        showToast('Bibliothèque PDF non chargée — vérifiez la connexion internet puis rechargez l’app', 'error');
        return;
    }
    try {
        const [logo, contact, titre, slogan, montagne, police] = await Promise.all([
            ...['facture-template/logo.jpeg', 'facture-template/contact.png', 'facture-template/titre.jpeg',
                'bl-template/tagline.png', 'bl-template/mountain.png'].map(n => chargerImageFacture(`icons/${n}`)),
            chargerPoliceBL()
        ]);
        const img = { logo, contact, titre, slogan, montagne };
        const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
        if (police) {
            doc.addFileToVFS('Carlito-Regular.ttf', police);
            doc.addFont('Carlito-Regular.ttf', 'Carlito', 'normal');
            doc.addFont('Carlito-Regular.ttf', 'Carlito', 'bold');
        }
        doc.setProperties({ title: `Facture ${d.numero}` });
        const pinceau = pinceauFacture(doc, police, d);
        dessinerEnteteFacture(pinceau, d, img);
        const basTotal = dessinerTableauFacture(pinceau, d);
        dessinerPiedFacture(pinceau, d, img, basTotal + FACTURE_PDF.ligneH);

        const blob = doc.output('blob');
        await telechargerFacture(blob, `${d.nomFichier}.pdf`, 'Facture exportée en PDF', session);
    } catch (e) {
        console.error('exportFacturePDF', e);
        showToast('Erreur lors de la génération du PDF de la facture', 'error');
    }
};

// --- Actions --------------------------------------------------------------------------
CLICK_HANDLERS['facture-ouvrir'] = (el) => showFactureModal(el.getAttribute('data-id'));
CLICK_HANDLERS['facture-modifier'] = (el) => showFactureModal(el.getAttribute('data-id'), { edition: true });
CLICK_HANDLERS['facture-enregistrer'] = () => enregistrerFacture();
CLICK_HANDLERS['facture-ajouter-ligne'] = () => ajouterFactureLigne();
CLICK_HANDLERS['facture-retirer-ligne'] = (el) => retirerFactureLigne(el);
CLICK_HANDLERS['facture-supprimer'] = (el) => supprimerFacture(el.getAttribute('data-id'));
CLICK_HANDLERS['facture-export-excel'] = (el) => exportFactureExcel(el.getAttribute('data-id'));
CLICK_HANDLERS['facture-export-pdf'] = (el) => exportFacturePDF(el.getAttribute('data-id'));
CLICK_HANDLERS['facture-journal'] = () => { modal.hide(); window.location.hash = '#comptabilite'; };
