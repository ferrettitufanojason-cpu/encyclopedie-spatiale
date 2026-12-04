// Carte 3D de l'encyclopédie (/carte-3d/) : Système solaire du jour, étoiles et régions de la Voie lactée, galaxies.
// Toutes les positions viennent des données du site (public/data/carte3d.json et lib/planets.mjs) ; le fond est la vraie
// carte du ciel de Gaia (ESA). On tourne, zoome et voyage ; un clic (ou la recherche) ouvre la fiche résumée de l'astre.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { helio, orbitPoints, PLANET_IDS } from '../../lib/planets.mjs';
import { teffToRGB, compress, PC_LY } from '../../lib/map3d.mjs';
import { srcOf } from '../../lib/sources.mjs';
import { T } from './i18n.js';

const lang = () => (document.documentElement.lang === 'en' ? 'en' : 'fr');
const tx = (fr, en) => (lang() === 'en' ? en : fr);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
};
const fmt = (x, d = 3) => (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString(lang()) : Number(x.toPrecision(d)).toLocaleString(lang()));

// ---------- libellés ----------
const KIND_LABEL = {
  s: ['Étoile', 'Star'], w: ['Naine blanche', 'White dwarf'], n: ['Étoile à neutrons', 'Neutron star'], b: ['Trou noir', 'Black hole'], d: ['Naine brune', 'Brown dwarf'],
  g: ['Galaxie', 'Galaxy'], c: ['Amas d’étoiles', 'Star cluster'], e: ['Nébuleuse', 'Nebula'], r: ['Région du ciel', 'Sky region'], p: ['Planète', 'Planet'], sun: ['Étoile', 'Star'],
};
const kindLabel = k => KIND_LABEL[k][lang() === 'en' ? 1 : 0];
const VIEWS = {
  solar: ['Système solaire', 'Solar System'],
  stars: ['Étoiles et Voie lactée', 'Stars and Milky Way'],
  far: ['Galaxies (échelle compressée)', 'Galaxies (compressed scale)'],
};
const TOUR = ['proxima-cen', 'sirius-a', 'betelgeuse', 'lodestar', 'pleiades', 'orion-nebula', 'gaia-bh1', 'gaia-bh3', 'cygnus-x-1', 'crab-nebula', 'large-magellanic-cloud', 'andromeda-galaxy'];
const PLANET_COLOR = { mercury: '#b5aca3', venus: '#e8cf9a', earth: '#6ea8ff', mars: '#d9774a', jupiter: '#d8b88e', saturn: '#e3cf98', uranus: '#9fd9e0', neptune: '#5b7ff0', pluto: '#c9b7a3' };

// ---------- matrices pour orienter le fond de ciel (carte galactique) dans chaque vue ----------
// scène (three.js, y vers le haut) → repère galactique : x = x, y = −z, z = y
const SCENE_TO_GAL = new THREE.Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0);
// vue Système solaire : scène → écliptique (même échange d'axes) → équatorial (obliquité J2000) → galactique (matrice IAU)
const EPS = 23.4392911 * Math.PI / 180;
const ECL_TO_EQ = new THREE.Matrix3().set(1, 0, 0, 0, Math.cos(EPS), -Math.sin(EPS), 0, Math.sin(EPS), Math.cos(EPS));
const EQ_TO_GAL = new THREE.Matrix3().set(-0.0548755604162154, -0.8734370902348850, -0.4838350155487132, 0.4941094278755837, -0.4448296299600112, 0.7469822444972189, -0.8676661490190047, -0.1980763734312015, 0.4559837761750669);
const SOLAR_TO_GAL = new THREE.Matrix3().multiplyMatrices(EQ_TO_GAL, new THREE.Matrix3().multiplyMatrices(ECL_TO_EQ, SCENE_TO_GAL));

