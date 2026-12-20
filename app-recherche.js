// =============================================================================
// Recherche en direct (data-live-search) et suggestions sous les barres de
// recherche, communes au Stock, à l'Historique, aux Livraisons, à l'Inventaire
// et à la Comptabilité.
// =============================================================================

// Recherche « en direct » (Stock, Historique) : la saisie est gardée telle quelle
// (espaces, majuscules) et la vue n'est re-rendue qu'après une courte pause, jamais
// pendant une composition (clavier prédictif) ; le curseur est ensuite replacé.
// Champ : <input data-live-search="<filtre>">, filtre déclaré ci-dessous.
const LIVE_SEARCH_RENDERS = {
    stockQuery: () => renderStockLots(),
    histQuery: () => renderHistorique(),
    livraison_search: () => renderLivraisons(),
    inventaire_search: () => renderInventaire(),
    compta_recherche: () => renderComptabilite()
};
let liveSearchTimer = null;
const onLiveSearchInput = (el) => {
    const filterName = el.getAttribute('data-live-search');
    const render = LIVE_SEARCH_RENDERS[filterName];
    if (!render) return;
    DB.setFilter(filterName, el.value);
    clearTimeout(liveSearchTimer);
    if (el.__composing) return;
    liveSearchTimer = setTimeout(() => {
        const { id } = el;
        const hadFocus = document.activeElement === el;
        const pos = el.selectionStart;
        render();
        const input = id ? document.getElementById(id) : null;
        if (hadFocus && input && document.activeElement !== input) {
            input.focus();
            try { input.setSelectionRange(pos, pos); } catch (_) { /* champ sans sélection */ }
        }
    }, 250);
};
// Écouteurs délégués (il n'existe pas d'attribut oncompositionstart en HTML)
const initLiveSearch = () => {
    if (window.__liveSearchReady) return;
    window.__liveSearchReady = true;
    const champ = (e) => e.target.closest?.('[data-live-search]');
    document.addEventListener('input', (e) => { const el = champ(e); if (el) onLiveSearchInput(el); });
    document.addEventListener('compositionstart', (e) => { const el = champ(e); if (el) el.__composing = true; });
    document.addEventListener('compositionend', (e) => {
        const el = champ(e);
        if (!el) return;
        el.__composing = false;
        onLiveSearchInput(el);
    });
};

// --- Suggestions sous les barres de recherche (v14.7, choix de Philippe) ---
// Chaque champ data-live-search propose, pendant la frappe, les termes connus
// qui contiennent tous les mots tapés (article, lot, client, BL, écriture…).
// Clic, ou flèches puis Entrée, remplit le champ et filtre la page. La liste vit
// dans <body> en position fixe : le re-rendu de la page ne la détruit pas.
const SUGGESTIONS_MAX = 8;
const suggNorm = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const suggUniques = (liste) => {
    const vus = new Set();
    return liste.filter(s => {
        const k = suggNorm(s.label);
        if (!k || vus.has(k)) return false;
        vus.add(k);
        return true;
    });
};
const suggLots = () => (DB.get('lots') || []).map(l => ({
    label: formatLotNumero(getLotNumero(l)),
    sub: [l.arome, l.format].filter(Boolean).join(' ')
}));
const suggAromesFormats = () => [
    ...(DB.get('aromes') || []).map(a => ({ label: a.nom, sub: 'arôme' })),
    ...(DB.get('formats') || []).map(f => ({ label: f.nom, sub: 'format' }))
];
const suggClients = () => (DB.get('clients') || []).map(c => ({ label: getClientLabel(c), sub: 'client' }));
const SUGGESTIONS_SOURCES = {
    inventaire_search: () => {
        const items = DB.get('inventaire') || [];
        return [
            ...items.map(i => ({ label: invMajuscule(i.nom), sub: INV_TYPES[invTypeArticle(i)]?.label || '' })),
            ...items.flatMap(i => (i.lots || []).map(l => ({ label: l.numLot, sub: `lot de ${invMajuscule(i.nom)}` }))),
            ...items.flatMap(i => (i.lots || []).filter(l => l.fournisseur).map(l => ({ label: l.fournisseur, sub: 'fournisseur' })))
        ];
    },
    stockQuery: () => [...suggAromesFormats(), ...suggLots()],
    histQuery: () => [...suggAromesFormats(), ...suggLots(), ...suggClients()],
    livraison_search: () => [
        ...(DB.get('livraisons') || []).filter(l => blArchive(l) === livraisonsArchivesAffichees())
            .map(l => ({ label: `BL-${getBLNumero(l)}`, sub: l.dateBL ? formatDate(l.dateBL) : '' })),
        ...suggClients(),
        ...suggAromesFormats()
    ],
    compta_recherche: () => {
        const ex = typeof comptaExerciceCourant === 'function' ? comptaExerciceCourant() : null;
        const ecritures = (DB.get('compta_ecritures') || []).filter(e => !ex || e.annee === ex.annee)
            .sort((a, b) => (Number(b.ligne) || 0) - (Number(a.ligne) || 0));
        return [
            ...ecritures.map(e => ({ label: e.libelle || '', sub: `n° ${e.ligne} · ${comptaFmt(e.montant)} CHF` })),
            ...ecritures.map(e => ({ label: String(e.ligne), sub: e.libelle || '' }))
        ];
    }
};

