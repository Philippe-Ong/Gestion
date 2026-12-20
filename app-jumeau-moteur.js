// =============================================================================
// Jumeau 3D — moteur : chargement de Three.js, qualité du rendu, géométries et
// matériaux partagés, textures procédurales et dessinées, assemblage instancié,
// monde (ciel, reflets, lumière, post-traitement).
// =============================================================================

// --- Moteur 3D ---
const Twin = {
    lib: null,
    loading: null,
    supported: null,
    gpu: '',
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    composer: null,
    aoPass: null,
    envTarget: null,
    raycaster: null,
    ndc: null,
    dynamic: null,
    markers: null,
    container: null,
    labelsEl: null,
    tooltipEl: null,
    model: null,
    objects: new Map(),
    pickables: [],
    labels: [],
    signatures: new Map(),
    prevFill: new Map(),
    fills: [],
    flashes: [],
    steam: [],
    cutaways: [],
    pulseMats: [],
    selectedId: null,
    hoveredId: null,
    focusZone: 'overview',
    tween: null,
    raf: 0,
    warming: false,
    needsRender: true,
    pointer: null,
    pointerDirty: false,
    downAt: null,
    resizeObserver: null,
    viewInitialized: false,
    size: null,
    viewOffset: { x: 0, y: 0 },
    viewOffsetTarget: { x: 0, y: 0 },
    quality: null,
    autoQuality: null,
    dprCap: 0,
    perf: { last: 0, smooth: false, time: 0, frames: 0, slow: 0 },
    labelsKey: '',
    geo: {},
    mats: {},
    variants: new Map(),
    textures: [],
    texSets: {},
    palette: null,
    tmp: null
};

const _twinMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const twinReducedMotion = () => !!_twinMotionQuery?.matches;

// Three.js r185 exige WebGL 2 ; on relève au passage le GPU pour choisir la qualité
const twinIsSupported = () => {
    if (Twin.supported !== null) return Twin.supported;
    try {
        const gl = document.createElement('canvas').getContext('webgl2');
        Twin.supported = !!gl;
        if (gl) {
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            Twin.gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
        }
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) {
        Twin.supported = false;
    }
    return Twin.supported;
};

const twinLoadLibrary = () => {
    if (Twin.lib) return Promise.resolve(Twin.lib);
    if (!Twin.loading) {
        Twin.loading = Promise.all([
            import('./vendor/three/three.module.min.js'),
            import('./vendor/three/OrbitControls.js'),
            import('./vendor/three/EffectComposer.js'),
            import('./vendor/three/RenderPass.js'),
            import('./vendor/three/GTAOPass.js'),
            import('./vendor/three/OutputPass.js')
        ]).then(([THREE, controls, composer, render, gtao, output]) => {
            Twin.lib = {
                THREE,
                OrbitControls: controls.OrbitControls,
                EffectComposer: composer.EffectComposer,
                RenderPass: render.RenderPass,
                GTAOPass: gtao.GTAOPass,
                OutputPass: output.OutputPass
            };
            return Twin.lib;
        }).catch(err => {
            Twin.loading = null;
            throw err;
        });
    }
    return Twin.loading;
};

const twinCssColor = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
};

// --- Qualité du rendu : choisie selon l'appareil (Auto) ou imposée depuis le jumeau ---
// ambient : cadence max. (i/s) des animations d'ambiance (pulsations, vapeur) ; 0 = figées, la scène
// n'est redessinée que lorsqu'elle change (caméra, données)
const TWIN_QUALITY_LEVELS = {
    low: { label: 'Économie', dpr: 1.25, shadow: 1536, ao: 0, tex: 256, segments: 12, steam: 8, ambient: 0 },
    medium: { label: 'Standard', dpr: 1.6, shadow: 3072, ao: 0.5, tex: 512, segments: 20, steam: 14, ambient: 15 },
    high: { label: 'Haute', dpr: 2, shadow: 4096, ao: 1, tex: 1024, segments: 28, steam: 20, ambient: 30 }
};
const TWIN_QUALITY_ORDER = ['low', 'medium', 'high'];

const twinQualitySetting = () => {
    const v = DB.getFilter('twin_quality');
    return TWIN_QUALITY_LEVELS[v] ? v : 'auto';
};

const twinDetectQuality = () => {
    const mq = (q) => !!window.matchMedia?.(q).matches;
    const handheld = (mq('(pointer: coarse)') && !mq('(pointer: fine)')) || mq('(max-width: 768px)');
    const gpu = Twin.gpu || '';
    // Téléphones et tablettes, même récents : l'occlusion ambiante et le rendu continu les saturent
    if (handheld || /swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
    if (/intel|uhd|iris|mali|adreno|powervr/i.test(gpu) && !/\barc\b/i.test(gpu)) return 'medium';
    return 'high';
};

const twinResolveQuality = () => {
    const setting = twinQualitySetting();
    if (setting !== 'auto') return setting;
    if (!Twin.autoQuality) Twin.autoQuality = twinDetectQuality();
    return Twin.autoQuality;
};

// Définition du rendu : plafonnée par la qualité, puis à 1 si l'Économie reste saccadée (Auto uniquement)
const twinPixelRatio = () => Math.min(window.devicePixelRatio || 1, Twin.quality.dpr, (Twin.quality.setting === 'auto' && Twin.dprCap) || Infinity);

const twinRefreshPixelRatio = () => {
    if (!Twin.renderer || Twin.renderer.getPixelRatio() === twinPixelRatio()) return;
    Twin.renderer.setPixelRatio(twinPixelRatio());
    twinResize();
};

// Économie : pas de flou d'arrière-plan sur le HUD (recalculé à chaque image du canvas, très coûteux sur mobile)
const twinSyncLiteClass = () => Twin.container?.classList.toggle('twin--lite', Twin.quality?.level === 'low');

// --- Géométries et matériaux partagés (mis en cache, libérés à chaque reconstruction du monde) ---
const twinGeo = (key, factory) => Twin.geo[key] || (Twin.geo[key] = factory());
const twinMat = (key, factory) => Twin.mats[key] || (Twin.mats[key] = factory());
const twinStd = (key, color, opts = {}) => twinMat(`std:${key}:${color}`, () =>
    new Twin.lib.THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts }));
const twinBasic = (key, color, opts = {}) => twinMat(`basic:${key}:${color}`, () =>
    new Twin.lib.THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, ...opts }));
const twinLathe = (points, segments, phiStart = 0) => new Twin.lib.THREE.LatheGeometry(
    points.map(([x, y]) => new Twin.lib.THREE.Vector2(x, y)), segments, phiStart);

// Shaders : UV en coordonnées monde (une texture garde son échelle sur une boîte étirée)
// et arêtes adoucies des boîtes unitaires (normales arrondies sur quelques millimètres).
const TWIN_GLSL_VERT_DECL = `
uniform float twinWorldUv;
varying vec3 vTwinP;
varying vec3 vTwinH;
varying vec3 vTwinX;
varying vec3 vTwinY;
varying vec3 vTwinZ;`;
const TWIN_GLSL_VERT = `
mat4 twinM = modelMatrix;
#ifdef USE_INSTANCING
	twinM = modelMatrix * instanceMatrix;
#endif
vec3 twinS = vec3( length( twinM[ 0 ].xyz ), length( twinM[ 1 ].xyz ), length( twinM[ 2 ].xyz ) );
vTwinH = 0.5 * twinS;
vTwinP = position * twinS;
vTwinX = normalize( ( viewMatrix * vec4( twinM[ 0 ].xyz, 0.0 ) ).xyz );
vTwinY = normalize( ( viewMatrix * vec4( twinM[ 1 ].xyz, 0.0 ) ).xyz );
vTwinZ = normalize( ( viewMatrix * vec4( twinM[ 2 ].xyz, 0.0 ) ).xyz );
if ( twinWorldUv > 0.0 ) {
	vec3 twinW = ( twinM * vec4( position, 1.0 ) ).xyz;
	vec3 twinN = abs( normalize( mat3( twinM ) * normal ) );
	vec2 twinUv = ( twinN.y > 0.5 ? twinW.xz : ( twinN.x > 0.5 ? twinW.zy : twinW.xy ) ) * twinWorldUv;
	#ifdef USE_MAP
		vMapUv = twinUv;
	#endif
	#ifdef USE_NORMALMAP
		vNormalMapUv = twinUv;
	#endif
	#ifdef USE_ROUGHNESSMAP
		vRoughnessMapUv = twinUv;
	#endif
}`;
const TWIN_GLSL_FRAG_DECL = `
uniform float twinBevel;
varying vec3 vTwinP;
varying vec3 vTwinH;
varying vec3 vTwinX;
varying vec3 vTwinY;
varying vec3 vTwinZ;`;
const TWIN_GLSL_FRAG = `
if ( twinBevel > 0.0 ) {
	float twinR = min( twinBevel, 0.7 * min( vTwinH.x, min( vTwinH.y, vTwinH.z ) ) );
	vec3 twinQ = max( abs( vTwinP ) - ( vTwinH - twinR ), 0.0 ) * sign( vTwinP );
	float twinL = dot( twinQ, twinQ );
	if ( twinL > 1e-12 ) {
		twinQ *= inversesqrt( twinL );
		vec3 twinB = normalize( twinQ.x * vTwinX + twinQ.y * vTwinY + twinQ.z * vTwinZ );
		normal = normalize( normal + twinB - nonPerturbedNormal );
	}
}`;

