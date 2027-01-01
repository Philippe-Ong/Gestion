// =============================================================================
// Jumeau 3D — interface : labels projetés, sélection et caméra, boucle de rendu
// à la demande, HUD et page « Atelier 3D » (renderJumeau).
// =============================================================================

// --- Labels HTML projetés sur la scène ---
const twinAddLabel = (pos, html, cls, { id = null, far = 999, near = 0 } = {}) => {
    const el = document.createElement(id ? 'button' : 'div');
    el.className = `twin-label ${cls}`;
    el.innerHTML = html;
    if (id) {
        el.type = 'button';
        el.tabIndex = -1;
        el.setAttribute('data-click', 'twin-select');
        el.setAttribute('data-id', id);
    }
    Twin.labelsEl.appendChild(el);
    Twin.labels.push({ el, pos, far, near });
};

const twinBuildLabels = (model) => {
    if (!Twin.labelsEl) return;
    const { THREE } = Twin.lib;
    Twin.labelsEl.innerHTML = '';
    Twin.labels = [];
    Twin.labelsKey = '';
    const k = model.kpis;
    const zoneSub = {
        production: k.aProduireL > 0 ? `${twinFmtLitres(k.aProduireL)} · ${k.postesOccupes}/${k.postesTotal} postes${k.enAttente ? ` · +${k.enAttente}` : ''}` : 'Rien à produire',
        stock: `${twinFmtInt(k.stockVendable)} bt vendables`,
        expedition: `${k.commandes} commande${k.commandes > 1 ? 's' : ''}${model.orders.length > TWIN_ORDER_SLOTS ? ` (+${model.orders.length - TWIN_ORDER_SLOTS})` : ''}`,
        magasin: `${k.consoTotal} articles${k.consoCritiques ? ` · ${k.consoCritiques} sous seuil` : ''}`,
        equipe: `${k.presents}/${k.effectif} présents`
    };
    TWIN_ZONES.forEach(zone => {
        const [x0, , , z1] = zone.bounds;
        twinAddLabel(new THREE.Vector3(x0 + 0.2, 0.03, z1 + 0.22),
            `<strong>${escapeHtml(zone.label)}</strong><span>${escapeHtml(zoneSub[zone.id])}</span>`,
            `twin-label--zone twin-label--${zone.id}`, { near: 8 });
    });
    const sl = Twin.stockLayout;
    if (sl) {
        model.grid.rows.forEach((nom, row) => twinAddLabel(
            new THREE.Vector3(sl.gridX0 - sl.stepX / 2 - 0.15, 0.03, sl.gridZ0 + row * sl.stepZ),
            escapeHtml(nom), 'twin-label--tag twin-label--right', { far: 30 }));
        model.grid.cols.forEach((nom, col) => twinAddLabel(
            new THREE.Vector3(sl.gridX0 + col * sl.stepX, 0.03, sl.gridZ0 + (sl.rows - 0.5) * sl.stepZ + 0.2),
            escapeHtml(nom), 'twin-label--tag', { far: 30 }));
    }
    model.items.forEach(item => {
        const obj = Twin.objects.get(item.id);
        if (!obj) return;
        let badge = null;
        if ((item.kind === 'cuve' || item.kind === 'casserole') && item.status === 'planned') badge = [`${twinFmtLitres(item.litres)}`, 'info'];
        else if (item.status === 'expired') badge = ['Expiré', 'danger'];
        else if (item.status === 'invendable') badge = ['Invendable', 'danger'];
        else if (item.status === 'late') badge = ['Retard', 'danger'];
        else if (item.status === 'urgent') badge = [item.days === 0 ? "Auj." : `J-${item.days}`, 'warning'];
        else if (item.kind === 'bin' && item.state === 'critical') badge = ['Seuil', 'danger'];
        else if (item.kind === 'staff') badge = [item.initiales, item.present ? 'success' : 'muted'];
        if (badge) twinAddLabel(obj.top.clone(), escapeHtml(badge[0]), `twin-label--badge twin-badge--${badge[1]}`, { id: item.id, far: item.kind === 'staff' ? 30 : 60 });
    });
    Twin.needsRender = true;
};

const twinUpdateLabels = () => {
    if (!Twin.labelsEl || !Twin.labels.length) return;
    // Caméra et cadre inchangés (animations d'ambiance seules) : aucune écriture dans le DOM
    const key = `${Twin.size?.w}x${Twin.size?.h}|${Twin.camera.matrixWorld.elements}|${Twin.camera.projectionMatrix.elements}|${Twin.controls.target.toArray()}`;
    if (key === Twin.labelsKey) return;
    Twin.labelsKey = key;
    const w = Twin.labelsEl.clientWidth;
    const h = Twin.labelsEl.clientHeight;
    const v = Twin.tmp;
    const camPos = Twin.camera.position;
    const zoom = camPos.distanceTo(Twin.controls.target);
    // En vue rapprochée, masquer les étiquettes lointaines (les labels HTML ne sont pas occultés par la 3D)
    const reach = zoom < 10 ? zoom * 1.8 + 2 : Infinity;
    Twin.labels.forEach(label => {
        v.copy(label.pos).project(Twin.camera);
        const dist = camPos.distanceTo(label.pos);
        const visible = v.z < 1 && v.x > -1.15 && v.x < 1.15 && v.y > -1.15 && v.y < 1.15
            && dist < Math.min(label.far, reach) && zoom >= label.near;
        if (!visible) {
            if (label.el.style.display !== 'none') label.el.style.display = 'none';
            return;
        }
        if (label.el.style.display === 'none') label.el.style.display = '';
        const x = (v.x * 0.5 + 0.5) * w;
        const y = (-v.y * 0.5 + 0.5) * h;
        label.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    });
};

// --- Interaction : sélection, survol, caméra ---
const twinPick = (clientX, clientY) => {
    if (!Twin.renderer || !Twin.pickables.length) return null;
    const rect = Twin.renderer.domElement.getBoundingClientRect();
    Twin.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    Twin.raycaster.setFromCamera(Twin.ndc, Twin.camera);
    const hit = Twin.raycaster.intersectObjects(Twin.pickables, false)[0];
    return hit ? hit.object.userData.twinId : null;
};

const twinUpdateHover = () => {
    Twin.pointerDirty = false;
    const id = Twin.pointer && !Twin.downAt ? twinPick(Twin.pointer.x, Twin.pointer.y) : null;
    const tooltip = Twin.tooltipEl;
    if (id !== Twin.hoveredId) {
        Twin.hoveredId = id;
        Twin.renderer.domElement.style.cursor = id ? 'pointer' : '';
        twinPositionMarkers();
        Twin.needsRender = true;
    }
    if (!tooltip) return;
    const item = id ? Twin.model?.byId.get(id) : null;
    if (!item || !Twin.pointer) {
        tooltip.hidden = true;
        return;
    }
    const html = `<strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.sub)}</span>`;
    if (tooltip.innerHTML !== html) tooltip.innerHTML = html;
    tooltip.hidden = false;
    const rect = Twin.container.getBoundingClientRect();
    tooltip.style.transform = `translate3d(${Math.round(Twin.pointer.x - rect.left + 14)}px, ${Math.round(Twin.pointer.y - rect.top + 16)}px, 0)`;
};

