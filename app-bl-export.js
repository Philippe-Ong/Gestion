// =============================================================================
// Bulletins de livraison — export PDF (jsPDF) et Excel (modèle « bl », app-modeles.js) :
// images du modèle, mise en page commune, pagination, police Carlito, XML du classeur.
// =============================================================================

// Images du modèle BL (dataURL) mises en cache pour jsPDF.
const BL_PDF_ASSETS = {};
const loadBLTemplateAsset = (file) => {
    if (!BL_PDF_ASSETS[file]) {
        BL_PDF_ASSETS[file] = new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', 'icons/bl-template/' + file, true);
            xhr.responseType = 'blob';
            xhr.onload = () => {
                if (xhr.status !== 200) {
                    reject(new Error('Template introuvable : ' + file + ' (HTTP ' + xhr.status + ')'));
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('Lecture impossible : ' + file));
                reader.readAsDataURL(xhr.response);
            };
            xhr.onerror = () => reject(new Error('Chargement impossible : ' + file));
            xhr.send();
        }).catch(err => {
            // Échec non mis en cache : la prochaine tentative rechargera l'image.
            delete BL_PDF_ASSETS[file];
            throw err;
        });
    }
    return BL_PDF_ASSETS[file];
};

const prepareBLExport = (livraisonId) => {
    const livraison = DB.get('livraisons').find(l => l.id === livraisonId);
    if (!livraison) {
        showToast('Livraison non trouvée', 'error');
        return null;
    }

    const merged = new Map();
    for (const ligne of lignesBLFigees(livraison.lignes)) {
        const { aromeNom, formatNom } = ligne;
        const quantite = Number(ligne.quantite);
        if (!aromeNom || !formatNom || !Number.isSafeInteger(quantite) || quantite <= 0) {
            showToast('Un article du BL est incomplet. Vérifiez ses libellés et sa quantité avant l’export.', 'error');
            return null;
        }
        const key = JSON.stringify([aromeNom, formatNom]);
        const item = merged.get(key);
        if (item) item.quantite += quantite;
        else merged.set(key, { aromeNom, formatNom, quantite });
    }

    if (!merged.size) {
        showToast('Aucun article à livrer', 'warning');
        return null;
    }

    const sortedItems = [...merged.values()].sort((a, b) => {
        const aN = a.aromeNom.toLowerCase();
        const bN = b.aromeNom.toLowerCase();
        if (aN < bN) return -1;
        if (aN > bN) return 1;
        return a.formatNom.localeCompare(b.formatNom);
    });
    const commande = DB.get('commandes').find(c => c.id === livraison.commandeId);
    const client = destinataireBL(livraison, commande, DB.get('clients'));
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(livraison.dateBL || '');
    const facturationMode = BL_FACTURATION_MODES[livraison.facturationMode] ? livraison.facturationMode : '';
    const articles = sortedItems.map(item => ({
        ...item,
        aromeLignes: couperTexteBL(item.aromeNom, BL_LAYOUT.largeurArome, 11)
    }));
    return {
        livraison, articles,
        pages: paginerBL(articles),
        blNum: getBLNumero(livraison),
        blDate: livraison.dateBL || '',
        // Date imprimée sur le BL, au format suisse (JJ.MM.AAAA).
        blDateCH: iso ? `${iso[3]}.${iso[2]}.${iso[1]}` : (livraison.dateBL || ''),
        facturationMode,
        facturationDestinataire: facturationMode ? String(livraison.facturationDestinataire || '').trim() : '',
        cVerte: parseInt(livraison.caissesVertesLivrees, 10) || 0,
        cNoire: parseInt(livraison.caissesNoiresLivrees, 10) || 0,
        clientSociete: client?.societe || '',
        clientContact: client?.nom || '',
        clientAdresse: client?.adresse || '',
        clientLocalite: `${client?.npa || ''} ${client?.localite || ''}`.trim()
    };
};

const downloadBLExport = async (blob, filename, livraisonId, message, session) => {
    if (!await downloadBlob(blob, filename, session)) return;
    recordBLExportDate(livraisonId);
    showToast(message);
    if (window.location.hash === '#livraisons') renderLivraisons();
};

// --- Mise en page commune au PDF et à l'Excel du BL ---
// La référence est le modèle Excel : le PDF reprend ses cotes, en points
// imprimés (1 pt de hauteur de ligne Excel = 1,0556 pt sur le papier).
const BL_LAYOUT = {
    echelleY: 1.0556,
    ligneH: 14.4, // hauteur d'une ligne d'article (pt Excel)
    enteteH: 204.6, // lignes 1 à 14
    piedH: 381, // lignes 39 à 61
    largeurArome: 79,
    largeurFormat: 29,
    largeurFacturation: 151,
    lignesPremierePage: 28,
    lignesPageSuite: 43,
    lignesDernierePage: 17
};

// Largeur d'un texte en Calibri, estimée depuis Arial (toujours disponible) :
// à taille égale, Calibri occupe environ 90 % d'Arial.
const largeurTexteBL = (() => {
    let ctx = null;
    return (texte, taille) => {
        if (!ctx) {
            ctx = document.createElement('canvas').getContext('2d');
            ctx.font = '100px Arial, Helvetica, sans-serif';
        }
        return ctx.measureText(texte).width * taille * 0.9 / 100;
    };
})();

// Découpe un texte sur plusieurs lignes, aux espaces puis dans les mots trop longs.
const couperTexteBL = (texte, largeur, taille) => {
    const lignes = [];
    let courante = '';
    for (const mot of String(texte).split(/\s+/).filter(Boolean)) {
        const essai = courante ? `${courante} ${mot}` : mot;
        if (largeurTexteBL(essai, taille) <= largeur) { courante = essai; continue; }
        if (courante) lignes.push(courante);
        courante = '';
        for (const ch of mot) {
            if (courante && largeurTexteBL(courante + ch, taille) > largeur) {
                lignes.push(courante);
                courante = '';
            }
            courante += ch;
        }
    }
    if (courante) lignes.push(courante);
    return lignes.length ? lignes : [''];
};

