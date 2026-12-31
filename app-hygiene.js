// =============================================================================
// Hygiène (v14.0) — autocontrôle d'après les fiches de contrôle et l'analyse de
// dangers. Le bouton « Confirmer » du planificateur de production fige les
// récipients du plan ; pendant la production, chaque cuve reçoit ses contrôles
// (contenu, tête de bouteille, pH, nettoyage), avec le
// lave-vaisselle, le sol et la pièce. La page Hygiène reprend l'historique et
// les 7 fiches (mêmes titres et colonnes que les modèles Word), exportables.
//
// Table `hygiene` :
//   { type: 'production', date, confirmeLe, cloture, cuves: [{ id, poste, posteKind,
//     posteNumero, fournee, arome, litres, numLot?, rang? }] }
//   numLot : n° de lot réservé à « Confirmer » (les bouteilles le reçoivent), rang : ordre
//   du récipient dans ce lot ; ID affiché « 000123-1 » (v14.7, choix de Philippe)
//   { type: 'mesure', controle, valeur?, moment?, remarque?, date, heure, par, parId,
//     productionId?, cuveId? } — ajout seul : une correction est une nouvelle mesure
// =============================================================================

// Limites (analyse de dangers, points 7, 8, 9, 12 et 13)
const HYGIENE_REGLES = {
    temp: { label: 'Contenu de la cuve', limite: '≥ 95 °C', unite: '°C', ok: v => v >= 95, plage: [0, 120], point: 7 },
    tete: { label: 'Tête de bouteille', limite: '≥ 75 °C', unite: '°C', ok: v => v >= 75, plage: [0, 120], point: 9 },
    ph: { label: 'pH', limite: '≤ 4,4', unite: '', ok: v => v <= 4.4, plage: [0, 14], point: 12 },
    lv: { label: 'Lave-vaisselle', limite: '≥ 50 °C', unite: '°C', ok: v => v >= 50, plage: [0, 100], point: 8 },
    piece: { label: 'Pièce', limite: '< 25 °C', unite: '°C', ok: v => v < 25, plage: [-10, 50], point: 13 }
};
const HYGIENE_ETAPES = ['temp', 'tete', 'ph', 'net'];
const HYGIENE_LV_MOMENTS = [['avant', 'Avant'], ['milieu', 'Milieu'], ['fin', 'Fin']];

let hygieneRefaire = null;     // clé de la mesure hors limite à reprendre

// --- Lecture ---

const hygieneTout = () => DB.get('hygiene') || [];
const hygieneMesures = (tout = hygieneTout()) => tout
    .filter(r => r.type === 'mesure')
    .sort((a, b) => String(a.heure || '').localeCompare(String(b.heure || '')));
const hygieneProductions = (tout = hygieneTout()) => tout
    .filter(r => r.type === 'production' && Array.isArray(r.cuves))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
        || String(b.confirmeLe || '').localeCompare(String(a.confirmeLe || '')));
const hygieneProductionsOuvertes = (tout = hygieneTout()) => hygieneProductions(tout).filter(p => !p.cloture);

const hygDernier = (essais) => essais[essais.length - 1];
const hygConforme = (k, v) => HYGIENE_REGLES[k].ok(Number(v));
const hygBon = (k, essais) => essais.length > 0 && hygConforme(k, hygDernier(essais).valeur);
const hygHors = (k, essais) => essais.length > 0 && !hygConforme(k, hygDernier(essais).valeur);

const hygFmtNombre = (v) => Number(v).toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const hygFmtValeur = (k, v) => (HYGIENE_REGLES[k].unite ? `${hygFmtNombre(v)} ${HYGIENE_REGLES[k].unite}` : hygFmtNombre(v));
const hygFmtJour = (date) => {
    const d = new Date(`${date}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.toLocaleDateString('fr-CH', { weekday: 'short' })} ${d.toLocaleDateString('fr-CH', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
};
const hygMoisLabel = (mois) => {
    const d = new Date(`${mois}-15T12:00:00`);
    return Number.isNaN(d.getTime()) ? mois : d.toLocaleDateString('fr-CH', { month: 'long', year: 'numeric' });
};

// Contrôles d'une production confirmée, cuve par cuve
const hygieneEtat = (prod, mesures = hygieneMesures()) => {
    const siennes = mesures.filter(m => m.productionId === prod.id);
    const cuves = prod.cuves.map(cuve => {
        const deLaCuve = siennes.filter(m => m.cuveId === cuve.id);
        const essais = (k) => deLaCuve.filter(m => m.controle === k);
        return {
            cuve,
            temp: essais('temp'),
            tete: essais('tete'),
            ph: essais('ph'),
            net: hygDernier(essais('net')) || null
        };
    });
    const lv = Object.fromEntries(HYGIENE_LV_MOMENTS.map(([k]) => [k, siennes.filter(m => m.controle === 'lv' && m.moment === k)]));
    const sol = hygDernier(siennes.filter(m => m.controle === 'sol')) || null;
    const total = cuves.length * HYGIENE_ETAPES.length + HYGIENE_LV_MOMENTS.length + 1;
    let faits = 0;
    let hors = 0;
    cuves.forEach(c => HYGIENE_ETAPES.forEach(k => {
        if (k === 'net') { if (c.net) faits++; return; }
        if (hygBon(k, c[k])) faits++;
        if (hygHors(k, c[k])) hors++;
    }));
    HYGIENE_LV_MOMENTS.forEach(([k]) => {
        if (hygBon('lv', lv[k])) faits++;
        if (hygHors('lv', lv[k])) hors++;
    });
    if (sol) faits++;
    return { prod, cuves, lv, sol, mesures: siennes, total, faits, hors };
};

// Prochaine étape d'une cuve, dans l'ordre du procédé
const hygProchaineEtape = (c) => HYGIENE_ETAPES.find(k => (k === 'net' ? !c.net : !hygBon(k, c[k]))) || null;

// Lots produits le jour d'une production, par arôme (journal PROD- de l'historique)
const hygieneLotsDuJour = (date, history = DB.get('history') || []) => {
    const lots = new Map();
    history.forEach(h => {
        if (!String(h.id || '').startsWith('PROD-') || h.productionDate !== date || !h.arome) return;
        if (!lots.has(h.arome)) lots.set(h.arome, new Set());
        lots.get(h.arome).add(`#${formatLotNumero(h.numLot)}`);
    });
    return lots;
};

// --- ID des cuves : n° de lot des bouteilles + ordre dans le lot (« 000123-1 ») ---

// N° de lot réservé pour un arôme ce jour-là, s'il n'appartient pas déjà à un autre lot
const hygieneLotReserve = (aromeNom, date, lots = DB.get('lots') || [], history = DB.get('history') || [], tout = hygieneTout()) => {
    const cuve = hygieneProductions(tout).filter(p => p.date === date)
        .flatMap(p => p.cuves).find(c => c.arome === aromeNom && c.numLot);
    if (!cuve) return '';
    const n = normLotNumero(cuve.numLot);
    const ailleurs = (l) => normLotNumero(l.numLot) === n && (l.arome !== aromeNom || (l.dateProduction || l.productionDate) !== date);
    return lots.some(ailleurs) || history.some(h => ailleurs({ numLot: h.numLot, arome: h.arome, dateProduction: h.productionDate })) ? '' : cuve.numLot;
};

// Lots réellement produits un jour donné, par arôme (n° bruts)
const hygieneNumerosDuJour = (date, history = DB.get('history') || []) => {
    const res = new Map();
    history.forEach(h => {
        if (!String(h.id || '').startsWith('PROD-') || h.productionDate !== date || !h.arome || !h.numLot) return;
        if (!res.has(h.arome)) res.set(h.arome, []);
        if (!res.get(h.arome).some(n => normLotNumero(n) === normLotNumero(h.numLot))) res.get(h.arome).push(h.numLot);
    });
    return res;
};

// ID affiché d'une cuve : le lot des bouteilles s'il existe (il prime si le serveur a dû
// renuméroter), sinon le n° réservé ; rang enregistré, sinon ordre parmi les cuves de
// l'arôme dans la production (anciennes productions)
const hygieneCuveIdLot = (prod, cuve, numerosDuJour = hygieneNumerosDuJour(prod.date)) => {
    const produits = numerosDuJour.get(cuve.arome) || [];
    const reserve = cuve.numLot && (!produits.length || produits.some(n => normLotNumero(n) === normLotNumero(cuve.numLot)));
    const numLot = reserve ? cuve.numLot : produits[0];
    if (!numLot) return '';
    const rang = Number(cuve.rang) || (prod.cuves.filter(c => c.arome === cuve.arome).indexOf(cuve) + 1) || 1;
    return `${formatLotNumero(numLot)}-${rang}`;
};