const twinPositionMarkers = () => {
    if (!Twin.selectRing) return;
    const sel = Twin.selectedId ? Twin.objects.get(Twin.selectedId) : null;
    Twin.selectRing.visible = !!sel;
    Twin.pin.visible = !!sel;
    if (sel) {
        Twin.selectRing.position.set(sel.base.x, sel.base.y + 0.02, sel.base.z);
        Twin.selectRing.scale.set(sel.radius * 1.12, sel.radius * 1.12, 1);
        Twin.pin.position.set(sel.top.x, sel.top.y, sel.top.z);
        Twin.pin.scale.setScalar(twinClamp(sel.radius * 1.4, 0.35, 1));
    }
    const hov = Twin.hoveredId && Twin.hoveredId !== Twin.selectedId ? Twin.objects.get(Twin.hoveredId) : null;
    Twin.hoverRing.visible = !!hov;
    if (hov) {
        Twin.hoverRing.position.set(hov.base.x, hov.base.y + 0.02, hov.base.z);
        Twin.hoverRing.scale.set(hov.radius * 1.12, hov.radius * 1.12, 1);
    }
};

const twinClampTarget = () => {
    const t = Twin.controls?.target;
    if (!t) return;
    t.x = twinClamp(t.x, -13, 13);
    t.z = twinClamp(t.z, -9, 9);
    t.y = twinClamp(t.y, 0, 2.5);
};

const twinAspectView = ({ target, pos }) => {
    const aspect = Twin.camera?.aspect || 1.6;
    const k = aspect < 1.5 ? Math.pow(1.5 / aspect, 0.8) : 1;
    return {
        target,
        pos: pos.map((v, i) => target[i] + (v - target[i]) * k)
    };
};

const twinViewForZone = (zoneId) => {
    const zone = TWIN_ZONES.find(z => z.id === zoneId);
    if (!zone) return twinAspectView(TWIN_VIEW_OVERVIEW);
    const [x0, z0, x1, z1] = zone.bounds;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const d = Math.max(x1 - x0, (z1 - z0) * 1.3) * 0.95 + 1.5;
    return twinAspectView({ target: [cx, 0.5, cz], pos: [cx + d * 0.15, d * 0.8, cz + d * 0.92] });
};

const twinViewForObject = (id) => {
    const obj = Twin.objects.get(id);
    if (!obj) return null;
    const s = twinClamp(obj.radius * 1.1, 0.35, 1.0);
    const target = [obj.base.x, (obj.base.y + obj.top.y) / 2 - 0.1, obj.base.z];
    return twinAspectView({ target, pos: [target[0] + 2.2 * s, target[1] + 8 * s, target[2] + 5.6 * s] });
};

const twinFlyTo = (view, duration = 850) => {
    if (!view || !Twin.camera) return;
    const { THREE } = Twin.lib;
    const toPos = new THREE.Vector3(...view.pos);
    const toTarget = new THREE.Vector3(...view.target);
    if (twinReducedMotion() || duration <= 0) {
        Twin.tween = null;
        Twin.camera.position.copy(toPos);
        Twin.controls.target.copy(toTarget);
        Twin.controls.update();
        twinWake();
        return;
    }
    Twin.tween = {
        fromPos: Twin.camera.position.clone(),
        fromTarget: Twin.controls.target.clone(),
        toPos, toTarget,
        start: performance.now(),
        duration
    };
    twinWake();
};

const twinSetActiveZone = (zoneId) => {
    Twin.focusZone = TWIN_ZONES.some(z => z.id === zoneId) ? zoneId : 'overview';
    DB.setFilter('twin_zone', Twin.focusZone);
    document.querySelectorAll('.twin-zone-btn').forEach(btn => {
        const active = btn.getAttribute('data-zone') === Twin.focusZone;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
    });
};

const twinFocusZone = (zoneId, { instant = false } = {}) => {
    twinSetActiveZone(zoneId);
    if (Twin.camera) twinFlyTo(twinViewForZone(Twin.focusZone), instant ? 0 : 850);
};

const twinSelect = (id, { fly = false, focusInspector = false } = {}) => {
    const next = id && Twin.model?.byId.has(id) ? id : null;
    Twin.selectedId = next;
    twinPositionMarkers();
    if (next && fly) twinSetActiveZone(Twin.model.byId.get(next).zone);
    if (next && fly && Twin.camera) twinFlyTo(twinViewForObject(next));
    twinRenderInspector({ focus: focusInspector });
    twinRenderPanel();
    twinWake();
};

const twinCycle = (dir) => {
    const model = Twin.model;
    if (!model) return;
    const current = Twin.selectedId ? model.byId.get(Twin.selectedId) : null;
    const zone = current?.zone || (Twin.focusZone !== 'overview' ? Twin.focusZone : 'production');
    const list = model.items.filter(i => i.zone === zone);
    if (!list.length) return;
    const idx = current ? list.findIndex(i => i.id === current.id) : -1;
    const next = list[(idx + dir + list.length) % list.length];
    twinSelect(next.id, { fly: true });
};

// --- Boucle de rendu (à la demande : s'arrête quand rien ne bouge) ---
const twinWake = () => {
    Twin.needsRender = true;
    if (!Twin.raf && !Twin.warming && Twin.container?.isConnected && Twin.renderer) {
        Twin.raf = requestAnimationFrame(twinFrame);
    }
};

// Shaders compilés en arrière-plan (KHR_parallel_shader_compile) avant la première image : sans cela, le
// premier rendu bloque l'interface le temps de toutes les compilations (plusieurs secondes sur téléphone).
// Se résout une fois la première image dessinée ; délai de garde de 5 s.
const twinWarmUp = () => new Promise(resolve => {
    const r = Twin.renderer;
    const pending = r.compile(Twin.scene, Twin.camera);
    const deadline = performance.now() + 5000;
    const poll = () => {
        pending.forEach(mat => {
            const program = r.properties.get(mat).currentProgram;
            if (!program || program.isReady()) pending.delete(mat);
        });
        if (pending.size && performance.now() < deadline) {
            Twin.warming = true;
            setTimeout(poll, 16);
            return;
        }
        Twin.warming = false;
        twinWake();
        requestAnimationFrame(() => resolve());
    };
    poll();
});

const twinEase = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

// Animations d'ambiance (pulsations, lueur des plaques, vapeur, repère de sélection) : figées en Économie
const twinAmbientActive = () => !!Twin.quality?.ambient && !twinReducedMotion()
    && (Twin.pulsing || Twin.glowing || Twin.steam.length > 0 || !!Twin.pin?.visible);

