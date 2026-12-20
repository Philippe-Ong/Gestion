// =============================================================================
// Jumeau 3D — atelier : bâtiment, pièces, mobilier, équipement de production,
// stock, expédition, réserve, bouteilles vides et équipe.
// =============================================================================

// --- Bâtiment : terrain arboré, rez-de-chaussée, dalle de l'étage, façades, cloisons coupées (maquette) ---
const TWIN_TREES = [
    [-16.8, -15.2, 1.1, 0], [-10.2, -16.4, 1.25, 1], [-3.6, -15.6, 1.0, 2], [3.1, -16.8, 1.2, 3], [9.4, -15.4, 1.05, 0],
    [15.8, -16.2, 1.25, 1], [-19.6, -6.4, 1.15, 2], [-20.2, 3.2, 1.0, 3], [19.8, -7.0, 1.1, 1], [20.4, 2.6, 1.2, 0],
    [-17.6, 13.8, 0.95, 1], [17.0, 14.2, 1.0, 2]
];
// Feuillages d'automne (orangé, jaune, vert, rouille), nuances tirées au hasard par bouquet
const TWIN_TREE_COLORS = [
    ['#B8733A', '#C98744', '#A6612F', '#8E5A2E'],
    ['#C7A548', '#B8963E', '#D2B45C', '#9C8236'],
    ['#748A44', '#86984F', '#647A3A', '#5A6B35'],
    ['#A4513A', '#B4623F', '#8F4532', '#7C4A33']
];

const TWIN_ROOMS = [
    { id: 'labo', x: [-12, -1.76], z: [-8, -1.06], floor: 'floorLab' },
    { id: 'laverie', x: [-1.76, 1.76], z: [-8, -1.06], floor: 'floorMosaic' },
    { id: 'stock', x: [1.76, 12], z: [-8, -1.06], floor: 'floorLab' },
    { id: 'couloir', x: [-12, 12], z: [-1.06, 1.46], floor: 'floorGrey' },
    { id: 'reserve', x: [-12, -1.76], z: [1.46, 8], floor: 'floorMosaic' },
    { id: 'vestiaire', x: [-1.76, 1.76], z: [1.46, 8], floor: 'floorGrey' },
    { id: 'expedition', x: [1.76, 12], z: [1.46, 8], floor: 'floorGrey' }
];

// Façades : [centre, largeur] des fenêtres et portes le long du mur ; finitions intérieures par tronçon
const TWIN_FACADES = [
    { id: 'back', axis: 'x', at: -8.125, out: -1, from: -12.25, to: 12.25,
        windows: [[-9.4, 2.6], [-5.0, 2.6], [0, 1.4], [4.9, 2.6], [9.3, 2.6]], doors: [],
        finish: [[-12.25, -1.76, 'panel'], [-1.76, 1.76, 'faience'], [1.76, 12.25, 'panel']] },
    { id: 'front', axis: 'x', at: 8.125, out: 1, from: -12.25, to: 12.25,
        windows: [[-5.0, 2.0], [0, 1.4], [5.2, 2.4], [9.2, 2.4]], doors: [],
        finish: [[-12.25, -8.0, 'plaster'], [-8.0, -1.76, 'faience'], [-1.76, 12.25, 'panel']] },
    { id: 'west', axis: 'z', at: -12.125, out: -1, from: -8, to: 8,
        windows: [], doors: [[0.2, 1.0]], finish: [[-8, 1.46, 'panel'], [1.46, 8, 'plaster']] },
    { id: 'east', axis: 'z', at: 12.125, out: 1, from: -8, to: 8,
        windows: [[-4.5, 2.4]], doors: [[4.3, 1.8]], finish: [[-8, 8, 'panel']] }
];

// Cloisons intérieures (coupées) : côté A = x ou z négatif, côté B = positif
const TWIN_PARTITIONS = [
    { axis: 'x', at: -1.06, from: -12, to: 12, doors: [[-4.0, 1.0], [0, 0.9], [2.85, 1.0]],
        finA: [[-12, -1.76, 'panel'], [-1.76, 1.76, 'faience'], [1.76, 12, 'panel']], finB: [[-12, 12, 'panel']] },
    { axis: 'x', at: 1.46, from: -12, to: 12, doors: [[-4.0, 1.0], [0, 0.9], [4.0, 1.6]],
        finA: [[-12, 12, 'panel']], finB: [[-12, -8.0, 'plaster'], [-8.0, -1.76, 'faience'], [-1.76, 12, 'panel']] },
    { axis: 'z', at: -1.76, from: -8, to: -1.12, doors: [[-2.7, 0.9]], finA: [[-8, -1.12, 'panel']], finB: [[-8, -1.12, 'faience']] },
    { axis: 'z', at: 1.76, from: -8, to: -1.12, doors: [], finA: [[-8, -1.12, 'faience']], finB: [[-8, -1.12, 'panel']] },
    { axis: 'z', at: -1.76, from: 1.52, to: 8, doors: [], finA: [[1.52, 8, 'faience']], finB: [[1.52, 8, 'panel']] },
    { axis: 'z', at: 1.76, from: 1.52, to: 8, doors: [], finA: [[1.52, 8, 'panel']], finB: [[1.52, 8, 'panel']] },
    { axis: 'z', at: -8.0, from: 1.52, to: 8, doors: [[3.0, 0.9]], finA: [[1.52, 8, 'plaster']], finB: [[1.52, 8, 'coldPanel']] }
];

const twinTree = (b, x, z, s, k) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const ground = -TWIN_PLAN.plinth;
    const rnd = twinRandom(Math.round((x + 40) * 131 + (z + 40) * 17));
    const trunk = 5.2 * s;
    b.part(g.trunk, m.bark, [x, ground + trunk / 2, z], [0.19 * s, trunk, 0.19 * s]);
    [0.9, 2.6, 4.3].forEach((a, i) => {
        const t = a + k;
        b.part(g.trunk, m.bark, [x + Math.cos(t) * 0.45 * s, ground + trunk * (0.6 + i * 0.09), z + Math.sin(t) * 0.45 * s],
            [0.06 * s, 1.5 * s, 0.06 * s], { rx: Math.sin(t) * 0.7, rz: -Math.cos(t) * 0.7 });
    });
    // Houppier : bouquets de feuillage répartis dans un ellipsoïde (plus denses vers l'extérieur)
    const pal = TWIN_TREE_COLORS[k % TWIN_TREE_COLORS.length];
    const cy = ground + trunk * 0.9 + 1.4 * s;
    const [rx, ry, rz] = [2.1 * s, 2.3 * s, 2.1 * s];
    for (let i = 0; i < 22; i++) {
        const a = rnd() * Math.PI * 2;
        const u = rnd() * 1.6 - 0.6;
        const f = 0.55 + rnd() * 0.45;
        const c = Math.sqrt(1 - Math.min(1, u * u));
        const size = (0.6 + rnd() * 0.4) * s;
        b.part(g.crown, m.leaves, [x + Math.cos(a) * c * rx * f, cy + u * ry * f, z + Math.sin(a) * c * rz * f],
            [size, size * 0.85, size], { color: pal[Math.floor(rnd() * pal.length)] });
    }
    b.part(g.crown, m.leaves, [x, cy, z], [1.6 * s, 1.7 * s, 1.6 * s], { color: pal[3] });
};

// Terrain (pelouse d'automne, pavés), rez-de-chaussée vitré, entrée sous auvent, dalle de l'étage
const twinBuildSite = (b) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const P = TWIN_PLAN;
    const ground = -P.plinth;
    const W = P.x1 - P.x0 + 2 * P.wall;
    const D = P.z1 - P.z0 + 2 * P.wall;
    const h = P.plinth - 0.32;
    b.part(g.plane, m.grass, [0, ground, 0], [280, 280, 1], { rx: -Math.PI / 2, cast: false });
    b.part(g.box, m.pavers, [0, ground + 0.02, 0], [W + 4.6, 0.04, D + 4.6], { cast: false });
    b.part(g.box, m.pavers, [4.2, ground + 0.02, D / 2 + 6.3], [3.2, 0.04, 8], { cast: false });
    b.part(g.box, m.facade, [0, ground + h / 2, 0], [W, h, D]);
    const gy = ground + 1.85;
    [[W, D / 2], [W, -D / 2]].forEach(([len, z]) => {
        const s = Math.sign(z);
        b.part(g.box, m.darkGlass, [0, gy, z + s * 0.012], [len - 1.4, 1.5, 0.03], { cast: false });
        [-0.77, 0.77].forEach(dy => b.part(g.box, m.bronze, [0, gy + dy, z + s * 0.03], [len - 1.3, 0.06, 0.05]));
        for (let x = -len / 2 + 0.7; x <= len / 2 - 0.69; x += 1.6) b.part(g.box, m.bronze, [x, gy, z + s * 0.03], [0.06, 1.56, 0.05]);
    });
    [[D, W / 2], [D, -W / 2]].forEach(([len, x]) => {
        const s = Math.sign(x);
        b.part(g.box, m.darkGlass, [x + s * 0.012, gy, 0], [0.03, 1.5, len - 1.4], { cast: false });
        [-0.77, 0.77].forEach(dy => b.part(g.box, m.bronze, [x + s * 0.03, gy + dy, 0], [0.05, 0.06, len - 1.3]));
        for (let z = -len / 2 + 0.7; z <= len / 2 - 0.69; z += 1.6) b.part(g.box, m.bronze, [x + s * 0.03, gy, z], [0.05, 1.56, 0.06]);
    });
    // Entrée de l'immeuble : portes vitrées, auvent, paillasson
    b.part(g.box, m.bronze, [4.2, ground + 1.2, D / 2 + 0.05], [2.3, 2.4, 0.06]);
    b.part(g.box, m.darkGlass, [4.2, ground + 1.15, D / 2 + 0.085], [2.1, 2.2, 0.02], { cast: false });
    b.part(g.box, m.slab, [4.2, ground + 2.7, D / 2 + 0.9], [3.6, 0.14, 1.8]);
    b.part(g.box, m.mat, [4.2, ground + 0.045, D / 2 + 0.9], [1.6, 0.01, 0.9], { cast: false });
    // Dalle de l'étage (nez de dalle blanc) : seulement le pourtour sous les façades, les sols des pièces
    // couvrent le reste (une dalle pleine à 2 mm sous les sols scintillait vue de loin)
    [-1, 1].forEach(s => {
        b.part(g.box, m.slab, [0, -0.16, s * (P.z1 + (D + 0.2) / 2) / 2], [W + 0.2, 0.32, (D + 0.2) / 2 - P.z1]);
        b.part(g.box, m.slab, [s * (P.x1 + (W + 0.2) / 2) / 2, -0.16, 0], [(W + 0.2) / 2 - P.x1, 0.32, P.z1 - P.z0]);
    });
    TWIN_TREES.forEach(t => twinTree(b, ...t));
};

// Découpe [from, to] aux bords des ouvertures ([centre, largeur]) et aux changements de finition
const twinSpans = (from, to, holes, splits = []) => {
    const pts = [...new Set([from, to, ...splits, ...holes.flatMap(([c, w]) => [c - w / 2, c + w / 2])])]
        .filter(v => v >= from - 1e-6 && v <= to + 1e-6)
        .sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const c = pts[i + 1];
        if (c - a < 0.004) continue;
        const mid = (a + c) / 2;
        out.push({ a, b: c, mid, hole: holes.find(([hc, hw]) => Math.abs(mid - hc) < hw / 2) || null });
    }
    return out;
};

const twinFinishAt = (list, v) => (list.find(([a, b]) => v >= a - 1e-6 && v <= b + 1e-6) || list[0])[2];

// Boîte de mur le long de x (axis 'x', z = at) ou de z (axis 'z', x = at) ; off décale dans l'épaisseur
const twinWallBox = (b, mat, axis, at, a, c, y0, y1, thick, off = 0, o = {}) => {
    const g = twinGeometries();
    const len = c - a;
    const mid = (a + c) / 2;
    if (axis === 'x') b.part(g.box, mat, [mid, (y0 + y1) / 2, at + off], [len, y1 - y0, thick], o);
    else b.part(g.box, mat, [at + off, (y0 + y1) / 2, mid], [thick, y1 - y0, len], o);
};

