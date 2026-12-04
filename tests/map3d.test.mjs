// Carte 3D (/carte-3d/) : conversion des coordonnées, positions cohérentes avec les fiches, aucun objet sans distance placé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { galLB, toScene, teffToRGB, logRadius, compress, PC_LY } from '../lib/map3d.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const F = join(ROOT, 'public', 'data', 'carte3d.json');
const have = existsSync(F);
const opt = { skip: have ? false : 'public/data/carte3d.json absent (lancer npm run build)' };
const d = have ? JSON.parse(readFileSync(F, 'utf8')) : { points: [], directions: [] };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg} : ${a} au lieu de ${b} (± ${tol})`);

test('coordonnées galactiques : points de référence de l’UAI', () => {
  const gc = galLB(266.40499, -28.93617); // direction du centre galactique (l = 0, b = 0)
  near(Math.min(gc.l, 360 - gc.l), 0, 0.05, 'longitude du centre galactique'); near(gc.b, 0, 0.05, 'latitude du centre galactique');
  near(galLB(192.85948, 27.12825).b, 90, 0.01, 'pôle nord galactique');
  const lmc = galLB(80.894, -69.756); near(lmc.l, 280.47, 0.2, 'longitude du Grand Nuage de Magellan'); near(lmc.b, -32.89, 0.2, 'latitude du Grand Nuage de Magellan');
  // la conversion conserve les distances (simple rotation)
  const p = toScene(123.4, -45.6, 789); near(Math.hypot(...p), 789, 1e-9, 'distance conservée');
});

test('couleurs et échelle compressée', () => {
  const hot = teffToRGB(20000), cool = teffToRGB(3000);
  assert.ok(hot[2] > hot[0] && cool[0] > cool[2], 'étoiles chaudes bleutées, froides orangées');
  assert.ok(logRadius(2.5e6) > logRadius(1.6e5) && logRadius(1.6e5) > logRadius(1000), 'l’ordre des distances est conservé');
  const c = compress([3, 4, 0]); near(c[1] / c[0], 4 / 3, 1e-12, 'direction conservée');
});

test('carte3d.json : objets placés à la distance de leur fiche, valeurs finies', opt, () => {
  assert.ok(d.points.length > 3000);
  const idx = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'index.json'), 'utf8')), byId = new Map(idx.map(c => [c.i, c]));
  let checked = 0;
  for (const p of d.points) {
    const [id, , , k, x, y, z] = p;
    for (const v of [x, y, z]) assert.ok(Number.isFinite(v), `${id} : coordonnée invalide`);
    assert.match(k, /^[swnbdgcer]$/);
    const c = byId.get(id); if (!c?.d) continue;
    const r = Math.hypot(x, y, z); assert.ok(Math.abs(r - c.d) / c.d < 0.002, `${id} : ${r} al sur la carte, ${c.d} al sur la fiche`); checked++;
  }
  assert.ok(checked > 3000, 'distances comparées aux fiches');
  assert.ok(d.sky?.credit && d.sky?.license && d.sky?.source, 'fond de ciel crédité');
  assert.ok(existsSync(join(ROOT, 'public', d.sky.src.replace(/^\//, ''))), 'image du fond présente');
});

test('trous noirs découverts par Gaia présents à leur distance (parallaxe Gaia), Sagittarius A* en direction seule', opt, () => {
  const get = n => d.points.find(p => p[1] === n);
  for (const [n, ly] of [['Gaia BH1', 1576], ['Gaia BH3', 1984]]) { const p = get(n); assert.ok(p, `${n} absent`); assert.equal(p[3], 'b'); near(Math.hypot(p[4], p[5], p[6]), ly, 30, n); }
  assert.ok(get('Gaia BH2'), 'Gaia BH2 absent');
  const sgr = d.directions.find(x => x[0] === 'sagittarius-a'); assert.ok(sgr, 'direction de Sagittarius A* absente');
  near(Math.hypot(sgr[3], sgr[4], sgr[5]), 1, 0.01, 'direction unitaire');
  assert.ok(sgr[3] > 0.99, 'Sagittarius A* est dans la direction du centre galactique (axe x)');
});

const GS = join(ROOT, 'public', 'data', 'ciel-galaxies.json');
test('ciel des galaxies : directions unitaires, magnitudes B ≤ 15 (arrondies), zone d’évitement presque vide', { skip: existsSync(GS) ? false : 'ciel-galaxies.json absent' }, () => {
  const s = JSON.parse(readFileSync(GS, 'utf8'));
  const a = new Int16Array(Uint8Array.from(Buffer.from(s.data, 'base64')).buffer);
  assert.equal(a.length, s.n * 4); assert.ok(s.n > 5000, `${s.n} galaxies`);
  assert.ok(s.source?.url, 'source citée');
  let lowLat = 0;
  for (let i = 0; i < s.n; i++) {
    const [x, y, z, b] = [a[i * 4] / 32767, a[i * 4 + 1] / 32767, a[i * 4 + 2] / 32767, a[i * 4 + 3] / 100];
    near(Math.hypot(x, y, z), 1, 0.001, `galaxie ${i} : direction unitaire`);
    assert.ok(b <= 15 && b > -2, `galaxie ${i} : magnitude B ${b}`);
    if (Math.abs(y) < Math.sin(5 * Math.PI / 180)) lowLat++; // |latitude galactique| < 5°
  }
  // 5° de part et d'autre du plan = 8,7 % du ciel ; la poussière de la Voie lactée en masque l'essentiel
  assert.ok(lowLat / s.n < 0.04, `trop de galaxies dans le plan de la Voie lactée : ${(100 * lowLat / s.n).toFixed(1)} %`);
});

import { keplerPos, probeAt, jdOf } from '../lib/map3d.mjs';
const S3 = join(ROOT, 'public', 'data', 'systeme-solaire-3d.json');
test('petits corps : position de Kepler conforme à JPL Horizons (Cérès, Borisov, 2026-12-04)', { skip: existsSync(S3) ? false : 'systeme-solaire-3d.json absent' }, () => {
  // Horizons, Cérès : x −0,393, y 2,593, z 0,155 UA (écliptique J2000, centre du Soleil)
  const sd = JSON.parse(readFileSync(S3, 'utf8')), c = sd.bodies.find(b => b[0] === 'ceres');
  const q = keplerPos(c.slice(4), jdOf(Date.UTC(2026, 11, 4)));
  near(q.x, -0.393, 0.02, 'Cérès x'); near(q.y, 2.593, 0.02, 'Cérès y'); near(q.z, 0.155, 0.02, 'Cérès z');
  const h = sd.bodies.find(b => b[0] === 'c-2019-q4-borisov'), r = keplerPos(h.slice(4), jdOf(Date.UTC(2026, 11, 4))); // hyperbolique ; Horizons : 0,629 −42,998 −25,200
  near(r.x, 0.629, 0.1, 'Borisov x'); near(r.y, -42.998, 0.1, 'Borisov y'); near(r.z, -25.2, 0.1, 'Borisov z');
  assert.ok(sd.moons.length > 400 && sd.probes.length >= 5, 'lunes et sondes présentes');
});
test('sondes : interpolation entre deux jours, rien hors de la période couverte', () => {
  const p = { jd0: 100, xyz: [[0, 0, 0], [2, 4, 6]] };
  assert.deepEqual(probeAt(p, 100.5), { x: 1, y: 2, z: 3 });
  assert.equal(probeAt(p, 99), null); assert.equal(probeAt(p, 101.5), null);
});
