import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRenderBuffers, hexToRgb, OrbitCamera, project } from '../../src/render/viewMath.ts';

const near = (a: number, b: number, e = 1e-4) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test('telecamera: il bersaglio si proietta al centro dello schermo in ogni vista', () => {
  const cam = new OrbitCamera();
  cam.fit([0, 0, 0, 85, 54, 2], 1.5);
  for (const v of ['iso', 'alto', 'fronte', 'lato'] as const) {
    cam.setView(v);
    const p = project(cam.viewProjection(1.5), cam.target)!;
    near(p[0], 0);
    near(p[1], 0);
    assert.ok(p[2] > -1 && p[2] < 1, `${v}: dentro il frustum`);
  }
});

test('telecamera: dall\'alto +X va a destra e +Y in alto; di fronte +Z in alto', () => {
  const cam = new OrbitCamera();
  cam.target = [0, 0, 0];
  cam.distance = 100;
  cam.setView('alto');
  let m = cam.viewProjection(1);
  assert.ok(project(m, [10, 0, 0])![0] > 0);
  assert.ok(project(m, [0, 10, 0])![1] > 0);
  cam.setView('fronte');
  m = cam.viewProjection(1);
  assert.ok(project(m, [0, 0, 10])![1] > 0);
  assert.ok(project(m, [10, 0, 0])![0] > 0);
});

test('telecamera: rotazione limitata, zoom limitato e che ignora valori non validi', () => {
  const cam = new OrbitCamera();
  cam.rotate(0, 100000);
  assert.ok(cam.pitch <= 89.5);
  cam.rotate(0, -100000);
  assert.ok(cam.pitch >= -89);
  cam.distance = 100;
  cam.zoom(0.0001);
  assert.equal(cam.distance, 5);
  cam.zoom(1e9);
  assert.equal(cam.distance, 5000);
  cam.zoom(NaN);
  cam.zoom(-2);
  assert.equal(cam.distance, 5000);
});

test('telecamera: il pan sposta il bersaglio nel piano dello schermo senza cambiare la distanza', () => {
  const cam = new OrbitCamera();
  cam.target = [0, 0, 0];
  cam.distance = 100;
  cam.setView('alto');
  const before = cam.position;
  cam.pan(100, 0, 500); // trascinando a destra la scena segue il mouse: il bersaglio va a sinistra (−X)
  assert.ok(cam.target[0] < 0);
  near(cam.target[1], 0);
  near(cam.target[2], 0);
  assert.equal(cam.distance, 100);
  assert.ok(cam.position[0] < before[0]);
});

test('telecamera: fit inquadra tutti gli angoli del volume', () => {
  const cam = new OrbitCamera();
  const b = [0, 0, 0, 120, 80, 30] as const;
  for (const aspect of [0.6, 1, 2]) {
    cam.fit(b, aspect);
    cam.setView('iso');
    const m = cam.viewProjection(aspect);
    for (const x of [0, 120]) for (const y of [0, 80]) for (const z of [0, 30]) {
      const p = project(m, [x, y, z])!;
      assert.ok(Math.abs(p[0]) <= 1 && Math.abs(p[1]) <= 1, `aspect ${aspect}: (${x},${y},${z}) → ${p}`);
    }
  }
});

test('buffer: normali di faccia unitarie e rivolte verso l\'esterno; i triangoli degeneri sono saltati', () => {
  // tetraedro orientato verso l'esterno + un triangolo degenere
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 2, 2]);
  const tri = new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2, 4, 4, 4]);
  const b = buildRenderBuffers({ pos, tri });
  assert.equal(b.vertexCount, 12);
  for (let i = 0; i < b.normals.length; i += 3) near(Math.hypot(b.normals[i]!, b.normals[i + 1]!, b.normals[i + 2]!), 1);
  // la faccia z=0 (0,2,1) ha normale −Z
  near(b.normals[2]!, -1);
});

test('colore: esadecimale valido o grigio di riserva', () => {
  assert.deepEqual(hexToRgb('#FF0000'), [1, 0, 0]);
  assert.deepEqual(hexToRgb('rosso'), [0.6, 0.6, 0.6]);
});