// Cloison coupée à hauteur d'appui : parement de chaque pièce, chapeau sombre (coupe), plinthes, huisseries
const twinPartition = (b, w) => {
    const m = twinMaterials();
    const P = TWIN_PLAN;
    const thick = P.part;
    const splits = [...w.finA, ...w.finB].flatMap(f => [f[0], f[1]]);
    twinSpans(w.from, w.to, w.doors, splits).forEach(s => {
        if (s.hole) return;
        [[w.finA, -1], [w.finB, 1]].forEach(([fin, side]) => {
            const key = twinFinishAt(fin, s.mid);
            twinWallBox(b, m[key], w.axis, w.at, s.a, s.b, 0, P.cut, thick / 2, side * thick / 4);
            if (key === 'panel') twinWallBox(b, m.skirting, w.axis, w.at, s.a, s.b, 0, 0.07, 0.012, side * (thick / 2 + 0.006));
        });
        twinWallBox(b, m.cap, w.axis, w.at, s.a, s.b, P.cut, P.cut + 0.012, thick + 0.004);
    });
    w.doors.forEach(([c, dw]) => {
        twinWallBox(b, m.frame, w.axis, w.at, c - dw / 2, c - dw / 2 + 0.05, 0, P.cut + 0.012, thick + 0.03);
        twinWallBox(b, m.frame, w.axis, w.at, c + dw / 2 - 0.05, c + dw / 2, 0, P.cut + 0.012, thick + 0.03);
        twinWallBox(b, m.alu, w.axis, w.at, c - dw / 2 + 0.05, c + dw / 2 - 0.05, 0, 0.006, thick, 0, { cast: false });
    });
};

// Fenêtre à deux vantaux (cadre bronze anodisé), vitrage, appui intérieur et bavette alu
const twinWindow = (up, f, c, w) => {
    const m = twinMaterials();
    const P = TWIN_PLAN;
    const y0 = P.cut;
    const y1 = P.head;
    const fr = 0.06;
    const box = (mat, a, cc, ya, yb, thick, off = 0, o = {}) => twinWallBox(up, mat, f.axis, f.at, a, cc, ya, yb, thick, off, o);
    box(m.bronze, c - w / 2, c - w / 2 + fr, y0, y1, 0.09);
    box(m.bronze, c + w / 2 - fr, c + w / 2, y0, y1, 0.09);
    box(m.bronze, c - w / 2 + fr, c + w / 2 - fr, y1 - fr, y1, 0.09);
    box(m.bronze, c - w / 2 + fr, c + w / 2 - fr, y0, y0 + fr, 0.09);
    box(m.bronze, c - 0.03, c + 0.03, y0 + fr, y1 - fr, 0.08);
    box(m.windowGlass, c - w / 2 + fr, c + w / 2 - fr, y0 + fr, y1 - fr, 0.012);
    box(m.sill, c - w / 2 - 0.04, c + w / 2 + 0.04, y0 - 0.004, y0 + 0.022, 0.2, -f.out * 0.1);
    box(m.alu, c - w / 2 - 0.02, c + w / 2 + 0.02, y0 - 0.03, y0 + 0.004, 0.08, f.out * (P.wall / 2 + 0.03));
    [c - 0.08, c + 0.08].forEach(hx => box(m.bronze, hx - 0.012, hx + 0.012, (y0 + y1) / 2 - 0.06, (y0 + y1) / 2 + 0.06, 0.03, -f.out * 0.06));
};

// Façade : partie basse toujours visible (coupée, chapeau sombre) ; partie haute fenêtrée rangée dans un
// groupe masqué quand la caméra est du côté extérieur de ce mur (on voit l'intérieur sans perdre le fond).
const twinFacade = (b, up, f) => {
    const m = twinMaterials();
    const P = TWIN_PLAN;
    const T = P.wall;
    const extOff = f.out * (T / 2 - 0.085);
    const intOff = -f.out * (T / 2 - 0.04);
    const splits = f.finish.flatMap(x => [x[0], x[1]]);
    twinSpans(f.from, f.to, f.doors, splits).forEach(s => {
        if (s.hole) return;
        const fin = twinFinishAt(f.finish, s.mid);
        twinWallBox(b, m.facade, f.axis, f.at, s.a, s.b, 0, P.cut, 0.17, extOff);
        twinWallBox(b, m[fin], f.axis, f.at, s.a, s.b, 0, P.cut, 0.08, intOff);
        if (fin === 'panel') twinWallBox(b, m.skirting, f.axis, f.at, s.a, s.b, 0, 0.07, 0.012, -f.out * (T / 2 + 0.006));
        twinWallBox(b, m.cap, f.axis, f.at, s.a, s.b, P.cut, P.cut + 0.012, T + 0.004);
    });
    twinSpans(f.from, f.to, [...f.windows, ...f.doors], splits).forEach(s => {
        const fin = twinFinishAt(f.finish, s.mid);
        const y0 = !s.hole ? P.cut : f.doors.includes(s.hole) ? 2.1 : P.head;
        twinWallBox(up, m.facade, f.axis, f.at, s.a, s.b, y0, P.height, 0.17, extOff);
        twinWallBox(up, m[fin], f.axis, f.at, s.a, s.b, y0, P.height, 0.08, intOff);
        twinWallBox(up, m.slab, f.axis, f.at, s.a, s.b, P.height, P.height + 0.03, T + 0.02);
    });
    f.windows.forEach(([c, w]) => twinWindow(up, f, c, w));
};

const twinBuildShell = (b, uppers) => {
    const m = twinMaterials();
    const g = twinGeometries();
    TWIN_ROOMS.forEach(r => {
        const w = r.x[1] - r.x[0];
        const d = r.z[1] - r.z[0];
        b.part(g.plane, m[r.floor], [(r.x[0] + r.x[1]) / 2, 0.002, (r.z[0] + r.z[1]) / 2], [w, d, 1], { rx: -Math.PI / 2, cast: false });
    });
    TWIN_FACADES.forEach(f => twinFacade(b, uppers[f.id].b, f));
    TWIN_PARTITIONS.forEach(w => twinPartition(b, w));
};

// --- Mobilier ---
// Meuble bas de labo : caissons blancs, portes, lisse vert-de-gris à clips rouges, socle en retrait, plan sauge.
// Repère local : longueur sur x, façade vers +z (les deux faces si doubleSided).
const twinLabCabinets = (s, w, d, { doubleSided = false } = {}) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const h = TWIN_LAB.benchH;
    const top = h - 0.03;
    s.part(g.box, m.labPlinth, [0, 0.05, 0], [w - 0.04, 0.1, d - (doubleSided ? 0.16 : 0.12)]);
    s.part(g.box, m.labWhite, [0, 0.1 + (top - 0.1) / 2, 0], [w, top - 0.1, d - 0.04]);
    const n = Math.max(1, Math.round(w / 0.6));
    const dw = w / n;
    (doubleSided ? [1, -1] : [1]).forEach(side => {
        const fz = side * (d / 2 - 0.02);
        for (let i = 0; i < n; i++) {
            const cx = -w / 2 + dw * (i + 0.5);
            s.part(g.box, m.labWhite, [cx, 0.1 + (top - 0.16) / 2, fz + side * 0.009], [dw - 0.008, top - 0.18, 0.018]);
            s.part(g.box, m.labRed, [cx + (i % 2 ? 1 : -1) * (dw / 2 - 0.04), top - 0.035, fz + side * 0.037], [0.024, 0.044, 0.012]);
        }
        s.part(g.box, m.labRail, [0, top - 0.035, fz + side * 0.02], [w, 0.034, 0.03]);
    });
    s.part(g.box, m.counter, [0, h - 0.015, 0], [w + 0.02, 0.03, d + 0.02]);
};

// Évier encastré dans le plan sauge + robinetterie de labo émaillée blanche à manettes vertes
const twinLabSink = (s, x, z, w = 0.52, d = 0.38) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const h = TWIN_LAB.benchH;
    s.part(g.box, m.sinkInner, [x, h + 0.0015, z], [w, 0.003, d], { cast: false });
    s.part(g.box, m.counter, [x, h + 0.004, z - d / 2 - 0.012], [w + 0.04, 0.008, 0.024], { cast: false });
    s.part(g.cylLow, m.steelDark, [x + w * 0.3, h + 0.004, z + d * 0.22], [0.022, 0.004, 0.022], { cast: false });
    const fz = z - d / 2 - 0.09;
    s.part(g.cylLow, m.faucet, [x, h + 0.17, fz], [0.016, 0.34, 0.016]);
    s.part(g.cylLow, m.faucet, [x, h + 0.335, fz + 0.09], [0.013, 0.19, 0.013], { rx: Math.PI / 2 });
    s.part(g.cylLow, m.faucet, [x, h + 0.29, fz + 0.18], [0.011, 0.1, 0.011]);
    [-1, 1].forEach(sd => {
        s.part(g.cylLow, m.faucet, [x + sd * 0.055, h + 0.12, fz], [0.012, 0.09, 0.012], { rz: Math.PI / 2 });
        s.part(g.cyl, m.faucetGreen, [x + sd * 0.105, h + 0.12, fz], [0.022, 0.03, 0.022], { rz: Math.PI / 2 });
    });
};

// Armoire haute de labo (2,2 m) ; repère local : façade vers +z
const twinTallCabinet = (s, w, d, h = 2.2) => {
    const m = twinMaterials();
    const g = twinGeometries();
    s.part(g.box, m.labPlinth, [0, 0.05, 0], [w - 0.04, 0.1, d - 0.1]);
    s.part(g.box, m.labWhite, [0, 0.1 + (h - 0.1) / 2, 0], [w, h - 0.1, d - 0.03]);
    const n = Math.max(1, Math.round(w / 0.6));
    const dw = w / n;
    for (let i = 0; i < n; i++) {
        const cx = -w / 2 + dw * (i + 0.5);
        s.part(g.box, m.labWhite, [cx, 0.1 + (h - 0.12) / 2, d / 2 - 0.006], [dw - 0.008, h - 0.14, 0.018]);
        if (i % 2 === 0) s.part(g.cyl, m.alu, [cx + dw / 2 - 0.05, 1.05, d / 2 + 0.012], [0.019, 0.022, 0.019], { rx: Math.PI / 2 });
    }
    s.part(g.box, m.labRail, [0, h - 0.07, d / 2 + 0.008], [w, 0.03, 0.025]);
};

// Cartons « Einkochautomat » rangés sur les armoires
const twinWeckBoxMaterial = () => twinCanvasMaterial('weckBox', 256, 256, (g, w) => {
    g.fillStyle = '#F2F1EC';
    g.fillRect(0, 0, w, w);
    g.strokeStyle = '#D23B33';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(74, 96);
    g.lineTo(74, 196);
    g.quadraticCurveTo(128, 212, 182, 196);
    g.lineTo(182, 96);
    g.stroke();
    g.beginPath();
    g.ellipse(128, 96, 54, 11, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(128, 74, 9, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#D23B33';
    g.fillRect(182, 172, 24, 8);
    g.font = '700 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.textAlign = 'center';
    g.fillText('Einkochautomat', 128, 46);
}, { roughness: 0.85 });

// Caisse IFCO noire 60 × 40 cm (bouteilles) ; repère : centre du fond
const twinCrate = (b, x, y, z, h, mat) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const c = mat || m.crateBlack;
    b.part(g.box, c, [x, y + 0.006, z], [0.59, 0.012, 0.39]);
    [0.195, -0.195].forEach(dz => b.part(g.box, c, [x, y + h / 2, z + dz], [0.6, h, 0.01]));
    [0.295, -0.295].forEach(dx => b.part(g.box, c, [x + dx, y + h / 2, z], [0.01, h, 0.38]));
    [0.201, -0.201].forEach(dz => b.part(g.box, m.dark, [x, y + h * 0.78, z + dz], [0.14, 0.028, 0.004], { cast: false }));
};

// Bouteilles debout dans une caisse 60 × 40 (pleines : thé, étiquette, bouchon noir ; vides : verre seul)
const twinCrateBottles = (b, x, y, z, count, crateSize, contenanceCl, opts = {}) => {
    const [cols, rows] = crateSize >= 50 ? [10, 5] : crateSize >= 40 ? [8, 5] : [4, 4];
    const spec = twinBottleSpec(contenanceCl);
    const dx = 0.57 / cols;
    const dz = 0.37 / rows;
    const r = Math.min(spec.d / 2, Math.min(dx, dz) / 2 - 0.003);
    for (let i = 0; i < Math.min(count, cols * rows); i++) {
        const bx = x - 0.285 + dx * (i % cols + 0.5);
        const bz = z - 0.185 + dz * (Math.floor(i / cols) + 0.5);
        twinBottle(b, bx, y, bz, r, spec.h, opts);
    }
};

const twinBottle = (b, x, y, z, r, h, { color = null, labelMat = null, upsideDown = false } = {}) => {
    const m = twinMaterials();
    const g = twinGeometries();
    if (upsideDown) {
        b.part(g.bottle, m.bottleGlass, [x, y + h, z], [r, h, r], { rx: Math.PI });
        return;
    }
    if (color) {
        b.part(g.liquid, m.liquid, [x, y, z], [r, h, r], { color: twinTeaColor(color) });
        b.part(g.cylLow, m.capBlack, [x, y + h * 0.985, z], [r * 0.66, h * 0.07, r * 0.66]);
        // Économie : bouteille pleine réduite au thé et au bouchon (vue d'en haut, le verre et l'étiquette se voient peu)
        if (Twin.quality.level === 'low') return;
        if (labelMat) b.part(g.band, labelMat, [x, y + h * 0.3, z], [r * 1.012, h * 0.26, r * 1.012], { cast: false });
    }
    b.part(g.bottle, m.bottleGlass, [x, y, z], [r, h, r]);
};

// Chariot rouleur bleu pour caisses 60 × 40 (repère : centre au sol)
const twinDolly = (b, x, z, ry = 0) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const o = { ry };
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    b.part(g.box, m.dolly, [x, 0.11, z], [0.62, 0.04, 0.42], o);
    [[0.27, 0.17], [-0.27, 0.17], [0.27, -0.17], [-0.27, -0.17]].forEach(([lx, lz]) => {
        const [px, pz] = at(lx, lz);
        b.part(g.box, m.steelDark, [px, 0.075, pz], [0.05, 0.03, 0.05], o);
        b.part(g.cyl, m.rubber, [px, 0.04, pz], [0.038, 0.03, 0.038], { rx: Math.PI / 2, ry });
    });
};