const twinAnimate = (now) => {
    let active = false;
    if (Twin.tween) {
        const tw = Twin.tween;
        const k = Math.min(1, (now - tw.start) / tw.duration);
        const e = twinEase(k);
        Twin.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
        Twin.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
        Twin.camera.lookAt(Twin.controls.target);
        if (k >= 1) Twin.tween = null;
        active = true;
    }
    if (Twin.fills.length) {
        Twin.fills = Twin.fills.filter(f => {
            const k = Math.min(1, (now - f.start) / 1100);
            twinSetLiquid(f.mesh, f.base, f.radius, Math.max(0.01, (f.from + (f.to - f.from) * twinEase(k)) * f.maxH));
            return k < 1;
        });
        active = true;
    }
    if (Twin.flashes.length) {
        Twin.flashes = Twin.flashes.filter(f => {
            const k = Math.min(1, (now - f.start) / 1400);
            const s = f.radius * (1 + k * 1.6);
            f.mesh.scale.set(s, s, 1);
            f.mesh.material.opacity = 0.9 * (1 - k);
            if (k >= 1) {
                Twin.markers.remove(f.mesh);
                f.mesh.material.dispose();
                return false;
            }
            return true;
        });
        active = true;
    }
    if (twinViewOffsetPending()) {
        const vo = Twin.viewOffset;
        const vt = Twin.viewOffsetTarget;
        const k = twinReducedMotion() ? 1 : 0.2;
        vo.x += (vt.x - vo.x) * k;
        vo.y += (vt.y - vo.y) * k;
        twinApplyViewOffset();
        active = true;
    }
    if (!twinAmbientActive()) return active;
    if (Twin.pulsing) {
        const k = (Math.sin(now / 320) + 1) / 2;
        Twin.pulseMats.forEach(mat => {
            if (mat.emissiveIntensity !== undefined && mat.emissive) mat.emissiveIntensity = 0.3 + 1.1 * k;
            else mat.opacity = 0.35 + 0.6 * k;
        });
        active = true;
    }
    if (Twin.glowing) {
        twinMaterials().inductionOn.emissiveIntensity = 0.75 + 0.35 * Math.sin(now / 700);
        active = true;
    }
    if (Twin.steam.length) {
        Twin.steam.forEach(s => twinUpdateSteam(s, now));
        active = true;
    }
    if (Twin.pin?.visible) {
        Twin.pin.position.y = (Twin.objects.get(Twin.selectedId)?.top.y || 0) + Math.sin(now / 380) * 0.08 * Twin.pin.scale.y;
        active = true;
    }
    return active;
};

// Plan proche proportionnel au recul de la caméra : la précision du tampon de profondeur suit la distance
// (à 0,1 m fixe, les surfaces proches l'une de l'autre scintillaient en vue éloignée)
const twinFitDepth = () => {
    const near = twinClamp(Twin.camera.position.distanceTo(Twin.controls.target) * 0.04, 0.1, 2);
    if (Math.abs(near - Twin.camera.near) < Twin.camera.near * 0.05) return;
    Twin.camera.near = near;
    Twin.camera.updateProjectionMatrix();
};

const twinFrame = (now) => {
    Twin.raf = 0;
    if (!Twin.container || !Twin.container.isConnected) {
        twinSuspend();
        return;
    }
    // Compilation en cours : twinWarmUp relancera la boucle
    if (Twin.warming) return;
    const moved = Twin.tween ? false : Twin.controls.update();
    const smooth = moved || twinViewOffsetPending() || !!(Twin.tween || Twin.fills.length || Twin.flashes.length || Twin.controls.autoRotate);
    twinMonitorPerf(now, smooth);
    // Image inchangée hors animations d'ambiance : celles-ci sont cadencées par la qualité, sinon la boucle s'arrête
    if (!smooth && !Twin.needsRender && !Twin.pointerDirty) {
        if (!twinAmbientActive()) return;
        if (now - (Twin.lastFrame || 0) < 1000 / Twin.quality.ambient) {
            if (!Twin.raf) Twin.raf = requestAnimationFrame(twinFrame);
            return;
        }
    }
    const active = twinAnimate(now) || smooth;
    if (Twin.pointerDirty) twinUpdateHover();
    Twin.lastFrame = now;
    twinUpdateCutaways();
    twinFitDepth();
    twinRender();
    twinUpdateLabels();
    Twin.needsRender = false;
    // controls.update() a pu déjà replanifier l'image suivante (événement « change » → twinWake) :
    // en demander une seconde doublerait les rendus à chaque image tant que la caméra glisse
    if (active && !Twin.raf) Twin.raf = requestAnimationFrame(twinFrame);
};

// Qualité Auto : si les mouvements de caméra restent saccadés (plus de 60 % des images sous ~24 i/s sur 1,5 s
// de mouvement, cumulées d'un geste à l'autre), on descend d'un niveau, puis on réduit la définition en Économie.
// Les à-coups isolés (compilation des shaders, ombres recalculées) ne suffisent pas à déclencher la baisse.
const twinMonitorPerf = (now, smooth) => {
    const perf = Twin.perf;
    const dt = now - perf.last;
    const chained = smooth && perf.smooth;
    perf.last = now;
    perf.smooth = smooth;
    if (!chained || dt > 1000 || Twin.quality?.setting !== 'auto') return;
    perf.time += dt;
    perf.frames++;
    if (dt > 42) perf.slow++;
    if (perf.time < 1500 || perf.frames < 8) return;
    const choppy = perf.slow / perf.frames > 0.6;
    Object.assign(perf, { time: 0, frames: 0, slow: 0 });
    if (choppy) twinStepDown();
};

const twinStepDown = () => {
    const lower = TWIN_QUALITY_ORDER[TWIN_QUALITY_ORDER.indexOf(Twin.quality.level) - 1];
    if (lower) {
        Twin.autoQuality = lower;
        showToast(`Qualité 3D réduite (${TWIN_QUALITY_LEVELS[lower].label}) pour rester fluide`, 'warning');
        setTimeout(twinApplyQuality, 0);
    } else if (Twin.renderer.getPixelRatio() > 1) {
        Twin.dprCap = 1;
        twinRefreshPixelRatio();
        showToast('Définition 3D réduite pour rester fluide', 'warning');
    }
};

const twinSuspend = () => {
    if (Twin.raf) cancelAnimationFrame(Twin.raf);
    Twin.raf = 0;
    Twin.perf.smooth = false;
    Twin.resizeObserver?.disconnect();
    Twin.container = null;
    Twin.labelsEl = null;
    Twin.tooltipEl = null;
    Twin.hoveredId = null;
    Twin.tween = null;
    if (Twin.controls) Twin.controls.autoRotate = false;
};

const twinResize = () => {
    const stage = Twin.container?.querySelector('.twin-stage');
    if (!stage || !Twin.renderer) return;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    Twin.size = { w, h };
    Twin.renderer.setSize(w, h, false);
    if (Twin.composer) {
        Twin.composer.setPixelRatio(Twin.renderer.getPixelRatio());
        Twin.composer.setSize(w, h);
    }
    Twin.camera.aspect = w / h;
    // Taille apparente des particules de vapeur : pixels du tampon de rendu par mètre, à 1 m
    Twin.steamScale = h * Twin.renderer.getPixelRatio() / (2 * Math.tan(Twin.camera.fov * Math.PI / 360));
    if (Twin.mats.steam) Twin.mats.steam.uniforms.uScale.value = Twin.steamScale;
    twinRefreshViewOffset({ instant: true });
    twinWake();
};