const twinPatchMaterial = (mat, { worldUv = 0, bevel = 0 } = {}) => {
    if (!worldUv && !bevel) return mat;
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.twinWorldUv = { value: worldUv };
        shader.uniforms.twinBevel = { value: bevel };
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>${TWIN_GLSL_VERT_DECL}`)
            .replace('#include <uv_vertex>', `#include <uv_vertex>${TWIN_GLSL_VERT}`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>${TWIN_GLSL_FRAG_DECL}`)
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${TWIN_GLSL_FRAG}`);
    };
    mat.customProgramCacheKey = () => 'twin-patch';
    return mat;
};

// Matériau texturé en coordonnées monde (sols, murs, plans de travail)
const twinSurf = (key, opts, worldUv, bevel = 0.008) => twinMat(`surf:${key}`, () => {
    const mat = new Twin.lib.THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, ...opts });
    mat.userData.worldUv = worldUv;
    mat.userData.bevel = bevel;
    return twinPatchMaterial(mat, { worldUv });
});

// Variante à arêtes adoucies, appliquée automatiquement aux boîtes (Économie : sans)
const twinBevelMat = (mat) => {
    if (Twin.quality?.level === 'low' || mat.side === Twin.lib.THREE.DoubleSide || mat.userData.bevel === 0) return mat;
    let variant = Twin.variants.get(mat);
    if (!variant) {
        variant = mat.clone();
        twinPatchMaterial(variant, { worldUv: mat.userData.worldUv || 0, bevel: mat.userData.bevel ?? 0.004 });
        Twin.variants.set(mat, variant);
    }
    return variant;
};

const twinMesh = (geometry, material, { cast = true, receive = false } = {}) => {
    const mesh = new Twin.lib.THREE.Mesh(geometry, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
};

// --- Textures procédurales : dessinées une fois au premier affichage (aucun fichier image) ---
const twinRandom = (seed) => {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

// Bruit de valeur fractal périodique (texture répétable sans couture) en [0, 1].
// stretch > 1 allonge le motif horizontalement (inox brossé), < 1 verticalement (fil du bois).
const twinNoise = (size, { cells = 8, octaves = 4, seed = 1, stretch = 1 } = {}) => {
    const out = new Float32Array(size * size);
    let amp = 1;
    let total = 0;
    for (let o = 0; o < octaves; o++) {
        const base = cells * (1 << o);
        const ny = Math.max(1, Math.min(size, Math.round(stretch >= 1 ? base : base * stretch)));
        const nx = Math.max(1, Math.min(size, Math.round(stretch >= 1 ? base / stretch : base)));
        const rnd = twinRandom(seed * 7919 + o * 104729);
        const grid = Float32Array.from({ length: nx * ny }, rnd);
        for (let y = 0; y < size; y++) {
            const gy = y / size * ny;
            const y0 = Math.floor(gy);
            const ty = gy - y0;
            const sy = ty * ty * (3 - 2 * ty);
            const r0 = y0 * nx;
            const r1 = ((y0 + 1) % ny) * nx;
            for (let x = 0; x < size; x++) {
                const gx = x / size * nx;
                const x0 = Math.floor(gx);
                const tx = gx - x0;
                const sx = tx * tx * (3 - 2 * tx);
                const x1 = (x0 + 1) % nx;
                const a = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * sx;
                const b = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * sx;
                out[y * size + x] += (a + (b - a) * sy) * amp;
            }
        }
        total += amp;
        amp *= 0.5;
    }
    for (let i = 0; i < out.length; i++) out[i] /= total;
    return out;
};

const twinRgb = (hex) => {
    let h = safeColor(hex).slice(1);
    if (h.length < 6) h = h.slice(0, 3).split('').map(c => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const twinCanvas = (w, h = w) => Object.assign(document.createElement('canvas'), { width: w, height: h });

// Remplit un canvas pixel par pixel : fn(x, y, i, px) écrit [r, g, b, a] dans px
const twinPaint = (size, fn) => {
    const canvas = twinCanvas(size);
    const g = canvas.getContext('2d');
    const img = g.createImageData(size, size);
    const d = img.data;
    const px = [0, 0, 0, 255];
    for (let y = 0, i = 0; y < size; y++) {
        for (let x = 0; x < size; x++, i++) {
            px[3] = 255;
            fn(x, y, i, px);
            d[i * 4] = px[0];
            d[i * 4 + 1] = px[1];
            d[i * 4 + 2] = px[2];
            d[i * 4 + 3] = px[3];
        }
    }
    g.putImageData(img, 0, 0);
    return canvas;
};

const twinTex = (source, { srgb = true, repeat = null } = {}) => {
    const { THREE } = Twin.lib;
    const tex = new THREE.CanvasTexture(source);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (repeat) tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = Math.min(8, Twin.renderer.capabilities.getMaxAnisotropy());
    Twin.textures.push(tex);
    return tex;
};

const twinTexSet = (key, build) => Twin.texSets[key] || (Twin.texSets[key] = build());

const twinNormalTex = (h, size, strength) => twinTex(twinPaint(size, (x, y, i, px) => {
    const l = h[y * size + (x + size - 1) % size];
    const r = h[y * size + (x + 1) % size];
    const u = h[((y + size - 1) % size) * size + x];
    const d = h[((y + 1) % size) * size + x];
    const nx = (l - r) * strength;
    const ny = (d - u) * strength;
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    px[0] = (nx * inv * 0.5 + 0.5) * 255;
    px[1] = (ny * inv * 0.5 + 0.5) * 255;
    px[2] = (inv * 0.5 + 0.5) * 255;
}), { srgb: false });

const twinGrayTex = (values, size, lo, hi) => twinTex(twinPaint(size, (x, y, i, px) => {
    px[0] = px[1] = px[2] = (lo + (hi - lo) * values[i]) * 255;
}), { srgb: false });

// Linoléum (labo, stock, couloir) : marbrure fine et joint soudé tous les 2 m
const twinLinoSet = (key, base, seed) => twinTexSet(`lino:${key}`, () => {
    const S = Twin.quality.tex;
    const n = twinNoise(S, { cells: 8, octaves: 5, seed });
    const streak = twinNoise(S, { cells: 32, octaves: 2, seed: seed + 3, stretch: 8 });
    const [r, g, b] = twinRgb(base);
    const seam = Math.max(1, Math.round(S / 700));
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            let k = 0.94 + n[i] * 0.09 + (streak[i] - 0.5) * 0.05;
            if (x < seam) k *= 0.82;
            px[0] = r * k;
            px[1] = g * k;
            px[2] = b * k;
        })),
        normalMap: twinNormalTex(n, S, 1.4)
    };
});

// Mosaïque 2,5 cm de la réserve et de la laverie (la texture couvre 0,5 × 0,5 m)
const twinMosaicSet = () => twinTexSet('mosaic', () => {
    const S = Twin.quality.tex;
    const tiles = 20;
    const cell = S / tiles;
    const grout = Math.max(1, cell * 0.1);
    const rnd = twinRandom(41);
    const tint = Float32Array.from({ length: tiles * tiles }, () => 0.9 + rnd() * 0.14);
    const dirt = twinNoise(S, { cells: 4, octaves: 4, seed: 12 });
    const height = new Float32Array(S * S);
    const rough = new Float32Array(S * S);
    const map = twinTex(twinPaint(S, (x, y, i, px) => {
        const tx = Math.floor(x / cell);
        const ty = Math.floor(y / cell);
        const joint = x - tx * cell < grout || y - ty * cell < grout;
        height[i] = joint ? 0 : 1;
        rough[i] = joint ? 1 : 0;
        const k = joint ? 0.78 + dirt[i] * 0.22 : tint[ty * tiles + tx] * (0.96 + dirt[i] * 0.06);
        px[0] = (joint ? 128 : 197) * k;
        px[1] = (joint ? 118 : 187) * k;
        px[2] = (joint ? 104 : 171) * k;
    }));
    return { map, normalMap: twinNormalTex(height, S, 2.2), roughnessMap: twinGrayTex(rough, S, 0.32, 0.9) };
});

// Faïence 10 × 20 cm posée droite, joints foncés (la texture couvre 0,6 × 0,6 m)
const twinFaienceSet = () => twinTexSet('faience', () => {
    const S = Math.min(512, Twin.quality.tex);
    const cw = S / 6;
    const ch = S / 3;
    const grout = Math.max(1, S / 0.6 * 0.003);
    const rnd = twinRandom(7);
    const tint = Float32Array.from({ length: 18 }, () => 0.97 + rnd() * 0.04);
    const height = new Float32Array(S * S);
    const rough = new Float32Array(S * S);
    const map = twinTex(twinPaint(S, (x, y, i, px) => {
        const tx = Math.floor(x / cw);
        const ty = Math.floor(y / ch);
        const joint = x - tx * cw < grout || y - ty * ch < grout;
        height[i] = joint ? 0 : 1;
        rough[i] = joint ? 1 : 0;
        const k = joint ? 1 : tint[ty * 6 + tx];
        px[0] = (joint ? 112 : 243) * k;
        px[1] = (joint ? 106 : 241) * k;
        px[2] = (joint ? 98 : 234) * k;
    }));
    return { map, normalMap: twinNormalTex(height, S, 1.6), roughnessMap: twinGrayTex(rough, S, 0.16, 0.85) };
});

// Cloisons de labo : panneaux blancs à joints aluminium tous les 1,2 m
const twinPanelSet = () => twinTexSet('panel', () => {
    const S = 256;
    const n = twinNoise(S, { cells: 4, octaves: 3, seed: 5 });
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const k = x < 2 ? 0.74 : 0.985 + n[i] * 0.02;
            px[0] = 237 * k;
            px[1] = 234 * k;
            px[2] = 228 * k;
        }))
    };
});

// Crépi de la chambre froide
const twinPlasterSet = () => twinTexSet('plaster', () => {
    const S = Math.min(512, Twin.quality.tex);
    return { normalMap: twinNormalTex(twinNoise(S, { cells: 24, octaves: 4, seed: 9 }), S, 3.5) };
});

// Inox brossé : rugosité et micro-relief striés
const twinBrushedSet = () => twinTexSet('brushed', () => {
    const S = Math.min(512, Twin.quality.tex);
    const n = twinNoise(S, { cells: 96, octaves: 3, seed: 17, stretch: 32 });
    return { roughnessMap: twinGrayTex(n, S, 0.2, 0.44), normalMap: twinNormalTex(n, S, 0.8) };
});

// Placage chêne doré (portes et habillage bois) : fil vertical
const twinWoodSet = () => twinTexSet('wood', () => {
    const S = Math.min(512, Twin.quality.tex);
    const grain = twinNoise(S, { cells: 2, octaves: 4, seed: 23, stretch: 1 / 40 });
    const figure = twinNoise(S, { cells: 3, octaves: 3, seed: 29 });
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const t = twinClamp(grain[i] * 0.75 + figure[i] * 0.45 - 0.1, 0, 1);
            const line = grain[i] > 0.63 ? 0.9 : 1;
            px[0] = (186 - 30 * t) * line;
            px[1] = (136 - 32 * t) * line;
            px[2] = (78 - 22 * t) * line;
        })),
        normalMap: twinNormalTex(grain, S, 0.6)
    };
});

// Plan de travail de labo en résine vert sauge
const twinCounterSet = () => twinTexSet('counter', () => {
    const S = 256;
    const n = twinNoise(S, { cells: 32, octaves: 3, seed: 37 });
    const [r, g, b] = twinRgb('#8B9A90');
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const k = 0.96 + n[i] * 0.07;
            px[0] = r * k;
            px[1] = g * k;
            px[2] = b * k;
        }))
    };
});

// Pelouse d'automne avec feuilles mortes (la texture couvre 4 × 4 m)
const twinGrassSet = () => twinTexSet('grass', () => {
    const S = Twin.quality.tex;
    const n = twinNoise(S, { cells: 16, octaves: 5, seed: 51 });
    const m = twinNoise(S, { cells: 5, octaves: 3, seed: 52 });
    const leaves = twinNoise(S, { cells: 160, octaves: 1, seed: 53 });
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const k = 0.82 + n[i] * 0.3;
            let r = (112 + 38 * m[i]) * k;
            let g = (122 + 16 * m[i]) * k;
            let b = (70 + 6 * m[i]) * k;
            // Feuilles mortes éparses (petites taches ocre et rouille)
            if (leaves[i] > 0.82) {
                const t = Math.min(1, (leaves[i] - 0.82) * 9) * 0.75;
                const red = (x * 7 + y * 13) % 5 === 0;
                r += ((red ? 172 : 196) - r) * t;
                g += ((red ? 92 : 148) - g) * t;
                b += ((red ? 46 : 64) - b) * t;
            }
            px[0] = r;
            px[1] = g;
            px[2] = b;
        })),
        normalMap: twinNormalTex(n, S, 2.4)
    };
});

// Pavés autour du bâtiment (0,30 × 0,15 m à joints décalés ; la texture couvre 1,2 m)
const twinPaverSet = () => twinTexSet('pavers', () => {
    const S = Math.min(512, Twin.quality.tex);
    const cols = 4;
    const rows = 8;
    const cw = S / cols;
    const ch = S / rows;
    const joint = Math.max(1, S / 1.2 * 0.006);
    const rnd = twinRandom(61);
    const tint = Float32Array.from({ length: cols * rows }, () => 0.86 + rnd() * 0.18);
    const n = twinNoise(S, { cells: 24, octaves: 3, seed: 62 });
    const height = new Float32Array(S * S);
    const map = twinTex(twinPaint(S, (x, y, i, px) => {
        const ty = Math.floor(y / ch);
        const xx = (x + (ty % 2) * cw / 2) % S;
        const tx = Math.floor(xx / cw);
        const j = xx - tx * cw < joint || y - ty * ch < joint;
        height[i] = j ? 0 : 0.8 + n[i] * 0.2;
        const k = j ? 0.62 : tint[ty * cols + tx] * (0.92 + n[i] * 0.12);
        px[0] = 184 * k;
        px[1] = 176 * k;
        px[2] = 164 * k;
    }));
    return { map, normalMap: twinNormalTex(height, S, 1.8) };
});

// Béton clair de la façade
const twinFacadeSet = () => twinTexSet('facade', () => {
    const S = Math.min(512, Twin.quality.tex);
    const n = twinNoise(S, { cells: 12, octaves: 5, seed: 71 });
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const k = 0.93 + n[i] * 0.1;
            px[0] = 218 * k;
            px[1] = 213 * k;
            px[2] = 204 * k;
        })),
        normalMap: twinNormalTex(n, S, 1.2)
    };
});

// Feuillage : relief de feuilles sur les houppiers
const twinLeafSet = () => twinTexSet('leaves', () => {
    const S = Math.min(512, Twin.quality.tex);
    const n = twinNoise(S, { cells: 20, octaves: 3, seed: 81 });
    return { normalMap: twinNormalTex(n, S, 5) };
});

// Parois ajourées des caisses vertes (canal d'opacité : noir = trou)
const twinLatticeSet = () => twinTexSet('lattice', () => {
    const canvas = twinCanvas(256, 128);
    const g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#000000';
    for (let col = 0; col < 11; col++) {
        for (let row = 0; row < 3; row++) g.fillRect(16 + col * 21.4, 18 + row * 32, 13, 22);
    }
    return { alphaMap: twinTex(canvas, { srgb: false }) };
});

// Contenu des boîtes de la réserve, vu du dessus (fruits séchés, herbes, pétales, thé…)
const TWIN_CONTENT_PALETTES = {
    fruit: { bg: '#6B4A2E', items: ['#C9A06A', '#B8864F', '#D8B47E', '#9C6B3C'] },
    herbs: { bg: '#3F4F2A', items: ['#6E8B3D', '#8FA357', '#55702F', '#A3B86A'] },
    petals: { bg: '#4A1418', items: ['#8E1F2B', '#B0303A', '#6E1622', '#C2484E'] },
    flowers: { bg: '#6E5A2A', items: ['#E2C55A', '#F0DA82', '#C9A63A', '#FFF1B0'] },
    tea: { bg: '#2B1E14', items: ['#4A3322', '#5E4129', '#3A2818', '#6B4C30'] },
    caps: { bg: '#141414', items: ['#2E2E2E', '#232323', '#3A3A3A'] },
    generic: { bg: '#8C7A62', items: ['#A8957A', '#BCA98C', '#7D6B55'] }
};

const twinContentSet = (kind) => twinTexSet(`content:${kind}`, () => {
    const S = 256;
    const canvas = twinCanvas(S);
    const g = canvas.getContext('2d');
    const pal = TWIN_CONTENT_PALETTES[kind] || TWIN_CONTENT_PALETTES.generic;
    const rnd = twinRandom(kind.length * 97 + kind.charCodeAt(0));
    g.fillStyle = pal.bg;
    g.fillRect(0, 0, S, S);
    const count = kind === 'fruit' ? 260 : kind === 'caps' ? 90 : 900;
    for (let k = 0; k < count; k++) {
        const x = rnd() * S;
        const y = rnd() * S;
        g.fillStyle = pal.items[Math.floor(rnd() * pal.items.length)];
        g.beginPath();
        if (kind === 'fruit') {
            const r = 9 + rnd() * 10;
            g.ellipse(x, y, r, r * (0.55 + rnd() * 0.45), rnd() * Math.PI, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = 'rgba(86, 54, 26, 0.65)';
            g.lineWidth = 1.6;
            g.stroke();
            g.fillStyle = 'rgba(96, 62, 30, 0.45)';
            g.beginPath();
            g.arc(x, y, r * 0.2, 0, Math.PI * 2);
        } else if (kind === 'caps') {
            g.arc(x, y, 9 + rnd() * 2, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = 'rgba(255, 255, 255, 0.12)';
            g.lineWidth = 2;
            g.stroke();
            continue;
        } else {
            g.ellipse(x, y, 2 + rnd() * 5, 1.2 + rnd() * 3, rnd() * Math.PI, 0, Math.PI * 2);
        }
        g.fill();
    }
    return { map: twinTex(canvas) };
});

// Halo d'état posé au sol (anneau doux, remplace les anneaux pleins)
const twinHaloSet = () => twinTexSet('halo', () => {
    const S = 256;
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const r = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
            const fill = 0.22 * (1 - twinClamp(r / 0.95, 0, 1));
            const ring = 0.85 * Math.exp(-(((r - 0.8) / 0.1) ** 2));
            px[0] = px[1] = px[2] = 255;
            px[3] = r >= 1 ? 0 : twinClamp(fill + ring, 0, 1) * 255;
        }))
    };
});

// Volute de vapeur (sprite doux)
const twinSteamSet = () => twinTexSet('steam', () => {
    const S = 64;
    const n = twinNoise(S, { cells: 4, octaves: 3, seed: 91 });
    return {
        map: twinTex(twinPaint(S, (x, y, i, px) => {
            const r = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
            px[0] = px[1] = px[2] = 255;
            px[3] = twinClamp((1 - r) * 1.4, 0, 1) ** 1.6 * (0.55 + n[i] * 0.45) * 255;
        }))
    };
});

// Ciel (équirectangulaire : dégradé zénith → horizon → sol lointain)
const TWIN_SKY = { zenith: '#7FA9D8', mid: '#B9D0E6', horizon: '#E4EAEE', ground: '#CFD1CB' };
const twinSkyTexture = () => {
    const { THREE } = Twin.lib;
    const canvas = twinCanvas(4, 256);
    const g = canvas.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, TWIN_SKY.zenith);
    grad.addColorStop(0.36, TWIN_SKY.mid);
    grad.addColorStop(0.495, TWIN_SKY.horizon);
    grad.addColorStop(0.52, TWIN_SKY.ground);
    grad.addColorStop(1, '#BFC2BB');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const tex = twinTex(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
};

// --- Textures dessinées (plaques, enseignes, étiquettes) ---
const twinCanvasMaterial = (key, w, h, draw, opts = {}) => twinMat(`tex:${key}`, () => {
    const { THREE } = Twin.lib;
    const canvas = twinCanvas(w, h);
    draw(canvas.getContext('2d'), w, h);
    const map = twinTex(canvas, { repeat: opts.repeat });
    map.wrapS = map.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    return new THREE.MeshStandardMaterial({ map, roughness: opts.roughness ?? 0.6, metalness: 0, ...opts.extra });
});

const twinPlateMaterial = (key, title, sub, accent) => twinCanvasMaterial(`plate:${key}`, 256, 128, (g, w, h) => {
    g.fillStyle = '#F6F5F0';
    g.fillRect(0, 0, w, h);
    g.fillStyle = accent;
    g.fillRect(0, 0, w, 16);
    g.fillStyle = '#2A2A2A';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 46px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(title, w / 2, sub ? 56 : 70);
    if (sub) {
        g.fillStyle = '#6B6B6B';
        g.font = '500 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        g.fillText(sub, w / 2, 100);
    }
});

const twinSignMaterial = (key, bg, fg, title, sub) => twinCanvasMaterial(`sign:${key}`, 1024, 256, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 132px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(title, w / 2, sub ? 104 : 128);
    if (sub) {
        g.font = '500 46px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        g.fillText(sub, w / 2, 200);
    }
});

// Étiquette de bouteille ThéCol (bandeau à la couleur de l'arôme), face avant au centre de la texture
const twinBottleLabelMaterial = (arome, color) => twinCanvasMaterial(`bottle:${normalizeName(arome)}:${color}`, 512, 128, (g, w, h) => {
    g.fillStyle = '#F3EEE2';
    g.fillRect(0, 0, w, h);
    g.fillStyle = color;
    g.fillRect(0, 0, w, 20);
    g.fillRect(0, h - 20, w, 20);
    g.fillStyle = '#2B2B2B';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 42px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText('ThéCol', w / 2, 56);
    g.font = '500 22px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(String(arome).slice(0, 22), w / 2, 88);
}, { roughness: 0.55 });

// Fiche de casier (arôme · format) et bon de livraison posé sur les caisses
const twinTagMaterial = (key, title, sub, color) => twinCanvasMaterial(`tag:${key}`, 256, 160, (g, w, h) => {
    g.fillStyle = '#FBFAF6';
    g.fillRect(0, 0, w, h);
    g.fillStyle = color;
    g.fillRect(0, 0, 22, h);
    g.fillStyle = '#262626';
    g.textBaseline = 'middle';
    g.font = '700 34px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(String(title).slice(0, 13), 36, 52);
    g.fillStyle = '#5E5E5E';
    g.font = '500 28px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(String(sub).slice(0, 15), 36, 108);
}, { roughness: 0.7 });

const twinSheetMaterial = (key, numero, client, stripe) => twinCanvasMaterial(`sheet:${key}`, 256, 362, (g, w, h) => {
    g.fillStyle = '#FDFDFB';
    g.fillRect(0, 0, w, h);
    g.fillStyle = stripe;
    g.fillRect(0, 0, w, 14);
    g.fillStyle = '#5D7B3E';
    g.font = '700 26px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.textBaseline = 'top';
    g.fillText('ThéCol', 18, 26);
    g.fillStyle = '#262626';
    g.font = '700 21px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText('BON DE LIVRAISON', 18, 66);
    g.font = '700 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillText(`#${numero}`, 18, 98);
    g.font = '500 20px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    g.fillStyle = '#4A4A4A';
    g.fillText(String(client).slice(0, 20), 18, 140);
    g.fillStyle = '#C9C6BE';
    for (let k = 0; k < 7; k++) g.fillRect(18, 186 + k * 22, w - 36 - (k % 3) * 30, 6);
    g.strokeStyle = '#B5B1A8';
    g.lineWidth = 2;
    g.strokeRect(18, 344 - 26, 90, 18);
}, { roughness: 0.85 });

