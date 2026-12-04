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
