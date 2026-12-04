// Carte 3D de l'encyclopédie (/carte-3d/), organisée en niveaux qui s'emboîtent :
//   Univers proche (les galaxies) › Voie lactée (étoiles, amas, nébuleuses, trous noirs) › un système planétaire
//   (le Système solaire du jour, ou une étoile et ses exoplanètes) ; et, à côté, le gros plan sur une autre galaxie.
// Toutes les positions et tailles viennent des données du site (public/data/carte3d.json, fiches, lib/planets.mjs) ;
// le fond est la vraie carte du ciel de Gaia (ESA). Un clic (ou la recherche) ouvre la fiche résumée de l'astre.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { helio, orbitPoints, PLANET_IDS } from '../../lib/planets.mjs';
import { teffToRGB, compress, PC_LY, keplerPos, keplerOrbit, probeAt, jdOf } from '../../lib/map3d.mjs';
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
const fetchJson = url => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);

// ---------- libellés ----------
const KIND_LABEL = {
  s: ['Étoile', 'Star'], w: ['Naine blanche', 'White dwarf'], n: ['Étoile à neutrons', 'Neutron star'], b: ['Trou noir', 'Black hole'], d: ['Naine brune', 'Brown dwarf'],
  g: ['Galaxie', 'Galaxy'], c: ['Amas d’étoiles', 'Star cluster'], e: ['Nébuleuse', 'Nebula'], r: ['Région du ciel', 'Sky region'], p: ['Planète', 'Planet'],
  x: ['Exoplanète', 'Exoplanet'], dp: ['Planète naine', 'Dwarf planet'], a: ['Astéroïde', 'Asteroid'], ne: ['Géocroiseur (astéroïde proche de la Terre)', 'Near-Earth asteroid'],
  k: ['Objet de la ceinture de Kuiper', 'Kuiper belt object'], co: ['Comète', 'Comet'], is: ['Objet interstellaire', 'Interstellar object'], sc: ['Sonde spatiale', 'Space probe'], m: ['Lune', 'Moon'], sun: ['Étoile', 'Star'], mw: ['Galaxie', 'Galaxy'],
};
const kindLabel = k => KIND_LABEL[k][lang() === 'en' ? 1 : 0];
const TOUR_MW = ['proxima-cen', 'sirius-a', 'betelgeuse', 'lodestar', 'pleiades', 'orion-nebula', 'gaia-bh1', 'gaia-bh3', 'cygnus-x-1', 'crab-nebula'];
const TOUR_SYSTEMS = ['trappist-1', 'koi-351', '55-cnc', 'proxima-cen'];
const TOUR_GALAXIES = ['large-magellanic-cloud', 'andromeda-galaxy'];
const PLANET_COLOR = { mercury: '#b5aca3', venus: '#e8cf9a', earth: '#6ea8ff', mars: '#d9774a', jupiter: '#d8b88e', saturn: '#e3cf98', uranus: '#9fd9e0', neptune: '#5b7ff0', pluto: '#c9b7a3' };
const PLANET_FR = { mercury: 'Mercure', venus: 'Vénus', earth: 'La Terre', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturne', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluton' };

// ---------- matrices pour orienter le fond de ciel (carte galactique) ----------
// scène (three.js, y vers le haut) → repère galactique : x = x, y = −z, z = y
const SCENE_TO_GAL = new THREE.Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0);
// Système solaire : scène → écliptique (même échange d'axes) → équatorial (obliquité J2000) → galactique (matrice IAU)
const EPS = 23.4392911 * Math.PI / 180;
const ECL_TO_EQ = new THREE.Matrix3().set(1, 0, 0, 0, Math.cos(EPS), -Math.sin(EPS), 0, Math.sin(EPS), Math.cos(EPS));
const EQ_TO_GAL = new THREE.Matrix3().set(-0.0548755604162154, -0.8734370902348850, -0.4838350155487132, 0.4941094278755837, -0.4448296299600112, 0.7469822444972189, -0.8676661490190047, -0.1980763734312015, 0.4559837761750669);
const SOLAR_TO_GAL = new THREE.Matrix3().multiplyMatrices(EQ_TO_GAL, new THREE.Matrix3().multiplyMatrices(ECL_TO_EQ, SCENE_TO_GAL));

