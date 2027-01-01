// =============================================================================
// Étiquettes (v15.4, demande de Philippe) : chaque étiquette de l'inventaire est
// reliée à un arôme × format, ou au bouchon de chaque bouteille. Elles sont collées
// juste avant la livraison : la livraison d'une commande et la vente directe les
// retirent du stock, qui s'arrête à 0 et ne bloque jamais rien.
// =============================================================================

const motsEtiquette = (texte) => String(texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).map(m => m.replace(/s$/, ''))
    .filter(m => m && !['a', 'au', 'aux', 'de', 'du', 'et', 'la', 'le', 'bouteille', 'etiquette'].includes(m));

// « etiquette » sur la fiche : choix à la main (« bouchon », « aucune » ou
// « aromeId|formatId ») ; sans choix, l'étiquette se reconnaît à son nom, en pièces
const isEtiquette = (item) => {
    if (!item || item.categorie === 'equipement' || item.etiquette === 'aucune') return false;
    return !!item.etiquette || (/^etiquettes?/.test(normalizeName(item.nom)) && normalizeUnit(item.unite) === 'pcs');
};

// Bouteille ou bouchon que l'étiquette habille : { aromeId, formatId }, { bouchon: true }
// ou null. « Etiquette 25cl mûres sauvages » → Mûre sauvage 25cl : les mots du nom
// doivent désigner un seul arôme.
const etiquetteLien = (item, aromes = DB.get('aromes') || [], formats = DB.get('formats') || []) => {
    if (!isEtiquette(item)) return null;
    if (item.etiquette === 'bouchon') return { bouchon: true };
    const [aromeId, formatId] = String(item.etiquette || '').split('|');
    if (aromes.some(a => a.id === aromeId) && formats.some(f => f.id === formatId)) return { aromeId, formatId };

    const mots = motsEtiquette(item.nom);
    if (mots.includes('bouchon')) return { bouchon: true };
    const taille = /(\d+)\s*(cl|l)\b/i.exec(item.nom);
    const cl = taille && Number(taille[1]) * (taille[2].toLowerCase() === 'l' ? 100 : 1);
    const format = formats.find(f => cl && Number(f.contenanceCl) === cl);
    const parfum = taille ? motsEtiquette(item.nom.replace(taille[0], ' ')) : [];
    if (!format || !parfum.length) return null;
    const inclus = (a, b) => a.every(m => b.includes(m));
    const proches = aromes.map(arome => ({ arome, mots: motsEtiquette(arome.nom) }))
        .filter(x => x.mots.length && (inclus(parfum, x.mots) || inclus(x.mots, parfum)));
    const exacts = proches.filter(x => x.mots.length === parfum.length);
    const choix = exacts.length ? exacts : proches;
    const actifs = choix.filter(x => x.arome.actif !== false);
    const retenus = choix.length > 1 ? actifs : choix;
    return retenus.length === 1 ? { aromeId: retenus[0].arome.id, formatId: format.id } : null;
};

// Étiquettes de l'inventaire par article vendu (« aromeId|formatId »), et celles de bouchon
const indexEtiquettes = (items = DB.get('inventaire') || []) => {
    const aromes = DB.get('aromes') || [];
    const formats = DB.get('formats') || [];
    const index = { bouteilles: new Map(), bouchon: null };
    items.forEach(item => {
        const lien = etiquetteLien(item, aromes, formats);
        if (!lien) return;
        const cle = `${lien.aromeId}|${lien.formatId}`;
        if (lien.bouchon) index.bouchon ||= item;
        else if (!index.bouteilles.has(cle)) index.bouteilles.set(cle, item);
    });
    return index;
};

// Étiquettes à coller sur des bouteilles ([{ aromeId, formatId, quantite }]) :
// itemId → nombre, une étiquette d'arôme et une de bouchon par bouteille
const besoinsEtiquettes = (bouteilles, index = indexEtiquettes()) => {
    const formats = DB.get('formats') || [];
    const besoins = new Map();
    bouteilles.forEach(b => {
        const quantite = Number(b.quantite) || 0;
        const formatId = resolveCommandeFormat(b, formats)?.format.id || b.formatId;
        [index.bouteilles.get(`${b.aromeId}|${formatId}`), index.bouchon].forEach(item => {
            if (item && quantite > 0) besoins.set(item.id, (besoins.get(item.id) || 0) + quantite);
        });
    });
    return besoins;
};

// Seuil d'alerte d'un article : 250 pour une étiquette sans seuil choisi (v15.4, choix
// de Philippe) ; « sansAlerte » quand il a été remis à 0 sur la fiche
const invSeuil = (item) => {
    const seuil = Number(item?.seuilAlerte) || 0;
    return seuil > 0 || item?.sansAlerte || !isEtiquette(item) ? seuil : CONSTANTS.ETIQUETTE_SEUIL;
};

