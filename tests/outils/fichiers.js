// Exports sans navigateur : les images et polices sont lues sur le disque
// (XMLHttpRequest, fetch, FileReader), JSZip est le vrai, XLSX et jsPDF sont des
// enregistreurs qui gardent ce que l'app leur demande (classeur, appels de
// dessin). Chaque téléchargement est capturé avec son nom de fichier.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const JSZip = require('jszip');
const { DOMParser, HTMLCanvasElement } = require('linkedom');
const { RACINE } = require('./charger');
const { MODELES, lireModele } = require('./modeles');

const lireFichier = (url) => {
    const chemin = path.join(RACINE, decodeURIComponent(String(url).replace(/^\.?\//, '').split(/[?#]/)[0]));
    if (!chemin.startsWith(RACINE) || !fs.existsSync(chemin)) return null;
    return fs.readFileSync(chemin);
};
const versArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const empreinte = (donnees) => crypto.createHash('sha1').update(donnees).digest('hex').slice(0, 12);

// --- XLSX (SheetJS) : classeur gardé tel quel, write() renvoie son JSON ---------
const colonne = (n) => {
    let s = '';
    for (let c = n + 1; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
    return s;
};
const decodeColonne = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const encodeCell = ({ r, c }) => `${colonne(c)}${r + 1}`;
const decodeCell = (ref) => {
    const m = /^([A-Z]+)(\d+)$/.exec(String(ref).replace(/\$/g, ''));
    return { c: decodeColonne(m[1]), r: Number(m[2]) - 1 };
};
const celluleValeur = (v) => {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return { t: 'n', v };
    if (typeof v === 'boolean') return { t: 'b', v };
    if (v instanceof Date || Object.prototype.toString.call(v) === '[object Date]') return { t: 'd', v: v.toISOString() };
    return { t: 's', v: String(v) };
};
const aoaVersFeuille = (lignes, options = {}) => {
    const feuille = {};
    const origine = options.origin ? decodeCell(options.origin) : { r: 0, c: 0 };
    let maxR = origine.r;
    let maxC = origine.c;
    lignes.forEach((ligne, r) => (ligne || []).forEach((v, c) => {
        const cellule = celluleValeur(v);
        if (!cellule) return;
        const pos = { r: origine.r + r, c: origine.c + c };
        feuille[encodeCell(pos)] = cellule;
        maxR = Math.max(maxR, pos.r);
        maxC = Math.max(maxC, pos.c);
    }));
    feuille['!ref'] = `${encodeCell(origine)}:${encodeCell({ r: maxR, c: maxC })}`;
    return feuille;
};
const creerXlsx = () => ({
    utils: {
        book_new: () => ({ SheetNames: [], Sheets: {} }),
        book_append_sheet: (classeur, feuille, nom) => {
            classeur.SheetNames.push(nom);
            classeur.Sheets[nom] = feuille;
        },
        aoa_to_sheet: aoaVersFeuille,
        json_to_sheet: (lignes, options = {}) => {
            const entetes = options.header ? [...options.header] : [];
            for (const l of lignes) for (const k of Object.keys(l)) if (!entetes.includes(k)) entetes.push(k);
            const aoa = options.skipHeader ? [] : [entetes];
            for (const l of lignes) aoa.push(entetes.map(k => l[k]));
            return aoaVersFeuille(aoa, options);
        },
        // Lecture d'un classeur fait ci-dessus, seulement { header: 1, defval: null }
        sheet_to_json: (feuille) => {
            const fin = decodeCell(feuille['!ref'].split(':')[1]);
            return Array.from({ length: fin.r + 1 }, (_, r) => Array.from({ length: fin.c + 1 }, (_, c) => feuille[encodeCell({ r, c })]?.v ?? null));
        },
        encode_cell: encodeCell,
        decode_cell: decodeCell,
        encode_col: colonne,
        decode_col: decodeColonne,
        encode_range: (s, e) => (e === undefined ? `${encodeCell(s.s)}:${encodeCell(s.e)}` : `${encodeCell(s)}:${encodeCell(e)}`),
        decode_range: (ref) => {
            const [a, b = a] = String(ref).split(':');
            return { s: decodeCell(a), e: decodeCell(b) };
        }
    },
    write: (classeur) => new TextEncoder().encode(JSON.stringify({ classeur }))
});

// --- jsPDF : liste des appels de dessin -----------------------------------------
const arrondir = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const resumer = (v) => {
    if (typeof v === 'string' && v.length > 200) return `<${v.length} caractères, ${empreinte(v)}>`;
    if (Array.isArray(v)) return v.map(resumer);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resumer(x)]));
    return arrondir(v);
};
const creerJsPdf = () => {
    class JsPdf {
        constructor(options) {
            this.appels = [['jsPDF', resumer(options)]];
            this.taille = 16;
            this.pages = 1;
            this.internal = { pageSize: { getWidth: () => 595.28, getHeight: () => 841.89, width: 595.28, height: 841.89 } };
        }
        noter(nom, args) {
            this.appels.push([nom, ...args.map(resumer)]);
            return this;
        }
        setFontSize(t) { this.taille = t; return this.noter('setFontSize', [t]); }
        addPage(...a) { this.pages++; return this.noter('addPage', a); }
        getNumberOfPages() { return this.pages; }
        getFontSize() { return this.taille; }
        // Largeur conventionnelle : un demi-corps par caractère
        getTextWidth(texte) { return String(texte).length * this.taille * 0.5; }
        output(type) {
            const contenu = JSON.stringify({ pdf: this.appels });
            return type === 'blob' ? new Blob([contenu], { type: 'application/pdf' }) : contenu;
        }
    }
    for (const nom of ['addFileToVFS', 'addFont', 'addImage', 'line', 'rect', 'setDrawColor', 'setFont', 'setLineWidth',
        'setProperties', 'setTextColor', 'setFillColor', 'text', 'setPage', 'setLineCap', 'setLineJoin']) {
        JsPdf.prototype[nom] = function (...args) { return this.noter(nom, args); };
    }
    return JsPdf;
};

// --- Branchement dans le contexte de l'app --------------------------------------
const brancherFichiers = (ctx) => {
    const telechargements = [];
    const blobs = new Map();

    class XMLHttpRequestTest {
        open(methode, url) { this.url = url; }
        send() {
            setTimeout(() => {
                const contenu = lireFichier(this.url);
                this.status = contenu ? 200 : 404;
                if (contenu) {
                    this.response = this.responseType === 'blob' ? new Blob([contenu])
                        : this.responseType === 'arraybuffer' ? versArrayBuffer(contenu) : contenu.toString('utf8');
                    this.responseText = typeof this.response === 'string' ? this.response : '';
                }
                this.onload?.();
            }, 0);
        }
        setRequestHeader() {}
        abort() {}
    }
    class FileReaderTest {
        lire(blob, transformer) {
            Promise.resolve(blob.arrayBuffer()).then(ab => {
                this.result = transformer(Buffer.from(ab), blob);
                this.onload?.({ target: this });
            }, err => {
                this.error = err;
                this.onerror?.(err);
            });
        }
        readAsDataURL(blob) { this.lire(blob, (b, x) => `data:${x.type || 'application/octet-stream'};base64,${b.toString('base64')}`); }
        readAsText(blob) { this.lire(blob, b => b.toString('utf8')); }
        readAsArrayBuffer(blob) { this.lire(blob, b => versArrayBuffer(b)); }
    }
    const URLTest = class extends URL {
        static createObjectURL(blob) {
            const url = `blob:test/${blobs.size + 1}`;
            blobs.set(url, blob);
            return url;
        }
        static revokeObjectURL() {}
    };
    // Un lien de téléchargement cliqué : le fichier est capturé avec son nom
    const cliquer = ctx.HTMLElement.prototype.click;
    ctx.HTMLElement.prototype.click = function () {
        if (this.tagName === 'A' && this.hasAttribute('download') && blobs.has(this.getAttribute('href'))) {
            telechargements.push({ nom: this.getAttribute('download'), blob: blobs.get(this.getAttribute('href')) });
            return;
        }
        return cliquer ? cliquer.call(this) : undefined;
    };

    // Canvas 2D minimal : mesure conventionnelle d'un texte (un demi-corps par caractère)
    HTMLCanvasElement.prototype.getContext = function () {
        return {
            font: '10px sans-serif',
            measureText(texte) {
                const taille = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1]) || 10;
                return { width: String(texte).length * taille * 0.5 };
            }
        };
    };

    Object.assign(ctx, {
        btoa, atob,
        XMLHttpRequest: XMLHttpRequestTest,
        FileReader: FileReaderTest,
        Blob, URL: URLTest,
        fetch: async (url) => {
            const contenu = lireFichier(url);
            return new Response(contenu, { status: contenu ? 200 : 404 });
        },
        DOMParser,
        XMLSerializer: class { serializeToString(noeud) { return noeud.toString(); } },
        JSZip,
        XLSX: creerXlsx(),
        jspdf: { jsPDF: creerJsPdf() }
    });

    // Partie XML d'un classeur, une balise par ligne. Une très grande feuille (le
    // journal comptable et ses 1 600 lignes de formules) est réduite à son
    // empreinte et aux cellules A à Z de ses 40 premières lignes.
    const partieXml = (xml) => {
        if (xml.length <= 200000) return xml.replace(/></g, '>\n<');
        const valeurs = {};
        for (const m of xml.matchAll(/<c r="([A-Z])(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            if (Number(m[2]) > 40 || !m[3]) continue;
            const v = /<v>([\s\S]*?)<\/v>/.exec(m[3])?.[1] ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(m[3])?.[1];
            const f = /<f[^>]*>([\s\S]*?)<\/f>/.exec(m[3])?.[1];
            if (v !== undefined || f !== undefined) valeurs[m[1] + m[2]] = f !== undefined ? { f, v } : v;
        }
        return { octets: xml.length, empreinte: empreinte(xml), valeurs };
    };

    // Empreintes des parties des modèles : une partie recopiée telle quelle n'est pas répétée
    let modeles = null;
    const partiesModeles = async () => {
        if (modeles) return modeles;
        modeles = new Map();
        for (const cle of MODELES) {
            const zip = await JSZip.loadAsync(lireModele(cle));
            for (const [nom, partie] of Object.entries(zip.files)) {
                if (!partie.dir) modeles.set(`${nom}|${empreinte(await partie.async('nodebuffer'))}`, `tests/modeles/${cle}.xlsx`);
            }
        }
        return modeles;
    };

    // Contenu lisible d'un téléchargement : JSON (classeur XLSX, appels jsPDF,
    // sauvegarde) ou classeur .xlsx dézippé (XML par partie, empreinte des images)
    const lire = async (i) => {
        const { nom, blob } = telechargements[i];
        const octets = Buffer.from(await blob.arrayBuffer());
        if (octets[0] === 0x50 && octets[1] === 0x4b) {
            const zip = await JSZip.loadAsync(octets);
            const parties = {};
            for (const nomPartie of Object.keys(zip.files).sort()) {
                const partie = zip.files[nomPartie];
                if (partie.dir) continue;
                const modele = (await partiesModeles()).get(`${nomPartie}|${empreinte(await partie.async('nodebuffer'))}`);
                if (modele) {
                    parties[nomPartie] = `<identique à ${modele}>`;
                    continue;
                }
                parties[nomPartie] = /\.(xml|rels)$/.test(nomPartie)
                    ? partieXml(await partie.async('string'))
                    : `<${(await partie.async('nodebuffer')).length} octets, ${empreinte(await partie.async('nodebuffer'))}>`;
            }
            return { nom, parties };
        }
        return { nom, ...JSON.parse(octets.toString('utf8')) };
    };
    return { telechargements, lire };
};

module.exports = { brancherFichiers };