export async function mount(root) {
  root.replaceChildren(el('p', { class: 'na', text: tx('Chargement de la carte…', 'Loading the map…') }));
  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { root.replaceChildren(el('p', { class: 'na', text: tx('Votre navigateur ne permet pas l’affichage 3D (WebGL).', 'Your browser does not support 3D display (WebGL).') })); return; }
  const data = await fetchJson('/data/carte3d.json');
  if (!data) { root.replaceChildren(el('p', { class: 'na', text: tx('Les données de la carte n’ont pas pu être chargées.', 'The map data could not be loaded.') })); return; }

  // ---------- éléments de la page ----------
  const canvasBox = el('div', { class: 'm3-stage' });
  const labels = el('div', { class: 'm3-labels', 'aria-hidden': 'true' });
  const panel = el('aside', { class: 'm3-panel', 'aria-live': 'polite', 'aria-label': tx('Astre sélectionné', 'Selected object') });
  const crumbs = el('nav', { class: 'm3-crumbs', 'aria-label': tx('Niveau de la carte', 'Map level') });
  const search = el('input', { type: 'search', id: 'm3-q', class: 'm3-search', autocomplete: 'off' });
  const results = el('ul', { class: 'm3-results', role: 'list' });
  const tours = el('div', { class: 'm3-tours', role: 'group', 'aria-label': tx('Voyages proposés', 'Suggested trips') });
  const hint = el('p', { class: 'm3-hint' });
  const filters = el('div', { class: 'm3-filters', role: 'group', 'aria-label': tx('Catégories affichées', 'Categories shown') });
  const timeBar = el('div', { class: 'm3-time', role: 'group', 'aria-label': tx('Date affichée', 'Date shown') });
  const where = el('p', { class: 'm3-where', 'aria-live': 'polite' });
  const move = el('div', { class: 'm3-move', role: 'group', 'aria-label': tx('Avancer ou reculer', 'Move forward or back') });
  const fsBtn = el('button', { type: 'button', class: 'btn m3-fs', 'aria-pressed': 'false' });
  root.replaceChildren(
    el('div', { class: 'm3-top' }, crumbs, fsBtn, el('div', { class: 'm3-find' }, el('label', { for: 'm3-q', class: 'sr', text: tx('Chercher un astre', 'Search an object') }), search, results)),
    tours, filters, timeBar,
    el('div', { class: 'm3-main' }, el('div', { class: 'm3-wrap' }, canvasBox, where, labels, move), panel),
    hint);

  // ---------- three.js ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setClearColor(0x02040a);
  renderer.domElement.setAttribute('role', 'img'); renderer.domElement.tabIndex = 0;
  canvasBox.append(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.001, 1e8);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !reduced; controls.dampingFactor = 0.08; controls.zoomSpeed = 1.2; controls.screenSpacePanning = true;
  let scene = new THREE.Scene(), level = { k: 'universe' }, items = [], selected = null, dirty = true, anim = null, levelToken = 0;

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

  // fond hors de la Voie lactée : ~16 000 galaxies réelles (SIMBAD, magnitude B < 15), chacune dans sa vraie direction vue de la
  // Terre, plus ou moins brillante selon sa magnitude. Posées sur une grande sphère qui suit la caméra, comme le ciel de Gaia.
  const galSky = new THREE.Group(); galSky.renderOrder = -1;
  let galCount = 0; // nombre de galaxies du fond (affiché dans la légende)
  fetchJson('/data/ciel-galaxies.json').then(d => {
    if (!d?.data) return;
    const bin = Uint8Array.from(atob(d.data), c => c.charCodeAt(0)), a = new Int16Array(bin.buffer);
    const n = a.length / 4, pos = new Float32Array(n * 3), mag = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = a[i * 4] / 32767; pos[i * 3 + 1] = a[i * 4 + 1] / 32767; pos[i * 3 + 2] = a[i * 4 + 2] / 32767; mag[i] = a[i * 4 + 3] / 100; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { px: { value: renderer.getPixelRatio() } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float mag; uniform float px; varying float vA;
        void main(){ vA = clamp(1.45 - (mag - 9.0) * 0.12, 0.38, 1.0); gl_PointSize = clamp(4.4 - (mag - 10.0) * 0.5, 1.6, 5.5) * px;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
          gl_FragColor = vec4(vec3(0.88, 0.85, 0.78) * vA * smoothstep(0.5, 0.05, d), 1.0); }`,
    });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = -1; galSky.add(pts);
    galCount = n; dirty = true; drawHint();
  });

  // points lumineux : taille qui grandit quand on s'approche (bornée)
  const pointMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 300 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vColor; uniform float uScale;
      void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(size * uScale / max(-mv.z, 1e-6), size * 0.45, size * 3.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vColor; void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vColor * (0.55 + 0.6 * a), a); }`,
  });
  const canvasTex = draw => { const c = document.createElement('canvas'); c.width = c.height = 128; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const ringTex = canvasTex(g => { g.strokeStyle = '#f2c261'; g.lineWidth = 10; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke(); });
  const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, sizeAttenuation: false, depthTest: false, transparent: true }));
  ring.scale.set(0.05, 0.05, 1); ring.renderOrder = 10;
  // halo d'une galaxie dessiné à sa vraie taille (grand axe) ; sa forme et son orientation exactes ne sont pas représentées
  const glowTex = canvasTex(g => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,240,220,0.95)'); gr.addColorStop(0.2, 'rgba(225,205,255,0.55)'); gr.addColorStop(0.6, 'rgba(160,145,230,0.22)'); gr.addColorStop(1, 'rgba(120,110,200,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
  const glow = (pos, diameter) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); s.position.copy(pos); s.scale.set(diameter, diameter, 1); return s; };

  // ---------- données ----------
  const colorOf = p => {
    if (p.k === 'b') return [0.75, 0.45, 1];
    if (p.k === 'g' || p.k === 'mw') return [0.78, 0.66, 1];
    if (p.k === 'c') return [0.62, 0.8, 1];
    if (p.k === 'e') return [1, 0.55, 0.75];
    if (p.k === 'r') return [0.7, 0.75, 0.85];
    if (p.k === 'sun') return [1, 0.85, 0.45];
    if (p.k === 'x') return [0.55, 0.75, 1];
    const SOL = { dp: [0.85, 0.75, 0.62], a: [0.62, 0.57, 0.5], ne: [1, 0.62, 0.42], k: [0.5, 0.68, 0.95], co: [0.45, 0.95, 0.95], is: [1, 0.4, 0.9], sc: [0.45, 1, 0.55], m: [0.82, 0.82, 0.8] };
    if (SOL[p.k]) return SOL[p.k];
    if (p.teff) return teffToRGB(p.teff);
    return p.k === 'w' ? [0.85, 0.9, 1] : p.k === 'n' ? [0.6, 0.9, 1] : p.k === 'd' ? [0.8, 0.45, 0.3] : [0.85, 0.85, 0.85];
  };
  const sizeOf = p => p.size ?? (p.k === 'mw' ? 22 : p.k === 'sun' ? 14 : p.k === 'b' ? 13 : ['g', 'c', 'e', 'r'].includes(p.k) ? 11 : p.vmag < 90 ? Math.max(3, Math.min(12, 9 - p.vmag)) : 4);
  const all = data.points.map(r => ({ id: r[0], n: r[1], nf: r[2] || null, k: r[3], pos: new THREE.Vector3(r[4], r[5], r[6]), teff: r[7] || null, vmag: r[8], np: r[9], size_ly: r[10] || 0 }));
  for (const p of all) p.dist = p.pos.length();
  const byId = new Map(all.map(p => [p.id, p]));
  const galaxies = all.filter(p => p.k === 'g'), inside = all.filter(p => p.k !== 'g');
  const name = p => (lang() === 'fr' && p.nf ? p.nf : p.n);
  const MW = { id: 'milky-way', n: 'Milky Way (our galaxy)', nf: 'Voie lactée (notre galaxie)', k: 'mw', pos: new THREE.Vector3(), dist: 0 };
  const BG_GALAXIES = ['andromeda-galaxy', 'large-magellanic-cloud', 'small-magellanic-cloud', 'triangulum-galaxy'];
  const placeBg = () => { for (const it of items) if (it.bg) it.v.copy(camera.position).addScaledVector(it.dir, camera.far * 0.4); };
  const labelText = it => (it.bg ? tx(`${name(it)} (hors de la Voie lactée)`, `${name(it)} (outside the Milky Way)`) : name(it));
  const SUN = () => ({ id: 'sun', n: 'Sun', nf: 'Soleil', k: 'sun', pos: new THREE.Vector3(), dist: 0 });

  // ---------- filtres : masquer des catégories d'astres (niveau Voie lactée) ----------
  // Le Soleil, les planètes du Système solaire et les exoplanètes d'un système ne se masquent pas.
  // Une étoile qui a des exoplanètes forme sa propre catégorie : on peut masquer les autres étoiles et garder celles-ci.
  const CATS = [['host', 'Étoiles avec exoplanètes', 'Stars with exoplanets'], ['s', 'Autres étoiles', 'Other stars'], ['w', 'Naines blanches', 'White dwarfs'],
    ['n', 'Étoiles à neutrons', 'Neutron stars'], ['d', 'Naines brunes', 'Brown dwarfs'], ['b', 'Trous noirs', 'Black holes'], ['c', 'Amas d’étoiles', 'Star clusters'],
    ['e', 'Nébuleuses', 'Nebulae'], ['r', 'Régions du ciel', 'Sky regions'],
    ['dp', 'Planètes naines', 'Dwarf planets'], ['a', 'Astéroïdes', 'Asteroids'], ['ne', 'Géocroiseurs', 'Near-Earth asteroids'], ['k', 'Ceinture de Kuiper', 'Kuiper belt'],
    ['co', 'Comètes', 'Comets'], ['is', 'Objets interstellaires', 'Interstellar objects'], ['sc', 'Sondes spatiales', 'Space probes']];
  const catOf = it => (it.bg || ['sun', 'mw', 'p', 'x', 'g', 'm'].includes(it.k) ? null : it.np && it.k !== 'b' ? 'host' : it.k);
  const FKEY = 'carte3d-masques';
  const hidden = new Set((() => { try { return JSON.parse(localStorage.getItem(FKEY)) ?? []; } catch { return []; } })());
  const visible = it => { if (it.off) return false; const c = catOf(it); return !c || !hidden.has(c); };
  // ---------- temps : la date affichée au niveau Système solaire peut avancer ou reculer ----------
  // Planètes : éléments de Standish valables de 1800 à 2050, d'où ces bornes. Sondes : positions JPL Horizons sur 60 jours
  // seulement ; hors de cette période elles sont masquées (aucune position devinée).
  const T_MIN = Date.UTC(1800, 0, 1), T_MAX = Date.UTC(2050, 11, 31);
  let simMs = Date.now(), playing = 0, speedDays = 7;
  const SPEEDS = [[1, '1 jour / s', '1 day / s'], [7, '1 semaine / s', '1 week / s'], [30, '1 mois / s', '1 month / s'], [365.25, '1 an / s', '1 year / s'], [3652.5, '10 ans / s', '10 years / s']];
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const dateTxt = ms => new Date(ms).toLocaleDateString(lang() === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const when = () => (sameDay(simMs, Date.now()) ? tx('Aujourd’hui', 'Today') : tx(`Le ${dateTxt(simMs)}`, `On ${dateTxt(simMs)}`));
  function updateSolar() {
    const jd = jdOf(simMs), d = new Date(simMs), geos = new Set();
    for (const it of items) {
      if (it.k === 'sun' || !it._g) continue;
      const h = PLANET_IDS.includes(it.id) ? helio(it.id, d) : it.orb ? keplerPos(it.orb, jd) : it.pdata ? probeAt(it.pdata, jd) : null;
      const wasOff = !!it.off; it.off = !h;
      if (h) { it.h = h; it.au = Math.hypot(h.x, h.y, h.z); it.v.set(h.x, h.z, -h.y); it._g.attributes.position.array.set([it.v.x, it.v.y, it.v.z], it._i * 3); }
      if (wasOff !== it.off) { it._g.attributes.size.array[it._i] = visible(it) ? sizeOf(it) : 0; it._g.attributes.size.needsUpdate = true; }
      geos.add(it._g);
    }
    for (const g of geos) g.attributes.position.needsUpdate = true;
    if (selected) { if (selected.off) select(null, false); else ring.position.copy(selected.v); }
    labelsCache = null; dirty = true; drawTimeLabel();
  }
  const timeLabel = el('span', { class: 'm3-date' }); // pas de zone « live » : la date change à chaque image quand le temps avance
  function drawTimeLabel() { timeLabel.textContent = dateTxt(simMs); }
  function setTime(ms) { simMs = Math.min(T_MAX, Math.max(T_MIN, ms)); updateSolar(); }
  function drawTime() {
    if (level.k !== 'solar') { timeBar.hidden = true; playing = 0; return; }
    timeBar.hidden = false;
    const btn = (text, label, fn, extra = {}) => el('button', { type: 'button', class: 'btn', onclick: fn, text, 'aria-label': label, ...extra });
    const play = dir => () => { playing = playing === dir ? 0 : dir; drawTime(); if (!playing) drawPanel(); };
    const sel = el('select', { class: 'm3-speed', 'aria-label': tx('Vitesse du temps', 'Time speed'), onchange: e => { speedDays = Number(e.target.value); } },
      SPEEDS.map(([v, fr, en]) => el('option', { value: v, text: tx(fr, en), selected: v === speedDays })));
    const date = el('input', { type: 'date', class: 'm3-dateinput', min: '1800-01-01', max: '2050-12-31', value: new Date(simMs).toISOString().slice(0, 10), 'aria-label': tx('Choisir une date', 'Choose a date'),
      onchange: e => { const ms = Date.parse(`${e.target.value}T12:00:00Z`); if (Number.isFinite(ms)) { playing = 0; setTime(ms); drawTime(); drawPanel(); } } });
    timeBar.replaceChildren(el('span', { class: 'gm-lbl', text: tx('Date :', 'Date:') }), timeLabel,
      btn('⏪', tx('Remonter le temps', 'Go back in time'), play(-1), { 'aria-pressed': String(playing === -1) }),
      btn(playing ? '⏸' : '▶', playing ? tx('Pause', 'Pause') : tx('Faire avancer le temps', 'Run time forward'), playing ? play(playing) : play(1), { 'aria-pressed': String(playing === 1) }),
      sel, date,
      btn(tx('Aujourd’hui', 'Today'), tx('Revenir à aujourd’hui', 'Back to today'), () => { playing = 0; setTime(Date.now()); drawTime(); drawPanel(); }));
    drawTimeLabel();
  }
  let gcArrow = null, orbitLines = [], selOrbit = null;
  function applyFilter() {
    try { localStorage.setItem(FKEY, JSON.stringify([...hidden])); } catch { /* navigation privée */ }
    const geos = new Set();
    for (const it of items) if (it._g) { it._g.attributes.size.array[it._i] = visible(it) ? sizeOf(it) : 0; geos.add(it._g); }
    for (const g of geos) g.attributes.size.needsUpdate = true;
    if (gcArrow) gcArrow.visible = !hidden.has('b');
    for (const [l, k] of orbitLines) l.visible = !hidden.has(k);
    if (selected && !visible(selected)) select(null, false);
    labelsCache = null; dirty = true; drawFilters();
  }
  function drawFilters() {
    if (level.k !== 'milkyway' && level.k !== 'solar') { filters.hidden = true; return; }
    filters.hidden = false;
    const count = {}; for (const it of items) { const c = catOf(it); if (c) count[c] = (count[c] ?? 0) + 1; }
    const shown = CATS.filter(([k]) => count[k]);
    const btn = (text, fn, extra = {}) => el('button', { type: 'button', class: 'btn', onclick: fn, text, ...extra });
    filters.replaceChildren(el('span', { class: 'gm-lbl', text: tx('Afficher :', 'Show:') }),
      ...shown.map(([k, fr, en]) => btn(`${hidden.has(k) ? '○' : '●'} ${tx(fr, en)} (${count[k].toLocaleString(lang())})`,
        () => { hidden.has(k) ? hidden.delete(k) : hidden.add(k); applyFilter(); }, { 'aria-pressed': String(!hidden.has(k)), class: `btn m3-cat${hidden.has(k) ? ' off' : ''}` })),
      btn(tx('Tout afficher', 'Show all'), () => { hidden.clear(); applyFilter(); }),
      btn(tx('Tout masquer', 'Hide all'), () => { for (const [k] of CATS) hidden.add(k); applyFilter(); }));
  }

  function addPoints(list, mapPos) {
    const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3), size = new Float32Array(list.length);
    list.forEach((p, i) => { const v = mapPos(p); p.v = v; pos.set([v.x, v.y, v.z], i * 3); col.set(p.color ?? colorOf(p), i * 3); size[i] = sizeOf(p); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    list.forEach((p, i) => { p._g = g; p._i = i; });
    const pts = new THREE.Points(g, pointMat); pts.frustumCulled = false; scene.add(pts);
  }
  const circle = (r, color = 0x2b3d63, opacity = 0.6, n = 128) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: n + 1 }, (_, k) => new THREE.Vector3(r * Math.cos(k / n * 2 * Math.PI), 0, r * Math.sin(k / n * 2 * Math.PI)))),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  const band = (r1, r2, color, opacity) => { const m = new THREE.Mesh(new THREE.RingGeometry(r1, r2, 128), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false })); m.rotation.x = -Math.PI / 2; return m; };

  // ---------- Système solaire : petits corps, planètes naines, lunes, sondes (public/data/systeme-solaire-3d.json) ----------
  const solarP = fetchJson('/data/systeme-solaire-3d.json').then(d => {
    if (!d) return null;
    d.moonsOf = {}; for (const [id, n, nf, parent, sma, r] of d.moons) (d.moonsOf[parent] ??= []).push({ id, n, nf: nf || null, k: 'm', sma, r, parent });
    solarEntries = [...d.bodies.map(b => ({ id: b[0], n: b[1], nf: b[2] || null, k: b[3] })), ...d.probes.map(p => ({ id: p.id, n: p.name, nf: p.name_fr, k: 'sc' })),
      ...d.moons.map(m => ({ id: m[0], n: m[1], nf: m[2] || null, k: 'm', parent: m[3] }))];
    solarById = new Map(solarEntries.map(e => [e.id, e]));
    return d;
  });
  let solarEntries = [], solarById = new Map();
  const toSceneAU = h => new THREE.Vector3(h.x, h.z, -h.y); // écliptique → scène (même échange d'axes que les planètes)
  const orbitLine = (pts, color, opacity) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(toSceneAU)), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  const PIONEER = { 'mission-pioneer-10': ['2003', '2003'], 'mission-pioneer-11': ['1995', '1995'] };

  // ---------- niveaux ----------
  const levelName = lv => lv.k === 'universe' ? tx('Univers proche', 'Nearby universe') : lv.k === 'milkyway' ? tx('Voie lactée', 'Milky Way') : lv.k === 'solar' ? tx('Système solaire', 'Solar System')
    : lv.k === 'moons' ? tx(`Lunes de ${name(planetLike(lv.id))}`, `Moons of ${name(planetLike(lv.id))}`)
    : lv.k === 'galaxy' ? name(byId.get(lv.id)) : tx(`Système de ${name(byId.get(lv.id))}`, `${name(byId.get(lv.id))} system`);
  const parentOf = lv => (lv.k === 'universe' ? null : lv.k === 'milkyway' || lv.k === 'galaxy' ? { k: 'universe' } : lv.k === 'moons' ? { k: 'solar' } : { k: 'milkyway' });
  const planetLike = id => (PLANET_IDS.includes(id) ? { n: id[0].toUpperCase() + id.slice(1), nf: PLANET_FR[id] } : solarById.get(id) ?? { n: id, nf: null });
  const trail = lv => { const t = []; for (let x = lv; x; x = parentOf(x)) t.unshift(x); return t; };

  async function setLevel(lv, { select: selId = null, travel = true } = {}) {
    const token = ++levelToken; gcArrow = null; orbitLines = []; selOrbit = null;
    level = lv; scene = new THREE.Scene(); labelsCache = null; selected = null; anim = null;
    // le ciel de Gaia est le ciel vu de l'intérieur de la Voie lactée, depuis le Soleil : il n'apparaît qu'aux niveaux Voie lactée et
    // Système solaire. Hors de notre galaxie (Univers proche, autres galaxies) et autour d'une autre étoile, le fond reste noir.
    if (lv.k === 'milkyway' || lv.k === 'solar' || lv.k === 'moons') scene.add(sky);
    // hors de la Voie lactée : le fond montre les autres galaxies, chacune dans sa vraie direction
    else if (lv.k === 'universe' || lv.k === 'galaxy') scene.add(galSky);
    skyMat.uniforms.toGal.value = lv.k === 'moons' ? SOLAR_TO_GAL : SCENE_TO_GAL; camera.near = 0.001;
    if (lv.k === 'universe') {
      // galaxies seulement, Voie lactée au centre ; distances compressées pour tout faire tenir
      pointMat.uniforms.uScale.value = 900;
      items = [{ ...MW }, ...galaxies];
      addPoints(items, p => (p.k === 'mw' ? new THREE.Vector3() : new THREE.Vector3(...compress([p.pos.x, p.pos.y, p.pos.z]))));
      for (const r of [1000, 2000, 3000]) scene.add(circle(r));
      camera.position.set(1800, 1500, 3600); controls.target.set(0, 0, 0); camera.near = 0.5;
    } else if (lv.k === 'milkyway') {
      // tout ce que l'encyclopédie contient dans notre galaxie, à sa vraie distance (années-lumière)
      pointMat.uniforms.uScale.value = 260;
      items = [SUN(), ...inside];
      addPoints(items, p => p.pos.clone());
      for (const r of [100, 1000, 10000]) scene.add(circle(r));
      const gc = data.directions.find(d => d[0] === 'sagittarius-a');
      if (gc) { // Sagittarius A* : direction seule (distance absente des données)
        const dir = new THREE.Vector3(gc[3], gc[4], gc[5]).normalize(), len = 2000;
        gcArrow = new THREE.ArrowHelper(dir, new THREE.Vector3(), len, 0xb07cff, len * 0.08, len * 0.04); scene.add(gcArrow);
        items.push({ id: 'sagittarius-a', n: 'Sagittarius A*', nf: null, k: 'b', v: dir.clone().multiplyScalar(len), dirOnly: true });
      }
      // galaxies visibles à l'œil nu dans le fond (ciel de Gaia) : on les nomme, en précisant qu'elles sont HORS de la Voie lactée.
      // Pas de point : seulement une étiquette posée dans leur vraie direction, sur le fond, qui suit la caméra comme lui.
      for (const id of BG_GALAXIES) { const g = byId.get(id); if (g) items.push({ ...g, bg: true, dir: g.pos.clone().normalize(), v: new THREE.Vector3() }); }
      camera.position.set(120, 90, 260); controls.target.set(0, 0, 0);
    } else if (lv.k === 'solar') {
      skyMat.uniforms.toGal.value = SOLAR_TO_GAL; pointMat.uniforms.uScale.value = 40;
      const now = new Date(simMs);
      for (const id of PLANET_IDS) { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(orbitPoints(id, now, 240).map(h => new THREE.Vector3(h.x, h.z, -h.y))), new THREE.LineBasicMaterial({ color: 0x3b5687, transparent: true, opacity: 0.8 })); l.userData.id = id; scene.add(l); }
      items = [{ ...SUN(), size: 18 }, ...PLANET_IDS.map(id => { const h = helio(id, now); return { id, n: id[0].toUpperCase() + id.slice(1), nf: PLANET_FR[id], k: id === 'pluto' ? 'dp' : 'p', h, au: Math.hypot(h.x, h.y, h.z), color: new THREE.Color(PLANET_COLOR[id]).toArray(), size: 9 }; })];
      const sd = await solarP; if (token !== levelToken) return;
      if (sd) {
        const jd = jdOf(+now);
        for (const it of items) if (it.k !== 'sun') it.nMoons = sd.moonsOf[it.id]?.length ?? 0;
        // petits corps et planètes naines : position du jour calculée à partir de leur orbite (JPL Small-Body Database)
        for (const [id, n, nf, k, ...orbit] of sd.bodies) {
          const h = keplerPos(orbit, jd); if (!h) continue;
          items.push({ id, n, nf: nf || null, k, h, au: Math.hypot(h.x, h.y, h.z), orb: orbit, nMoons: sd.moonsOf[id]?.length ?? 0, size: k === 'dp' ? 8 : k === 'is' ? 6 : k === 'co' ? 3.4 : 2.6 });
          if (k === 'dp') { const l = orbitLine(keplerOrbit(orbit, 360), 0x6b5a45, 0.7); scene.add(l); orbitLines.push([l, 'dp']); }
        }
        // sondes : positions JPL Horizons du jour (interpolées entre deux jours)
        for (const p of sd.probes) { const h = probeAt(p, jd); items.push({ id: p.id, n: p.name, nf: p.name_fr, k: 'sc', h: h ?? { x: 0, y: 0, z: 0 }, off: !h, au: h ? Math.hypot(h.x, h.y, h.z) : 0, page: p.page, pdata: p, size: 7 }); }
        // l'orbite de Pluton est dessinée avec les planètes : elle suit le filtre « planètes naines »
        const plutoLine = scene.children.find(c => c.userData.id === 'pluto'); if (plutoLine) orbitLines.push([plutoLine, 'dp']);
      }
      addPoints(items, p => (p.h ? new THREE.Vector3(p.h.x, p.h.z, -p.h.y) : new THREE.Vector3()));
      camera.position.set(0, 28, 48); controls.target.set(0, 0, 0);
    } else if (lv.k === 'galaxy') {
      // gros plan sur une autre galaxie, à sa vraie taille, avec ses voisines (positions réelles, centrées sur elle)
      // voisinage : 20 fois le diamètre de la galaxie (au moins 200 000 a.l.) — Petit Nuage pour le Grand Nuage, M 32, M 110 et le Triangle pour Andromède
      const g = byId.get(lv.id), R = Math.max(2e5, (g.size_ly || 0) * 20);
      pointMat.uniforms.uScale.value = Math.max(2000, g.size_ly || 20000) * 2;
      const near = galaxies.filter(p => p.pos.distanceTo(g.pos) < R);
      items = [...near];
      if (g.pos.length() < R) items.push({ ...SUN(), n: 'Sun (in the Milky Way)', nf: 'Soleil (dans la Voie lactée)', pos: new THREE.Vector3() });
      addPoints(items, p => p.pos.clone().sub(g.pos));
      for (const p of near) if (p.size_ly) scene.add(glow(p.v, p.size_ly));
      // cadrage : la galaxie et au moins sa voisine la plus proche (ex. le Petit Nuage pour le Grand Nuage de Magellan)
      const nearest = Math.min(...items.filter(p => p.id !== g.id).map(p => p.v.length()), Infinity);
      const d = Math.max(Math.max(g.size_ly || 20000, 5000) * 2.4, Number.isFinite(nearest) ? nearest * 1.6 : 0);
      camera.position.set(d * 0.4, d * 0.35, d); controls.target.set(0, 0, 0); camera.near = 1;
    } else if (lv.k === 'moons') {
      // une planète (ou planète naine) et ses lunes : orbites à leur vraie taille (demi-grand axe), en milliers de km.
      // Les positions des lunes sur leur orbite ne sont pas calculées, et les orbites sont dessinées à plat.
      const sd = await solarP; if (token !== levelToken) return;
      const moons = sd?.moonsOf[lv.id] ?? [], R = (sd?.radius[lv.id] ?? 0) / 1000, U = 1000;
      const big = moons.filter(m => m.r >= 200).map(m => m.sma / U), frame = Math.max(R * 4, ...(big.length ? big : moons.map(m => m.sma / U)), 1);
      pointMat.uniforms.uScale.value = frame * 1.5;
      const pl = planetLike(lv.id);
      items = [{ id: lv.id, n: pl.n, nf: pl.nf, k: PLANET_IDS.includes(lv.id) && lv.id !== 'pluto' ? 'p' : 'dp', size: 16, a: frame * 0.3, color: PLANET_COLOR[lv.id] ? new THREE.Color(PLANET_COLOR[lv.id]).toArray() : null }];
      if (R > 0) { const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshBasicMaterial({ color: PLANET_COLOR[lv.id] ?? 0x8a7a66, transparent: true, opacity: 0.5, side: THREE.DoubleSide })); disc.rotation.x = -Math.PI / 2; scene.add(disc); }
      // angle sur l'orbite : arbitraire mais stable (tiré du nom), pour ne pas aligner toutes les lunes
      const angle = id => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 3600) / 3600 * 2 * Math.PI; };
      for (const m of moons) {
        const a = m.sma / U, t = angle(m.id);
        scene.add(circle(a, 0x3b5687, m.r >= 200 ? 0.85 : 0.14, 128));
        items.push({ ...m, a, size: m.r >= 1000 ? 9 : m.r >= 200 ? 7 : 4.5, h: { x: a * Math.cos(t), y: a * Math.sin(t) } });
      }
      level.nMoons = moons.length; level.frame = frame;
      addPoints(items, p => (p.h ? new THREE.Vector3(p.h.x, 0, -p.h.y) : new THREE.Vector3()));
      const d = frame * 1.9; camera.position.set(0, d * 0.8, d); controls.target.set(0, 0, 0); camera.near = 0.0001;
    } else if (lv.k === 'system') {
      await buildSystem(lv.id, token); if (token !== levelToken) return;
    }
    camera.updateProjectionMatrix();
    scene.add(ring); ring.visible = false;
    drawCrumbs(); drawHint(); drawTours(); drawTime(); dirty = true;
    const it = selId ? items.find(p => p.id === selId) : lv.k === 'universe' ? items[0] : null;
    if (it && catOf(it) && (lv.k === 'milkyway' || lv.k === 'solar')) hidden.delete(catOf(it));
    applyFilter();
    if (it) select(it, travel && !!selId); else drawPanel();
  }

  // une étoile et ses exoplanètes : orbites dessinées comme des cercles de rayon = demi-grand axe (UA), zone habitable en vert
  async function buildSystem(starId, token) {
    const star = byId.get(starId), o = await fetchJson(`/data/o/${encodeURIComponent(starId)}.json`);
    const ids = (o?.related ?? []).filter(r => r.rel === 'planet').map(r => r.id);
    const planets = (await Promise.all(ids.map(id => fetchJson(`/data/o/${encodeURIComponent(id)}.json`)))).filter(Boolean);
    if (token !== levelToken) return;
    const withA = planets.filter(p => p.props?.sma?.v > 0).sort((a, b) => a.props.sma.v - b.props.sma.v);
    // cadrage sur les planètes elles-mêmes (TRAPPIST-1 : toutes à moins de 0,07 UA) ; l'orbite terrestre reste visible en dézoomant
    const maxA = withA.length ? Math.max(...withA.map(p => p.props.sma.v)) : 1;
    pointMat.uniforms.uScale.value = maxA * 1.5;
    const hzP = planets.find(p => p.props?.hz_inner?.v > 0 && p.props?.hz_outer?.v > p.props.hz_inner.v);
    if (hzP) scene.add(band(hzP.props.hz_inner.v, hzP.props.hz_outer.v, 0x5ed6a4, 0.18));
    scene.add(circle(1, 0x6ea8ff, 0.45)); // orbite de la Terre (1 UA), pour comparer
    items = [{ id: starId, n: star.n, nf: star.nf, k: 's', teff: star.teff, size: 18, pos: new THREE.Vector3(), dist: star.dist, np: star.np }];
    withA.forEach((p, i) => {
      const a = p.props.sma.v, ang = (i / Math.max(1, withA.length)) * 2 * Math.PI + 0.6; // position sur l'orbite : arbitraire (non calculée)
      scene.add(circle(a, 0x3b5687, 0.85));
      items.push({ id: p.id, n: p.name, nf: p.nameFr ?? null, k: 'x', a, size: 8, h: { x: a * Math.cos(ang), y: a * Math.sin(ang) } });
    });
    addPoints(items, p => (p.h ? new THREE.Vector3(p.h.x, 0, -p.h.y) : new THREE.Vector3()));
    level.noOrbit = planets.length - withA.length; level.hz = !!hzP;
    const d = maxA * 2.6; camera.position.set(0, d * 0.75, d); controls.target.set(0, 0, 0); camera.near = 0.0001;
  }

  // entrer dans un niveau : la caméra plonge vers l'objet, puis le nouveau niveau s'affiche
  function enter(lv, target, opts) {
    if (reduced || !target) { setLevel(lv, opts); return; }
    const dist = camera.position.distanceTo(target);
    anim = { t0: performance.now(), dur: 900, fromP: camera.position.clone(), toP: target.clone().add(camera.position.clone().sub(target).normalize().multiplyScalar(dist * 0.03)), fromT: controls.target.clone(), toT: target.clone(), done: () => setLevel(lv, opts) };
  }

  // ---------- sélection, voyage ----------
  const easing = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  function flyTo(target, distance) {
    const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1e-12) dir.set(0.3, 0.3, 1);
    const toPos = target.clone().add(dir.normalize().multiplyScalar(distance));
    if (reduced) { camera.position.copy(toPos); controls.target.copy(target); dirty = true; return; }
    anim = { t0: performance.now(), dur: 1600, fromP: camera.position.clone(), toP: toPos, fromT: controls.target.clone(), toT: target.clone() };
  }
  function travelDistance(it) {
    switch (level.k) {
      case 'universe': return it.k === 'mw' ? 900 : Math.max(60, it.v.length() * 0.15);
      case 'milkyway': return it.dirOnly ? 400 : Math.max(0.5, Math.min(800, (it.dist || 10) * 0.08));
      case 'solar': return Math.max(0.6, (it.au ?? 1) * 0.35);
      case 'galaxy': return Math.max(4000, (it.size_ly || 5000) * 2.2);
      default: return Math.max(0.02, (it.a ?? 0.1) * 0.8);
    }
  }
  function select(it, travel = true) {
    selected = it; ring.visible = !!it; if (it) ring.position.copy(it.v);
    if (selOrbit) { scene.remove(selOrbit); selOrbit = null; }
    if (it?.orb && it.k !== 'dp' && level.k === 'solar') { selOrbit = orbitLine(keplerOrbit(it.orb, 512), 0xf2c261, 0.55); scene.add(selOrbit); }
    if (it && travel && !it.bg) flyTo(it.v, travelDistance(it));
    drawPanel(); dirty = true;
  }
  // trouver un astre où qu'il soit : on se place au bon niveau, puis on le sélectionne
  function goTo(id) {
    if (PLANET_IDS.includes(id)) { setLevel({ k: 'solar' }, { select: id }); return; }
    const se = solarById.get(id);
    if (se) { if (catOf(se)) hidden.delete(catOf(se)); setLevel(se.k === 'm' ? { k: 'moons', id: se.parent } : { k: 'solar' }, { select: id }); return; }
    if (id === 'sun') { setLevel({ k: 'milkyway' }, { select: 'sun' }); return; }
    const p = byId.get(id); if (!p) return;
    setLevel({ k: p.k === 'g' ? 'universe' : 'milkyway' }, { select: id });
  }

  // clic : l'astre le plus proche du pointeur à l'écran (fonctionne aussi au doigt)
  let down = null;
  renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    const r = renderer.domElement.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, tol = e.pointerType === 'touch' ? 24 : 14;
    let best = null, bd = tol; const v = new THREE.Vector3();
    for (const it of items) {
      if (!visible(it)) continue;
      v.copy(it.v).project(camera); if (v.z > 1 || v.z < -1) continue;
      const d = Math.hypot((v.x + 1) / 2 * r.width - mx, (1 - v.y) / 2 * r.height - my);
      if (d < bd) { bd = d; best = it; }
    }
    if (best) select(best, false);
  });
  renderer.domElement.addEventListener('dblclick', () => { if (selected) select(selected, true); });

  // voyage libre : avancer / reculer (clavier, ou boutons maintenus au doigt) ; flèches gauche / droite : tourner autour
  const held = new Set();
  const step = sign => { const len = camera.position.distanceTo(controls.target), s = Math.max(len * 0.04, 1e-4) * sign;
    const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); camera.position.addScaledVector(fwd, s); controls.target.addScaledVector(fwd, s); dirty = true; };
  const orbit = a => { const off = camera.position.clone().sub(controls.target); off.applyAxisAngle(new THREE.Vector3(0, 1, 0), a); camera.position.copy(controls.target).add(off); dirty = true; };
  renderer.domElement.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'w', 'z'].includes(k)) { held.add('f'); e.preventDefault(); }
    else if (['arrowdown', 's'].includes(k)) { held.add('b'); e.preventDefault(); }
    else if (['arrowleft', 'q', 'a'].includes(k)) { orbit(0.08); e.preventDefault(); }
    else if (['arrowright', 'd'].includes(k)) { orbit(-0.08); e.preventDefault(); }
    else if (k === 'backspace') { const p = parentOf(level); if (p) { setLevel(p); e.preventDefault(); } }
    else if (k === 'escape') select(null, false);
  });
  renderer.domElement.addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (['arrowup', 'w', 'z'].includes(k)) held.delete('f'); if (['arrowdown', 's'].includes(k)) held.delete('b'); });
  const holdBtn = (label, aria, key) => { const b = el('button', { type: 'button', class: 'btn m3-mv', 'aria-label': aria, text: label });
    const on = e => { e.preventDefault(); held.add(key); b.setPointerCapture?.(e.pointerId); }, off = () => held.delete(key);
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(key === 'f' ? 1 : -1); } });
    return b; };

  // ---------- panneau d'information (résumé de la fiche + bouton pour entrer au niveau suivant) ----------
  const fiche = new Map();
  const getFiche = async id => { if (!fiche.has(id)) fiche.set(id, await fetchJson(`/data/o/${encodeURIComponent(id)}.json`)); return fiche.get(id); };
  function enterButton(it) {
    const b = (text, fn) => el('button', { type: 'button', class: 'btn primary m3-enter', onclick: fn, text });
    if (it.bg) return b(tx('Aller la voir (Univers proche) →', 'Go and see it (Nearby universe) →'), () => goTo(it.id));
    if (it.k === 'mw') return b(tx('Entrer dans la Voie lactée →', 'Enter the Milky Way →'), () => enter({ k: 'milkyway' }, it.v));
    if (it.k === 'g' && level.k === 'universe') return b(tx('Voir de plus près →', 'Take a closer look →'), () => enter({ k: 'galaxy', id: it.id }, it.v));
    if (it.k === 'sun' && level.k === 'milkyway') return b(tx('Entrer dans le Système solaire →', 'Enter the Solar System →'), () => enter({ k: 'solar' }, it.v));
    if (it.nMoons && level.k === 'solar') return b(tx(`Voir ses ${it.nMoons} lune${it.nMoons > 1 ? 's' : ''} →`, `See its ${it.nMoons} moon${it.nMoons > 1 ? 's' : ''} →`), () => enter({ k: 'moons', id: it.id }, it.v));
    if (it.np && level.k === 'milkyway') return b(tx(`Voir ses ${it.np} planète${it.np > 1 ? 's' : ''} →`, `See its ${it.np} planet${it.np > 1 ? 's' : ''} →`), () => enter({ k: 'system', id: it.id }, it.v));
    return '';
  }
  async function drawPanel() {
    const it = selected, L = lang(), T_ = T[L];
    if (!it) { panel.replaceChildren(el('p', { class: 'm3-empty', text: tx('Touchez ou cliquez un astre, cherchez-le, ou choisissez un voyage proposé.', 'Tap or click an object, search for it, or pick a suggested trip.') })); return; }
    const head = [el('button', { type: 'button', class: 'm3-close', 'aria-label': tx('Fermer la fiche', 'Close the panel'), onclick: () => select(null, false), text: '✕' }),
      el('p', { class: 'm3-kind', text: kindLabel(it.k) }), el('h2', { class: 'm3-name', text: name(it) })];
    const facts = [];
    if (it.k === 'mw') facts.push(tx('Notre galaxie. Le Soleil et tous les astres de l’encyclopédie, sauf les autres galaxies, s’y trouvent.', 'Our galaxy. The Sun and every object in the encyclopedia, except the other galaxies, are inside it.'));
    else if (it.bg) facts.push(tx(`Cette galaxie ne fait pas partie de la Voie lactée. On la voit dans le fond parce qu’il s’agit d’une photo du ciel prise depuis le Système solaire, mais elle est beaucoup plus loin que toutes ces étoiles : à environ ${Number(it.dist.toPrecision(2)).toLocaleString(lang())} années-lumière.`, `This galaxy is not part of the Milky Way. It appears in the background because that is a picture of the sky taken from the Solar System, but it lies far beyond all these stars: about ${Number(it.dist.toPrecision(2)).toLocaleString(lang())} light-years away.`));
    else if (it.dirOnly) facts.push(tx('Centre de la Voie lactée. Sa direction est connue, mais sa distance ne figure pas dans les données de l’encyclopédie : la flèche montre seulement la direction.', 'Centre of the Milky Way. Its direction is known, but its distance is not in the encyclopedia’s data: the arrow only shows the direction.'));
    else if (it.orb) facts.push(tx(`${when()} à ${fmt(it.au)} UA du Soleil (position calculée à partir de son orbite, JPL Small-Body Database ; l’attraction des planètes est négligée).`, `${when()} ${fmt(it.au)} AU from the Sun (position computed from its orbit, JPL Small-Body Database; planetary perturbations are ignored).`));
    else if (it.k === 'sc') {
      facts.push(tx(`${when()} à ${fmt(it.au)} UA du Soleil (position calculée par JPL Horizons, NASA).`, `${when()} ${fmt(it.au)} AU from the Sun (position computed by JPL Horizons, NASA).`));
      if (PIONEER[it.id]) facts.push(tx(`La NASA n’a plus de contact avec cette sonde depuis ${PIONEER[it.id][0]} : sa position est celle que donne sa trajectoire.`, `NASA has had no contact with this probe since ${PIONEER[it.id][1]}: its position is the one given by its trajectory.`));
    }
    else if (it.k === 'm') facts.push(tx(`Orbite autour de ${name(planetLike(it.parent))} à ${fmt(it.sma)} km (demi-grand axe).`, `Orbits ${name(planetLike(it.parent))} at ${fmt(it.sma)} km (semi-major axis).`));
    else if (it.k === 'p' || it.k === 'dp') facts.push(tx(`${when()} à ${fmt(it.au)} UA du Soleil (position calculée, éléments orbitaux du JPL).`, `${when()} ${fmt(it.au)} AU from the Sun (computed position, JPL orbital elements).`));
    else if (it.k === 'x') facts.push(tx(`Orbite : ${fmt(it.a)} UA de son étoile (demi-grand axe).`, `Orbit: ${fmt(it.a)} AU from its star (semi-major axis).`));
    else if (it.k !== 'sun' && !it.bg) facts.push(tx(`À environ ${fmt(it.dist)} années-lumière du Soleil.`, `About ${fmt(it.dist)} light-years from the Sun.`));
    if (it.k === 'g' && it.size_ly) facts.push(tx(`Taille : environ ${fmt(it.size_ly)} années-lumière (d’après sa taille dans le ciel et sa distance).`, `Size: about ${fmt(it.size_ly)} light-years (from its size in the sky and its distance).`));
    if (it.k === 'g' && level.k === 'galaxy') facts.push(tx('L’encyclopédie ne contient pas encore d’astre individuel situé dans cette galaxie.', 'The encyclopedia does not yet contain any individual object inside this galaxy.'));
    if (it.np && level.k !== 'system') facts.push(tx(`${it.np} exoplanète${it.np > 1 ? 's' : ''} confirmée${it.np > 1 ? 's' : ''}.`, `${it.np} confirmed exoplanet${it.np > 1 ? 's' : ''}.`));
    const actions = () => el('div', { class: 'm3-actions' }, enterButton(it),
      it.dirOnly || it.bg || it.k === 'mw' ? '' : el('button', { type: 'button', class: 'btn', onclick: () => select(it, true), text: tx('Y aller', 'Go there') }),
      o ? el('a', { class: 'btn', href: `/objet/${encodeURIComponent(it.id)}`, text: tx('Fiche complète', 'Full page') }) : '');
    let o = null;
    panel.replaceChildren(...head, ...facts.map(f => el('p', { text: f })), actions(), it.k === 'mw' ? '' : el('p', { class: 'na', text: tx('Chargement de la fiche…', 'Loading the page…') }));
    if (it.k === 'mw') return;
    o = it.k === 'sc' && !it.page ? null : await getFiche(it.id);
    if (selected !== it) return; // un autre astre a été choisi entre-temps
    const parts = [...head, ...facts.map(f => el('p', { text: f })), actions()];
    if (o) {
      if (o.image?.thumb || o.image?.url) parts.push(el('figure', { class: 'm3-img' }, el('img', { src: o.image.thumb ?? o.image.url, alt: o.image.alt ?? name(it), loading: 'lazy' }), el('figcaption', { class: 'credit', text: `${o.image.credit ?? ''}${o.image.license ? ` · ${o.image.license}` : ''}` })));
      if (o.desc) parts.push(el('p', { class: 'm3-desc', text: o.desc[L] ?? o.desc.fr }), el('p', { class: 'credit', text: T_.reviewNone }));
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
    panel.replaceChildren(...parts);
  }

  // ---------- noms à côté des astres (les plus importants, sans chevauchement) ----------
  let labelsCache = null;
  const important = it => ['p', 'dp', 'x', 'sun', 'mw', 'b', 'g', 'c', 'e', 'sc', 'is'].includes(it.k) || (it.k === 'm' && it.r >= 200) || it.vmag < 1.6 || TOUR_MW.includes(it.id) || TOUR_SYSTEMS.includes(it.id);
  function drawLabels() {
    const r = renderer.domElement.getBoundingClientRect(), placed = [], v = new THREE.Vector3(), out = [];
    labelsCache ??= items.filter(it => important(it) && visible(it));
    const cands = selected && !labelsCache.includes(selected) ? [selected, ...labelsCache] : labelsCache;
    for (const it of cands) {
      v.copy(it.v).project(camera); if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height, w = labelText(it).length * 7 + 8, box = [x + 8, y - 8, x + 8 + w, y + 8];
      if (it !== selected && placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box); out.push(el('span', { class: `m3-lbl k-${it.k}${it === selected ? ' sel' : ''}`, style: `transform:translate(${Math.round(x + 8)}px,${Math.round(y - 8)}px)`, text: labelText(it) }));
      if (out.length >= 45) break;
    }
    labels.replaceChildren(...out);
  }

  // ---------- barre : fil des niveaux, voyages, recherche ----------
  function drawCrumbs() {
    const t = trail(level), parent = parentOf(level);
    crumbs.replaceChildren(
      parent ? el('button', { type: 'button', class: 'btn m3-back', onclick: () => setLevel(parent), text: tx('← Retour', '← Back') }) : '',
      el('ol', { class: 'm3-trail' }, t.map((lv, i) => el('li', {}, i === t.length - 1
        ? el('span', { 'aria-current': 'location', text: levelName(lv) })
        : el('button', { type: 'button', class: 'm3-crumb', onclick: () => setLevel(lv), text: levelName(lv) })))));
    where.textContent = levelName(level);
    renderer.domElement.setAttribute('aria-label', tx(`Carte 3D, niveau : ${t.map(levelName).join(' › ')}. Utilisez la recherche ou les voyages proposés pour choisir un astre.`, `3D map, level: ${t.map(levelName).join(' › ')}. Use the search or suggested trips to choose an object.`));
  }
  function drawTours() {
    const btn = (text, fn) => el('button', { type: 'button', class: 'btn', onclick: fn, text });
    tours.replaceChildren(el('span', { class: 'gm-lbl', text: tx('Voyages :', 'Trips:') }),
      btn(tx('☀ Le Soleil', '☀ The Sun'), () => goTo('sun')),
      ...TOUR_MW.filter(id => byId.has(id)).map(id => btn(name(byId.get(id)), () => goTo(id))),
      ...TOUR_SYSTEMS.filter(id => byId.get(id)?.np).map(id => btn(tx(`🪐 Système de ${name(byId.get(id))}`, `🪐 ${name(byId.get(id))} system`), () => setLevel({ k: 'system', id }))),
      ...TOUR_GALAXIES.filter(id => byId.has(id)).map(id => btn(`🌌 ${name(byId.get(id))}`, () => setLevel({ k: 'galaxy', id }, { select: id, travel: false }))));
    move.replaceChildren(holdBtn('▲', tx('Avancer', 'Move forward'), 'f'), holdBtn('▼', tx('Reculer', 'Move back'), 'b'));
    search.placeholder = tx('Chercher un astre (Bételgeuse, Gaia BH1, Mars…)', 'Search an object (Betelgeuse, Gaia BH1, Mars…)');
  }
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const planetEntries = PLANET_IDS.map(id => ({ id, n: id[0].toUpperCase() + id.slice(1), nf: PLANET_FR[id], k: id === 'pluto' ? 'dp' : 'p' }));
  search.addEventListener('input', () => {
    const q = norm(search.value.trim());
    if (q.length < 2) { results.replaceChildren(); return; }
    const match = p => norm(p.n).includes(q) || (p.nf && norm(p.nf).includes(q));
    const hits = [...planetEntries.filter(match), ...solarEntries.filter(match).sort((a, b) => (norm(name(a)).startsWith(q) ? 0 : 1) - (norm(name(b)).startsWith(q) ? 0 : 1)), ...all.filter(match).sort((a, b) => (norm(name(a)).startsWith(q) ? 0 : 1) - (norm(name(b)).startsWith(q) ? 0 : 1) || a.dist - b.dist)].slice(0, 8);
    results.replaceChildren(...hits.map(p => el('li', {}, el('button', { type: 'button', class: 'm3-res', onclick: () => { results.replaceChildren(); search.value = ''; goTo(p.id); renderer.domElement.focus({ preventScroll: true }); } },
      el('b', { text: name(p) }), el('small', { text: ` · ${kindLabel(p.k)}${p.dist ? ` · ${fmt(p.dist)} ${tx('a.l.', 'ly')}` : ''}` })))));
    if (!hits.length) results.replaceChildren(el('li', { class: 'na', text: tx('Aucun astre placé sur la carte ne correspond.', 'No object on the map matches.') }));
  });
  function drawHint() {
    const nav = tx('Glisser : tourner · molette ou pincer : zoomer · ▲ ▼ ou flèches : voyager.', 'Drag: rotate · wheel or pinch: zoom · ▲ ▼ or arrows: travel.');
    const H = {
      universe: tx(`Les ${galaxies.length} galaxies de l’encyclopédie, autour de la nôtre (la Voie lactée, au centre). Échelle compressée : les directions sont exactes, mais les distances sont resserrées pour faire tenir les plus lointaines. Choisissez une galaxie puis « Voir de plus près », ou entrez dans la Voie lactée.${galCount ? ` En fond : ${galCount.toLocaleString('fr')} galaxies réelles (SIMBAD), chacune dans sa vraie direction vue de la Terre ; la bande presque vide est la partie du ciel que notre propre galaxie cache derrière ses étoiles et sa poussière (la « zone d’évitement »).` : ''}`, `The encyclopedia’s ${galaxies.length} galaxies, around ours (the Milky Way, at the centre). Compressed scale: directions are exact, but distances are squeezed to fit the farthest. Choose a galaxy then “Take a closer look”, or enter the Milky Way.${galCount ? ` Background: ${galCount.toLocaleString('en')} real galaxies (SIMBAD), each in its true direction as seen from Earth; the nearly empty band is the part of the sky that our own galaxy hides behind its stars and dust (the “zone of avoidance”).` : ''}`),
      milkyway: tx(`Vous êtes dans la Voie lactée : ces ${inside.length.toLocaleString('fr')} astres font tous partie de notre galaxie et n’en occupent qu’une petite partie, autour du Soleil. Vraies distances, couleur selon la température. Cercles : 100, 1 000 et 10 000 années-lumière.`, `You are inside the Milky Way: these ${inside.length.toLocaleString('en')} objects all belong to our galaxy and fill only a small part of it, around the Sun. True distances, coloured by temperature. Circles: 100, 1,000 and 10,000 light-years.`),
      solar: tx('Positions calculées pour la date affichée (barre « Date » : faire avancer ou reculer le temps, de 1800 à 2050) : planètes (éléments orbitaux du JPL), planètes naines, astéroïdes, comètes et objets de la ceinture de Kuiper (orbites du JPL Small-Body Database), sondes (JPL Horizons). Les sondes n’apparaissent que sur les 60 jours couverts par leurs données. Loin d’aujourd’hui, les positions des petits corps deviennent approximatives (attraction des planètes négligée). Touchez un petit corps pour voir son orbite, une planète pour voir ses lunes. Les tailles des points ne sont pas à l’échelle.', 'Positions computed for the date shown (“Date” bar: run time forward or back, from 1800 to 2050): planets (JPL orbital elements), dwarf planets, asteroids, comets and Kuiper belt objects (JPL Small-Body Database orbits), probes (JPL Horizons). Probes only appear during the 60 days covered by their data. Far from today, small-body positions become approximate (planetary perturbations ignored). Tap a small body to see its orbit, a planet to see its moons. Dot sizes are not to scale.'),
      moons: tx(`${level.nMoons ?? 0} lune(s) connue(s), sur des orbites à leur vraie taille (demi-grand axe, Système solaire OpenData) ; disque coloré : la planète à sa vraie taille. Les lunes sont placées à un endroit quelconque de leur orbite (position actuelle non calculée) et toutes les orbites sont dessinées à plat.`, `${level.nMoons ?? 0} known moon(s), on orbits at their true size (semi-major axis, Système solaire OpenData); coloured disc: the planet at its true size. Moons are placed anywhere on their orbit (current position not computed) and all orbits are drawn flat.`),
      galaxy: tx('Gros plan : la galaxie et ses voisines à leur vraie position et à leur vraie taille (halo = grand axe mesuré ; la forme et l’orientation exactes ne sont pas représentées).', 'Close-up: the galaxy and its neighbours at their true position and size (halo = measured major axis; exact shape and orientation are not shown).'),
      system: tx(`Orbites dessinées comme des cercles dont le rayon est le demi-grand axe (UA) ; cercle bleu : orbite de la Terre (1 UA), pour comparer${level.hz ? ' ; anneau vert : zone habitable calculée' : ''}. Les planètes sont placées à un endroit quelconque de leur orbite : leur position actuelle n’est pas calculée.${level.noOrbit ? ` ${level.noOrbit} planète(s) sans demi-grand axe connu ne sont pas dessinées.` : ''}`, `Orbits drawn as circles whose radius is the semi-major axis (AU); blue circle: Earth’s orbit (1 AU), for comparison${level.hz ? '; green ring: computed habitable zone' : ''}. Planets are placed anywhere on their orbit: their current position is not computed.${level.noOrbit ? ` ${level.noOrbit} planet(s) without a known semi-major axis are not drawn.` : ''}`),
    };
    hint.textContent = `${H[level.k]} ${nav}`;
  }

  // ---------- boucle d'affichage ----------
  function resize() { const w = canvasBox.clientWidth, h = canvasBox.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); dirty = true; }
  new ResizeObserver(resize).observe(canvasBox);
  controls.addEventListener('change', () => { dirty = true; });
  let last = 0, lastT = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
    if (playing && level.k === 'solar') {
      const next = simMs + playing * speedDays * 86400000 * dt;
      if (next <= T_MIN || next >= T_MAX) { playing = 0; drawTime(); }
      setTime(next);
    }
    if (anim) {
      const k = Math.min(1, (t - anim.t0) / anim.dur), e = easing(k);
      camera.position.lerpVectors(anim.fromP, anim.toP, e); controls.target.lerpVectors(anim.fromT, anim.toT, e); dirty = true;
      if (k >= 1) { const done = anim.done; anim = null; done?.(); }
    }
    if (held.has('f')) step(1); if (held.has('b')) step(-1);
    controls.update();
    if (!dirty) return;
    dirty = false;
    sky.position.copy(camera.position); sky.scale.setScalar(camera.far * 0.5);
    galSky.position.copy(camera.position); galSky.scale.setScalar(camera.far * 0.4);
    placeBg(); if (selected?.bg) ring.position.copy(selected.v);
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
    // certains navigateurs (vues intégrées, anciens Safari) refusent ou ignorent la demande : la carte est alors agrandie sur la page
    const fallback = () => { if (!fsEl()) pseudo(true); };
    const p = req.call(root);
    if (p?.then) { p.then(() => setTimeout(fallback, 300), () => pseudo(true)); setTimeout(fallback, 1200); } else setTimeout(fallback, 600);
  }
  function drawFs() { const on = isFull(); fsBtn.textContent = on ? tx('✕ Quitter le plein écran', '✕ Exit full screen') : tx('⛶ Plein écran', '⛶ Full screen'); fsBtn.setAttribute('aria-pressed', String(on)); dirty = true; }
  fsBtn.addEventListener('click', toggleFs);
  document.addEventListener('fullscreenchange', drawFs); document.addEventListener('webkitfullscreenchange', drawFs);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('m3-full')) pseudo(false); });

  drawFs(); resize(); setLevel({ k: 'universe' }); requestAnimationFrame(frame);
  document.addEventListener('langchange', () => { drawFilters(); drawTime(); drawCrumbs(); drawTours(); drawHint(); drawFs(); labelsCache = null; dirty = true; drawPanel(); });
}
