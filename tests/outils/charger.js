// Charge les scripts de l'application (ordre de index.html) dans un contexte Node
// isolé, sans navigateur : le DOM est un simple bouchon, localStorage vit en
// mémoire et l'heure est figée. Les tests appellent les vraies fonctions de l'app.
'use strict';
process.env.TZ = 'Europe/Zurich';

const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');

const RACINE = path.resolve(__dirname, '..', '..');
const MAINTENANT_DEFAUT = '2026-06-15T10:30:00+02:00';

// Scripts de l'application, dans l'ordre de index.html (commentaires ignorés)
const scriptsApplication = () => {
    const html = fs.readFileSync(path.join(RACINE, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    return [...html.matchAll(/<script\b[^>]*\bsrc=["'](?:\.\/)?(app[\w-]*\.js)(?:\?[^"']*)?["']/gi)].map(m => m[1]);
};

// index.html sans ses scripts, analysé par linkedom
const pageIndex = () => {
    const { parseHTML } = require('linkedom');
    const html = fs.readFileSync(path.join(RACINE, 'index.html'), 'utf8')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, '');
    return parseHTML(html);
};

// linkedom n'implémente ni form.elements ni FormData : versions minimales
const completerFormulaires = (dom) => {
    const champs = (form) => [...form.querySelectorAll('input, select, textarea, button, fieldset, output')];
    // Un <form> créé par innerHTML est parfois un simple HTMLElement pour linkedom
    Object.defineProperty(dom.HTMLElement.prototype, 'elements', {
        configurable: true,
        get() {
            if (this.tagName !== 'FORM') return undefined;
            const liste = champs(this);
            return new Proxy(liste, {
                get(cible, prop) {
                    if (prop in cible || typeof prop === 'symbol') return cible[prop];
                    const trouves = cible.filter(el => el.getAttribute('name') === prop || el.id === prop);
                    if (trouves.length > 1 && trouves.every(el => el.type === 'radio')) {
                        return { get value() { return trouves.find(el => el.checked)?.value ?? ''; }, length: trouves.length, [Symbol.iterator]: () => trouves[Symbol.iterator]() };
                    }
                    return trouves[0];
                }
            });
        }
    });
    // Comme un navigateur : sans option « selected », une liste vaut sa première option
    const valeurListe = Object.getOwnPropertyDescriptor(dom.HTMLSelectElement.prototype, 'value');
    Object.defineProperty(dom.HTMLSelectElement.prototype, 'value', {
        configurable: true,
        get() {
            const v = valeurListe.get.call(this);
            return v !== undefined ? v : (this.querySelector('option')?.value ?? '');
        },
        set: valeurListe.set
    });
    const choisies = (liste) => {
        const options = [...liste.querySelectorAll('option')];
        const marquees = options.filter(o => o.hasAttribute('selected'));
        return marquees.length ? marquees : options.slice(0, 1);
    };
    Object.defineProperty(dom.HTMLSelectElement.prototype, 'selectedOptions', {
        configurable: true,
        get() { return choisies(this); }
    });
    Object.defineProperty(dom.HTMLSelectElement.prototype, 'selectedIndex', {
        configurable: true,
        get() { return [...this.querySelectorAll('option')].indexOf(choisies(this)[0]); }
    });
    // Case cochée : linkedom ne lit pas l'attribut « checked »
    Object.defineProperty(dom.HTMLInputElement.prototype, 'checked', {
        configurable: true,
        get() { return this.hasAttribute('checked'); },
        set(v) { this.toggleAttribute('checked', !!v); }
    });
    // Validation minimale : champs « required » non vides
    for (const nom of ['checkValidity', 'reportValidity']) {
        if (!dom.HTMLElement.prototype[nom]) {
            Object.defineProperty(dom.HTMLElement.prototype, nom, {
                configurable: true,
                value() {
                    const liste = this.tagName === 'FORM' ? champs(this) : [this];
                    return liste.every(el => !el.hasAttribute('required') || el.disabled || String(el.value ?? '').trim() !== '');
                }
            });
        }
    }
    dom.FormData = class FormData {
        constructor(form) {
            this.paires = [];
            if (!form) return;
            for (const el of champs(form)) {
                const nom = el.getAttribute('name');
                if (!nom || el.disabled || ['button', 'submit', 'reset', 'file'].includes(el.type) || el.tagName === 'FIELDSET') continue;
                if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) continue;
                this.paires.push([nom, el.value ?? '']);
            }
        }
        get(nom) { return this.paires.find(([n]) => n === nom)?.[1] ?? null; }
        getAll(nom) { return this.paires.filter(([n]) => n === nom).map(([, v]) => v); }
        has(nom) { return this.paires.some(([n]) => n === nom); }
        append(nom, valeur) { this.paires.push([nom, String(valeur)]); }
        entries() { return this.paires[Symbol.iterator](); }
        [Symbol.iterator]() { return this.paires[Symbol.iterator](); }
    };
};