// Articles répartis par page. Jusqu'à 24 articles, tout tient sur une page
// (réduite au besoin) ; au-delà, le bloc Facturation / caisses / signature suit
// les derniers articles sur la dernière page.
const paginerBL = (articles) => {
    if (articles.length <= 24) return [articles];
    const hauteur = (liste) => liste.reduce((n, a) => n + a.aromeLignes.length, 0);
    const pages = [];
    let reste = articles;
    let capacite = BL_LAYOUT.lignesPremierePage;
    while (!pages.length || (hauteur(reste) > BL_LAYOUT.lignesDernierePage && reste.length > 1)) {
        let n = 0;
        let h = 0;
        while (n < reste.length - 1 && (n === 0 || h + reste[n].aromeLignes.length <= capacite)) {
            h += reste[n].aromeLignes.length;
            n++;
        }
        pages.push(reste.slice(0, n));
        reste = reste.slice(n);
        capacite = BL_LAYOUT.lignesPageSuite;
    }
    return [...pages, reste];
};

// Facturation « À » : une ligne, légèrement réduite si besoin, sinon plusieurs lignes.
const facturationLignesBL = (texte) => {
    const reduit = largeurTexteBL(texte, 11) * 0.75 <= BL_LAYOUT.largeurFacturation;
    return reduit ? [texte] : couperTexteBL(texte, BL_LAYOUT.largeurFacturation, 11);
};

// Carlito (OFL, métriques identiques à Calibri, la police du modèle Excel) :
// chargée une fois en base64 pour jsPDF. En cas d'échec, Helvetica réduite.
let BL_PDF_POLICE = null;
const chargerPoliceBL = () => {
    if (!BL_PDF_POLICE) {
        BL_PDF_POLICE = new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', 'vendor/fonts/Carlito-Regular.ttf', true);
            xhr.responseType = 'arraybuffer';
            xhr.onload = () => {
                if (xhr.status !== 200) { reject(new Error('Police introuvable (HTTP ' + xhr.status + ')')); return; }
                const octets = new Uint8Array(xhr.response);
                let binaire = '';
                for (let i = 0; i < octets.length; i += 0x8000) binaire += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
                resolve(btoa(binaire));
            };
            xhr.onerror = () => reject(new Error('Chargement de la police impossible'));
            xhr.send();
        }).catch(err => {
            BL_PDF_POLICE = null;
            console.warn('exportBLPDF : police Carlito indisponible, Helvetica utilisée', err);
            return null;
        });
    }
    return BL_PDF_POLICE;
};

// --- Export PDF du BL : le modèle Excel redessiné avec jsPDF ---

// Page A4 en points ; bords des colonnes A à F depuis le bord gauche du tableau.
const BL_PDF = {
    pageL: 595.28, pageH: 841.89, marge: 72, largeur: 446,
    col: { A: 0.7, B: 37.4, C: 170.2, D: 254.3, E: 287, F: 444.3 }
};

// Outils de dessin aux coordonnées du modèle. Une seule police pour tout le
// document : Carlito (= Calibri), ou Helvetica à 90 %, qui a la largeur apparente
// de Calibri. Sur une page, même réduction que « Ajuster à une page » dans Excel.
const pinceauBL = (doc, police, articles, pages) => {
    const POLICE = police ? 'Carlito' : 'helvetica';
    const FACTEUR = police ? 1 : 0.9;
    const { echelleY, ligneH, enteteH, piedH } = BL_LAYOUT;
    const { pageL, pageH, marge, largeur } = BL_PDF;
    const lignesTableau = articles.reduce((n, a) => n + a.aromeLignes.length, 0);
    const hauteur = (enteteH + lignesTableau * ligneH + piedH) * echelleY;
    const s = pages.length > 1 ? 1 : Math.min(1, Math.floor(100 * (pageH - 2 * marge) / hauteur) / 100);
    const X = (x) => (pageL - largeur * s) / 2 + x * s;
    const Y = (y) => marge + y * echelleY * s;

    // Ligne de base depuis le bas d'une ligne Excel.
    const texte = (valeur, x, bas, opts = {}) => {
        const str = String(valeur ?? '');
        if (!str.trim()) return;
        doc.setFont(POLICE, 'normal');
        let taille = (opts.taille || 11) * FACTEUR * s;
        doc.setFontSize(taille);
        if (opts.largeur) {
            const w = doc.getTextWidth(str);
            if (w > opts.largeur * s) {
                taille *= opts.largeur * s / w;
                doc.setFontSize(taille);
            }
        }
        const g = opts.gris || 0;
        doc.setTextColor(g, g, g);
        doc.text(str, X(x), Y(bas) - 3 * s, { align: opts.align || 'left' });
    };
    const image = (src, type, x, y, w, h) =>
        doc.addImage(src, type, X(x), Y(0) + y * s, w * s, h * s, undefined, 'FAST');
    const trait = (x1, y1, x2, y2) => doc.line(X(x1), Y(y1), X(x2), Y(y2));
    const cadre = (x, haut, w, h) => doc.rect(X(x), Y(haut), w * s, h * echelleY * s);
    return { doc, s, POLICE, FACTEUR, texte, image, trait, cadre };
};

const dessinerEnteteBL = ({ image, texte }, data, img) => {
    const COL = BL_PDF.col;
    image(img.logo, 'JPEG', 0.9, 3.1, 75.3, 72.3);
    image(img.titre, 'PNG', 282.3, 2.1, 162.5, 62.1);
    image(img.slogan, 'PNG', 1.2, 84, 150, 19);
    // Le bord gauche (blanc) de l'image est rogné dans le modèle.
    image(img.contact, 'PNG', -5.2, 106.8, 145.1, 68.6);
    texte(`BL-${data.blNum}`, COL.C + 2.3, 32.5);
    texte('Date :', COL.E + 2, 79.8);
    texte(data.blDateCH, COL.F - 2.5, 79.8, { align: 'right' });
    // « À » au-dessus du nom : un nom long ne le recouvre plus.
    texte('À', COL.E + 2, 96.6);
    [data.clientSociete, data.clientContact, data.clientAdresse, data.clientLocalite].forEach((ligne, i) => {
        texte(ligne, COL.F - 2.5, 111 + i * BL_LAYOUT.ligneH, { align: 'right', largeur: 270 });
    });
};

