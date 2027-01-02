// =============================================================================
// Production (v13.2)
// =============================================================================
// Un seul plan pour la page Production, le tableau de bord et le jumeau 3D
// (buildProductionPlan). Mode auto : les bouteilles à produire sont les manques
// de la règle d'attribution commune (planAttributionCommandes — commandes
// « produites » d'abord, puis par date de livraison, lots vendables à la
// livraison et assez longs pour le client), pour les commandes retenues ; les
// autres gardent leur stock réservé. Mode manuel : les quantités saisies.
// Chaque arôme forme un brassin, réparti en récipients (cuves 25 L, casseroles)
// puis placé sur les postes de l'atelier, fournée après fournée, par échéance.

let productionPlannerState = null; // dernier plan affiché (buildProductionPlan)
let productionSelectedCommandes = null; // Set des commandes retenues ; null = toutes (jamais personnalisé)
let productionFocusTarget = null; // 'selectAll' | 'deselectAll' | commandeId
let productionMode = null; // 'auto' | 'manuel' — initialisé paresseusement depuis le filtre persistant
let productionManualQuantities = {}; // { `${aromeId}|${formatId}`: nombre de bouteilles }
let productionBouteillesEnPlus = {}; // mode auto : bouteilles hors commande, mêmes clés que ci-dessus
let productionEnPlusOuvert = false; // bloc « Bouteilles en plus » déplié
let productionCuvesSeules = new Set(); // brassins dont la casserole est remplacée par une cuve (clés)
let productionVolumes = {}; // litres réglés au curseur : { [clé du brassin]: [litres par récipient] }
let productionAffectations = null;
let productionPosteSelectionne = null;

const roundHalfLiter = (value) => Math.round((parseFloat(value) || 0) * 2) / 2;
// Volume à brasser : arrondi au demi-litre SUPÉRIEUR (jamais moins que les bouteilles)
const ceilHalfLiter = (value) => Math.ceil(Math.round((parseFloat(value) || 0) * 2000) / 1000) / 2;

const createProductionRecipient = (type, nom, capacite, litres, numero = null) => ({
    type,
    nom,
    capacite,
    litres: roundHalfLiter(litres),
    numero,
    ingredients: []
});

const distributeBalancedCuves = (litresTotal) => {
    const totalUnits = Math.round(litresTotal * 2);
    const count = Math.max(1, Math.ceil(litresTotal / CONSTANTS.CUVE_MAX_L));
    const baseUnits = Math.floor(totalUnits / count);
    let remainder = totalUnits - (baseUnits * count);

    return Array.from({ length: count }, (_, index) => {
        const units = baseUnits + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder--;
        return createProductionRecipient('cuve', `Cuve ${index + 1}`, CONSTANTS.CUVE_MAX_L, units / 2, index + 1);
    });
};

const getProductionRecipients = (litresTotal) => {
    const litres = roundHalfLiter(litresTotal);
    if (litres <= 0) return [];

    if (litres <= CONSTANTS.CUVE_MAX_L) {
        return [createProductionRecipient('cuve', 'Cuve 25L', CONSTANTS.CUVE_MAX_L, litres, 1)];
    }

    const reste = roundHalfLiter(litres - CONSTANTS.CUVE_MAX_L);
    if (reste > 0 && reste <= 4) {
        return [
            createProductionRecipient('cuve', 'Cuve 25L', CONSTANTS.CUVE_MAX_L, CONSTANTS.CUVE_MAX_L, 1),
            createProductionRecipient('casserole', 'Casserole 4L', 4, reste, 1)
        ];
    }

    if (reste > 0 && reste <= 9) {
        return [
            createProductionRecipient('cuve', 'Cuve 25L', CONSTANTS.CUVE_MAX_L, CONSTANTS.CUVE_MAX_L, 1),
            createProductionRecipient('casserole', 'Casserole 9L', 9, reste, 1)
        ];
    }

    return distributeBalancedCuves(litres);
};

// Récipients d'un brassin ; `cuvesSeules` : sa casserole est remplacée par une cuve (v15.7)
const recipientsBrassin = (volume, cuvesSeules) => {
    const recipients = getProductionRecipients(volume);
    const remplacer = cuvesSeules && recipients.some(r => r.type === 'casserole');
    return { recipients: remplacer ? distributeBalancedCuves(volume) : recipients, ...(remplacer ? { casseroleRemplacee: true } : {}) };
};

const calculerIngredientsRecipient = (recette, litres) => {
    if (!recette || !Array.isArray(recette.ingredients) || litres <= 0) return [];
    return recette.ingredients.map(ing => ({
        nom: ing.nom,
        quantite: parseFloat(((parseFloat(ing.quantite) || 0) * litres).toFixed(2)),
        unite: ing.unite
    }));
};

// Répartit les bouteilles de chaque format entre les récipients au prorata de
// leurs litres (plus forts restes) : la somme par format reste exacte, aucune
// bouteille ne se perd d'un récipient à l'autre. r.bouteilles = { formatId: n }
const repartirBouteillesRecipients = (besoins, recipients) => {
    const total = recipients.reduce((s, r) => s + r.litres, 0);
    recipients.forEach(r => { r.bouteilles = {}; });
    if (total <= 0) return;
    besoins.forEach(b => {
        const parts = recipients.map((r, i) => {
            const exact = b.aProduire * r.litres / total;
            return { i, n: Math.floor(exact), reste: exact - Math.floor(exact) };
        });
        let restant = b.aProduire - parts.reduce((s, p) => s + p.n, 0);
        [...parts].sort((x, y) => y.reste - x.reste || x.i - y.i).forEach(p => {
            if (restant > 0) { p.n++; restant--; }
        });
        parts.forEach(p => { if (p.n > 0) recipients[p.i].bouteilles[b.format.id] = p.n; });
    });
};

const majRecipientsBrassin = (brassin) => {
    brassin.recipients.forEach(r => { r.ingredients = calculerIngredientsRecipient(brassin.recette, r.litres); });
    repartirBouteillesRecipients(brassin.besoins, brassin.recipients);
};

// Postes de l'atelier pour une fournée : les cuves, puis les casseroles des plaques
const atelierPostesVides = (fournee) => ({
    numero: fournee,
    cuves: Array.from({ length: CONSTANTS.ATELIER_CUVES }, (_, i) => ({ kind: 'cuve', fournee, numero: i + 1, capacite: CONSTANTS.CUVE_MAX_L, recipient: null })),
    casseroles: CONSTANTS.ATELIER_CASSEROLES_L.map((capacite, i) => ({ kind: 'casserole', fournee, numero: i + 1, capacite, recipient: null }))
});

const productionPosteId = (poste) => `${poste.fournee}-${poste.kind}-${poste.numero}`;

const affecterPosteProduction = (poste, recipient) => {
    poste.recipient = recipient;
    if (!recipient) return;
    recipient.type = poste.kind;
    recipient.capacite = poste.capacite;
    recipient.fournee = poste.fournee;
    recipient.posteId = productionPosteId(poste);
    recipient.posteKind = poste.kind;
    recipient.posteNumero = poste.numero;
    recipient.poste = poste.kind === 'cuve' ? `Cuve ${poste.numero}` : `Casserole ${poste.capacite} L`;
};

// Place les récipients des brassins (déjà triés par échéance) sur les postes :
// premier poste libre de la première fournée qui a de la place. Une casserole va
// sur la plaque de sa taille, sinon sur une plaque assez grande, sinon dans une
// cuve libre plutôt que d'attendre la fournée suivante.
const planifierAtelier = (brassins) => {
    const fournees = [];
    const placer = (f, r) => {
        if (r.type === 'casserole') {
            const plaque = f.casseroles.find(p => !p.recipient && p.capacite === r.capacite)
                || f.casseroles.find(p => !p.recipient && p.capacite >= r.litres);
            if (plaque) return plaque;
        }
        return f.cuves.find(p => !p.recipient) || null;
    };
    brassins.forEach(b => b.recipients.forEach(r => {
        let poste = null;
        for (const f of fournees) {
            poste = placer(f, r);
            if (poste) break;
        }
        if (!poste) {
            const fournee = atelierPostesVides(fournees.length + 1);
            fournees.push(fournee);
            poste = placer(fournee, r);
        }
        affecterPosteProduction(poste, r);
    }));
    return fournees;
};

// Plan de production. Options : mode 'auto' | 'manuel', selection (Set des
// commandes retenues, null = toutes), manuel ({ `${aromeId}|${formatId}`: bt }),
// volumes (réglages des curseurs), attribution (résultat de planAttributionCommandes
// déjà calculé). Ne lit que la base, n'écrit rien.
// Besoins par arôme × format : tableau Map et accès qui crée le besoin au premier appel
const besoinsProduction = (formats) => {
    const besoins = new Map();
    const besoinDe = (arome, format) => {
        const key = stockCellKey(arome.nom, format.nom);
        if (!besoins.has(key)) {
            besoins.set(key, {
                key, arome, format, aromeNom: arome.nom, formatNom: format.nom,
                contenanceCl: productionFormatCl(format, formats),
                demande: 0, aProduire: 0, commandes: []
            });
        }
        return besoins.get(key);
    };
    return { besoins, besoinDe };
};

// Bouteilles saisies par « idArôme|idFormat » : mode manuel, ou en plus des commandes (enPlus)
const ajouterBesoinsSaisis = (besoinDe, saisie, aromes, formats, enPlus = false) => {
    Object.entries(saisie).forEach(([key, qty]) => {
        const quantite = Math.max(0, parseInt(qty, 10) || 0);
        const sep = key.indexOf('|');
        if (quantite <= 0 || sep < 0) return;
        const arome = aromes.find(a => a.id === key.slice(0, sep));
        const format = formats.find(f => f.id === key.slice(sep + 1));
        if (!arome || !format) return;
        const b = besoinDe(arome, format);
        b.demande += quantite;
        b.aProduire += quantite;
        if (enPlus) b.enPlus = quantite;
    });
};

// Mode auto : manques des commandes cochées (les autres gardent leur stock réservé).
// Renvoie la liste des commandes, par date de livraison, avec ce qu'il leur manque.
const ajouterBesoinsCommandes = (besoinDe, plan, selection) => {
    const commandes = [];
    plan.forEach(({ commande, client, lignes }) => {
        const retenue = !selection || selection.has(commande.id);
        const manquantes = lignes.filter(l => l.manque > 0);
        commandes.push({
            commande, client, retenue,
            aProduire: manquantes.reduce((s, l) => s + l.manque, 0),
            lignes: manquantes.map(l => ({ aromeNom: l.arome.nom, couleur: safeColor(l.arome.couleur), formatNom: l.format.nom, quantite: l.manque }))
        });
        if (!retenue) return;
        lignes.forEach(l => {
            const b = besoinDe(l.arome, l.format);
            b.demande += l.demande;
            if (l.manque <= 0) return;
            b.aProduire += l.manque;
            b.commandes.push({ commande, client, quantite: l.manque });
        });
    });
    const ordre = new Map(sortCommandesByDateLivraison(commandes.map(c => c.commande)).map(({ commande }, i) => [commande.id, i]));
    return commandes.sort((a, b) => ordre.get(a.commande.id) - ordre.get(b.commande.id));
};

// Un brassin par arôme : formats du plus petit au plus grand, volume arrondi au
// demi-litre supérieur, commandes couvertes par date de livraison, récipients
const brassinProduction = ([key, liste], recettes, cuvesSeules) => {
    const arome = liste[0].arome;
    liste.sort((a, b) => a.contenanceCl - b.contenanceCl);
    const litres = Math.round(liste.reduce((s, b) => s + b.aProduire * b.contenanceCl / 100, 0) * 1000) / 1000;
    const volume = ceilHalfLiter(litres);
    const parCommande = new Map();
    liste.forEach(b => b.commandes.forEach(c => {
        const e = parCommande.get(c.commande.id) || { commande: c.commande, client: c.client, lignes: [] };
        e.lignes.push({ formatNom: b.formatNom, quantite: c.quantite });
        parCommande.set(c.commande.id, e);
    }));
    const cmds = sortCommandesByDateLivraison([...parCommande.values()].map(e => e.commande))
        .map(({ commande }) => parCommande.get(commande.id));
    return {
        key, arome, aromeNom: arome.nom, couleur: safeColor(arome.couleur),
        recette: recetteAvecAcideTerroir(recettes.find(r => r.aromeId === arome.id), arome),
        besoins: liste, litres, volume,
        bouteilles: liste.reduce((s, b) => s + b.aProduire, 0),
        commandes: cmds,
        dateEcheance: cmds[0]?.commande.dateLivraison || '',
        echeance: cmds.length ? twinDaysUntil(cmds[0].commande.dateLivraison) : null,
        ...recipientsBrassin(volume, cuvesSeules?.has(key))
    };
};