// Échelle réelle : 1 unité = 1 mètre. Plan de l'étage (intérieur des façades) : labo, laverie et stock
// côté fenêtres, couloir central, réserve avec chambre froide, vestiaire-bureau et expédition.
const TWIN_PLAN = {
    x0: -12, x1: 12, z0: -8, z1: 8,
    wall: 0.25, part: 0.12,
    height: 2.9, cut: 1.1, head: 2.45,
    north: -1.06, south: 1.46, west: -1.76, east: 1.76, cold: -8.0,
    plinth: 3.6
};
// Postes du labo : cuves 25 L puis plaques à induction sur le plan de travail sous les fenêtres
const TWIN_LAB = {
    benchZ: -7.65, benchH: 0.92,
    cuve: (i) => [-11.35 + i * 0.6, -7.62],
    plate: (i) => [-11.35 + Math.min(6, CONSTANTS.ATELIER_CUVES) * 0.6 + 0.2 + i * 0.62, -7.66],
    island: [-7.0, -4.3]
};
// Cuve 25 L (cuiseur électrique inox à robinet, Ø 38 cm), casseroles 9 L / 4 L
const TWIN_CUVE = { R: 0.19 };
const TWIN_POTS = { 9: { r: 0.14, h: 0.22 }, 4: { r: 0.11, h: 0.15 } };
// Bouteilles (hauteur, diamètre) selon la contenance ; caisse IFCO = 60 × 40 cm
const twinBottleSpec = (cl) => (cl <= 30 ? { h: 0.2, d: 0.056 } : cl <= 60 ? { h: 0.25, d: 0.068 } : { h: 0.31, d: 0.085 });
// Profil de la bouteille (rayon 1 = corps, hauteur 1) : épaule longue et col large, comme les bouteilles de l'atelier
const TWIN_BOTTLE_PROFILE = [[0, 0], [0.84, 0], [0.96, 0.012], [1, 0.045], [1, 0.52], [0.985, 0.585], [0.94, 0.645], [0.86, 0.705], [0.76, 0.76], [0.67, 0.81], [0.61, 0.855], [0.585, 0.895], [0.585, 0.93], [0.63, 0.935], [0.63, 0.975], [0.6, 0.985], [0, 0.985]];
const TWIN_LIQUID_PROFILE = [[0, 0.02], [0.9, 0.02], [0.935, 0.05], [0.935, 0.52], [0.92, 0.585], [0.875, 0.645], [0.8, 0.705], [0.7, 0.76], [0.6, 0.81], [0.53, 0.85], [0, 0.85]];