// Caisse verte ajourée 60 × 40 × 24 cm (commandes)
const twinGreenCrate = (b, x, y, z, ry = 0) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const H = 0.24;
    const s = twinBuilderAt(b, x, y, z, ry);
    s(g.box, m.crateGreenSolid, [0, 0.008, 0], [0.59, 0.016, 0.39]);
    [[0, 0.196, 0.6, 0.012], [0, -0.196, 0.6, 0.012]].forEach(([lx, lz, w, t]) => {
        s(g.box, m.crateGreen, [lx, H / 2, lz], [w, H - 0.05, t]);
        s(g.box, m.crateGreenSolid, [lx, H - 0.012, lz], [w, 0.024, t + 0.006]);
        s(g.box, m.crateGreenSolid, [lx, 0.02, lz], [w, 0.024, t + 0.004]);
    });
    [0.295, -0.295].forEach(lx => {
        s(g.box, m.crateGreen, [lx, H / 2, 0], [0.012, H - 0.05, 0.38]);
        s(g.box, m.crateGreenSolid, [lx, H - 0.012, 0], [0.018, 0.024, 0.38]);
        s(g.box, m.crateGreenSolid, [lx, 0.02, 0], [0.016, 0.024, 0.38]);
    });
};

// Petit adaptateur : pose une pièce dans un repère (x, y, z, ry) à l'intérieur d'un builder
const twinBuilderAt = (b, x, y, z, ry) => {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    return (geo, mat, p, sc, o = {}) => b.part(geo, mat, [x + p[0] * c + p[2] * s, y + p[1], z - p[0] * s + p[2] * c], sc, { ...o, ry: (o.ry || 0) + ry });
};

// --- Pièces ---
// Laboratoire de production : paillasse sous les fenêtres (cuves, plaques, évier), îlot d'embouteillage,
// armoires hautes, réfrigérateur, coffret électrique, étagère des infuseurs
const twinBuildLab = (batch, env, up) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const h = TWIN_LAB.benchH;
    const bench = twinBuilder(batch, env, -6.98, TWIN_LAB.benchZ);
    twinLabCabinets(bench, 9.92, 0.7);
    twinLabSink(bench, 0.1, 0.06);
    // Balance, bocaux d'ingrédients, cul-de-poule, infuseurs à mailles
    bench.part(g.box, m.white, [0.95, h + 0.025, 0.05], [0.26, 0.05, 0.26]);
    bench.part(g.box, m.steel, [0.95, h + 0.054, 0.03], [0.23, 0.008, 0.19]);
    bench.part(g.box, m.screen, [0.95, h + 0.03, 0.181], [0.1, 0.025, 0.003], { cast: false });
    ['#C0392B', '#6C3483', '#E2C55A', '#4E8B3A'].forEach((c, i) => {
        const jx = 1.45 + i * 0.15;
        bench.part(g.cyl, m.tint, [jx, h + 0.065, -0.18], [0.048, 0.12, 0.048], { color: twinShade(c, 0.8) });
        bench.part(g.cylLow, m.jarGlass, [jx, h + 0.09, -0.18], [0.056, 0.18, 0.056]);
        bench.part(g.cyl, m.steel, [jx, h + 0.19, -0.18], [0.059, 0.02, 0.059]);
    });
    bench.part(g.bowl, m.steelShell, [2.3, h, 0.02], [0.15, 0.2, 0.15]);
    [2.85, 3.2].forEach(ix => {
        bench.part(g.cyl, m.mesh, [ix, h + 0.1, -0.05], [0.1, 0.2, 0.1]);
        bench.part(g.torus, m.steel, [ix, h + 0.2, -0.05], [0.1, 0.1, 0.5], { rx: Math.PI / 2 });
    });
    // Îlot d'embouteillage à double face
    const [ix, iz] = TWIN_LAB.island;
    const isl = twinBuilder(batch, env, ix, iz);
    twinLabCabinets(isl, 4.6, 1.2, { doubleSided: true });
    // Remplisseuse : cuve de tête sur potence, tuyaux vers 4 becs au-dessus d'un casier
    const fx = -0.6;
    isl.part(g.box, m.steel, [fx, h + 0.006, -0.2], [0.36, 0.012, 0.28]);
    isl.part(g.cylLow, m.steel, [fx, h + 0.4, -0.3], [0.014, 0.8, 0.014]);
    isl.part(g.cyl, m.steel, [fx, h + 0.66, -0.3], [0.15, 0.26, 0.15]);
    isl.part(g.cyl, m.steel, [fx, h + 0.795, -0.3], [0.155, 0.012, 0.155]);
    isl.part(g.cylLow, m.steelDark, [fx, h + 0.51, -0.3], [0.03, 0.05, 0.03]);
    isl.part(g.box, m.steel, [fx, h + 0.45, -0.12], [0.5, 0.025, 0.025]);
    for (let k = 0; k < 4; k++) {
        const nx = fx - 0.18 + k * 0.12;
        isl.part(g.cylLow, m.jarGlass, [nx, h + 0.48, -0.21], [0.008, 0.2, 0.008], { rx: 0.55 });
        isl.part(g.cylLow, m.chrome, [nx, h + 0.4, -0.12], [0.008, 0.08, 0.008]);
    }
    twinCrate(isl, fx, h, -0.12 + 0.07, 0.18);
    for (let k = 0; k < 4; k++) twinBottle(isl, fx - 0.105 + k * 0.07, h + 0.012, -0.04, 0.032, 0.25, {});
    twinCrate(isl, 0.1, h, 0.15, 0.18);
    twinCrateBottles(isl, 0.1, h + 0.012, 0.15, 40, 40, 50, { color: '#C57A2A', labelMat: twinBottleLabelMaterial('Thé froid', '#C57A2A') });
    twinCrate(isl, -1.5, h, 0.12, 0.18);
    twinCrateBottles(isl, -1.5, h + 0.012, 0.12, 40, 40, 50, {});
    isl.part(g.cyl, m.label, [0.95, h + 0.05, -0.25], [0.08, 0.1, 0.08], { rx: Math.PI / 2 });
    isl.part(g.cylLow, m.dark, [0.95, h + 0.05, -0.25], [0.03, 0.102, 0.03], { rx: Math.PI / 2 });
    isl.part(g.box, m.label, [1.5, h + 0.004, 0.2], [0.21, 0.004, 0.3], { ry: 0.2, cast: false });
    isl.part(g.funnel, m.steelShell, [1.95, h, -0.15], [0.09, 0.17, 0.09]);
    // Armoires hautes contre la façade ouest, cartons d'Einkochautomat posés dessus
    const tall = twinBuilder(batch, env, -11.7, -5.4, Math.PI / 2);
    twinTallCabinet(tall, 3.6, 0.6);
    const weck = twinWeckBoxMaterial();
    [-1.3, -0.45, 0.4, 1.25].forEach((lx, i) => tall.part(g.box, weck, [lx, 2.2 + 0.21, 0.02], [0.42, 0.42, 0.42], { ry: (i % 2 ? 0.04 : -0.03) }));
    // Réfrigérateur de labo (relevé de températures sur la porte)
    const fr = twinBuilder(batch, env, -11.66, -2.35, Math.PI / 2);
    fr.part(g.box, m.whitePlastic, [0, 0.64, 0], [0.6, 1.28, 0.62]);
    fr.part(g.box, m.whitePlastic, [0, 0.66, 0.318], [0.58, 1.2, 0.02]);
    fr.part(g.box, m.alu, [0.24, 0.85, 0.335], [0.025, 0.32, 0.02]);
    fr.part(g.box, m.label, [-0.06, 0.85, 0.329], [0.21, 0.28, 0.002], { cast: false });
    // Murs (partie haute) : étagère des infuseurs entre les fenêtres, coffret de prises industrielles CEE
    const wz = TWIN_PLAN.z0;
    up.back.b.part(g.box, m.white, [-7.2, 1.62, wz + 0.16], [1.3, 0.025, 0.3]);
    [-7.75, -6.65].forEach(bx => up.back.b.part(g.box, m.alu, [bx, 1.56, wz + 0.1], [0.02, 0.1, 0.2]));
    [-7.6, -7.25, -6.9].forEach(ix2 => up.back.b.part(g.cyl, m.mesh, [ix2, 1.72, wz + 0.16], [0.11, 0.19, 0.11]));
    up.back.b.part(g.box, m.whiteDark, [-2.55, 1.55, wz + 0.07], [0.32, 0.44, 0.12]);
    [[-2.64, 1.62, m.cee], [-2.46, 1.62, m.cee], [-2.64, 1.46, m.cee], [-2.46, 1.46, m.ceeBlue]].forEach(([cx, cy, mat]) =>
        up.back.b.part(g.cyl, mat, [cx, cy, wz + 0.15], [0.045, 0.06, 0.045], { rx: Math.PI / 2 }));
    up.back.b.part(g.cylLow, m.dark, [-2.46, 1.38, wz + 0.17], [0.012, 0.18, 0.012]);
};

// Laverie : plonge inox double bac, égouttoir à bouteilles retournées, casiers de bouteilles vides, siphon
const twinBuildLaverie = (batch, env) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const s = twinBuilder(batch, env, 0, -7.66);
    s.part(g.box, m.steel, [0, 0.9, 0], [3.1, 0.04, 0.66], { receive: true });
    s.part(g.box, m.steel, [0, 1.0, -0.32], [3.1, 0.2, 0.02]);
    [-1.5, -0.5, 0.5, 1.5].forEach(lx => [-1, 1].forEach(sd => s.part(g.box, m.steel, [lx, 0.44, sd * 0.28], [0.04, 0.88, 0.04])));
    s.part(g.box, m.steel, [0, 0.16, 0], [3.0, 0.02, 0.58], { receive: true });
    [-0.75, 0.05].forEach(bx => {
        s.part(g.box, m.steelDark, [bx, 0.921, 0.02], [0.62, 0.002, 0.46], { cast: false });
        s.part(g.cylLow, m.dark, [bx, 0.923, 0.02], [0.03, 0.002, 0.03], { cast: false });
    });
    s.part(g.cylLow, m.chrome, [-0.35, 1.25, -0.24], [0.015, 0.7, 0.015]);
    s.part(g.torus, m.chrome, [-0.35, 1.45, -0.24], [0.05, 0.05, 2.5]);
    s.part(g.cylLow, m.chrome, [-0.35, 1.6, -0.14], [0.012, 0.22, 0.012], { rx: Math.PI / 2 });
    s.part(g.cylLow, m.dark, [-0.35, 1.22, -0.08], [0.018, 0.1, 0.018]);
    // Égouttoir inox : bouteilles retournées sur trois niveaux
    const r = twinBuilder(batch, env, 1.3, -4.3, -Math.PI / 2);
    [-0.6, 0.6].forEach(lx => [-0.2, 0.2].forEach(lz => r.part(g.box, m.steel, [lx, 0.8, lz], [0.025, 1.6, 0.025])));
    [0.35, 0.85, 1.35].forEach(y => {
        r.part(g.box, m.steel, [0, y, 0], [1.22, 0.015, 0.42], { receive: true });
        for (let k = 0; k < 7; k++) {
            [-0.09, 0.09].forEach(lz => twinBottle(r, -0.51 + k * 0.17, y + 0.008, lz, 0.033, 0.25, { upsideDown: true }));
        }
    });
    // Casiers de bouteilles propres le long de la cloison
    const c = twinBuilder(batch, env, -1.42, -5.4, Math.PI / 2);
    [0, 0.64].forEach(lx => [0, 1, 2].forEach(k => {
        twinCrate(c, lx, k * 0.26, 0, 0.26);
        if (k === 2) twinCrateBottles(c, lx, k * 0.26 + 0.012, 0, 40, 40, 50, {});
    }));
    s.part(g.box, m.steelDark, [0, 0.004, 3.1], [0.26, 0.004, 0.26], { cast: false });
};