// Brassins triés par échéance, puis par volume décroissant
const brassinsProduction = (besoins, recettes, cuvesSeules) => {
    const parArome = new Map();
    besoins.forEach(b => {
        if (b.aProduire <= 0) return;
        const k = normalizeName(b.aromeNom) || '?';
        if (!parArome.has(k)) parArome.set(k, []);
        parArome.get(k).push(b);
    });
    return [...parArome.entries()].map(e => brassinProduction(e, recettes, cuvesSeules))
        .sort((a, b) => (a.echeance ?? 9999) - (b.echeance ?? 9999) || b.volume - a.volume);
};

// Réglages de l'utilisateur sur le plan : litres réglés au curseur (si leur somme
// garde le volume du brassin) et récipients déplacés sur d'autres postes (si le plan
// n'a pas changé depuis et que chaque volume tient dans son poste)
const appliquerReglagesProduction = (brassins, postes, volumes, destinations) => {
    let indexPoste = 0;
    const reglages = brassins.map(b => {
        const reglage = volumes[b.key];
        const litres = Array.isArray(reglage) && reglage.length === b.recipients.length
            && roundHalfLiter(reglage.reduce((s, v) => s + v, 0)) === b.volume
            && reglage.every(v => v >= 0.5) ? reglage : b.recipients.map(r => r.litres);
        return b.recipients.map((r, i) => {
            const poste = postes.get(destinations?.[indexPoste]);
            indexPoste++;
            return { recipient: r, litres: litres[i], poste };
        });
    });
    const affectationsValides = destinations && reglages.flat().every(r => r.poste && r.litres <= r.poste.capacite);
    if (affectationsValides) postes.forEach(p => { p.recipient = null; });
    reglages.forEach(groupe => {
        if (affectationsValides || groupe.every(r => r.litres <= r.recipient.capacite)) {
            groupe.forEach(({ recipient, litres, poste }) => {
                recipient.litres = roundHalfLiter(litres);
                if (affectationsValides) affecterPosteProduction(poste, recipient);
            });
        }
    });
    brassins.forEach(majRecipientsBrassin);
};

const buildProductionPlan = ({ mode = 'auto', selection = null, manuel = {}, enPlus = {}, cuvesSeules = null, volumes = {}, affectations = null, referenceDate = new Date(), attribution = null } = {}) => {
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const { besoins, besoinDe } = besoinsProduction(formats);
    let commandes = [];
    if (mode === 'manuel') {
        ajouterBesoinsSaisis(besoinDe, manuel, aromes, formats);
    } else {
        commandes = ajouterBesoinsCommandes(besoinDe, (attribution || planAttributionCommandes(referenceDate)).plan, selection);
        ajouterBesoinsSaisis(besoinDe, enPlus, aromes, formats, true);
    }

    const brassins = brassinsProduction(besoins, DB.get('recettes') || [], cuvesSeules);
    const fournees = planifierAtelier(brassins);
    const postes = new Map(fournees.flatMap(f => [...f.cuves, ...f.casseroles]).map(p => [productionPosteId(p), p]));
    const cleAffectations = JSON.stringify(brassins.map(b => [b.key, b.volume, b.recipients.length]));
    appliquerReglagesProduction(brassins, postes, volumes, affectations?.cle === cleAffectations ? affectations.destinations : null);

    const matieres = controlerMatieresProduction(brassins);
    const retenues = commandes.filter(c => c.retenue && c.aProduire > 0);
    return {
        mode, brassins, fournees, commandes, matieres, postes, cleAffectations,
        totaux: {
            litres: brassins.reduce((s, b) => s + b.litres, 0),
            volume: brassins.reduce((s, b) => s + b.volume, 0),
            bouteilles: brassins.reduce((s, b) => s + b.bouteilles, 0),
            recipients: brassins.reduce((s, b) => s + b.recipients.length, 0),
            commandes: retenues.length
        }
    };
};

// Contrôle des matières du plan : même déduction qu'une production confirmée
// (recette × litres × pertes, bouteilles vides, bouchons + marge), simulée sur
// une copie de l'inventaire, brassin après brassin dans l'ordre des échéances.
// Renseigne brassin.manques / brassin.alertes ; renvoie les lignes par article.
const controlerMatieresProduction = (brassins) => {
    const origine = DB.get('inventaire') || [];
    const copie = JSON.parse(JSON.stringify(origine));
    const erreurs = [];
    brassins.forEach(b => {
        const produits = b.besoins.map(x => ({ format: x.format, quantite: x.aProduire }));
        const { warnings, conversionErrors } = deduireInventaireProduction(copie, b.aromeNom, produits, b.litres);
        b.manques = warnings.filter(w => w.startsWith('Stock insuffisant: ')).map(w => w.slice('Stock insuffisant: '.length));
        b.alertes = [...conversionErrors, ...warnings.filter(w => !w.startsWith('Stock insuffisant') && !w.startsWith('Recette introuvable'))];
        erreurs.push(...conversionErrors);
    });
    const lignes = origine.map((item, i) => {
        const stock = invStockProduction(item);
        const apres = invStockProduction(copie[i]);
        const besoin = arrondiInv(stock - apres);
        if (besoin <= 0) return null;
        return { item, besoin, stock, apres, manque: apres < -1e-9 };
    }).filter(Boolean).sort((a, b) => (b.manque - a.manque) || String(a.item.nom).localeCompare(String(b.item.nom), 'fr'));
    return { lignes, erreurs: [...new Set(erreurs)] };
};

// Plan de la page (mode et sélection courants), mémorisé pour les curseurs et la validation
const computeProductionPlan = () => {
    const plan = buildProductionPlan({
        mode: productionMode === 'manuel' ? 'manuel' : 'auto',
        selection: productionSelectedCommandes,
        manuel: productionManualQuantities,
        enPlus: productionBouteillesEnPlus,
        cuvesSeules: productionCuvesSeules,
        volumes: productionVolumes,
        affectations: productionAffectations
    });
    if (productionAffectations?.cle !== plan.cleAffectations) productionAffectations = null;
    productionPlannerState = plan;
    return plan;
};

// --- Rendu de la page ---

const prodFmtL = (l) => `${(Number(l) || 0).toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 3 })} L`;

const productionFormatCl = (format, formats = []) => Number(format.contenanceCl) || resolveFormatContenance(format.nom, formats);
const trierFormatsProduction = (formats) => formats.slice().sort((a, b) => productionFormatCl(a) - productionFormatCl(b));

// « liv. jeu. 30.10 » / « en retard (lun. 20.10) » ; classe d'urgence
const prodEcheanceHtml = (dateLivraison) => {
    const days = twinDaysUntil(dateLivraison);
    const cls = days === null ? '' : days < 0 ? ' is-late' : days <= 1 ? ' is-soon' : '';
    return `<span class="prod-when${cls}">${escapeHtml(stockLivraisonLabel(dateLivraison))}</span>`;
};

const prodPosteLabel = (r) => `F${r.fournee} · ${r.poste}`;
// Date du journal : horodatage (dateAdded), ou date seule pour les anciennes entrées
const prodFmtDate = (d) => (!d ? '—' : /^\d{4}-\d{2}-\d{2}$/.test(d) ? formatDate(dateOnly(d)) : formatDateTime(d));