// Tableau des articles d'une page ; renvoie le bas de sa dernière ligne
// (ligneVide : ligne vide qui ferme le tableau sur la dernière page).
const dessinerTableauBL = ({ doc, s, texte, trait }, liste, haut, ligneVide) => {
    const COL = BL_PDF.col;
    const { ligneH } = BL_LAYOUT;
    texte('QTT', COL.A + 2.3, haut);
    texte('Description', COL.B + 2.3, haut);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.8 * s);
    trait(COL.A, haut, COL.E, haut);
    let y = haut;
    liste.forEach(a => {
        const n = a.aromeLignes.length;
        const milieu = y + (n + 1) * ligneH / 2;
        texte(a.quantite, (COL.A + COL.B) / 2, milieu, { align: 'center' });
        texte('ThéCol - Thé Froid Artisanal', COL.B + 2.3, milieu, { largeur: 128 });
        a.aromeLignes.forEach((l, i) => texte(l, COL.C + 2.3, y + (i + 1) * ligneH, { largeur: BL_LAYOUT.largeurArome + 2 }));
        texte(a.formatNom, COL.E - 2, milieu, { align: 'right', largeur: BL_LAYOUT.largeurFormat });
        y += n * ligneH;
        trait(COL.A, y, COL.E, y);
    });
    if (ligneVide) {
        trait(COL.A, y + ligneH, COL.E, y + ligneH);
        y += ligneH;
    }
    [COL.A, COL.B, COL.E].forEach(x => trait(x, haut, x, y));
    return ligneVide ? y - ligneH : y;
};

// Pied du modèle ; « base » : haut de la ligne vide qui ferme le tableau.
const dessinerPiedBL = ({ doc, s, texte, image, cadre }, data, img, base) => {
    const COL = BL_PDF.col;
    const { facturationMode, facturationDestinataire, cVerte, cNoire, clientSociete, clientContact } = data;
    const { echelleY, ligneH } = BL_LAYOUT;
    texte('Facturation :', COL.D + 2.3, base + 70.8);
    [['email', 'par E-mail', 85.8], ['poste', 'par poste (+ 1CHF)', 100.8], ['autre', 'Autre :', 115.8]].forEach(([mode, libelle, bas]) => {
        if (facturationMode === mode) texte('x', (COL.D + COL.E) / 2, base + bas, { align: 'center' });
        texte(libelle, COL.E + 2, base + bas);
    });
    texte('À', COL.D + 2.3, base + 145.8);
    const dest = facturationMode ? facturationDestinataire : BL_FACTURATION_SUR_PLACE;
    facturationLignesBL(dest).slice(0, 3).forEach((ligne, i) =>
        texte(ligne, COL.E + 2, base + 145.8 + i * ligneH, { largeur: BL_LAYOUT.largeurFacturation + 2 }));

    doc.setLineWidth(2 * s);
    [[cVerte, 'Livré : "ancienne caisse verte" IFCO'], [cNoire, 'Livré : "nouvelle caisse noire" IFCO'],
        ['', 'Retour : "ancienne caisse verte" IFCO'], ['', 'Retour : "nouvelle caisse noire" IFCO']].forEach(([valeur, libelle], i) => {
        const haut = base + 86.8 + i * 15;
        cadre(COL.A + 1, haut, COL.B - COL.A, 15);
        texte(valeur, (COL.A + COL.B) / 2 + 1, haut + 14.5, { align: 'center' });
        texte(libelle, COL.B + 3.5, haut + 14.5);
    });

    texte(clientSociete || clientContact, COL.A + 2.3, base + 209.4, { taille: 16, largeur: 438 });
    if (img.signature) {
        texte(img.signature.nom, COL.A + 2.3, base + 272.4, { taille: 16 });
        if (img.signature.src) image(img.signature.src, img.signature.type, 30.9, (base + 263) * echelleY, 95.5, 112.1);
    }
    image(img.montagne, 'PNG', 254.2, (base + 277.5) * echelleY, 189.2, 80.5);
};

const BL_PDF_IMAGES = { logo: 'logo.jpeg', slogan: 'tagline.png', contact: 'contact.png', titre: 'title.png', montagne: 'mountain.png' };