const Suggestions = { liste: null, champId: null, filtre: null, items: [], actif: -1 };
const suggListe = () => {
    if (!Suggestions.liste) {
        const ul = document.createElement('ul');
        ul.className = 'search-suggestions';
        ul.id = 'searchSuggestions';
        ul.setAttribute('role', 'listbox');
        ul.hidden = true;
        ul.addEventListener('mousedown', (e) => {
            const li = e.target.closest('li[data-index]');
            e.preventDefault();
            if (li) suggChoisir(Number(li.getAttribute('data-index')));
        });
        document.body.appendChild(ul);
        Suggestions.liste = ul;
    }
    return Suggestions.liste;
};
const suggChamp = () => (Suggestions.champId ? document.getElementById(Suggestions.champId) : null);
const suggFermer = () => {
    const ul = Suggestions.liste;
    if (ul) ul.hidden = true;
    const champ = suggChamp();
    champ?.setAttribute('aria-expanded', 'false');
    champ?.removeAttribute('aria-activedescendant');
    Suggestions.items = [];
    Suggestions.actif = -1;
};
const suggPlacer = () => {
    const champ = suggChamp();
    const ul = Suggestions.liste;
    if (!champ || !ul || ul.hidden) return;
    const r = champ.getBoundingClientRect();
    if (!r.width) return suggFermer();
    ul.style.left = `${Math.round(r.left)}px`;
    ul.style.top = `${Math.round(r.bottom + 2)}px`;
    ul.style.width = `${Math.round(Math.max(r.width, 240))}px`;
};
const suggMarquer = () => {
    const ul = Suggestions.liste;
    const champ = suggChamp();
    [...ul.querySelectorAll('li[data-index]')].forEach((li, i) => li.setAttribute('aria-selected', String(i === Suggestions.actif)));
    const li = ul.querySelector(`li[data-index="${Suggestions.actif}"]`);
    if (li && champ) champ.setAttribute('aria-activedescendant', li.id);
    else champ?.removeAttribute('aria-activedescendant');
};
const suggOuvrir = (champ) => {
    const filtre = champ.getAttribute('data-live-search');
    const source = SUGGESTIONS_SOURCES[filtre];
    const mots = suggNorm(champ.value).split(' ').filter(Boolean);
    if (!source || !mots.length || !champ.id) return suggFermer();
    const valeur = suggNorm(champ.value);
    const trouves = suggUniques(source()).filter(s => {
        const t = suggNorm(`${s.label} ${s.sub || ''}`);
        return suggNorm(s.label) !== valeur && mots.every(m => t.includes(m));
    });
    // Ce qui commence par la saisie d'abord
    trouves.sort((a, b) => Number(!suggNorm(a.label).startsWith(mots[0])) - Number(!suggNorm(b.label).startsWith(mots[0])));
    Suggestions.items = trouves.slice(0, SUGGESTIONS_MAX);
    Suggestions.champId = champ.id;
    Suggestions.filtre = filtre;
    const ul = suggListe();
    if (!Suggestions.items.length) return suggFermer();
    ul.innerHTML = Suggestions.items.map((s, i) => `<li role="option" id="searchSugg${i}" data-index="${i}" aria-selected="false">
        <span class="search-suggestions-label">${escapeHtml(s.label)}</span>${s.sub ? `<span class="search-suggestions-sub">${escapeHtml(s.sub)}</span>` : ''}
    </li>`).join('');
    Suggestions.actif = -1;
    ul.hidden = false;
    champ.setAttribute('aria-autocomplete', 'list');
    champ.setAttribute('aria-controls', 'searchSuggestions');
    champ.setAttribute('aria-expanded', 'true');
    suggMarquer();
    suggPlacer();
};
const suggChoisir = (index) => {
    const s = Suggestions.items[index];
    const champ = suggChamp();
    if (!s || !champ) return;
    champ.value = s.label;
    suggFermer();
    champ.focus();
    onLiveSearchInput(champ);
};
const initSearchSuggestions = () => {
    if (window.__suggestionsReady) return;
    window.__suggestionsReady = true;
    const champ = (e) => e.target.closest?.('[data-live-search]');
    document.addEventListener('input', (e) => {
        const el = champ(e);
        if (el && !el.__composing) suggOuvrir(el);
    });
    document.addEventListener('compositionend', (e) => { const el = champ(e); if (el) suggOuvrir(el); });
    document.addEventListener('keydown', (e) => {
        const el = champ(e);
        const ul = Suggestions.liste;
        if (!el || !ul || ul.hidden || el.id !== Suggestions.champId) return;
        const n = Suggestions.items.length;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            Suggestions.actif = (Suggestions.actif + 1) % n;
            suggMarquer();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            Suggestions.actif = (Suggestions.actif - 1 + n) % n;
            suggMarquer();
        } else if (e.key === 'Enter' && Suggestions.actif >= 0) {
            e.preventDefault();
            suggChoisir(Suggestions.actif);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            suggFermer();
        }
    }, true);
    // Le re-rendu remplace le champ puis lui rend le focus : on ne ferme que si
    // le focus est vraiment parti ailleurs
    document.addEventListener('focusout', (e) => {
        if (!champ(e)) return;
        setTimeout(() => {
            const actif = document.activeElement;
            if (actif?.id && actif.id === Suggestions.champId) suggPlacer();
            else suggFermer();
        }, 0);
    });
    window.addEventListener('resize', suggPlacer);
    window.addEventListener('scroll', suggPlacer, true);
    window.addEventListener('hashchange', suggFermer);
};
