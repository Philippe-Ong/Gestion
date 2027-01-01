// Modèles Excel (app-modeles.js) : import dans Firestore, refus des mauvais fichiers,
// copie de l'appareil sans réseau, exports sans texte d'exemple, modèle absent.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const JSZip = require('jszip');
const { ouvrirSession } = require('./outils/session');
const { brancherFichiers } = require('./outils/fichiers');
const { MODELES, cheminModele, lireModele, enregistrerModeles, brancherIndexedDB } = require('./outils/modeles');
const { RACINE } = require('./outils/charger');

const fichier = (nom, contenu) => Object.assign(new Blob([contenu]), { name: nom });
const ouvrir = (cles = MODELES) => {
    const s = ouvrirSession();
    const fichiers = brancherFichiers(s.ctx);
    const copies = brancherIndexedDB(s.ctx);
    enregistrerModeles(s, cles);
    return { s, fichiers, copies };
};
const importer = async (s, ...fichiers) => {
    s.ctx.fichiersChoisis = { target: { files: fichiers, value: 'x' } };
    const fin = s.evaluer('importerModeles(fichiersChoisis)');
    for (let i = 0; i < 50 && !s.ctx.document.querySelector('#__confirmOkBtn'); i++) await s.attendre(5);
    return fin;
};
const modifier = async (cle, chemin, changer) => {
    const zip = await JSZip.loadAsync(lireModele(cle));
    zip.file(chemin, changer(await zip.file(chemin).async('string')));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};

test('les trois modèles importés ensemble sont reconnus et rangés dans Firestore', async () => {
    const { s, copies } = ouvrir([]);
    s.evaluer('renderParametres()');
    await s.attendre(20);
    assert.equal(s.ctx.document.querySelectorAll('#listeModeles .badge-warning').length, 3, 'trois modèles à importer');
    await importer(s, ...['compta', 'bl', 'facture'].map(cle => fichier(`${cle}.xlsx`, lireModele(cle))));
    for (const cle of MODELES) {
        const { contenu, updatedAt } = s.firestore.lire(cheminModele(cle));
        assert.ok(Buffer.from(contenu, 'base64').equals(lireModele(cle)), cle);
        assert.ok(updatedAt.toMillis());
        assert.equal(copies.get('thecol-modeles').get(cle).contenu, contenu, 'copie de l’appareil');
    }
    assert.deepEqual(s.toasts(), ['success : 3 modèles enregistrés']);
    const liste = s.ctx.document.getElementById('listeModeles');
    assert.equal(liste.textContent.match(/Importé le 15\.0?6\.2026/g).length, 3);
    assert.equal(liste.querySelectorAll('.settings-item [data-click="modele-telecharger"]').length, 3);
});

test('les identifiants des modèles sont permis par les règles Firestore', () => {
    const motif = /id\.matches\('(\(number[^']+)'\)/.exec(fs.readFileSync(path.join(RACINE, 'firestore.rules'), 'utf8'))[1];
    for (const cle of MODELES) assert.match(cheminModele(cle).replace('syncMeta/', ''), new RegExp(`^(?:${motif})$`));
});

test('un classeur inconnu, illisible, trop lourd ou déjà rempli est refusé', async () => {
    const { s } = ouvrir([]);
    const inconnu = await modifier('bl', 'xl/workbook.xml', xml => xml.replace('name="Bulletin de livraison"', 'name="Feuil1"'));
    const factureRemplie = await modifier('facture', 'xl/worksheets/sheet1.xml',
        xml => xml.replace(/<c r="A16"([^>]*?)\/>/, '<c r="A16"$1><v>12</v></c>'));
    const comptaRemplie = await modifier('compta', 'xl/worksheets/sheet4.xml', xml => xml.replace('<row r="1620"', '<row r="13"><c r="A13"><v>46000</v></c></row><row r="1620"'));
    await importer(s, fichier('inconnu.xlsx', inconnu), fichier('texte.xlsx', 'bonjour'), fichier('gros.xlsx', Buffer.alloc(701 * 1024)),
        fichier('facture.xlsx', factureRemplie), fichier('compta.xlsx', comptaRemplie));
    assert.deepEqual(s.toasts(), [
        'error : « inconnu.xlsx » : ce n’est pas un modèle de bulletin, de facture ou de comptabilité',
        'error : « texte.xlsx » : classeur Excel illisible',
        'error : « gros.xlsx » : fichier trop lourd (700 Ko au maximum)',
        'error : « facture.xlsx » : ce fichier contient déjà des données, importez le modèle vide',
        'error : « compta.xlsx » : ce fichier contient déjà des données, importez le modèle vide'
    ]);
    assert.deepEqual(s.firestore.ecritures, []);
});