// À « Confirmer » : un n° de lot par arôme (lot déjà produit aujourd'hui, n° déjà réservé,
// sinon le suivant, distinct pour chaque arôme) et un rang par récipient dans son lot.
// Les cuves gardées (même id) conservent leur n° et leur rang.
const hygieneNumeroterCuves = (cuves, date, tout, remplaceeId = '') => {
    const lots = DB.get('lots') || [];
    const history = DB.get('history') || [];
    let suivant = maxLotNumero(lots, history, undefined, undefined, tout);
    const parArome = new Map();
    cuves.forEach(c => { if (c.numLot && !parArome.has(c.arome)) parArome.set(c.arome, c.numLot); });
    const numero = (arome) => {
        if (parArome.has(arome)) return parArome.get(arome);
        const existant = lots.find(l => l.arome === arome && l.dateProduction === date);
        const n = existant ? (existant.numLot || existant.id)
            : hygieneLotReserve(arome, date, lots, history, tout) || String(++suivant).padStart(6, '0');
        parArome.set(arome, n);
        return n;
    };
    // Rangs déjà pris pour ce lot (autres productions du jour, cuves gardées)
    const ids = new Set(cuves.map(c => c.id));
    const pris = new Map();
    const prendre = (n, r) => {
        const k = normLotNumero(n);
        if (!pris.has(k)) pris.set(k, new Set());
        pris.get(k).add(Number(r));
    };
    hygieneProductions(tout).filter(p => p.id !== remplaceeId).flatMap(p => p.cuves)
        .filter(c => !ids.has(c.id) && c.numLot && c.rang).forEach(c => prendre(c.numLot, c.rang));
    cuves.filter(c => c.numLot && c.rang).forEach(c => prendre(c.numLot, c.rang));
    return cuves.map(c => {
        if (c.numLot && c.rang) return c;
        const n = c.numLot || numero(c.arome);
        const occupes = pris.get(normLotNumero(n)) || new Set();
        let r = 1;
        while (occupes.has(r)) r++;
        prendre(n, r);
        return { ...c, numLot: n, rang: r };
    });
};

const hygieneCouleurArome = (nom, aromes) => aromes.find(a => normalizeName(a.nom) === normalizeName(nom))?.couleur;

const hygieneCuveNom = (cuve, multiFournees = false) => `${multiFournees && cuve.fournee ? `F${cuve.fournee} · ` : ''}${cuve.poste || 'Cuve'}`;

// Équipe : employés actifs, présents d'après le pointage
const hygieneEquipe = () => {
    const today = getLocalDateISOString();
    const pointages = DB.get('pointages') || [];
    return pointageEquipe([]).map(m => ({ ...m, present: !!findPointageEnCours(pointages, m.id, today) }));
};
const hygieneParCourant = (equipe = hygieneEquipe()) => {
    const choisi = DB.getFilter('hygiene_par');
    return equipe.find(m => m.id === choisi) || equipe.find(m => m.present) || equipe[0] || null;
};

// --- Saisie ---

// Clé d'un contrôle : production | cuve | contrôle | moment
const hygCle = (productionId, cuveId, controle, moment = '') => `${productionId || ''}|${cuveId || ''}|${controle}|${moment}`;

const enregistrerMesureHygiene = (cle, valeurBrute = null, remarque = '') => {
    const [productionId, cuveId, controle, moment] = String(cle || '').split('|');
    const tout = hygieneTout();
    const production = hygieneProductions(tout).find(p => p.id === productionId);
    const surCuve = HYGIENE_ETAPES.includes(controle);
    const valide = controle === 'piece' ? !productionId && !cuveId && !moment
        : productionId && (surCuve ? cuveId && !moment
            : !cuveId && (controle === 'sol' && !moment || controle === 'lv' && HYGIENE_LV_MOMENTS.some(([k]) => k === moment)));
    if (!valide || cle !== hygCle(productionId, cuveId, controle, moment)) {
        showToast('Contrôle invalide. Rouvrez la fiche d’hygiène.', 'error');
        return null;
    }
    if (productionId && (!production || production.cloture)) {
        showToast(production ? 'Production terminée. Rouvrez-la dans l’historique pour ajouter un relevé.' : 'Production introuvable.', 'error');
        return null;
    }
    if (surCuve && !production.cuves.some(c => c.id === cuveId)) {
        showToast('Cette cuve ne figure plus dans le planning. Rouvrez la production.', 'error');
        return null;
    }
    const regle = HYGIENE_REGLES[controle];
    const par = hygieneParCourant();
    const rec = {
        id: generateId(),
        type: 'mesure',
        versionHygiene: 2,
        controle,
        date: getLocalDateISOString(),
        heure: new Date().toISOString(),
        par: par?.nom || '',
        parId: par?.id || ''
    };
    if (regle) {
        const texte = String(valeurBrute ?? '').trim().replace(',', '.');
        const v = Number(texte);
        if (!/^-?\d+(\.\d+)?$/.test(texte) || v < regle.plage[0] || v > regle.plage[1]) {
            showToast(`${regle.label} : valeur entre ${regle.plage[0]} et ${regle.plage[1]}${regle.unite ? ` ${regle.unite}` : ''}`, 'warning');
            return null;
        }
        rec.valeur = Math.round(v * 100) / 100;
    }
    if (productionId) rec.productionId = productionId;
    if (cuveId) rec.cuveId = cuveId;
    if (moment) rec.moment = moment;
    const note = String(remarque || '').trim().slice(0, 200);
    if (note) rec.remarque = note;

    const suivantes = tout.map(r => r === production ? { ...r, derniereMesureId: rec.id } : r);
    if (!DB.setMany({ hygiene: [...suivantes, rec] }, 'relevé')) return null;
    hygieneRefaire = null;
    if (regle) {
        const ok = regle.ok(rec.valeur);
        showToast(`${ok ? '' : 'Hors limite · '}${regle.label} : ${hygFmtValeur(controle, rec.valeur)}`, ok ? 'success' : 'warning');
    } else {
        showToast({ net: 'Cuve nettoyée', sol: 'Sol récuré' }[controle] || 'Enregistré');
    }
    return rec;
};

// Plan de production → cuves à contrôler (tous les postes occupés, toutes fournées)
const hygieneCuvesDuPlan = (plan) => (plan?.fournees || [])
    .flatMap(f => [...(f.cuves || []), ...(f.casseroles || [])])
    .filter(p => p.recipient)
    .map(p => {
        const r = p.recipient;
        const b = plan.brassins.find(x => x.recipients.includes(r));
        return {
            poste: r.poste || (p.kind === 'cuve' ? `Cuve ${p.numero}` : `Casserole ${p.capacite} L`),
            posteKind: r.posteKind || p.kind,
            posteNumero: r.posteNumero || p.numero,
            fournee: r.fournee || p.fournee || 1,
            arome: b?.aromeNom || '',
            litres: Math.round((Number(r.litres) || 0) * 10) / 10
        };
    });