export async function mount(root) {
  root.replaceChildren(el('p', { class: 'na', text: tx('Chargement de la carte…', 'Loading the map…') }));
  // WebGL indispensable : sinon on le dit simplement
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { root.replaceChildren(el('p', { class: 'na', text: tx('Votre navigateur ne permet pas l’affichage 3D (WebGL).', 'Your browser does not support 3D display (WebGL).') })); return; }
  let data;
  try { data = await fetch('/data/carte3d.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  catch { root.replaceChildren(el('p', { class: 'na', text: tx('Les données de la carte n’ont pas pu être chargées.', 'The map data could not be loaded.') })); return; }

  // ---------- éléments de la page ----------
  const canvasBox = el('div', { class: 'm3-stage' });
  const labels = el('div', { class: 'm3-labels', 'aria-hidden': 'true' });
  const panel = el('aside', { class: 'm3-panel', 'aria-live': 'polite', 'aria-label': tx('Astre sélectionné', 'Selected object') });
  const viewBar = el('div', { class: 'm3-views', role: 'group', 'aria-label': tx('Échelle', 'Scale') });
  const search = el('input', { type: 'search', id: 'm3-q', class: 'm3-search', autocomplete: 'off', placeholder: tx('Chercher un astre (Bételgeuse, Gaia BH1…)', 'Search an object (Betelgeuse, Gaia BH1…)') });
  const results = el('ul', { class: 'm3-results', role: 'list' });
  const tours = el('div', { class: 'm3-tours', role: 'group', 'aria-label': tx('Voyages proposés', 'Suggested trips') });
  const hint = el('p', { class: 'm3-hint' });
  const move = el('div', { class: 'm3-move', role: 'group', 'aria-label': tx('Avancer ou reculer', 'Move forward or back') });
  const fsBtn = el('button', { type: 'button', class: 'btn m3-fs', 'aria-pressed': 'false' });
  root.replaceChildren(
    el('div', { class: 'm3-top' }, viewBar, fsBtn, el('div', { class: 'm3-find' }, el('label', { for: 'm3-q', class: 'sr', text: tx('Chercher un astre', 'Search an object') }), search, results)),
    tours,
    el('div', { class: 'm3-main' }, el('div', { class: 'm3-wrap' }, canvasBox, labels, move), panel),
    hint);

  // ---------- three.js ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute('role', 'img'); renderer.domElement.tabIndex = 0;
  canvasBox.append(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.001, 1e7);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !reduced; controls.dampingFactor = 0.08; controls.zoomSpeed = 1.2; controls.screenSpacePanning = true;
  let scene, currentView = 'stars', items = [], pointCloud = null, selected = null, dirty = true, anim = null;

  // fond : carte du ciel de Gaia posée sur une grande sphère qui suit la caméra (ciel vu depuis le Système solaire)
  const skyTex = new THREE.TextureLoader().load(data.sky.src, () => { dirty = true; });
  skyTex.colorSpace = THREE.SRGBColorSpace; skyTex.generateMipmaps = false; skyTex.minFilter = THREE.LinearFilter;
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: skyTex }, toGal: { value: SCENE_TO_GAL }, bright: { value: 0.32 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D map; uniform mat3 toGal; uniform float bright; varying vec3 vDir;
      const float PI = 3.141592653589793;
      void main(){ vec3 d = normalize(toGal * normalize(vDir)); float l = atan(d.y, d.x); float b = asin(clamp(d.z, -1.0, 1.0));
        vec2 uv = vec2(0.5 - l / (2.0 * PI), 0.5 + b / PI); gl_FragColor = vec4(texture2D(map, uv).rgb * bright, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), skyMat); sky.renderOrder = -1; sky.frustumCulled = false;

  // matériau des points : disques lumineux, taille qui grandit quand on s'approche (bornée)
  const pointMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 300 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vColor; uniform float uScale;
      void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uScale / max(-mv.z, 1e-6), size * 0.45, size * 3.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vColor; void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vColor * (0.55 + 0.6 * a), a); }`,
  });
  const ringTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.strokeStyle = '#f2c261'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.stroke(); return new THREE.CanvasTexture(c); })();
  const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, sizeAttenuation: false, depthTest: false, transparent: true }));
  ring.scale.set(0.05, 0.05, 1); ring.renderOrder = 10;

  // ---------- construction des vues ----------
  const colorOf = p => {
    if (p.k === 'b') return [0.75, 0.45, 1];
    if (p.k === 'g') return [0.78, 0.66, 1];
    if (p.k === 'c') return [0.62, 0.8, 1];
    if (p.k === 'e') return [1, 0.55, 0.75];
    if (p.k === 'r') return [0.7, 0.75, 0.85];
    if (p.teff) return teffToRGB(p.teff);
    return p.k === 'w' ? [0.85, 0.9, 1] : p.k === 'n' ? [0.6, 0.9, 1] : p.k === 'd' ? [0.8, 0.45, 0.3] : [0.85, 0.85, 0.85];
  };
  const sizeOf = p => p.k === 'b' ? 13 : ['g', 'c', 'e', 'r'].includes(p.k) ? 11 : p.vmag < 90 ? Math.max(3, Math.min(12, 9 - p.vmag)) : 4;
  const all = data.points.map(r => ({ id: r[0], n: r[1], nf: r[2] || null, k: r[3], pos: new THREE.Vector3(r[4], r[5], r[6]), teff: r[7] || null, vmag: r[8], np: r[9] }));
  for (const p of all) p.dist = p.pos.length();
  const byId = new Map(all.map(p => [p.id, p]));
  const name = p => (lang() === 'fr' && p.nf ? p.nf : p.n);

  function buildPoints(list, mapPos) {
    const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3), size = new Float32Array(list.length);
    list.forEach((p, i) => { const v = mapPos(p); p.v = v; pos.set([v.x, v.y, v.z], i * 3); col.set(colorOf(p), i * 3); size[i] = sizeOf(p); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const pts = new THREE.Points(g, pointMat); pts.frustumCulled = false; return pts;
  }
  const ringsLines = radii => radii.map(r => { const g = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 129 }, (_, k) => new THREE.Vector3(r * Math.cos(k / 64 * Math.PI), 0, r * Math.sin(k / 64 * Math.PI))));
    return new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x2b3d63, transparent: true, opacity: 0.6 })); });

  function setView(v, keepSel) {
    currentView = v; scene = new THREE.Scene(); scene.add(sky);
    labelsCache = null;
    if (v === 'solar') {
      skyMat.uniforms.toGal.value = SOLAR_TO_GAL; pointMat.uniforms.uScale.value = 40;
      const now = new Date();
      const sun = { id: 'sun', n: 'Sun', nf: 'Soleil', k: 'sun', v: new THREE.Vector3(), color: [1, 0.85, 0.45], size: 18 };
      const planets = PLANET_IDS.map(id => { const h = helio(id, now); return { id, n: id[0].toUpperCase() + id.slice(1), nf: null, k: 'p', v: new THREE.Vector3(h.x, h.z, -h.y), au: Math.hypot(h.x, h.y, h.z) }; });
      for (const id of PLANET_IDS) {
        const pts = orbitPoints(id, now, 240).map(h => new THREE.Vector3(h.x, h.z, -h.y));
        scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x3b5687, transparent: true, opacity: 0.8 })));
      }
      items = [sun, ...planets];
      const pos = new Float32Array(items.length * 3), col = new Float32Array(items.length * 3), size = new Float32Array(items.length);
      items.forEach((p, i) => { pos.set([p.v.x, p.v.y, p.v.z], i * 3); col.set(p.color ?? new THREE.Color(PLANET_COLOR[p.id]).toArray(), i * 3); size[i] = p.size ?? 9; });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1));
      pointCloud = new THREE.Points(g, pointMat); pointCloud.frustumCulled = false; scene.add(pointCloud);
      // noms des planètes (identifiants des fiches)
      for (const p of planets) p.nf = { mercury: 'Mercure', venus: 'Vénus', earth: 'La Terre', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturne', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluton' }[p.id];
      if (!keepSel) { camera.position.set(0, 28, 48); controls.target.set(0, 0, 0); }
      camera.near = 0.001; camera.far = 1e7;
    } else {
      skyMat.uniforms.toGal.value = SCENE_TO_GAL;
      const far = v === 'far';
      items = far ? all : all.filter(p => p.dist < 3e5);
      pointMat.uniforms.uScale.value = far ? 900 : 260;
      pointCloud = buildPoints(items, p => far ? new THREE.Vector3(...compress([p.pos.x, p.pos.y, p.pos.z])) : p.pos.clone());
      scene.add(pointCloud);
      for (const l of ringsLines(far ? [1000, 2000, 3000] : [100, 1000, 10000, 100000])) scene.add(l);
      // le Soleil au centre
      const sunG = new THREE.BufferGeometry(); sunG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3)); sunG.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 0.85, 0.45]), 3)); sunG.setAttribute('size', new THREE.BufferAttribute(new Float32Array([14]), 1));
      const sunPts = new THREE.Points(sunG, pointMat); sunPts.frustumCulled = false; scene.add(sunPts);
      items = [{ id: 'sun', n: 'Sun', nf: 'Soleil', k: 'sun', v: new THREE.Vector3(), dist: 0, pos: new THREE.Vector3() }, ...items];
      // direction du centre de la Voie lactée (Sagittarius A*) : sa distance n'est pas dans les données, seule la direction est tracée
      const gc = data.directions.find(d => d[0] === 'sagittarius-a');
      if (gc) {
        const dir = new THREE.Vector3(gc[3], gc[4], gc[5]).normalize(), len = far ? 1500 : 2000;
        scene.add(new THREE.ArrowHelper(dir, new THREE.Vector3(), len, 0xb07cff, len * 0.08, len * 0.04));
        items.push({ id: 'sagittarius-a', n: 'Sagittarius A*', nf: null, k: 'b', v: dir.clone().multiplyScalar(len), dirOnly: true });
      }
      if (!keepSel) { if (far) camera.position.set(1800, 1500, 3600); else camera.position.set(120, 90, 260); controls.target.set(0, 0, 0); }
      camera.near = far ? 0.5 : 0.001; camera.far = 1e7;
    }
    camera.updateProjectionMatrix();
    scene.add(ring); ring.visible = false;
    viewBar.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
    renderer.domElement.setAttribute('aria-label', tx(`Carte 3D : ${VIEWS[v][0]}. Utilisez la recherche ou les voyages proposés pour choisir un astre.`, `3D map: ${VIEWS[v][1]}. Use the search or suggested trips to choose an object.`));
    drawHint(); dirty = true;
    if (!keepSel) { selected = null; drawPanel(); }
  }

  // ---------- sélection, voyage ----------
  const easing = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  function flyTo(target, distance) {
    const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1e-12) dir.set(0.3, 0.3, 1);
    dir.normalize();
    const toPos = target.clone().add(dir.multiplyScalar(distance));
    if (reduced) { camera.position.copy(toPos); controls.target.copy(target); dirty = true; return; }
    anim = { t0: performance.now(), dur: 1800, fromP: camera.position.clone(), toP: toPos, fromT: controls.target.clone(), toT: target.clone() };
  }
  function select(it, travel = true) {
    selected = it; ring.visible = !!it; if (it) ring.position.copy(it.v);
    if (it && travel) {
      const d = currentView === 'solar' ? Math.max(0.6, (it.au ?? 1) * 0.35) : it.dirOnly ? 400 : currentView === 'far' ? Math.max(60, it.v.length() * 0.15) : Math.max(0.5, Math.min(800, (it.dist || 10) * 0.08));
      flyTo(it.v, d);
    }
    drawPanel(); dirty = true;
  }
  function selectById(id) {
    if (currentView === 'solar' || !items.some(p => p.id === id)) { const p = byId.get(id); if (!p) return; setView(p.dist < 3e5 ? 'stars' : 'far', false); }
    const it = items.find(p => p.id === id); if (it) select(it);
  }

  // clic : l'astre le plus proche du pointeur à l'écran (fonctionne aussi au doigt)
  let down = null;
  renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    const r = renderer.domElement.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, tol = e.pointerType === 'touch' ? 24 : 14;
    let best = null, bd = tol;
    const v = new THREE.Vector3();
    for (const it of items) {
      v.copy(it.v).project(camera); if (v.z > 1 || v.z < -1) continue;
      const sx = (v.x + 1) / 2 * r.width, sy = (1 - v.y) / 2 * r.height, d = Math.hypot(sx - mx, sy - my);
      if (d < bd) { bd = d; best = it; }
    }
    if (best) select(best, false);
  });
  renderer.domElement.addEventListener('dblclick', () => { if (selected) select(selected, true); });

  // voyage libre : avancer / reculer (clavier, ou boutons maintenus au doigt) ; flèches gauche / droite : tourner autour
  const held = new Set();
  const step = sign => { const d = camera.position.clone().sub(controls.target), len = d.length(), s = Math.max(len * 0.04, currentView === 'solar' ? 0.02 : 0.05) * sign;
    const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); camera.position.addScaledVector(fwd, s); controls.target.addScaledVector(fwd, s); dirty = true; };
  const orbit = a => { const off = camera.position.clone().sub(controls.target); off.applyAxisAngle(new THREE.Vector3(0, 1, 0), a); camera.position.copy(controls.target).add(off); dirty = true; };
  renderer.domElement.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'w', 'z'].includes(k)) { held.add('f'); e.preventDefault(); }
    else if (['arrowdown', 's'].includes(k)) { held.add('b'); e.preventDefault(); }
    else if (['arrowleft', 'q', 'a'].includes(k)) { orbit(0.08); e.preventDefault(); }
    else if (['arrowright', 'd'].includes(k)) { orbit(-0.08); e.preventDefault(); }
    else if (k === 'escape') { select(null, false); }
  });
  renderer.domElement.addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (['arrowup', 'w', 'z'].includes(k)) held.delete('f'); if (['arrowdown', 's'].includes(k)) held.delete('b'); });
  const holdBtn = (label, aria, key) => { const b = el('button', { type: 'button', class: 'btn m3-mv', 'aria-label': aria, text: label });
    const on = e => { e.preventDefault(); held.add(key); b.setPointerCapture?.(e.pointerId); }, off = () => held.delete(key);
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(key === 'f' ? 1 : -1); } });
    return b; };

  // ---------- panneau d'information (résumé de la fiche) ----------
  const fiche = new Map();
  async function drawPanel() {
    const it = selected, L = lang(), T_ = T[L];
    if (!it) {
      panel.replaceChildren(el('p', { class: 'm3-empty', text: tx('Touchez ou cliquez un astre, cherchez-le, ou choisissez un voyage proposé.', 'Tap or click an object, search for it, or pick a suggested trip.') }));
      return;
    }
    const head = [el('button', { type: 'button', class: 'm3-close', 'aria-label': tx('Fermer la fiche', 'Close the panel'), onclick: () => select(null, false), text: '✕' }),
      el('p', { class: 'm3-kind', text: it.k === 'p' ? kindLabel('p') : kindLabel(it.k) }), el('h2', { class: 'm3-name', text: name(it) })];
    const facts = [];
    if (it.dirOnly) facts.push(tx('Centre de la Voie lactée. Sa direction est connue, mais sa distance ne figure pas dans les données de l’encyclopédie : la flèche montre seulement la direction.', 'Centre of the Milky Way. Its direction is known, but its distance is not in the encyclopedia’s data: the arrow only shows the direction.'));
    else if (it.k === 'p') facts.push(tx(`Aujourd’hui à ${fmt(it.au)} UA du Soleil (position calculée, éléments orbitaux du JPL).`, `Today ${fmt(it.au)} AU from the Sun (computed position, JPL orbital elements).`));
    else if (it.id !== 'sun') facts.push(tx(`À environ ${fmt(it.dist)} années-lumière du Soleil.`, `About ${fmt(it.dist)} light-years from the Sun.`));
    if (it.np) facts.push(tx(`${it.np} exoplanète${it.np > 1 ? 's' : ''} confirmée${it.np > 1 ? 's' : ''}.`, `${it.np} confirmed exoplanet${it.np > 1 ? 's' : ''}.`));
    panel.replaceChildren(...head, ...facts.map(f => el('p', { text: f })), el('p', { class: 'na', text: tx('Chargement de la fiche…', 'Loading the page…') }));
    const id = it.id;
    let o = fiche.get(id);
    if (!o) { try { o = await fetch(`/data/o/${encodeURIComponent(id)}.json`).then(r => (r.ok ? r.json() : null)); } catch { o = null; } fiche.set(id, o); }
    if (selected !== it) return; // un autre astre a été choisi entre-temps
    const parts = [...head, ...facts.map(f => el('p', { text: f }))];
    if (o) {
      if (o.image?.thumb || o.image?.url) parts.push(el('figure', { class: 'm3-img' }, el('img', { src: o.image.thumb ?? o.image.url, alt: o.image.alt ?? name(it), loading: 'lazy' }), el('figcaption', { class: 'credit', text: `${o.image.credit ?? ''}${o.image.license ? ` · ${o.image.license}` : ''}` })));
      if (o.desc) parts.push(el('p', { class: 'm3-desc', text: o.desc[L] ?? o.desc.fr }), el('p', { class: 'credit', text: T_.reviewNone }));
      // principales valeurs de la fiche, avec leur source
      const KEYS = ['dist', 'vmag', 'teff', 'sptype', 'mass', 'radius', 'period', 'sma', 'teq', 'gravity'];
      const rows = KEYS.filter(k => o.props?.[k]).slice(0, 6).map(k => {
        const p = o.props[k], label = T_.p?.[k] ?? { teff: tx('Température', 'Temperature'), sptype: tx('Type spectral', 'Spectral type') }[k] ?? k;
        let val = p.t ?? (typeof p.v === 'number' ? `${fmt(p.v)}${p.u ? ` ${p.u}` : ''}` : '');
        // un trou noir n'émet pas de lumière : température, magnitude et type spectral sont ceux de son étoile compagnon
        const companion = it.k === 'b' && ['teff', 'vmag', 'sptype'].includes(k);
        if (k === 'dist' && p.u === 'pc') val += ` (${fmt(p.v * PC_LY)} ${tx('a.l.', 'ly')})`;
        return el('div', { class: 'm3-row' }, el('dt', { text: companion ? `${label} ${tx('(étoile compagnon)', '(companion star)')}` : label }), el('dd', { text: val }));
      });
      if (rows.length) parts.push(el('dl', { class: 'm3-props' }, rows));
      const s = srcOf(o); if (s?.name) parts.push(el('p', { class: 'credit' }, tx('Données : ', 'Data: '), s.url ? el('a', { href: s.url, rel: 'noopener', text: s.name }) : s.name));
    }
    parts.push(el('div', { class: 'm3-actions' },
      it.dirOnly ? '' : el('button', { type: 'button', class: 'btn', onclick: () => select(it, true), text: tx('Y aller', 'Go there') }),
      o ? el('a', { class: 'btn primary', href: `/objet/${encodeURIComponent(id)}`, text: tx('Voir la fiche complète', 'See the full page') }) : ''));
    panel.replaceChildren(...parts);
  }

  // ---------- noms affichés à côté des astres (les plus importants, sans chevauchement) ----------
  let labelsCache = null;
  const important = it => it.k === 'p' || it.k === 'sun' || it.k === 'b' || it.k === 'g' || it.k === 'c' || it.k === 'e' || (it.vmag < 1.6) || TOUR.includes(it.id);
  function drawLabels() {
    const r = renderer.domElement.getBoundingClientRect(), placed = [], v = new THREE.Vector3(), out = [];
    labelsCache ??= items.filter(important);
    const cands = selected && !labelsCache.includes(selected) ? [selected, ...labelsCache] : labelsCache;
    for (const it of cands) {
      v.copy(it.v).project(camera); if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height, w = name(it).length * 7 + 8, box = [x + 8, y - 8, x + 8 + w, y + 8];
      if (it !== selected && placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box); out.push(el('span', { class: `m3-lbl k-${it.k}${it === selected ? ' sel' : ''}`, style: `transform:translate(${Math.round(x + 8)}px,${Math.round(y - 8)}px)`, text: name(it) }));
      if (out.length >= 45) break;
    }
    labels.replaceChildren(...out);
  }

  // ---------- barre : vues, recherche, voyages ----------
  function drawControls() {
    viewBar.replaceChildren(...Object.entries(VIEWS).map(([k, l]) => el('button', { type: 'button', class: 'btn', 'data-v': k, 'aria-pressed': String(currentView === k), onclick: () => setView(k), text: l[lang() === 'en' ? 1 : 0] })));
    tours.replaceChildren(el('span', { class: 'gm-lbl', text: tx('Voyages :', 'Trips:') }), el('button', { type: 'button', class: 'btn', onclick: () => { if (currentView === 'solar') setView('stars'); select(items[0]); flyTo(new THREE.Vector3(), currentView === 'far' ? 4000 : 300); }, text: tx('☀ Retour au Soleil', '☀ Back to the Sun') }),
      ...TOUR.filter(id => byId.has(id)).map(id => el('button', { type: 'button', class: 'btn', onclick: () => selectById(id), text: name(byId.get(id)) })));
    move.replaceChildren(holdBtn('▲', tx('Avancer', 'Move forward'), 'f'), holdBtn('▼', tx('Reculer', 'Move back'), 'b'));
    search.placeholder = tx('Chercher un astre (Bételgeuse, Gaia BH1…)', 'Search an object (Betelgeuse, Gaia BH1…)');
  }
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  search.addEventListener('input', () => {
    const q = norm(search.value.trim());
    if (q.length < 2) { results.replaceChildren(); return; }
    const hits = all.filter(p => norm(p.n).includes(q) || (p.nf && norm(p.nf).includes(q))).sort((a, b) => (norm(name(a)).startsWith(q) ? 0 : 1) - (norm(name(b)).startsWith(q) ? 0 : 1) || a.dist - b.dist).slice(0, 8);
    const planets = currentView === 'solar' ? items.filter(p => p.k === 'p' && norm(name(p)).includes(q)) : [];
    results.replaceChildren(...[...planets, ...hits].map(p => el('li', {}, el('button', { type: 'button', class: 'm3-res', onclick: () => { results.replaceChildren(); search.value = ''; if (p.k === 'p') select(p); else selectById(p.id); renderer.domElement.focus({ preventScroll: true }); } },
      el('b', { text: name(p) }), el('small', { text: ` · ${kindLabel(p.k)}${p.dist ? ` · ${fmt(p.dist)} ${tx('a.l.', 'ly')}` : ''}` })))));
    if (!hits.length && !planets.length) results.replaceChildren(el('li', { class: 'na', text: tx('Aucun astre placé sur la carte ne correspond.', 'No object on the map matches.') }));
  });
  function drawHint() {
    hint.textContent = currentView === 'solar'
      ? tx('Positions des planètes calculées pour aujourd’hui (éléments orbitaux du JPL). Les tailles des points ne sont pas à l’échelle. Glisser : tourner · molette ou pincer : zoomer · clic droit ou deux doigts : déplacer.', 'Planet positions computed for today (JPL orbital elements). Dot sizes are not to scale. Drag: rotate · wheel or pinch: zoom · right-click or two fingers: pan.')
      : currentView === 'stars'
        ? tx(`${(items.length - 1).toLocaleString('fr')} astres placés à leur vraie distance (années-lumière), couleur selon la température. Cercles : 100, 1 000, 10 000 et 100 000 années-lumière dans le plan de la Voie lactée. Glisser : tourner · molette ou pincer : zoomer · ▲ ▼ ou flèches du clavier : voyager.`, `${(items.length - 1).toLocaleString('en')} objects placed at their true distance (light-years), coloured by temperature. Circles: 100, 1,000, 10,000 and 100,000 light-years in the plane of the Milky Way. Drag: rotate · wheel or pinch: zoom · ▲ ▼ or arrow keys: travel.`)
        : tx('Échelle compressée (logarithmique) : les directions sont exactes, mais les distances sont resserrées pour faire tenir les galaxies lointaines. Cercles : 10 000, 1 million et 1 milliard d’années-lumière.', 'Compressed (logarithmic) scale: directions are exact, but distances are squeezed to fit distant galaxies. Circles: 10,000, 1 million and 1 billion light-years.');
  }

  // ---------- boucle d'affichage ----------
  function resize() {
    const w = canvasBox.clientWidth, h = canvasBox.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); dirty = true;
  }
  new ResizeObserver(resize).observe(canvasBox);
  controls.addEventListener('change', () => { dirty = true; });
  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (anim) {
      const k = Math.min(1, (t - anim.t0) / anim.dur), e = easing(k);
      camera.position.lerpVectors(anim.fromP, anim.toP, e); controls.target.lerpVectors(anim.fromT, anim.toT, e); dirty = true;
      if (k >= 1) anim = null;
    }
    if (held.has('f')) step(1); if (held.has('b')) step(-1);
    controls.update();
    if (!dirty) return;
    dirty = false;
    sky.position.copy(camera.position); sky.scale.setScalar(camera.far * 0.5);
    renderer.render(scene, camera);
    if (t - last > 60 || !anim) { drawLabels(); last = t; }
  }
  // ---------- plein écran : API du navigateur, ou à défaut la carte posée par-dessus la page (iPhone…) ----------
  const fsEl = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
  const isFull = () => fsEl() === root || root.classList.contains('m3-full');
  const pseudo = on => { root.classList.toggle('m3-full', on); document.body.classList.toggle('m3-lock', on); drawFs(); };
  function toggleFs() {
    if (isFull()) { if (fsEl()) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document); else pseudo(false); return; }
    const req = root.requestFullscreen ?? root.webkitRequestFullscreen;
    if (!req) { pseudo(true); return; }
    // certains navigateurs (vues intégrées, anciens Safari) refusent ou ignorent la demande : si le plein écran n'est pas
    // actif peu après, la carte est simplement agrandie par-dessus la page
    const fallback = () => { if (!fsEl()) pseudo(true); };
    const p = req.call(root);
    if (p?.then) { p.then(() => setTimeout(fallback, 300), () => pseudo(true)); setTimeout(fallback, 1200); } else setTimeout(fallback, 600);
  }
  function drawFs() {
    const on = isFull();
    fsBtn.textContent = on ? tx('✕ Quitter le plein écran', '✕ Exit full screen') : tx('⛶ Plein écran', '⛶ Full screen');
    fsBtn.setAttribute('aria-pressed', String(on)); dirty = true;
  }
  fsBtn.addEventListener('click', toggleFs);
  document.addEventListener('fullscreenchange', drawFs); document.addEventListener('webkitfullscreenchange', drawFs);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('m3-full')) pseudo(false); });
  drawFs();

  drawControls(); setView('stars'); resize(); drawPanel(); requestAnimationFrame(frame);
  document.addEventListener('langchange', () => { drawControls(); drawHint(); drawFs(); labelsCache = null; dirty = true; drawPanel(); });
}