// Mode auto : commandes qui demandent une production (case = retenue dans le plan)
const productionCommandesHtml = (plan) => {
    const aProduire = plan.commandes.filter(c => c.aProduire > 0);
    const couvertes = plan.commandes.length - aProduire.length;
    const retenues = aProduire.filter(c => c.retenue).length;
    const row = (c) => `
        <li>
            <label class="prod-cmd${c.retenue ? '' : ' is-off'}">
                <input type="checkbox" data-commande-id="${escapeHtml(c.commande.id)}" ${c.retenue ? 'checked' : ''}
                       aria-label="${escapeHtml(`Retenir la commande #${getCommandeNumero(c.commande)} dans le plan`)}">
                <span class="prod-cmd-main">
                    <span class="prod-cmd-title">#${escapeHtml(getCommandeNumero(c.commande))} · ${escapeHtml(getClientLabel(c.client))}
                        ${c.commande.statut === 'produite' ? '<span class="badge badge-produite">Produite</span>' : ''}</span>
                    <span class="prod-cmd-lines">${c.lignes.map(l => `<span><span class="aroma-tile-dot" style="background:${safeColor(l.couleur)}"></span>${escapeHtml(`${twinFmtInt(l.quantite)} × ${l.aromeNom} ${l.formatNom}`)}</span>`).join('')}</span>
                </span>
                <span class="prod-cmd-side">
                    ${prodEcheanceHtml(c.commande.dateLivraison)}
                    <span class="prod-cmd-qty">${escapeHtml(twinFmtInt(c.aProduire))} bt</span>
                </span>
            </label>
        </li>`;
    return `
        <section class="stock-section" aria-labelledby="prodCommandesTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodCommandesTitle">Commandes à couvrir</h2>
                <span class="stock-section-meta">${escapeHtml(`${retenues}/${aProduire.length} retenue(s)${couvertes ? ` · ${couvertes} couverte(s) par le stock` : ''}`)}</span>
                ${aProduire.length > 1 ? `
                <div class="stock-section-action prod-cmd-actions">
                    <button type="button" class="btn btn-sm btn-secondary" id="productionSelectAllBtn" data-click="production-select" data-value="all">Tout cocher</button>
                    <button type="button" class="btn btn-sm btn-secondary" id="productionDeselectAllBtn" data-click="production-select" data-value="none">Tout décocher</button>
                </div>` : ''}
            </div>
            ${aProduire.length === 0
                ? `<div class="commande-empty">${escapeHtml(plan.commandes.length ? 'Le stock vendable couvre toutes les commandes ouvertes.' : 'Aucune commande ouverte.')}</div>`
                : `<div class="stock-group"><ul class="prod-cmd-list" id="productionCommandeList">${aProduire.map(row).join('')}</ul></div>`}
        </section>`;
};

// Saisie de bouteilles : une ligne par arôme actif, un champ par format actif
const productionSaisieHtml = (quantites) => {
    const aromesActifs = getActive('aromes');
    const formatsActifs = trierFormatsProduction(getActive('formats'));
    if (aromesActifs.length === 0 || formatsActifs.length === 0) return '';
    return `
            <div class="stock-group prod-manual" id="productionManual">
                ${aromesActifs.map(arome => {
                    const litres = formatsActifs.reduce((total, f) => total
                        + (quantites[`${arome.id}|${f.id}`] || 0) * productionFormatCl(f) / 100, 0);
                    return `
                    <div class="prod-manual-row">
                        <span class="prod-manual-arome"><span class="aroma-tile-dot" style="background:${safeColor(arome.couleur)}"></span>${escapeHtml(arome.nom)}</span>
                        <div class="prod-manual-fields">
                            ${formatsActifs.map(format => {
                                const key = `${arome.id}|${format.id}`;
                                const val = quantites[key];
                                return `
                                  <label class="prod-manual-field">
                                    <span>${escapeHtml(format.nom)}</span>
                                    <input type="number" min="0" step="1" inputmode="numeric" placeholder="0"
                                           data-manual-key="${escapeHtml(key)}"
                                           data-format-cl="${safeNumAttr(productionFormatCl(format))}"
                                           aria-label="${escapeHtml(`${arome.nom} ${format.nom}, bouteilles`)}"
                                           value="${val ? escapeHtml(String(val)) : ''}">
                                  </label>`;
                            }).join('')}
                        </div>
                        <div class="prod-manual-field prod-manual-total">
                            <span>Total litres</span>
                            <output aria-label="${escapeHtml(`Total litres, ${arome.nom}`)}">${escapeHtml(prodFmtL(litres))}</output>
                        </div>
                    </div>`;
                }).join('')}
            </div>`;
};

const productionManualHtml = () => {
    const saisie = productionSaisieHtml(productionManualQuantities);
    if (!saisie) return `<section class="stock-section"><div class="commande-empty">Aucun arôme ou format actif.</div></section>`;
    return `
        <section class="stock-section" aria-labelledby="prodManualTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodManualTitle">Bouteilles à produire</h2>
                <span class="stock-section-meta">Pour le stock, sans lien avec les commandes</span>
                <button type="button" class="btn btn-sm btn-secondary stock-section-action" data-click="production-manual-reset">Tout remettre à zéro</button>
            </div>${saisie}
        </section>`;
};

// Mode auto : bouteilles à produire en plus des commandes (v15.7), bloc replié
const productionEnPlusResume = () => {
    const total = Object.values(productionBouteillesEnPlus).reduce((s, n) => s + n, 0);
    return total ? `${twinFmtInt(total)} bt` : '';
};
const productionEnPlusHtml = () => {
    const saisie = productionSaisieHtml(productionBouteillesEnPlus);
    if (!saisie) return '';
    return `
        <details class="prod-en-plus"${productionEnPlusOuvert ? ' open' : ''} data-toggle="production-en-plus">
            <summary class="prod-en-plus-summary"><span>Bouteilles en plus</span><span class="stock-section-meta" id="prodEnPlusResume">${escapeHtml(productionEnPlusResume())}</span></summary>${saisie}
            <div class="prod-en-plus-actions"><button type="button" class="btn btn-sm btn-secondary" data-click="production-manual-reset">Tout remettre à zéro</button></div>
        </details>`;
};

// Quantités saisies du mode affiché
const productionQuantitesSaisies = () => (productionMode === 'manuel' ? productionManualQuantities : productionBouteillesEnPlus);

const reinitialiserSaisieProduction = () => {
    if (productionMode === 'manuel') productionManualQuantities = {};
    else productionBouteillesEnPlus = {};
    productionVolumes = {};
    productionAffectations = null;
    renderProduction();
};

// Casserole d'un brassin remplacée par une cuve, ou remise (v15.7)
const basculerCasseroleProduction = (brassinKey) => {
    if (!productionCuvesSeules.delete(brassinKey)) productionCuvesSeules.add(brassinKey);
    delete productionVolumes[brassinKey];
    productionAffectations = null;
    refreshProductionResults();
    [...document.querySelectorAll('[data-click="production-casserole"]')].find(el => el.dataset.brassin === brassinKey)?.focus();
};

const productionAtelierHtml = (plan) => {
    if (plan.fournees.length === 0) return '';
    const poste = (p) => {
        const r = p.recipient;
        const b = r ? plan.brassins.find(x => x.recipients.includes(r)) : null;
        const fill = r ? Math.round(Math.min(1, r.litres / p.capacite) * 100) : 0;
        const nom = p.kind === 'cuve' ? `Cuve ${p.numero}` : `Cass. ${p.capacite} L`;
        const detail = r ? `${b?.aromeNom || ''} · ${prodFmtL(r.litres)}` : 'libre';
        return `
            <button type="button" class="dash-poste prod-poste${r ? '' : ' is-idle'}" data-click="production-poste"
                    data-poste="${productionPosteId(p)}" draggable="${!!r}" aria-pressed="false"
                    aria-label="${escapeHtml(`Fournée ${p.fournee}, ${nom}, ${detail}`)}">
                <span class="dash-vessel dash-vessel--${p.kind}" aria-hidden="true">
                    <span class="dash-vessel-fill" style="height:${fill}%;--fill:${safeColor(b?.couleur)}"></span>
                </span>
                <span class="dash-poste-name" aria-hidden="true">${escapeHtml(nom)}</span>
                <span class="dash-poste-sub" aria-hidden="true">${escapeHtml(r ? (b?.aromeNom || '') : 'Libre')}</span>
                ${r ? `<span class="dash-poste-sub prod-poste-l" aria-hidden="true">${escapeHtml(prodFmtL(r.litres))}</span>` : ''}
            </button>`;
    };
    return `
        <section class="stock-section" id="productionAtelier" aria-labelledby="prodAtelierTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodAtelierTitle">Planning de l'atelier</h2>
                <span class="stock-section-meta">${escapeHtml(`${dashPlural(plan.fournees.length, 'fournée')} · ${CONSTANTS.ATELIER_CUVES} cuves ${CONSTANTS.CUVE_MAX_L} L, casseroles ${CONSTANTS.ATELIER_CASSEROLES_L.join(' L et ')} L`)}</span>
                <button type="button" class="btn btn-sm btn-primary stock-section-action" data-click="hyg-confirmer">${hygieneProductionsOuvertes().some(p => p.date === getLocalDateISOString()) ? 'Reconfirmer' : 'Confirmer'}</button>
            </div>
            <div class="prod-fournees">
                ${plan.fournees.map(f => {
                    const postes = [...f.cuves, ...f.casseroles];
                    const litres = postes.reduce((s, p) => s + (p.recipient?.litres || 0), 0);
                    return `
                    <div class="stock-group prod-fournee">
                        <div class="stock-group-head">
                            <span class="stock-group-title">Fournée ${f.numero}<span class="stock-group-format"> · ${f.numero === 1 ? 'à lancer' : 'ensuite'}</span></span>
                            <span class="stock-group-meta">${escapeHtml(`${postes.filter(p => p.recipient).length}/${postes.length} postes · ${prodFmtL(litres)}`)}</span>
                        </div>
                        <div class="dash-postes prod-postes" role="group" aria-label="${escapeHtml(`Postes de la fournée ${f.numero}`)}">${postes.map(poste).join('')}</div>
                    </div>`;
                }).join('')}
            </div>
        </section>`;
};

// Postes proposés pour un récipient, par fournée ; un poste occupé échange son contenu
const productionPostesOptionsHtml = (b, r) => {
    const plan = productionPlannerState;
    const source = plan.postes.get(r.posteId);
    const option = (p) => {
        const id = productionPosteId(p);
        const nom = p.kind === 'cuve' ? `Cuve ${p.numero}` : `Casserole ${p.capacite} L`;
        if (p === source) return `<option value="${id}" selected>${escapeHtml(prodPosteLabel(r))}</option>`;
        const possible = litresApresDeplacement(b, source, p);
        const occupant = p.recipient && plan.brassins.find(x => x.recipients.includes(p.recipient));
        const detail = occupant ? `${possible ? 'échanger avec ' : ''}${occupant.aromeNom} ${prodFmtL(p.recipient.litres)}` : possible ? 'libre' : 'trop petite';
        return `<option value="${id}"${possible ? '' : ' disabled'}>${escapeHtml(`${nom} · ${detail}`)}</option>`;
    };
    return plan.fournees.map(f => `<optgroup label="Fournée ${f.numero}">${[...f.cuves, ...f.casseroles].map(option).join('')}</optgroup>`).join('');
};

const productionRecipientHtml = (b, r, index) => {
    const bascule = b.casseroleRemplacee && index === b.recipients.length - 1 && !b.recipients.some(x => x.posteKind === 'casserole') ? 'Remettre la casserole'
        : !b.casseroleRemplacee && b.recipients.length > 1 && r.posteKind === 'casserole' ? 'Remplacer par une cuve' : '';
    const fill = r.capacite > 0 ? Math.round((r.litres / r.capacite) * 100) : 0;
    const bouteilles = b.besoins.filter(x => r.bouteilles[x.format.id] > 0)
        .map(x => `${twinFmtInt(r.bouteilles[x.format.id])} × ${x.formatNom}`).join(' · ');
    return `
        <li class="prod-recipient" data-brassin="${escapeHtml(b.key)}" data-recipient-index="${index}">
            <div class="prod-recipient-head">
                <select class="prod-recipient-poste" data-change="production-poste-recipient" data-poste="${escapeHtml(r.posteId)}"
                    aria-label="${escapeHtml(`Poste de ${b.aromeNom}`)}">${productionPostesOptionsHtml(b, r)}</select>
                <span class="prod-recipient-litres" data-role="litres">${escapeHtml(`${prodFmtL(r.litres)} / ${r.capacite} L · ${fill} %`)}</span>
                ${b.recipients.length > 1 ? `<button type="button" class="btn btn-sm btn-secondary" data-click="production-produire" data-brassin="${escapeHtml(b.key)}" data-index="${index}"
                    aria-label="${escapeHtml(`Produire ${b.aromeNom}, ${prodPosteLabel(r)}`)}">Produite</button>` : ''}
            </div>
            <div class="prod-fill" aria-hidden="true"><span data-role="fill" style="width:${Math.min(100, fill)}%;background:${safeColor(b.couleur)}"></span></div>
            ${b.recipients.length > 1 ? `
            <div class="cuve-slider-row">
                <input type="range" class="cuve-slider" min="0.5" max="${safeNumAttr(r.capacite)}" step="0.5" value="${safeNumAttr(r.litres)}"
                       data-brassin="${escapeHtml(b.key)}" data-recipient-index="${index}"
                       aria-label="${escapeHtml(`Litres dans ${prodPosteLabel(r)}`)}">
            </div>` : ''}
            <div class="prod-recipient-bt" data-role="bouteilles">${escapeHtml(bouteilles || '—')}</div>${bascule ? `
            <button type="button" class="btn btn-sm btn-secondary prod-recipient-bascule" data-click="production-casserole" data-brassin="${escapeHtml(b.key)}">${bascule}</button>` : ''}
            ${r.ingredients.length ? `
            <ul class="ingredient-list prod-ingredients" data-role="ingredients">${prodIngredientsHtml(r.ingredients)}</ul>` : ''}
        </li>`;
};

const prodIngredientsHtml = (ingredients) => ingredients.map(ing => `
    <li><span>${escapeHtml(ing.nom)}</span><strong>${escapeHtml(invFmtPrecis(ing.quantite))} ${escapeHtml(displayUnit(ing.unite))}</strong></li>`).join('');

const productionBrassinHtml = (b) => {
    const etat = !b.recette
        ? '<span class="dash-chip is-warn">Recette manquante</span>'
        : b.manques.length
            ? `<span class="dash-chip is-danger">${escapeHtml(`Manque : ${b.manques.join(', ')}`)}</span>`
            : '<span class="dash-chip is-ok">Matières disponibles</span>';
    return `
        <article class="stock-group prod-brassin" aria-labelledby="${escapeHtml(`prodBrassin-${b.key}`)}">
            <div class="stock-group-head prod-brassin-head">
                <span class="stock-group-title" id="${escapeHtml(`prodBrassin-${b.key}`)}"><span class="aroma-tile-dot" style="background:${safeColor(b.couleur)}"></span>${escapeHtml(b.aromeNom)}</span>
                <span class="stock-group-meta">${escapeHtml(`${prodFmtL(b.litres)} · ${twinFmtInt(b.bouteilles)} bt`)}</span>
                <button type="button" class="btn btn-sm btn-primary" data-click="production-produire" data-brassin="${escapeHtml(b.key)}"
                    aria-label="${escapeHtml(`Produire tout le brassin ${b.aromeNom}`)}">${b.recipients.length > 1 ? 'Produire tout' : 'Produire'}</button>
            </div>
            <div class="prod-brassin-meta">
                <span class="prod-brassin-formats">${escapeHtml(b.besoins.map(x => `${twinFmtInt(x.aProduire)} × ${x.formatNom}${x.enPlus ? ` (dont ${twinFmtInt(x.enPlus)} en plus)` : ''}`).join(' · '))}</span>
                ${etat}
                ${b.dateEcheance ? prodEcheanceHtml(b.dateEcheance) : ''}
            </div>
            ${b.commandes.length ? `
            <div class="prod-brassin-cmds">Pour ${b.commandes.slice(0, 4).map(c => `<span>#${escapeHtml(getCommandeNumero(c.commande))} ${escapeHtml(getClientLabel(c.client))}</span>`).join(', ')}${b.commandes.length > 4 ? ` et ${b.commandes.length - 4} autre(s)` : ''}</div>` : ''}
            <ul class="prod-recipient-list">${b.recipients.map((r, i) => productionRecipientHtml(b, r, i)).join('')}</ul>
        </article>`;
};

const productionMatieresHtml = (plan) => {
    if (plan.brassins.length === 0) return '';
    const { lignes } = plan.matieres;
    const row = (l) => `
        <li class="prod-mat${l.manque ? ' is-short' : ''}">
            <span class="prod-mat-name">${escapeHtml(l.item.nom)}</span>
            <span class="prod-mat-num"><span class="prod-mat-lbl">Besoin</span>${escapeHtml(invFmtQtePrecis(l.besoin, l.item.unite))}</span>
            <span class="prod-mat-num"><span class="prod-mat-lbl">Stock</span>${escapeHtml(invFmtQte(l.stock, l.item.unite))}</span>
            <span class="prod-mat-num prod-mat-after"><span class="prod-mat-lbl">${l.manque ? 'Manque' : 'Après'}</span>${escapeHtml(invFmtQte(l.manque ? -l.apres : l.apres, l.item.unite))}</span>
        </li>`;
    return `
        <section class="stock-section" aria-labelledby="prodMatieresTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodMatieresTitle">Matières nécessaires</h2>
                <span class="stock-section-meta">${escapeHtml(`${dashPlural(lignes.length, 'article')}${lignes.some(l => l.manque) ? ` · ${lignes.filter(l => l.manque).length} en manque` : ''}`)}</span>
                <a href="#inventaire" class="btn btn-sm btn-secondary stock-section-action">Inventaire</a>
            </div>
            ${lignes.length
                ? `<div class="stock-group"><ul class="prod-mat-list">${lignes.map(row).join('')}</ul></div>`
                : '<div class="commande-empty">Aucun article de l\'inventaire n\'est concerné.</div>'}
        </section>`;
};

const productionResultsHtml = (plan) => {
    if (plan.brassins.length === 0) return '';
    return `
        ${productionAtelierHtml(plan)}
        <section class="stock-section" aria-labelledby="prodBrassinsTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodBrassinsTitle">Brassins</h2>
                <span class="stock-section-meta">${escapeHtml(`${dashPlural(plan.brassins.length, 'arôme')} · par échéance`)}</span>
            </div>
            ${plan.brassins.map(productionBrassinHtml).join('')}
        </section>
        ${productionMatieresHtml(plan)}`;
};

// --- Journal des productions (entrées PROD- de l'historique, groupées par production) ---

const getProductionsJournal = () => {
    const formats = DB.get('formats') || [];
    const groupes = new Map();
    (DB.get('history') || []).forEach(h => {
        if (!String(h.id || '').startsWith('PROD-')) return;
        const key = h.productionId || h.id;
        if (!groupes.has(key)) groupes.set(key, []);
        groupes.get(key).push(h);
    });
    return [...groupes.entries()].map(([key, entries]) => {
        const e0 = entries[0];
        const quantite = entries.reduce((s, h) => s + (Number(h.quantity) || 0), 0);
        return {
            key,
            productionId: e0.productionId || null,
            entries,
            date: entries.map(h => h.dateAdded || '').sort().pop() || e0.productionDate || '',
            aromeNom: e0.arome || '',
            numLot: e0.numLot || '',
            formats: entries.map(h => ({ format: h.format || '', quantite: Number(h.quantity) || 0, lotId: h.lotId, coutMatiereUnitaire: h.coutMatiereUnitaire })),
            quantite,
            litres: Number.isFinite(Number(e0.litres)) && e0.litres !== undefined
                ? Number(e0.litres)
                : entries.reduce((s, h) => s + calcProductionLitres(h.quantity, h.format, formats), 0),
            ingredients: Array.isArray(e0.ingredients) ? e0.ingredients : [],
            contenants: Array.isArray(e0.contenants) ? e0.contenants : null,
            commandes: Array.isArray(e0.commandes) ? e0.commandes : []
        };
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
};

// Raison qui empêche d'annuler une production ('' = annulable)
const productionAnnulationBlocage = (prod) => {
    if (!prod.productionId || !prod.contenants) {
        return 'Production enregistrée avant le journal (v13.2) ou lot saisi à la main : corrigez le lot depuis le Stock.';
    }
    const formats = DB.get('formats');
    const litres = prod.formats.reduce((total, f) => total + calcProductionLitres(f.quantite, f.format, formats), 0);
    if (prod.formats.some(f => !Number.isInteger(f.quantite) || f.quantite <= 0) ||
        !(litres > 0) || Math.abs(litres - prod.litres) > 0.001 ||
        prod.entries.some(e => !v11Equal(e.contenants, prod.contenants) || !v11Equal(e.ingredients || [], prod.ingredients))) {
        return 'Journal de production incomplet ou incohérent. Vérifiez les formats et les matières avant toute annulation.';
    }
    const lots = DB.get('lots') || [];
    const besoinParLot = new Map();
    prod.formats.forEach(f => besoinParLot.set(String(f.lotId), (besoinParLot.get(String(f.lotId)) || 0) + f.quantite));
    for (const [lotId, q] of besoinParLot) {
        const lot = lots.find(l => String(l.id) === lotId);
        if (!lot || (Number(lot.quantite) || 0) < q) {
            return `Des bouteilles du lot #${formatLotNumero(prod.numLot)} ont déjà été vendues, livrées ou sorties : annulation impossible.`;
        }
    }
    const commandes = DB.get('commandes') || [];
    const livree = prod.commandes.find(c => commandes.find(x => x.id === c.id)?.statut === 'livrée');
    if (livree) return `La commande #${livree.numero || ''} couverte par cette production est déjà livrée : annulation impossible.`;
    return '';
};