// Recentre la projection sur la zone libre (entre panneau, inspecteur et indicateurs)
const twinViewOffsetPending = () => Math.abs(Twin.viewOffset.x - Twin.viewOffsetTarget.x) > 0.5
    || Math.abs(Twin.viewOffset.y - Twin.viewOffsetTarget.y) > 0.5;

const twinApplyViewOffset = () => {
    const { w, h } = Twin.size || {};
    if (!w || !h || !Twin.camera) return;
    Twin.camera.setViewOffset(w, h, Twin.viewOffset.x, Twin.viewOffset.y, w, h);
};

const twinRefreshViewOffset = ({ instant = false } = {}) => {
    const root = Twin.container;
    if (!root || !Twin.camera) return;
    const box = root.getBoundingClientRect();
    const mobile = !!window.matchMedia?.('(max-width: 768px)').matches;
    const panel = root.querySelector('.twin-panel');
    const insp = root.querySelector('.twin-inspector');
    const kpis = root.querySelector('.twin-kpis');
    const toolbar = root.querySelector('.twin-toolbar');
    let left = 0;
    let right = 0;
    let top = toolbar ? toolbar.getBoundingClientRect().bottom - box.top : 0;
    let bottom = kpis ? box.bottom - kpis.getBoundingClientRect().top : 0;
    if (!mobile && panel && panel.offsetParent !== null) left = panel.getBoundingClientRect().right - box.left;
    if (insp && !insp.hidden) {
        if (mobile) bottom = Math.max(bottom, box.bottom - insp.getBoundingClientRect().top);
        else right = box.right - insp.getBoundingClientRect().left;
    }
    top = Math.max(0, top);
    Twin.viewOffsetTarget = { x: Math.round((right - left) / 2), y: Math.round((bottom - top) / 2) };
    if (instant) {
        Twin.viewOffset = { ...Twin.viewOffsetTarget };
        twinApplyViewOffset();
    }
    twinWake();
};

const twinMount = (root) => {
    if (!Twin.renderer) twinInitEngine();
    Twin.container = root;
    twinSyncLiteClass();
    Twin.labelsEl = root.querySelector('.twin-labels');
    Twin.tooltipEl = root.querySelector('.twin-tooltip');
    root.querySelector('.twin-stage').appendChild(Twin.renderer.domElement);
    Twin.resizeObserver = Twin.resizeObserver || new ResizeObserver(() => twinResize());
    Twin.resizeObserver.observe(root.querySelector('.twin-stage'));
    Twin.controls.autoRotate = false;
    twinResize();
    if (!Twin.viewInitialized) {
        Twin.viewInitialized = true;
        twinFocusZone(DB.getFilter('twin_zone') || 'overview', { instant: true });
    } else {
        twinFocusZone(Twin.focusZone, { instant: true });
    }
    twinWake();
};

const twinApplyModel = (model) => {
    Twin.model = model;
    if (!Twin.renderer || !Twin.container) return;
    twinBuildDynamic(model);
    twinBuildLabels(model);
    if (Twin.selectedId && !model.byId.has(Twin.selectedId)) Twin.selectedId = null;
    if (Twin.hoveredId && !model.byId.has(Twin.hoveredId)) Twin.hoveredId = null;
    twinPositionMarkers();
    twinWake();
};

// --- Interface (HUD) ---
const TWIN_ICONS = {
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
    rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><polyline points="21 3 21 9 15 9"/></svg>',
    full: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><polyline points="3 3 3 9 9 9"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><line x1="12" y1="1" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="23"/><line x1="1" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="23" y2="12"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    quality: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5l1.7 4.3 4.3 1.7-4.3 1.7L10 15.5l-1.7-4.3L4 9.5l4.3-1.7z"/><path d="M18 14l.9 2.1 2.1.9-2.1.9L18 20l-.9-2.1-2.1-.9 2.1-.9z"/></svg>'
};

const twinLiveStatus = () => {
    if (!navigator.onLine) return { cls: 'offline', label: 'Hors ligne' };
    const { issues, live } = v11SyncSummary();
    if (issues.size) return { cls: 'offline', label: 'Sync incomplète' };
    if (V11._queueSize) return { cls: 'local', label: 'En attente' };
    if (live) return { cls: 'live', label: 'En direct' };
    return { cls: 'local', label: 'Local' };
};

const twinShellHtml = () => {
    const fullscreen = !!document.fullscreenEnabled;
    const panelClosed = DB.getFilter('twin_panel') === 'closed';
    const panelExpanded = !twinCompactLayout() && !panelClosed;
    return `
        <section class="twin ${panelClosed ? 'is-panel-closed' : ''}" id="twinRoot" aria-label="Atelier en 3D">
            <div class="twin-stage" id="twinStage">
                <div class="twin-loading" id="twinLoading"><span class="spinner" aria-hidden="true"></span>Construction de l'atelier 3D…</div>
            </div>
            <div class="twin-labels" aria-hidden="true"></div>
            <div class="twin-tooltip" role="tooltip" hidden></div>
            <div class="twin-toolbar">
                <div class="twin-zones" role="toolbar" aria-label="Zones de l'atelier">
                    <button type="button" class="twin-zone-btn" data-click="twin-zone" data-zone="overview" aria-pressed="false"><kbd>0</kbd>Vue d'ensemble</button>
                    ${TWIN_ZONES.map(z => `<button type="button" class="twin-zone-btn" data-click="twin-zone" data-zone="${z.id}" aria-pressed="false"><span class="twin-zone-dot twin-zone-dot--${z.id}"></span><kbd>${z.key}</kbd>${escapeHtml(z.label)}</button>`).join('')}
                </div>
                <div class="twin-tools">
                    <span class="twin-live" id="twinLive"></span>
                    <button type="button" class="twin-icon-btn twin-panel-toggle" data-click="twin-toggle-panel" aria-controls="twinPanel" aria-expanded="${panelExpanded}" title="Liste et alertes">${TWIN_ICONS.list}</button>
                    <button type="button" class="twin-icon-btn" data-click="twin-zone" data-zone="overview" title="Réinitialiser la vue (R)">${TWIN_ICONS.reset}</button>
                    <button type="button" class="twin-icon-btn" data-click="twin-autorotate" aria-pressed="false" title="Rotation automatique">${TWIN_ICONS.rotate}</button>
                    <div class="twin-quality">
                        <button type="button" class="twin-icon-btn" data-click="twin-quality-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="twinQualityMenu" title="Qualité du rendu 3D">${TWIN_ICONS.quality}</button>
                        <div class="twin-quality-menu" id="twinQualityMenu" role="menu" aria-label="Qualité du rendu 3D" hidden></div>
                    </div>
                    ${fullscreen ? `<button type="button" class="twin-icon-btn" data-click="twin-fullscreen" title="Plein écran (F)">${TWIN_ICONS.full}</button>` : ''}
                </div>
            </div>
            <aside class="twin-panel" id="twinPanel" aria-label="Alertes et objets de l'atelier"></aside>
            <aside class="twin-inspector" id="twinInspector" aria-label="Détails de l'objet sélectionné" hidden></aside>
            <div class="twin-kpis" id="twinKpis"></div>
        </section>`;
};