// Stock de produits finis (les piles de casiers sont dynamiques) : chariots garés, casiers vides, horloge
const twinBuildStockRoom = (batch, env, up) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, env, 0, 0);
    twinDolly(b, 2.35, -2.0, 0.1);
    twinDolly(b, 2.4, -2.55, -0.05);
    const c = twinBuilder(batch, env, 2.2, -7.5, Math.PI / 2);
    [0, 1, 2, 3].forEach(k => twinCrate(c, 0, k * 0.26, 0, 0.26));
    const wz = TWIN_PLAN.z0;
    up.back.b.part(g.cyl, m.white, [7.1, 2.2, wz + 0.03], [0.16, 0.03, 0.16], { rx: Math.PI / 2 });
    up.back.b.part(g.torus, m.dark, [7.1, 2.2, wz + 0.045], [0.16, 0.16, 0.6]);
    up.back.b.part(g.box, m.dark, [7.1, 2.24, wz + 0.05], [0.01, 0.09, 0.004], { cast: false });
    up.back.b.part(g.box, m.dark, [7.13, 2.2, wz + 0.052], [0.07, 0.008, 0.004], { rz: 0.4, cast: false });
};

// Couloir : extincteurs, porte de secours, balais, caisses vertes empilées, enseigne ThéCol
const twinBuildCorridor = (batch, env, up) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, env, 0, 0);
    [[-5.1, -0.9], [6.2, 1.3]].forEach(([x, z]) => {
        b.part(g.cyl, m.extinguisher, [x, 0.42, z], [0.08, 0.5, 0.08]);
        b.part(g.cylLow, m.dark, [x, 0.71, z], [0.035, 0.08, 0.035]);
        b.part(g.box, m.dark, [x + 0.04, 0.74, z], [0.1, 0.02, 0.02]);
    });
    // Porte de secours (bout ouest) : battant bois, barre anti-panique, signalétique
    const dx = TWIN_PLAN.x0 - 0.05;
    b.part(g.box, m.wood, [dx, TWIN_PLAN.cut / 2, 0.2], [0.05, TWIN_PLAN.cut, 0.96]);
    b.part(g.box, m.chrome, [dx + 0.065, 1.0, 0.2], [0.03, 0.04, 0.8]);
    up.west.b.part(g.box, m.wood, [dx, (TWIN_PLAN.cut + 2.1) / 2, 0.2], [0.05, 2.1 - TWIN_PLAN.cut, 0.96]);
    up.west.b.part(g.box, twinSignMaterial('sortie', '#1E8E4E', '#FFFFFF', 'SORTIE'), [TWIN_PLAN.x0 + 0.02, 2.3, 0.2], [0.5, 0.16, 0.02], { cast: false, ry: Math.PI / 2 });
    // Range-balais (photo du couloir) près du vestiaire
    const w = TWIN_PLAN.south - 0.08;
    b.part(g.box, m.alu, [1.25, 1.02, w], [0.42, 0.04, 0.03]);
    [1.08, 1.22, 1.36].forEach((x, i) => {
        b.part(g.cylLow, i === 1 ? m.ceeBlue : m.dark, [x, 0.72, w - 0.04], [0.013, 1.32, 0.013]);
        b.part(g.box, m.dark, [x, 0.07, w - 0.05], [0.26, 0.05, 0.06]);
    });
    b.part(g.box, m.extinguisher, [1.55, 0.3, w - 0.06], [0.22, 0.03, 0.26], { rx: -1.2 });
    // Caisses vertes empilées et caisses noires pliées
    [0, 1, 2].forEach(k => twinGreenCrate(b, 7.35, k * 0.24, 1.12, 0));
    [0, 1].forEach(k => b.part(g.box, m.crateBlack, [8.15, 0.03 + k * 0.05, 1.12], [0.6, 0.05, 0.4]));
    // Enseigne ThéCol au bout du couloir (façade est)
    up.east.b.part(g.box, twinSignMaterial('thecol', Twin.palette.primary, '#FFFFFF', 'ThéCol', 'Thé froid artisanal'),
        [TWIN_PLAN.x1 - 0.02, 1.95, 0.2], [1.68, 0.42, 0.02], { cast: false, ry: -Math.PI / 2 });
};

// Réserve : chambre froide (évaporateur, climatiseur, porte isotherme) et préparation carrelée (plans blancs)
const twinBuildReserve = (batch, env, up) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, env, 0, 0);
    const wx = TWIN_PLAN.x0;
    // Évaporateur au mur (partie haute de la façade ouest)
    up.west.b.part(g.box, m.whitePlastic, [wx + 0.26, 2.45, 4.8], [0.44, 0.38, 0.86]);
    up.west.b.part(g.cyl, m.dark, [wx + 0.485, 2.45, 4.6], [0.15, 0.012, 0.15], { rz: Math.PI / 2 });
    up.west.b.part(g.cyl, m.dark, [wx + 0.485, 2.45, 5.0], [0.15, 0.012, 0.15], { rz: Math.PI / 2 });
    up.west.b.part(g.box, m.hazard, [wx + 0.482, 2.55, 5.18], [0.004, 0.08, 0.06], { cast: false });
    up.west.b.part(g.cylLow, m.dark, [wx + 0.1, 2.18, 4.55], [0.03, 0.18, 0.03]);
    up.west.b.part(g.cylLow, m.chrome, [wx + 0.16, 2.2, 4.75], [0.012, 0.14, 0.012]);
    // Climatiseur mobile et sa gaine
    b.part(g.box, m.whitePlastic, [wx + 0.3, 0.38, 7.55], [0.34, 0.76, 0.32]);
    b.part(g.box, m.dark, [wx + 0.3, 0.68, 7.392], [0.2, 0.05, 0.004], { cast: false });
    b.part(g.cyl, m.hoseBeige, [wx + 0.12, 0.93, 7.55], [0.07, 0.34, 0.07]);
    up.west.b.part(g.cyl, m.hoseBeige, [wx + 0.12, 1.75, 7.55], [0.07, 1.3, 0.07]);
    b.part(g.box, m.mat, [-7.55, 0.006, 3.0], [0.6, 0.012, 0.9], { cast: false });
    // Porte isotherme grise ouverte (gonds et poignée chromés)
    const door = twinBuilder(batch, env, -7.94, 3.45, Math.PI / 2 + 0.12);
    door.part(g.box, m.doorGrey, [0, 0.98, 0.45], [0.08, 1.95, 0.9]);
    door.part(g.box, m.alu, [0, 0.98, 0.45], [0.084, 1.9, 0.86]);
    door.part(g.box, m.doorGrey, [0, 0.98, 0.45], [0.088, 1.82, 0.78]);
    [0.35, 1.6].forEach(y => door.part(g.box, m.chrome, [0.05, y, 0.12], [0.02, 0.06, 0.28]));
    door.part(g.box, m.chrome, [0.06, 1.0, 0.72], [0.025, 0.04, 0.24]);
    // Plans de préparation blancs (façade sud), balance, cul-de-poule, rouleaux de papier, boîtes de fruits séchés
    const k = twinBuilder(batch, env, -4.92, 7.66, Math.PI);
    const kw = 5.7;
    k.part(g.box, m.labPlinth, [0, 0.05, 0], [kw - 0.04, 0.1, 0.56]);
    k.part(g.box, m.kitchenWhite, [0, 0.49, 0], [kw, 0.78, 0.62]);
    const n = Math.round(kw / 0.6);
    for (let i = 0; i < n; i++) {
        const cx = -kw / 2 + kw / n * (i + 0.5);
        k.part(g.box, m.kitchenWhite, [cx, 0.48, 0.32], [kw / n - 0.01, 0.74, 0.018]);
        k.part(g.box, m.whiteDark, [cx, 0.8, 0.338], [0.16, 0.02, 0.02]);
    }
    k.part(g.box, m.kitchenWhite, [0, 0.9, 0.01], [kw + 0.02, 0.03, 0.66]);
    k.part(g.cyl, m.steel, [-1.8, 0.94, 0.05], [0.12, 0.02, 0.12]);
    k.part(g.bowl, m.steelShell, [-1.2, 0.915, 0.0], [0.17, 0.22, 0.17]);
    for (let i = 0; i < 8; i++) k.part(g.cyl, m.white, [0.2 + (i % 4) * 0.12, 0.98, -0.1 + Math.floor(i / 4) * 0.12], [0.055, 0.13, 0.055]);
    k.part(g.box, m.film, [0.38, 0.99, -0.04], [0.5, 0.15, 0.26]);
    k.part(g.box, m.valveRed, [0.38, 0.99, 0.092], [0.5, 0.03, 0.004], { cast: false });
    const fruit = twinContentMaterial('fruit');
    [0, 1, 2].forEach(i => {
        const y = 0.915 + i * 0.27;
        k.part(g.box, fruit, [1.95, y + 0.11, 0], [0.37, 0.21, 0.27]);
        k.part(g.box, m.boxPlastic, [1.95, y + 0.13, 0], [0.4, 0.26, 0.3]);
        k.part(g.box, m.boxLid, [1.95, y + 0.265, 0], [0.41, 0.014, 0.31]);
    });
    // Chariot inox à trois plateaux (préparation)
    const t = twinBuilder(batch, env, -6.4, 6.55, 0.12);
    [0.16, 0.5, 0.86].forEach(y => t.part(g.box, m.steel, [0, y, 0], [0.8, 0.02, 0.5]));
    [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
        t.part(g.cylLow, m.steel, [sx * 0.39, 0.5, sz * 0.24], [0.012, 0.8, 0.012]);
        t.part(g.cyl, m.rubber, [sx * 0.39, 0.04, sz * 0.24], [0.04, 0.03, 0.04], { rx: Math.PI / 2 });
    }));
    t.part(g.bowl, m.steelShell, [-0.2, 0.87, 0], [0.14, 0.18, 0.14]);
    t.part(g.box, fruit, [0.17, 0.96, 0], [0.27, 0.17, 0.2]);
    t.part(g.box, m.boxPlastic, [0.17, 0.995, 0], [0.3, 0.25, 0.23]);
    t.part(g.box, m.boxLid, [0.17, 1.125, 0], [0.31, 0.014, 0.24]);
    [0, 1].forEach(i => t.part(g.box, m.kraft, [0.05 + i * 0.3, 0.6, 0.02], [0.26, 0.18, 0.34]));
};