const PRODUCTION_JOURNAL_MAX = 12;

// « 1 juin », avec l'année si ce n'est pas l'année en cours
const prodJourLong = (d) => {
    const jour = /^\d{4}-\d{2}-\d{2}$/.test(d) ? dateOnly(d) : new Date(d);
    if (!d || Number.isNaN(jour.getTime())) return '—';
    const annee = jour.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
    return jour.toLocaleDateString('fr-CH', { day: 'numeric', month: 'long', ...annee });
};
const prodLotsIngredients = (p) => {
    const n = new Set(p.ingredients.filter(i => i.numLot).map(i => JSON.stringify([i.itemId || i.article, i.lotFournisseurId || i.numLot, i.fournisseur]))).size;
    if (!p.productionId) return 'saisi à la main';
    return n ? dashPlural(n, "lot d'ingrédient", "lots d'ingrédients") : 'ingrédients sans n° de lot';
};

// Fenêtre d'une production du journal, ouverte depuis sa carte sur téléphone (v15.2)
const showProductionFiche = (key) => {
    const p = getProductionsJournal().find(x => String(x.key) === String(key));
    if (!p) return;
    const arome = (DB.get('aromes') || []).find(a => normalizeName(a.nom) === normalizeName(p.aromeNom));
    const premierLot = p.formats.find(f => f.lotId)?.lotId;
    showFiche(`Production #${formatLotNumero(p.numLot)}`, {
        couleur: arome?.couleur,
        nom: p.aromeNom || '?',
        etat: prodFmtDate(p.date).replace(/(\d\d:\d\d):\d\d$/, '$1'),
        lignes: [
            ...p.formats.map(f => ['Bouteilles', escapeHtml(`${twinFmtInt(f.quantite)} × ${f.format}`)]),
            ['Volume', escapeHtml(prodFmtL(p.litres))],
            ['Ingrédients', escapeHtml(prodLotsIngredients(p).replace(/^ingrédients /, ''))],
            [p.commandes.length > 1 ? 'Commandes produites' : 'Commande produite', escapeHtml(p.commandes.map(c => `#${c.numero}`).join(', '))],
            ...p.formats.filter(f => estMontantConnu(f.coutMatiereUnitaire)).map(f => [`Coût matières ${f.format}`, escapeHtml(`${formatChfUnitaire(f.coutMatiereUnitaire)} / bt`)])
        ],
        actions: `
            ${productionAnnulationBlocage(p) ? '' : `<button type="button" class="btn btn-ghost btn-ghost-danger" data-click="production-annuler" data-id="${escapeHtml(p.productionId)}">Annuler la production</button>`}
            ${premierLot ? `<button type="button" class="btn btn-primary" data-click="show-lot-trace" data-id="${escapeHtml(premierLot)}">Tracer</button>` : ''}`
    });
};

