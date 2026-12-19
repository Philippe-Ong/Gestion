// Consommables « contenants » toujours attendus (bouteilles + bouchons)
const CONTAINER_CONSOMMABLES = [
    { nom: 'Bouteilles vides 25cl', unite: 'pcs', seuilAlerte: 0 },
    { nom: 'Bouteilles vides 50cl', unite: 'pcs', seuilAlerte: 0 },
    { nom: 'Bouteilles vides 1L', unite: 'pcs', seuilAlerte: 0 },
    { nom: 'Bouchons 25cl', unite: 'pcs', seuilAlerte: 0 },
    { nom: 'Bouchons 50cl/100cl', unite: 'pcs', seuilAlerte: 0 }
];

// Articles proposés pour un inventaire vide, sur demande explicite : une fonction
// de rendu n'écrit jamais (un appareil neuf, avant le premier chargement cloud,
// semait des doublons — audit du 23.10, n° 7).
const DEFAULT_CONSOMMABLES = [
    { nom: 'Eau', unite: 'L', seuilAlerte: 0 },
    { nom: 'Sucre', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Citron', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Menthe', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Hibiscus', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Mûre sauvage', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Poire à botzi', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Sureau', unite: 'kg', seuilAlerte: 0 },
    { nom: 'Herbes des alpes', unite: 'kg', seuilAlerte: 0 },
    ...CONTAINER_CONSOMMABLES
];

// Migration unique : garantit la présence des bouteilles et bouchons dans un
// inventaire existant. Jamais sur un inventaire vide (pas encore chargé).
const ensureContainerConsommables = (items) => {
    if (items.length === 0 || localStorage.getItem('thecol_migr_contenants') === '1') return items;
    let changed = false;

    // Héritage : un ancien article « Capsules » devient « Bouchons 50cl/100cl »
    const capsulesAncien = items.find(item => normalizeName(item.nom).includes('capsule'));
    if (capsulesAncien && !findInventaireItemByName(items, 'Bouchons 50cl/100cl')) {
        capsulesAncien.nom = 'Bouchons 50cl/100cl';
        changed = true;
    }

    CONTAINER_CONSOMMABLES.forEach(c => {
        if (!findInventaireItemByName(items, c.nom)) {
            items.push({ id: generateId(), categorie: 'consommable', quantite: 0, ...c });
            changed = true;
        }
    });

    if (changed) DB.set('inventaire', items);
    localStorage.setItem('thecol_migr_contenants', '1');
    return items;
};

const seedInventaireParDefaut = () => {
    const items = DB.get('inventaire') || [];
    if (items.length > 0) {
        renderInventaire();
        return;
    }
    DB.set('inventaire', DEFAULT_CONSOMMABLES.map(c => ({ ...c, id: generateId(), categorie: 'consommable', quantite: 0 })));
    localStorage.setItem('thecol_migr_contenants', '1');
    showToast('Articles de base créés');
    renderInventaire();
};

// --- Inventaire : ingrédients suivis par lot fournisseur (v12.9) ---
// Contenants (bouteilles, bouchons, étiquettes…) : comptés sans lot. Les autres
// consommables sont des ingrédients ; tous sauf l'eau sont suivis par lot.
// article.lots = [{ id, numLot, quantite, quantiteRecue, dateReception,
// fournisseur, dateLimite, dateRetrait }] ; article.quantite reste le total, et
// la part non couverte par les lots est le stock « sans n° de lot » (antérieur
// au suivi), utilisé en premier.
const isContenantNom = (nom) => /^(bouteille|bouchon|etiquette|capsule|carton|caisse|couvercle)/.test(normalizeName(nom));
// Type d'article (v14.7) : choisi sur la fiche (item.type) ; à défaut, déduit du
// nom comme avant. Seuls les ingrédients entrent dans les recettes et les lots.
const INV_TYPES = {
    ingredient: { titre: 'Ingrédients', label: 'Ingrédient' },
    emballage: { titre: 'Emballages', label: 'Emballage (bouteilles, bouchons, cartons)' },
    entretien: { titre: 'Nettoyage et hygiène', label: 'Nettoyage et hygiène' },
    fourniture: { titre: 'Fournitures', label: 'Fourniture' },
    equipement: { titre: 'Équipement', label: 'Équipement' }
};
// Nom d'article avec une majuscule initiale (v14.7, choix de Philippe) :
// appliqué à l'enregistrement, à l'import et à l'affichage des anciens noms
const invMajuscule = (nom) => {
    const s = String(nom ?? '').trim();
    return s ? s.charAt(0).toLocaleUpperCase('fr-CH') + s.slice(1) : s;
};
// Site d'achat d'un article (v14.7, choix de Philippe) : http(s) seulement, « https:// »
// ajouté si l'adresse est tapée sans (« galaxus.ch/… »). null = adresse invalide
const invUrlAchat = (valeur) => {
    const brut = String(valeur ?? '').trim();
    if (!brut) return '';
    const avecSchema = /^[a-z][a-z0-9+.-]*:/i.test(brut) ? brut : `https://${brut.replace(/^\/+/, '')}`;
    try {
        const url = new URL(avecSchema);
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) return null;
        return url.href;
    } catch { return null; }
};
const invSiteNom = (href) => {
    try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return ''; }
};
const invLienSiteHtml = (item) => {
    const href = invUrlAchat(item?.urlAchat);
    if (!href) return '';
    return `<a class="btn btn-sm btn-ghost inv-site" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(href)}">${escapeHtml(invSiteNom(href))}<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>`;
};
const INV_UNITES = ['pcs', 'kg', 'g', 'L', 'mL', 'm', 'caisse(s)', 'bâton', ...UNITES_COMPTAGE];
const invTypeArticle = (item) => {
    if (!item) return null;
    if (item.categorie === 'equipement') return 'equipement';
    if (INV_TYPES[item.type] && item.type !== 'equipement') return item.type;
    return isContenantNom(item.nom) ? 'emballage' : 'ingredient';
};
const isIngredientArticle = (item) => invTypeArticle(item) === 'ingredient';
const isLotSuiviArticle = (item) => isIngredientArticle(item) && !isWaterIngredient(item.nom);

const arrondiInv = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
// Stock de l'inventaire affiché au dixième (les calculs gardent arrondiInv).
// Une quantité non nulle qui s'arrondirait à 0 garde deux décimales ; « || 0 » évite « -0 ».
const invFmtNombre = (n) => {
    const v = Number(n) || 0;
    const dixieme = Math.round(v * 10) / 10 || 0;
    if (dixieme === 0 && v !== 0) return (Math.round(v * 100) / 100 || 0).toLocaleString('fr-CH', { maximumFractionDigits: 2 });
    return dixieme.toLocaleString('fr-CH', { maximumFractionDigits: 1 });
};
// Dosages (recettes, production, traçabilité) : précision complète
const invFmtPrecis = (n) => arrondiInv(n).toLocaleString('fr-CH', { maximumFractionDigits: 4 });
const invFmtQtePrecis = (n, unite) => `${invFmtPrecis(n)} ${displayUnit(unite || '')}`.trim();
const invFmtQte = (n, unite) => `${invFmtNombre(n)} ${displayUnit(unite || '')}`.trim();
const normLotFournisseur = (v) => String(v ?? '').trim().toLowerCase();

const memeOrigineIngredient = (lot, numero, fournisseur) =>
    normLotFournisseur(lot.numLot) === normLotFournisseur(numero)
    && normLotFournisseur(lot.fournisseur) === normLotFournisseur(fournisseur);

const trouverLotIngredient = (item, ligne) => {
    const candidats = (item.lots || []).filter(lot => ligne.lotFournisseurId
        ? lot.id === ligne.lotFournisseurId : memeOrigineIngredient(lot, ligne.numLot, ligne.fournisseur));
    return candidats.length === 1 ? candidats[0] : null;
};

const prixAchatDansUnite = (item, unite, lot) => {
    const prix = lot?.prixAchat ?? item?.prixAchat;
    if (!estMontantConnu(prix?.montant)) return null;
    const quantite = convertQuantity(1, unite, prix.unite);
    return quantite === null ? null : prix.montant * quantite;
};

const invChampPrixAchat = (id, unite, montant = null) => `
    <div class="form-group">
        <label for="${id}">Prix d’achat (CHF / ${escapeHtml(unite)})</label>
        <input type="number" id="${id}" min="0" step="any" inputmode="decimal" value="${estMontantConnu(montant) ? montant : ''}">
    </div>`;

// Prix d'achat et référence comptable (n° de pièce, année : v14.7, comme le
// classeur « Inventaire comptable »)
const lirePrixAchatInventaire = form => {
    const valeur = form.querySelector('#invPrixAchat')?.value ?? '';
    const piece = (form.querySelector('#invRefPiece')?.value || '').trim();
    const annee = (form.querySelector('#invRefAnnee')?.value || '').trim();
    const ecritureId = form.querySelector('#invEcriture')?.value || '';
    return {
        ...(valeur === '' ? {} : { prixAchat: { montant: Number(valeur), unite: form.dataset.unite } }),
        ...(ecritureId ? { ecritureId } : {}),
        ...(piece ? { refPiece: piece } : {}),
        ...(annee ? { refAnnee: annee } : {})
    };
};

// Pièce comptable liée : écriture du journal de la Comptabilité (ecritureId),
// dont le n° (ligne) et l'année priment sur la référence saisie à la main
const invEcritureLiee = (item, ecritures = DB.get('compta_ecritures') || []) =>
    item?.ecritureId ? ecritures.find(e => e.id === item.ecritureId) || null : null;
const invRefComptable = (item, ecritures) => {
    const e = invEcritureLiee(item, ecritures);
    return e ? { piece: String(e.ligne ?? ''), annee: String(e.annee ?? ''), ecriture: e }
        : { piece: item?.refPiece || '', annee: item?.refAnnee || '', ecriture: null };
};
// Pièce comptable : un seul champ avec suggestions (v14.7). On tape un n°, un
// mot du libellé, un montant, une date ou un compte ; la liste sous le champ
// propose les écritures du journal qui contiennent tous les mots. Le choix est
// gardé dans le champ caché #invEcriture ; vider le champ retire le lien.
const invTexteEcriture = (e) => `n° ${e.ligne} · ${e.annee} · ${comptaDate(e.date)} · ${e.libelle || 'sans libellé'} · ${comptaFmt(e.montant)} CHF`;
const INV_SUGGESTIONS_MAX = 30;
const invEcrituresTriees = () => (DB.get('compta_ecritures') || []).slice()
    .sort((a, b) => (Number(b.annee) || 0) - (Number(a.annee) || 0) || (Number(b.ligne) || 0) - (Number(a.ligne) || 0));
const invEcrituresTrouvees = (recherche) => {
    const mots = invNormTexte(recherche).split(' ').filter(Boolean);
    const toutes = invEcrituresTriees();
    if (!mots.length) return toutes;
    return toutes.filter(e => {
        const texte = invNormTexte(`${invTexteEcriture(e)} ${e.montant} ${e.debit || ''} ${e.credit || ''}`);
        return mots.every(m => texte.includes(m));
    });
};
const invEcritureInitiale = (item) => {
    const toutes = DB.get('compta_ecritures') || [];
    return invEcritureLiee(item, toutes)
        || toutes.find(e => item.refPiece && String(e.ligne) === String(item.refPiece) && String(e.annee) === String(item.refAnnee))
        || null;
};

// Champs « Pièce comptable » (champ à suggestions, n°, année), communs à la
// fenêtre du prix d'achat et à la fiche d'un nouvel article
const invChampsPieceHtml = (item = {}) => {
    const choisie = invEcritureInitiale(item);
    return `
    ${(DB.get('compta_ecritures') || []).length ? `<div class="form-group inv-combo">
        <label for="invEcritureRecherche">Pièce comptable</label>
        <input type="text" id="invEcritureRecherche" class="inv-ecriture-recherche" placeholder="N°, libellé, montant, date…" autocomplete="off"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="invEcritureSuggestions" value="${escapeHtml(choisie ? invTexteEcriture(choisie) : '')}">
        <input type="hidden" id="invEcriture" value="${escapeHtml(choisie?.id || '')}">
        <ul class="inv-combo-liste" id="invEcritureSuggestions" role="listbox" aria-label="Écritures du journal" hidden></ul>
    </div>` : ''}
    <div class="form-row">
        <div class="form-group">
            <label for="invRefPiece">N° de pièce comptable</label>
            <input type="text" id="invRefPiece" maxlength="40" value="${escapeHtml(item.refPiece || '')}">
        </div>
        <div class="form-group">
            <label for="invRefAnnee">Année</label>
            <input type="text" id="invRefAnnee" maxlength="12" value="${escapeHtml(item.refAnnee || '')}">
        </div>
    </div>`;
};