// Retrait d'étiquettes, collées puis gâchées : stock restant (jamais sous 0) et trace
// [{ itemId, article, quantite, prixUnitaire?, gachee?, horsStock? }]
const retirerEtiquette = (item, quantite, gachees = 0) => {
    const prix = prixAchatDansUnite(item, 'pcs');
    const ligne = { itemId: item.id, article: item.nom, ...(estMontantConnu(prix) ? { prixUnitaire: prix } : {}) };
    const trace = [];
    let stock = invStockDepart(item);
    [[quantite, {}], [gachees, { gachee: true }]].forEach(([n, extra]) => {
        const pris = Math.min(stock, n);
        stock = arrondiInv(stock - pris);
        if (pris > 0) trace.push({ ...ligne, quantite: pris, ...extra });
        if (pris < n) trace.push({ ...ligne, quantite: arrondiInv(n - pris), ...extra, horsStock: true });
    });
    return { stock, trace };
};

// Coût des étiquettes retirées ; « manquants » : celles sans prix d'achat
const coutEtiquettes = (trace = []) => ({
    cout: trace.reduce((s, t) => s + t.quantite * (t.prixUnitaire || 0), 0),
    manquants: [...new Set(trace.filter(t => !estMontantConnu(t.prixUnitaire)).map(t => t.article))]
});

// Une fiche d'inventaire à vérifier ou en attente d'envoi ne retient ni vente ni
// livraison : ses étiquettes ne sont alors pas retirées (et un message le dit)
const etiquetteModifiable = (itemId) => !V11._memoryProtectedTables.has('inventaire')
    && !v11GetInvalidTables().includes('inventaire') && !getDirtyTables().includes('inventaire')
    && !v11PendingRecords(v11GetQueue().filter(op => op.blockedReason || !v11Groupe(op)))
        .some(op => op.table === 'inventaire' && op.recordId === itemId);

const avertirEtiquettesIgnorees = (noms) => {
    if (noms.length) showToast(`Stock non modifié pour ${noms.join(', ')} : la fiche attend la synchronisation. Ajustez-le dans l’Inventaire.`, 'warning');
};

// Bouteilles d'un lot, désignées comme dans une commande (arôme et format par id)
const bouteillesDuLot = (lot, quantite) => {
    const arome = (DB.get('aromes') || []).find(a => normalizeName(a.nom) === normalizeName(lot.arome));
    const format = (DB.get('formats') || []).find(f => normalizeName(f.nom) === normalizeName(lot.format));
    return arome && format ? [{ aromeId: arome.id, formatId: format.id, quantite }] : [];
};

// Vente directe : étiquettes retirées de « items » (table inventaire, modifiée ici)
const retirerEtiquettesVente = (items, bouteilles) => {
    const trace = [];
    const ignorees = [];
    besoinsEtiquettes(bouteilles, indexEtiquettes(items)).forEach((quantite, id) => {
        const item = items.find(i => i.id === id);
        if (!etiquetteModifiable(id)) { ignorees.push(item.nom); return; }
        const retrait = retirerEtiquette(item, quantite);
        item.quantite = retrait.stock;
        trace.push(...retrait.trace);
    });
    return { trace, ignorees };
};

// Livraison annulée : les étiquettes collées reviennent au stock, pas les gâchées ni
// celles qui n'y étaient pas. Renvoie true si « items » (modifiée ici) a changé.
const rendreEtiquettes = (items, trace = []) => {
    let change = false;
    const ignorees = [];
    trace.filter(t => !t.gachee && !t.horsStock).forEach(t => {
        const item = items.find(i => i.id === t.itemId);
        if (!item) return;
        if (!etiquetteModifiable(item.id)) { ignorees.push(item.nom); return; }
        item.quantite = arrondiInv(invStockDepart(item) + t.quantite);
        change = true;
    });
    return { change, ignorees };
};

// Étiquettes d'une livraison, lues sur le serveur dans sa transaction (avant toute écriture)
const lireEtiquettesLivraison = async (transaction, bouteilles, gachees = {}) => {
    const enAttente = new Set(v11PendingRecords().filter(op => op.table === 'inventaire').map(op => op.recordId));
    const noms = new Map((DB.get('inventaire') || []).map(i => [i.id, i.nom]));
    const resultat = { ecritures: [], trace: [], ignorees: [] };
    const lectures = await Promise.all([...besoinsEtiquettes(bouteilles)].map(async ([id, quantite]) => {
        if (enAttente.has(id) || !etiquetteModifiable(id)) return { id };
        const ref = v11GetRecordRef('inventaire', id);
        const snap = await transaction.get(ref);
        const item = snap.exists() ? snap.data()?.record : null;
        return { id, ref, quantite, item: item?.id === id && Number.isFinite(Number(item.quantite)) ? item : null };
    }));
    lectures.forEach(({ id, ref, quantite, item }) => {
        if (!item) { resultat.ignorees.push(noms.get(id)); return; }
        const { stock, trace } = retirerEtiquette(item, quantite, gachees[id]);
        resultat.ecritures.push({ id, ref, apres: { ...item, quantite: stock } });
        resultat.trace.push(...trace);
    });
    return resultat;
};