// Signature du modèle Excel : image posée à gauche sous le tableau et nom du signataire
const lireSignatureBL = async () => {
    const zip = await ouvrirModele('bl');
    const lire = async (nom) => new DOMParser().parseFromString(await zip.file(nom).async('string'), 'text/xml');
    const [feuille, chaines] = await Promise.all(['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'].map(lire));
    const cellule = Array.from(feuille.getElementsByTagName('c')).find(c => c.getAttribute('r') === BL_XLSX.signataire);
    const rang = cellule?.getAttribute('t') === 's' ? Number(cellule.getElementsByTagName('v')[0]?.textContent) : -1;
    const nom = Array.from(chaines.getElementsByTagName('si')[rang]?.getElementsByTagName('t') || [], t => t.textContent).join('');
    if (!zip.file('xl/drawings/drawing1.xml')) return { nom };

    const [dessin, liens] = await Promise.all(['xl/drawings/drawing1.xml', 'xl/drawings/_rels/drawing1.xml.rels'].map(lire));
    const nombre = (ancre, balise) => Number(ancre.getElementsByTagName('xdr:from')[0]?.getElementsByTagName(balise)[0]?.textContent);
    const ancre = ['xdr:twoCellAnchor', 'xdr:oneCellAnchor'].flatMap(b => Array.from(dessin.getElementsByTagName(b)))
        .find(a => nombre(a, 'xdr:col') === 0 && nombre(a, 'xdr:row') > BL_XLSX.fin);
    const id = ancre?.getElementsByTagName('a:blip')[0]?.getAttribute('r:embed');
    const cible = Array.from(liens.getElementsByTagName('Relationship')).find(l => l.getAttribute('Id') === id)?.getAttribute('Target');
    const fichier = cible && zip.file(cible.replace(/^(?:\.\.|\/xl)\//, 'xl/'));
    if (!fichier) return { nom };
    const png = /\.png$/i.test(cible);
    return { nom, type: png ? 'PNG' : 'JPEG', src: `data:image/${png ? 'png' : 'jpeg'};base64,${await fichier.async('base64')}` };
};

const exportBLPDF = async (livraisonId) => {
    const session = _appSessionGen;
    try {
        const data = prepareBLExport(livraisonId);
        if (!data) return;
        if (!window.jspdf || !window.jspdf.jsPDF) {
            showToast('Bibliothèque PDF non chargée — vérifiez la connexion internet puis rechargez l\'app', 'error');
            return;
        }
        const noms = Object.keys(BL_PDF_IMAGES);
        const chargees = await Promise.all([...noms.map(nom => loadBLTemplateAsset(BL_PDF_IMAGES[nom])), chargerPoliceBL()]);
        const police = chargees.pop();
        const img = Object.fromEntries(noms.map((nom, i) => [nom, chargees[i]]));
        // Modèle absent ou injoignable : le BL part quand même, sans signature
        let sansSignature = '';
        try {
            img.signature = await lireSignatureBL();
        } catch (e) {
            console.warn('Signature du BL :', e);
            sansSignature = `PDF sans signature. ${e.message}`;
        }

        const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
        if (police) {
            doc.addFileToVFS('Carlito-Regular.ttf', police);
            doc.addFont('Carlito-Regular.ttf', 'Carlito', 'normal');
        }
        doc.setProperties({ title: 'Bulletin de Livraison ' + data.blNum });
        const pinceau = pinceauBL(doc, police, data.articles, data.pages);
        const { pages, blNum } = data;
        pages.forEach((liste, p) => {
            if (p > 0) doc.addPage();
            const derniere = p === pages.length - 1;
            if (p === 0) dessinerEnteteBL(pinceau, data, img);
            const bas = dessinerTableauBL(pinceau, liste, p === 0 ? BL_LAYOUT.enteteH : BL_LAYOUT.ligneH, derniere);
            if (derniere) dessinerPiedBL(pinceau, data, img, bas);
            if (pages.length > 1) {
                doc.setFont(pinceau.POLICE, 'normal');
                doc.setFontSize(8 * pinceau.FACTEUR);
                doc.setTextColor(0, 0, 0);
                doc.text(`BL-${blNum} · Page ${p + 1} / ${pages.length}`, BL_PDF.pageL / 2, BL_PDF.pageH - 38, { align: 'center' });
            }
        });

        const blob = doc.output('blob');
        await downloadBLExport(blob, `BL-${blNum}_${data.blDate}.pdf`, livraisonId, 'Bulletin de livraison exporté en PDF', session);
        if (sansSignature && session === _appSessionGen) showToast(sansSignature, 'warning');
    } catch (e) {
        console.error('exportBLPDF: échec de génération', e);
        showToast('Erreur lors de la génération du PDF', 'error');
    }
};

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

// --- Export Excel du BL : outils XML ---
// Excel refuse tout le classeur (« Nous avons trouvé un problème dans le
// contenu ») pour une seule entorse au format : cellules d'une ligne hors de
// l'ordre des colonnes, caractère interdit en XML, image dans la cellule
// privée de sa valeur, etc.

// Retire les caractères interdits en XML 1.0 (ex. tabulation verticale collée depuis Word).
const xmlSafeText = (value) => Array.from(String(value ?? ''), (ch) => {
    const c = ch.codePointAt(0);
    return c === 0x9 || c === 0xA || c === 0xD || (c >= 0x20 && c <= 0xD7FF)
        || (c >= 0xE000 && c <= 0xFFFD) || c >= 0x10000 ? ch : '';
}).join('');

// Numéro de série Excel (système 1900) d'une date AAAA-MM-JJ, null si invalide.
const excelDateSerial = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
};

// Rang de colonne d'une référence (« C2 » → 3, « AA10 » → 27).
const xlsxColIndex = (ref) => [...String(ref).replace(/[^A-Z]/g, '')]
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

const serializeXlsxXml = (doc) => {
    const cleaned = new XMLSerializer().serializeToString(doc)
        .replace(/<ns\d+:/g, '<')
        .replace(/<\/ns\d+:/g, '</')
        .replace(/ xmlns:ns\d+="[^"]*"/g, '');
    return cleaned.startsWith('<?xml')
        ? cleaned
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + cleaned;
};

// --- Export Excel du BL : édition du XML du modèle ---

// Lignes du tableau des articles dans le modèle ; au-delà de 24 articles, le
// pied de page descend d'autant de lignes.
const BL_XLSX = { debut: 15, fin: 38, signataire: 'A56' };

// Outils d'écriture dans la feuille du modèle : chaînes partagées (celles du
// modèle restent telles quelles, mise en forme comprise, les nouvelles s'ajoutent
// à la suite), cellules, fusions et styles dérivés.
const editeurFeuilleBL = (sheetDoc, ssDoc, stylesDoc) => {
    const stylesOk = stylesDoc && stylesDoc.getElementsByTagName('parsererror').length === 0;
    let stylesModifies = false;

    // Applique à une cellule une copie modifiée de son style.
    const stylesDerives = new Map();
    const deriverStyle = (cell, cle, modifier) => {
        if (!stylesOk) return;
        const cellXfs = stylesDoc.documentElement.getElementsByTagName('cellXfs')[0];
        if (!cellXfs) return;
        const id = `${cell.getAttribute('s') || 0}|${cle}`;
        if (!stylesDerives.has(id)) {
            const xfs = Array.from(cellXfs.childNodes).filter(n => n.nodeType === 1 && n.localName === 'xf');
            const base = xfs[Number(cell.getAttribute('s')) || 0];
            if (!base) return;
            const xf = base.cloneNode(true);
            modifier(xf);
            cellXfs.appendChild(xf);
            cellXfs.setAttribute('count', String(xfs.length + 1));
            stylesModifies = true;
            stylesDerives.set(id, xfs.length);
        }
        cell.setAttribute('s', String(stylesDerives.get(id)));
    };
    const aligner = (cell, attrs) => deriverStyle(cell, JSON.stringify(attrs), xf => {
        let alignment = xf.getElementsByTagName('alignment')[0];
        if (!alignment) {
            alignment = stylesDoc.createElementNS(NS, 'alignment');
            xf.insertBefore(alignment, xf.firstElementChild);
        }
        Object.entries(attrs).forEach(([k, v]) => alignment.setAttribute(k, v));
        xf.setAttribute('applyAlignment', '1');
    });

    // Format JJ.MM.AAAA : le format « date courte » du modèle dépend
    // des réglages régionaux de l'ordinateur.
    const dateSuisse = (cell) => deriverStyle(cell, 'date', xf => {
        const root = stylesDoc.documentElement;
        let numFmts = root.getElementsByTagName('numFmts')[0];
        if (!numFmts) {
            numFmts = stylesDoc.createElementNS(NS, 'numFmts');
            root.insertBefore(numFmts, root.firstElementChild);
        }
        const fmts = Array.from(numFmts.getElementsByTagName('numFmt'));
        const code = 'dd\\.mm\\.yyyy';
        let fmt = fmts.find(f => f.getAttribute('formatCode') === code);
        if (!fmt) {
            fmt = stylesDoc.createElementNS(NS, 'numFmt');
            fmt.setAttribute('numFmtId', String(Math.max(163, ...fmts.map(f => Number(f.getAttribute('numFmtId')) || 0)) + 1));
            fmt.setAttribute('formatCode', code);
            numFmts.appendChild(fmt);
            numFmts.setAttribute('count', String(fmts.length + 1));
        }
        xf.setAttribute('numFmtId', fmt.getAttribute('numFmtId'));
        xf.setAttribute('applyNumberFormat', '1');
    });

    const sstEl = ssDoc.documentElement;
    const ssIndex = new Map();
    const siEls = sstEl.getElementsByTagName('si');
    for (let i = 0; i < siEls.length; i++) {
        let text = '';
        const tEls = siEls[i].getElementsByTagName('t');
        for (let k = 0; k < tEls.length; k++) {
            if (tEls[k].parentNode.localName !== 'rPh') text += tEls[k].textContent;
        }
        if (!ssIndex.has(text)) ssIndex.set(text, i);
    }
    let ssTotal = siEls.length;
    const sharedStringIndex = (value) => {
        const text = xmlSafeText(value);
        if (ssIndex.has(text)) return ssIndex.get(text);
        const si = ssDoc.createElementNS(NS, 'si');
        const t = ssDoc.createElementNS(NS, 't');
        t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        t.textContent = text;
        si.appendChild(t);
        sstEl.appendChild(si);
        ssIndex.set(text, ssTotal);
        return ssTotal++;
    };

    // Une cellule réécrite perd formule, valeur et métadonnées
    // (vm : image dans la cellule) mais garde son style.
    const vider = (cell) => {
        ['t', 'vm', 'cm'].forEach(attr => cell.removeAttribute(attr));
        while (cell.firstChild) cell.removeChild(cell.firstChild);
    };
    const valeur = (cell, v) => {
        vider(cell);
        const vEl = sheetDoc.createElementNS(NS, 'v');
        vEl.textContent = String(v);
        cell.appendChild(vEl);
    };
    const texte = (cell, t) => {
        valeur(cell, sharedStringIndex(t));
        cell.setAttribute('t', 's');
    };
    const cellule = (row, ref) => {
        const cells = row.getElementsByTagName('c');
        for (let c = 0; c < cells.length; c++) {
            if (cells[c].getAttribute('r') === ref) return cells[c];
        }
        return null;
    };
    // Cellule créée au besoin à sa place dans la ligne : Excel exige
    // les cellules dans l'ordre des colonnes.
    const celluleCreee = (row, ref) => {
        const existing = cellule(row, ref);
        if (existing) return existing;
        const cell = sheetDoc.createElementNS(NS, 'c');
        cell.setAttribute('r', ref);
        const col = xlsxColIndex(ref);
        const next = Array.from(row.getElementsByTagName('c'))
            .find(c => xlsxColIndex(c.getAttribute('r')) > col);
        row.insertBefore(cell, next || null);
        return cell;
    };
    const fusionner = (ref) => {
        const mergeCells = sheetDoc.getElementsByTagName('mergeCells')[0];
        const merge = sheetDoc.createElementNS(NS, 'mergeCell');
        merge.setAttribute('ref', ref);
        mergeCells.appendChild(merge);
        mergeCells.setAttribute('count', String(mergeCells.getElementsByTagName('mergeCell').length));
    };
    // Après toutes les écritures : seules les chaînes encore citées par une cellule
    // restent (les exemples du modèle ne partent pas dans le fichier), renumérotées
    const finirChaines = () => {
        const valeurs = Array.from(sheetDoc.getElementsByTagName('c'))
            .filter(c => c.getAttribute('t') === 's').map(c => c.getElementsByTagName('v')[0]);
        const citees = new Set(valeurs.map(v => Number(v.textContent)));
        const rangs = new Map();
        Array.from(sstEl.getElementsByTagName('si')).forEach((si, i) => {
            if (citees.has(i)) rangs.set(i, rangs.size);
            else sstEl.removeChild(si);
        });
        valeurs.forEach(v => { v.textContent = String(rangs.get(Number(v.textContent))); });
        sstEl.setAttribute('count', String(valeurs.length));
        sstEl.setAttribute('uniqueCount', String(rangs.size));
    };

    return {
        sheetDoc, vider, valeur, texte, cellule, celluleCreee, fusionner, aligner, dateSuisse, finirChaines,
        stylesModifies: () => stylesModifies
    };
};

const numeroLigneXlsx = (row) => parseInt(row.getAttribute('r'), 10);

// Masque les 24 lignes d'articles du modèle et, au-delà de 24 articles, descend
// le pied de page de FO lignes en insérant des lignes d'articles vides.
// Renvoie les lignes d'articles par numéro.
const blPreparerLignesArticles = (ed, allRows, FO, shiftRef) => {
    const { sheetDoc } = ed;
    const { debut, fin } = BL_XLSX;
    const piedDebut = fin + 1;
    const dataRowEls = {};
    for (let i = 0; i < allRows.length; i++) {
        const r = allRows[i];
        const rn = numeroLigneXlsx(r);
        if (rn >= debut && rn <= fin) {
            dataRowEls[rn] = r;
            r.setAttribute('hidden', '1');
        }
    }
    if (FO <= 0) return dataRowEls;

    const footerRows = Array.from(allRows).filter(r => numeroLigneXlsx(r) >= piedDebut)
        .sort((a, b) => numeroLigneXlsx(b) - numeroLigneXlsx(a));
    footerRows.forEach(row => {
        const newR = numeroLigneXlsx(row) + FO;
        row.setAttribute('r', String(newR));
        const cells = row.getElementsByTagName('c');
        for (let ci = 0; ci < cells.length; ci++) {
            cells[ci].setAttribute('r', cells[ci].getAttribute('r').replace(/[0-9]+$/, '') + newR);
        }
    });
    const dimEl = sheetDoc.getElementsByTagName('dimension')[0];
    if (dimEl) dimEl.setAttribute('ref', shiftRef(dimEl.getAttribute('ref')));
    const mergeCells = sheetDoc.getElementsByTagName('mergeCell');
    for (let mi = 0; mi < mergeCells.length; mi++) {
        mergeCells[mi].setAttribute('ref', shiftRef(mergeCells[mi].getAttribute('ref')));
    }
    const sheetDataEl = sheetDoc.getElementsByTagName('sheetData')[0];
    const templateRow = dataRowEls[fin] || dataRowEls[debut];
    for (let i = 0; i < FO; i++) {
        const newRowNum = piedDebut + i;
        const insertBefore = Array.from(allRows).find(r => numeroLigneXlsx(r) === piedDebut + FO) || null;
        const newRow = sheetDoc.createElementNS(NS, 'row');
        newRow.setAttribute('r', String(newRowNum));
        newRow.setAttribute('spans', '1:6');
        newRow.setAttribute('hidden', '1');
        ['A', 'B', 'C', 'D'].forEach(col => {
            const nc = sheetDoc.createElementNS(NS, 'c');
            nc.setAttribute('r', col + newRowNum);
            const s = templateRow && ed.cellule(templateRow, col + fin)?.getAttribute('s');
            if (s) nc.setAttribute('s', s);
            const vEl = sheetDoc.createElementNS(NS, 'v');
            vEl.textContent = '0';
            nc.appendChild(vEl);
            newRow.appendChild(nc);
        });
        if (insertBefore && insertBefore.parentNode) {
            insertBefore.parentNode.insertBefore(newRow, insertBefore);
        } else {
            sheetDataEl.appendChild(newRow);
        }
        dataRowEls[newRowNum] = newRow;
    }
    return dataRowEls;
};

// Une ligne par article ; les lignes restantes sont vidées et restent masquées.
const blEcrireArticles = (ed, dataRowEls, articles, FO) => {
    const colonnes = (row) => {
        const n = row.getAttribute('r');
        return ['A', 'B', 'C', 'D'].map(col => ed.cellule(row, col + n));
    };
    articles.forEach((item, idx) => {
        const row = dataRowEls[BL_XLSX.debut + idx];
        if (!row) return;
        const [cellA, cellB, cellC, cellD] = colonnes(row);
        if (cellA) ed.valeur(cellA, item.quantite);
        if (cellB) ed.texte(cellB, 'ThéCol - Thé Froid Artisanal');
        if (cellC) ed.texte(cellC, item.aromeNom);
        if (cellD) {
            ed.texte(cellD, item.formatNom);
            ed.aligner(cellD, { shrinkToFit: '1' });
        }
        // Arôme trop long pour sa colonne : la ligne s'agrandit.
        const hauteur = item.aromeLignes.length;
        if (hauteur > 1) {
            [cellA, cellB, cellD].forEach(cell => cell && ed.aligner(cell, { vertical: 'center' }));
            if (cellC) ed.aligner(cellC, { vertical: 'center', wrapText: '1' });
            row.setAttribute('ht', String(14.5 * hauteur));
            row.setAttribute('customHeight', '1');
        }
        row.removeAttribute('hidden');
    });
    for (let rn = BL_XLSX.debut + articles.length; rn <= BL_XLSX.fin + FO; rn++) {
        const row = dataRowEls[rn];
        if (!row) continue;
        row.setAttribute('hidden', '1');
        const [cellA, ...textes] = colonnes(row);
        if (cellA) ed.valeur(cellA, 0);
        textes.forEach(cell => cell && ed.texte(cell, ' '));
    }
};

// En-tête (numéro, date, destinataire) et pied de page (caisses IFCO,
// facturation, signature). D57:F59 (fusionnées) porte l'image de montagne
// placée dans la cellule : sa valeur #VALUE! est le repli de l'image, à garder.
const blEcrireEnTeteEtPied = (ed, allRows, data, FO) => {
    const { blNum, blDate, cVerte, cNoire, clientSociete, clientContact, clientAdresse, clientLocalite,
        facturationMode, facturationDestinataire } = data;
    // Ligne du destinataire : C:F fusionnées, réduite si elle est trop longue.
    const ecrireDestinataire = (row, texte) => {
        const n = row.getAttribute('r');
        const cellF = ed.celluleCreee(row, 'F' + n);
        const style = cellF.getAttribute('s');
        ed.vider(cellF);
        const cellC = ed.celluleCreee(row, 'C' + n);
        if (style) cellC.setAttribute('s', style);
        ed.texte(cellC, texte || ' ');
        ed.aligner(cellC, { horizontal: 'right', shrinkToFit: '1' });
        ed.fusionner(`C${n}:F${n}`);
    };
    const destinataires = { 7: clientSociete, 8: clientContact, 9: clientAdresse, 10: clientLocalite };
    const modes = { [47 + FO]: 'email', [48 + FO]: 'poste', [49 + FO]: 'autre' };

    for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
        const rowNum = parseInt(row.getAttribute('r'));
        if (rowNum >= BL_XLSX.debut && rowNum <= BL_XLSX.fin + FO) continue;

        if (rowNum === 2) ed.texte(ed.celluleCreee(row, 'C2'), `BL-${blNum}`);
        if (rowNum === 5) {
            const cellF = ed.cellule(row, 'F5');
            if (cellF) {
                const serial = excelDateSerial(blDate);
                if (serial !== null) {
                    ed.valeur(cellF, serial);
                    ed.dateSuisse(cellF);
                } else {
                    ed.texte(cellF, blDate || ' ');
                }
            }
        }
        if (rowNum in destinataires) ecrireDestinataire(row, destinataires[rowNum]);

        if (rowNum === 54 + FO) {
            const cellA = ed.cellule(row, 'A' + rowNum);
            if (cellA) {
                ed.texte(cellA, clientSociete || clientContact || ' ');
                ed.aligner(cellA, { horizontal: 'left', shrinkToFit: '1' });
                ed.fusionner(`A${rowNum}:F${rowNum}`);
            }
        }
        if (rowNum in modes) {
            const cellD = ed.cellule(row, 'D' + rowNum);
            if (cellD) ed.texte(cellD, facturationMode === modes[rowNum] ? 'x' : ' ');
        }
        // Ligne « À » : adresse e-mail ou autre destination de la facture
        // (sans mode choisi, le texte du modèle reste).
        if (rowNum === 51 + FO && facturationMode) {
            const cellE = ed.celluleCreee(row, 'E' + rowNum);
            ed.texte(cellE, facturationDestinataire || ' ');
            if (facturationLignesBL(facturationDestinataire).length > 1) {
                ed.aligner(cellE, { horizontal: 'left', vertical: 'top', wrapText: '1' });
                ed.fusionner(`E${rowNum}:F${rowNum + 1}`);
            } else {
                ed.aligner(cellE, { horizontal: 'left', shrinkToFit: '1' });
                ed.fusionner(`E${rowNum}:F${rowNum}`);
            }
        }
        // Caisses vertes et noires livrées ; A50:A51 vidées
        if (rowNum >= 48 + FO && rowNum <= 51 + FO) {
            const cellA = ed.cellule(row, 'A' + rowNum);
            if (cellA) {
                if (rowNum === 48 + FO) ed.valeur(cellA, cVerte);
                else if (rowNum === 49 + FO) ed.valeur(cellA, cNoire);
                else ed.vider(cellA);
            }
        }
    }
};