const invBrancherChampsPiece = () => {
    const champ = document.getElementById('invEcritureRecherche');
    const cache = document.getElementById('invEcriture');
    const liste = document.getElementById('invEcritureSuggestions');
    if (!champ || !cache || !liste) return;
    let trouvees = [];
    let actif = -1;
    const fermer = () => {
        liste.hidden = true;
        champ.setAttribute('aria-expanded', 'false');
        champ.removeAttribute('aria-activedescendant');
        actif = -1;
    };
    const marquer = () => {
        [...liste.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === actif)));
        const li = liste.children[actif];
        if (li) {
            champ.setAttribute('aria-activedescendant', li.id);
            li.scrollIntoView({ block: 'nearest' });
        }
    };
    const ouvrir = () => {
        trouvees = invEcrituresTrouvees(champ.value === invTexteEcriture(invEcrituresTriees().find(e => e.id === cache.value) || {}) ? '' : champ.value);
        const visibles = trouvees.slice(0, INV_SUGGESTIONS_MAX);
        liste.innerHTML = visibles.length
            ? visibles.map((e, i) => `<li role="option" id="invSugg${i}" data-id="${escapeHtml(e.id)}" aria-selected="false">${escapeHtml(invTexteEcriture(e))}</li>`).join('')
              + (trouvees.length > visibles.length ? `<li class="inv-combo-plus" aria-disabled="true">${trouvees.length - visibles.length} autres écritures</li>` : '')
            : '<li class="inv-combo-plus" aria-disabled="true">Aucune écriture trouvée</li>';
        actif = visibles.length ? 0 : -1;
        liste.hidden = false;
        champ.setAttribute('aria-expanded', 'true');
        marquer();
    };
    const choisir = (id) => {
        const e = invEcrituresTriees().find(x => x.id === id);
        if (!e) return;
        cache.value = e.id;
        champ.value = invTexteEcriture(e);
        document.getElementById('invRefPiece').value = String(e.ligne ?? '');
        document.getElementById('invRefAnnee').value = String(e.annee ?? '');
        fermer();
    };
    champ.addEventListener('input', () => {
        // L'écriture choisie n'est plus liée : son n° et son année repris dessous partent avec elle
        const avant = cache.value ? invEcrituresTriees().find(e => e.id === cache.value) : null;
        cache.value = '';
        if (avant) {
            const piece = document.getElementById('invRefPiece');
            const annee = document.getElementById('invRefAnnee');
            if (piece && piece.value.trim() === String(avant.ligne ?? '')) piece.value = '';
            if (annee && annee.value.trim() === String(avant.annee ?? '')) annee.value = '';
        }
        if (!champ.value.trim()) {
            fermer();
            return;
        }
        ouvrir();
    });
    champ.addEventListener('focus', () => { if (!cache.value) ouvrir(); });
    champ.addEventListener('keydown', (ev) => {
        const n = Math.min(trouvees.length, INV_SUGGESTIONS_MAX);
        if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            if (liste.hidden) ouvrir();
            else if (n) { actif = (actif + 1) % n; marquer(); }
        } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (n) { actif = (actif - 1 + n) % n; marquer(); }
        } else if (ev.key === 'Enter' && !liste.hidden) {
            ev.preventDefault();
            if (actif >= 0) choisir(liste.children[actif]?.getAttribute('data-id'));
        } else if (ev.key === 'Escape' && !liste.hidden) {
            ev.preventDefault();
            ev.stopPropagation();
            fermer();
        }
    });
    liste.addEventListener('mousedown', (ev) => {
        const li = ev.target.closest('li[data-id]');
        if (!li) return;
        ev.preventDefault();
        choisir(li.getAttribute('data-id'));
    });
    // Fermée seulement si le focus est vraiment parti (pas revenu au champ entre-temps)
    champ.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== champ) fermer(); }, 0));
};

// Texte tapé dans « Pièce comptable » sans choisir d'écriture : il serait perdu sans le dire
const invPieceNonChoisie = () => {
    const champ = document.getElementById('invEcritureRecherche');
    const cache = document.getElementById('invEcriture');
    if (!champ || !cache || cache.value || !champ.value.trim()) return false;
    showToast('Choisissez la pièce comptable dans la liste, ou videz le champ', 'warning');
    champ.focus();
    return true;
};

const showInventairePrixModal = (id) => {
    const item = DB.get('inventaire').find(i => i.id === id);
    if (!item) return;
    const unite = displayUnit(item.unite);
    modal.show(`Prix d’achat · ${invMajuscule(item.nom)}`, `
        <form id="invPrixForm" data-unite="${escapeHtml(unite)}">
            ${invChampPrixAchat('invPrixAchat', unite, prixAchatDansUnite(item, unite))}
            ${invChampsPieceHtml(item)}
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="inventaire-prix-save" data-id="${escapeHtml(id)}">Enregistrer</button>
    `);
    const form = document.getElementById('invPrixForm');
    invBrancherChampsPiece();
    const initial = lirePrixAchatInventaire(form);
    if (item.ecritureId) initial.ecritureId = item.ecritureId;
    else delete initial.ecritureId;
    memoriserEditionFiche(form, item, initial);
    document.getElementById('invPrixAchat')?.focus();
};

const saveInventairePrix = (id) => {
    const form = document.getElementById('invPrixForm');
    if (!form?.reportValidity() || invPieceNonChoisie()) return;
    const item = DB.get('inventaire').find(i => i.id === id);
    if (!item || displayUnit(item.unite) !== form.dataset.unite) {
        showToast('L’article a changé. Rouvrez son prix d’achat.', 'error');
        return;
    }
    if (!enregistrerEditionFiche('inventaire', form, id, lirePrixAchatInventaire(form))) return;
    modal.hide();
    showToast('Prix d’achat enregistré');
    renderCurrentView();
};

const invLotsEnStock = (item) => (item?.lots || []).filter(l => Number(l.quantite) > 0);
// Stock de départ d'une réception, d'un ajustement ou d'une correction : un
// ingrédient encore négatif (données d'avant la v14.4) repart de 0.
const invStockDepart = (item) => {
    const q = Number(item?.quantite) || 0;
    return isIngredientArticle(item) ? Math.max(0, q) : q;
};
const invSansLot = (item) => Math.max(0, arrondiInv((Number(item?.quantite) || 0) - invLotsEnStock(item).reduce((s, l) => s + Number(l.quantite), 0)));
const invDateTri = (d) => {
    const t = d ? dateOnly(d).getTime() : NaN;
    return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};
// Ordre d'utilisation : date limite la plus proche, puis réception la plus ancienne
const invLotEcarte = (lot, jour = dateOnly(new Date())) =>
    !!lot.dateRetrait || (!!lot.dateLimite && !(dateOnly(lot.dateLimite) >= jour));

const invLotsEcartes = (item) => isLotSuiviArticle(item) ? invLotsEnStock(item).filter(lot => invLotEcarte(lot)) : [];

const invStockProduction = (item) => arrondiInv((Number(item?.quantite) || 0)
    - invLotsEcartes(item).reduce((s, lot) => s + Number(lot.quantite), 0));

const invMotifEcart = (lot) => lot.dateRetrait ? 'retiré du stock'
    : isValidDateOnly(lot.dateLimite) ? `date limite dépassée le ${formatDate(lot.dateLimite)}` : 'date limite invalide';

const invLotsOrdreUsage = (item) => invLotsEnStock(item).slice().sort((a, b) =>
    (invDateTri(a.dateLimite) - invDateTri(b.dateLimite))
    || (invDateTri(a.dateReception) - invDateTri(b.dateReception))
    || String(a.numLot).localeCompare(String(b.numLot)));

// Retire `qty` des lots d'un ingrédient : d'abord le stock sans n° de lot (le plus
// ancien), puis les lots dans l'ordre d'utilisation. Ne touche pas à `quantite`
// (l'appelant la diminue). Renvoie [{ numLot, fournisseur, quantite }], numLot ''
// pour le stock sans n° de lot ; ce qui dépasse le stock porte horsStock: true.
const consommerLotsIngredient = (item, qty, ajustement = false) => {
    const allocations = [];
    let reste = arrondiInv(qty);
    const sansLot = invSansLot(item);
    if (sansLot > 0 && reste > 0) {
        const pris = Math.min(sansLot, reste);
        allocations.push({ numLot: '', fournisseur: '', quantite: arrondiInv(pris) });
        reste = arrondiInv(reste - pris);
    }
    for (const lot of invLotsOrdreUsage(item)) {
        if (!ajustement && invLotEcarte(lot)) continue;
        if (reste <= 0) break;
        const pris = Math.min(Number(lot.quantite), reste);
        lot.quantite = arrondiInv(Number(lot.quantite) - pris);
        reste = arrondiInv(reste - pris);
        const prix = prixAchatDansUnite(item, item.unite, lot);
        allocations.push({
            ...(lot.id ? { lotFournisseurId: lot.id } : {}),
            numLot: lot.numLot, fournisseur: lot.fournisseur || '', quantite: arrondiInv(pris),
            ...(lot.dateLimite ? { dateLimite: lot.dateLimite } : {}),
            ...(estMontantConnu(prix) ? { prixUnitaire: prix } : {})
        });
    }
    if (reste > 0) allocations.push({ numLot: '', fournisseur: '', quantite: reste, horsStock: true });
    return allocations;
};

// Consommation prévue des commandes à produire (même déduction qu'une production
// confirmée : recette × litres × perte, bouteilles vides, bouchons + marge),
// simulée sur une copie de l'inventaire. N'écrit rien.
const computeInventairePrevu = () => {
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const parArome = new Map();
    buildStockOverview().cells.forEach(cell => {
        if (cell.aProduire <= 0) return;
        const [rowKey, colKey] = cell.key.split('|');
        const arome = aromes.find(a => normalizeName(a.nom) === rowKey);
        const format = formats.find(f => normalizeName(f.nom) === colKey);
        if (!arome || !format) return;
        const e = parArome.get(arome.nom) || { produced: [], litres: 0 };
        e.produced.push({ format, quantite: cell.aProduire });
        e.litres += cell.aProduire * (Number(format.contenanceCl) || 0) / 100;
        parArome.set(arome.nom, e);
    });

    const origine = DB.get('inventaire') || [];
    const copie = JSON.parse(JSON.stringify(origine));
    const alertes = new Set();
    parArome.forEach((e, nom) => {
        const { warnings, conversionErrors } = deduireInventaireProduction(copie, nom, e.produced, e.litres);
        warnings.forEach(w => {
            if (w.startsWith('Stock insuffisant')) return;
            alertes.add(w.startsWith('Recette introuvable')
                ? `${nom} : pas de recette, les ingrédients des ${invFmtNombre(e.litres)} L à produire ne sont pas comptés`
                : w);
        });
        conversionErrors.forEach(w => alertes.add(w));
    });

    const besoin = new Map();
    origine.forEach(item => {
        const apres = copie.find(c => c.id === item.id);
        const b = arrondiInv((Number(item.quantite) || 0) - (Number(apres?.quantite) || 0));
        if (b > 0) besoin.set(item.id, b);
    });
    return { besoin, alertes: [...alertes] };
};

// Quantité à commander : de quoi rester au-dessus du seuil après la production
// prévue (ou de quoi la couvrir sans seuil), arrondie au-dessus — 0,1 kg ou L,
// une unité sinon
const invACommander = (item, besoin) => {
    const apres = invStockProduction(item) - besoin;
    const seuil = Number(item.seuilAlerte) || 0;
    const brut = seuil > 0 ? seuil - apres : -apres;
    if (brut <= 1e-9) return 0;
    const pas = ['kg', 'L'].includes(normalizeUnit(item.unite)) ? 0.1 : 1;
    return arrondiInv(Math.ceil(arrondiInv(brut / pas)) * pas);
};

const INV_ICON_LEAF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>';
const INV_ICON_BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/></svg>';