// --- Fenêtre de livraison ---

// Étiquettes des bouteilles saisies : besoin, gâchées, ce qui manque ou reste
const etiquettesLivraison = () => {
    const items = DB.get('inventaire') || [];
    const bouteilles = livraisonState.lignes.map(l => ({ aromeId: l.aromeId, formatId: l.formatId, quantite: livraisonTotalLigne(l) }));
    return [...besoinsEtiquettes(bouteilles, indexEtiquettes(items))].map(([id, besoin]) => {
        const item = items.find(i => i.id === id);
        const gachees = livraisonState.gachees[id] || 0;
        const reste = invStockDepart(item) - besoin - gachees;
        return { id, item, besoin, gachees, reste: Math.max(0, reste), manque: Math.max(0, -reste) };
    });
};

const etiquettesLivraisonResume = (lignes) => {
    const manque = lignes.reduce((s, l) => s + l.manque, 0);
    return manque > 0 ? `<span class="liv-statut is-danger">il en manque ${escapeHtml(twinFmtInt(manque))}</span>`
        : `<span class="liv-statut">${escapeHtml(twinFmtInt(lignes.reduce((s, l) => s + l.besoin + l.gachees, 0)))}</span>`;
};

const etiquetteLivraisonInfo = ({ besoin, reste, manque }) => `${twinFmtInt(besoin)} · ${manque > 0
    ? `<span class="is-danger">manque ${escapeHtml(twinFmtInt(manque))}</span>` : `reste ${escapeHtml(twinFmtInt(reste))}`}`;

// « saisie » : on tape dans un champ de la liste, qui n'est alors pas redessinée
const majEtiquettesLivraison = (saisie = false) => {
    const bloc = document.getElementById('livEtiquettes');
    if (!bloc || !livraisonState) return;
    const lignes = etiquettesLivraison();
    bloc.hidden = lignes.length === 0;
    document.getElementById('livEtiquettesResume').innerHTML = etiquettesLivraisonResume(lignes);
    if (saisie) {
        lignes.forEach(l => {
            const info = [...bloc.querySelectorAll('[data-info]')].find(e => e.dataset.info === l.id);
            if (info) info.innerHTML = etiquetteLivraisonInfo(l);
        });
        return;
    }
    document.getElementById('livEtiquettesListe').innerHTML = lignes.map(l => `<li>
        <span class="liv-etiq-nom">${escapeHtml(invMajuscule(l.item.nom))}<small data-info="${escapeHtml(l.id)}">${etiquetteLivraisonInfo(l)}</small></span>
        <label>gâchées <input type="number" min="0" step="1" inputmode="numeric" value="${l.gachees || ''}" data-id="${escapeHtml(l.id)}"
            aria-label="${escapeHtml(`${l.item.nom} gâchées`)}" data-input="livraison-gachees"></label>
    </li>`).join('');
};

const majLivraisonGachees = (input) => {
    if (!livraisonState) return;
    livraisonState.gachees[input.dataset.id] = Math.max(0, parseInt(input.value, 10) || 0);
    majEtiquettesLivraison(true);
};

const etiquettesLivraisonHtml = () => `<details id="livEtiquettes" class="liv-etiquettes" hidden>
    <summary>Étiquettes <span id="livEtiquettesResume"></span></summary>
    <ul id="livEtiquettesListe"></ul>
</details>`;

// --- Inventaire ---

// Étiquettes des commandes pas encore livrées (à produire ou produites)
const besoinsEtiquettesCommandes = (index) => besoinsEtiquettes((DB.get('commandes') || [])
    .filter(c => c.statut === 'en_attente' || c.statut === 'produite')
    .flatMap(c => getItems(c).filter(i => !i.enPlus)), index);