const twinRenderKpis = (model) => {
    const el = document.getElementById('twinKpis');
    if (!el) return;
    const k = model.kpis;
    const cards = [
        { zone: 'production', label: 'À produire', value: twinFmtLitres(k.aProduireL), sub: k.aProduireBt ? `${twinFmtInt(k.aProduireBt)} bt · ${k.postesOccupes}/${k.postesTotal} postes${k.enAttente ? ` · ${k.enAttente} en attente` : ''}` : 'Stock suffisant', state: k.aProduireL > 0 ? 'warning' : 'ok' },
        { zone: 'stock', label: 'Stock vendable', value: `${twinFmtInt(k.stockVendable)} bt`, sub: k.lotsExpires ? `${k.lotsExpires} lot${k.lotsExpires > 1 ? 's' : ''} expiré${k.lotsExpires > 1 ? 's' : ''}` : k.lotsInvendables ? `${k.lotsInvendables} invendable${k.lotsInvendables > 1 ? 's' : ''} (DLV)` : k.lotsWarning ? `${k.lotsWarning} DLV proche${k.lotsWarning > 1 ? 's' : ''}` : 'DLV/DLC en ordre', state: (k.lotsExpires || k.lotsInvendables) ? 'danger' : k.lotsWarning ? 'warning' : 'ok' },
        { zone: 'expedition', label: 'Commandes', value: twinFmtInt(k.commandes), sub: k.enRetard ? `${k.enRetard} en retard` : k.urgentes ? `${k.urgentes} urgente${k.urgentes > 1 ? 's' : ''}` : `${k.pretes} prête${k.pretes > 1 ? 's' : ''} à livrer`, state: k.enRetard ? 'danger' : k.urgentes ? 'warning' : 'ok' },
        { zone: 'magasin', label: 'Consommables', value: k.consoCritiques ? `${k.consoCritiques} sous seuil` : 'OK', sub: k.consoBas ? `${k.consoBas} bientôt épuisé${k.consoBas > 1 ? 's' : ''}` : `${k.consoTotal} articles suivis`, state: k.consoCritiques ? 'danger' : k.consoBas ? 'warning' : 'ok' },
        { zone: 'equipe', label: 'Équipe', value: `${k.presents}/${k.effectif}`, sub: 'présents aujourd\'hui', state: 'neutral' }
    ];
    el.innerHTML = cards.map(c => `
        <button type="button" class="twin-kpi twin-kpi--${c.state}" data-click="twin-zone" data-zone="${c.zone}">
            <span class="twin-kpi-label"><span class="twin-zone-dot twin-zone-dot--${c.zone}"></span>${escapeHtml(c.label)}</span>
            <span class="twin-kpi-value">${escapeHtml(c.value)}</span>
            <span class="twin-kpi-sub">${escapeHtml(c.sub)}</span>
        </button>`).join('');
};