const confirmerProductionHygiene = async () => {
    const cuvesPlan = hygieneCuvesDuPlan(productionPlannerState);
    if (cuvesPlan.length === 0) {
        showToast('Aucun récipient à confirmer', 'warning');
        return;
    }
    const today = getLocalDateISOString();
    const ouvertes = hygieneProductionsOuvertes();
    const duJour = ouvertes.find(p => p.date === today);
    const anciennes = ouvertes.filter(p => p.date !== today);
    let message = '';
    if (duJour) {
        message = 'La production du jour est déjà confirmée. Remplacer ses cuves par le plan actuel ? Les cuves déjà contrôlées sont gardées.';
    } else if (anciennes.length) {
        message = anciennes.length > 1
            ? 'Des productions précédentes ne sont pas terminées. Les terminer et confirmer celle du jour ?'
            : `La production du ${hygFmtJour(anciennes[0].date)} n'est pas terminée. La terminer et confirmer celle du jour ?`;
    }
    if (message && !(await confirmDialog(message, { title: 'Confirmer la production', confirmLabel: 'Confirmer' }))) return;

    // Relu après l'attente : DB.set réécrit toute la table
    const tout = hygieneTout();
    if (today !== getLocalDateISOString() || !v11Equal(cuvesPlan, hygieneCuvesDuPlan(productionPlannerState))
        || !v11Equal(ouvertes, hygieneProductionsOuvertes(tout))) {
        showToast('Le planning ou les productions ont changé. Vérifiez-les avant de confirmer.', 'warning');
        return;
    }
    const maintenant = new Date().toISOString();
    const ouverteDuJour = hygieneProductionsOuvertes(tout).find(p => p.date === today);
    let suivantes = tout.map(r => (r.type === 'production' && !r.cloture && r.date !== today ? { ...r, cloture: maintenant } : r));
    if (ouverteDuJour) {
        // Même poste, même fournée, même arôme : la cuve garde son identifiant et ses mesures
        const mesurees = new Set(hygieneMesures(tout).filter(m => m.productionId === ouverteDuJour.id).map(m => m.cuveId));
        const libres = [...ouverteDuJour.cuves];
        const cuves = cuvesPlan.map(c => {
            const i = libres.findIndex(x => x.poste === c.poste && Number(x.fournee) === Number(c.fournee) && x.arome === c.arome);
            return { id: i >= 0 ? libres.splice(i, 1)[0].id : generateId(), ...c };
        });
        libres.filter(x => mesurees.has(x.id)).forEach(x => cuves.push(x));
        // Une cuve gardée (même poste, fournée et arôme) garde son n° et son rang
        const gardees = new Map(ouverteDuJour.cuves.map(x => [x.id, x]));
        const numerotees = hygieneNumeroterCuves(cuves.map(c => {
            const avant = gardees.get(c.id);
            return avant?.numLot && avant.rang ? { ...c, numLot: avant.numLot, rang: avant.rang } : c;
        }), today, suivantes, ouverteDuJour.id);
        suivantes = suivantes.map(r => (r.id === ouverteDuJour.id ? { ...r, cuves: numerotees } : r));
    } else {
        suivantes.push({
            id: generateId(),
            type: 'production',
            versionHygiene: 2,
            date: today,
            confirmeLe: maintenant,
            cloture: '',
            cuves: hygieneNumeroterCuves(cuvesPlan.map(c => ({ id: generateId(), ...c })), today, suivantes)
        });
    }
    if (!DB.setMany({ hygiene: suivantes }, 'confirmation du planning')) return;
    showToast(`Production confirmée : ${dashPlural(cuvesPlan.length, 'cuve')} à contrôler dans Hygiène`);
    renderCurrentView();
};

const terminerProductionHygiene = async (id) => {
    const prod = hygieneProductions().find(p => p.id === id);
    if (!prod) return;
    const etat = hygieneEtat(prod);
    const manque = etat.total - etat.faits;
    if (manque > 0) {
        const ok = await confirmDialog(
            `Il manque ${dashPlural(manque, 'contrôle')}${etat.hors ? `, dont ${etat.hors} hors limite` : ''}. Terminer la production du ${hygFmtJour(prod.date)} quand même ?`,
            { title: 'Terminer la production', confirmLabel: 'Terminer' });
        if (!ok) return;
    }
    const tout = hygieneTout();
    if (prod.cloture || !v11Equal(prod, tout.find(r => r.id === id)) || !v11Equal(etat, hygieneEtat(prod, hygieneMesures(tout)))) {
        showToast('La production ou les relevés ont changé. Vérifiez-les avant de terminer.', 'warning');
        return;
    }
    const hygiene = tout.map(r => r.id === id ? { ...r, cloture: new Date().toISOString() } : r);
    if (!DB.setMany({ hygiene }, 'clôture de production')) return;
    showToast('Production terminée');
    rafraichirHygiene();
};

const rouvrirProductionHygiene = (id) => {
    const tout = hygieneTout();
    if (!hygieneProductions(tout).some(p => p.id === id && p.cloture)) return;
    const hygiene = tout.map(r => r.id === id ? {
        ...r, cloture: '',
        reouvertures: [...(Array.isArray(r.reouvertures) ? r.reouvertures : []), {
            cloture: r.cloture, date: new Date().toISOString()
        }]
    } : r);
    if (!DB.setMany({ hygiene }, 'réouverture de production')) return;
    showToast('Production rouverte');
    rafraichirHygiene();
};

// Seulement sans aucune mesure : les contrôles enregistrés restent au registre
const supprimerProductionHygiene = async (id) => {
    const prod = hygieneProductions().find(p => p.id === id);
    if (!prod) return;
    if (hygieneMesures().some(m => m.productionId === id)) {
        showToast('Des contrôles sont enregistrés : la production ne peut plus être retirée', 'warning');
        return;
    }
    const ok = await confirmDialog(`Retirer la confirmation de la production du ${hygFmtJour(prod.date)} ?`,
        { danger: true, title: 'Retirer la confirmation', confirmLabel: 'Retirer' });
    if (!ok) return;
    const tout = hygieneTout();
    if (!v11Equal(prod, tout.find(r => r.id === id)) || hygieneMesures(tout).some(m => m.productionId === id)) {
        showToast('La production a changé. Retrait annulé.', 'warning');
        return;
    }
    if (!DB.setMany({ hygiene: tout.filter(r => r.id !== id) }, 'retrait de production')) return;
    showToast('Confirmation retirée');
    rafraichirHygiene();
};

// --- Rendu des contrôles (Production et Hygiène) ---

const hygMetaHtml = (m) => (m.par ? `<span class="hyg-meta">${escapeHtml(m.par)}</span>` : '');

const hygFormHtml = (k, cle, label) => `
    <form class="hyg-form" data-no-submit>
        <input type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" class="hyg-input"
               data-hyg-input="${escapeHtml(cle)}" aria-label="${escapeHtml(label)}" placeholder="${escapeHtml(HYGIENE_REGLES[k].unite || 'pH')}">
        <button type="submit" class="btn btn-sm btn-primary" data-click="hyg-mesure" data-cle="${escapeHtml(cle)}">Enregistrer</button>
    </form>`;

// Nettoyage (cuve, sol) : remarque facultative puis bouton
const hygFaitFormHtml = (cle, bouton, label) => `
    <form class="hyg-form" data-no-submit>
        <input type="text" maxlength="200" autocomplete="off" enterkeyhint="done" class="hyg-input hyg-input--remarque"
               aria-label="${escapeHtml(label)}" placeholder="Remarque">
        <button type="submit" class="btn btn-sm btn-primary" data-click="hyg-fait" data-cle="${escapeHtml(cle)}">${escapeHtml(bouton)}</button>
    </form>`;

// Dernière valeur et essais précédents ; « Nouvelle mesure » si hors limite
const hygResultatHtml = (k, essais, cle, actif, label) => {
    const dernier = hygDernier(essais);
    const refaire = hygieneRefaire === cle;
    let html = '';
    if (dernier) {
        const ok = hygConforme(k, dernier.valeur);
        const avant = essais.length > 1
            ? `<span class="hyg-meta">avant : ${escapeHtml(essais.slice(0, -1).map(e => hygFmtValeur(k, e.valeur)).join(', '))}</span>` : '';
        html += `
            <div class="hyg-res">
                <strong class="hyg-val${ok ? '' : ' is-bad'}">${escapeHtml(hygFmtValeur(k, dernier.valeur))}</strong>
                ${ok ? '' : '<span class="dash-chip is-danger">Hors limite</span>'}
                ${hygMetaHtml(dernier)}${avant}
            </div>`;
        if (!ok && !refaire) {
            html += `
                <button type="button" class="btn btn-sm btn-secondary" data-click="hyg-refaire" data-cle="${escapeHtml(cle)}">Nouvelle mesure</button>`;
        }
    }
    if ((!dernier || refaire) && actif) html += hygFormHtml(k, cle, label);
    if (!dernier && !actif) html += '<span class="hyg-attente" aria-label="À venir">—</span>';
    return html;
};

const hygEtatCuve = (c) => {
    if (['temp', 'tete', 'ph'].some(k => hygHors(k, c[k]))) return ['is-bad', 'is-danger', 'Hors limite'];
    if (!hygProchaineEtape(c)) return ['is-ok', 'is-ok', 'Conforme'];
    if (c.temp.length) return ['', 'is-wait', 'En cours'];
    return ['', '', 'À venir'];
};