// Objet « n'importe quoi » : toute propriété, tout appel et toute construction
// renvoient un nouveau bouchon. Suffit pour les accès au DOM faits au chargement.
const bouchon = () => {
    const gestion = {
        get(cible, prop) {
            if (prop === Symbol.toPrimitive) return () => '';
            if (prop === 'then') return undefined;
            if (!(prop in cible)) cible[prop] = bouchon();
            return cible[prop];
        },
        apply: () => bouchon(),
        construct: () => bouchon()
    };
    return new Proxy(function () {}, gestion);
};

const stockageMemoire = () => {
    const donnees = new Map();
    return {
        getItem: (k) => (donnees.has(String(k)) ? donnees.get(String(k)) : null),
        setItem: (k, v) => { donnees.set(String(k), String(v)); },
        removeItem: (k) => { donnees.delete(String(k)); },
        clear: () => donnees.clear(),
        key: (i) => [...donnees.keys()][i] ?? null,
        get length() { return donnees.size; }
    };
};

// Minuteries détachées : un setInterval de l'app ne garde pas Node en vie
const detacher = (fn) => (...args) => {
    const t = fn(...args);
    t?.unref?.();
    return t;
};

/**
 * @param {object} [options]
 * @param {string} [options.maintenant] heure figée (ISO)
 * @param {object} [options.tables] contenu initial des tables { aromes: [...], ... }
 * @param {object} [options.filtres] filtres d'interface { production_vue: 'journal', ... }
 * @param {object} [options.stockage] autres clés de localStorage { thecol_v11_queue: [...] } (valeurs JSON)
 * @param {boolean} [options.dom] DOM réel (linkedom, page index.html sans scripts) au lieu d'un bouchon
 */