// Résumé des lots d'un ingrédient (ligne de la liste)
const invLotsResumeHtml = (item) => {
    const lots = invLotsOrdreUsage(item);
    const sansLot = invSansLot(item);
    if (lots.length === 0) {
        return sansLot > 0
            ? `<div class="inv-lots is-warning">${escapeHtml(invFmtQte(sansLot, item.unite))} sans n° de lot</div>`
            : '';
    }
    const prochain = lots.find(l => !invLotEcarte(l));
    const ecartes = invLotsEcartes(item);
    const proche = prochain?.dateLimite && invDateTri(prochain.dateLimite) <= limiteVenteClient(new Date(), 30) ? prochain : null;
    return `<div class="inv-lots">
        ${lots.length} lot${lots.length > 1 ? 's' : ''} · ${sansLot > 0 || prochain ? 'prochain utilisé' : 'aucun lot disponible'}
        ${sansLot > 0
            ? `sans n° de lot (${escapeHtml(invFmtQte(sansLot, item.unite))})`
            : prochain ? `<code class="inv-lot-num">${escapeHtml(prochain.numLot)}</code> ${escapeHtml(invFmtQte(prochain.quantite, item.unite))}` : ''}
        ${ecartes.length ? `<span class="inv-lots-alert is-danger">${ecartes.length} lot${ecartes.length > 1 ? 's écartés' : ' écarté'} · disponible pour la production ${escapeHtml(invFmtQte(invStockProduction(item), item.unite))}</span>` : ''}
        ${proche ? `<span class="inv-lots-alert">lot ${escapeHtml(proche.numLot)} : limite le ${escapeHtml(formatDate(proche.dateLimite))}</span>` : ''}
    </div>`;
};

const invRowHtml = (item, besoin = 0, ecritures = DB.get('compta_ecritures') || []) => {
    const id = escapeHtml(item.id);
    const stockBrut = Number(item.quantite) || 0;
    // Un ingrédient n'affiche jamais de stock négatif (v14.4, choix de Philippe)
    const stock = isIngredientArticle(item) ? Math.max(0, stockBrut) : stockBrut;
    const apres = arrondiInv(invStockProduction(item) - besoin);
    const seuil = Number(item.seuilAlerte) || 0;
    const equipement = item.categorie === 'equipement';
    const prix = prixAchatDansUnite(item, item.unite);
    const ref = invRefComptable(item, ecritures);
    const aCommander = equipement ? 0 : invACommander(item, besoin);
    const etat = !equipement && apres < 0 ? 'manque' : aCommander > 0 ? 'commander' : 'ok';
    const chip = etat === 'manque' ? `<span class="badge badge-expire">manque ${escapeHtml(invFmtQte(-apres, item.unite))}</span>`
        : etat === 'commander' ? '<span class="badge badge-bientot">à commander</span>' : '';
    const echelle = Math.max(stock, seuil * 2, besoin, 1);
    const pct = (v) => safeNumAttr(Math.round(Math.min(100, Math.max(0, v / echelle * 100)) * 10) / 10);
    const suivi = isLotSuiviArticle(item);
    const action = suivi
        ? `<button type="button" class="btn btn-sm btn-secondary" data-click="inventaire-lots" data-id="${id}">Lots</button>`
        : `<button type="button" class="btn btn-sm btn-secondary" data-click="inventaire-ajuster" data-id="${id}">Ajuster</button>`;
    return `
        <li class="inv-row inv-row--${etat}">
            <div class="inv-row-main">
                <div class="inv-row-name">${escapeHtml(invMajuscule(item.nom))} ${chip}</div>
                <button type="button" class="btn btn-sm btn-ghost" data-click="inventaire-prix" data-id="${id}">
                    ${estMontantConnu(prix) ? escapeHtml(`${formatChfUnitaire(prix)} / ${displayUnit(item.unite)}`) : 'Saisir le prix d’achat'}
                </button>
                ${invLienSiteHtml(item)}
                ${ref.ecriture ? `<button type="button" class="btn btn-sm btn-ghost" data-click="compta-ecriture-modifier" data-id="${escapeHtml(ref.ecriture.id)}">${escapeHtml(`Pièce n° ${ref.piece} · ${ref.annee}`)}</button>`
                    : ref.piece ? `<span class="inv-ref">${escapeHtml(`pièce ${ref.piece}${ref.annee ? ` · ${ref.annee}` : ''}`)}</span>` : ''}
                ${equipement ? '' : `<div class="inv-bar" aria-hidden="true"><span style="width:${pct(stock)}%"></span>${seuil > 0 ? `<i style="left:${pct(seuil)}%"></i>` : ''}</div>`}
                ${suivi ? invLotsResumeHtml(item) : ''}
            </div>
            <div class="inv-row-qty">
                <strong>${escapeHtml(invFmtQte(stock, item.unite))}</strong>
                ${seuil > 0 ? `<span>seuil ${escapeHtml(invFmtPrecis(seuil))}</span>` : ''}
            </div>
            <div class="inv-row-prevu">
                ${besoin > 0
                    ? `<span>prévu −${escapeHtml(invFmtNombre(besoin))}</span><span class="${etat !== 'ok' ? 'is-low' : ''}">après ${escapeHtml(invFmtNombre(apres))}</span>`
                    : (equipement ? '' : '<span class="text-muted">—</span>')}
            </div>
            <div class="inv-row-actions">
                ${action}
                ${rowMenuHtml(item.nom, `
                    ${suivi ? `<button type="button" data-click="inventaire-reception" data-id="${id}">Réception</button>` : ''}
                    <button type="button" data-click="show-inventaire-modal" data-type="${escapeHtml(item.categorie || 'consommable')}" data-id="${id}">Modifier l'article</button>
                    <button type="button" data-click="inventaire-prix" data-id="${id}">Prix d’achat et pièce comptable</button>
                    <button type="button" class="is-danger" data-click="delete-inventaire-item" data-id="${id}">Supprimer</button>`)}
            </div>
        </li>`;
};

// Onglets par type (v14.7) : Tout, puis chaque type qui a des articles
const invOngletActif = (items) => {
    const t = DB.getFilter('inventaire_type');
    return INV_TYPES[t] && items.some(i => invTypeArticle(i) === t) ? t : '';
};
const invOngletsHtml = (items, actif) => {
    const types = Object.keys(INV_TYPES).filter(k => items.some(i => invTypeArticle(i) === k));
    if (types.length < 2) return '';
    const seg = (value, label, n) => `<button type="button" class="segment${actif === value ? ' active' : ''}" data-click="set-filter" data-name="inventaire_type" data-render="renderInventaire" data-value="${value}" aria-pressed="${actif === value}">${escapeHtml(label)}${n ? ` <span class="inv-type-n">${n}</span>` : ''}</button>`;
    return `<div class="segmented-filter inv-types" role="group" aria-label="Type d'article">
        ${seg('', 'Tout', 0)}${types.map(k => seg(k, INV_TYPES[k].titre, items.filter(i => invTypeArticle(i) === k).length)).join('')}
    </div>`;
};
const invRechercheHtml = (query) => `<div class="stock-search inv-search">
    <svg class="stock-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    <input type="search" id="filterInventaireSearch" placeholder="Article, n° de lot, fournisseur…" aria-label="Rechercher un article" value="${escapeHtml(query)}" data-live-search="inventaire_search">
</div>`;