// Postes de travail occupés par les employés présents (ordre de remplissage)
const TWIN_STATIONS = [
    { x: -10.45, z: -6.85, ry: Math.PI },
    { x: -8.45, z: -6.85, ry: Math.PI },
    { x: -7.6, z: -3.1, ry: Math.PI },
    { x: 3.0, z: -4.2, ry: Math.PI / 2 },
    { x: 6.55, z: 1.95, ry: 0 },
    { x: -5.4, z: 2.65, ry: Math.PI }
];

const twinGeometries = () => {
    const { THREE } = Twin.lib;
    const seg = Twin.quality.segments;
    return {
        box: twinGeo('box', () => new THREE.BoxGeometry(1, 1, 1)),
        cyl: twinGeo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, seg + 4)),
        cylLow: twinGeo('cylLow', () => new THREE.CylinderGeometry(1, 1, 1, 10)),
        band: twinGeo('band', () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, true, Math.PI, Math.PI * 2)),
        trunk: twinGeo('trunk', () => new THREE.CylinderGeometry(0.55, 1, 1, 9)),
        sphere: twinGeo('sphere', () => new THREE.SphereGeometry(1, seg, Math.round(seg * 0.6))),
        dome: twinGeo('dome', () => new THREE.SphereGeometry(1, seg, Math.round(seg * 0.35), 0, Math.PI * 2, 0, Math.PI / 2)),
        cone: twinGeo('cone', () => new THREE.ConeGeometry(1, 1, 24)),
        ring: twinGeo('ring', () => new THREE.RingGeometry(0.86, 1, 56)),
        plane: twinGeo('plane', () => new THREE.PlaneGeometry(1, 1)),
        capsule: twinGeo('capsule', () => new THREE.CapsuleGeometry(0.5, 1, 6, Math.max(10, seg - 4))),
        torus: twinGeo('torus', () => new THREE.TorusGeometry(1, 0.06, 8, 48)),
        crown: twinGeo('crown', () => new THREE.IcosahedronGeometry(1, Twin.quality.level === 'high' ? 2 : 1)),
        bowl: twinGeo('bowl', () => twinLathe([[0, 0], [0.42, 0.015], [0.72, 0.1], [0.9, 0.28], [0.98, 0.5], [1.02, 0.56]], seg)),
        funnel: twinGeo('funnel', () => twinLathe([[0.07, 0], [0.07, 0.3], [0.16, 0.42], [1, 0.95], [1.03, 1]], seg)),
        bottle: twinGeo('bottle', () => twinLathe(TWIN_BOTTLE_PROFILE, Math.max(10, seg - 4))),
        liquid: twinGeo('liquid', () => twinLathe(TWIN_LIQUID_PROFILE, Math.max(10, seg - 4))),
        // Cuve 25 L : paroi extérieure, rebord roulé, paroi intérieure et fond (visibles couvercle ouvert)
        cuve: twinGeo('cuve', () => twinLathe([[0, 0.03], [0.17, 0.03], [0.181, 0.04], [0.188, 0.06], [0.19, 0.09], [0.19, 0.4], [0.196, 0.404], [0.2, 0.413], [0.197, 0.421], [0.188, 0.423], [0.183, 0.41], [0.183, 0.1], [0, 0.1]], seg + 8)),
        cuveLid: twinGeo('cuveLid', () => twinLathe([[0, 0.064], [0.05, 0.06], [0.11, 0.048], [0.165, 0.026], [0.199, 0.01], [0.201, 0], [0.19, 0.004], [0, 0.004]], seg + 8)),
        pot: twinGeo('pot', () => twinLathe([[0, 0], [0.96, 0], [1, 0.04], [1, 0.97], [1.05, 1], [1.05, 1.03], [0.97, 1.03], [0.97, 0.06], [0, 0.06]], seg + 4)),
        // Blouse de labo (buste, épaules, basques) ; aplatie en profondeur à l'usage
        coat: twinGeo('coat', () => twinLathe([[0, 0.7], [0.205, 0.7], [0.2, 0.84], [0.188, 0.97], [0.174, 1.06], [0.182, 1.18], [0.194, 1.3], [0.192, 1.38], [0.17, 1.445], [0.12, 1.49], [0.072, 1.515], [0, 1.515]], Math.max(12, seg)))
    };
};