// Vestiaire et bureau : portant à blouses (employés absents), banc, pointeuse, bureau avec écran et imprimante
const twinBuildVestiaire = (batch, env) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, env, 0, 0);
    // Portant à blouses le long de la cloison ouest
    const rx = -1.32;
    [2.1, 5.7].forEach(z => {
        b.part(g.box, m.alu, [rx, 0.9, z], [0.035, 1.8, 0.035]);
        b.part(g.box, m.alu, [rx, 0.02, z], [0.45, 0.04, 0.04]);
    });
    b.part(g.cylLow, m.chrome, [rx, 1.78, 3.9], [0.014, 3.6, 0.014], { rx: Math.PI / 2 });
    // Banc
    b.part(g.box, m.wood, [-0.72, 0.45, 3.9], [0.36, 0.04, 2.4]);
    [3.0, 4.8].forEach(z => b.part(g.box, m.steelDark, [-0.72, 0.22, z], [0.3, 0.44, 0.04]));
    // Pointeuse sur pied, face au couloir
    b.part(g.box, m.steelDark, [1.3, 0.58, 2.0], [0.07, 1.16, 0.07]);
    b.part(g.box, m.dark, [1.3, 1.3, 1.97], [0.24, 0.32, 0.12]);
    b.part(g.box, m.screen, [1.3, 1.36, 1.909], [0.15, 0.1, 0.004], { cast: false });
    b.part(g.box, m.steel, [1.3, 1.21, 1.909], [0.11, 0.05, 0.004], { cast: false });
    // Bureau (imprimante, écran affichant le jumeau, classeurs verts, chaise)
    const d = twinBuilder(batch, env, 0, 7.6);
    d.part(g.box, m.white, [0, 0.74, 0], [3.0, 0.03, 0.7], { receive: true });
    [-1.42, 1.42].forEach(x => [-0.3, 0.3].forEach(z => d.part(g.box, m.alu, [x, 0.36, z], [0.04, 0.72, 0.04])));
    d.part(g.box, m.dark, [0, 0.765, 0.14], [0.22, 0.015, 0.16]);
    d.part(g.box, m.dark, [0, 0.9, 0.18], [0.05, 0.27, 0.03]);
    d.part(g.box, m.dark, [0, 1.07, 0.15], [0.6, 0.36, 0.03]);
    d.part(g.box, twinMonitorMaterial(), [0, 1.07, 0.134], [0.56, 0.32, 0.002], { cast: false, ry: Math.PI });
    d.part(g.box, m.plasticLight, [0, 0.762, -0.12], [0.44, 0.015, 0.14]);
    d.part(g.box, m.dark, [-0.95, 0.85, 0.05], [0.45, 0.2, 0.34]);
    d.part(g.box, m.plasticLight, [-0.95, 0.955, 0.05], [0.4, 0.01, 0.28]);
    [0.85, 0.95, 1.05].forEach(x => d.part(g.box, m.crateGreenSolid, [x, 0.9, 0.18], [0.07, 0.3, 0.26]));
    d.part(g.cyl, m.dark, [1.25, 0.81, -0.05], [0.04, 0.12, 0.04]);
    const ch = twinBuilder(batch, env, 0.2, 6.95, 0.15);
    ch.part(g.box, m.plastic, [0, 0.47, 0], [0.46, 0.07, 0.44]);
    ch.part(g.box, m.plastic, [0, 0.82, -0.2], [0.42, 0.55, 0.06], { rx: -0.08 });
    ch.part(g.cylLow, m.steelDark, [0, 0.25, 0], [0.03, 0.4, 0.03]);
    [0, 1, 2, 3, 4].forEach(i => {
        const a = i * Math.PI * 2 / 5;
        ch.part(g.box, m.dark, [Math.cos(a) * 0.15, 0.05, Math.sin(a) * 0.15], [0.3, 0.025, 0.04], { ry: -a });
    });
};

// Écran du bureau : l'application ThéCol Gestion ouverte
const twinMonitorMaterial = () => twinCanvasMaterial('monitor', 256, 160, (g, w, h) => {
    g.fillStyle = '#F5F5F0';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#5D7B3E';
    g.fillRect(0, 0, 46, h);
    g.fillStyle = '#FFFFFF';
    for (let i = 0; i < 4; i++) g.fillRect(56 + i * 50, 14, 42, 30);
    g.fillStyle = '#DCE6D2';
    g.fillRect(56, 54, 192, 92);
    g.fillStyle = '#8BA66B';
    for (let i = 0; i < 6; i++) g.fillRect(66 + i * 30, 130 - i * 11, 18, 10 + i * 11);
}, { roughness: 0.3, extra: { emissive: '#FFFFFF', emissiveIntensity: 0.55 } });

// Expédition : monte-charge inox, chariots garés, caisses vertes vides
const twinBuildExpedition = (batch, env, up) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, env, 0, 0);
    const ex = TWIN_PLAN.x1;
    const zc = 4.3;
    const cut = TWIN_PLAN.cut;
    [[b, 0, cut], [up.east.b, cut, 2.1]].forEach(([s, y0, y1]) => {
        [-0.45, 0.45].forEach(dz => s.part(g.box, m.steel, [ex + 0.05, (y0 + y1) / 2, zc + dz], [0.04, y1 - y0, 0.88]));
        [-0.92, 0.92].forEach(dz => s.part(g.box, m.steelDark, [ex - 0.02, (y0 + y1) / 2, zc + dz], [0.08, y1 - y0, 0.06]));
    });
    b.part(g.box, m.steelDark, [ex - 0.02, 0.005, zc], [0.3, 0.01, 1.8], { cast: false });
    up.east.b.part(g.box, m.steelDark, [ex - 0.02, 2.13, zc], [0.08, 0.06, 1.9]);
    up.east.b.part(g.box, m.dark, [ex - 0.03, 2.3, zc], [0.03, 0.12, 0.22]);
    up.east.b.part(g.box, m.ledOrange, [ex - 0.046, 2.3, zc], [0.004, 0.06, 0.08], { cast: false });
    b.part(g.box, m.steel, [ex - 0.03, 1.0, zc + 1.12], [0.03, 0.22, 0.1]);
    b.part(g.cylLow, m.ledOrange, [ex - 0.05, 1.04, zc + 1.12], [0.02, 0.01, 0.02], { rz: Math.PI / 2, cast: false });
    b.part(g.cylLow, m.dark, [ex - 0.05, 0.96, zc + 1.12], [0.02, 0.01, 0.02], { rz: Math.PI / 2, cast: false });
    twinDolly(b, 11.25, 7.42, 0);
    twinDolly(b, 11.3, 6.9, 0.08);
    [0, 1, 2, 3, 4].forEach(k => twinGreenCrate(b, 10.5, k * 0.24, 7.55, 0));
};

// --- Assemblage du décor statique (les parties hautes des façades forment des groupes à coupe automatique) ---
const twinBuildEnvironment = () => {
    const { THREE } = Twin.lib;
    const env = new THREE.Group();
    const batch = twinBatch();
    const b = twinBuilder(batch, env, 0, 0);
    const uppers = {};
    TWIN_FACADES.forEach(f => {
        const group = new THREE.Group();
        const ub = twinBatch();
        uppers[f.id] = { group, batch: ub, b: twinBuilder(ub, group, 0, 0) };
        Twin.cutaways.push({
            group,
            nx: f.axis === 'z' ? f.out : 0,
            nz: f.axis === 'x' ? f.out : 0,
            px: f.axis === 'z' ? f.at : 0,
            pz: f.axis === 'x' ? f.at : 0
        });
    });
    twinBuildSite(b);
    twinBuildShell(b, uppers);
    twinBuildLab(batch, env, uppers);
    twinBuildLaverie(batch, env);
    twinBuildStockRoom(batch, env, uppers);
    twinBuildCorridor(batch, env, uppers);
    twinBuildReserve(batch, env, uppers);
    twinBuildVestiaire(batch, env);
    twinBuildExpedition(batch, env, uppers);
    twinBatchFlush(batch, env);
    Object.values(uppers).forEach(u => {
        twinBatchFlush(u.batch, u.group);
        env.add(u.group);
    });
    Twin.scene.add(env);
};

// Façades côté caméra : seule la partie basse (coupée) reste visible, comme sur une maquette
const twinUpdateCutaways = () => {
    const cam = Twin.camera.position;
    let changed = false;
    Twin.cutaways.forEach(c => {
        const show = (cam.x - c.px) * c.nx + (cam.z - c.pz) * c.nz < 0;
        if (c.group.visible !== show) {
            c.group.visible = show;
            changed = true;
        }
    });
    if (changed) twinShadowsDirty();
};

const twinBuildMarkers = () => {
    const { THREE } = Twin.lib;
    const p = Twin.palette;
    const hover = twinMesh(twinGeometries().ring, new THREE.MeshBasicMaterial({ color: p.primary, transparent: true, opacity: 0.45, depthWrite: false }), { cast: false });
    hover.rotation.x = -Math.PI / 2;
    hover.visible = false;
    const select = twinMesh(twinGeometries().ring, new THREE.MeshBasicMaterial({ color: p.primary, transparent: true, opacity: 0.95, depthWrite: false }), { cast: false });
    select.rotation.x = -Math.PI / 2;
    select.visible = false;
    const pin = new THREE.Group();
    const pinMat = new THREE.MeshStandardMaterial({ color: p.primary, emissive: p.primary, emissiveIntensity: 0.5 });
    const stem = twinMesh(twinGeometries().cyl, pinMat, { cast: false });
    stem.scale.set(0.03, 0.9, 0.03);
    stem.position.y = 0.75;
    const tip = twinMesh(twinGeometries().cone, pinMat, { cast: false });
    tip.scale.set(0.2, 0.36, 0.2);
    tip.rotation.x = Math.PI;
    tip.position.y = 0.18;
    pin.add(stem, tip);
    pin.visible = false;
    Twin.markers.add(hover, select, pin);
    Object.assign(Twin, { hoverRing: hover, selectRing: select, pin });
};

// Volume de sélection invisible (hors scène) + ancrages des marqueurs et labels
const twinRegister = (item, b, { hit, top, radius, base = [0, 0, 0] }) => {
    const { THREE } = Twin.lib;
    const proxy = new THREE.Mesh(twinGeometries().box, twinMaterials().proxy);
    b.matrix(hit.p, hit.s).decompose(proxy.position, proxy.quaternion, proxy.scale);
    proxy.userData.twinId = item.id;
    Twin.proxies.add(proxy);
    Twin.objects.set(item.id, {
        id: item.id, zone: item.zone, radius,
        base: b.point(base),
        top: b.point([base[0], top, base[2]])
    });
};

const twinSetLiquid = (mesh, base, radius, h) => {
    mesh.scale.set(radius, h, radius);
    mesh.position.y = base + h / 2;
};

const twinAddFill = (id, targets, fill) => {
    const from = Twin.prevFill.has(id) ? Twin.prevFill.get(id) : fill;
    // Niveau inchangé (re-rendu sans modification) : aucune animation, donc aucun rendu continu
    const animate = from !== fill && !twinReducedMotion();
    const start = performance.now();
    targets.forEach(t => {
        if (animate) Twin.fills.push({ ...t, from, to: fill, start });
        twinSetLiquid(t.mesh, t.base, t.radius, Math.max(0.002, (animate ? from : fill) * t.maxH));
    });
    Twin.prevFill.set(id, fill);
};

// --- Équipement de production : cuve 25 L (cuiseur inox à robinet) posée sur la paillasse ---
const twinBuildCuve = (batch, e, x, z) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, x, z, 0, TWIN_LAB.benchH);
    const { R } = TWIN_CUVE;
    const planned = e.status === 'planned';
    b.part(g.cyl, m.plastic, [0, 0.016, 0], [R * 0.97, 0.032, R * 0.97]);
    b.part(g.cuve, m.steelShell, [0, 0, 0], [1, 1, 1]);
    // Thermostat, voyant de chauffe, robinet de soutirage, poignées
    b.part(g.cyl, m.plastic, [-0.07, 0.07, R + 0.01], [0.026, 0.02, 0.026], { rx: Math.PI / 2 });
    b.part(g.box, m.white, [-0.07, 0.083, R + 0.021], [0.004, 0.014, 0.003], { cast: false });
    b.part(g.cyl, planned ? m.ledOrange : m.ledOff, [-0.015, 0.07, R + 0.003], [0.008, 0.01, 0.008], { rx: Math.PI / 2, cast: false });
    b.part(g.cylLow, m.chrome, [0.07, 0.06, R + 0.03], [0.012, 0.06, 0.012], { rx: Math.PI / 2 });
    b.part(g.cylLow, m.chrome, [0.07, 0.042, R + 0.055], [0.01, 0.035, 0.01]);
    b.part(g.box, m.plastic, [0.07, 0.085, R + 0.05], [0.014, 0.05, 0.012], { rx: -0.4 });
    [-1, 1].forEach(s => b.part(g.box, m.plastic, [s * (R + 0.02), 0.37, 0], [0.03, 0.025, 0.11]));
    b.mesh(g.box, twinPlateMaterial(`cuve${e.numero}`, `CUVE ${e.numero}`, `${e.capacite} L`, Twin.palette.primary),
        [0, 0.24, R + 0.004], [0.12, 0.06, 0.003], { cast: false });
    // Couvercle posé si la cuve est libre ; relevé contre l'arrière quand une production est planifiée
    if (planned) {
        b.part(g.cuveLid, m.steelShell, [0, 0.608, -0.108], [1, 1, 1], { rx: -1.15 });
        b.part(g.sphere, m.plastic, [0, 0.64, -0.178], [0.025, 0.018, 0.025]);
        twinFlat(b, g.plane, m.ringPlanned, 0, 0.004, 0, 0.66, 0.66);
    } else {
        b.part(g.cuveLid, m.steelShell, [0, 0.423, 0], [1, 1, 1]);
        b.part(g.sphere, m.plastic, [0, 0.497, 0], [0.025, 0.018, 0.025]);
    }
    if (planned && e.couleur) {
        const liquid = b.mesh(g.cyl, twinColorMats(e.couleur).liquid, [0, 0, 0], [1, 1, 1], { cast: false });
        twinAddFill(e.id, [{ mesh: liquid, base: TWIN_LAB.benchH + 0.1, radius: 0.18, maxH: 0.29 }], e.fill);
    } else {
        Twin.prevFill.set(e.id, 0);
    }
    twinRegister(e, b, { hit: { p: [0, 0.27, 0], s: [0.46, 0.56, 0.46] }, top: 0.85, radius: 0.3 });
};