const twinRenderLive = (model) => {
    const el = document.getElementById('twinLive');
    if (!el) return;
    const status = twinLiveStatus();
    el.className = `twin-live twin-live--${status.cls}`;
    el.textContent = `${status.label} · ${model.builtAt.toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
};

const twinRenderPanel = () => {
    const el = document.getElementById('twinPanel');
    const model = Twin.model;
    if (!el || !model) return;
    const tab = DB.getFilter('twin_tab') || 'alertes';
    const scroll = el.querySelector('.twin-panel-body')?.scrollTop || 0;
    const rappel = sauvegardeRappel();
    const rappelHtml = rappel ? `
            <button type="button" class="twin-alert twin-alert--${rappel.level}" ${dashAttrs(rappel.attrs)}>
                <span class="twin-alert-dot" aria-hidden="true"></span>
                <span class="twin-alert-text"><strong>${escapeHtml(rappel.title)}</strong><small>${escapeHtml(rappel.text)}</small></span>
            </button>` : '';
    const alertsHtml = model.alerts.length === 0 && !rappel
        ? '<p class="twin-empty">Aucune alerte — l\'atelier est en ordre ✓</p>'
        : rappelHtml + model.alerts.map(a => `
            <button type="button" class="twin-alert twin-alert--${a.level} ${a.id === Twin.selectedId ? 'is-selected' : ''}" data-click="twin-select" data-id="${escapeHtml(a.id)}" data-fly="1">
                <span class="twin-alert-dot" aria-hidden="true"></span>
                <span class="twin-alert-text"><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.text)}</small></span>
            </button>`).join('');
    const objectsHtml = TWIN_ZONES.map(zone => {
        const list = model.items.filter(i => i.zone === zone.id);
        return `
            <div class="twin-group">
                <h4 class="twin-group-title"><span class="twin-zone-dot twin-zone-dot--${zone.id}"></span>${escapeHtml(zone.label)}<small>${list.length}</small></h4>
                ${list.length === 0 ? '<p class="twin-empty twin-empty--sm">Vide</p>' : list.map(i => `
                    <button type="button" class="twin-item twin-item--${escapeHtml(i.status || i.state || '')} ${i.id === Twin.selectedId ? 'is-selected' : ''}" data-click="twin-select" data-id="${escapeHtml(i.id)}" data-fly="1" aria-current="${i.id === Twin.selectedId}">
                        <span class="twin-item-swatch" style="background:${safeColor(i.couleur || '')}"></span>
                        <span class="twin-item-label">${escapeHtml(i.label)}</span>
                        <span class="twin-item-meta">${escapeHtml(i.sub)}</span>
                    </button>`).join('')}
            </div>`;
    }).join('');
    el.innerHTML = `
        <div class="twin-tabs" role="tablist" aria-label="Contenu du panneau">
            <button type="button" role="tab" class="twin-tab" aria-selected="${tab === 'alertes'}" data-click="twin-tab" data-tab="alertes">Alertes${model.alerts.length ? ` <span class="twin-count">${model.alerts.length}</span>` : ''}</button>
            <button type="button" role="tab" class="twin-tab" aria-selected="${tab === 'objets'}" data-click="twin-tab" data-tab="objets">Objets <span class="twin-count twin-count--muted">${model.items.length}</span></button>
        </div>
        <div class="twin-panel-body" role="tabpanel">${tab === 'objets' ? objectsHtml : alertsHtml}</div>`;
    const body = el.querySelector('.twin-panel-body');
    if (body) body.scrollTop = scroll;
};

const twinStatusChip = (item) => {
    const map = {
        expired: ['Lots expirés', 'danger'], invendable: ['Lots invendables (DLV)', 'danger'], warning: ['DLV proche', 'warning'], ok: ['En ordre', 'success'],
        late: ['En retard', 'danger'], urgent: ['Urgente', 'warning'], ready: ['Prête à livrer', 'success'], waiting: ['En attente', 'info'],
        planned: ['Planifiée', 'info'], idle: ['Libre', 'default'],
        critical: ['Sous le seuil', 'danger'], low: ['Bientôt épuisé', 'warning'], unknown: ['Sans seuil', 'default'], empty: ['Épuisé', 'danger'],
        present: ['Présent', 'success'], absent: ['Absent', 'default']
    };
    const [label, cls] = map[item.status || item.state] || ['—', 'default'];
    return `<span class="badge badge-${cls}">${escapeHtml(label)}</span>`;
};

// Cuve ou casserole : remplissage, ingrédients, brassin de l'arôme et prochaine fournée
const twinInspecteurPoste = (item) => {
    const prod = Twin.model?.production;
    const pa = prod?.aromes.find(p => p.arome === item.arome);
    const planned = item.status === 'planned';
    return `
        <div class="twin-insp-hero">
            <div class="twin-gauge" aria-hidden="true"><div class="twin-gauge-fill" style="height:${Math.round(item.fill * 100)}%; background:${safeColor(item.couleur)}"></div></div>
            <div>
                <div class="twin-insp-big">${planned ? `${escapeHtml(twinFmtLitres(item.litres))} <small>/ ${item.capacite} L</small>` : 'Libre'}</div>
                <div class="twin-insp-sub">${planned ? `${escapeHtml(item.arome)} · ${Math.round(item.fill * 100)} % de la capacité` : (item.kind === 'cuve' ? 'Cuve vide, couvercle fermé' : 'Plaque à induction éteinte')}</div>
            </div>
        </div>
        ${planned && item.ingredients.length ? `<h4 class="twin-insp-h">Ingrédients pour ce contenant</h4>
            <ul class="twin-rows twin-rows--compact">${item.ingredients.map(i => `<li><span>${escapeHtml(i.nom)}</span><strong>${escapeHtml(String(i.quantite))} ${escapeHtml(displayUnit(i.unite))}</strong></li>`).join('')}</ul>` : ''}
        ${planned && !item.hasRecette ? '<p class="twin-note">Aucune recette définie pour cet arôme.</p>' : ''}
        ${pa ? `<h4 class="twin-insp-h">${escapeHtml(pa.arome)} · ${escapeHtml(twinFmtLitres(pa.litres))} au total</h4>
            <ul class="twin-rows">${pa.besoins.map(b => `<li><span>${escapeHtml(b.format)}</span><strong>${twinFmtInt(b.bouteilles)} bt</strong></li>`).join('')}</ul>
            <h4 class="twin-insp-h">Répartition</h4>
            <ul class="twin-rows twin-rows--compact">${pa.recipients.map(r => `<li><span>${escapeHtml(r.poste || `Fournée ${r.fournee}`)}</span><strong>${escapeHtml(twinFmtLitres(r.litres))} / ${r.capacite} L</strong></li>`).join('')}</ul>` : ''}
        ${prod?.enAttente.length ? `<h4 class="twin-insp-h">Prochaine fournée (${prod.enAttente.length})</h4>
            <ul class="twin-rows twin-rows--compact">${prod.enAttente.map(r => `<li><span><span class="twin-item-swatch" style="background:${safeColor(r.couleur)}"></span>${escapeHtml(r.arome)} · F${r.fournee} ${r.type === 'cuve' ? 'cuve' : 'casserole'} ${r.capacite} L</span><strong>${escapeHtml(twinFmtLitres(r.litres))}</strong></li>`).join('')}</ul>` : ''}
        ${!planned && !prod?.aromes.length ? '<p class="twin-empty">Aucune production requise : le stock couvre les commandes actives.</p>' : ''}
        <div class="twin-insp-actions">
            <a href="#production" class="btn btn-primary btn-sm">Planifier la production</a>
            ${item.arome ? `<button type="button" class="btn btn-secondary btn-sm" data-click="twin-goto-stock" data-arome="${escapeHtml(item.arome)}">Voir le stock</button>` : ''}
        </div>`;
};

// Pile de bouteilles d'un arôme × format : chiffres et lots
const twinInspecteurStock = (item) => {
    return `
        <div class="twin-insp-stats">
            <div><span class="twin-stat-val">${twinFmtInt(item.sellable)}</span><span class="twin-stat-lbl">vendables</span></div>
            <div><span class="twin-stat-val">${twinFmtInt(item.total)}</span><span class="twin-stat-lbl">en stock</span></div>
            <div><span class="twin-stat-val">${twinFmtInt(item.demande)}</span><span class="twin-stat-lbl">commandées</span></div>
        </div>
        <h4 class="twin-insp-h">Lots (${item.lots.length})</h4>
        ${item.lots.length === 0 ? '<p class="twin-empty">Aucun lot en stock.</p>' : `
        <ul class="twin-lots">${item.lots.map(l => `
            <li class="twin-lot">
                <div class="twin-lot-main">
                    <strong>Lot ${escapeHtml(l.numero)}</strong>
                    <span>${twinFmtInt(l.quantite)} bt${l.dlv ? ` · DLV ${escapeHtml(formatDate(l.dlv))}` : ''} · DLC ${l.dlc ? escapeHtml(formatDate(l.dlc)) : '—'}</span>
                </div>
                ${l.bloque ? '<span class="badge badge-danger">Bloqué</span>' : ''}
                <span class="badge badge-${l.status === 'expired' || l.status === 'invendable' ? 'danger' : l.status === 'warning' ? 'warning' : 'success'}">${escapeHtml(getLotStatusLabel(l.status, l))}</span>
                ${lotShelfLifeHtml(l)}
                <div class="twin-lot-actions">
                    <button type="button" class="btn btn-sm btn-primary" data-click="sell-lot" data-id="${escapeHtml(l.id)}" title="Vente directe, dégustation, casse ou destruction">Sortie</button>
                    <button type="button" class="btn btn-sm btn-secondary" data-click="edit-lot" data-id="${escapeHtml(l.id)}">Modifier</button>
                    <button type="button" class="btn btn-sm btn-secondary" data-click="show-lot-trace" data-id="${escapeHtml(l.id)}">Traçabilité</button>
                </div>
            </li>`).join('')}
        </ul>`}
        <div class="twin-insp-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-click="twin-goto-stock" data-arome="${escapeHtml(item.arome)}" data-format="${escapeHtml(item.format)}">Ouvrir dans Stock</button>
        </div>`;
};

// Commande en préparation : livraison, bouteilles, montant, étapes et articles
const twinInspecteurCommande = (item) => {
    return `
        <div class="twin-insp-meta">${escapeHtml(item.client)}</div>
        <div class="twin-insp-stats">
            <div><span class="twin-stat-val">${item.dateLivraison ? escapeHtml(formatDate(item.dateLivraison)) : '—'}</span><span class="twin-stat-lbl">${escapeHtml(twinRelativeDay(item.days))}</span></div>
            <div><span class="twin-stat-val">${twinFmtInt(item.totalBt)}</span><span class="twin-stat-lbl">bouteilles</span></div>
            ${item.montant !== null ? `<div><span class="twin-stat-val">${escapeHtml(formatChf(item.montant))}</span><span class="twin-stat-lbl">montant</span></div>` : ''}
        </div>
        ${renderStepTracker(item.statut)}
        <h4 class="twin-insp-h">Articles</h4>
        <ul class="twin-rows">${item.items.map(i => `<li><span><span class="twin-item-swatch" style="background:${safeColor(i.couleur)}"></span>${escapeHtml(i.arome)} · ${escapeHtml(i.format)}</span><strong>${twinFmtInt(i.quantite)}</strong></li>`).join('')}</ul>
        <div class="twin-insp-actions">
            ${item.statut === 'en_attente' ? `<button type="button" class="btn btn-primary btn-sm" data-click="marquer-commande-produite" data-id="${escapeHtml(item.commandeId)}">Marquer produite</button>` : ''}
            ${item.statut === 'produite' ? `<button type="button" class="btn btn-primary btn-sm" data-click="livrer-commande" data-id="${escapeHtml(item.commandeId)}">Livrer</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-click="show-commande-details" data-id="${escapeHtml(item.commandeId)}">Détails</button>
            <button type="button" class="btn btn-secondary btn-sm" data-click="edit-commande" data-id="${escapeHtml(item.commandeId)}">Modifier</button>
        </div>`;
};