test('remplacer un modèle demande confirmation', async () => {
    const { s } = ouvrir();
    const nouveau = await modifier('facture', 'docProps/core.xml', xml => xml.replace('Auteur du modèle', 'Nouveau modèle'));
    const avant = s.firestore.lire(cheminModele('facture')).contenu;
    for (const accepte of [false, true]) {
        const fin = await Promise.race([importer(s, fichier('facture.xlsx', nouveau)), s.attendre(100)]) ?? null;
        assert.equal(fin, null);
        assert.match(s.modale().textContent, /Remplacer le modèle « Facture »/);
        await s.confirmer(accepte);
        await s.attendre(50);
        assert.equal(s.firestore.lire(cheminModele('facture')).contenu === avant, !accepte);
    }
});

test('un BL exporté ne garde aucun texte d’exemple ni auteur du modèle', async () => {
    const { s, fichiers } = ouvrir();
    await s.evaluer("exportBLExcel('bl2')");
    const zip = await JSZip.loadAsync(Buffer.from(await fichiers.telechargements[0].blob.arrayBuffer()));
    const textes = await Promise.all(Object.values(zip.files).filter(f => /\.(xml|rels)$/.test(f.name)).map(f => f.async('string')));
    assert.doesNotMatch(textes.join('\n'), /du modèle|du Modèle|Modèleville/);
    const feuille = await zip.file('xl/worksheets/sheet1.xml').async('string');
    const chaines = [...(await zip.file('xl/sharedStrings.xml').async('string')).matchAll(/<si\b[\s\S]*?<\/si>/g)].length;
    const rangs = [...feuille.matchAll(/<c\b[^>]*t="s"[^>]*>\s*<v>(\d+)<\/v>/g)].map(m => Number(m[1]));
    assert.equal(new Set(rangs).size, chaines, 'chaque texte est cité par une cellule');
    assert.ok(Math.max(...rangs) < chaines);
});

test('sans modèle : pas de BL Excel, PDF sans signature, message clair', async () => {
    const { s, fichiers } = ouvrir([]);
    await s.evaluer("exportBLExcel('bl2')");
    assert.equal(fichiers.telechargements.length, 0);
    await s.evaluer("exportBLPDF('bl2')");
    assert.equal(fichiers.telechargements.length, 1);
    assert.doesNotMatch(JSON.stringify(await fichiers.lire(0)), /Camille Exemple/);
    assert.deepEqual(s.toasts(), [
        'error : Modèle « Bulletin de livraison » à importer dans Paramètres',
        'success : Bulletin de livraison exporté en PDF',
        'warning : PDF sans signature. Modèle « Bulletin de livraison » à importer dans Paramètres'
    ]);
});

test('hors ligne, l’export se sert de la copie de l’appareil, effacée à la déconnexion', async () => {
    const { s, fichiers, copies } = ouvrir();
    await s.evaluer('prechargerModeles()');
    assert.deepEqual([...copies.get('thecol-modeles').keys()], MODELES);
    // Nouvelle ouverture de l'app, sans réseau
    s.evaluer('_appSessionGen++');
    s.ctx.navigator.onLine = false;
    await s.evaluer("exportBLExcel('bl2')");
    assert.equal(fichiers.telechargements.length, 1);
    await s.evaluer('oublierModeles()');
    assert.equal(copies.size, 0);
    await s.evaluer("exportBLExcel('bl2')");
    assert.equal(fichiers.telechargements.length, 1);
    assert.match(s.toasts().at(-1), /indisponible : vérifiez la connexion/);
});

test('le site et l’application mobile ne contiennent ni modèle Excel ni signature', () => {
    const parcourir = (dossier) => fs.readdirSync(path.join(RACINE, dossier), { withFileTypes: true }).flatMap(f => {
        const chemin = path.join(dossier, f.name);
        if (['node_modules', '.git', 'www', 'android', 'ios'].includes(f.name)) return [];
        return f.isDirectory() ? parcourir(chemin) : [chemin.replaceAll('\\', '/')];
    });
    assert.deepEqual(parcourir('').filter(f => /\.xlsx?$|signature\.\w+$/i.test(f)).sort(), MODELES.map(c => `tests/modeles/${c}.xlsx`).sort());
    // Fichiers gardés par le service worker : tous présents dans le dépôt
    const portee = 'https://exemple.ch/';
    const ctx = { URL, self: { registration: { scope: portee }, addEventListener() {} } };
    const gardes = vm.runInNewContext(`${fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8')}\nFICHIERS`, ctx);
    for (const url of gardes) assert.ok(fs.existsSync(path.join(RACINE, url.replace(portee, ''))), url);
});