// Choix « Étiquette de » de la fiche d'un article
const choixEtiquetteHtml = (item) => {
    const aromes = (DB.get('aromes') || []).filter(a => a.actif !== false || item?.etiquette?.startsWith(`${a.id}|`))
        .sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
    const formats = trierFormatsProduction(DB.get('formats') || []);
    const auto = item ? etiquetteLien({ ...item, etiquette: undefined }) : null;
    const arome = auto && (DB.get('aromes') || []).find(a => a.id === auto.aromeId);
    const format = auto && formats.find(f => f.id === auto.formatId);
    const nomAuto = auto?.bouchon ? 'chaque bouchon' : arome && format ? `${arome.nom} ${format.nom}` : 'non reconnue';
    const option = (valeur, texte) => `<option value="${escapeHtml(valeur)}"${(item?.etiquette || '') === valeur ? ' selected' : ''}>${escapeHtml(texte)}</option>`;
    return `<div class="form-group" id="invEtiquetteRow" hidden>
        <label for="invEtiquette">Étiquette de</label>
        <select id="invEtiquette" name="etiquette">
            ${option('', item ? `D’après le nom (${nomAuto})` : 'D’après le nom')}
            ${option('bouchon', 'Chaque bouchon')}
            ${option('aucune', 'Aucune bouteille')}
            ${aromes.map(a => `<optgroup label="${escapeHtml(a.nom)}">${formats.map(f => option(`${a.id}|${f.id}`, `${a.nom} ${f.nom}`)).join('')}</optgroup>`).join('')}
        </select>
    </div>`;
};

// Le choix n'apparaît que pour un emballage nommé « étiquette » ou déjà relié
const brancherChoixEtiquette = (item) => {
    const nom = document.getElementById('invNom');
    const type = document.getElementById('invType');
    const actualiser = () => {
        document.getElementById('invEtiquetteRow').hidden = type.value !== 'emballage'
            || !(item?.etiquette || normalizeName(nom.value).includes('etiquette'));
    };
    nom.addEventListener('input', actualiser);
    type.addEventListener('change', actualiser);
    actualiser();
};

const appliquerChoixEtiquette = (item, formData) => {
    const choix = String(formData.get('etiquette') || '');
    if (choix && item.type === 'emballage') item.etiquette = choix;
    else delete item.etiquette;
};

// Grille arôme × format des étiquettes de bouteille (à la place d'une ligne par étiquette)
const etiquettesGrilleHtml = (index, besoin, visible) => {
    const aromes = DB.get('aromes') || [];
    const cles = [...index.bouteilles.keys()].map(cle => cle.split('|'));
    const formats = trierFormatsProduction((DB.get('formats') || []).filter(f => cles.some(([, id]) => id === f.id)));
    const lignes = aromes.filter(a => cles.some(([id]) => id === a.id))
        .map(arome => ({ arome, items: formats.map(f => index.bouteilles.get(`${arome.id}|${f.id}`)) }))
        .filter(l => l.items.some(i => i && visible(i)))
        .sort((a, b) => String(a.arome.nom).localeCompare(String(b.arome.nom), 'fr'));
    if (!lignes.length) return '';
    const cellule = (item) => {
        if (!item) return '<td>—</td>';
        const { stock, etat, texte } = invEtatArticle(item, besoin.get(item.id) || 0);
        return `<td><button type="button" class="etiq-case etiq-case--${etat}" data-click="fiche-article" data-id="${escapeHtml(item.id)}"
            aria-label="${escapeHtml([invMajuscule(item.nom), invFmtQte(stock, item.unite), texte].filter(Boolean).join(', '))}">
            <strong>${escapeHtml(invFmtNombre(stock))}</strong>${etat === 'manque' ? `<small>${escapeHtml(texte.replace(/ pcs$/, ''))}</small>` : ''}</button></td>`;
    };
    return `<div class="stock-group"><table class="etiq-grille">
        <thead><tr><th scope="col">Arôme</th>${formats.map(f => `<th scope="col">${escapeHtml(f.nom)}</th>`).join('')}</tr></thead>
        <tbody>${lignes.map(({ arome, items }) => `<tr>
            <th scope="row"><span class="aroma-tile-dot" style="background:${safeColor(arome.couleur)}"></span>${escapeHtml(arome.nom)}</th>
            ${items.map(cellule).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
};

// Section « Étiquettes » : la grille, puis les autres étiquettes (bouchons, dates, non reliées)
const inventaireEtiquettesHtml = (articles, index, visible, besoin, ecritures) => {
    const enGrille = new Set([...index.bouteilles.values()].map(i => i.id));
    const grille = etiquettesGrilleHtml(index, besoin, visible);
    const autres = articles.filter(i => !enGrille.has(i.id) && visible(i));
    if (!grille && !autres.length) return '';
    return `
            <section class="stock-section" aria-labelledby="invTitre-etiquettes">
                <div class="stock-section-head">
                    <h2 class="stock-section-title" id="invTitre-etiquettes">Étiquettes</h2>
                    <span class="stock-section-meta">${escapeHtml(invNombreArticles(articles.length))}</span>
                </div>
                ${grille}
                ${autres.length ? `<div class="stock-group"><ul class="inv-list">${autres.map(item => invRowHtml(item, besoin.get(item.id) || 0, ecritures)).join('')}</ul></div>` : ''}
            </section>`;
};