const twinMaterials = () => {
    const p = Twin.palette;
    const { THREE } = Twin.lib;
    const lino = twinLinoSet('light', '#C2BAAD', 3);
    const linoGrey = twinLinoSet('grey', '#9C968F', 4);
    const mosaic = twinMosaicSet();
    const faience = twinFaienceSet();
    const brushed = twinBrushedSet();
    const halo = twinHaloSet();
    const env = { envMap: Twin.envTarget?.texture || null };
    const glassy = { transparent: true, depthWrite: false, roughness: 0.04, metalness: 0, ...env };
    return {
        // Sols et extérieur (textures plaquées en coordonnées monde)
        floorLab: twinSurf('floorLab', { ...lino, roughness: 0.55 }, 0.5),
        floorGrey: twinSurf('floorGrey', { ...linoGrey, roughness: 0.6 }, 0.5),
        floorMosaic: twinSurf('floorMosaic', { ...mosaic, roughness: 1 }, 2),
        grass: twinSurf('grass', { ...twinGrassSet(), roughness: 0.95 }, 0.25),
        pavers: twinSurf('pavers', { ...twinPaverSet(), roughness: 0.85 }, 1 / 1.2),
        facade: twinSurf('facade', { ...twinFacadeSet(), roughness: 0.9 }, 0.5, 0.012),
        slab: twinStd('slab', '#ECE9E3', { roughness: 0.7 }),
        // Murs et menuiseries
        panel: twinSurf('panel', { ...twinPanelSet(), roughness: 0.78 }, 1 / 1.2),
        faience: twinSurf('faience', { ...faience, roughness: 1 }, 1 / 0.6),
        plaster: twinSurf('plaster', { color: '#EFE9DF', ...twinPlasterSet(), roughness: 0.95 }, 1),
        coldPanel: twinStd('coldPanel', '#F0F0EC', { roughness: 0.4 }),
        cap: twinStd('cap', '#35312D', { roughness: 0.92 }),
        skirting: twinStd('skirting', '#6A665F', { roughness: 0.55 }),
        sill: twinStd('sill', '#E7E4DD', { roughness: 0.45 }),
        frame: twinStd('frame', '#E9E8E3', { roughness: 0.5, metalness: 0.1 }),
        bronze: twinStd('bronze', '#4E3B2B', { roughness: 0.36, metalness: 0.65, ...env }),
        windowGlass: twinStd('windowGlass', '#D3E2EA', { ...glassy, opacity: 0.16, envMapIntensity: 1.6 }),
        darkGlass: twinStd('darkGlass', '#2F3A42', { roughness: 0.08, metalness: 0.3, envMapIntensity: 1.2, ...env }),
        wood: twinSurf('wood', { ...twinWoodSet(), roughness: 0.5 }, 0.8, 0.005),
        doorGrey: twinStd('doorGrey', '#7A7E82', { roughness: 0.45, metalness: 0.15 }),
        // Mobilier de labo (meubles blancs, lisses vert-de-gris, clips rouges, plans en résine sauge)
        labWhite: twinStd('labWhite', '#E8E5DE', { roughness: 0.42 }),
        labRail: twinStd('labRail', '#7B8B83', { roughness: 0.38, metalness: 0.25 }),
        labRed: twinStd('labRed', '#C0362E', { roughness: 0.45 }),
        labPlinth: twinStd('labPlinth', '#56625C', { roughness: 0.7 }),
        counter: twinSurf('counter', { ...twinCounterSet(), roughness: 0.3 }, 1, 0.006),
        sinkInner: twinStd('sinkInner', '#66756C', { roughness: 0.35 }),
        faucet: twinStd('faucet', '#E6E3DD', { roughness: 0.25 }),
        faucetGreen: twinStd('faucetGreen', '#3E8A58', { roughness: 0.35 }),
        kitchenWhite: twinStd('kitchenWhite', '#F1F0EC', { roughness: 0.35 }),
        // Métaux
        steel: twinStd('steel', '#D3D8DB', { metalness: 0.9, roughness: 1, envMapIntensity: 1.1, ...env, ...brushed }),
        steelShell: twinMat('steelShell', () => new THREE.MeshStandardMaterial({ color: '#D6DBDE', metalness: 0.92, roughness: 1, envMapIntensity: 1.1, ...env, ...brushed, side: THREE.DoubleSide })),
        steelDark: twinStd('steelDark', '#6E7880', { metalness: 0.6, roughness: 0.42, envMapIntensity: 1.1, ...env }),
        chrome: twinStd('chrome', '#EDF1F3', { metalness: 1, roughness: 0.08, envMapIntensity: 1.3, ...env }),
        alu: twinStd('alu', '#C2C7CB', { metalness: 0.8, roughness: 0.3, envMapIntensity: 1.15, ...env }),
        mesh: twinStd('mesh', '#A2A9AE', { metalness: 0.85, roughness: 0.5, envMapIntensity: 1.1, ...env }),
        // Plastiques, caoutchouc
        rubber: twinStd('rubber', '#202427', { roughness: 0.92 }),
        plastic: twinStd('plastic', '#25292D', { roughness: 0.45 }),
        plasticLight: twinStd('plasticLight', '#3A3F45', { roughness: 0.4 }),
        whitePlastic: twinStd('whitePlastic', '#ECEBE6', { roughness: 0.4 }),
        crateBlack: twinStd('crateBlack', '#1E2022', { roughness: 0.62 }),
        crateGreen: twinMat('crateGreen', () => new THREE.MeshStandardMaterial({ color: '#2F9A4B', roughness: 0.55, alphaMap: twinLatticeSet().alphaMap, alphaTest: 0.5, side: THREE.DoubleSide })),
        crateGreenSolid: twinStd('crateGreenSolid', '#2F9A4B', { roughness: 0.55 }),
        dolly: twinStd('dolly', '#2357A8', { roughness: 0.5 }),
        boxPlastic: twinStd('boxPlastic', '#F4F8F8', { ...glassy, opacity: 0.24, roughness: 0.12, envMapIntensity: 1.3 }),
        boxLid: twinStd('boxLid', '#8DA2B5', { roughness: 0.4 }),
        boxClip: twinStd('boxClip', '#5E7891', { roughness: 0.4 }),
        film: twinStd('film', '#F2F6F7', { ...glassy, opacity: 0.2, roughness: 0.2, envMapIntensity: 1.2 }),
        // Verre et thé
        bottleGlass: twinStd('bottleGlass', '#EEF5F3', { ...glassy, opacity: 0.22, envMapIntensity: 2 }),
        liquid: twinStd('liquid', '#FFFFFF', { roughness: 0.1, ...env }),
        capBlack: twinStd('capBlack', '#171717', { roughness: 0.35, metalness: 0.5, ...env }),
        jarGlass: twinStd('jarGlass', '#EAF4F2', { ...glassy, opacity: 0.25 }),
        // Papier, carton
        kraft: twinStd('kraft', '#C4A27A', { roughness: 0.9 }),
        kraftTape: twinStd('kraftTape', '#A9844F', { roughness: 0.6 }),
        sackPaper: twinMat('sackPaper', () => Object.assign(new THREE.MeshStandardMaterial({ color: '#C9A77C', roughness: 0.95 }), { userData: { bevel: 0.05 } })),
        board: twinStd('board', '#7B5A3D', { roughness: 0.8 }),
        pallet: twinStd('pallet', '#C8A97E', { roughness: 0.88 }),
        palletCore: twinStd('palletCore', '#A3B4B2', { roughness: 0.3 }),
        waterPlastic: twinStd('waterPlastic', '#D3E4F0', { roughness: 0.3 }),
        label: twinStd('label', '#F6F5F0', { roughness: 0.7 }),
        tint: twinStd('tint', '#FFFFFF', { roughness: 0.72 }),
        // Personnes (mannequins en tenue d'hygiène)
        skin: twinStd('skin', '#D9C2AA', { roughness: 0.72 }),
        coat: twinStd('coat', '#F4F3EF', { roughness: 0.85 }),
        trousers: twinStd('trousers', '#E4E4DF', { roughness: 0.85 }),
        shoes: twinStd('shoes', '#262626', { roughness: 0.6 }),
        gloves: twinStd('gloves', '#5277D3', { roughness: 0.5 }),
        hairnet: twinStd('hairnet', '#F8F8F6', { roughness: 0.95 }),
        fabric: twinStd('fabric', '#FFFFFF', { roughness: 0.8 }),
        // Végétation
        bark: twinStd('bark', '#5A4636', { roughness: 0.95 }),
        leaves: twinStd('leaves', '#FFFFFF', { roughness: 0.85, ...twinLeafSet() }),
        // Divers
        dark: twinStd('dark', '#2F3438', { roughness: 0.7 }),
        glassTop: twinStd('glassTop', '#0F1113', { roughness: 0.06, metalness: 0.35 }),
        inductionOff: twinStd('inductionOff', '#4A4F55', { roughness: 0.3 }),
        inductionOn: twinStd('inductionOn', '#FF7A1A', { emissive: '#FF5A00', emissiveIntensity: 0.9, roughness: 0.3 }),
        ledOn: twinStd('ledOn', '#5CE07A', { emissive: '#5CE07A', emissiveIntensity: 1.2 }),
        ledOrange: twinStd('ledOrange', '#FFB347', { emissive: '#FF9A1F', emissiveIntensity: 1.1 }),
        ledOff: twinStd('ledOff', '#555B60', { roughness: 0.5 }),
        valveRed: twinStd('valveRed', '#C7342B', { roughness: 0.5 }),
        cee: twinStd('cee', '#D23B2E', { roughness: 0.45 }),
        ceeBlue: twinStd('ceeBlue', '#2D5FB0', { roughness: 0.45 }),
        white: twinStd('white', '#F7F7F2', { roughness: 0.6 }),
        whiteDark: twinStd('whiteDark', '#E3E4DE', { roughness: 0.65 }),
        brand: twinStd('brand', p.primary, { roughness: 0.55 }),
        screen: twinStd('screen', p.primaryLight, { emissive: p.primaryLight, emissiveIntensity: 0.9 }),
        extinguisher: twinStd('extinguisher', '#C7342B', { roughness: 0.4, metalness: 0.2 }),
        hoseBeige: twinStd('hoseBeige', '#E2D6BF', { roughness: 0.7 }),
        mat: twinStd('mat', '#1C1D1F', { roughness: 0.95 }),
        hazard: twinStd('hazard', '#E9B825', { roughness: 0.6 }),
        // Indicateurs intégrés au décor : halos au sol, gyrophares, emplacement vide hachuré
        ringDanger: twinBasic('haloDanger', p.danger, { map: halo.map, opacity: 0.9 }),
        ringWarning: twinBasic('haloWarning', p.warning, { map: halo.map, opacity: 0.9 }),
        ringWarningSoft: twinBasic('haloWarningSoft', p.warning, { map: halo.map, opacity: 0.5 }),
        ringSuccess: twinBasic('haloSuccess', p.success, { map: halo.map, opacity: 0.6 }),
        ringPlanned: twinBasic('haloPlanned', p.info, { map: halo.map, opacity: 0.6 }),
        beaconDanger: twinStd('beaconDanger', p.danger, { emissive: p.danger, emissiveIntensity: 0.8, transparent: true, opacity: 0.88, roughness: 0.2 }),
        beaconWarning: twinStd('beaconWarning', p.warning, { emissive: p.warning, emissiveIntensity: 0.8, transparent: true, opacity: 0.88, roughness: 0.2 }),
        proxy: twinMat('proxy', () => new THREE.MeshBasicMaterial())
    };
};