const productionJournalHtml = () => {
    const journal = getProductionsJournal();
    const aromes = DB.get('aromes') || [];
    const visibles = journal.slice(0, PRODUCTION_JOURNAL_MAX);
    const row = (p) => {
        const arome = aromes.find(a => normalizeName(a.nom) === normalizeName(p.aromeNom));
        const details = [
            `${prodFmtL(p.litres)}`,
            prodLotsIngredients(p),
            p.commandes.length ? `${p.commandes.map(c => `#${c.numero}`).join(', ')} → produite${p.commandes.length > 1 ? 's' : ''}` : ''
        ].filter(Boolean).join(' · ');
        const couts = p.formats.filter(f => estMontantConnu(f.coutMatiereUnitaire));
        const annulable = !productionAnnulationBlocage(p);
        const premierLot = p.formats.find(f => f.lotId)?.lotId;
        const menu = annulable ? rowMenuHtml(`production ${p.aromeNom} lot ${formatLotNumero(p.numLot)}`,
            `<button type="button" class="is-danger" data-click="production-annuler" data-id="${escapeHtml(p.productionId)}">Annuler la production</button>`) : '';
        const actions = `
                    ${premierLot ? `<button type="button" class="btn btn-sm btn-secondary" data-click="show-lot-trace" data-id="${escapeHtml(premierLot)}">Tracer</button>` : ''}
                    ${menu}`;
        return `
            <li class="glisse">
                ${carteTelHtml({
        click: 'fiche-production', id: p.key, couleur: safeColor(arome?.couleur), titre: p.aromeNom || '?',
        valeur: `${twinFmtInt(p.quantite)} bt`, sous: prodJourLong(p.date), etat: `#${formatLotNumero(p.numLot)}`
    })}
                <div class="stock-lot prod-journal-row seulement-bureau">
                <div class="stock-lot-id">
                    <span class="stock-lot-num">#${escapeHtml(formatLotNumero(p.numLot))}</span>
                    <span class="stock-lot-qty">${escapeHtml(`${twinFmtInt(p.quantite)} bt`)}</span>
                </div>
                <div class="stock-lot-life">
                    <div class="stock-lot-name"><span class="aroma-tile-dot" style="background:${safeColor(arome?.couleur)}"></span>${escapeHtml(p.aromeNom || '?')}
                        <span class="stock-group-format">· ${escapeHtml(p.formats.map(f => `${twinFmtInt(f.quantite)} × ${f.format}`).join(', '))}</span></div>
                    <div class="stock-lot-dates">${escapeHtml(`${prodFmtDate(p.date)} · ${details}`)}</div>
                    ${couts.length ? `<div class="stock-lot-dates">Coût matières · ${escapeHtml(couts.map(f => `${f.format} : ${formatChfUnitaire(f.coutMatiereUnitaire)} / bt`).join(' · '))}</div>` : ''}
                </div>
                <div class="stock-lot-actions seulement-bureau">${actions}</div>
                </div>
                ${glisseActionsHtml(actions)}
            </li>`;
    };
    return `
        <section class="stock-section" aria-labelledby="prodJournalTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="prodJournalTitle">Journal des productions</h2>
                <span class="stock-section-meta">${escapeHtml(journal.length > visibles.length ? `${visibles.length} dernières sur ${journal.length}` : dashPlural(journal.length, 'production'))}</span>
                <a href="#historique" class="btn btn-sm btn-secondary stock-section-action">Tout l'historique</a>
            </div>
            ${visibles.length
                ? `<div class="stock-group"><ul class="stock-lot-list">${visibles.map(row).join('')}</ul></div>`
                : '<div class="commande-empty">Aucune production enregistrée.</div>'}
        </section>`;
};

// Onglets de la page : Commandes / Manuel (le plan) ou Journal
const productionVueJournal = () => DB.getFilter('production_vue') === 'journal';

const setProductionMode = (mode) => {
    if (mode === 'journal') {
        if (productionVueJournal()) return;
        DB.setFilter('production_vue', 'journal');
        renderProduction();
        return;
    }
    const depuisJournal = productionVueJournal();
    if (depuisJournal) DB.setFilter('production_vue', 'plan');
    const next = mode === 'manuel' ? 'manuel' : 'auto';
    if (productionMode === next) {
        if (depuisJournal) renderProduction();
        return;
    }
    productionMode = next;
    productionVolumes = {};
    productionAffectations = null;
    DB.setFilter('productionMode', next);
    renderProduction();
};

// Mode manuel : recalcule le plan et ne remplace que les
// résultats, sans reconstruire la grille de saisie (focus préservé)
const refreshProductionResults = () => {
    productionPosteSelectionne = null;
    const plan = computeProductionPlan();
    const resultsEl = document.getElementById('productionResults');
    if (resultsEl) resultsEl.innerHTML = productionResultsHtml(plan);
};

const renderProduction = () => {
    productionPosteSelectionne = null;
    if (productionMode === null) {
        productionMode = DB.getFilter('productionMode') === 'manuel' ? 'manuel' : 'auto';
    }
    const vue = productionVueJournal() ? 'journal' : productionMode;
    const segment = (value, label) => `
            <button type="button" class="segment ${vue === value ? 'active' : ''}" data-click="production-mode" data-value="${value}" aria-pressed="${vue === value}">${label}</button>`;
    const ongletsHtml = `
        <div class="segmented-filter" role="group" aria-label="Vue">${segment('auto', 'Commandes')}${segment('manuel', 'Manuel')}${segment('journal', 'Journal')}
        </div>`;
    const toolbar = pageToolbar(`
        <button type="button" class="btn btn-secondary" data-click="production-stats">Statistiques</button>
        ${vue === 'journal' ? boutonJournalModificationsStock : ''}
    `, ongletsHtml);

    if (vue === 'journal') {
        safeRender(`${toolbar}${productionJournalHtml()}`);
        return;
    }
    const plan = computeProductionPlan();
    safeRender(`
        ${toolbar}
        ${productionMode === 'manuel' ? productionManualHtml() : productionCommandesHtml(plan) + productionEnPlusHtml()}
        <div id="productionResults">${productionResultsHtml(plan)}</div>
    `);
    attacherProductionEvents();
};

const attacherProductionEvents = () => {
    const content = document.getElementById('content');
    if (content && !content.__prodEvents) {
        // Délégué une seule fois sur #content : survit aux re-rendus partiels
        content.__prodEvents = true;
        content.addEventListener('input', (e) => {
            const slider = e.target.closest?.('.cuve-slider[data-brassin]');
            if (slider) rebalanceRecipients(slider.dataset.brassin, parseInt(slider.dataset.recipientIndex, 10), parseFloat(slider.value));
        });
        content.addEventListener('change', (e) => {
            if (!e.target.matches?.('.cuve-slider')) return;
            const atelier = document.getElementById('productionAtelier');
            if (atelier) {
                productionPosteSelectionne = null;
                atelier.outerHTML = productionAtelierHtml(productionPlannerState);
                // Les postes possibles dépendent des litres réglés
                productionPlannerState.brassins.forEach(b => b.recipients.forEach(r => {
                    const liste = document.querySelector(`.prod-recipient-poste[data-poste="${r.posteId}"]`);
                    if (liste) liste.innerHTML = productionPostesOptionsHtml(b, r);
                }));
            }
        });
        content.addEventListener('dragstart', (e) => {
            const poste = e.target.closest?.('.prod-poste[draggable="true"]');
            if (!poste || !e.dataTransfer) return;
            e.dataTransfer.setData('application/x-thecol-poste', poste.dataset.poste);
            e.dataTransfer.effectAllowed = 'move';
        });
        content.addEventListener('dragover', (e) => {
            const poste = e.target.closest?.('.prod-poste');
            if (!poste || !e.dataTransfer?.types.includes('application/x-thecol-poste')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            poste.classList.add('is-drop-target');
        });
        content.addEventListener('dragleave', (e) => {
            const poste = e.target.closest?.('.prod-poste');
            if (poste && !poste.contains(e.relatedTarget)) poste.classList.remove('is-drop-target');
        });
        content.addEventListener('drop', (e) => {
            const poste = e.target.closest?.('.prod-poste');
            const origine = e.dataTransfer?.getData('application/x-thecol-poste');
            if (!poste || !origine) return;
            e.preventDefault();
            poste.classList.remove('is-drop-target');
            deplacerRecipientProduction(origine, poste.dataset.poste);
        });
        content.addEventListener('dragend', () => {
            content.querySelectorAll('.prod-poste.is-drop-target').forEach(p => p.classList.remove('is-drop-target'));
        });
    }
    document.querySelectorAll('#productionManual input[data-manual-key]').forEach(input => {
        input.addEventListener('input', (e) => {
            const key = e.target.dataset.manualKey;
            if (!key) return;
            const v = Math.max(0, parseInt(e.target.value, 10) || 0);
            const quantites = productionQuantitesSaisies();
            if (v > 0) quantites[key] = v;
            else delete quantites[key];
            const ligne = e.target.closest('.prod-manual-row');
            const litres = [...ligne.querySelectorAll('[data-manual-key]')].reduce((total, champ) => total
                + (quantites[champ.dataset.manualKey] || 0) * Number(champ.dataset.formatCl) / 100, 0);
            ligne.querySelector('output').textContent = prodFmtL(litres);
            const resume = document.getElementById('prodEnPlusResume');
            if (resume) resume.textContent = productionEnPlusResume();
            refreshProductionResults();
        });
    });
    document.querySelectorAll('#productionCommandeList input[data-commande-id]').forEach(cb => {
        cb.addEventListener('change', (e) => toggleProductionCommande(e.target.dataset.commandeId));
    });

    // Focus rendu après un re-rendu déclenché par la sélection
    if (productionFocusTarget === 'selectAll') {
        document.getElementById('productionSelectAllBtn')?.focus();
    } else if (productionFocusTarget === 'deselectAll') {
        document.getElementById('productionDeselectAllBtn')?.focus();
    } else if (productionFocusTarget) {
        [...document.querySelectorAll('#productionCommandeList input[data-commande-id]')]
            .find(c => c.dataset.commandeId === productionFocusTarget)?.focus();
    }
    productionFocusTarget = null;
};

// Litres de chaque récipient du brassin si `source` et `cible` échangent leur contenu : ce qui
// ne tient plus dans un poste plus petit passe dans les autres récipients du brassin.
// null si le déplacement est impossible.
const litresApresDeplacement = (brassin, source, cible) => {
    const a = source.recipient;
    const b = cible.recipient;
    if (b && !brassin.recipients.includes(b) && b.litres > source.capacite) return null;
    const capacites = brassin.recipients.map(r => (r === a ? cible.capacite : r === b ? source.capacite : r.capacite));
    const litres = brassin.recipients.map((r, i) => Math.min(r.litres, capacites[i]));
    let reste = brassin.recipients.reduce((s, r, i) => s + r.litres - litres[i], 0);
    litres.forEach((l, i) => {
        const ajout = Math.min(reste, capacites[i] - l);
        litres[i] += ajout;
        reste -= ajout;
    });
    return reste > 0 ? null : litres;
};

const deplacerRecipientProduction = (origine, destination, focus = null) => {
    const plan = productionPlannerState;
    const source = plan?.postes.get(origine);
    const cible = plan?.postes.get(destination);
    if (!source?.recipient || !cible || source === cible) return;
    const a = source.recipient;
    const b = cible.recipient;
    const brassinA = plan.brassins.find(x => x.recipients.includes(a));
    const litres = litresApresDeplacement(brassinA, source, cible);
    if (!litres) {
        showToast('Le volume dépasse la capacité d’un des postes.', 'warning');
        return;
    }
    affecterPosteProduction(source, b);
    affecterPosteProduction(cible, a);
    if (litres.some((l, i) => l !== brassinA.recipients[i].litres)) {
        brassinA.recipients.forEach((r, i) => { r.litres = litres[i]; });
        productionVolumes[brassinA.key] = litres;
        majRecipientsBrassin(brassinA);
    }
    productionAffectations = {
        cle: plan.cleAffectations,
        destinations: plan.brassins.flatMap(brassin => brassin.recipients.map(r => r.posteId))
    };
    productionPosteSelectionne = null;
    document.getElementById('productionResults').innerHTML = productionResultsHtml(plan);
    document.querySelector(focus || `.prod-poste[data-poste="${productionPosteId(cible)}"]`)?.focus({ preventScroll: !!focus });
};

// Liste « F1 · Cuve 2 » d'un brassin : le récipient passe sur le poste choisi (v15.7)
const choisirPosteRecipient = (origine, destination) =>
    deplacerRecipientProduction(origine, destination, `.prod-recipient-poste[data-poste="${destination}"]`);

const choisirPosteProduction = (id) => {
    if (productionPosteSelectionne && productionPosteSelectionne !== id) {
        deplacerRecipientProduction(productionPosteSelectionne, id);
        return;
    }
    productionPosteSelectionne = productionPosteSelectionne === id || !productionPlannerState?.postes.get(id)?.recipient ? null : id;
    document.querySelectorAll('.prod-poste').forEach(p => {
        p.setAttribute('aria-pressed', String(p.dataset.poste === productionPosteSelectionne));
    });
};

// Sélection des commandes : un Set explicite dès la première modification
// (les nouvelles commandes arrivent alors décochées)
const toggleProductionCommande = (id) => {
    if (!id) return;
    if (!productionSelectedCommandes) {
        productionSelectedCommandes = new Set((productionPlannerState?.commandes || []).map(c => c.commande.id));
    }
    if (productionSelectedCommandes.has(id)) productionSelectedCommandes.delete(id);
    else productionSelectedCommandes.add(id);
    productionFocusTarget = id;
    productionVolumes = {};
    renderProduction();
};

const productionSelect = (value) => {
    productionSelectedCommandes = value === 'all' ? null : new Set();
    productionFocusTarget = value === 'all' ? 'selectAll' : 'deselectAll';
    productionVolumes = {};
    renderProduction();
};

// Curseur d'un récipient : les autres récipients du brassin compensent (pas de
// 0,5 L) pour garder le volume total ; bouteilles et ingrédients suivent.
const rebalanceRecipients = (brassinKey, recipientIndex, nouvelleValeur) => {
    const brassin = productionPlannerState?.brassins.find(b => b.key === brassinKey);
    const recipients = brassin?.recipients;
    const recipient = recipients?.[recipientIndex];
    if (!recipient) return;

    const autresIndices = recipients.map((_, i) => i).filter(i => i !== recipientIndex);
    const totalAvant = roundHalfLiter(recipients.reduce((sum, r) => sum + r.litres, 0));
    const borne = (r, v) => Math.max(0.5, Math.min(r.capacite, roundHalfLiter(v)));

    if (autresIndices.length > 0) {
        recipient.litres = borne(recipient, nouvelleValeur);
        let units = Math.round((totalAvant - recipients.reduce((sum, r) => sum + r.litres, 0)) * 2);
        while (units !== 0) {
            const candidats = autresIndices.filter(i => units > 0 ? recipients[i].litres < recipients[i].capacite : recipients[i].litres > 0.5);
            if (candidats.length === 0) break;
            for (const i of candidats) {
                if (units === 0) break;
                recipients[i].litres = roundHalfLiter(recipients[i].litres + (units > 0 ? 0.5 : -0.5));
                units += units > 0 ? -1 : 1;
            }
        }
        // Les autres sont en butée : le récipient réglé absorbe le reste
        if (units !== 0) recipient.litres = borne(recipient, recipient.litres + units / 2);
    }

    majRecipientsBrassin(brassin);
    productionVolumes[brassinKey] = recipients.map(r => r.litres);
    mettreAJourRecipientsUI(brassin);
};

const mettreAJourRecipientsUI = (brassin) => {
    document.querySelectorAll('.prod-recipient[data-brassin]').forEach(li => {
        if (li.dataset.brassin !== brassin.key) return;
        const r = brassin.recipients[parseInt(li.dataset.recipientIndex, 10)];
        if (!r) return;
        const fill = r.capacite > 0 ? Math.round((r.litres / r.capacite) * 100) : 0;
        const litres = li.querySelector('[data-role="litres"]');
        if (litres) litres.textContent = `${prodFmtL(r.litres)} / ${r.capacite} L · ${fill} %`;
        const bar = li.querySelector('[data-role="fill"]');
        if (bar) bar.style.width = `${Math.min(100, fill)}%`;
        const slider = li.querySelector('.cuve-slider');
        if (slider && document.activeElement !== slider) slider.value = r.litres;
        const bt = li.querySelector('[data-role="bouteilles"]');
        if (bt) {
            bt.textContent = brassin.besoins.filter(x => r.bouteilles[x.format.id] > 0)
                .map(x => `${twinFmtInt(r.bouteilles[x.format.id])} × ${x.formatNom}`).join(' · ') || '—';
        }
        const ing = li.querySelector('[data-role="ingredients"]');
        if (ing) ing.innerHTML = prodIngredientsHtml(r.ingredients);
    });
};

const normalizeName = (value) => {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]/g, '');
};

const NOM_ACIDE_CITRIQUE = 'Acide citrique';
const NOM_ACIDE_TERROIR = 'Acide citrique terroir';
const estAcideCitrique = (nom) => ['acidecitrique', 'acidecitriqueclassique', 'acidecitriqueterroir'].includes(normalizeName(nom));

const recetteAvecAcideTerroir = (recette, arome) => {
    if (!recette || !arome?.terroirFribourg || !Array.isArray(recette.ingredients)) return recette || null;
    return {
        ...recette,
        ingredients: recette.ingredients.map(ing => estAcideCitrique(ing.nom) ? { ...ing, nom: NOM_ACIDE_TERROIR } : ing)
    };
};

// Noms du classeur « Inventaire comptable » (v15.4) qui désignent un article attendu par
// l'app : « Bouteilles 50cl », « Bouchon petit » (25 cl), « Bouchon grand » (50 cl et 1 L),
// « Acide citrique classique »
const cleArticleInventaire = (nom) => {
    const n = normalizeName(nom);
    if (n === 'acidecitriqueclassique') return 'acidecitrique';
    if (/^bouchons?petits?$/.test(n)) return 'bouchons25cl';
    if (/^bouchons?grands?$/.test(n)) return 'bouchons50cl100cl';
    const bouteille = /^bouteilles?(?:vides?)?(\d+)(cl|l)$/.exec(n);
    if (bouteille) return `bouteilles${Number(bouteille[1]) * (bouteille[2] === 'l' ? 100 : 1)}cl`;
    return n;
};

// Même nom d'abord, sinon un nom équivalent
const findInventaireItemByName = (items, nom) => {
    const target = normalizeName(nom);
    const cle = cleArticleInventaire(nom);
    return items.find(i => normalizeName(i.nom) === target) || items.find(i => cleArticleInventaire(i.nom) === cle) || null;
};

// Reconnaît « eau » comme mot entier (Eau, Eau minérale…), pas « Sureau » ou « Poireau »
const isWaterIngredient = (nom) => {
    const normalized = String(nom || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '');
    return /(^|[^a-z0-9])eaux?($|[^a-z0-9])/.test(normalized);
};

const getBottleInventoryItem = (items, format) => {
    if (!format) return null;

    const cl = format.contenanceCl || 0;

    const normalizedInvItems = items.map(item => ({
        item,
        normalized: normalizeName(item.nom)
    }));

    const exactMatch = normalizedInvItems.find(({ normalized }) => {
        const hasNom = format.nom && normalizeName(`Bouteilles vides ${format.nom}`) === normalized;
        const hasCl = cl > 0 && normalizeName(`Bouteilles vides ${cl}cl`) === normalized;
        const hasL = cl > 0 && cl % 100 === 0 && normalizeName(`Bouteilles vides ${cl / 100}L`) === normalized;
        return hasNom || hasCl || hasL;
    });
    if (exactMatch) return exactMatch.item;
    const equivalent = cl > 0 && items.find(i => cleArticleInventaire(i.nom) === `bouteilles${cl}cl`);
    if (equivalent) return equivalent;

    const looseMatch = normalizedInvItems.find(({ normalized }) => {
        // « Bouteille 50cl vendable » est une bouteille pleine
        if (!normalized.includes('bouteille') || normalized.includes('vendable')) return false;
        const numericPart = parseFloat(normalized.replace(/[^0-9.]/g, ''));
        if (!isNaN(numericPart) && numericPart > 0) {
            const inMl = numericPart < 10 ? numericPart * 1000 : numericPart < 100 ? numericPart * 10 : numericPart;
            return Math.abs(inMl - cl * 10) < 1;
        }
        return false;
    });
    if (looseMatch) return looseMatch.item;

    return null;
};

// --- Validation d'une production ---

// Lot qui recevra la production : celui de l'arôme produit aujourd'hui, sinon un nouveau numéro
const productionLotPrevu = (aromeNom, lots = DB.get('lots') || [], history = DB.get('history') || []) => {
    const dateProduction = getLocalDateISOString();
    const bloque = lotBloquePourProduction(lots, aromeNom, dateProduction);
    const existant = bloque || lots.find(l => l.arome === aromeNom && l.dateProduction === dateProduction);
    return {
        dateProduction,
        ...calculateDates(dateProduction),
        numLot: existant ? (existant.numLot || existant.id)
            : hygieneLotReserve(aromeNom, dateProduction, lots, history) || nextLotNumero(lots, history),
        existant: !!existant,
        bloque: !!bloque
    };
};

// Commandes en attente que la production saisie rendrait entièrement couvertes
// (règle d'attribution rejouée avec les lots qu'elle créerait) et qui ne
// l'étaient pas avant : candidates au statut « produite ».
const commandesPretesApresProduction = (aromeNom, producedByFormat) => {
    if (producedByFormat.length === 0) return [];
    const now = new Date();
    const lots = DB.get('lots') || [];
    const prevu = productionLotPrevu(aromeNom, lots);
    if (prevu.bloque) return [];
    const simules = lots.map(l => ({ ...l }));
    for (const { format, quantite } of producedByFormat) {
        const lot = simules.find(l => l.arome === aromeNom && l.format === format.nom && l.dateProduction === prevu.dateProduction);
        if (lot) lot.quantite = Number(lot.quantite) + quantite;
        else simules.push({
            id: `__sim-${format.id}`, numLot: prevu.numLot, arome: aromeNom, format: format.nom, quantite,
            dateProduction: prevu.dateProduction, dlv: prevu.dlv, dlc: prevu.dlc
        });
    }
    const avant = planAttributionCommandes(now).plan;
    const pretes = [];
    planAttributionCommandes(now, { lots: simules }).plan.forEach(({ commande, client, lignes }) => {
        if (commande.statut !== 'en_attente' || lignes.length === 0 || lignes.some(l => l.manque > 0)) return;
        if (!avant.get(commande.id)?.lignes.some(l => l.manque > 0)) return;
        pretes.push({ commande, client });
    });
    return pretes;
};

// Bouteilles saisies dans la fenêtre de production
const productionSaisie = (form) => {
    const formats = DB.get('formats') || [];
    const producedByFormat = [];
    form?.querySelectorAll('input[data-format-id]').forEach(input => {
        const format = formats.find(f => f.id === input.dataset.formatId);
        const quantite = Math.max(0, parseInt(input.value, 10) || 0);
        if (format && quantite > 0) producedByFormat.push({ format, quantite });
    });
    return {
        producedByFormat,
        totalBouteilles: producedByFormat.reduce((s, p) => s + p.quantite, 0),
        litresProduit: producedByFormat.reduce((s, p) => s + productionFormatCl(p.format, formats) * p.quantite / 100, 0)
    };
};

const showProductionModal = (brassinKey, recipientIndex = null) => {
    const b = productionPlannerState?.brassins.find(x => x.key === brassinKey);
    const recipients = b ? (recipientIndex === null ? b.recipients : [b.recipients[recipientIndex]].filter(Boolean)) : [];
    if (!b || recipients.length === 0) {
        showToast('Plan de production introuvable, rechargez la page', 'error');
        return;
    }
    const prefill = {};
    recipients.forEach(r => Object.entries(r.bouteilles || {}).forEach(([fid, n]) => { prefill[fid] = (prefill[fid] || 0) + n; }));
    const formats = trierFormatsProduction((DB.get('formats') || []).filter(f => f.actif !== false || prefill[f.id] > 0));
    const volume = recipients.reduce((s, r) => s + r.litres, 0);
    const capacite = recipients.reduce((s, r) => s + r.capacite, 0);
    const ingredients = calculerIngredientsRecipient(b.recette, volume);
    const lot = productionLotPrevu(b.aromeNom);
    if (lot.bloque) {
        showToast(`Production impossible. Le lot #${formatLotNumero(lot.numLot)} est bloqué.`, 'error');
        return;
    }

    modal.show(`Production · ${b.aromeNom}`, `
        <form id="productionForm" data-arome="${escapeHtml(b.aromeNom)}" data-brassin="${escapeHtml(b.key)}" data-capacite="${safeNumAttr(capacite)}" data-no-submit>
            <div class="workflow-summary">
                <div><span>Postes</span><strong>${escapeHtml([...new Set(recipients.map(r => r.fournee))]
                    .map(f => `F${f} · ${recipients.filter(r => r.fournee === f).map(r => r.poste).join(', ')}`).join(' ; '))}</strong></div>
                <div><span>Volume prévu</span><strong>${escapeHtml(`${prodFmtL(volume)} / ${capacite} L`)}</strong></div>
                <div><span>Lot</span><strong>#${escapeHtml(formatLotNumero(lot.numLot))}${lot.existant ? ' (complété)' : ''}</strong></div>
                <div><span>DLV · DLC</span><strong>${escapeHtml(lot.dlv ? `${formatDate(lot.dlv)} · ${formatDate(lot.dlc)}` : '—')}</strong></div>
            </div>
            <div class="prod-modal-grid">
                <div>
                    <h4 class="prod-modal-h">Bouteilles remplies</h4>
                    <div class="prod-modal-formats">
                        ${formats.length ? formats.map(f => `
                            <label class="prod-manual-field">
                                <span>${escapeHtml(f.nom)}</span>
                                <input type="number" min="0" step="1" inputmode="numeric" data-format-id="${escapeHtml(String(f.id))}" value="${prefill[f.id] || 0}">
                            </label>`).join('') : '<p class="text-muted">Aucun format actif</p>'}
                    </div>
                    <p class="prod-modal-total" id="prodModalTotal" aria-live="polite"></p>
                </div>
                <div>
                    <h4 class="prod-modal-h">À peser pour ${escapeHtml(prodFmtL(volume))}</h4>
                    ${ingredients.length
                        ? `<ul class="ingredient-list">${prodIngredientsHtml(ingredients)}</ul>`
                        : '<p class="text-muted">Aucune recette pour cet arôme : rien ne sera déduit en ingrédients.</p>'}
                </div>
            </div>
            <h4 class="prod-modal-h">Déduit de l'inventaire</h4>
            <div id="prodModalMatieres"></div>
            <h4 class="prod-modal-h">Commandes prêtes après cette production</h4>
            <div id="prodModalCommandes"></div>
        </form>
    `, `
        <button type="button" class="btn btn-secondary" data-click="close-modal">Annuler</button>
        <button type="button" class="btn btn-primary" data-click="production-valider" id="prodModalConfirm">Confirmer la production</button>
    `, 'large');

    const form = document.getElementById('productionForm');
    form?.addEventListener('input', (e) => {
        if (e.target.matches?.('input[data-format-id]')) majProductionModal();
    });
    majProductionModal();
};