// --- Plaque à induction sur la paillasse + casserole (vapeur quand elle chauffe) ---
const twinBuildInduction = (batch, e, x, z) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const Ht = TWIN_LAB.benchH;
    const b = twinBuilder(batch, Twin.dynamic, x, z, 0, Ht);
    const on = e.status === 'planned';
    b.part(g.box, m.plastic, [0, 0.028, 0], [0.29, 0.056, 0.36]);
    b.part(g.box, m.glassTop, [0, 0.059, -0.03], [0.28, 0.006, 0.28]);
    b.part(g.torus, on ? m.inductionOn : m.inductionOff, [0, 0.063, -0.03], [0.1, 0.1, 0.25], { rx: Math.PI / 2, cast: false });
    b.part(g.box, m.plasticLight, [0, 0.058, 0.145], [0.27, 0.006, 0.05]);
    [-0.07, -0.03, 0.01].forEach(bx => b.part(g.cylLow, m.dark, [bx, 0.063, 0.145], [0.009, 0.004, 0.009], { cast: false }));
    b.part(g.box, on ? m.ledOn : m.ledOff, [0.08, 0.062, 0.145], [0.03, 0.003, 0.008], { cast: false });
    const { r, h } = TWIN_POTS[e.capacite] || TWIN_POTS[9];
    const py = 0.062;
    b.part(g.pot, m.steelShell, [0, py, -0.03], [r, h, r]);
    [-1, 1].forEach(s => {
        b.part(g.box, m.dark, [s * (r + 0.055), py + h - 0.03, -0.03], [0.08, 0.016, 0.026]);
        b.part(g.box, m.steel, [s * (r + 0.012), py + h - 0.03, -0.03], [0.024, 0.02, 0.03]);
    });
    if (on) {
        b.part(g.cyl, m.steel, [0.05, py + h + 0.05, -0.07], [r * 1.04, 0.006, r * 1.04], { rz: 0.45 });
        b.part(g.sphere, m.dark, [0.04, py + h + 0.07, -0.07], [0.016, 0.012, 0.016]);
    } else {
        b.part(g.cyl, m.steel, [0, py + h * 1.03 + 0.004, -0.03], [r * 1.05, 0.006, r * 1.05]);
        b.part(g.sphere, m.dark, [0, py + h * 1.03 + 0.016, -0.03], [0.016, 0.012, 0.016]);
    }
    if (on && e.couleur) {
        const liquid = b.mesh(g.cyl, twinColorMats(e.couleur).liquid, [0, 0, -0.03], [1, 1, 1], { cast: false });
        twinAddFill(e.id, [{ mesh: liquid, base: Ht + py + h * 0.065, radius: r * 0.95, maxH: h * 0.88 }], e.fill);
        twinAddSteam(b.point([0, py + h + 0.01, -0.03]), r * 0.85);
    } else {
        Twin.prevFill.set(e.id, 0);
    }
    // Étiquette sur le chant avant du plan de travail
    const front = TWIN_LAB.benchZ + 0.36 - z;
    b.mesh(g.box, twinPlateMaterial(`plaque${e.numero}`, `PLAQUE ${e.numero}`, `Casserole ${e.capacite} L`, '#2A2A2A'),
        [0, -0.075, front], [0.16, 0.07, 0.003], { cast: false });
    twinRegister(e, b, { hit: { p: [0, (py + h) / 2 + 0.01, -0.01], s: [0.36, py + h + 0.06, 0.4] }, top: py + h + 0.4, radius: 0.24 });
};

// Vapeur : particules douces au-dessus des casseroles qui chauffent (exclues de l'occlusion ambiante)
const twinSteamMaterial = () => twinMat('steam', () => new Twin.lib.THREE.ShaderMaterial({
    uniforms: { map: { value: twinSteamSet().map }, uScale: { value: Twin.steamScale || 700 } },
    vertexShader: `attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying float vAlpha;
void main() {
	vec4 mv = modelViewMatrix * vec4( position, 1.0 );
	gl_Position = projectionMatrix * mv;
	gl_PointSize = aSize * uScale / -mv.z;
	vAlpha = aAlpha;
}`,
    fragmentShader: `uniform sampler2D map;
varying float vAlpha;
void main() {
	float a = texture2D( map, gl_PointCoord ).a * vAlpha;
	if ( a < 0.004 ) discard;
	gl_FragColor = vec4( vec3( 0.96 ), a );
}`,
    transparent: true,
    depthWrite: false
}));

const twinAddSteam = (origin, radius) => {
    const { THREE } = Twin.lib;
    const n = Twin.quality.steam;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(n), 1));
    const points = new THREE.Points(geo, twinSteamMaterial());
    points.frustumCulled = false;
    points.renderOrder = 2;
    points.userData.twinNoAO = true;
    Twin.dynamic.add(points);
    const rnd = twinRandom(Math.round(Math.abs(origin.x) * 1000 + Math.abs(origin.z) * 37));
    const steam = { points, origin, radius, seeds: Array.from({ length: n }, () => [rnd(), rnd(), rnd() * Math.PI * 2, 0.6 + rnd() * 0.6]) };
    Twin.steam.push(steam);
    twinUpdateSteam(steam, performance.now());
};

const twinUpdateSteam = (s, now) => {
    const attrs = s.points.geometry.attributes;
    const t0 = now / 1000;
    s.seeds.forEach(([phase, off, ang, speed], i) => {
        const t = (t0 * 0.3 * speed + phase) % 1;
        const r = s.radius * (0.25 + off * 0.75) * (1 - t * 0.4);
        const sway = Math.sin(t0 * 1.3 + ang * 3) * 0.035 * t;
        attrs.position.setXYZ(i, s.origin.x + Math.cos(ang) * r + sway + t * 0.05, s.origin.y + t * 0.55, s.origin.z + Math.sin(ang) * r - t * 0.03);
        attrs.aSize.setX(i, 0.07 + t * 0.26);
        attrs.aAlpha.setX(i, Math.pow(Math.sin(Math.PI * t), 1.4) * 0.3);
    });
    attrs.position.needsUpdate = true;
    attrs.aSize.needsUpdate = true;
    attrs.aAlpha.needsUpdate = true;
};

// --- Stock : piles de caisses IFCO noires (4 par couche, ~1,9 m maximum), bouteilles visibles sur le dessus ---
const TWIN_ORDER_SLOTS = 16;
const TWIN_SLOTS_4 = [[-0.3, 0.2], [0.3, 0.2], [-0.3, -0.2], [0.3, -0.2]];

const twinBuildStack = (batch, s, x, z) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, x, z);
    const spec = twinBottleSpec(s.contenanceCl);
    const crateH = Math.round((spec.h + 0.014) * 1000) / 1000;
    const maxLayers = Math.max(3, Math.floor(1.9 / crateH));
    const crates = Math.max(1, Math.min(4 * maxLayers, Math.ceil(s.total / s.crateSize)));
    const layers = Math.ceil(crates / 4);
    const labelMat = twinBottleLabelMaterial(s.arome, s.couleur);
    for (let l = 0; l < layers; l++) {
        const inLayer = l < layers - 1 ? 4 : crates - (layers - 1) * 4;
        const y = l * crateH;
        for (let c = 0; c < inLayer; c++) {
            const [cx, cz] = TWIN_SLOTS_4[c];
            twinCrate(b, cx, y, cz, crateH);
            if (l === layers - 1) {
                const count = c === inLayer - 1 ? s.total - (crates - 1) * s.crateSize : s.crateSize;
                twinCrateBottles(b, cx, y + 0.012, cz, twinClamp(count, 0, s.crateSize), s.crateSize, s.contenanceCl, { color: s.couleur, labelMat });
            }
        }
    }
    const top = (layers - 1) * crateH + 0.012 + spec.h;
    const [lx, lz] = TWIN_SLOTS_4[0];
    b.part(g.box, twinTagMaterial(`stack:${s.id}`, s.arome, s.format, s.couleur), [lx, crateH * 0.45, lz + 0.204], [0.17, 0.106, 0.003], { cast: false });
    const halo = { expired: m.ringDanger, invendable: m.ringDanger, warning: m.ringWarningSoft }[s.status];
    if (halo) twinFlat(b, g.plane, halo, 0, 0.004, 0, 1.75, 1.25);
    twinRegister(s, b, { hit: { p: [0, top / 2, 0], s: [1.2, top, 0.8] }, top: top + 0.3, radius: 0.78 });
};

// --- Expédition : caisses vertes sur chariots (bouteilles visibles si la commande est produite), bon de livraison ---
const TWIN_ORDER_COLUMNS = [[-0.32, 0.22], [0.32, 0.22], [-0.32, -0.22], [0.32, -0.22]];

const twinBuildOrder = (batch, o, x, z) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, x, z);
    const ready = o.statut === 'produite';
    const crates = twinClamp(o.items.reduce((sum, it) => sum + Math.ceil(it.quantite / twinCrateSize(it.contenanceCl || 50)), 0), 1, 20);
    const columns = Math.ceil(crates / 5);
    const heights = [];
    for (let c = 0; c < columns; c++) {
        const [cx, cz] = TWIN_ORDER_COLUMNS[c];
        twinDolly(b, cx, cz, 0);
        const inCol = Math.min(5, crates - c * 5);
        heights.push(0.13 + inCol * 0.24);
        for (let k = 0; k < inCol; k++) {
            const y = 0.13 + k * 0.24;
            twinGreenCrate(b, cx, y, cz, 0);
            const item = o.items[(c * 5 + k) % Math.max(1, o.items.length)];
            if (ready && k === inCol - 1 && item) {
                const cl = item.contenanceCl || 50;
                const size = twinCrateSize(cl);
                const labelMat = twinBottleLabelMaterial(item.arome, item.couleur);
                twinCrateBottles(b, cx, y + 0.016, cz, size, size, cl, { color: item.couleur, labelMat });
            }
        }
    }
    const top = Math.max(...heights);
    const stripe = o.late ? '#C0392B' : o.urgent ? '#C8960A' : ready ? '#5C8A3C' : '#2E72B8';
    const [sx, sz] = TWIN_ORDER_COLUMNS[0];
    b.part(g.box, twinSheetMaterial(`order:${o.commandeId}`, o.numero, o.client, stripe), [sx + 0.02, heights[0] + 0.004, sz], [0.21, 0.004, 0.297], { ry: 0.12, cast: false });
    if (o.late || o.urgent) {
        const k = Math.min(columns - 1, 1);
        const [bx, bz] = TWIN_ORDER_COLUMNS[k];
        b.part(g.cyl, m.plastic, [bx + 0.18, heights[k] + 0.025, bz + 0.1], [0.05, 0.05, 0.05]);
        b.part(g.dome, o.late ? m.beaconDanger : m.beaconWarning, [bx + 0.18, heights[k] + 0.05, bz + 0.1], [0.045, 0.09, 0.045], { cast: false });
        twinFlat(b, g.plane, o.late ? m.ringDanger : m.ringWarning, 0, 0.004, 0, 1.85, 1.4);
    } else if (ready) {
        twinFlat(b, g.plane, m.ringSuccess, 0, 0.004, 0, 1.85, 1.4);
    }
    twinRegister(o, b, { hit: { p: [0, top / 2, 0], s: [1.26, top, 0.86] }, top: top + 0.55, radius: 0.8 });
};

// --- Réserve : étagères inox à clayettes (chambre froide) et rayonnages noirs à tablettes (préparation) ---
const TWIN_SHELF_LEVELS = [0.1, 0.56, 1.02, 1.48];
// Chambre froide : toutes les étagères sont en place (murs ouest, sud, nord, cloison est, îlot central) ;
// préparation : rayonnages montés au fur et à mesure des emballages à ranger
const TWIN_RACKS = {
    cold: [
        { x: -11.72, z: 2.6, ry: Math.PI / 2, type: 'inox' },
        { x: -11.72, z: 4.65, ry: Math.PI / 2, type: 'inox' },
        { x: -10.0, z: 7.72, ry: Math.PI, type: 'inox' },
        { x: -9.95, z: 1.8, ry: 0, type: 'rack' },
        { x: -8.34, z: 4.75, ry: -Math.PI / 2, type: 'inox' },
        { x: -8.34, z: 6.5, ry: -Math.PI / 2, type: 'inox' },
        { x: -10.03, z: 4.7, ry: Math.PI / 2, type: 'inox' }
    ],
    dry: [
        { x: -6.4, z: 1.8, ry: 0, type: 'rack' },
        { x: -2.1, z: 3.0, ry: -Math.PI / 2, type: 'rack' },
        { x: -2.1, z: 5.05, ry: -Math.PI / 2, type: 'rack' },
        { x: -7.67, z: 4.6, ry: Math.PI / 2, type: 'rack' }
    ]
};