// Ouverture en haut de page et impression A4 : zone A:F (l'image du titre
// déborde d'1 mm sur G et ajoutait une page presque vide). Jusqu'à 24 articles,
// le BL tient sur une page (réduit au besoin) ; au-delà, pages à 100 % coupées
// par paginerBL, comme le PDF, avec l'en-tête QTT / Description répété.
const blMiseEnPage = (ed, allRows, pages, blNum, FO) => {
    const { sheetDoc } = ed;
    const sheetView = sheetDoc.getElementsByTagName('sheetView')[0];
    if (sheetView) {
        sheetView.removeAttribute('topLeftCell');
        const selections = sheetView.getElementsByTagName('selection');
        for (let si = 0; si < selections.length; si++) {
            selections[si].setAttribute('activeCell', 'A1');
            selections[si].setAttribute('sqref', 'A1');
        }
    }

    const wsRoot = sheetDoc.documentElement;
    const rowNums = Array.from(allRows, numeroLigneXlsx).filter(Number.isFinite);
    const pageSetupEl = wsRoot.getElementsByTagName('pageSetup')[0];
    const pageMarginsEl = wsRoot.getElementsByTagName('pageMargins')[0];
    if (pageMarginsEl && !wsRoot.getElementsByTagName('printOptions')[0]) {
        // Centré sur la largeur : une page réduite ne reste pas collée à gauche.
        const printOptions = sheetDoc.createElementNS(NS, 'printOptions');
        printOptions.setAttribute('horizontalCentered', '1');
        wsRoot.insertBefore(printOptions, pageMarginsEl);
    }
    if (FO === 0) {
        let sheetPr = wsRoot.getElementsByTagName('sheetPr')[0];
        if (!sheetPr) {
            sheetPr = sheetDoc.createElementNS(NS, 'sheetPr');
            wsRoot.insertBefore(sheetPr, wsRoot.firstElementChild);
        }
        let pageSetUpPr = sheetPr.getElementsByTagName('pageSetUpPr')[0];
        if (!pageSetUpPr) {
            pageSetUpPr = sheetDoc.createElementNS(NS, 'pageSetUpPr');
            sheetPr.appendChild(pageSetUpPr);
        }
        pageSetUpPr.setAttribute('fitToPage', '1');
        if (pageSetupEl) {
            pageSetupEl.setAttribute('fitToWidth', '1');
            pageSetupEl.setAttribute('fitToHeight', '1');
        }
    } else if (pageSetupEl) {
        const headerFooter = sheetDoc.createElementNS(NS, 'headerFooter');
        const oddFooter = sheetDoc.createElementNS(NS, 'oddFooter');
        oddFooter.textContent = `&C&8BL-${xmlSafeText(blNum).replace(/&/g, '&&')} · Page &P / &N`;
        headerFooter.appendChild(oddFooter);
        wsRoot.insertBefore(headerFooter, pageSetupEl.nextSibling);
        const rowBreaks = sheetDoc.createElementNS(NS, 'rowBreaks');
        rowBreaks.setAttribute('count', String(pages.length - 1));
        rowBreaks.setAttribute('manualBreakCount', String(pages.length - 1));
        let derniereLigne = BL_XLSX.debut - 1;
        pages.slice(0, -1).forEach(page => {
            derniereLigne += page.length;
            const brk = sheetDoc.createElementNS(NS, 'brk');
            // id : ligne (comptée depuis 0) qui ouvre la page suivante.
            brk.setAttribute('id', String(derniereLigne));
            brk.setAttribute('max', '16383');
            brk.setAttribute('man', '1');
            rowBreaks.appendChild(brk);
        });
        wsRoot.insertBefore(rowBreaks, headerFooter.nextSibling);
    }
    // Dernière ligne imprimée
    return Math.max(61 + FO, ...rowNums);
};