const hygieneCuveHtml = (prod, c, { multiFournees, lots, aromes, numeros }) => {
    const prochaine = hygProchaineEtape(c);
    const [carte, chip, etat] = hygEtatCuve(c);
    const nom = hygieneCuveNom(c.cuve, multiFournees);
    const idLot = hygieneCuveIdLot(prod, c.cuve, numeros);
    const cle = (k) => hygCle(prod.id, c.cuve.id, k);
    const lotsArome = [...(lots.get(c.cuve.arome) || [])];
    // La cuve se nettoie dès qu'elle est vidée (contenu conforme), même si le lot est jeté
    const netActif = !c.net && (prochaine === 'net' || hygBon('temp', c.temp));
    const etape = (k, titre, limite, inner) => {
        const fait = k === 'net' ? !!c.net : c[k].length > 0;
        const actif = k === 'net' ? netActif : prochaine === k;
        return `
            <div class="hyg-step${actif || fait ? '' : ' is-locked'}">
                <div class="hyg-step-head"><span class="hyg-step-name">${escapeHtml(titre)}</span><span class="hyg-lim">${escapeHtml(limite)}</span></div>
                ${inner}
            </div>`;
    };
    const net = c.net
        ? `<div class="hyg-res"><span class="dash-chip is-ok">Nettoyée</span>${hygMetaHtml(c.net)}</div>
           ${c.net.remarque ? `<div class="hyg-remarque">${escapeHtml(c.net.remarque)}</div>` : ''}`
        : netActif ? hygFaitFormHtml(cle('net'), 'Nettoyée', `Remarque, nettoyage ${nom}`) : '<span class="hyg-attente" aria-label="À venir">—</span>';
    return `
        <article class="hyg-cuve ${carte}" data-hyg-cuve="${escapeHtml(c.cuve.id)}" aria-label="${escapeHtml([nom, idLot, c.cuve.arome, etat].filter(Boolean).join(', '))}">
            <div class="hyg-cuve-head">
                <div class="hyg-cuve-id">
                    <h3 class="hyg-cuve-nom">${escapeHtml(nom)}${idLot ? ` <span class="hyg-cuve-lotid">${escapeHtml(idLot)}</span>` : ''}</h3>
                    <div class="hyg-cuve-sub"><span class="aroma-tile-dot" style="background:${safeColor(hygieneCouleurArome(c.cuve.arome, aromes))}"></span>${escapeHtml([c.cuve.arome || '?', prodFmtL(c.cuve.litres), !idLot && lotsArome.length ? `lot ${lotsArome.join(', ')}` : ''].filter(Boolean).join(' · '))}</div>
                </div>
                <span class="dash-chip ${chip}">${escapeHtml(etat)}</span>
            </div>
            ${etape('temp', HYGIENE_REGLES.temp.label, HYGIENE_REGLES.temp.limite, hygResultatHtml('temp', c.temp, cle('temp'), prochaine === 'temp', `Température du contenu, ${nom}`))}
            ${etape('tete', HYGIENE_REGLES.tete.label, HYGIENE_REGLES.tete.limite, hygResultatHtml('tete', c.tete, cle('tete'), prochaine === 'tete', `Tête de bouteille, ${nom}`))}
            ${etape('ph', HYGIENE_REGLES.ph.label, HYGIENE_REGLES.ph.limite, hygResultatHtml('ph', c.ph, cle('ph'), prochaine === 'ph', `pH, ${nom}`))}
            ${etape('net', 'Nettoyage de la cuve', 'Après usage', net)}
        </article>`;
};

const hygBoxHtml = (titre, limite, corps, attr = '') => `
    <article class="hyg-box"${attr}>
        <div class="hyg-box-head"><h3 class="hyg-box-title">${escapeHtml(titre)}</h3><span class="hyg-lim">${escapeHtml(limite)}</span></div>
        ${corps}
    </article>`;

const hygLaveVaisselleHtml = (etat) => {
    const prochain = (HYGIENE_LV_MOMENTS.find(([k]) => !hygBon('lv', etat.lv[k])) || [null])[0];
    return hygBoxHtml('Lave-vaisselle', HYGIENE_REGLES.lv.limite, HYGIENE_LV_MOMENTS.map(([k, label]) => `
        <div class="hyg-slot">
            <span class="hyg-slot-label">${escapeHtml(label)}</span>
            <div class="hyg-slot-body">${hygResultatHtml('lv', etat.lv[k], hygCle(etat.prod.id, '', 'lv', k), prochain === k, `Lave-vaisselle, ${label.toLowerCase()}`)}</div>
        </div>`).join(''), ` data-hyg-box="lv-${escapeHtml(etat.prod.id)}"`);
};

const hygSolHtml = (etat) => hygBoxHtml('Sol', 'Après production', `
    <div class="hyg-slot">
        <span class="hyg-slot-label">Récuré</span>
        <div class="hyg-slot-body">${etat.sol
            ? `<div class="hyg-res"><span class="dash-chip is-ok">Fait</span>${hygMetaHtml(etat.sol)}</div>
               ${etat.sol.remarque ? `<div class="hyg-remarque">${escapeHtml(etat.sol.remarque)}</div>` : ''}`
            : hygFaitFormHtml(hygCle(etat.prod.id, '', 'sol'), 'Sol récuré', 'Remarque, nettoyage du sol')}</div>
    </div>`);

// Pièce : une mesure par semaine (lundi → dimanche)
const hygPieceHtml = (mesures = hygieneMesures()) => {
    const pieces = mesures.filter(m => m.controle === 'piece');
    const lundi = pointageLundi(getLocalDateISOString());
    const semaine = pieces.filter(m => String(m.date || '') >= lundi);
    const precedente = [...pieces].reverse().find(m => String(m.date || '') < lundi);
    const cle = hygCle('', '', 'piece');
    return hygBoxHtml('Pièce', `${HYGIENE_REGLES.piece.limite} · 1× par semaine`, `
        <div class="hyg-slot">
            <span class="hyg-slot-label">Cette semaine</span>
            <div class="hyg-slot-body">${hygResultatHtml('piece', semaine, cle, true, 'Température de la pièce')}</div>
        </div>
        ${precedente ? `
        <div class="hyg-slot">
            <span class="hyg-slot-label">${escapeHtml(hygFmtJour(precedente.date))}</span>
            <div class="hyg-slot-body"><div class="hyg-res">
                <strong class="hyg-val${hygConforme('piece', precedente.valeur) ? '' : ' is-bad'}">${escapeHtml(hygFmtValeur('piece', precedente.valeur))}</strong>
                ${precedente.par ? `<span class="hyg-meta">${escapeHtml(precedente.par)}</span>` : ''}
            </div></div>
        </div>` : ''}`, ' data-hyg-box="piece"');
};

const hygieneParHtml = (equipe, par) => (equipe.length ? `
    <div class="hyg-par" role="group" aria-label="Contrôles saisis par">
        <span class="hyg-par-label">Par</span>
        ${equipe.map(m => `
        <button type="button" class="hyg-chip" data-click="hyg-par" data-id="${escapeHtml(m.id)}" aria-pressed="${par?.id === m.id}">
            ${pointageAvatarHtml(m, m.present)}<span>${escapeHtml(m.nom)}</span>
        </button>`).join('')}
    </div>` : '');

const hygieneProductionOuverteHtml = (prod, mesures, { aromes, history, avecPiece }) => {
    const etat = hygieneEtat(prod, mesures);
    const multiFournees = new Set(prod.cuves.map(c => Number(c.fournee) || 1)).size > 1;
    const lots = hygieneLotsDuJour(prod.date, history);
    const numeros = hygieneNumerosDuJour(prod.date, history);
    return `
        <div class="hyg-prod" data-hyg-prod="${escapeHtml(prod.id)}">
            <div class="hyg-prod-head">
                <span class="hyg-prod-title">${escapeHtml(`Production du ${hygFmtJour(prod.date)}`)}</span>
                <span class="hyg-prod-actions">
                    <button type="button" class="btn btn-sm btn-secondary" data-click="hyg-terminer" data-id="${escapeHtml(prod.id)}">Terminer</button>
                    ${etat.mesures.length ? '' : rowMenuHtml(`production du ${hygFmtJour(prod.date)}`,
                        `<button type="button" class="is-danger" data-click="hyg-supprimer" data-id="${escapeHtml(prod.id)}">Retirer la confirmation</button>`)}
                </span>
            </div>
            <div class="hyg-cuves">${etat.cuves.map(c => hygieneCuveHtml(prod, c, { multiFournees, lots, aromes, numeros })).join('')}</div>
            <div class="hyg-annexes">
                ${hygLaveVaisselleHtml(etat)}
                ${hygSolHtml(etat)}
                ${avecPiece ? hygPieceHtml(mesures) : ''}
            </div>
        </div>`;
};