const twinBuildRack = (batch, r) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, r.x, r.z, r.ry);
    const L = 1.9;
    const D = 0.5;
    const H = 1.86;
    const inox = r.type === 'inox';
    [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
        b.part(g.box, inox ? m.steel : m.plastic, [sx * (L / 2 - 0.02), H / 2, sz * (D / 2 - 0.02)], [inox ? 0.03 : 0.035, H, inox ? 0.03 : 0.035]);
        b.part(g.box, inox ? m.steelDark : m.rubber, [sx * (L / 2 - 0.02), 0.008, sz * (D / 2 - 0.02)], [0.045, 0.016, 0.045]);
    }));
    TWIN_SHELF_LEVELS.forEach(y => {
        [-1, 1].forEach(sz => b.part(g.box, inox ? m.steel : m.plastic, [0, y - 0.018, sz * (D / 2 - 0.02)], [L, inox ? 0.03 : 0.04, 0.026]));
        if (inox) {
            for (let k = 0; k < 11; k++) b.part(g.box, m.steel, [0, y, -D / 2 + 0.04 + k * ((D - 0.08) / 10)], [L - 0.06, 0.012, 0.014]);
        } else {
            b.part(g.box, m.board, [0, y, 0], [L - 0.02, 0.012, D - 0.02]);
        }
    });
    const c = Math.cos(r.ry);
    const s = Math.sin(r.ry);
    return TWIN_SHELF_LEVELS.flatMap(y => [-0.62, 0, 0.62].map(lx => ({ x: r.x + lx * c, y: y + 0.006, z: r.z - lx * s, ry: r.ry })));
};

// Forme du consommable d'après son nom et son unité (photos de la réserve)
const twinBinKind = (item) => {
    if (item.bouteilleCl) return 'bottles';
    const n = normalizeName(item.nom);
    const family = getUnitFamily(item.unite);
    if (/bouchon|capsule|couvercle/.test(n)) return 'caps';
    if (/etiquette/.test(n)) return 'labels';
    if (/bouteille|flacon/.test(n)) return 'bottles';
    if (family === 'volume') return /^eau/.test(n) ? 'water' : 'jerrycan';
    if (family === 'mass') return /sucre|farine|^sel/.test(n) ? 'sack' : 'container';
    return 'box';
};

const twinContentKind = (nom) => {
    const n = normalizeName(nom);
    if (/hibiscus|rose|petale|coquelicot|mauve|cassis/.test(n)) return 'petals';
    if (/menthe|verveine|herbe|melisse|sauge|thym|romarin|ortie|basilic|citronnelle|alpes/.test(n)) return 'herbs';
    if (/sureau|camomille|fleur|lavande|tilleul|calendula/.test(n)) return 'flowers';
    if (/^the|rooibos|mate|matcha|sencha/.test(n)) return 'tea';
    return 'fruit';
};

const twinContentMaterial = (kind) => twinMat(`content:${kind}`, () =>
    new Twin.lib.THREE.MeshStandardMaterial({ map: twinContentSet(kind).map, roughness: 0.92 }));

// Taille d'une bouteille vide (25 cl, 50 cl ou 1 L) : celle saisie sur l'article, sinon déduite de son nom
const twinEmptyBottleCl = (item) => {
    if (item.bouteilleCl) return item.bouteilleCl <= 30 ? 25 : item.bouteilleCl <= 60 ? 50 : 100;
    const n = normalizeName(item.nom);
    if (/25|33/.test(n)) return 25;
    if (/1 ?l(?![a-z])|100|litre/.test(n)) return 100;
    return 50;
};

const twinBuildBin = (batch, item, slot) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, slot.x, slot.z, slot.ry, slot.y);
    const kind = twinBinKind(item);
    const level = item.quantite > 0 ? item.level : 0;
    const stateColor = TWIN_STATE_COLORS[item.state] || TWIN_STATE_COLORS.unknown;
    if (kind === 'container') {
        // Boîte hermétique transparente à couvercle clipsé : le niveau du contenu suit le stock
        const W = 0.4;
        const D = 0.3;
        const H = 0.26;
        if (level > 0) {
            const fill = Math.max(0.025, 0.225 * level);
            b.part(g.box, twinContentMaterial(twinContentKind(item.nom)), [0, 0.008 + fill / 2, 0], [W - 0.03, fill, D - 0.03]);
        }
        b.part(g.box, m.boxPlastic, [0, H / 2, 0], [W, H, D]);
        b.part(g.box, m.boxLid, [0, H + 0.007, 0], [W + 0.014, 0.014, D + 0.014]);
        b.part(g.box, m.boxPlastic, [0, H + 0.019, 0], [W - 0.02, 0.01, D - 0.02]);
        [-1, 1].forEach(sx => [-1, 1].forEach(sz => b.part(g.box, m.boxClip, [sx * W * 0.27, H - 0.006, sz * (D / 2 + 0.008)], [0.05, 0.034, 0.008])));
        b.part(g.box, m.label, [0, H * 0.6, D / 2 + 0.002], [0.13, 0.05, 0.002], { cast: false });
    } else if (kind === 'sack') {
        const n = level > 0.5 ? 2 : level > 0 ? 1 : 0;
        for (let k = 0; k < n; k++) b.part(g.box, m.sackPaper, [0.02 * k, 0.065 + k * 0.12, 0], [0.5, 0.13, 0.34], { ry: k * 0.06 });
    } else if (kind === 'caps') {
        if (level > 0) b.part(g.box, twinContentMaterial('caps'), [0, 0.012 + 0.07 * level, 0], [0.3, 0.14 * level, 0.22]);
        b.part(g.box, m.kraft, [0, 0.004, 0], [0.32, 0.008, 0.24]);
        [[0, 0.115, 0.32, 0.008], [0, -0.115, 0.32, 0.008]].forEach(([lx, lz, w, t]) => b.part(g.box, m.kraft, [lx, 0.08, lz], [w, 0.16, t]));
        [0.156, -0.156].forEach(lx => b.part(g.box, m.kraft, [lx, 0.08, 0], [0.008, 0.16, 0.23]));
        b.part(g.box, m.kraft, [0, 0.16, 0.16], [0.32, 0.008, 0.1], { rx: 0.6 });
    } else if (kind === 'labels') {
        const n = Math.ceil(level * 4);
        for (let k = 0; k < n; k++) {
            const lx = -0.19 + k * 0.125;
            b.part(g.cyl, m.label, [lx, 0.05, 0], [0.058, 0.1, 0.058]);
            b.part(g.cylLow, m.dark, [lx, 0.051, 0], [0.022, 0.101, 0.022]);
            b.part(g.cyl, m.brand, [lx, 0.0985, 0], [0.059, 0.004, 0.059], { cast: false });
        }
    } else if (kind === 'jerrycan' || kind === 'water') {
        const n = level > 0.5 ? 2 : level > 0 ? 1 : 0;
        for (let k = 0; k < n; k++) {
            const lx = (k - (n - 1) / 2) * 0.24;
            b.part(g.box, kind === 'water' ? m.waterPlastic : m.whitePlastic, [lx, 0.16, 0], [0.2, 0.32, 0.14]);
            b.part(g.box, kind === 'water' ? m.waterPlastic : m.whitePlastic, [lx - 0.03, 0.345, 0], [0.1, 0.04, 0.03]);
            b.part(g.cyl, kind === 'water' ? m.ceeBlue : m.valveRed, [lx + 0.06, 0.34, 0], [0.025, 0.03, 0.025]);
        }
    } else {
        const h = 0.12 + 0.18 * level;
        if (level > 0) b.part(g.box, m.kraft, [0, h / 2, 0], [0.42, h, 0.3]);
        if (level > 0) b.part(g.box, m.kraftTape, [0, h + 0.001, 0], [0.05, 0.003, 0.31], { cast: false });
    }
    // Étiquette de rayon à bande d'état, voyant clignotant si le stock est bas ou critique
    b.part(g.box, m.label, [0, -0.03, 0.262], [0.16, 0.04, 0.003], { cast: false });
    b.part(g.box, m.tint, [0, -0.016, 0.264], [0.16, 0.012, 0.003], { color: stateColor, cast: false });
    if (item.state === 'critical' || item.state === 'low') {
        b.part(g.sphere, item.state === 'critical' ? m.beaconDanger : m.beaconWarning, [0.1, -0.03, 0.266], [0.012, 0.012, 0.012], { cast: false });
    }
    twinRegister(item, b, { hit: { p: [0, 0.2, 0], s: [0.6, 0.42, 0.46] }, top: 0.6, radius: 0.36 });
};

// --- Bouteilles vides : trois palettes au sol de la préparation, une par taille ---
const TWIN_PALLETS = [
    { cl: 25, label: '25 cl', x: -5.95, z: 4.8 },
    { cl: 50, label: '50 cl', x: -4.9, z: 4.8 },
    { cl: 100, label: '1 L', x: -3.85, z: 4.8 }
];

// Flanc d'une couche de bouteilles vides vue à travers le film (une silhouette par bouteille du rang)
const twinBottleRowMaterial = (count) => twinCanvasMaterial(`bottleRow:${count}`, count * 48, 128, (g, w, h) => {
    g.fillStyle = '#A3B4B2';
    g.fillRect(0, 0, w, h);
    const cw = w / count;
    for (let i = 0; i < count; i++) {
        const cx = (i + 0.5) * cw;
        const glass = g.createLinearGradient(cx - cw / 2, 0, cx + cw / 2, 0);
        glass.addColorStop(0, '#8FA3A2');
        glass.addColorStop(0.28, '#F2F7F6');
        glass.addColorStop(0.62, '#D3E0DE');
        glass.addColorStop(1, '#889C9B');
        g.fillStyle = glass;
        g.beginPath();
        TWIN_BOTTLE_PROFILE.forEach(([r, y], k) => g[k ? 'lineTo' : 'moveTo'](cx + r * cw * 0.47, h - y * h));
        [...TWIN_BOTTLE_PROFILE].reverse().forEach(([r, y]) => g.lineTo(cx - r * cw * 0.47, h - y * h));
        g.closePath();
        g.fill();
    }
}, { roughness: 0.3 });