// Inventaire
const renderInventaire = () => {
    const items = ensureContainerConsommables(DB.get('inventaire') || []);
    if (invCompteBrouillon() && items.length) {
        renderComptageInventaire(items);
        return;
    }
    const query = (DB.getFilter('inventaire_search') || '').toString();
    const q = query.trim();
    const onglet = invOngletActif(items);
    const ecritures = DB.get('compta_ecritures') || [];
    const { besoin, alertes } = items.length ? computeInventairePrevu() : { besoin: new Map(), alertes: [] };
    const parNom = (a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr');
    const visible = (item) => includesText(`${item.nom} ${item.unite || ''} ${invSiteNom(invUrlAchat(item.urlAchat) || '')} ${(item.lots || []).map(l => `${l.numLot} ${l.fournisseur || ''}`).join(' ')}`, q);
    const parType = (k) => items.filter(i => invTypeArticle(i) === k).sort(parNom);
    const consommables = items.filter(i => i.categorie !== 'equipement');

    const aCommander = consommables
        .filter(item => !onglet || invTypeArticle(item) === onglet)
        .map(item => {
            const b = besoin.get(item.id) || 0;
            return { item, b, qte: invACommander(item, b), apres: arrondiInv(invStockProduction(item) - b) };
        })
        .filter(x => x.qte > 0)
        .sort((x, y) => (x.apres < 0 ? 0 : 1) - (y.apres < 0 ? 0 : 1) || parNom(x.item, y.item));
    const alertesVisibles = !onglet || onglet === 'ingredient' ? alertes : [];

    const commanderHtml = (aCommander.length || alertesVisibles.length) ? `
        <section class="stock-section" aria-labelledby="invCommanderTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="invCommanderTitle">À commander</h2>
                <span class="stock-section-meta">d'après les commandes à produire et les seuils</span>
            </div>
            <div class="stock-group inv-order">
                <ul class="inv-order-list">
                    ${aCommander.map(({ item, b, qte, apres }) => {
                        const seuil = Number(item.seuilAlerte) || 0;
                        const detail = [
                            apres < 0 ? `manque ${invFmtQte(-apres, item.unite)} pour la production prévue`
                                : b > 0 ? `${invFmtQte(apres, item.unite)} après la production prévue` : `${invFmtQte(apres, item.unite)} en stock`,
                            seuil > 0 ? `seuil ${invFmtPrecis(seuil)}` : ''
                        ].filter(Boolean).join(', ');
                        return `<li class="inv-order-row${apres < 0 ? ' is-danger' : ''}">
                            <span class="inv-order-icon">${isIngredientArticle(item) ? INV_ICON_LEAF : INV_ICON_BOX}</span>
                            <span class="inv-order-main"><span class="inv-order-name">${escapeHtml(invMajuscule(item.nom))}</span><span class="inv-order-sub">${escapeHtml(detail)}</span></span>
                            <strong class="inv-order-qty">${escapeHtml(invFmtQte(qte, item.unite))}</strong>
                        </li>`;
                    }).join('')}
                    ${alertesVisibles.map(a => `<li class="inv-order-row is-warning">
                        <span class="inv-order-icon">${dashIcon('attention')}</span>
                        <span class="inv-order-main"><span class="inv-order-sub">${escapeHtml(a)}</span></span>
                        ${/recette/i.test(a) ? '<a href="#parametres" class="btn btn-sm btn-secondary">Paramètres</a>' : ''}
                    </li>`).join('')}
                </ul>
                ${aCommander.length ? `<div class="inv-order-foot"><button type="button" class="btn btn-sm btn-secondary" data-click="inventaire-copier-commande">Copier la liste</button></div>` : ''}
            </div>
        </section>` : '';

    const metaType = (k, n) => `${n} article${n > 1 ? 's' : ''}${k === 'ingredient' ? ' · suivis par lot' : ''}`;
    const section = (k) => {
        const list = parType(k);
        const rows = list.filter(visible);
        if (rows.length === 0) return '';
        const sansPrevu = k === 'equipement';
        return `
            <section class="stock-section" aria-labelledby="invTitre-${k}">
                <div class="stock-section-head">
                    <h2 class="stock-section-title" id="invTitre-${k}">${escapeHtml(INV_TYPES[k].titre)}</h2>
                    <span class="stock-section-meta">${escapeHtml(metaType(k, list.length))}</span>
                </div>
                <div class="stock-group"><ul class="inv-list">${rows.map(item => invRowHtml(item, sansPrevu ? 0 : (besoin.get(item.id) || 0), ecritures)).join('')}</ul></div>
            </section>`;
    };

    // Vue « Tout » : l'équipement reste replié, comme avant
    const equipement = parType('equipement');
    const equipVisibles = equipement.filter(visible);
    const equipOpen = q ? equipVisibles.length > 0 : DB.getFilter('inventaire_equip') === 'open';
    const equipementReplieHtml = equipement.length && (!q || equipVisibles.length) ? `
        <details class="inv-equip"${equipOpen ? ' open' : ''} data-toggle="inventaire-equip"${q ? ' data-recherche' : ''}>
            <summary class="inv-equip-summary">Équipement <span class="stock-section-meta">${equipement.length} article${equipement.length > 1 ? 's' : ''}</span></summary>
            <div class="stock-group"><ul class="inv-list">${equipVisibles.map(item => invRowHtml(item, 0, ecritures)).join('')}</ul></div>
        </details>` : '';

    const vide = items.length === 0;
    const sections = onglet
        ? section(onglet)
        : Object.keys(INV_TYPES).filter(k => k !== 'equipement').map(section).join('') + equipementReplieHtml;

    const html = `
        ${pageToolbar(`
            ${vide ? '' : '<button type="button" class="btn btn-secondary seulement-bureau" data-click="inventaire-comptage">Compter le stock</button>'}
            <button type="button" class="btn btn-secondary" data-click="show-inventaire-modal" data-type="${escapeHtml(onglet)}">+ Article</button>
            <button type="button" class="btn btn-primary" data-click="inventaire-reception">Réception</button>
            ${rowMenuHtml('Inventaire', `
                ${vide ? '' : '<button type="button" class="seulement-mobile" data-click="inventaire-comptage">Compter le stock</button>'}
                <button type="button" data-click="ouvrir-journal-audit" data-scope="stock">Journal des modifications</button>
                <button type="button" data-click="inventaire-import">Importer un inventaire Excel</button>
                ${vide ? '' : '<button type="button" data-click="inventaire-export-comptable">Exporter l’inventaire comptable</button>'}`)}`,
            vide ? '' : invRechercheHtml(query))}
        ${vide ? `
            <div class="empty-state">
                <p>L'inventaire est vide. Créez les articles de base (ingrédients, bouteilles, bouchons) ou ajoutez-les un par un.</p>
                <button type="button" class="btn btn-primary" data-click="inventaire-seed">Créer les articles de base</button>
            </div>` : `
            ${invOngletsHtml(items, onglet)}
            ${q ? '' : commanderHtml}
            ${sections || (q ? `<div class="commande-empty">Aucun article ne correspond à « ${escapeHtml(q)} »</div>` : '')}`}
    `;

    safeRender(html);
};

// --- Comptage d'inventaire (v14.7) ---
// Toutes les quantités se saisissent sur une page, lot par lot pour les
// ingrédients suivis. Le brouillon reste sur l'appareil (filtre
// inventaire_comptage) jusqu'à l'enregistrement : on peut quitter la page,
// recharger ou compter en plusieurs fois. Un article non saisi garde son stock.
const invCompteBrouillon = () => {
    try {
        const b = JSON.parse(DB.getFilter('inventaire_comptage') || 'null');
        return b && typeof b === 'object' && b.valeurs && typeof b.valeurs === 'object' ? b : null;
    } catch {
        return null;
    }
};
const invCompteEcrire = (brouillon) => DB.setFilter('inventaire_comptage', brouillon ? JSON.stringify(brouillon) : '');
const invCompteValeur = (v) => {
    const s = String(v ?? '').trim().replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : null;
};
const invCleLot = (lot) => lot.id || `num:${lot.numLot}`;

// Lignes à compter d'un article : une par lot en stock pour un ingrédient suivi
// (plus le stock sans n° de lot s'il y en a), sinon une seule
const invLignesComptage = (item) => {
    if (!isLotSuiviArticle(item)) return [{ cle: item.id, attendu: invStockDepart(item) }];
    const lots = invLotsOrdreUsage(item);
    const sans = invSansLot(item);
    const lignes = [];
    if (sans > 0 || lots.length === 0) lignes.push({ cle: `${item.id}|sans`, attendu: sans, sansLot: lots.length > 0 });
    lots.forEach(lot => lignes.push({
        cle: `${item.id}|${invCleLot(lot)}`,
        attendu: Number(lot.quantite) || 0,
        lot
    }));
    return lignes;
};

const invEcartTexte = (compte, attendu, unite) => {
    if (compte == null) return '';
    const ecart = arrondiInv(compte - attendu);
    return ecart === 0 ? 'conforme' : `écart ${ecart > 0 ? '+' : '−'}${invFmtQtePrecis(Math.abs(ecart), unite)}`;
};

const invCompteLigneHtml = (item, ligne, valeurs) => {
    const unite = displayUnit(item.unite || '');
    const brut = valeurs[ligne.cle] ?? '';
    const compte = invCompteValeur(brut);
    const ecart = compte == null ? null : arrondiInv(compte - ligne.attendu);
    const cle = escapeHtml(ligne.cle);
    const nomLigne = ligne.lot ? `lot ${ligne.lot.numLot}` : ligne.sansLot ? 'sans n° de lot' : '';
    return `<li class="inv-count-ligne${ecart ? ' has-ecart' : ''}">
        ${ligne.lot ? `<span class="inv-count-lot"><code class="inv-lot-num">${escapeHtml(ligne.lot.numLot)}</code>${ligne.lot.dateLimite && isValidDateOnly(ligne.lot.dateLimite) ? ` limite ${escapeHtml(formatDate(ligne.lot.dateLimite))}` : ''}${invLotEcarte(ligne.lot) ? ` <span class="inv-lots-alert is-danger">${escapeHtml(invMotifEcart(ligne.lot))}</span>` : ''}</span>`
            : ligne.sansLot ? '<span class="inv-count-lot"><span class="inv-lot-num is-sans">sans n° de lot</span></span>' : '<span class="inv-count-lot"></span>'}
        <span class="inv-count-attendu">stock ${escapeHtml(invFmtQtePrecis(ligne.attendu, unite))}</span>
        <span class="inv-count-saisie">
            <input type="text" inputmode="decimal" autocomplete="off" class="inv-count-input" value="${escapeHtml(brut)}"
                data-inv-compte="${cle}" data-attendu="${safeNumAttr(ligne.attendu)}" data-unite="${escapeHtml(unite)}"
                aria-label="${escapeHtml(`Quantité comptée, ${item.nom}${nomLigne ? `, ${nomLigne}` : ''}, en ${unite}`)}">
            <span class="inv-count-unite">${escapeHtml(unite)}</span>
        </span>
        <button type="button" class="btn btn-sm btn-ghost inv-count-egal" data-click="inventaire-compte-egal" data-cle="${cle}" aria-label="${escapeHtml(`Reprendre le stock de ${item.nom}${nomLigne ? `, ${nomLigne}` : ''}`)}">= stock</button>
        <span class="inv-count-ecart" data-inv-ecart="${cle}">${escapeHtml(invEcartTexte(compte, ligne.attendu, unite))}</span>
    </li>`;
};

const invCompteResume = (items, valeurs) => {
    let comptes = 0;
    let ecarts = 0;
    items.forEach(item => {
        const lignes = invLignesComptage(item).filter(l => invCompteValeur(valeurs[l.cle]) != null);
        if (!lignes.length) return;
        comptes += 1;
        if (lignes.some(l => arrondiInv(invCompteValeur(valeurs[l.cle]) - l.attendu) !== 0)) ecarts += 1;
    });
    return { comptes, ecarts };
};
const invCompteBoutonTexte = ({ comptes }) => comptes ? `Enregistrer (${comptes})` : 'Enregistrer';
const invCompteResumeTexte = ({ comptes, ecarts }, total) =>
    `${comptes} / ${total} article${total > 1 ? 's' : ''} compté${comptes > 1 ? 's' : ''}${ecarts ? ` · ${ecarts} écart${ecarts > 1 ? 's' : ''}` : ''}`;

const renderComptageInventaire = (items) => {
    const brouillon = invCompteBrouillon();
    const valeurs = brouillon.valeurs;
    const query = (DB.getFilter('inventaire_search') || '').toString();
    const q = query.trim();
    const onglet = invOngletActif(items);
    const parNom = (a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr');
    const visible = (item) => includesText(`${item.nom} ${item.unite || ''} ${invSiteNom(invUrlAchat(item.urlAchat) || '')} ${(item.lots || []).map(l => `${l.numLot} ${l.fournisseur || ''}`).join(' ')}`, q);
    const resume = invCompteResume(items, valeurs);

    const section = (k) => {
        const rows = items.filter(i => invTypeArticle(i) === k).sort(parNom).filter(visible);
        if (!rows.length) return '';
        return `
            <section class="stock-section" aria-labelledby="invCompteTitre-${k}">
                <div class="stock-section-head">
                    <h2 class="stock-section-title" id="invCompteTitre-${k}">${escapeHtml(INV_TYPES[k].titre)}</h2>
                </div>
                <div class="stock-group"><ul class="inv-list inv-count-list">
                    ${rows.map(item => `<li class="inv-count-row">
                        <div class="inv-count-name">${escapeHtml(invMajuscule(item.nom))}</div>
                        <ul class="inv-count-lignes">${invLignesComptage(item).map(l => invCompteLigneHtml(item, l, valeurs)).join('')}</ul>
                    </li>`).join('')}
                </ul></div>
            </section>`;
    };
    const sections = (onglet ? [onglet] : Object.keys(INV_TYPES)).map(section).join('');

    safeRender(`
        ${pageToolbar(`
            <button type="button" class="btn btn-secondary" data-click="inventaire-comptage-annuler">Abandonner</button>
            <button type="button" class="btn btn-secondary" data-click="show-inventaire-modal" data-type="${escapeHtml(onglet)}">+ Article</button>
            <button type="button" class="btn btn-primary" id="invCompteEnregistrer" data-click="inventaire-comptage-enregistrer">${escapeHtml(invCompteBoutonTexte(resume))}</button>`,
            invRechercheHtml(query))}
        ${invOngletsHtml(items, onglet)}
        <div class="inv-count-head">
            <strong>Comptage en cours</strong>
            <span id="invCompteResume">${escapeHtml(invCompteResumeTexte(resume, items.length))}</span>
            ${brouillon.debut ? `<span class="text-muted">commencé le ${escapeHtml(formatDate(brouillon.debut))}</span>` : ''}
        </div>
        ${sections || `<div class="commande-empty">Aucun article ne correspond à « ${escapeHtml(q)} »</div>`}
    `);
};

const commencerComptageInventaire = () => {
    if (!invCompteBrouillon()) invCompteEcrire({ debut: getLocalDateISOString(), valeurs: {} });
    DB.setFilter('inventaire_search', '');
    renderInventaire();
};

const majSaisieComptage = (input) => {
    const brouillon = invCompteBrouillon();
    if (!brouillon) return;
    const cle = input.getAttribute('data-inv-compte');
    const brut = input.value.trim();
    if (brut === '') delete brouillon.valeurs[cle];
    else brouillon.valeurs[cle] = brut;
    invCompteEcrire(brouillon);
    const compte = invCompteValeur(brut);
    const attendu = Number(input.getAttribute('data-attendu')) || 0;
    input.classList.toggle('is-invalid', brut !== '' && compte == null);
    const ligne = input.closest('.inv-count-ligne');
    ligne?.classList.toggle('has-ecart', compte != null && arrondiInv(compte - attendu) !== 0);
    const ecart = ligne?.querySelector('[data-inv-ecart]');
    if (ecart) ecart.textContent = invEcartTexte(compte, attendu, input.getAttribute('data-unite') || '');
    const items = DB.get('inventaire') || [];
    const resume = invCompteResume(items, brouillon.valeurs);
    const bouton = document.getElementById('invCompteEnregistrer');
    if (bouton) bouton.textContent = invCompteBoutonTexte(resume);
    const texte = document.getElementById('invCompteResume');
    if (texte) texte.textContent = invCompteResumeTexte(resume, items.length);
};

document.addEventListener('input', (e) => {
    const input = e.target?.closest?.('[data-inv-compte]');
    if (input) majSaisieComptage(input);
});

const reprendreStockComptage = (cle) => {
    const input = [...document.querySelectorAll('[data-inv-compte]')].find(el => el.getAttribute('data-inv-compte') === cle);
    if (!input) return;
    input.value = String(arrondiInv(Number(input.getAttribute('data-attendu')) || 0));
    majSaisieComptage(input);
};

const abandonnerComptageInventaire = async () => {
    const brouillon = invCompteBrouillon();
    if (brouillon && Object.keys(brouillon.valeurs).length) {
        const ok = await confirmDialog('Abandonner le comptage ? Les quantités saisies seront perdues et le stock ne change pas.', { danger: true, confirmLabel: 'Abandonner' });
        if (!ok) return;
    }
    invCompteEcrire(null);
    renderInventaire();
};

// Enregistre les quantités comptées. Un lot compté prend la quantité saisie ; le
// total de l'ingrédient devient la somme de ses lots et du stock sans n° de lot.
const enregistrerComptageInventaire = async (btn) => {
    const brouillon = invCompteBrouillon();
    if (!brouillon) return;
    const avantConfirmation = invCompteResume(DB.get('inventaire') || [], brouillon.valeurs);
    if (!avantConfirmation.comptes) {
        showToast('Aucune quantité saisie', 'warning');
        return;
    }
    const invalides = Object.values(brouillon.valeurs).filter(v => invCompteValeur(v) == null).length;
    if (invalides) {
        showToast(`${invalides} quantité${invalides > 1 ? 's' : ''} invalide${invalides > 1 ? 's' : ''} à corriger`, 'error');
        return;
    }
    const ok = await confirmDialog(`Enregistrer le comptage de ${avantConfirmation.comptes} article${avantConfirmation.comptes > 1 ? 's' : ''}${avantConfirmation.ecarts ? `, dont ${avantConfirmation.ecarts} avec un écart` : ''} ? Les articles non comptés gardent leur stock.`, { confirmLabel: 'Enregistrer' });
    if (!ok) return;

    // Relecture après l'attente : le stock a pu changer sur un autre appareil
    const valeurs = invCompteBrouillon()?.valeurs || brouillon.valeurs;
    const items = DB.get('inventaire') || [];
    let modifies = 0;
    items.forEach(item => {
        const lignes = invLignesComptage(item);
        const saisies = lignes.filter(l => invCompteValeur(valeurs[l.cle]) != null);
        if (!saisies.length) return;
        const avant = JSON.stringify([item.quantite, item.lots || []]);
        if (!isLotSuiviArticle(item)) {
            item.quantite = arrondiInv(invCompteValeur(valeurs[item.id]));
        } else {
            const sansAvant = invSansLot(item);
            let sans = sansAvant;
            saisies.forEach(l => {
                const v = arrondiInv(invCompteValeur(valeurs[l.cle]));
                if (l.lot) {
                    const lot = (item.lots || []).find(x => invCleLot(x) === invCleLot(l.lot));
                    if (lot) lot.quantite = v;
                } else {
                    sans = v;
                }
            });
            item.quantite = arrondiInv(invLotsEnStock(item).reduce((s, lot) => s + Number(lot.quantite), 0) + sans);
        }
        if (JSON.stringify([item.quantite, item.lots || []]) !== avant) modifies += 1;
    });

    if (modifies && !DB.setMany({ inventaire: items }, 'comptage d’inventaire')) return;
    invCompteEcrire(null);
    DB.setFilter('inventaire_search', '');
    showToast(modifies
        ? `Comptage enregistré · ${modifies} article${modifies > 1 ? 's' : ''} corrigé${modifies > 1 ? 's' : ''}`
        : 'Comptage enregistré · aucun écart');
    renderInventaire();
};

// --- Inventaire comptable : import et export Excel (v14.7) ---
// Même disposition que le classeur de l'utilisateur : à gauche les
// consommables (Nom, Quantité, Prix, unité, n° de pièce, année, Total CHF), à
// droite les immobilisés (même colonnes). L'import ajoute les articles absents ;
// un nom déjà présent dans l'inventaire n'est jamais modifié.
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
const invImportUnite = (v) => {
    const s = invNormTexte(v);
    if (!s || /^(pce|pces|piece|pieces|pc|pcs)$/.test(s)) return 'pcs';
    if (/^\d+\s*(pce|pces|pc|pcs)$/.test(s)) return 'paquet';
    if (s === 'gr') return 'g';
    const u = normalizeUnit(s);
    const canon = CANONICAL_UNITS.find(c => normalizeName(c) === normalizeName(u));
    return canon || 'pcs';
};
const invImportType = (nom, immobilise) => {
    if (immobilise) return 'equipement';
    const n = invNormTexte(nom);
    if (/eponge|savon|detergent|anti ?-?calc|degraissant|desinfectant|vaisselle|brilsec|poubelle|sacco|rouleaux? papier|charlotte|gant|brosse|demineralis|panosse|lave/.test(n)) return 'entretien';
    if (/^(bouteille|bouchon|etiquette|carton|caisse|sac papier|couvercle|capsule)|etiquette/.test(n)) return 'emballage';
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
                        type
                    });
                }
            });
        });
    });
    return lignes;
};