// Zone d'impression A1:F<dernière ligne> et, sur plusieurs pages, ligne 14 répétée
const blZoneImpression = (workbookXml, derniereLigne, FO) => {
    const sheetName = (/<sheet\b[^>]*\sname="([^"]*)"/.exec(workbookXml) || [])[1];
    if (!sheetName) return null;
    const sheetRef = `'${sheetName.replace(/'|&apos;/g, "''")}'`;
    const names = `<definedName name="_xlnm.Print_Area" localSheetId="0">${sheetRef}!$A$1:$F$${derniereLigne}</definedName>`
        + (FO > 0 ? `<definedName name="_xlnm.Print_Titles" localSheetId="0">${sheetRef}!$14:$14</definedName>` : '');
    const wbXml = workbookXml.replace(/<definedName name="_xlnm\.Print_(?:Area|Titles)" localSheetId="0">[^<]*<\/definedName>/g, '');
    return /<definedNames>/.test(wbXml)
        ? wbXml.replace('<definedNames>', `<definedNames>${names}`)
        : wbXml.replace('</sheets>', `</sheets><definedNames>${names}</definedNames>`);
};

// Le tableau suit le pied de page ; son filtre QTT ne gardait que 6, 12, 18 et
// 24 : il reprend la règle de l'export (QTT ≠ 0).
const blTableauXml = (tableXml, shiftRef) => tableXml
    .replace(/(<(?:table|autoFilter)\b[^>]*?\sref=")([^"]+)"/g, (m, head, ref) => `${head}${shiftRef(ref)}"`)
    .replace(/<filterColumn colId="0">[\s\S]*?<\/filterColumn>/,
        '<filterColumn colId="0"><customFilters><customFilter operator="notEqual" val="0"/></customFilters></filterColumn>');

// Le « À » (image opaque) passe de la ligne 7 à la ligne 6 : il masquait les
// noms longs. Les images du pied suivent les lignes ajoutées (lignes comptées depuis 0).
const blDessinXml = (drawingXml, FO) => drawingXml.replace(
    /<xdr:row>6<\/xdr:row>\s*<xdr:rowOff>19049<\/xdr:rowOff>([\s\S]*?)<xdr:row>7<\/xdr:row>\s*<xdr:rowOff>27244<\/xdr:rowOff>/,
    '<xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff>$1<xdr:row>5</xdr:row><xdr:rowOff>198695</xdr:rowOff>'
).replace(/<xdr:row>(\d+)<\/xdr:row>/g, (m, r) => `<xdr:row>${Number(r) >= BL_XLSX.fin ? Number(r) + FO : r}</xdr:row>`);

// Parties XML du modèle, null (avec un message) si la feuille ou ses chaînes manquent
const lirePartiesModeleBL = async (zip) => {
    const fichiers = {
        sheet: 'xl/worksheets/sheet1.xml', ss: 'xl/sharedStrings.xml', table: 'xl/tables/table1.xml',
        drawing: 'xl/drawings/drawing1.xml', styles: 'xl/styles.xml', workbook: 'xl/workbook.xml'
    };
    const parties = Object.fromEntries(Object.entries(fichiers).map(([cle, nom]) => [cle, zip.file(nom)]));
    if (!parties.sheet || !parties.ss) {
        showToast('Feuille non trouvée dans le template', 'error');
        return null;
    }
    return parties;
};

// Remplit le modèle ouvert ; false (avec un message) si son XML est illisible
const remplirModeleBL = (zip, xml, data) => {
    const { articles, pages, blNum } = data;
    const parser = new DOMParser();
    const stylesDoc = xml.styles ? parser.parseFromString(xml.styles, 'text/xml') : null;
    const ssDoc = parser.parseFromString(xml.ss, 'text/xml');
    if (ssDoc.getElementsByTagName('parsererror').length > 0) {
        showToast('Erreur lecture des chaînes partagées', 'error');
        return false;
    }
    const sheetDoc = parser.parseFromString(xml.sheet, 'text/xml');
    if (sheetDoc.getElementsByTagName('parsererror').length > 0) {
        showToast('Erreur parsing du template XML', 'error');
        return false;
    }
    const ed = editeurFeuilleBL(sheetDoc, ssDoc, stylesDoc);
    const allRows = sheetDoc.getElementsByTagName('row');
    const FO = Math.max(0, articles.length - 24);
    // Décale de FO les lignes du pied de page dans une plage (« D57:F59 »).
    const shiftRef = (ref) => ref.replace(/([A-Z]+)(\d+)/g, (m, col, row) =>
        col + (Number(row) > BL_XLSX.fin ? Number(row) + FO : row));

    const dataRowEls = blPreparerLignesArticles(ed, allRows, FO, shiftRef);
    blEcrireArticles(ed, dataRowEls, articles, FO);
    blEcrireEnTeteEtPied(ed, allRows, data, FO);
    const derniereLigne = blMiseEnPage(ed, allRows, pages, blNum, FO);
    const noFolders = { createFolders: false };
    const workbookXml = xml.workbook && blZoneImpression(xml.workbook, derniereLigne, FO);
    if (workbookXml) zip.file('xl/workbook.xml', workbookXml, noFolders);
    ed.finirChaines();

    zip.file('xl/worksheets/sheet1.xml', serializeXlsxXml(sheetDoc), noFolders);
    zip.file('xl/sharedStrings.xml', serializeXlsxXml(ssDoc), noFolders);
    if (ed.stylesModifies()) zip.file('xl/styles.xml', serializeXlsxXml(stylesDoc), noFolders);
    if (xml.table) zip.file('xl/tables/table1.xml', blTableauXml(xml.table, shiftRef), noFolders);
    if (xml.drawing) zip.file('xl/drawings/drawing1.xml', blDessinXml(xml.drawing, FO), noFolders);
    return true;
};

const exportBLExcel = async (livraisonId) => {
    const session = _appSessionGen;
    if (typeof JSZip === 'undefined') { showToast('Bibliothèque Excel non chargée', 'error'); return; }
    const data = prepareBLExport(livraisonId);
    if (!data) return;

    let zip;
    let parties;
    try {
        zip = await ouvrirModele('bl');
        parties = await lirePartiesModeleBL(zip);
    } catch (err) {
        console.error('Modèle du BL :', err);
        showToast(err.message, 'error');
        return;
    }
    if (!parties) return;
    try {
        const entrees = Object.entries(parties);
        const textes = await Promise.all(entrees.map(([, fichier]) => (fichier ? fichier.async('string') : null)));
        const xml = Object.fromEntries(entrees.map(([cle], i) => [cle, textes[i]]));
        if (!remplirModeleBL(zip, xml, data)) return;
    } catch (err) {
        console.error('Parse error:', err);
        showToast('Erreur lecture template', 'error');
        return;
    }
    try {
        const blob = await zip.generateAsync({
            type: 'blob',
            compression: 'DEFLATE',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        await downloadBLExport(blob, `BL-${data.blNum}_${data.blDate}.xlsx`, data.livraison.id, 'Bulletin de livraison exporté', session);
    } catch (err) {
        console.error('ZIP gen error:', err);
        showToast('Erreur génération fichier', 'error');
    }
};