// Dessus de la couche du haut (goulots vus d'en haut)
const twinBottleTopMaterial = (cols, rows) => twinCanvasMaterial(`bottleTop:${cols}x${rows}`, cols * 32, rows * 32, (g) => {
    g.fillStyle = '#A3B4B2';
    g.fillRect(0, 0, cols * 32, rows * 32);
    for (let i = 0; i < cols * rows; i++) {
        const cx = (i % cols + 0.5) * 32;
        const cy = (Math.floor(i / cols) + 0.5) * 32;
        g.fillStyle = '#DCE7E5';
        g.beginPath();
        g.arc(cx, cy, 14.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#7F9392';
        g.lineWidth = 2.5;
        g.beginPath();
        g.arc(cx, cy, 8.5, 0, Math.PI * 2);
        g.stroke();
    }
}, { roughness: 0.3 });

// Palette EUR 80 × 120 : couches de bouteilles sous film séparées par des intercalaires carton. Article compté
// en pièces : autant de bouteilles que le stock (couche du haut entamée rang par rang, palette pleine au-delà
// de ~1,8 m) ; autre unité : hauteur selon le niveau par rapport au seuil. Les bouteilles sont dessinées sur les faces des couches (des centaines de bouteilles en verre
// modélisées donnaient un voile blanc) ; plusieurs articles de la même taille se partagent la largeur.
const twinBuildPallet = (batch, pallet, items) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, pallet.x, pallet.z);
    const W = 0.8;
    const L = 1.2;
    const H = 0.144;
    [-0.3275, -0.165, 0, 0.165, 0.3275].forEach((dx, i) => b.part(g.box, m.pallet, [dx, H - 0.011, 0], [i % 2 ? 0.1 : 0.145, 0.022, L]));
    [-0.5275, 0, 0.5275].forEach(dz => {
        b.part(g.box, m.pallet, [0, H - 0.033, dz], [W, 0.022, 0.145]);
        [-0.35, 0, 0.35].forEach(dx => b.part(g.box, m.pallet, [dx, 0.061, dz], [0.1, 0.078, 0.145]));
    });
    [-0.35, 0, 0.35].forEach(dx => b.part(g.box, m.pallet, [dx, 0.011, 0], [0.1, 0.022, L]));
    b.part(g.box, twinTagMaterial(`pallet:${pallet.cl}`, pallet.label, 'Bouteilles vides', '#8DA2B5'), [0, 0.07, L / 2 + 0.002], [0.2, 0.125, 0.003], { cast: false });

    const bs = twinBottleSpec(pallet.cl);
    const pitch = bs.h + 0.006;
    const maxLayers = Math.floor(1.8 / pitch);
    const slice = W / Math.max(1, items.length);
    items.forEach((item, i) => {
        const cx = -W / 2 + slice * (i + 0.5);
        const cols = Math.max(1, Math.floor((slice - 0.02) / bs.d));
        const rows = Math.floor((L - 0.04) / bs.d);
        const bw = cols * bs.d;
        const bl = rows * bs.d;
        const counted = normalizeUnit(item.unite) === 'pcs';
        const pieces = Math.min(Math.round(item.quantite), maxLayers * cols * rows);
        const layers = item.quantite <= 0 ? 0 : counted ? Math.max(1, Math.ceil(pieces / (cols * rows))) : Math.max(1, Math.ceil(item.level * maxLayers));
        for (let k = 0; k < layers; k++) {
            const last = k === layers - 1;
            // Couche du haut entamée : seuls les rangs encore pleins restent, du côté du fond
            const kr = last && counted ? twinClamp(Math.ceil((pieces - k * cols * rows) / cols), 1, rows) : rows;
            const kl = kr * bs.d;
            const kz = -bl / 2 + kl / 2;
            const y = H + k * pitch + 0.005;
            const mid = y + bs.h / 2;
            b.part(g.box, m.kraft, [cx, y - 0.0025, 0], [bw + 0.02, 0.004, bl + 0.02]);
            // Noyau opaque en retrait (ombre portée), habillé des faces dessinées
            b.part(g.box, m.palletCore, [cx, mid - 0.01, kz], [bw - 0.04, bs.h - 0.02, kl - 0.04]);
            [[cols, 0, kl / 2, 0], [cols, 0, -kl / 2, Math.PI], [kr, bw / 2, 0, Math.PI / 2], [kr, -bw / 2, 0, -Math.PI / 2]].forEach(([count, px, pz, ry]) =>
                b.part(g.plane, twinBottleRowMaterial(count), [cx + px, mid, kz + pz], [count * bs.d, bs.h, 1], { ry, cast: false }));
            if (last) b.part(g.plane, twinBottleTopMaterial(cols, kr), [cx, y + bs.h, kz], [bw, kl, 1], { rx: -Math.PI / 2, cast: false });
            b.part(g.box, m.film, [cx, mid, kz], [bw + 0.012, bs.h, kl + 0.012]);
        }
        const top = Math.max(0.3, H + layers * pitch);
        twinRegister(item, b, { hit: { p: [cx, top / 2, 0], s: [slice, top, L] }, top: top + 0.3, radius: 0.75, base: [cx, 0, 0] });
    });
    const state = ['critical', 'empty', 'low'].find(st => items.some(item => item.state === st));
    if (state) twinFlat(b, g.plane, state === 'low' ? m.ringWarningSoft : m.ringDanger, 0, 0.004, 0, 1.5, 1.9);
};

// --- Équipe : mannequins en tenue d'hygiène (1,75 m) à leur poste, tablier à la couleur de l'employé ---
const twinFigureParts = (emit, apron) => {
    const m = twinMaterials();
    const g = twinGeometries();
    [-1, 1].forEach(sx => {
        emit(g.box, m.shoes, [sx * 0.1, 0.045, 0.03], [0.11, 0.09, 0.27]);
        emit(g.capsule, m.trousers, [sx * 0.1, 0.47, 0], [0.15, 0.43, 0.15]);
        emit(g.capsule, m.coat, [sx * 0.21, 1.26, 0.06], [0.095, 0.15, 0.095], { rx: -0.4, rz: sx * 0.08 });
        emit(g.capsule, m.coat, [sx * 0.19, 1.07, 0.27], [0.085, 0.16, 0.085], { rx: -1.25, rz: sx * -0.12 });
        emit(g.sphere, m.gloves, [sx * 0.155, 1.0, 0.44], [0.045, 0.032, 0.062]);
    });
    emit(g.coat, m.coat, [0, 0, 0], [1, 1, 0.62]);
    emit(g.box, m.fabric, [0, 1.04, 0.13], [0.33, 0.56, 0.012], { color: apron });
    emit(g.box, m.fabric, [0, 1.385, 0.108], [0.08, 0.16, 0.01], { color: apron, rx: 0.25 });
    emit(g.cyl, m.skin, [0, 1.535, 0], [0.048, 0.07, 0.048]);
    emit(g.sphere, m.skin, [0, 1.645, 0.008], [0.093, 0.115, 0.104]);
    emit(g.sphere, m.hairnet, [0, 1.672, -0.014], [0.106, 0.09, 0.118]);
};

const twinBuildFigure = (batch, s, x, z, ry) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, x, z, ry);
    twinFigureParts((geo, mat, p, sc, o) => b.part(geo, mat, p, sc, o), s.couleur);
    twinFlat(b, g.plane, m.ringSuccess, 0, 0.004, 0, 0.95, 0.95);
    twinRegister(s, b, { hit: { p: [0, 0.88, 0], s: [0.6, 1.76, 0.5] }, top: 2.0, radius: 0.4 });
};

// Employé absent : sa blouse et son tablier pendent au portant du vestiaire
const TWIN_COAT_HOOKS = 8;
const twinBuildCoat = (batch, s, k) => {
    const m = twinMaterials();
    const g = twinGeometries();
    const b = twinBuilder(batch, Twin.dynamic, -1.32, 2.5 + k * 0.42, Math.PI / 2);
    b.part(g.box, m.chrome, [0, 1.735, 0], [0.4, 0.012, 0.012]);
    b.part(g.cylLow, m.chrome, [0, 1.76, 0], [0.006, 0.04, 0.006]);
    b.part(g.coat, m.coat, [0, 0.19, 0], [0.95, 1, 0.42]);
    [-1, 1].forEach(sx => b.part(g.capsule, m.coat, [sx * 0.205, 1.4, 0], [0.075, 0.2, 0.065], { rz: sx * 0.07 }));
    b.part(g.box, m.fabric, [0, 1.24, 0.09], [0.3, 0.52, 0.01], { color: s.couleur });
    b.part(g.box, m.fabric, [0.1, 1.64, 0.088], [0.07, 0.035, 0.004], { color: s.couleur, cast: false });
    twinRegister(s, b, { hit: { p: [0, 1.25, 0], s: [0.45, 0.95, 0.3] }, top: 1.95, radius: 0.28 });
};

const twinSignature = (item) => {
    switch (item.kind) {
        case 'cuve':
        case 'casserole': return `${item.arome}|${item.litres}`;
        case 'stack': return `${item.total}|${item.sellable}|${item.status}`;
        case 'order': return `${item.statut}|${item.totalBt}|${item.status}`;
        case 'bin': return `${item.quantite}|${item.state}`;
        case 'staff': return `${item.present}`;
        default: return '';
    }
};

const twinClearDynamic = () => {
    Twin.dynamic.traverse(o => {
        if (o.isInstancedMesh) o.dispose();
        if (o.isPoints) o.geometry.dispose();
    });
    Twin.dynamic.clear();
    Twin.proxies.clear();
    Twin.objects.clear();
    Twin.pickables = [];
    Twin.fills = [];
    Twin.steam = [];
};

const twinBuildDynamic = (model) => {
    twinClearDynamic();
    const batch = twinBatch();
    const zone = (id) => TWIN_ZONES.find(z => z.id === id).bounds;

    let cuveIndex = 0;
    let plateIndex = 0;
    model.equipement.forEach(e => {
        if (e.kind === 'cuve' && cuveIndex < 6) twinBuildCuve(batch, e, ...TWIN_LAB.cuve(cuveIndex++));
        else if (e.kind === 'casserole' && plateIndex < 3) twinBuildInduction(batch, e, ...TWIN_LAB.plate(plateIndex++));
    });

    const [sx0, sz0, sx1, sz1] = zone('stock');
    const cols = Math.max(1, model.grid.cols.length);
    const rows = Math.max(1, model.grid.rows.length);
    const stepX = Math.min(1.8, (sx1 - sx0 - 2.0) / cols);
    const stepZ = Math.min(1.25, (sz1 - sz0 - 0.6) / rows);
    const gridX0 = sx0 + 1.8 + stepX / 2;
    const gridZ0 = sz0 + 0.5 + stepZ / 2;
    Twin.stockLayout = { gridX0, gridZ0, stepX, stepZ, rows, cols };
    model.stacks.forEach(s => twinBuildStack(batch, s, gridX0 + s.col * stepX, gridZ0 + s.row * stepZ));

    model.orders.slice(0, TWIN_ORDER_SLOTS).forEach((o, i) => twinBuildOrder(batch, o, 9.4 - (i % 4) * 1.9, 2.65 + Math.floor(i / 4) * 1.4));

    // Réserve : ingrédients en chambre froide, emballages sur les rayonnages de la préparation, bouteilles vides sur palettes
    const ingredient = (bin) => ['mass', 'volume'].includes(getUnitFamily(bin.unite));
    const emptyBottles = model.bins.filter(bin => twinBinKind(bin) === 'bottles');
    const shelved = model.bins.filter(bin => !emptyBottles.includes(bin));
    const coldSlots = TWIN_RACKS.cold.flatMap(rack => twinBuildRack(batch, rack));
    const dryRacks = [...TWIN_RACKS.dry];
    let drySlots = [];
    const drySlot = () => {
        if (!drySlots.length && dryRacks.length) drySlots = twinBuildRack(batch, dryRacks.shift());
        return drySlots.shift();
    };
    shelved.filter(ingredient).forEach(bin => {
        const slot = coldSlots.shift() || drySlot();
        if (slot) twinBuildBin(batch, bin, slot);
    });
    shelved.filter(bin => !ingredient(bin)).forEach(bin => {
        const slot = drySlot() || coldSlots.shift();
        if (slot) twinBuildBin(batch, bin, slot);
    });
    // Bouteilles vides : une palette par taille
    TWIN_PALLETS.forEach(pallet => twinBuildPallet(batch, pallet, emptyBottles.filter(bin => twinEmptyBottleCl(bin) === pallet.cl)));

    // Équipe : présents à leur poste (puis dans le couloir), absents représentés par leur blouse au vestiaire
    let station = 0;
    let overflow = 0;
    let hook = 0;
    model.staff.forEach(s => {
        if (s.present && station < TWIN_STATIONS.length) {
            const st = TWIN_STATIONS[station++];
            twinBuildFigure(batch, s, st.x, st.z, st.ry);
        } else if (s.present && overflow < 6) {
            twinBuildFigure(batch, s, -0.9 + (overflow % 3) * 0.9, -0.25 + Math.floor(overflow / 3) * 0.85, 0);
            overflow++;
        } else if (!s.present && hook < TWIN_COAT_HOOKS) {
            twinBuildCoat(batch, s, hook++);
        }
    });

    twinBatchFlush(batch, Twin.dynamic);
    Twin.proxies.updateMatrixWorld(true);
    Twin.pickables = Twin.proxies.children;

    const nextSignatures = new Map(model.items.map(i => [i.id, twinSignature(i)]));
    if (Twin.signatures.size) {
        nextSignatures.forEach((sig, id) => {
            if (Twin.signatures.get(id) !== sig) twinFlash(id);
        });
    }
    Twin.signatures = nextSignatures;
    const mats = twinMaterials();
    Twin.pulseMats = [mats.ringDanger, mats.ringWarning, mats.beaconDanger, mats.beaconWarning];
    Twin.pulsing = model.items.some(i => ['expired', 'invendable', 'late', 'urgent'].includes(i.status) || i.state === 'critical');
    Twin.glowing = model.equipement.some(e => e.kind === 'casserole' && e.status === 'planned');
    twinShadowsDirty();
};

const twinFlash = (id) => {
    const obj = Twin.objects.get(id);
    if (!obj || twinReducedMotion()) return;
    const { THREE } = Twin.lib;
    const mesh = twinMesh(twinGeometries().ring, new THREE.MeshBasicMaterial({
        color: Twin.palette.info, transparent: true, opacity: 0.9, depthWrite: false
    }), { cast: false });
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(obj.base);
    mesh.position.y += 0.02;
    Twin.markers.add(mesh);
    Twin.flashes.push({ mesh, radius: obj.radius, start: performance.now() });
};
