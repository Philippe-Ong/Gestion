// Import Excel des recettes (Paramètres › « Arômes et recettes ») : lecture du tableau,
// aperçu, enregistrement. Le classeur exporté est dans exports.test.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirSession } = require('./outils/session');
const { brancherFichiers } = require('./outils/fichiers');
const { jeuDeDonnees } = require('./donnees');

const ENTETES = ['Arôme', 'Ingrédient', 'Quantité pour 1 litre', 'Unité'];
const ouvrir = async (lignes, tables = jeuDeDonnees()) => {
    const s = ouvrirSession({ tables });
    brancherFichiers(s.ctx);
    s.ctx.XLSX.read = () => {
        const classeur = s.ctx.XLSX.utils.book_new();
        s.ctx.XLSX.utils.book_append_sheet(classeur, s.ctx.XLSX.utils.aoa_to_sheet([['Abricot'], ['Pour produire :', 10, 'litres']]), 'Calculateur');
        s.ctx.XLSX.utils.book_append_sheet(classeur, s.ctx.XLSX.utils.aoa_to_sheet(lignes), 'Recettes');
        return classeur;
    };
    s.ctx.fichier = { value: 'x', files: [{ name: 'recettes.xlsx', arrayBuffer: async () => new ArrayBuffer(0) }] };
    await s.evaluer('lireRecettesExcel(fichier)');
    const doc = s.ctx.document;
    const lire = (table) => s.json(s.evaluer(`DB.get('${table}')`));
    return {
        s, lire,
        ligne: (nom) => [...doc.querySelectorAll('#recettesImportForm .recette-import-ligne')].find(l => l.textContent.includes(nom)),
        texte: (nom) => {
            const l = [...doc.querySelectorAll('#recettesImportForm .recette-import-ligne')].find(x => x.textContent.includes(nom));
            return l ? l.textContent.replace(/\s+/g, ' ').trim() : '';
        },
        recette: (nom) => {
            const arome = lire('aromes').find(a => a.nom === nom);
            return arome && lire('recettes').find(r => r.aromeId === arome.id);
        },
        importer: async (accepter = true) => {
            const fin = s.evaluer('saveRecettesImport()');
            if (doc.getElementById('__confirmOkBtn')) await s.confirmer(accepter);
            await fin;
        }
    };
};

test('un classeur exporté puis relu ne change rien', async () => {
    const source = ouvrirSession();
    const liste = source.json(source.evaluer("recettesPourExcel(DB.get('aromes'), DB.get('recettes'))"));
    const i = await ouvrir([ENTETES, ...liste.flatMap(r => r.ingredients.length ? r.ingredients.map(g => [r.nom, g.nom, g.quantite, g.unite]) : [[r.nom]])]);
    const c = i.s.evaluer('comparerImportRecettesCourant()');
    assert.ok(c.lignes.length >= 3);
    assert.ok(c.lignes.every(l => !l.erreur && !l.ecarts.length));
    assert.equal(c.absents.length, 0);
    const avant = i.lire('recettes');
    await i.importer();
    assert.deepEqual(i.lire('recettes'), avant);
});

test('recette modifiée, arôme ajouté, lignes en erreur', async () => {
    const i = await ouvrir([
        ['Mes recettes'], ENTETES,
        ['Hibiscus', 'Eau', 1, 'L'], ['', 'Sucre', '0,07', 'kg'], ['hibiscus', 'Hibiscus', 8, 'gr'],
        ['Menthe', 'Menthe', 'un peu', 'g'],
        ['Sureau <b>', 'Eau', 1.1, 'litre'], ['Sureau <b>', 'Fleur inconnue', 3, 'g'],
        [], ['Citron']
    ]);
    assert.match(i.texte('Hibiscus'), /Sucre : 60 g → 0,07 kg/);
    assert.match(i.texte('Hibiscus'), /Acide citrique : retiré/);
    assert.match(i.texte('Menthe'), /quantité à corriger pour Menthe/);
    assert.ok(i.ligne('Menthe').querySelector('input').hasAttribute('disabled'));
    assert.match(i.texte('Sureau <b>'), /nouveau.*Fleur inconnue : 3 g absent de l’inventaire/);
    assert.match(i.texte('Citron'), /sans recette dans le fichier/);
    const avant = { menthe: i.recette('Menthe'), hibiscus: i.recette('Hibiscus') };
    await i.importer();
    assert.deepEqual(i.recette('Menthe'), avant.menthe);
    const hibiscus = i.recette('Hibiscus');
    assert.equal(hibiscus.id, avant.hibiscus.id);
    assert.deepEqual(hibiscus.ingredients.map(g => [g.nom, g.quantite, g.unite]), [['Eau', 1, 'L'], ['Sucre', 0.07, 'kg'], ['Hibiscus', 8, 'g']]);
    assert.equal(i.recette('Sureau <b>').ingredients.length, 2);
    assert.equal(i.lire('aromes').find(a => a.nom === 'Sureau <b>').actif, true);
});