// Teinte des liquides : couleur de l'arôme fondue dans un ambré de thé infusé
const twinTeaColor = (hex) => {
    const [r, g, b] = twinRgb(hex);
    const mix = (c, t) => Math.round(c * 0.58 + t * 0.42);
    return `#${[mix(r, 196), mix(g, 112), mix(b, 38)].map(v => Math.min(255, v).toString(16).padStart(2, '0')).join('')}`;
};

const twinColorMats = (color) => ({
    liquid: twinStd('liquidTea', twinShade(twinTeaColor(color), 0.72), { roughness: 0.06, envMap: Twin.envTarget?.texture || null, envMapIntensity: 1.2 })
});

const TWIN_STATE_COLORS = { critical: '#D9776C', empty: '#D9776C', low: '#E3B85A', ok: '#8DB86A', unknown: '#B9BDB5' };

const twinShade = (hex, factor) => {
    let h = safeColor(hex).slice(1);
    if (h.length < 6) h = h.slice(0, 3).split('').map(c => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    const ch = (shift) => {
        const v = (n >> shift) & 255;
        const out = factor <= 1 ? v * factor : v + (255 - v) * (factor - 1);
        return Math.round(Math.min(255, out)).toString(16).padStart(2, '0');
    };
    return `#${ch(16)}${ch(8)}${ch(0)}`;
};

// --- Assemblage instancié : un InstancedMesh par couple géométrie × matériau ---
const twinBatch = () => new Map();

const twinBatchFlush = (batch, parent) => {
    const { THREE } = Twin.lib;
    const color = new THREE.Color();
    batch.forEach(e => {
        const mesh = new THREE.InstancedMesh(e.geo, e.mat, e.matrices.length);
        e.matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        if (e.colors.some(Boolean)) e.colors.forEach((c, i) => mesh.setColorAt(i, color.set(c || '#ffffff')));
        mesh.castShadow = e.cast;
        mesh.receiveShadow = e.receive;
        // Verre, films et halos n'entrent pas dans l'occlusion ambiante (sinon voile sombre sur les vitres)
        if (e.mat.transparent) mesh.userData.twinNoAO = true;
        // Halos au sol dessinés avant les autres transparents (sinon ils repassent par-dessus le verre et les films)
        if (e.mat.polygonOffset) mesh.renderOrder = -1;
        mesh.computeBoundingSphere();
        parent.add(mesh);
    });
    batch.clear();
};

// Repère local (position + rotation Y) : part() alimente le lot instancié,
// mesh() crée un objet individuel (animé), point() convertit en coordonnées monde.
// Les boîtes reçoivent automatiquement la variante « arêtes adoucies » de leur matériau.
const twinBuilder = (batch, parent, x, z, rotY = 0, y = 0) => {
    const { THREE } = Twin.lib;
    const origin = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
    const dummy = Twin.dummy;
    const boxed = (geo, mat) => (geo === Twin.geo.box ? twinBevelMat(mat) : mat);
    const matrix = (p, s, o = {}) => {
        dummy.position.set(p[0], p[1], p[2]);
        dummy.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
        dummy.scale.set(s[0], s[1], s[2]);
        dummy.updateMatrix();
        return new THREE.Matrix4().multiplyMatrices(origin, dummy.matrix);
    };
    return {
        matrix,
        part(geo, mat, p, s, o = {}) {
            const m = boxed(geo, mat);
            const key = `${geo.uuid}|${m.uuid}`;
            let e = batch.get(key);
            if (!e) {
                e = { geo, mat: m, matrices: [], colors: [], cast: o.cast !== false && !mat.transparent, receive: o.receive !== false && !mat.transparent };
                batch.set(key, e);
            }
            e.matrices.push(matrix(p, s, o));
            e.colors.push(o.color || null);
        },
        mesh(geo, mat, p, s, o = {}) {
            const mesh = twinMesh(geo, boxed(geo, mat), { cast: o.cast !== false && !mat.transparent, receive: !!o.receive });
            matrix(p, s, o).decompose(mesh.position, mesh.quaternion, mesh.scale);
            if (o.renderOrder) mesh.renderOrder = o.renderOrder;
            if (mat.transparent) mesh.userData.twinNoAO = true;
            parent.add(mesh);
            return mesh;
        },
        point(p) {
            return new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(origin);
        }
    };
};

const twinFlat = (b, geo, mat, x, y, z, w, d, o = {}) =>
    b.part(geo, mat, [x, y, z], [w, d, 1], { rx: -Math.PI / 2, cast: false, receive: false, ...o });

// --- Monde : ciel, reflets, lumière, post-traitement (reconstruit à chaque changement de qualité) ---
// Carte d'environnement « atelier » : pièce claire, réglettes LED au plafond, baies vitrées
const twinEnvironmentMap = () => {
    const { THREE } = Twin.lib;
    const scene = new THREE.Scene();
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mats = [];
    const add = (color, intensity, p, s, side = THREE.FrontSide) => {
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side });
        mats.push(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(p[0], p[1], p[2]);
        mesh.scale.set(s[0], s[1], s[2]);
        scene.add(mesh);
    };
    add('#CFCBC3', 1, [0, 1.4, 0], [26, 5.8, 18], THREE.BackSide);
    add('#7E7973', 1, [0, -1.48, 0], [26, 0.04, 18]);
    add('#5F5B56', 1, [0, -1.05, 0], [25.6, 0.85, 17.6], THREE.BackSide);
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 3; j++) add('#FFFFFF', 9, [-9 + i * 6, 4.25, -5 + j * 5], [3.4, 0.05, 0.32]);
    }
    add('#E6F0F9', 5, [0, 0.9, -8.95], [20, 1.6, 0.05]);
    add('#FFF2DE', 3, [-12.95, 0.9, 1], [0.05, 1.6, 9]);
    add('#E9EEF2', 2.5, [0, 0.9, 8.95], [16, 1.4, 0.05]);
    add('#4A4744', 1, [12.95, 0.4, 0], [0.05, 2.6, 10]);
    const pmrem = new THREE.PMREMGenerator(Twin.renderer);
    const target = pmrem.fromScene(scene, 0.035);
    pmrem.dispose();
    geo.dispose();
    mats.forEach(m => m.dispose());
    return target;
};