const chargerApp = ({ maintenant = MAINTENANT_DEFAUT, tables = {}, filtres = {}, stockage = {}, dom = false } = {}) => {
    const fixe = Date.parse(maintenant);
    class DateFigee extends Date {
        constructor(...args) { super(...(args.length ? args : [fixe])); }
        static now() { return fixe; }
    }

    const journal = { erreurs: [], avertissements: [] };
    const consoleTest = {
        log() {}, info() {}, debug() {}, table() {}, group() {}, groupEnd() {}, groupCollapsed() {}, time() {}, timeEnd() {},
        warn: (...a) => journal.avertissements.push(a.map(String).join(' ')),
        error: (...a) => {
            const texte = a.map(String).join(' ');
            // L'app termine par initFirebase() : l'import dynamique du SDK Firebase
            // est impossible dans ce contexte, cette erreur est attendue.
            if (!texte.includes('ERR_VM_DYNAMIC_IMPORT')) journal.erreurs.push(texte);
        }
    };

    const localStorage = stockageMemoire();
    for (const [table, lignes] of Object.entries(tables)) localStorage.setItem(`thecol_${table}`, JSON.stringify(lignes));
    for (const [nom, valeur] of Object.entries(filtres)) localStorage.setItem(`thecol_filter_${nom}`, String(valeur));
    for (const [cle, valeur] of Object.entries(stockage)) localStorage.setItem(cle, JSON.stringify(valeur));

    const ctx = {
        console: consoleTest,
        localStorage,
        sessionStorage: stockageMemoire(),
        Date: DateFigee,
        setTimeout: detacher(setTimeout), setInterval: detacher(setInterval),
        clearTimeout, clearInterval, queueMicrotask,
        requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
        requestIdleCallback: () => 0,
        URL, URLSearchParams, Blob, TextEncoder, TextDecoder, structuredClone, Intl, AbortController,
        performance: { now: () => 0 },
        document: bouchon(),
        navigator: { userAgent: 'node', onLine: false, language: 'fr-CH', serviceWorker: undefined },
        location: { hash: '', href: 'http://localhost/', protocol: 'http:', search: '', origin: 'http://localhost', reload() {} },
        history: { replaceState() {}, pushState() {} },
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }),
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
        getComputedStyle: () => bouchon(),
        Node: function Node() {}, Element: function Element() {}, HTMLElement: function HTMLElement() {},
        Event: function Event() {}, CustomEvent: function CustomEvent() {},
        MutationObserver: function MutationObserver() { return { observe() {}, disconnect() {} }; },
        ResizeObserver: function ResizeObserver() { return { observe() {}, disconnect() {} }; },
        IntersectionObserver: function IntersectionObserver() { return { observe() {}, disconnect() {} }; },
        innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1
    };
    if (dom) {
        // DOM réel (linkedom) : document, classes d'éléments et CSS.escape
        dom = pageIndex();
        for (const nom of ['document', 'Node', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement',
            'HTMLButtonElement', 'HTMLFormElement', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'DocumentFragment', 'Text']) {
            if (dom[nom]) ctx[nom] = dom[nom];
        }
        completerFormulaires(dom);
        ctx.FormData = dom.FormData;
        ctx.CSS = { escape: (s) => String(s).replace(/([^\w-])/g, '\\$1') };
        ctx.scrollTo = () => {};
        ctx.scrollY = 0;
        if (!ctx.document.scrollingElement) {
            Object.defineProperty(ctx.document, 'scrollingElement', { value: ctx.document.documentElement });
        }
    }
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    // Identifiants et tirages reproductibles d'une exécution à l'autre
    let compteur = 0;
    ctx.crypto = { getRandomValues: (t) => webcrypto.getRandomValues(t), subtle: webcrypto.subtle,
        // generateId garde les 12 premiers chiffres : le compteur vient en tête
        randomUUID: () => `${(++compteur).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000` };
    let graine = 42;
    vm.runInContext('Math', ctx).random = () => {
        graine = (graine * 1103515245 + 12345) % 2147483648;
        return graine / 2147483648;
    };

    for (const fichier of scriptsApplication()) {
        const code = fs.readFileSync(path.join(RACINE, fichier), 'utf8');
        new vm.Script(code, { filename: fichier }).runInContext(ctx);
    }

    // Évalue une expression dans le contexte de l'app (accès aux const de haut niveau)
    const evaluer = (expression) => vm.runInContext(expression, ctx);
    // Copie JSON d'une valeur de l'app (retire les références au contexte)
    const [MapApp, SetApp] = evaluer('[Map, Set]');
    const json = (valeur) => JSON.parse(JSON.stringify(valeur ?? null, (k, v) => {
        if (v instanceof MapApp || v instanceof Map) return { __map: [...v.entries()] };
        if (v instanceof SetApp || v instanceof Set) return { __set: [...v] };
        return v;
    }));
    return { ctx, evaluer, json, journal, scripts: scriptsApplication() };
};

module.exports = { chargerApp, scriptsApplication, RACINE, MAINTENANT_DEFAUT };