test('refus de la confirmation et case décochée : rien n’est écrit', async () => {
    const lignes = [ENTETES, ['Hibiscus', 'Eau', 2, 'L']];
    const i = await ouvrir(lignes);
    const avant = i.lire('recettes');
    await i.importer(false);
    assert.deepEqual(i.lire('recettes'), avant);
    i.ligne('Hibiscus').querySelector('input').checked = false;
    await i.importer();
    assert.deepEqual(i.lire('recettes'), avant);
});

test('noms de l’inventaire, Noël et acide terroir', async () => {
    const tables = jeuDeDonnees();
    tables.aromes.push({ id: 'a9', nom: 'Orange sanguine et cannelle', couleur: '#aa3300', actif: true });
    tables.inventaire.push({ id: 'i90', categorie: 'consommable', type: 'ingredient', nom: 'Infusion orange sanguine', quantite: 300, unite: 'g' });
    const i = await ouvrir([ENTETES, ['Noël', 'Orange sanguine', 2, 'g'], ['Pêche', 'Acide citrique classique', 1, 'g'], ['Verveine citron', 'Eau', 1, 'L']], tables);
    assert.match(i.texte('Orange sanguine et cannelle'), /« Noël » dans le fichier/);
    assert.match(i.texte('Verveine citron'), /nouveau/);
    assert.match(i.texte('Orange sanguine et cannelle'), /Infusion orange sanguine : 2 g/);
    await i.importer();
    assert.equal(i.recette('Orange sanguine et cannelle').ingredients[0].nom, 'Infusion orange sanguine');
    assert.deepEqual(i.recette('Pêche').ingredients, [{ nom: 'Acide citrique', quantite: 1, unite: 'g' }]);
    assert.equal(i.lire('aromes').length, tables.aromes.length + 1);
    assert.equal(i.recette('Citron'), undefined);
});

test('arômes absents : supprimés seulement si cochés et inutilisés', async () => {
    const tables = jeuDeDonnees();
    tables.aromes.push({ id: 'a9', nom: 'Ancien', couleur: '#aa3300', actif: true });
    tables.recettes.push({ id: 'r9', aromeId: 'a9', nom: 'Ancien', ingredients: [{ nom: 'Eau', quantite: 1, unite: 'L' }] });
    const i = await ouvrir([ENTETES, ['Pêche', 'Eau', 3, 'L']], tables);
    assert.ok(i.ligne('Supprimer Hibiscus').querySelector('input').hasAttribute('disabled'));
    const ancien = i.ligne('Supprimer Ancien').querySelector('input');
    assert.equal(ancien.checked, false);
    ancien.checked = true;
    await i.importer();
    assert.equal(i.lire('aromes').some(a => a.id === 'a9'), false);
    assert.equal(i.lire('recettes').some(r => r.id === 'r9'), false);
    assert.ok(i.recette('Hibiscus'));
});

test('recette changée pendant la confirmation : l’aperçu est refait, rien n’est écrit', async () => {
    const i = await ouvrir([ENTETES, ['Hibiscus', 'Eau', 2, 'L']]);
    const fin = i.s.evaluer('saveRecettesImport()');
    i.s.evaluer("{ const r = DB.get('recettes'); r.find(x => x.id === 'r1').ingredients[0].quantite = 1.5; DB.set('recettes', r); }");
    await i.s.confirmer();
    await fin;
    assert.equal(i.recette('Hibiscus').ingredients[0].quantite, 1.5);
    assert.match(i.texte('Hibiscus'), /Eau : 1,5 L → 2 L/);
});

test('fichier sans tableau de recettes : refusé', async () => {
    const i = await ouvrir([['Nom', 'Quantité'], ['Sucre', 3]]);
    assert.ok(!i.s.ctx.document.getElementById('recettesImportForm'));
    assert.ok(i.s.ctx.document.getElementById('toastContainer').textContent.includes('Aucun tableau'));
});