// Bac de consommables : niveau, seuil et ajustement rapide
const twinInspecteurBac = (item) => {
    const unit = escapeHtml(displayUnit(item.unite));
    return `
        <div class="twin-insp-hero">
            <div class="twin-gauge" aria-hidden="true"><div class="twin-gauge-fill twin-gauge-fill--${escapeHtml(item.state)}" style="height:${Math.round(item.level * 100)}%"></div></div>
            <div>
                <div class="twin-insp-big">${escapeHtml(String(item.quantite))} <small>${unit}</small></div>
                <div class="twin-insp-sub">${item.seuil > 0 ? `Seuil d'alerte : ${escapeHtml(String(item.seuil))} ${unit}` : 'Aucun seuil défini'}</div>
            </div>
        </div>
        <div class="twin-stepper" role="group" aria-label="Ajuster la quantité">
            ${[-10, -1, 1, 10].map(d => `<button type="button" class="btn btn-secondary btn-sm" data-click="update-inventaire-qty" data-id="${escapeHtml(item.itemId)}" data-delta="${d}" aria-label="${d > 0 ? 'Ajouter' : 'Retirer'} ${Math.abs(d)}">${d > 0 ? '+' : '−'}${Math.abs(d)}</button>`).join('')}
        </div>
        <div class="twin-insp-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-click="show-inventaire-modal" data-type="consommable" data-id="${escapeHtml(item.itemId)}">Modifier l'article</button>
            <a href="#inventaire" class="btn btn-secondary btn-sm">Inventaire complet</a>
        </div>`;
};

// Personne de l'équipe : présence du jour et pointage
const twinInspecteurPersonne = (item) => {
    return `
        <div class="twin-insp-hero">
            <div class="twin-avatar" style="background:${item.present ? safeColor(item.couleur) : 'var(--text-lighter)'}">${escapeHtml(item.initiales)}</div>
            <div>
                <div class="twin-insp-big">${item.present ? 'Présent' : 'Absent'}</div>
                <div class="twin-insp-sub">${item.present ? `Arrivé à ${escapeHtml(item.since)} · ` : ''}${escapeHtml(twinFmtDuration(item.minutes))} aujourd'hui</div>
            </div>
        </div>
        <div class="twin-insp-actions">
            ${item.present
                ? `<button type="button" class="btn btn-depart btn-sm" data-click="twin-clock-out" data-id="${escapeHtml(item.employeId)}">Pointer le départ</button>`
                : `<button type="button" class="btn btn-arrivee btn-sm" data-click="twin-clock-in" data-id="${escapeHtml(item.employeId)}">Pointer l'arrivée</button>`}
            <a href="#pointage" class="btn btn-secondary btn-sm">Ouvrir le pointage</a>
        </div>`;
};

const TWIN_INSPECTEURS = {
    cuve: twinInspecteurPoste,
    casserole: twinInspecteurPoste,
    stack: twinInspecteurStock,
    order: twinInspecteurCommande,
    bin: twinInspecteurBac,
    staff: twinInspecteurPersonne
};

const twinInspectorBody = (item) => TWIN_INSPECTEURS[item.kind]?.(item) ?? '';

const twinRenderInspector = ({ focus = false } = {}) => {
    const el = document.getElementById('twinInspector');
    const root = document.getElementById('twinRoot');
    if (!el || !root) return;
    const model = Twin.model;
    const item = Twin.selectedId && model ? model.byId.get(Twin.selectedId) : null;
    if (!item) {
        el.hidden = true;
        el.innerHTML = '';
        root.classList.remove('has-inspector');
        twinRefreshViewOffset();
        return;
    }
    const zone = TWIN_ZONES.find(z => z.id === item.zone);
    const siblings = model.items.filter(i => i.zone === item.zone);
    const pos = siblings.findIndex(i => i.id === item.id) + 1;
    const active = el.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = active ? ['data-click', 'data-id', 'data-delta', 'data-dir']
        .map(a => active.hasAttribute(a) ? `[${a}="${CSS.escape(active.getAttribute(a))}"]` : '').join('') : '';
    const sameItem = el.dataset.itemId === item.id;
    const scroll = sameItem ? el.scrollTop : 0;
    el.dataset.itemId = item.id;
    el.hidden = false;
    root.classList.add('has-inspector');
    el.innerHTML = `
        <div class="twin-insp-head">
            <div class="twin-insp-kicker"><span class="twin-zone-dot twin-zone-dot--${zone.id}"></span>${escapeHtml(zone.label)} · ${pos}/${siblings.length}</div>
            <div class="twin-insp-nav">
                <button type="button" class="twin-icon-btn" data-click="twin-cycle" data-dir="-1" aria-label="Objet précédent" title="Précédent (←)">${TWIN_ICONS.prev}</button>
                <button type="button" class="twin-icon-btn" data-click="twin-cycle" data-dir="1" aria-label="Objet suivant" title="Suivant (→)">${TWIN_ICONS.next}</button>
                <button type="button" class="twin-icon-btn" data-click="twin-center" aria-label="Centrer la vue sur l'objet" title="Centrer">${TWIN_ICONS.target}</button>
                <button type="button" class="twin-icon-btn" data-click="twin-close-inspector" aria-label="Fermer le panneau" title="Fermer (Échap)">${TWIN_ICONS.close}</button>
            </div>
            <h3 class="twin-insp-title" tabindex="-1">${escapeHtml(item.label)}</h3>
            ${twinStatusChip(item)}
        </div>
        <div class="twin-insp-body">${twinInspectorBody(item)}</div>`;
    el.scrollTop = scroll;
    if (focus) el.querySelector('.twin-insp-title')?.focus({ preventScroll: true });
    else if (focusKey) el.querySelector(focusKey)?.focus({ preventScroll: true });
    twinRefreshViewOffset();
};

const twinShowFallback = (root, reason) => {
    root.classList.add('twin--fallback', 'is-panel-open');
    root.classList.remove('is-panel-closed', 'is-loading');
    const stage = root.querySelector('.twin-stage');
    if (stage) {
        stage.innerHTML = `<div class="twin-fallback">
            <strong>${reason === 'webgl' ? 'Affichage 3D indisponible sur cet appareil' : "Le moteur 3D n'a pas pu être chargé"}</strong>
            <span>Toutes les données de l'atelier restent accessibles dans la liste ci-contre.</span>
        </div>`;
    }
    if (!DB.getFilter('twin_tab')) DB.setFilter('twin_tab', 'objets');
    twinRenderPanel();
};

const renderJumeau = () => {
    const model = buildTwinModel();
    const existing = document.getElementById('twinRoot');
    if (existing && existing.isConnected) {
        Twin.model = model;
        twinRenderKpis(model);
        twinRenderLive(model);
        if (Twin.container === existing) twinApplyModel(model);
        twinRenderPanel();
        twinRenderInspector();
        return;
    }
    safeRender(twinShellHtml());
    const root = document.getElementById('twinRoot');
    Twin.model = model;
    if (Twin.selectedId && !model.byId.has(Twin.selectedId)) Twin.selectedId = null;
    twinRenderKpis(model);
    twinRenderLive(model);
    twinRenderPanel();
    twinRenderInspector();
    if (!twinIsSupported()) {
        twinShowFallback(root, 'webgl');
        return;
    }
    root.classList.add('is-loading');
    twinLoadLibrary().then(() => {
        if (!root.isConnected) return null;
        twinMount(root);
        twinApplyModel(Twin.model);
        if (Twin.selectedId) twinFlyTo(twinViewForObject(Twin.selectedId), 0);
        twinRenderInspector();
        // Le chargement reste affiché jusqu'à la première image
        return twinWarmUp();
    }).then(() => {
        if (!root.isConnected) return;
        root.classList.remove('is-loading');
        document.getElementById('twinLoading')?.remove();
    }).catch(err => {
        console.error('Jumeau 3D : chargement impossible', err);
        if (root.isConnected) twinShowFallback(root, 'load');
    });
};

const twinToggleFullscreen = () => {
    const root = document.getElementById('twinRoot');
    if (!root || !document.fullscreenEnabled) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.requestFullscreen?.().catch(() => showToast('Plein écran indisponible', 'error'));
};

CLICK_HANDLERS['twin-zone'] = (el) => twinFocusZone(el.getAttribute('data-zone'));
CLICK_HANDLERS['twin-select'] = (el) => {
    const id = el.getAttribute('data-id');
    const fromList = el.hasAttribute('data-fly');
    twinSelect(id, { fly: true, focusInspector: fromList });
    if (fromList && window.matchMedia?.('(max-width: 768px)').matches) {
        document.getElementById('twinRoot')?.classList.remove('is-panel-open');
    }
};
CLICK_HANDLERS['twin-close-inspector'] = () => twinSelect(null);
CLICK_HANDLERS['twin-cycle'] = (el) => twinCycle(Number(el.getAttribute('data-dir')) || 1);
CLICK_HANDLERS['twin-center'] = () => { if (Twin.selectedId) twinFlyTo(twinViewForObject(Twin.selectedId)); };
CLICK_HANDLERS['twin-tab'] = (el) => {
    DB.setFilter('twin_tab', el.getAttribute('data-tab') || 'alertes');
    twinRenderPanel();
};
const twinCompactLayout = () => !!window.matchMedia?.('(max-width: 1024px)').matches;
CLICK_HANDLERS['twin-toggle-panel'] = (el) => {
    const root = document.getElementById('twinRoot');
    if (!root) return;
    if (twinCompactLayout()) {
        el.setAttribute('aria-expanded', String(root.classList.toggle('is-panel-open')));
    } else {
        const closed = root.classList.toggle('is-panel-closed');
        DB.setFilter('twin_panel', closed ? 'closed' : '');
        el.setAttribute('aria-expanded', String(!closed));
    }
    twinRefreshViewOffset();
};
CLICK_HANDLERS['twin-autorotate'] = (el) => {
    if (!Twin.controls) return;
    Twin.controls.autoRotate = !Twin.controls.autoRotate;
    el.setAttribute('aria-pressed', String(Twin.controls.autoRotate));
    twinWake();
};
CLICK_HANDLERS['twin-fullscreen'] = () => twinToggleFullscreen();

// Menu « Qualité du rendu » (Auto / Haute / Standard / Économie), mémorisé par appareil
const twinRenderQualityMenu = () => {
    const el = document.getElementById('twinQualityMenu');
    if (!el) return;
    const setting = twinQualitySetting();
    const auto = Twin.autoQuality || (twinIsSupported() ? twinDetectQuality() : 'medium');
    const options = [
        ['auto', `Auto (${TWIN_QUALITY_LEVELS[auto].label})`],
        ...[...TWIN_QUALITY_ORDER].reverse().map(k => [k, TWIN_QUALITY_LEVELS[k].label])
    ];
    el.innerHTML = `<p class="twin-quality-title">Qualité du rendu 3D</p>${options.map(([value, label]) => `
        <button type="button" role="menuitemradio" class="twin-quality-opt" aria-checked="${setting === value}" data-click="twin-quality" data-quality="${value}">
            <span class="twin-quality-label">${escapeHtml(label)}</span>
        </button>`).join('')}`;
};

const twinCloseQualityMenu = () => {
    const menu = document.getElementById('twinQualityMenu');
    if (!menu || menu.hidden) return false;
    const btn = document.querySelector('[data-click="twin-quality-menu"]');
    const hadFocus = menu.contains(document.activeElement);
    menu.hidden = true;
    btn?.setAttribute('aria-expanded', 'false');
    if (hadFocus) btn?.focus();
    return true;
};

CLICK_HANDLERS['twin-quality-menu'] = (el) => {
    const menu = document.getElementById('twinQualityMenu');
    if (!menu) return;
    if (twinCloseQualityMenu()) return;
    twinRenderQualityMenu();
    menu.hidden = false;
    el.setAttribute('aria-expanded', 'true');
    menu.querySelector('[aria-checked="true"]')?.focus();
};
CLICK_HANDLERS['twin-quality'] = (el) => {
    const value = el.getAttribute('data-quality');
    DB.setFilter('twin_quality', value === 'auto' ? '' : value);
    twinCloseQualityMenu();
    if (Twin.renderer && Twin.quality && Twin.quality.level !== twinResolveQuality()) twinApplyQuality();
    else if (Twin.quality) {
        Twin.quality.setting = twinQualitySetting();
        twinRefreshPixelRatio();
    }
    showToast(`Qualité 3D : ${value === 'auto' ? `Auto (${TWIN_QUALITY_LEVELS[twinResolveQuality()].label})` : TWIN_QUALITY_LEVELS[value].label}`);
};
document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest?.('.twin-quality')) twinCloseQualityMenu();
});
CLICK_HANDLERS['twin-goto-stock'] = (el) => {
    DB.setFilter('stockQuery', '');
    DB.setFilter('stockCell', stockCellKey(el.getAttribute('data-arome'), el.getAttribute('data-format')));
    DB.setFilter('stockStatut', '');
    window.location.hash = '#stock';
};
CLICK_HANDLERS['twin-clock-in'] = (el) => { if (clockInEmployee(el.getAttribute('data-id'))) renderCurrentView(); };
CLICK_HANDLERS['twin-clock-out'] = (el) => { if (clockOutEmployee(el.getAttribute('data-id'))) renderCurrentView(); };

window.addEventListener('online', () => { if (document.getElementById('twinRoot') && Twin.model) twinRenderLive(Twin.model); });
window.addEventListener('offline', () => { if (document.getElementById('twinRoot') && Twin.model) twinRenderLive(Twin.model); });