// Section des productions confirmées non terminées ('' s'il n'y en a pas)
const hygieneControlesHtml = () => {
    const tout = hygieneTout();
    const ouvertes = hygieneProductionsOuvertes(tout);
    if (ouvertes.length === 0) return '';
    const mesures = hygieneMesures(tout);
    const equipe = hygieneEquipe();
    const contexte = { aromes: DB.get('aromes') || [], history: DB.get('history') || [] };
    return `
        <section class="stock-section hyg-section" id="hygieneControles" aria-labelledby="hygControlesTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="hygControlesTitle">Contrôles d'hygiène</h2>
                <span class="stock-section-meta">${escapeHtml(dashPlural(ouvertes.reduce((s, p) => s + p.cuves.length, 0), 'cuve'))}</span>
            </div>
            ${hygieneParHtml(equipe, hygieneParCourant(equipe))}
            ${ouvertes.map((p, i) => hygieneProductionOuverteHtml(p, mesures, { ...contexte, avecPiece: i === ouvertes.length - 1 })).join('')}
        </section>`;
};

const hygieneApresRendu = (focusCle = null) => {
    if (!focusCle) return;
    [...document.querySelectorAll('[data-hyg-input]')].find(i => i.dataset.hygInput === focusCle)?.focus({ preventScroll: true });
};

const hygienePageCourante = () => (window.location.hash.slice(1) || 'jumeau').split('?')[0];

// Après une saisie : la section seule en Production, toute la page en Hygiène
const rafraichirHygiene = (focusCle = null) => {
    if (hygienePageCourante() === 'hygiene') {
        renderHygiene();
    } else {
        const el = document.getElementById('hygieneControles');
        const html = hygieneControlesHtml();
        if (el && html) el.outerHTML = html;
        else renderCurrentView();
    }
    hygieneApresRendu(focusCle);
};

// --- Page Hygiène : historique et fiches ---

const hygBadge = (n, oks, hors, manque, corrige) => {
    if (n === 0) return '<span class="hyg-attente">—</span>';
    if (hors) return `<span class="badge badge-danger">${escapeHtml(`${hors} hors limite`)}</span>`;
    if (manque) return `<span class="badge badge-default">${escapeHtml(`${oks}/${n}`)}</span>`;
    if (corrige) return `<span class="badge badge-warning">${escapeHtml(`${n}/${n} · corrigé`)}</span>`;
    return `<span class="badge badge-success">${escapeHtml(`${n}/${n}`)}</span>`;
};
const hygColonne = (listes, k) => hygBadge(
    listes.length,
    listes.filter(e => hygBon(k, e)).length,
    listes.filter(e => hygHors(k, e)).length,
    listes.filter(e => e.length === 0).length,
    listes.some(e => e.length > 1)
);

// Actions d'une production : fin ou réouverture, retrait tant qu'aucune mesure n'existe
const hygieneActionProduction = ({ prod }, classe = '') => `<button type="button"${classe ? ` class="${classe}"` : ''} data-click="${prod.cloture ? 'hyg-rouvrir' : 'hyg-terminer'}" data-id="${escapeHtml(prod.id)}">${prod.cloture ? 'Rouvrir' : 'Terminer'}</button>`;
const hygieneActionRetirer = ({ prod, mesures }, classe) => (mesures.length ? '' : `<button type="button" class="${classe}" data-click="hyg-supprimer" data-id="${escapeHtml(prod.id)}">Retirer la confirmation</button>`);
const hygieneActionsHtml = (etat) => `
                    <button type="button" class="btn btn-sm btn-secondary" data-click="hyg-details" data-id="${escapeHtml(etat.prod.id)}">Détails</button>
                    ${rowMenuHtml(`production du ${hygFmtJour(etat.prod.date)}`, hygieneActionProduction(etat) + hygieneActionRetirer(etat, 'is-danger'))}`;

// Résumé des contrôles d'une production, sur téléphone : [texte, ton]
const hygieneResume = ({ prod, faits, total, hors }) => {
    if (hors) return [`${hors} hors limite`, 'danger'];
    if (!prod.cloture) return [`en cours · ${faits}/${total}`, ''];
    return faits === total ? ['conforme', 'ok'] : [`${faits}/${total} contrôles`, 'alerte'];
};

const hygieneCarteHtml = (etat) => {
    const [texte, ton] = hygieneResume(etat);
    return `
                <li class="glisse">
                    ${carteTelHtml({
        click: 'hyg-details', id: etat.prod.id, titre: hygFmtJour(etat.prod.date),
        valeur: dashPlural(etat.cuves.length, 'cuve'),
        sous: [...new Set(etat.prod.cuves.map(c => c.arome).filter(Boolean))].join(', '), etat: texte, ton
    })}
                    ${glisseActionsHtml(hygieneActionsHtml(etat))}
                </li>`;
};

const hygieneHistoriqueLigneHtml = (etat, aromes) => {
    const { prod } = etat;
    const n = etat.cuves.length;
    const listes = (k) => etat.cuves.map(c => c[k]);
    const nets = etat.cuves.filter(c => c.net).length + (etat.sol ? 1 : 0);
    const equipe = [...new Set(etat.mesures.map(m => m.par).filter(Boolean))];
    const arom = [...new Set(prod.cuves.map(c => c.arome).filter(Boolean))];
    return `
        <tr>
            <td data-label="Date" class="hyg-col-date">
                <strong>${escapeHtml(hygFmtJour(prod.date))}</strong>
                ${equipe.length ? `<div class="hyg-meta">${escapeHtml(equipe.join(', '))}</div>` : ''}
                ${prod.cloture ? '' : '<div class="hyg-statut"><span class="badge badge-info">En cours</span></div>'}
            </td>
            <td data-label="Cuves">
                <div class="hyg-aromes"><span class="hyg-meta">${escapeHtml(dashPlural(n, 'cuve'))}</span>${arom.map(a => `<span class="hyg-arome"><span class="aroma-tile-dot" style="background:${safeColor(hygieneCouleurArome(a, aromes))}"></span>${escapeHtml(a)}</span>`).join('')}</div>
            </td>
            <td data-label="Contenu ${escapeHtml(HYGIENE_REGLES.temp.limite)}">${hygColonne(listes('temp'), 'temp')}</td>
            <td data-label="Têtes ${escapeHtml(HYGIENE_REGLES.tete.limite)}">${hygColonne(listes('tete'), 'tete')}</td>
            <td data-label="pH ${escapeHtml(HYGIENE_REGLES.ph.limite)}">${hygColonne(listes('ph'), 'ph')}</td>
            <td data-label="Lave-vaisselle">${hygColonne(HYGIENE_LV_MOMENTS.map(([k]) => etat.lv[k]), 'lv')}</td>
            <td data-label="Nettoyages">${nets === n + 1
                ? `<span class="badge badge-success">${escapeHtml(`${dashPlural(n, 'cuve')} + sol`)}</span>`
                : `<span class="badge badge-default">${escapeHtml(`${nets}/${n + 1}`)}</span>`}</td>
            <td class="hyg-col-actions">
                <span class="hyg-row-actions">${hygieneActionsHtml(etat)}
                </span>
            </td>
        </tr>`;
};

// Onglet Productions : contrôles de la production ouverte, sinon la pièce
const hygieneProductionsVueHtml = () => {
    const controles = hygieneControlesHtml();
    if (controles) return controles;
    const equipe = hygieneEquipe();
    return `
        <section class="stock-section hyg-section" aria-labelledby="hygPieceTitle">
            <div class="stock-section-head"><h2 class="stock-section-title" id="hygPieceTitle">Pièce</h2></div>
            ${hygieneParHtml(equipe, hygieneParCourant(equipe))}
            <div class="hyg-annexes hyg-annexes--seul">${hygPieceHtml(hygieneMesures())}</div>
        </section>`;
};