const ouvrirImportInventaire = () => {
    let input = document.getElementById('inventaireImportFile');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'inventaireImportFile';
        input.accept = '.xlsx,.xlsm,.xls,.ods';
        input.hidden = true;
        input.setAttribute('data-change', 'inventaire-import-fichier');
        document.body.appendChild(input);
    }
    input.click();
};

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

const showInventaireImportModal = () => {
    const imp = inventaireImport;
    if (!imp) return;
    const items = DB.get('inventaire') || [];
    const existe = (nom) => findInventaireItemByName(items, nom);
    const vus = new Set();
    const lignes = imp.lignes.map(l => {
        const doublon = vus.has(normalizeName(l.nom));
        vus.add(normalizeName(l.nom));
        return { ...l, deja: existe(l.nom) || null, doublon };
    });
    const nouvelles = lignes.filter(l => !l.deja && !l.doublon).length;
    const optionsType = (t) => Object.entries(INV_TYPES).map(([k, d]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${escapeHtml(d.titre)}</option>`).join('');
    modal.show(`Importer · ${imp.fichier}`, `
        <form id="invImportForm">
            <label class="checkbox-label inv-import-option"><input type="checkbox" id="invImportQte" checked> Reprendre les quantités du fichier</label>
            <div class="table-container inv-import-table">
                <table class="table">
                    <thead><tr><th scope="col" aria-label="Importer"></th><th scope="col">Article</th><th scope="col" class="text-right">Quantité</th><th scope="col" class="text-right">Prix</th><th scope="col">Type</th></tr></thead>
                    <tbody>
                        ${lignes.map(l => {
                            const bloque = !!l.deja || l.doublon;
                            const cle = escapeHtml(l.cle);
                            return `<tr class="${bloque ? 'is-muted' : ''}">
                                <td><input type="checkbox" name="importer" value="${cle}" ${bloque ? 'disabled' : 'checked'} aria-label="${escapeHtml(`Importer ${l.nom}`)}"></td>
                                <td>${escapeHtml(invMajuscule(l.nom))}${l.deja ? ' <span class="text-muted">déjà dans l’inventaire</span>' : l.doublon ? ' <span class="text-muted">en double dans le fichier</span>' : ''}</td>
                                <td class="text-right">${escapeHtml(invFmtQtePrecis(l.quantite, l.unite))}${l.uniteSource && invImportUnite(l.uniteSource) === 'paquet' && !/^pa/i.test(l.uniteSource) ? ` <span class="text-muted">(${escapeHtml(l.uniteSource)})</span>` : ''}</td>
                                <td class="text-right">${l.prix == null ? '—' : escapeHtml(formatChfUnitaire(arrondiInv(l.prix)))}</td>
                                <td><select name="type-${cle}" aria-label="${escapeHtml(`Type de ${l.nom}`)}" ${bloque ? 'disabled' : ''}>${optionsType(l.type)}</select></td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="inventaire-import-save">Importer ${nouvelles} article${nouvelles > 1 ? 's' : ''}</button>
    `, 'large');
};

const saveInventaireImport = () => {
    const imp = inventaireImport;
    const form = document.getElementById('invImportForm');
    if (!imp || !form) return;
    const choisies = new Set([...form.querySelectorAll('input[name="importer"]:checked')].map(el => el.value));
    const avecQte = document.getElementById('invImportQte')?.checked;
    const items = DB.get('inventaire') || [];
    let ajoutes = 0;
    imp.lignes.forEach(l => {
        if (!choisies.has(l.cle) || findInventaireItemByName(items, l.nom)) return;
        const select = [...form.querySelectorAll('select')].find(s => s.name === `type-${l.cle}`);
        const type = INV_TYPES[select?.value] ? select.value : l.type;
        const equipement = type === 'equipement';
        items.push({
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
        });
        ajoutes += 1;
    });
    if (!ajoutes) {
        showToast('Aucun article à importer', 'warning');
        return;
    }
    if (!DB.setMany({ inventaire: items }, 'import d’inventaire')) return;
    inventaireImport = null;
    modal.hide();
    showToast(`${ajoutes} article${ajoutes > 1 ? 's importés' : ' importé'}`);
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
            set(r, c0 + 3, l.unite);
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

// Liste « À commander » copiée pour un fournisseur (repli : fenêtre à copier)
const copierListeACommander = () => {
    const items = DB.get('inventaire') || [];
    const { besoin } = computeInventairePrevu();
    const lignes = items
        .filter(i => i.categorie !== 'equipement')
        .map(item => ({ item, qte: invACommander(item, besoin.get(item.id) || 0) }))
        .filter(x => x.qte > 0)
        .sort((a, b) => String(a.item.nom).localeCompare(String(b.item.nom), 'fr'))
        .map(({ item, qte }) => `${item.nom} : ${invFmtQte(qte, item.unite)}`);
    if (lignes.length === 0) {
        showToast('Rien à commander', 'warning');
        return;
    }
    const texte = `À commander (${formatDate(new Date())})\n${lignes.join('\n')}`;
    const fenetre = () => modal.show('Liste à commander', `
        <textarea class="inv-copy-text" rows="${Math.min(12, lignes.length + 2)}" readonly>${escapeHtml(texte)}</textarea>`,
        '<button class="btn btn-secondary" data-click="close-modal">Fermer</button>');
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(texte)
            .then(() => showToast(`Liste copiée (${lignes.length} article${lignes.length > 1 ? 's' : ''})`))
            .catch(fenetre);
    } else {
        fenetre();
    }
};

// Ajuster un article sans lot (contenant, équipement, eau) : réception,
// recomptage ou sortie, avec aperçu du résultat
const INV_MODES = {
    add: { label: 'Réception', champ: 'Quantité reçue' },
    set: { label: 'Recomptage', champ: 'Quantité comptée' },
    sub: { label: 'Sortie', champ: 'Quantité sortie' }
};

const ouvrirAjusterInventaire = (id) => {
    const item = (DB.get('inventaire') || []).find(i => i.id === id);
    if (!item) return;
    if (isLotSuiviArticle(item)) showInventaireLotsModal(id);
    else showInventaireAjusterModal(id);
};

const showInventaireAjusterModal = (id, mode = 'add') => {
    const item = (DB.get('inventaire') || []).find(i => i.id === id);
    if (!item) return;
    const unite = displayUnit(item.unite || '');
    const seuil = Number(item.seuilAlerte) || 0;
    modal.show(invMajuscule(item.nom), `
        <form id="invAjusterForm" data-stock="${safeNumAttr(invStockDepart(item))}" data-unite="${escapeHtml(unite)}">
            <p class="text-muted" style="margin: 0 0 12px;">${escapeHtml(invFmtQte(invStockDepart(item), unite))} en stock${seuil > 0 ? ` · seuil ${escapeHtml(invFmtQtePrecis(seuil, unite))}` : ''}</p>
            <input type="hidden" name="mode" value="${mode}">
            <div class="segmented-filter" role="group" aria-label="Type d'ajustement">
                ${Object.entries(INV_MODES).map(([m, d]) => `<button type="button" class="segment${m === mode ? ' active' : ''}" data-click="inventaire-ajuster-mode" data-mode="${m}" aria-pressed="${m === mode}">${d.label}</button>`).join('')}
            </div>
            <div class="form-group" style="margin-top: 14px;">
                <label for="invAjQte" id="invAjLabel">${INV_MODES[mode].champ} (${escapeHtml(unite)})</label>
                <input type="number" id="invAjQte" name="quantite" min="0" step="any" inputmode="decimal" required data-input="inventaire-ajuster-apercu">
            </div>
            <p id="invAjApercu" class="inv-apercu" aria-live="polite"></p>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="inventaire-ajuster-save" data-id="${escapeHtml(id)}">Enregistrer</button>
    `);
    majApercuAjusterInventaire();
    document.getElementById('invAjQte')?.focus();
};

const invCalculAjustement = (stock, mode, v) => (mode === 'add' ? stock + v : mode === 'sub' ? Math.max(0, stock - v) : v);

const majApercuAjusterInventaire = () => {
    const form = document.getElementById('invAjusterForm');
    const out = document.getElementById('invAjApercu');
    if (!form || !out) return;
    const stock = Number(form.dataset.stock) || 0;
    const unite = form.dataset.unite || '';
    const v = parseFloat(form.querySelector('[name="quantite"]').value);
    const mode = form.querySelector('[name="mode"]').value;
    out.innerHTML = Number.isFinite(v) && v >= 0
        ? `${escapeHtml(invFmtQte(stock, unite))} → <strong>${escapeHtml(invFmtQte(invCalculAjustement(stock, mode, v), unite))}</strong>`
        : '';
};

const choisirModeAjusterInventaire = (mode) => {
    const form = document.getElementById('invAjusterForm');
    if (!form || !INV_MODES[mode]) return;
    form.querySelector('[name="mode"]').value = mode;
    form.querySelectorAll('[data-click="inventaire-ajuster-mode"]').forEach(b => {
        const actif = b.getAttribute('data-mode') === mode;
        b.classList.toggle('active', actif);
        b.setAttribute('aria-pressed', String(actif));
    });
    const label = document.getElementById('invAjLabel');
    if (label) label.textContent = `${INV_MODES[mode].champ} (${form.dataset.unite || ''})`;
    majApercuAjusterInventaire();
    document.getElementById('invAjQte')?.focus();
};

const saveAjusterInventaire = (id) => {
    const form = document.getElementById('invAjusterForm');
    const mode = form?.querySelector('[name="mode"]')?.value || 'add';
    const v = parseFloat(form?.querySelector('[name="quantite"]')?.value);
    if (!Number.isFinite(v) || v < 0 || (mode !== 'set' && v === 0)) {
        showToast('Saisissez une quantité valide', 'error');
        return;
    }
    const items = DB.get('inventaire') || [];
    const item = items.find(i => i.id === id);
    if (!item) {
        modal.hide();
        showToast('Article introuvable : il a peut-être été supprimé sur un autre appareil', 'error');
        renderCurrentView();
        return;
    }
    const avant = invStockDepart(item);
    item.quantite = arrondiInv(invCalculAjustement(avant, mode, v));
    if (!DB.set('inventaire', items)) return;
    modal.hide();
    showToast(`${item.nom} : ${invFmtQte(avant, item.unite)} → ${invFmtQte(item.quantite, item.unite)}`);
    renderCurrentView();
};

// Fenêtre d'un ingrédient : lots en stock dans l'ordre d'utilisation, stock sans
// n° de lot, lots épuisés ou retirés avec les lots de bouteilles qui les ont utilisés
const showInventaireLotsModal = (id) => {
    const item = (DB.get('inventaire') || []).find(i => i.id === id);
    if (!item) return;
    const unite = displayUnit(item.unite || '');
    const seuil = Number(item.seuilAlerte) || 0;
    const besoin = computeInventairePrevu().besoin.get(id) || 0;
    const sansLot = invSansLot(item);
    const enStock = invLotsOrdreUsage(item).filter(l => !invLotEcarte(l));
    const ecartes = invLotsEcartes(item);
    const passes = (item.lots || []).filter(l => !(Number(l.quantite) > 0))
        .sort((a, b) => invDateTri(b.dateRetrait || b.dateReception) - invDateTri(a.dateRetrait || a.dateReception));
    const usages = getUsagesLotIngredient(item);
    const incertains = usages.get(null) || [];
    const idAttr = escapeHtml(id);

    const lotHtml = (lot, epuise) => {
        const u = usages.get(lot.id) || [];
        const prix = prixAchatDansUnite(item, unite, lot);
        const meta = [
            lot.dateReception ? `reçu le ${formatDate(lot.dateReception)}` : '',
            lot.fournisseur || '',
            lot.dateLimite && isValidDateOnly(lot.dateLimite) ? `limite ${formatDate(lot.dateLimite)}` : '',
            lot.dateRetrait ? `retiré le ${formatDate(lot.dateRetrait)}` : '',
            estMontantConnu(prix) ? `${formatChfUnitaire(prix)} / ${unite}${lot.prixAchat ? '' : ' (référence)'}` : ''
        ].filter(Boolean).join(' · ');
        return `<li class="inv-lot${epuise ? ' is-epuise' : ''}">
            <div class="inv-lot-head">
                <code class="inv-lot-num">${escapeHtml(lot.numLot)}</code>
                <strong>${epuise ? (lot.dateRetrait ? 'retiré' : 'épuisé') : escapeHtml(invFmtQte(lot.quantite, unite))}</strong>
            </div>
            <div class="inv-lot-meta">${escapeHtml(meta)}${!epuise && invLotEcarte(lot) ? `<span class="inv-lots-alert is-danger">${escapeHtml(invMotifEcart(lot))}</span>` : ''}</div>
            ${u.length ? `<div class="inv-lot-meta">Utilisé dans ${u.map(x => `<button type="button" class="hist-entry-lot" data-click="show-lot-rappel" data-num="${escapeHtml(x.numLot)}">#${escapeHtml(formatLotNumero(x.numLot))}</button>`).join(' ')}</div>` : ''}
            <div class="inv-lot-actions">
                ${epuise ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-click="inventaire-lot-corriger" data-id="${idAttr}" data-lot="${escapeHtml(lot.id)}">Corriger</button>
                <button type="button" class="btn btn-sm btn-ghost btn-ghost-danger" data-click="inventaire-lot-retirer" data-id="${idAttr}" data-lot="${escapeHtml(lot.id)}">Retirer</button>`}
                ${u.length ? `<button type="button" class="btn btn-sm btn-ghost" data-click="inventaire-rappel-fournisseur" data-id="${idAttr}" data-lot="${escapeHtml(lot.id)}">Rappel fournisseur</button>` : ''}
            </div>
        </li>`;
    };

    modal.show(invMajuscule(item.nom), `
        <div class="inv-lots-modal">
            <p class="text-muted" style="margin: 0 0 12px;">${escapeHtml(invFmtQte(invStockDepart(item), unite))} en stock${seuil > 0 ? ` · seuil ${escapeHtml(invFmtQtePrecis(seuil, unite))}` : ''}${besoin > 0 ? ` · prévu −${escapeHtml(invFmtQte(besoin, unite))} pour les commandes` : ''}</p>
            ${incertains.length ? `<div class="trace-alert">Origine à vérifier pour ces anciennes productions
                ${incertains.map(u => `<button type="button" class="hist-entry-lot" data-click="show-lot-rappel" data-num="${escapeHtml(u.numLot)}">#${escapeHtml(formatLotNumero(u.numLot))}</button>`).join(' ')}
            </div>` : ''}
            <h4 class="inv-lots-title">En stock, dans l'ordre d'utilisation</h4>
            <ul class="inv-lot-list">
                ${sansLot > 0 ? `<li class="inv-lot is-sans">
                    <div class="inv-lot-head"><span class="inv-lot-num is-sans">sans n° de lot</span><strong>${escapeHtml(invFmtQte(sansLot, unite))}</strong></div>
                    <div class="inv-lot-meta">Stock d'avant le suivi des lots, utilisé en premier</div>
                    <div class="inv-lot-actions"><button type="button" class="btn btn-sm btn-ghost" data-click="inventaire-lot-corriger" data-id="${idAttr}" data-lot="">Corriger</button></div>
                </li>` : ''}
                ${enStock.map(l => lotHtml(l, false)).join('')}
                ${sansLot <= 0 && enStock.length === 0 ? '<li class="inv-lot-empty">Aucun stock disponible pour la production.</li>' : ''}
            </ul>
            ${ecartes.length ? `
                <h4 class="inv-lots-title">Écartés de la production · à vérifier</h4>
                <ul class="inv-lot-list">${ecartes.map(l => lotHtml(l, false)).join('')}</ul>` : ''}
            ${passes.length ? `
                <h4 class="inv-lots-title">Lots épuisés ou retirés</h4>
                <ul class="inv-lot-list">${passes.map(l => lotHtml(l, true)).join('')}</ul>` : ''}
        </div>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Fermer</button>
        <button class="btn btn-primary" data-click="inventaire-reception" data-id="${idAttr}" data-retour="lots">Réception</button>
    `, 'large');
};

// Réception d'un article ; pour un ingrédient suivi, le n° de lot du fournisseur
// est obligatoire (fournisseur et date limite facultatifs). `retour` : 'lots' pour
// revenir à la fenêtre de l'ingrédient.
const showReceptionModal = (itemId = '', retour = '', fournisseurPrecedent = '') => {
    const items = (DB.get('inventaire') || []).filter(i => i.categorie !== 'equipement');
    if (items.length === 0) {
        showToast('Ajoutez d\'abord un article à l\'inventaire', 'warning');
        return;
    }
    const parNom = (a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr');
    const option = (i) => `<option value="${escapeHtml(i.id)}"${i.id === itemId ? ' selected' : ''}>${escapeHtml(invMajuscule(i.nom))} (${escapeHtml(displayUnit(i.unite || ''))})</option>`;
    const fournisseurs = [...new Set((DB.get('inventaire') || []).flatMap(i => (i.lots || []).map(l => l.fournisseur).filter(Boolean)))].sort((a, b) => a.localeCompare(b, 'fr'));

    modal.show('Réception', `
        <form id="receptionForm" data-retour="${escapeHtml(retour)}">
            <div class="form-group">
                <label for="recArticle">Article</label>
                <select id="recArticle" name="article" required data-change="reception-champs">
                    <option value="">Choisir un article…</option>
                    ${Object.keys(INV_TYPES).map(k => {
                        const duType = items.filter(i => invTypeArticle(i) === k).sort(parNom);
                        return duType.length ? `<optgroup label="${escapeHtml(INV_TYPES[k].titre)}">${duType.map(option).join('')}</optgroup>` : '';
                    }).join('')}
                </select>
            </div>
            <div class="form-group">
                <label for="recQte" id="recQteLabel">Quantité reçue</label>
                <input type="number" id="recQte" name="quantite" min="0" step="any" inputmode="decimal" required>
            </div>
            <div id="recLotFields">
                <div class="form-group">
                    <label for="recLot">N° de lot du fournisseur</label>
                    <input type="text" id="recLot" name="numLot" maxlength="60" autocomplete="off" placeholder="Ex. H-2026-044">
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label for="recFournisseur">Fournisseur (facultatif)</label>
                        <input type="text" id="recFournisseur" name="fournisseur" maxlength="80" list="recFournisseurs" value="${escapeHtml(fournisseurPrecedent)}">
                        <datalist id="recFournisseurs">${fournisseurs.map(f => `<option value="${escapeHtml(f)}">`).join('')}</datalist>
                    </div>
                    <div class="form-group">
                        <label for="recLimite">Date limite (facultatif)</label>
                        <input type="date" id="recLimite" name="dateLimite">
                    </div>
                </div>
                <div class="form-group">
                    <div id="recLotConflit" class="trace-alert" role="alert" hidden></div>
                    <label for="recPrix" id="recPrixLabel">Prix d’achat du lot en CHF (facultatif)</label>
                    <input type="number" id="recPrix" name="prixAchat" min="0" step="any" inputmode="decimal">
                </div>
            </div>
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        ${retour ? '' : '<button class="btn btn-secondary" data-click="inventaire-reception-save" data-suite="1">Enregistrer et continuer</button>'}
        <button class="btn btn-primary" data-click="inventaire-reception-save">Enregistrer</button>
    `);
    majChampsReception();
    document.getElementById('receptionForm')?.addEventListener('input', e => {
        if (!['article', 'numLot', 'fournisseur', 'dateLimite'].includes(e.target.name)) return;
        const panneau = document.getElementById('recLotConflit');
        panneau.hidden = true;
        panneau.textContent = '';
        delete panneau.dataset.cle;
    });
    document.getElementById(itemId ? 'recQte' : 'recArticle')?.focus();
};

const majChampsReception = () => {
    const id = document.getElementById('recArticle')?.value || '';
    const item = (DB.get('inventaire') || []).find(i => i.id === id);
    const suivi = isLotSuiviArticle(item);
    const bloc = document.getElementById('recLotFields');
    if (bloc) bloc.hidden = !suivi;
    const lot = document.getElementById('recLot');
    if (lot) lot.required = suivi;
    const label = document.getElementById('recQteLabel');
    if (label) label.textContent = item ? `Quantité reçue (${displayUnit(item.unite || '')})` : 'Quantité reçue';
    const prix = document.getElementById('recPrix');
    prix.value = '';
    prix.disabled = !suivi;
    prix.dataset.unite = suivi ? displayUnit(item.unite) : '';
    document.getElementById('recPrixLabel').textContent = suivi ? `Prix d’achat du lot (CHF / ${prix.dataset.unite}, facultatif)` : '';
};

const saveReception = (suite = false) => {
    const form = document.getElementById('receptionForm');
    if (!form?.reportValidity()) return;
    const get = (n) => (form.querySelector(`[name="${n}"]`)?.value || '').trim();
    const itemId = get('article');
    const qte = parseFloat(get('quantite'));
    const retour = form.dataset.retour || '';
    if (!Number.isFinite(qte) || qte <= 0) {
        showToast('Saisissez une quantité reçue', 'error');
        return;
    }
    const items = DB.get('inventaire') || [];
    const item = items.find(i => i.id === itemId);
    if (!item) {
        showToast('Article introuvable', 'error');
        return;
    }
    const suivi = isLotSuiviArticle(item);
    const prixSaisi = suivi ? get('prixAchat') : '';
    const unite = displayUnit(item.unite);
    if (suivi && document.getElementById('recPrix').dataset.unite !== unite) {
        showToast('L’unité de l’article a changé. Rouvrez la réception.', 'error');
        return;
    }
    const prixAchat = prixSaisi === '' ? null : { montant: Number(prixSaisi), unite };
    const numLot = get('numLot');
    const fournisseur = get('fournisseur');
    const dateLimite = get('dateLimite');
    if (suivi && !numLot) {
        showToast('Le n° de lot du fournisseur est obligatoire pour un ingrédient', 'error');
        return;
    }
    let numeroPartage = false;
    if (suivi) {
        if (dateLimite && !isValidDateOnly(dateLimite)) {
            showToast('La date limite du lot est invalide.', 'error');
            return;
        }
        item.lots = item.lots || [];
        const homonymes = item.lots.filter(l => normLotFournisseur(l.numLot) === normLotFournisseur(numLot));
        const memeOrigine = homonymes.filter(l => memeOrigineIngredient(l, numLot, fournisseur));
        const compatibles = memeOrigine.filter(l => !l.dateRetrait && (!dateLimite || l.dateLimite === dateLimite));
        if (compatibles.length > 1) {
            showToast('Plusieurs lots correspondent. Vérifiez le fournisseur et précisez la date limite.', 'error');
            return;
        }
        const existant = compatibles[0];
        numeroPartage = homonymes.length > (existant ? 1 : 0);
        if (!existant && memeOrigine.length) {
            const panneau = document.getElementById('recLotConflit');
            const cle = JSON.stringify([itemId, numLot, fournisseur, dateLimite, memeOrigine.map(l => [l.id, l.dateLimite, l.dateRetrait])]);
            if (panneau.dataset.cle !== cle || !panneau.querySelector('input')?.checked) {
                const dates = memeOrigine.map(l => l.dateRetrait ? 'lot retiré' : l.dateLimite ? formatDate(l.dateLimite) : 'date inconnue');
                panneau.dataset.cle = cle;
                panneau.hidden = false;
                panneau.innerHTML = `<p>Ce numéro existe déjà pour ce fournisseur (${escapeHtml(dates.join(', '))}). La réception du lot ${escapeHtml(numLot)} avec ${dateLimite ? 'limite au ' + escapeHtml(formatDate(dateLimite)) : 'date inconnue'} sera séparée.</p>
                    <label><input type="checkbox"> J’ai vérifié les dates et je confirme la création d’un lot distinct.</label>`;
                panneau.querySelector('input').focus();
                return;
            }
        }
        if (existant) {
            existant.quantite = arrondiInv((Number(existant.quantite) || 0) + qte);
            existant.quantiteRecue = arrondiInv((Number(existant.quantiteRecue) || 0) + qte);
            if (prixAchat) existant.prixAchat = prixAchat;
        } else {
            item.lots.push({
                id: generateId(), numLot, quantite: arrondiInv(qte), quantiteRecue: arrondiInv(qte),
                dateReception: getLocalDateISOString(),
                ...(fournisseur ? { fournisseur } : {}),
                ...(dateLimite ? { dateLimite } : {}),
                ...(prixAchat ? { prixAchat } : {})
            });
        }
    }
    item.quantite = arrondiInv(invStockDepart(item) + qte);
    if (!DB.setMany({ inventaire: items }, 'réception')) return;
    const precision = suivi ? ` · lot ${numLot} · ${fournisseur || 'fournisseur non renseigné'}` : '';
    showToast(`Réception en attente de synchronisation · +${invFmtQte(qte, item.unite)} ${item.nom}${precision}`, 'warning');
    if (numeroPartage) showToast('Ce numéro figure sur plusieurs lots distincts. Vérifiez le fournisseur et la date.', 'warning');
    if (retour === 'lots') {
        showInventaireLotsModal(item.id);
    } else if (suite) {
        showReceptionModal('', '', fournisseur);
    } else {
        modal.hide();
    }
    if (window.location.hash.startsWith('#inventaire')) renderInventaire();
};

// Corriger la quantité restante d'un lot (ou du stock sans n° de lot : lotId vide)
const showCorrigerLotModal = (itemId, lotId) => {
    const item = (DB.get('inventaire') || []).find(i => i.id === itemId);
    if (!item) return;
    const lot = lotId ? (item.lots || []).find(l => l.id === lotId) : null;
    if (lotId && !lot) return;
    const actuel = lot ? Number(lot.quantite) || 0 : invSansLot(item);
    const origine = lot ? [lot.fournisseur || 'Fournisseur non renseigné', lot.dateLimite ? formatDate(lot.dateLimite) : ''].filter(Boolean).join(' · ') : '';
    const unite = displayUnit(item.unite || '');
    modal.show(`Corriger ${lot ? `le lot ${lot.numLot}` : 'le stock sans n° de lot'}`, `
        <form id="corrigerLotForm" data-unite="${escapeHtml(unite)}">
            <p class="text-muted" style="margin: 0 0 12px;">${escapeHtml(invMajuscule(item.nom))}${origine ? ` · ${escapeHtml(origine)}` : ''} · actuellement ${escapeHtml(invFmtQte(actuel, unite))}</p>
            <div class="form-group">
                <label for="corrLotQte">Quantité restante comptée (${escapeHtml(unite)})</label>
                <input type="number" id="corrLotQte" name="quantite" min="0" step="any" inputmode="decimal" value="${safeNumAttr(actuel)}" required>
            </div>
            ${lot ? `${invChampPrixAchat('corrLotPrix', unite, lot.prixAchat ? prixAchatDansUnite(item, unite, lot) : null)}` : ''}
        </form>
    `, `
        <button class="btn btn-secondary" data-click="inventaire-lots" data-id="${escapeHtml(itemId)}">Retour</button>
        <button class="btn btn-primary" data-click="inventaire-lot-corriger-save" data-id="${escapeHtml(itemId)}" data-lot="${escapeHtml(lotId || '')}">Enregistrer</button>
    `);
    document.getElementById('corrigerLotForm').etatInitial = lot || actuel;
    document.getElementById('corrLotQte')?.select();
};

const saveCorrigerLot = (itemId, lotId) => {
    const form = document.getElementById('corrigerLotForm');
    if (!form?.reportValidity()) return;
    const v = parseFloat(document.getElementById('corrLotQte')?.value);
    if (!Number.isFinite(v) || v < 0) {
        showToast('Saisissez une quantité valide', 'error');
        return;
    }
    const items = DB.get('inventaire') || [];
    const item = items.find(i => i.id === itemId);
    const lot = lotId ? (item?.lots || []).find(l => l.id === lotId) : null;
    if (!item || (lotId && !lot)) {
        modal.hide();
        showToast('Lot introuvable : il a peut-être changé sur un autre appareil', 'error');
        renderCurrentView();
        return;
    }
    if (displayUnit(item.unite) !== form.dataset.unite) {
        showToast('L’unité de l’article a changé. Rouvrez la correction.', 'error');
        return;
    }
    if (!v11Equal(form.etatInitial, lot || invSansLot(item))) {
        showToast('Ce stock a changé. Rouvrez la correction et vérifiez la quantité.', 'warning');
        return;
    }
    const delta = lot ? v - (Number(lot.quantite) || 0) : v - invSansLot(item);
    if (lot) {
        lot.quantite = arrondiInv(v);
        if (v > 0) delete lot.dateRetrait;
        const valeur = document.getElementById('corrLotPrix').value;
        if (valeur === '') delete lot.prixAchat;
        else lot.prixAchat = { montant: Number(valeur), unite: form.dataset.unite };
    }
    item.quantite = arrondiInv(Math.max(0, invStockDepart(item) + delta));
    if (!DB.setMany({ inventaire: items }, 'correction de lot fournisseur')) return;
    showToast(`Correction en attente de synchronisation · ${item.nom}${lot ? ` · lot ${lot.numLot}` : ''} · ${invFmtQte(v, item.unite)}`, 'warning');
    showInventaireLotsModal(itemId);
    if (window.location.hash.startsWith('#inventaire')) renderInventaire();
};

// Retirer un lot du stock (périmé, perdu) : il reste listé comme « retiré »
const retirerLotIngredient = (itemId, lotId) => {
    const avant = (DB.get('inventaire') || []).find(i => i.id === itemId);
    const lotAvant = (avant?.lots || []).find(l => l.id === lotId);
    if (!lotAvant) return;
    confirmDialog(`Retirer le lot ${lotAvant.numLot} de ${lotAvant.fournisseur || 'fournisseur non renseigné'}${lotAvant.dateLimite ? `, limite au ${formatDate(lotAvant.dateLimite)}` : ''} (${invFmtQte(lotAvant.quantite, avant.unite)}) du stock ? À utiliser pour un lot périmé, perdu ou jeté.`, { danger: true, confirmLabel: 'Retirer' }).then(ok => {
        // Relecture après la confirmation (DB.set réécrit la table entière)
        const items = DB.get('inventaire') || [];
        const item = items.find(i => i.id === itemId);
        const lot = (item?.lots || []).find(l => l.id === lotId);
        if (ok && item && lot) {
            if (!v11Equal(lotAvant, lot) || avant.unite !== item.unite) {
                showToast('Ce lot a changé. Vérifiez la quantité avant de le retirer.', 'warning');
                showInventaireLotsModal(itemId);
                return;
            }
            const q = Number(lot.quantite) || 0;
            lot.quantite = 0;
            lot.dateRetrait = getLocalDateISOString();
            item.quantite = arrondiInv(Math.max(0, invStockDepart(item) - q));
            if (!DB.setMany({ inventaire: items }, 'retrait de lot fournisseur')) return;
            showToast(`Retrait du lot ${lot.numLot} en attente de synchronisation.`, 'warning');
            if (window.location.hash.startsWith('#inventaire')) renderInventaire();
        }
        if (item) showInventaireLotsModal(itemId);
    });
};

// Lots de bouteilles produits avec un lot d'ingrédient : entrées PROD- de
// l'historique, une seule fois par production (productionId)
const getUsagesLotIngredient = (item) => {
    const cible = normalizeName(item.nom);
    const parLot = new Map();
    const vues = new Set();
    (DB.get('history') || []).forEach(h => {
        if (getHistoryType(h) !== 'prod' || !Array.isArray(h.ingredients)) return;
        h.ingredients.forEach((ing, index) => {
            if (!ing.numLot || (ing.itemId ? ing.itemId !== item.id : normalizeName(ing.article) !== cible)) return;
            const cle = trouverLotIngredient(item, ing)?.id || null;
            if (!parLot.has(cle)) parLot.set(cle, []);
            const liste = parLot.get(cle);
            let u = liste.find(x => normLotNumero(x.numLot) === normLotNumero(h.numLot || h.lotId));
            if (!u) {
                u = { numLot: String(h.numLot || h.lotId), arome: h.arome || '', dateProduction: h.productionDate || '', formats: new Set(), quantite: 0, unite: ing.unite || '' };
                liste.push(u);
            }
            if (h.format) u.formats.add(h.format);
            const vue = JSON.stringify([cle, h.productionId || h.id, index]);
            if (!vues.has(vue)) {
                vues.add(vue);
                u.quantite = arrondiInv(u.quantite + (Number(ing.quantite) || 0));
            }
        });
    });
    parLot.forEach(liste => liste.sort((a, b) => String(a.dateProduction).localeCompare(String(b.dateProduction))));
    return parLot;
};

// Rappel fournisseur : lots de bouteilles produits avec un lot d'ingrédient,
// et où ils sont partis (via le rappel de chaque lot)
const showRappelFournisseurModal = (itemId, lotId) => {
    const item = (DB.get('inventaire') || []).find(i => i.id === itemId);
    const lotIng = (item?.lots || []).find(l => l.id === lotId);
    if (!lotIng) {
        showToast('Lot fournisseur introuvable. Rouvrez l’inventaire.', 'error');
        return;
    }
    const numLot = lotIng.numLot;
    const parLot = getUsagesLotIngredient(item);
    const usages = parLot.get(lotId) || [];
    const lignes = usages.map(u => {
        const r = getLotRappelData(u.numLot);
        return `<tr>
            <td><strong>#${escapeHtml(formatLotNumero(u.numLot))}</strong></td>
            <td>${escapeHtml(u.arome || '?')}<br><span class="text-muted">${escapeHtml([...u.formats].join(', '))}</span></td>
            <td>${u.dateProduction ? escapeHtml(formatDate(u.dateProduction)) : '—'}</td>
            <td>${escapeHtml(invFmtQte(u.quantite, u.unite || item.unite))}</td>
            <td>${r.totalLivre} bt · ${r.nbDestinataires} dest.<br><span class="text-muted">${r.enStock} bt en stock</span></td>
            <td><button type="button" class="btn btn-sm btn-secondary" data-click="show-lot-rappel" data-num="${escapeHtml(u.numLot)}">Rappel du lot</button></td>
        </tr>`;
    }).join('');
    modal.show(`Rappel fournisseur · ${item.nom} ${numLot}`, `
        <div class="commande-details">
            <p style="margin: 0 0 12px;">${lotIng ? escapeHtml([lotIng.fournisseur, lotIng.dateReception ? `reçu le ${formatDate(lotIng.dateReception)}` : '', lotIng.dateLimite ? `limite ${formatDate(lotIng.dateLimite)}` : ''].filter(Boolean).join(' · ')) : ''}</p>
            ${parLot.has(null) ? '<p class="trace-alert">Des productions anciennes restent à vérifier depuis la fiche de cet article.</p>' : ''}
            ${usages.length === 0 ? '<p class="text-muted">Aucune production enregistrée avec ce lot.</p>' : `
                <p class="trace-alert">${usages.length} lot${usages.length > 1 ? 's' : ''} de bouteilles produit${usages.length > 1 ? 's' : ''} avec ce lot. Ouvrez le rappel de chacun pour voir les clients livrés, l'exporter ou bloquer le stock restant.</p>
                <div class="trace-scroll"><table class="details-table">
                    <thead><tr><th>Lot</th><th>Arôme</th><th>Production</th><th>Utilisé</th><th>Parti</th><th></th></tr></thead>
                    <tbody>${lignes}</tbody>
                </table></div>`}
        </div>
    `, `
        <button class="btn btn-secondary" data-click="inventaire-lots" data-id="${escapeHtml(itemId)}">Retour</button>
    `, 'large');
};

// Ajouter ou modifier un article (nom, unité, seuil). La quantité d'un article
// existant ne change que par Réception, Ajuster ou les lots.
const convertirSoldeInv = (valeur, source, cible) => {
    const quantite = Number(valeur);
    if (!Number.isFinite(quantite)) return null;
    const convertie = convertQuantity(quantite, source, cible);
    if (!Number.isFinite(convertie) || !Number.isSafeInteger(Math.round(convertie * 10000))) return null;
    const arrondie = arrondiInv(convertie);
    return Math.abs(arrondie - convertie) <= 1e-12 * Math.abs(convertie) ? arrondie : null;
};

const convertirArticleInventaire = (item, cible, seuil) => {
    const source = displayUnit(item.unite);
    const article = { ...item, seuilAlerte: seuil };
    if (source === cible) return article;
    if (!isValidUnit(cible) || invLotsEnStock(item).length) return null;
    article.unite = cible;
    if (Number(item.quantite) === 0 && seuil === 0 && !item.prixAchat && !item.lots?.length) return article;
    article.quantite = convertirSoldeInv(item.quantite, source, cible);
    article.seuilAlerte = convertirSoldeInv(seuil, source, cible);
    if (article.quantite === null || article.seuilAlerte === null) return null;
    if (item.lots?.length) {
        article.lots = [];
        for (const lot of item.lots) {
            const copie = { ...lot };
            for (const champ of ['quantite', 'quantiteRecue']) {
                if (lot[champ] == null) continue;
                copie[champ] = convertirSoldeInv(lot[champ], source, cible);
                if (copie[champ] === null) return null;
            }
            article.lots.push(copie);
        }
    }
    return article;
};

const messageConversionInventaire = 'Conversion impossible sans perte. Vérifiez l’unité, le stock et le seuil d’alerte.';

// `type` : clé de INV_TYPES proposée pour un nouvel article (l'ancien
// 'consommable' prend l'onglet affiché, sinon Ingrédient)
const showInventaireModal = (type, id = null) => {
    const items = DB.get('inventaire') || [];
    const item = id ? items.find(i => i.id === id) : null;
    if (id && !item) return;
    const onglet = DB.getFilter('inventaire_type');
    const typeActuel = item ? invTypeArticle(item)
        : INV_TYPES[type] ? type : INV_TYPES[onglet] ? onglet : 'ingredient';
    const unites = INV_UNITES.includes(displayUnit(item?.unite)) || !item ? INV_UNITES : [...INV_UNITES, displayUnit(item.unite)];
    const uniteBloquee = !!item && invLotsEnStock(item).length > 0;
    // Un ingrédient qui a des lots en stock reste un ingrédient (ses lots disparaîtraient)
    const typeBloque = !!item && typeActuel === 'ingredient' && invLotsEnStock(item).length > 0;

    modal.show(item ? 'Modifier l\'article' : 'Nouvel article', `
        <form id="inventaireForm">
            <div class="form-group">
                <label for="invNom">Nom</label>
                <input type="text" id="invNom" name="nom" autocapitalize="sentences" value="${escapeHtml(item?.nom || '')}" maxlength="80" required>
            </div>
            <div class="form-group">
                <label for="invType">Type</label>
                <select id="invType" name="type" ${typeBloque ? 'disabled' : ''}>
                    ${Object.entries(INV_TYPES).map(([k, t]) => `<option value="${k}" ${k === typeActuel ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
                </select>
            </div>
            <div class="form-row">
                ${item ? '' : `<div class="form-group">
                    <label for="invQte">Quantité actuelle</label>
                    <input type="number" id="invQte" name="quantite" value="0" min="0" step="any" required>
                </div>`}
                <div class="form-group">
                    <label for="invUnite">Unité</label>
                    <select id="invUnite" name="unite" required ${uniteBloquee ? 'disabled' : ''}>
                        ${unites.map(u => `<option value="${u}" ${displayUnit(item?.unite) === displayUnit(u) ? 'selected' : ''}>${u}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-row" id="invSeuilRow" ${typeActuel === 'equipement' ? 'hidden' : ''}>
                <div class="form-group">
                    <label for="invSeuil">Seuil d’alerte${item ? ` en ${escapeHtml(displayUnit(item.unite))}` : ''}</label>
                    <input type="number" id="invSeuil" name="seuilAlerte" value="${safeNumAttr(item?.seuilAlerte || 0)}" min="0" step="any">
                </div>
            </div>
            <div class="form-group">
                <label for="invUrl">Site d’achat</label>
                <input type="text" id="invUrl" name="urlAchat" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false" maxlength="2000" placeholder="https://…" value="${escapeHtml(item?.urlAchat || '')}">
            </div>
            ${item ? `<button type="button" class="btn btn-sm btn-secondary" data-click="inventaire-prix" data-id="${escapeHtml(item.id)}">Prix d’achat et pièce comptable</button>`
                : `<div class="form-group">
                <label for="invPrixNouveau">Prix d’achat (CHF par unité)</label>
                <input type="number" id="invPrixNouveau" name="prixAchat" min="0" step="any" inputmode="decimal">
            </div>
            ${invChampsPieceHtml()}`}
            ${item ? '<p id="invConversion" class="trace-alert" role="status" hidden></p>' : ''}
        </form>
    `, `
        <button class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button class="btn btn-primary" data-click="save-inventaire-item" data-id="${escapeHtml(id || '')}">Enregistrer</button>
    `);
    if (!item) invBrancherChampsPiece();
    const choixType = document.getElementById('invType');
    choixType.addEventListener('change', () => {
        document.getElementById('invSeuilRow').hidden = choixType.value === 'equipement';
    });
    if (item) {
        const form = document.getElementById('inventaireForm');
        form.articleInitial = item;
        // « Prix d'achat et pièce comptable » remplace la fenêtre : refusé tant que la fiche a des modifications
        form.saisieInitiale = JSON.stringify([...new FormData(form)]);
        const unite = document.getElementById('invUnite');
        const seuil = document.getElementById('invSeuil');
        const note = document.getElementById('invConversion');
        const actualiser = () => {
            const cible = displayUnit(unite.value);
            note.hidden = cible === displayUnit(item.unite);
            if (note.hidden) return;
            const article = convertirArticleInventaire(item, cible, Number(seuil?.value || 0));
            note.textContent = article
                ? `Après conversion · stock ${invFmtQte(article.quantite, cible)}${seuil ? ' · seuil ' + invFmtQte(article.seuilAlerte, cible) : ''}`
                : messageConversionInventaire;
        };
        unite.addEventListener('change', actualiser);
        seuil?.addEventListener('input', actualiser);
    }
};

const saveInventaireItem = (event, id) => {
    const reenable = disableSaveBtn(event);
    try {
        const form = document.getElementById('inventaireForm');
        if (!form?.reportValidity()) return;
        const formData = new FormData(form);
        const nom = invMajuscule(formData.get('nom'));
        if (!nom) {
            showToast('Le nom est obligatoire', 'error');
            return;
        }

        if (invPieceNonChoisie()) return;
        const urlAchat = invUrlAchat(formData.get('urlAchat'));
        if (urlAchat === null) {
            showToast('Adresse du site invalide (ex. https://www.galaxus.ch/…)', 'error');
            document.getElementById('invUrl')?.focus();
            return;
        }

        const items = DB.get('inventaire') || [];
        let nouveauId = null;
        const type = INV_TYPES[formData.get('type')] ? formData.get('type').toString() : null;
        const equipement = type === 'equipement';
        const doublon = items.find(i => i.id !== id && normalizeName(i.nom) === normalizeName(nom));
        if (doublon) {
            showToast(`« ${doublon.nom} » existe déjà dans l'inventaire`, 'error');
            return;
        }

        if (id) {
            const item = items.find(i => i.id === id);
            if (!item) {
                modal.hide();
                showToast('Article introuvable : il a peut-être été supprimé sur un autre appareil', 'error');
                renderCurrentView();
                return;
            }
            if (!v11Equal(form.articleInitial, item)) {
                showToast('La fiche ou le stock a changé. Rouvrez l’article avant de le modifier.', 'warning');
                return;
            }
            const cible = displayUnit(formData.get('unite') || item.unite);
            const seuil = Number(formData.get('seuilAlerte') ?? item.seuilAlerte ?? 0);
            const article = convertirArticleInventaire(item, cible, seuil);
            if (!article) {
                showToast(messageConversionInventaire, 'error');
                return;
            }
            Object.assign(item, article, { nom });
            if (urlAchat) item.urlAchat = urlAchat;
            else delete item.urlAchat;
            // Sélecteur désactivé (ingrédient avec lots) : type inchangé
            if (type) {
                item.categorie = equipement ? 'equipement' : 'consommable';
                if (equipement) delete item.type;
                else item.type = type;
            }
            // Champ « Bouteille vide » retiré (v14.7, choix de Philippe) : l'atelier 3D
            // déduit la taille du nom
            delete item.bouteilleCl;
        } else {
            nouveauId = generateId();
            items.push({
                id: nouveauId,
                categorie: equipement ? 'equipement' : 'consommable',
                ...(equipement ? {} : { type: type || 'ingredient' }),
                nom,
                quantite: Math.max(0, parseFloat(formData.get('quantite')) || 0),
                unite: displayUnit(formData.get('unite')),
                seuilAlerte: parseFloat(formData.get('seuilAlerte')) || 0,
                ...(urlAchat ? { urlAchat } : {}),
                ...((formData.get('prixAchat') ?? '') !== '' && Number(formData.get('prixAchat')) >= 0
                    ? { prixAchat: { montant: Number(formData.get('prixAchat')), unite: displayUnit(formData.get('unite')) } } : {}),
                ...(() => {
                    const { prixAchat, ...piece } = lirePrixAchatInventaire(form);
                    return piece;
                })(),
            });
        }
        const conversion = id && displayUnit(form.articleInitial.unite) !== displayUnit(items.find(i => i.id === id).unite);
        if (conversion) {
            if (!DB.setMany({ inventaire: items }, 'conversion d’unité')) return;
        } else if (!DB.set('inventaire', items)) return;

        // Article créé pendant un comptage : sa quantité saisie compte comme comptée
        const brouillon = nouveauId ? invCompteBrouillon() : null;
        if (brouillon) {
            const cree = items.find(i => i.id === nouveauId);
            brouillon.valeurs[isLotSuiviArticle(cree) ? `${nouveauId}|sans` : nouveauId] = String(cree.quantite);
            invCompteEcrire(brouillon);
        }
        modal.hide();
        if (conversion) showToast('Conversion enregistrée sur cet appareil. Synchronisation en attente.', 'warning');
        else showToast('Article enregistré');
        renderCurrentView();
    } catch (e) {
        console.error('Error saving inventaire item:', e);
        showToast('Erreur lors de l\'enregistrement de l\'article', 'error');
    } finally {
        if (reenable) reenable();
    }
};

// Ajustement rapide (± du jumeau 3D). Une baisse d'un ingrédient suivi puise
// dans ses lots dans l'ordre d'utilisation ; une hausse va au stock sans n° de lot.
const updateInventaireQty = (id, delta) => {
    const items = DB.get('inventaire');
    const item = items.find(i => i.id === id);
    if (item) {
        const avant = invStockDepart(item);
        const apres = Math.max(0, avant + delta);
        if (apres < avant && isLotSuiviArticle(item)) consommerLotsIngredient(item, avant - apres, true);
        item.quantite = arrondiInv(apres);
        DB.set('inventaire', items);
        renderCurrentView();
    }
};

// Delete inventaire item
const deleteInventaireItem = (id) => {
    const item = (DB.get('inventaire') || []).find(i => i.id === id);
    if (!item) return;
    const lots = invLotsEnStock(item).length;
    confirmDialog(`Supprimer l'article « ${item.nom} » ?${lots ? ` Ses ${lots} lot${lots > 1 ? 's' : ''} en stock disparaîtront aussi ; la traçabilité des productions passées est conservée.` : ''}`, { danger: true }).then(ok => {
        if (!ok) return;
        const items = DB.get('inventaire').filter(i => i.id !== id);
        if (!DB.set('inventaire', items)) return;
        modal.hide();
        showToast('Article supprimé');
        renderCurrentView();
    });
};