// Cadre l'ombre portée du soleil sur le bâtiment (projection orthographique ajustée)
const twinFitShadow = (light, boxes, penumbra) => {
    const { THREE } = Twin.lib;
    const cam = light.shadow.camera;
    cam.position.copy(light.position);
    cam.lookAt(light.target.position);
    cam.updateMatrixWorld();
    const v = new THREE.Vector3();
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
    const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    boxes.forEach(([min, max]) => {
        for (let i = 0; i < 8; i++) {
            v.set(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]).applyMatrix4(cam.matrixWorldInverse);
            lo.min(v);
            hi.max(v);
        }
    });
    Object.assign(cam, { left: lo.x - 0.4, right: hi.x + 0.4, bottom: lo.y - 0.4, top: hi.y + 0.4, near: Math.max(0.5, -hi.z - 1), far: -lo.z + 1 });
    cam.updateProjectionMatrix();
    light.shadow.radius = twinClamp(penumbra / ((hi.x - lo.x + 0.8) / light.shadow.mapSize.x), 1, 5);
};

// Lumière « jour + plafonniers » : zénithale douce depuis l'avant-gauche, appoint froid côté fenêtres
const twinLights = (scene) => {
    const { THREE } = Twin.lib;
    const q = Twin.quality;
    const hemi = new THREE.HemisphereLight(0xf2f5fb, 0xb9ad9b, 0.8);
    const key = new THREE.DirectionalLight(0xfff3e4, 2.75);
    key.position.set(-9, 19, 11);
    key.target.position.set(0, 0, -0.5);
    key.castShadow = true;
    key.shadow.mapSize.set(q.shadow, q.shadow);
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.02;
    // Le cadre englobe le bâtiment et chaque arbre avec son ombre au sol : un arbre à cheval sur le bord
    // du cadre projetait une ombre tranchée net, visible dès qu'on recule
    const ground = -TWIN_PLAN.plinth;
    const drop = key.position.y - key.target.position.y;
    const trees = TWIN_TREES.flatMap(([x, z, s]) => {
        const r = 3.2 * s;
        const top = ground + 9.4 * s;
        const dx = (key.target.position.x - key.position.x) * (top - ground) / drop;
        const dz = (key.target.position.z - key.position.z) * (top - ground) / drop;
        return [[[x - r, ground, z - r], [x + r, top, z + r]], [[x - r + dx, ground, z - r + dz], [x + r + dx, ground, z + r + dz]]];
    });
    twinFitShadow(key, [[[-15.5, -3.7, -10.8], [15.5, 3.1, 10.8]], ...trees], 0.022);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.45);
    fill.position.set(14, 9, -12);
    scene.add(hemi, key, key.target, fill);
};