// Onglet Historique : toutes les productions confirmées
const hygieneArchives = (tout = hygieneTout()) => {
    const originaux = tout.filter(r => r.type === 'controle' || r.type === 'cuve');
    const controles = new Map(originaux.filter(r => r.type === 'controle').map(r => [r.id, r]));
    const nombres = { controle: 0, cuve: 0, production: 0, mesure: 0, autres: 0 };
    tout.forEach(r => nombres[Object.hasOwn(nombres, r.type) ? r.type : 'autres']++);
    const equipe = liste => Array.isArray(liste) ? liste.map(e => e?.nom || e?.id || '').filter(Boolean).join(', ') : '';
    const lignes = originaux.map(r => {
        const cuve = r.type === 'cuve';
        const parent = cuve ? controles.get(r.controleId) : r;
        const date = parent?.date && Number.isFinite(Date.parse(parent.date)) ? toLocalDayKey(parent.date) : '';
        const mesures = cuve
            ? [['Température de la cuve', r.temperatureCuve, ' °C'], ['pH', r.ph, '']]
            : [['Pièce', r.temperatureLocal, ' °C'], ['Lavage début', r.temperatureLavageDebut, ' °C'],
                ['Lavage milieu', r.temperatureLavageMilieu, ' °C'], ['Lavage fin', r.temperatureLavageFin, ' °C']];
        const valeurs = mesures.filter(([, v]) => Number.isFinite(v)).map(([nom, v, unite]) => `${nom} ${v}${unite}`);
        const nettoyages = [['Cuves', equipe(r.nettoyageCuves)], ['Local', equipe(r.nettoyageLocal)]]
            .filter(([, noms]) => noms).map(([lieu, noms]) => `${lieu} · ${noms}`);
        const designation = cuve
            ? [r.numero, r.fournee && `Fournée ${r.fournee}`, r.poste, r.arome, Number.isFinite(r.litres) && `${r.litres} L`].filter(Boolean).join(' · ')
            : Number.isInteger(r.nombreCuves) ? dashPlural(r.nombreCuves, 'cuve') : '';
        return {
            id: r.id, origine: r.type, versionHygiene: 2, date,
            cells: [cuve ? 'Cuve' : 'Contrôle', cuve ? r.controleId : r.id, cuve ? r.id : '', designation,
                valeurs.join(' · '), nettoyages.join(' · '), !parent ? 'Contrôle introuvable' : !date ? 'Date inconnue' : '']
        };
    }).sort((a, b) => b.date.localeCompare(a.date) || String(a.cells[1]).localeCompare(String(b.cells[1])) || a.origine.localeCompare(b.origine));
    return {
        nombres, lignes,
        cols: ['Type', 'ID contrôle', 'ID cuve', 'Détail', 'Mesures', 'Équipe de nettoyage', 'À vérifier']
    };
};

const hygieneArchivesHtml = (archives, periode = '') => {
    const { nombres, cols } = archives;
    const lignes = archives.lignes.filter(l => l.date.startsWith(periode));
    if (!lignes.length) return '';
    return `
        <section class="stock-section">
            <h2 class="stock-section-title">Anciens relevés · lecture seule</h2>
            <p>Historique complet · ${dashPlural(nombres.controle, 'contrôle')} · ${dashPlural(nombres.cuve, 'cuve')} dans l’ancien format.
                Format actuel · ${dashPlural(nombres.production, 'production')} · ${dashPlural(nombres.mesure, 'mesure')}.</p>
            <p class="text-muted">La date est celle du contrôle. Les nettoyages collectifs et les mesures restent tels qu’ils ont été saisis.</p>
            <div class="table-container hyg-table-wrap">
                <table class="hyg-table hyg-table--fiche">
                    <thead><tr><th scope="col">Date du contrôle</th>${cols.map(col => `<th scope="col">${escapeHtml(col)}</th>`).join('')}</tr></thead>
                    <tbody>${lignes.map(l => `<tr><td data-label="Date du contrôle">${escapeHtml(hygFmtJour(l.date))}</td>
                        ${l.cells.map((x, i) => `<td data-label="${escapeHtml(cols[i])}">${escapeHtml(x || '—')}</td>`).join('')}
                    </tr>`).join('')}</tbody>
                </table>
            </div>
        </section>`;
};

const hygieneHistoriqueHtml = () => {
    const tout = hygieneTout();
    const mesures = hygieneMesures(tout);
    const aromes = DB.get('aromes') || [];
    const etats = hygieneProductions(tout).map(p => hygieneEtat(p, mesures));
    return `
        ${hygieneArchivesHtml(hygieneArchives(tout))}
        <section class="stock-section" aria-labelledby="hygHistTitle">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="hygHistTitle">Productions contrôlées</h2>
                <span class="stock-section-meta">${escapeHtml(dashPlural(etats.length, 'production'))}</span>
            </div>
            ${etats.length ? `
            <ul class="hyg-cartes seulement-mobile">${etats.map(hygieneCarteHtml).join('')}</ul>
            <div class="table-container hyg-table-wrap seulement-bureau">
                <table class="hyg-table hyg-table--hist">
                    <thead><tr>
                        <th scope="col">Date</th><th scope="col">Cuves</th>
                        <th scope="col">Contenu ${escapeHtml(HYGIENE_REGLES.temp.limite)}</th>
                        <th scope="col">Têtes ${escapeHtml(HYGIENE_REGLES.tete.limite)}</th>
                        <th scope="col">pH ${escapeHtml(HYGIENE_REGLES.ph.limite)}</th>
                        <th scope="col">Lave-vaisselle</th><th scope="col">Nettoyages</th>
                        <th scope="col"><span class="dash-sr">Actions</span></th>
                    </tr></thead>
                    <tbody>${etats.map(e => hygieneHistoriqueLigneHtml(e, aromes)).join('')}</tbody>
                </table>
            </div>` : '<div class="commande-empty">Aucune production contrôlée.</div>'}
        </section>`;
};