// Total, déduction d'inventaire et commandes prêtes, recalculés à chaque saisie
const majProductionModal = () => {
    const form = document.getElementById('productionForm');
    if (!form) return;
    const aromeNom = form.dataset.arome;
    const capacite = Number(form.dataset.capacite) || 0;
    const s = productionSaisie(form);

    const total = document.getElementById('prodModalTotal');
    if (total) {
        total.textContent = s.totalBouteilles
            ? `${twinFmtInt(s.totalBouteilles)} bt = ${prodFmtL(s.litresProduit)}${s.litresProduit > capacite + 1e-9 ? ` : plus que la capacité des récipients (${capacite} L)` : ''}`
            : '';
        total.classList.toggle('is-danger', s.litresProduit > capacite + 1e-9);
    }

    const matEl = document.getElementById('prodModalMatieres');
    if (matEl) {
        const inventaire = DB.get('inventaire') || [];
        const copie = JSON.parse(JSON.stringify(inventaire));
        const { warnings, conversionErrors, ingredients, contenants, couts } = deduireInventaireProduction(copie, aromeNom, s.producedByFormat, s.litresProduit, { plancher: true });
        form.matieresPrevues = { ingredients, contenants, warnings };
        const parArticle = new Map();
        [...ingredients, ...contenants].forEach(l => {
            const e = parArticle.get(l.article) || { article: l.article, itemId: l.itemId, unite: l.unite, quantite: 0, manque: 0, lots: [] };
            if (l.horsStock) e.manque = arrondiInv(e.manque + l.quantite);
            else e.quantite = arrondiInv(e.quantite + l.quantite);
            if (l.numLot) e.lots.push([l.numLot, l.fournisseur, l.dateLimite ? formatDate(l.dateLimite) : ''].filter(Boolean).join(' · '));
            parArticle.set(l.article, e);
        });
        const lignes = [...parArticle.values()].map(e => {
            const apres = invStockProduction(copie.find(c => c.id === e.itemId));
            const item = inventaire.find(i => i.id === e.itemId);
            return `
                <li class="prod-mat${e.manque > 0 ? ' is-short' : ''}">
                    <span class="prod-mat-name">${escapeHtml(e.article)}${e.lots.length ? `<small> · lot${e.lots.length > 1 ? 's' : ''} ${escapeHtml([...new Set(e.lots)].join(', '))}</small>` : ''}</span>
                    <span class="prod-mat-num"><span class="prod-mat-lbl">Déduit</span>${escapeHtml(invFmtQtePrecis(e.quantite, item?.unite || e.unite))}</span>
                    <span class="prod-mat-num prod-mat-after"><span class="prod-mat-lbl">${e.manque > 0 ? 'Manque' : 'Reste'}</span>${escapeHtml(invFmtQte(e.manque > 0 ? e.manque : apres, item?.unite || e.unite))}</span>
                </li>`;
        }).join('');
        const notes = [...conversionErrors, ...warnings.filter(w => !w.startsWith('Stock insuffisant'))];
        // Coût affiché seulement pour les formats dont tous les prix sont connus
        const coutsHtml = s.producedByFormat.map(({ format }) => {
            const cout = couts.get(format.id).unitaire;
            return estMontantConnu(cout) ? `<li>${escapeHtml(format.nom)} · <strong>${escapeHtml(formatChfUnitaire(cout))} / bt</strong></li>` : '';
        }).join('');
        matEl.innerHTML = `
            ${lignes ? `<ul class="prod-mat-list prod-mat-list--compact">${lignes}</ul>` : '<p class="text-muted">Rien à déduire.</p>'}
            ${notes.length ? `<ul class="prod-modal-notes">${notes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
            ${coutsHtml ? `<h4 class="prod-modal-h">Coût matières par bouteille</h4>
                <ul class="ingredient-list">${coutsHtml}</ul>` : ''}`;
    }

    const cmdEl = document.getElementById('prodModalCommandes');
    if (cmdEl) {
        const avant = new Map([...cmdEl.querySelectorAll('input[data-commande-id]')].map(i => [i.dataset.commandeId, i.checked]));
        const pretes = commandesPretesApresProduction(aromeNom, s.producedByFormat);
        cmdEl.innerHTML = pretes.length
            ? `<ul class="prod-modal-cmds">${pretes.map(({ commande, client }) => `
                <li><label class="prod-modal-cmd">
                    <input type="checkbox" data-commande-id="${escapeHtml(commande.id)}" ${avant.get(commande.id) === false ? '' : 'checked'}>
                    <span>#${escapeHtml(getCommandeNumero(commande))} · ${escapeHtml(getClientLabel(client))}</span>
                    ${prodEcheanceHtml(commande.dateLivraison)}
                </label></li>`).join('')}</ul>`
            : '<p class="text-muted">Aucune commande en attente ne devient entièrement couverte.</p>';
    }
};

// Déduction d'un ingrédient de la recette (modifie l'article de « inventaire » et
// l'état de la production : avertissements, lots écartés, lignes d'ingrédients,
// éléments sans prix, erreurs d'unités et coût du liquide). L'eau n'est pas déduite.
const deduireIngredientProduction = (etat, inventaire, ing, litresProduit, plancher) => {
    const { warnings, alertesLots, ingredients, manquantsLiquide, conversionErrors } = etat;
    const eau = isWaterIngredient(ing.nom);
    const ingQty = parseFloat(ing.quantite);
    if (!estMontantConnu(ingQty)) {
        manquantsLiquide.add(ing.nom);
        if (!eau) warnings.push(`Quantité de recette invalide pour ${ing.nom}`);
        return;
    }
    if (ingQty === 0) return;
    const besoinMajore = ingQty * litresProduit * CONSTANTS.PRODUCTION_LOSS;
    const item = findInventaireItemByName(inventaire, ing.nom);
    if (eau) {
        const prix = prixAchatDansUnite(item, ing.unite);
        if (estMontantConnu(prix)) etat.coutLiquide += besoinMajore * prix;
        else manquantsLiquide.add(ing.nom);
        return;
    }
    if (!item) {
        manquantsLiquide.add(ing.nom);
        warnings.push(`Ingrédient absent: ${ing.nom}`);
        return;
    }
    const ingUnit = displayUnit(ing.unite);
    const invUnit = displayUnit(item.unite);
    if (!areUnitsCompatible(ingUnit, invUnit)) {
        manquantsLiquide.add(ing.nom);
        conversionErrors.push(`Unité incompatible pour ${ing.nom} (recette: ${ingUnit}, inventaire: ${invUnit})`);
        return;
    }
    const converted = ingUnit !== invUnit ? convertQuantity(besoinMajore, ingUnit, invUnit) : besoinMajore;
    if (converted === null) {
        manquantsLiquide.add(ing.nom);
        conversionErrors.push(`Conversion impossible pour ${ing.nom}`);
        return;
    }
    const requis = arrondiInv(converted);
    for (const lot of invLotsEcartes(item)) {
        const origine = [item.nom, `lot ${lot.numLot}`, lot.fournisseur, invMotifEcart(lot)].filter(Boolean).join(' · ');
        alertesLots.add(`${origine}. Lot écarté de la production.`);
    }
    if (invStockProduction(item) < requis) warnings.push(`Stock insuffisant: ${item.nom}`);
    const dispo = arrondiInv(Math.max(0, Math.min(Number(item.quantite) || 0, requis)));
    const allocations = isLotSuiviArticle(item)
        ? consommerLotsIngredient(item, requis)
        : plancher && dispo < requis
            ? [dispo > 0 ? { numLot: '', fournisseur: '', quantite: dispo } : null,
                { numLot: '', fournisseur: '', quantite: arrondiInv(requis - dispo), horsStock: true }].filter(Boolean)
            : [{ numLot: '', fournisseur: '', quantite: requis }];
    allocations.forEach(a => {
        const prix = a.numLot ? a.prixUnitaire : prixAchatDansUnite(item, invUnit);
        if (estMontantConnu(prix)) etat.coutLiquide += a.quantite * prix;
        else if (a.quantite > 0) manquantsLiquide.add(item.nom);
        ingredients.push({ itemId: item.id, article: item.nom, unite: invUnit, ...a, ...(estMontantConnu(prix) ? { prixUnitaire: prix } : {}) });
    });
    const deduit = allocations.reduce((s, a) => s + (plancher && a.horsStock ? 0 : a.quantite), 0);
    item.quantite = arrondiInv((Number(item.quantite) || 0) - deduit);
    if (plancher && item.quantite < 0) item.quantite = 0;
};

// Bouteilles vides et bouchons (par taille : 25cl / 50-100cl, avec la marge), puis le
// coût matières d'une bouteille de chaque format. Renvoie les coûts par format.
const deduireEmballagesProduction = (etat, inventaire, producedByFormat, litresProduit, plancher) => {
    const { warnings, contenants, manquantsLiquide, coutLiquide } = etat;
    const deduireContenant = (item, quantite) => {
        if ((item.quantite || 0) < quantite) warnings.push(`Stock insuffisant: ${item.nom}`);
        const stock = Number(item.quantite) || 0;
        const deduit = plancher ? Math.max(0, Math.min(stock, quantite)) : quantite;
        const ligne = { itemId: item.id, article: item.nom, unite: displayUnit(item.unite) };
        if (deduit > 0) contenants.push({ ...ligne, quantite: deduit });
        if (deduit < quantite) contenants.push({ ...ligne, quantite: arrondiInv(quantite - deduit), horsStock: true });
        item.quantite = plancher ? Math.max(0, arrondiInv(stock - deduit)) : stock - deduit;
    };

    let btPetitBouchon = 0, btGrandBouchon = 0;
    producedByFormat.forEach(({ format, quantite }) => {
        if ((format.contenanceCl || 0) < 50) btPetitBouchon += quantite;
        else btGrandBouchon += quantite;
    });

    const bouchonsPetitsNecessaires = Math.ceil(btPetitBouchon * CONSTANTS.BOUCHON_MARGIN);
    const bouchonsGrandsNecessaires = Math.ceil(btGrandBouchon * CONSTANTS.BOUCHON_MARGIN);
    const nomPetit = 'Bouchon petit';
    const nomGrand = 'Bouchon grand';
    const bouchonPetitItem = findInventaireItemByName(inventaire, nomPetit);
    const bouchonGrandItem = findInventaireItemByName(inventaire, nomGrand);
    const couts = new Map();

    producedByFormat.forEach(({ format, quantite }) => {
        const bottleItem = getBottleInventoryItem(inventaire, format);
        if (!bottleItem) warnings.push(`Bouteilles vides absentes pour ${format.nom}`);
        else deduireContenant(bottleItem, quantite);

        const petit = (format.contenanceCl || 0) < 50;
        const litres = Number(format.contenanceCl) / 100;
        const manquants = new Set(manquantsLiquide);
        let unitaire = litresProduit > 0 ? coutLiquide * litres / litresProduit : 0;
        if (!(litres > 0) || !(litresProduit > 0)) manquants.add(`contenance ${format.nom}`);
        const emballages = [
            { item: bottleItem, nom: `Bouteilles vides ${format.nom}`, parBouteille: 1 },
            { item: petit ? bouchonPetitItem : bouchonGrandItem, nom: petit ? nomPetit : nomGrand,
                parBouteille: petit ? bouchonsPetitsNecessaires / btPetitBouchon : bouchonsGrandsNecessaires / btGrandBouchon }
        ];
        emballages.forEach(({ item, nom, parBouteille }) => {
            const prix = prixAchatDansUnite(item, 'pcs');
            if (estMontantConnu(prix)) unitaire += prix * parBouteille;
            else manquants.add(nom);
        });
        couts.set(format.id, { unitaire: manquants.size || !estMontantConnu(unitaire) ? null : unitaire, manquants });
    });

    if (bouchonsPetitsNecessaires > 0) {
        if (bouchonPetitItem) deduireContenant(bouchonPetitItem, bouchonsPetitsNecessaires);
        else warnings.push('Bouchon petit absent de l\'inventaire');
    }
    if (bouchonsGrandsNecessaires > 0) {
        if (bouchonGrandItem) deduireContenant(bouchonGrandItem, bouchonsGrandsNecessaires);
        else warnings.push('Bouchon grand absent de l\'inventaire');
    }
    return couts;
};

// Déductions d'inventaire d'une production (ingrédients de la recette, bouteilles
// vides, bouchons) appliquées au tableau `inventaire` fourni. N'écrit rien en base.
// `ingredients` : lots d'ingrédients consommés, dans l'ordre d'utilisation
// ({ itemId, article, unite, numLot, fournisseur, quantite } ; numLot '' = sans n° de lot).
// `contenants` : bouteilles vides et bouchons déduits ({ itemId, article, unite, quantite, horsStock? }),
// pour pouvoir annuler la production à l'identique.
// plancher (production réelle et ses contrôles) : aucun article ne descend sous
// zéro ; la part au-delà du stock est tracée horsStock et n'est pas rendue à l'annulation.
// Les simulations (manques, prévisions) gardent le stock négatif pour mesurer le manque.
const deduireInventaireProduction = (inventaire, aromeNom, producedByFormat, litresProduit, { plancher = false } = {}) => {
    const aromes = DB.get('aromes') || [];
    const recettes = DB.get('recettes') || [];
    const arome = aromes.find(a => a.nom === aromeNom);
    const recette = recetteAvecAcideTerroir(recettes.find(r => r.aromeId === arome?.id), arome);
    const etat = {
        warnings: [],
        alertesLots: new Set(),
        ingredients: [],
        contenants: [],
        manquantsLiquide: new Set(),
        coutLiquide: 0,
        // Erreurs de conversion incompatibles : bloquantes, distinctes des
        // avertissements métier (stock / ingrédient manquant). Une incohérence
        // d'unités ne peut jamais être confirmée par l'utilisateur.
        conversionErrors: []
    };

    if (recette && Array.isArray(recette.ingredients)) {
        recette.ingredients.forEach(ing => deduireIngredientProduction(etat, inventaire, ing, litresProduit, plancher));
    } else {
        etat.manquantsLiquide.add(`recette ${aromeNom}`);
        etat.warnings.push(`Recette introuvable pour ${aromeNom}`);
    }
    const couts = deduireEmballagesProduction(etat, inventaire, producedByFormat, litresProduit, plancher);

    const { warnings, conversionErrors, ingredients, contenants, alertesLots } = etat;
    warnings.push(...alertesLots);
    return { warnings, conversionErrors, ingredients, contenants, couts, alertesLots };
};

// Annule une production pour incohérence d'unités (premier élément + nombre restant)
const annulerProductionUnites = (conversionErrors) => {
    const first = conversionErrors[0];
    const remaining = conversionErrors.length - 1;
    showToast(
        `Production annulée : ${first}${remaining > 0 ? ` (+${remaining} autre${remaining > 1 ? 's' : ''})` : ''}. Corrigez les unités de la recette.`,
        'error'
    );
    return false;
};

// Enregistre une production : lots (un n° par arôme et par jour), entrées PROD-
// de l'historique (lots d'ingrédients, contenants, commandes couvertes),
// déduction d'inventaire, et passage « produite » des commandes cochées.
// Seules les commandes cochées encore en attente passent « produite »
const marquerCommandesProduites = (commandes, commandeIds) => {
    const marquees = [];
    commandes.forEach(c => {
        if (!commandeIds.includes(c.id) || c.statut !== 'en_attente') return;
        c.statut = 'produite';
        marquees.push({ id: c.id, numero: getCommandeNumero(c) });
    });
    return marquees;
};

// Lot du jour d'un arôme × format : celui de la même date de production, sinon un
// nouveau lot vide ajouté à « lots » avec le numéro et les dates de la production
const lotDuJourProduction = (lots, { aromeNom, format, dateProduction, dlv, dlc, numLot }) => {
    const lot = lots.find(l => l.arome === aromeNom && l.format === format.nom && l.dateProduction === dateProduction);
    if (lot) {
        if (!lot.numLot) lot.numLot = numLot;
        return lot;
    }
    const nouveau = { id: generateId(), numLot, arome: aromeNom, format: format.nom, quantite: 0, dateProduction, dlv, dlc };
    lots.push(nouveau);
    return nouveau;
};

// Première commande marquée « produite » que le stock (lots après production) ne
// couvre pas entièrement, ou undefined
const commandeNonCouverte = (marquees, lots) => {
    const { plan } = planAttributionCommandes(new Date(), { lots });
    return marquees.find(({ id }) => {
        const p = plan.get(id);
        return !p || !p.lignes.length || p.lignes.length !== getItems(p.commande).filter(i => !i.enPlus).length
            || p.lignes.some(l => l.manque > 0);
    });
};

const finaliserProductionFormats = async (aromeNom, producedByFormat, litresProduit, { commandeIds = [], matieresPrevues = null } = {}) => {
    // Contrôle sur une copie, avant toute persistance : une incohérence d'unités
    // annule, les avertissements (stock, ingrédient manquant) se confirment.
    const session = _appSessionGen;
    const prevu = productionLotPrevu(aromeNom);
    if (prevu.bloque) {
        showToast(`Production impossible. Le lot #${formatLotNumero(prevu.numLot)} est bloqué.`, 'error');
        return false;
    }
    const controle = deduireInventaireProduction(
        JSON.parse(JSON.stringify(DB.get('inventaire') || [])), aromeNom, producedByFormat, litresProduit, { plancher: true });
    if (controle.conversionErrors.length > 0) return annulerProductionUnites(controle.conversionErrors);

    if (matieresPrevues && !v11Equal(matieresPrevues, {
        ingredients: controle.ingredients, contenants: controle.contenants, warnings: controle.warnings
    })) {
        majProductionModal();
        showToast('Les matières ont changé. Vérifiez les lots et les quantités actualisés avant de confirmer.', 'warning');
        return false;
    }
    const aConfirmer = controle.warnings.filter(w => !controle.alertesLots.has(w));
    if (aConfirmer.length > 0) {
        const ok = await confirmDialog(
            `${aConfirmer.join(' · ')}. Confirmer quand même la production ?`,
            { danger: true, confirmLabel: 'Confirmer quand même', title: 'Inventaire à vérifier' }
        );
        if (!ok || session !== _appSessionGen) return false;
    }

    // Relecture APRÈS la confirmation : pendant la boîte, un autre appareil a pu
    // modifier l'inventaire, les lots, l'historique ou les commandes. DB.set
    // réécrit la table entière : des tableaux lus avant l'attente effaceraient
    // ces changements sans qu'aucun conflit ne soit détecté.
    const inventaire = (DB.get('inventaire') || []).map(item => ({ ...item, ...(Array.isArray(item.lots) ? { lots: item.lots.map(l => ({ ...l })) } : {}) }));
    const { warnings, conversionErrors, ingredients, contenants, couts } = deduireInventaireProduction(inventaire, aromeNom, producedByFormat, litresProduit, { plancher: true });
    if (conversionErrors.length > 0) return annulerProductionUnites(conversionErrors);
    if (!v11Equal(controle.ingredients, ingredients) || !v11Equal(controle.contenants, contenants) || !v11Equal(controle.warnings, warnings)) {
        showToast('Les matières ou les lots disponibles ont changé. Vérifiez la production avant de confirmer.', 'warning');
        return false;
    }
    const lots = DB.get('lots') || [];
    const history = DB.get('history') || [];
    const commandes = DB.get('commandes') || [];

    const marquees = marquerCommandesProduites(commandes, commandeIds);

    // Traçabilité : chaque entrée PROD- de cette production porte les lots
    // d'ingrédients utilisés et les contenants (quantités pour toute la
    // production, tous formats), le volume et les commandes couvertes
    const productionId = generateId();
    const tracesProduction = {
        productionId,
        litres: Math.round(litresProduit * 1000) / 1000,
        contenants,
        ...(ingredients.length ? { ingredients } : {}),
        ...(marquees.length ? { commandes: marquees } : {})
    };

    const { dateProduction, dlv, dlc, numLot, bloque } = productionLotPrevu(aromeNom, lots, history);
    if (bloque) {
        showToast(`Production annulée. Le lot #${formatLotNumero(numLot)} est bloqué.`, 'error');
        return false;
    }
    producedByFormat.forEach(({ format, quantite }) => {
        const cout = couts.get(format.id).unitaire;
        const lot = lotDuJourProduction(lots, { aromeNom, format, dateProduction, dlv, dlc, numLot });
        ajouterBouteillesAuLot(lot, quantite, cout);
        history.unshift(buildLotHistoryEntry('PROD', lot, quantite, {
            ...tracesProduction, ...(estMontantConnu(cout) ? { coutMatiereUnitaire: cout } : {})
        }));
    });

    if (marquees.length) {
        const incomplete = commandeNonCouverte(marquees, lots);
        if (incomplete) {
            showToast(`Production non enregistrée. Le stock ne couvre plus la commande #${incomplete.numero}. Vérifiez les commandes cochées.`, 'warning');
            return false;
        }
    }
    if (!DB.setMany({ inventaire, lots, history, ...(marquees.length ? { commandes } : {}) }, 'production')) return false;
    return { warnings, numLot, commandes: marquees };
};

const validerProduction = async (event) => {
    const form = document.getElementById('productionForm');
    if (!form) {
        showToast('Données de production introuvables', 'error');
        return;
    }
    // Tout est lu avant l'éventuelle confirmation, qui remplace le contenu de la fenêtre
    const aromeNom = form.dataset.arome;
    const brassinKey = form.dataset.brassin;
    const { producedByFormat, totalBouteilles, litresProduit } = productionSaisie(form);
    const commandeIds = [...form.querySelectorAll('#prodModalCommandes input[data-commande-id]:checked')].map(i => i.dataset.commandeId);
    const besoinsPlan = productionPlannerState?.brassins.find(b => b.key === brassinKey)?.besoins || [];
    if (producedByFormat.length === 0) {
        showToast('Veuillez saisir au moins une quantité produite', 'warning');
        return;
    }

    const reenable = disableSaveBtn(event);
    try {
        const result = await finaliserProductionFormats(aromeNom, producedByFormat, litresProduit, { commandeIds, matieresPrevues: form.matieresPrevues });
        if (!result) return;

        modal.hide();
        // Mode manuel : ce qui vient d'être produit sort de la saisie
        const aromes = DB.get('aromes') || [];
        const arome = aromes.find(a => a.nom === aromeNom);
        if (arome) {
            producedByFormat.forEach(({ format, quantite }) => {
                const key = `${arome.id}|${format.id}`;
                // Mode auto : la production couvre d'abord les commandes, le reste sort des bouteilles en plus
                const besoin = besoinsPlan.find(x => x.format.id === format.id);
                if (besoin?.enPlus && productionBouteillesEnPlus[key]) {
                    const aGarder = Math.min(besoin.enPlus, besoin.aProduire - quantite);
                    if (aGarder > 0) productionBouteillesEnPlus[key] = aGarder;
                    else delete productionBouteillesEnPlus[key];
                }
                if (!productionManualQuantities[key]) return;
                const reste = productionManualQuantities[key] - quantite;
                if (reste > 0) productionManualQuantities[key] = reste;
                else delete productionManualQuantities[key];
            });
        }
        delete productionVolumes[brassinKey];
        productionCuvesSeules.delete(brassinKey);

        const cmds = result.commandes.length ? ` · ${result.commandes.map(c => `#${c.numero}`).join(', ')} produite${result.commandes.length > 1 ? 's' : ''}` : '';
        showToast(`Production en attente de synchronisation · ${totalBouteilles} bt, lot provisoire #${formatLotNumero(result.numLot)}${cmds}`, 'warning');
        if (result.warnings.length > 0) {
            showToast(`Attention: ${result.warnings[0]}${result.warnings.length > 1 ? ` (+${result.warnings.length - 1})` : ''}`, 'warning');
        }
        renderCurrentView();
    } catch (e) {
        console.error('Error validating production:', e);
        showToast('Erreur lors de la validation de la production', 'error');
    } finally {
        if (reenable) reenable();
    }
};

// Défait une production du journal : bouteilles retirées des lots, ingrédients
// (dans leurs lots fournisseur), bouteilles vides et bouchons rendus à
// l'inventaire, commandes couvertes remises « en attente », entrées PROD- retirées.
const annulerProduction = async (productionId) => {
    const prod = getProductionsJournal().find(p => p.productionId === productionId);
    if (!prod) { showToast('Production introuvable', 'error'); return; }
    const blocage = productionAnnulationBlocage(prod);
    if (blocage) { showToast(blocage, 'warning'); return; }

    const ok = await confirmDialog(
        `Annuler la production ${prod.aromeNom} du ${prodFmtDate(prod.date)} (lot #${formatLotNumero(prod.numLot)}, ${prod.quantite} bt) ? `
        + 'Les bouteilles sortent du stock. Les ingrédients et les emballages enregistrés pour cette production reviennent à l’inventaire'
        + (prod.commandes.length ? ` et ${prod.commandes.map(c => `#${c.numero}`).join(', ')} repasse${prod.commandes.length > 1 ? 'nt' : ''} « en attente »` : '')
        + '. La production sera retirée du journal des productions. Ses mouvements d’origine resteront consultables dans le journal des modifications après synchronisation.',
        { danger: true, title: 'Annuler une production', confirmLabel: 'Annuler la production', cancelLabel: 'Garder' }
    );
    if (!ok) return;

    // Relecture après la confirmation (DB.set réécrit les tables entières)
    const actuelle = getProductionsJournal().find(p => p.productionId === productionId);
    const blocageApres = actuelle ? productionAnnulationBlocage(actuelle) : 'Production introuvable';
    if (blocageApres) { showToast(blocageApres, 'warning'); return; }
    if (!v11Equal(prod.entries, actuelle.entries)) {
        showToast('La production a changé. Vérifiez le journal avant de réessayer.', 'warning');
        return;
    }

    const lots = DB.get('lots') || [];
    const history = DB.get('history') || [];
    const inventaire = DB.get('inventaire') || [];
    const commandes = DB.get('commandes') || [];

    actuelle.formats.forEach(f => {
        const index = lots.findIndex(l => String(l.id) === String(f.lotId));
        if (index < 0) return;
        const lot = lots[index];
        lot.quantite = (Number(lot.quantite) || 0) - f.quantite;
        const mouvements = history.filter(h => String(h.lotId) === String(lot.id) && h.productionId !== productionId);
        if (mouvements.every(h => String(h.id).startsWith('PROD-') && estMontantConnu(h.coutMatiereUnitaire))
            && mouvements.reduce((s, h) => s + Number(h.quantity), 0) === lot.quantite && lot.quantite > 0) {
            lot.coutMatiereUnitaire = mouvements.reduce((s, h) => s + h.quantity * h.coutMatiereUnitaire, 0) / lot.quantite;
        } else {
            delete lot.coutMatiereUnitaire;
        }
        // Comme une vente qui vide un lot : le lot à 0 disparaît, l'historique reste
        if (lots[index].quantite <= 0) lots.splice(index, 1);
    });

    for (const ligne of [...actuelle.ingredients, ...actuelle.contenants]) {
        if (ligne.horsStock) continue; // jamais retiré du stock : rien à rendre
        const item = ligne.itemId ? inventaire.find(i => i.id === ligne.itemId) : findInventaireItemByName(inventaire, ligne.article);
        const qte = item && ligne.unite && normalizeUnit(item.unite) !== normalizeUnit(ligne.unite)
            ? convertirSoldeInv(ligne.quantite, ligne.unite, item.unite) : Number(ligne.quantite);
        if (!item || !Number.isFinite(qte) || qte < 0) {
            showToast(`Annulation impossible. Vérifiez l’article ${ligne.article} et son unité.`, 'error');
            return;
        }
        if (ligne.numLot) {
            const lot = trouverLotIngredient(item, ligne);
            if (!lot || lot.dateRetrait) {
                showToast(`Annulation impossible. Origine à vérifier pour ${ligne.article}, lot ${ligne.numLot}.`, 'error');
                return;
            }
            lot.quantite = arrondiInv((Number(lot.quantite) || 0) + qte);
        }
        item.quantite = arrondiInv((Number(item.quantite) || 0) + qte);
    }

    const remises = [];
    commandes.forEach(c => {
        if (!actuelle.commandes.some(x => x.id === c.id) || c.statut !== 'produite') return;
        c.statut = 'en_attente';
        remises.push(c.id);
    });

    if (!DB.setMany({
        lots, inventaire,
        history: history.filter(h => !(String(h.id || '').startsWith('PROD-') && h.productionId === productionId)),
        ...(remises.length ? { commandes } : {})
    }, 'annulation de production')) return;
    showToast(`Annulation en attente de synchronisation · ${actuelle.quantite} bt du lot #${formatLotNumero(actuelle.numLot)}`, 'warning');
    renderCurrentView();
};