const twinShadowsDirty = () => {
    if (Twin.renderer) Twin.renderer.shadowMap.needsUpdate = true;
};

// Post-traitement : occlusion ambiante (GTAO) puis sortie (tonemapping, sRGB). Économie : rendu direct.
let TwinAOPass = null;
const twinSetupComposer = () => {
    const { THREE, EffectComposer, RenderPass, GTAOPass, OutputPass } = Twin.lib;
    const q = Twin.quality;
    if (!q.ao) return;
    if (!TwinAOPass) {
        TwinAOPass = class extends GTAOPass {
            setSize(width, height) {
                const k = this.twinScale || 1;
                super.setSize(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
            }

            // Verre, halos, marqueurs et vapeur n'entrent pas dans le calcul d'occlusion
            _overrideVisibility() {
                super._overrideVisibility();
                const cache = this._visibilityCache;
                this.scene.traverse(o => {
                    if (o.visible && o.userData.twinNoAO) {
                        o.visible = false;
                        cache.push(o);
                    }
                });
            }
        };
    }
    const size = Twin.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(Twin.renderer, target);
    composer.addPass(new RenderPass(Twin.scene, Twin.camera));
    const ao = new TwinAOPass(Twin.scene, Twin.camera, size.x, size.y);
    ao.twinScale = q.ao;
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 1;
    ao.updateGtaoMaterial({ radius: 0.36, distanceExponent: 1.2, thickness: 0.6, scale: 1.7, samples: q.level === 'high' ? 16 : 12, distanceFallOff: 1, screenSpaceRadius: false });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1.4, rings: 2, samples: 16 });
    composer.addPass(ao);
    const output = new OutputPass();
    composer.addPass(output);
    Object.assign(Twin, { composer, aoPass: ao, outputPass: output });
};

const twinRender = () => {
    if (Twin.composer) Twin.composer.render();
    else Twin.renderer.render(Twin.scene, Twin.camera);
};

const twinBuildWorld = () => {
    const { THREE } = Twin.lib;
    const level = twinResolveQuality();
    Twin.quality = { setting: twinQualitySetting(), level, ...TWIN_QUALITY_LEVELS[level] };
    Twin.renderer.setPixelRatio(twinPixelRatio());
    const scene = new THREE.Scene();
    Twin.scene = scene;
    scene.background = twinSkyTexture();
    scene.fog = new THREE.Fog(TWIN_SKY.horizon, 60, 170);
    Twin.envTarget = twinEnvironmentMap();
    scene.environment = Twin.envTarget.texture;
    scene.environmentIntensity = 0.62;
    twinLights(scene);
    Twin.dynamic = new THREE.Group();
    Twin.markers = new THREE.Group();
    Twin.markers.userData.twinNoAO = true;
    scene.add(Twin.dynamic, Twin.markers);
    Twin.cutaways = [];
    twinBuildEnvironment();
    twinBuildMarkers();
    twinSetupComposer();
    twinShadowsDirty();
};

const twinDisposeWorld = () => {
    if (!Twin.scene) return;
    Twin.scene.traverse(o => {
        if (o.isInstancedMesh) o.dispose();
        if (o.isLight && o.shadow?.map) o.shadow.dispose();
        if (o.isMesh || o.isPoints || o.isLine) {
            o.geometry?.dispose();
            (Array.isArray(o.material) ? o.material : [o.material]).forEach(mat => mat?.dispose());
        }
    });
    Object.values(Twin.geo).forEach(g => g.dispose());
    Object.values(Twin.mats).forEach(mat => mat.dispose());
    Twin.variants.forEach(mat => mat.dispose());
    Twin.textures.forEach(t => t.dispose());
    Twin.envTarget?.dispose();
    Twin.composer?.dispose();
    Twin.aoPass?.dispose();
    Twin.outputPass?.dispose();
    Twin.proxies?.clear();
    Object.assign(Twin, {
        scene: null, dynamic: null, markers: null, composer: null, aoPass: null, outputPass: null, envTarget: null,
        geo: {}, mats: {}, variants: new Map(), textures: [], texSets: {},
        steam: [], cutaways: [], flashes: [], fills: [], pulseMats: []
    });
};

// Changement de qualité : on garde le moteur (contexte WebGL, caméra, commandes) et on reconstruit le monde
const twinApplyQuality = () => {
    if (!Twin.renderer || !Twin.lib) return;
    const pos = Twin.camera.position.clone();
    const target = Twin.controls.target.clone();
    twinDisposeWorld();
    twinBuildWorld();
    twinSyncLiteClass();
    Object.assign(Twin.perf, { smooth: false, time: 0, frames: 0, slow: 0 });
    twinResize();
    if (Twin.model && Twin.container) {
        twinBuildDynamic(Twin.model);
        twinBuildLabels(Twin.model);
        twinPositionMarkers();
    }
    Twin.camera.position.copy(pos);
    Twin.controls.target.copy(target);
    Twin.controls.update();
    twinRenderQualityMenu();
    twinWarmUp();
};

const twinInitEngine = () => {
    const { THREE, OrbitControls } = Twin.lib;
    Twin.palette = {
        primary: twinCssColor('--primary', '#5D7B3E'),
        primaryLight: twinCssColor('--primary-light', '#8BA66B'),
        danger: twinCssColor('--danger', '#C0392B'),
        warning: twinCssColor('--warning', '#C8960A'),
        success: twinCssColor('--success', '#5C8A3C'),
        info: twinCssColor('--info', '#2E72B8'),
        bg: twinCssColor('--bg', '#F5F5F0'),
        zones: Object.fromEntries(TWIN_ZONES.map(z => [z.id, twinCssColor(z.token, '#5D7B3E')]))
    };
    const compact = window.matchMedia?.('(max-width: 768px)').matches;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Ombres statiques : recalculées seulement quand la scène change (pas à chaque mouvement de caméra)
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.domElement.className = 'twin-gl';
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.setAttribute('aria-label', "Vue 3D de l'atelier ThéCol. Utilisez la liste des objets pour une navigation au clavier.");

    const camera = new THREE.PerspectiveCamera(36, 1.6, 0.1, 400);
    camera.position.set(...TWIN_VIEW_OVERVIEW.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.8;
    controls.maxDistance = compact ? 58 : 50;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.screenSpacePanning = false;
    controls.autoRotateSpeed = 0.5;
    controls.target.set(...TWIN_VIEW_OVERVIEW.target);
    controls.addEventListener('change', () => {
        twinClampTarget();
        twinWake();
    });
    controls.addEventListener('start', () => { Twin.tween = null; });
    controls.update();

    Object.assign(Twin, {
        renderer, camera, controls,
        raycaster: new THREE.Raycaster(),
        ndc: new THREE.Vector2(),
        tmp: new THREE.Vector3(),
        dummy: new THREE.Object3D(),
        proxies: new THREE.Group()
    });
    twinBuildWorld();

    const canvas = renderer.domElement;
    canvas.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        Twin.pointer = { x: e.clientX, y: e.clientY };
        Twin.pointerDirty = true;
        twinWake();
    });
    canvas.addEventListener('pointerleave', () => {
        Twin.pointer = null;
        Twin.pointerDirty = true;
        twinWake();
    });
    canvas.addEventListener('pointerdown', (e) => {
        Twin.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
        Twin.tween = null;
    });
    canvas.addEventListener('pointerup', (e) => {
        const down = Twin.downAt;
        Twin.downAt = null;
        if (!down || e.button > 0) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 600) return;
        const id = twinPick(e.clientX, e.clientY);
        twinSelect(id, { fly: false });
    });
    canvas.addEventListener('dblclick', (e) => {
        const id = twinPick(e.clientX, e.clientY);
        if (id) twinSelect(id, { fly: true });
    });
};