// Même contenu que le tableau de la fenêtre, sur téléphone : un bloc par cuve, une
// colonne par contrôle. Le nom n'est répété que si plusieurs personnes ont mesuré.
const hygieneDetailTelHtml = (etat, idDe, multiFournees) => {
    const { prod } = etat;
    const equipe = [...new Set(etat.mesures.map(m => m.par).filter(Boolean))];
    const aromes = DB.get('aromes') || [];
    const par = (m) => (equipe.length > 1 && m?.par ? `<span class="hyg-meta">${escapeHtml(m.par)}</span>` : '');
    const vide = '<span class="hyg-tel-vide">—</span>';
    const valeurs = (k, essais) => (essais.length
        ? essais.map(e => `<strong class="hyg-val-cell${hygConforme(k, e.valeur) ? '' : ' is-bad'}">${escapeHtml(hygFmtValeur(k, e.valeur))}</strong>`).join('') + par(hygDernier(essais))
        : vide);
    const fait = (m) => (m ? `<strong class="hyg-val-cell">Fait</strong>${par(m)}${m.remarque ? `<span class="hyg-meta">${escapeHtml(m.remarque)}</span>` : ''}` : vide);
    const bloc = (titre, aside, cases) => `
            <section class="hyg-tel-bloc">
                <h4>${titre}${aside ? `<span>${escapeHtml(aside)}</span>` : ''}</h4>
                <dl style="--n:${cases.length}">${cases.map(([label, html]) => `<div><dt>${escapeHtml(label)}</dt><dd>${html}</dd></div>`).join('')}</dl>
            </section>`;
    const [resume, ton] = hygieneResume(etat);
    const date = prod.cloture ? `Terminée le ${formatDate(prod.cloture)}` : '';
    return `
        <div class="fiche hyg-tel seulement-mobile">
            <p class="fiche-etat${ton ? ` is-${ton}` : ''}">${escapeHtml(resume.charAt(0).toUpperCase() + resume.slice(1))}</p>
            ${date || equipe.length ? `<p class="fiche-etat">${escapeHtml([date, equipe.join(', ')].filter(Boolean).join(' · '))}</p>` : ''}
            ${(Array.isArray(prod.reouvertures) ? prod.reouvertures : []).map(x => `<p class="fiche-etat">${escapeHtml(`Rouverte le ${formatDate(x.date)}`)}</p>`).join('')}
            ${etat.cuves.map(c => bloc(
        `<span class="aroma-tile-dot" style="background:${safeColor(hygieneCouleurArome(c.cuve.arome, aromes))}"></span>${escapeHtml(c.cuve.arome || '?')}`,
        [idDe(c.cuve) ? `#${idDe(c.cuve)}` : '', hygieneCuveNom(c.cuve, multiFournees), prodFmtL(c.cuve.litres)].filter(Boolean).join(' · '),
        [['Contenu', valeurs('temp', c.temp)], ['Tête', valeurs('tete', c.tete)], ['pH', valeurs('ph', c.ph)], ['Nettoyage', fait(c.net)]])).join('')}
            ${bloc('Lave-vaisselle', '', HYGIENE_LV_MOMENTS.map(([k, label]) => [label, valeurs('lv', etat.lv[k])]))}
            ${bloc('Sol', '', [['Récuré', fait(etat.sol)]])}
        </div>`;
};

// Fenêtre de détail : toutes les valeurs d'une production, cuve par cuve
const showHygieneDetails = (id) => {
    const tout = hygieneTout();
    const prod = hygieneProductions(tout).find(p => p.id === id);
    if (!prod) { showToast('Production introuvable', 'error'); return; }
    const etat = hygieneEtat(prod, hygieneMesures(tout));
    const lots = hygieneLotsDuJour(prod.date);
    const numeros = hygieneNumerosDuJour(prod.date);
    const multiFournees = new Set(prod.cuves.map(c => Number(c.fournee) || 1)).size > 1;
    const valeurs = (k, essais) => (essais.length
        ? essais.map(e => `<span class="hyg-val-cell${hygConforme(k, e.valeur) ? '' : ' is-bad'}">${escapeHtml(hygFmtValeur(k, e.valeur))}</span>`).join(' → ')
          + (hygDernier(essais).par ? `<div class="hyg-meta">${escapeHtml(hygDernier(essais).par)}</div>` : '')
        : '—');
    const fait = (m) => (m ? `${escapeHtml(m.par || 'Fait')}${m.remarque ? `<div class="hyg-meta">${escapeHtml(m.remarque)}</div>` : ''}` : '—');
    const idDe = (cuve) => hygieneCuveIdLot(prod, cuve, numeros) || [...(lots.get(cuve.arome) || [])].join(', ');
    modal.show(`Contrôles · ${hygFmtJour(prod.date)}`, `
        ${hygieneDetailTelHtml(etat, idDe, multiFournees)}
        <div class="seulement-bureau">
        <div class="workflow-summary">
            <div><span>Confirmée</span><strong>${escapeHtml(prod.confirmeLe ? formatDate(prod.confirmeLe) : '—')}</strong></div>
            <div><span>Terminée</span><strong>${escapeHtml(prod.cloture ? formatDate(prod.cloture) : 'En cours')}</strong></div>
            <div><span>Contrôles</span><strong>${escapeHtml(`${etat.faits}/${etat.total}${etat.hors ? ` · ${etat.hors} hors limite` : ''}`)}</strong></div>
        </div>
        <div class="table-container hyg-table-wrap">
            <table class="hyg-table hyg-table--detail">
                ${Array.isArray(prod.reouvertures) && prod.reouvertures.length ? `<caption>${prod.reouvertures.map(r =>
                    `Clôture le ${escapeHtml(formatDateTime(r.cloture))} · Réouverture le ${escapeHtml(formatDateTime(r.date))}`
                ).join('<br>')}</caption>` : ''}
                <thead><tr>
                    <th scope="col">Cuve</th><th scope="col">ID</th>
                    <th scope="col">Contenu</th><th scope="col">Tête</th><th scope="col">pH</th><th scope="col">Nettoyage</th>
                </tr></thead>
                <tbody>${etat.cuves.map(c => `
                    <tr>
                        <td data-label="Cuve"><strong>${escapeHtml(hygieneCuveNom(c.cuve, multiFournees))}</strong><div class="hyg-meta">${escapeHtml(`${c.cuve.arome || '?'} · ${prodFmtL(c.cuve.litres)}`)}</div></td>
                        <td data-label="ID">${escapeHtml(idDe(c.cuve) || '—')}</td>
                        <td data-label="Contenu">${valeurs('temp', c.temp)}</td>
                        <td data-label="Tête">${valeurs('tete', c.tete)}</td>
                        <td data-label="pH">${valeurs('ph', c.ph)}</td>
                        <td data-label="Nettoyage">${fait(c.net)}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>
        <div class="hyg-detail-annexes">
            ${HYGIENE_LV_MOMENTS.map(([k, label]) => `<div><span>${escapeHtml(`Lave-vaisselle, ${label.toLowerCase()}`)}</span><strong>${valeurs('lv', etat.lv[k])}</strong></div>`).join('')}
            <div><span>Sol récuré</span><strong>${fait(etat.sol)}</strong></div>
        </div>
        </div>
    `, `${hygieneActionRetirer(etat, 'btn btn-ghost btn-ghost-danger seulement-mobile')}
        <button type="button" class="btn btn-secondary" data-click="close-modal">Fermer</button>
        ${hygieneActionProduction(etat, 'btn btn-primary seulement-mobile')}`, 'large');
};

// Les 7 fiches : mêmes titres que les modèles Word, colonnes reprises (+ cuve, arôme, par)
const hygieneFiches = (periode) => {
    const tout = hygieneTout();
    const mesures = hygieneMesures(tout).filter(m => String(m.date || '').startsWith(periode));
    const prods = new Map(hygieneProductions(tout).map(p => [p.id, p]));
    const cuveDe = (m) => prods.get(m.productionId)?.cuves.find(c => c.id === m.cuveId) || null;
    const numerosParJour = new Map();
    const idCuve = (m) => {
        const prod = prods.get(m.productionId);
        const c = cuveDe(m);
        if (!prod || !c) return '—';
        if (!numerosParJour.has(prod.date)) numerosParJour.set(prod.date, hygieneNumerosDuJour(prod.date));
        return hygieneCuveIdLot(prod, c, numerosParJour.get(prod.date)) || '—';
    };
    const de = (k) => mesures.filter(m => m.controle === k);
    const val = (k) => (m) => ({ k, v: m.valeur });
    const cuve = (m) => cuveDe(m)?.poste || '—';
    const arome = (m) => cuveDe(m)?.arome || '—';
    const par = (m) => m.par || '—';
    const remarque = (m) => m.remarque || '';
    const moment = (m) => HYGIENE_LV_MOMENTS.find(([k]) => k === m.moment)?.[1] || '—';
    const heure = m => m.heure && Number.isFinite(Date.parse(m.heure))
        ? new Date(m.heure).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
    const fiche = (id, titre, feuille, regle, cols, cellules) => {
        const surCuve = HYGIENE_ETAPES.includes(id);
        const entete = surCuve ? ['Heure', 'Fournée', 'ID cuve'] : ['Heure'];
        return {
            id, titre, feuille, regle, cols: [...entete, ...cols],
            lignes: de(id).map(m => ({
                m, cells: [heure(m), ...(surCuve ? [cuveDe(m)?.fournee ?? '—', idCuve(m)] : []), ...cellules.map(f => f(m))]
            }))
        };
    };
    return [
        fiche('temp', 'Températures du contenu des cuves', 'Contenu des cuves', HYGIENE_REGLES.temp,
            ['Cuve', 'Arôme', 'Température mesurée', 'Par'], [cuve, arome, val('temp'), par]),
        fiche('tete', 'Températures des têtes de bouteilles', 'Têtes de bouteilles', HYGIENE_REGLES.tete,
            ['Cuve', 'Arôme', 'Température mesurée', 'Par'], [cuve, arome, val('tete'), par]),
        fiche('ph', 'pH', 'pH', HYGIENE_REGLES.ph,
            ['Cuve', 'Arôme', 'pH mesuré', 'Par'], [cuve, arome, val('ph'), par]),
        fiche('lv', 'Températures du lave-vaisselle', 'Lave-vaisselle', HYGIENE_REGLES.lv,
            ['Mesure', 'Température mesurée', 'Par'], [moment, val('lv'), par]),
        fiche('net', 'Nettoyages cuves', 'Nettoyages cuves', null,
            ['Cuve', 'Arôme', 'Nettoyé par', 'Remarque'], [cuve, arome, par, remarque]),
        fiche('sol', 'Nettoyages sol', 'Nettoyages sol', null,
            ['Nettoyé par', 'Remarque'], [par, remarque]),
        fiche('piece', 'Températures de la pièce', 'Pièce', HYGIENE_REGLES.piece,
            ['Température', 'Par'], [val('piece'), par])
    ];
};

const hygieneFicheLimite = (f) => (f.regle
    ? `Point ${f.regle.point} · ${f.regle.limite}${f.id === 'piece' ? ' · hebdomadaire' : ''}`
    : f.id === 'sol' ? 'Après chaque production' : 'Après chaque utilisation');

// Périodes proposées : années et mois qui ont des mesures, plus le mois courant
const hygienePeriodes = (mesures = hygieneMesures()) => {
    const mois = new Set([...mesures, ...hygieneArchives().lignes].map(m => String(m.date || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)));
    mois.add(getLocalDateISOString().slice(0, 7));
    const annees = [...new Set([...mois].map(m => m.slice(0, 4)))].sort().reverse();
    return annees.flatMap(a => [
        ...[...mois].filter(m => m.startsWith(a)).sort().reverse().map(m => ({ value: m, label: hygMoisLabel(m) })),
        { value: a, label: `Année ${a}` }
    ]);
};
const hygienePeriodeCourante = (periodes = hygienePeriodes()) => {
    const choisie = DB.getFilter('hygiene_periode');
    return periodes.some(p => p.value === choisie) ? choisie : getLocalDateISOString().slice(0, 7);
};
const hygienePeriodeLabel = (periode) => (periode.length === 4 ? `Année ${periode}` : hygMoisLabel(periode));

const hygieneFichesHtml = (periode) => {
    const fiches = hygieneFiches(periode);
    const cellule = (x, col) => {
        if (x && typeof x === 'object') {
            const ok = hygConforme(x.k, x.v);
            return `<td data-label="${escapeHtml(col)}" class="hyg-col-num"><span class="hyg-val-cell${ok ? '' : ' is-bad'}">${escapeHtml(hygFmtValeur(x.k, x.v))}</span>${ok ? '' : ' <span class="dash-chip is-danger">Hors limite</span>'}</td>`;
        }
        return `<td data-label="${escapeHtml(col)}">${escapeHtml(x || '')}</td>`;
    };
    return fiches.map(f => `
        <section class="stock-section" aria-labelledby="${escapeHtml(`hygFiche-${f.id}`)}">
            <div class="stock-section-head">
                <h2 class="stock-section-title" id="${escapeHtml(`hygFiche-${f.id}`)}">${escapeHtml(f.titre)}</h2>
                <span class="stock-section-meta">${escapeHtml(`${hygieneFicheLimite(f)} · ${dashPlural(f.lignes.length, 'entrée')}`)}</span>
            </div>
            ${f.lignes.length ? `
            <div class="table-container hyg-table-wrap">
                <table class="hyg-table hyg-table--fiche">
                    <thead><tr><th scope="col">Date</th>${f.cols.map(c => `<th scope="col"${/Température|pH/.test(c) ? ' class="hyg-col-num"' : ''}>${escapeHtml(c)}</th>`).join('')}</tr></thead>
                    <tbody>${f.lignes.map(l => `
                        <tr>
                            <td data-label="Date" class="hyg-col-date">${escapeHtml(formatDate(`${l.m.date}T12:00:00`))}</td>
                            ${l.cells.map((x, j) => cellule(x, f.cols[j])).join('')}
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>` : `<div class="commande-empty">${escapeHtml(`Aucune entrée en ${hygienePeriodeLabel(periode).toLowerCase()}.`)}</div>`}
        </section>`).join('') + hygieneArchivesHtml(hygieneArchives(), periode);
};

// Export Excel : une feuille par fiche, en-tête repris des modèles Word
const exporterFichesHygiene = async () => {
    if (typeof XLSX === 'undefined') {
        showToast('Erreur: Bibliothèque Excel non chargée', 'error');
        return;
    }
    const periode = hygienePeriodeCourante();
    const fiches = hygieneFiches(periode);
    const wb = XLSX.utils.book_new();
    fiches.forEach(f => {
        const entete = ['Date', ...f.cols, ...(f.regle ? ['Conforme'] : [])];
        const lignes = f.lignes.map(l => {
            const valeur = l.cells.find(x => x && typeof x === 'object');
            return [
                formatDate(`${l.m.date}T12:00:00`),
                ...l.cells.map(x => (x && typeof x === 'object' ? x.v : x || '')),
                ...(f.regle ? [valeur && hygConforme(valeur.k, valeur.v) ? 'oui' : 'non'] : [])
            ];
        });
        const ws = XLSX.utils.aoa_to_sheet([
            [`${f.titre} – ThéCol`],
            [f.regle ? `Point n° ${f.regle.point} de l'analyse de danger · ${f.regle.limite}${f.id === 'piece' ? ' · hebdomadaire' : ''}` : hygieneFicheLimite(f)],
            [`Période : ${hygienePeriodeLabel(periode)}`],
            [],
            entete,
            ...lignes
        ]);
        ws['!cols'] = entete.map(c => ({ wch: Math.max(10, c.length + 4) }));
        XLSX.utils.book_append_sheet(wb, ws, f.feuille);
    });
    const archives = hygieneArchives();
    const lignes = archives.lignes.filter(l => l.date.startsWith(periode));
    if (lignes.length) {
        const ws = XLSX.utils.aoa_to_sheet([
            ['Date du contrôle', ...archives.cols],
            ...lignes.map(l => [hygFmtJour(l.date), ...l.cells.map(v => String(v ?? ''))])
        ]);
        ws['!cols'] = [24, 14, 26, 26, 42, 60, 46, 24].map(wch => ({ wch }));
        XLSX.utils.book_append_sheet(wb, ws, 'Anciens relevés');
    }
    if (await exporterClasseurExcel(wb, `hygiene_fiches_${periode}.xlsx`)) showToast('Export Excel des fiches réussi');
};

const renderHygiene = () => {
    const vue = ['historique', 'fiches'].includes(DB.getFilter('hygiene_vue')) ? DB.getFilter('hygiene_vue') : 'productions';
    const segment = (value, label) => `
        <button type="button" class="segment${vue === value ? ' active' : ''}" data-click="set-filter" data-name="hygiene_vue" data-render="renderHygiene"
                data-value="${value}" aria-pressed="${vue === value}">${escapeHtml(label)}</button>`;
    const lead = `<div class="segmented-filter" role="group" aria-label="Vue">${segment('productions', 'Productions')}${segment('historique', 'Historique')}${segment('fiches', 'Fiches de contrôle')}</div>`;
    let actions = '';
    let corps;
    if (vue === 'fiches') {
        const periodes = hygienePeriodes();
        const periode = hygienePeriodeCourante(periodes);
        actions = `
            <select class="hyg-periode" data-change="hyg-periode" aria-label="Période">
                ${periodes.map(p => `<option value="${escapeHtml(p.value)}"${p.value === periode ? ' selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-primary" data-click="hyg-export">Exporter</button>`;
        corps = hygieneFichesHtml(periode);
    } else {
        const archives = vue === 'productions' ? hygieneArchives().lignes.length : 0;
        const rappel = archives ? `<p class="text-muted">${dashPlural(archives, 'ancien relevé', 'anciens relevés')} en lecture seule dans l’historique.</p>` : '';
        corps = vue === 'historique' ? hygieneHistoriqueHtml() : rappel + hygieneProductionsVueHtml();
    }
    safeRender(`${pageToolbar(actions, lead)}${corps}`);
    hygieneApresRendu();
};

// --- Actions ---

CLICK_HANDLERS['hyg-confirmer'] = () => confirmerProductionHygiene();
CLICK_HANDLERS['hyg-par'] = (el) => {
    DB.setFilter('hygiene_par', el.getAttribute('data-id'));
    rafraichirHygiene();
};
CLICK_HANDLERS['hyg-mesure'] = (el) => {
    const cle = el.getAttribute('data-cle');
    const input = el.closest('form')?.querySelector('input');
    if (enregistrerMesureHygiene(cle, input?.value)) rafraichirHygiene();
    else input?.focus();
};
CLICK_HANDLERS['hyg-fait'] = (el) => {
    const input = el.closest('form')?.querySelector('input');
    if (enregistrerMesureHygiene(el.getAttribute('data-cle'), null, input?.value)) rafraichirHygiene();
};
CLICK_HANDLERS['hyg-refaire'] = (el) => {
    hygieneRefaire = el.getAttribute('data-cle');
    rafraichirHygiene(hygieneRefaire);
};
// Depuis la fenêtre de détail (téléphone), l'action la ferme d'abord
const fermerHygieneDetails = (el) => { if (el.closest('#modalContainer')) modal.hide(); };
CLICK_HANDLERS['hyg-terminer'] = (el) => { fermerHygieneDetails(el); terminerProductionHygiene(el.getAttribute('data-id')); };
CLICK_HANDLERS['hyg-rouvrir'] = (el) => { fermerHygieneDetails(el); rouvrirProductionHygiene(el.getAttribute('data-id')); };
CLICK_HANDLERS['hyg-supprimer'] = (el) => { fermerHygieneDetails(el); supprimerProductionHygiene(el.getAttribute('data-id')); };
CLICK_HANDLERS['hyg-details'] = (el) => showHygieneDetails(el.getAttribute('data-id'));
CLICK_HANDLERS['hyg-export'] = () => exporterFichesHygiene();
CHANGE_HANDLERS['hyg-periode'] = (el) => {
    DB.setFilter('hygiene_periode', el.value);
    renderHygiene();
};
