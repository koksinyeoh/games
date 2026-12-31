import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DAY = 864e5;
const PX = 10;          // scroll pixels per metre of road
const HALF = 3.4;       // half the road width
const AHEAD = 380;      // road drawn past the last stop, fading into fog
const START = 40;       // where the trip's first day (today, or 31 December) sits
const PER_DAY = 2.2;    // metres of road per day
const GAP = 46;         // closest two stops can be
const ACCEL = 8, BRAKE = 13, TOP = 40; // the car: m/s² speeding up, m/s² braking, top speed in m/s (144 km/h)
const COLORS = { playing: '#fa2d48', played: '#30d158' };
const SUN_DIR = new THREE.Vector3(-0.22, 0.045, -1).normalize();
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif';

const roadX = z => 7 * Math.sin(z * 0.011) + 3 * Math.sin(z * 0.029 + 1.7);
const roadDX = z => 0.077 * Math.cos(z * 0.011) + 0.087 * Math.cos(z * 0.029 + 1.7);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- Seasons ---------- */

// Day of the year each season begins: spring 1 Mar, summer 1 Jun, autumn 1 Sep, winter 1 Dec.
// Neighbouring seasons cross-fade over BLEND days either side.
const STARTS = [59, 151, 243, 334], BLEND = 12;
const SEASON_NAMES = ['Winter', 'Spring', 'Summer', 'Autumn'];
function seasonWeights(doy, out = [0, 0, 0, 0]) {
  const t = i => smooth(STARTS[i] - BLEND, STARTS[i] + BLEND, doy);
  const sp = t(0), su = t(1), au = t(2), wi = t(3);
  out[0] = 1 - sp + wi; out[1] = sp - su; out[2] = su - au; out[3] = au - wi;
  return out;
}
const pickSeason = (w, r) => (r < w[0] ? 0 : r < w[0] + w[1] ? 1 : r < w[0] + w[1] + w[2] ? 2 : 3);

const LOOK = [
  { // winter: blue twilight, snow
    top: '#0a1124', mid: '#1e2c4e', horizon: '#7488b0', glow: '#ffcbbd', fog: '#4b5b7d',
    hemiSky: '#aebde6', hemiGround: '#4a546e', hemiI: 0.9, sun: '#ffd3c4', sunI: 1.9,
    groundA: '#c3cddd', groundB: '#eef3fa', verge: '#8e9bb2', ridgeTop: '#a3aecb', ridgeBot: '#4b5b7d', star: 1,
  },
  { // spring: pink dusk, fresh green
    top: '#131234', mid: '#3a3164', horizon: '#d48ea6', glow: '#ffc2a6', fog: '#6a5277',
    hemiSky: '#efd6ff', hemiGround: '#3c5a2e', hemiI: 1.25, sun: '#ffd2b4', sunI: 2.5,
    groundA: '#4d8c3e', groundB: '#93c75a', verge: '#4b5c34', ridgeTop: '#3b3559', ridgeBot: '#5b4268', star: .7,
  },
  { // summer: warm golden evening
    top: '#0b0e28', mid: '#2c1c48', horizon: '#d47445', glow: '#ffb055', fog: '#603b3e',
    hemiSky: '#e5b28c', hemiGround: '#3d3720', hemiI: 0.9, sun: '#ffab66', sunI: 2.7,
    groundA: '#5c7a2f', groundB: '#b59c48', verge: '#544a2c', ridgeTop: '#3c2542', ridgeBot: '#603b3e', star: .5,
  },
  { // autumn: amber dusk, falling leaves
    top: '#0d0a1d', mid: '#2d1631', horizon: '#b3533a', glow: '#ff8c45', fog: '#4d2b2f',
    hemiSky: '#d99a72', hemiGround: '#3b2718', hemiI: 0.85, sun: '#ff9a58', sunI: 2.4,
    groundA: '#6a3e1f', groundB: '#ad712c', verge: '#4a3321', ridgeTop: '#3b1f31', ridgeBot: '#4d2b2f', star: .8,
  },
].map(l => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === 'string' ? new THREE.Color(v) : v])));
function blend(key, w, out = new THREE.Color()) {
  out.setRGB(0, 0, 0);
  for (let i = 0; i < 4; i++) if (w[i]) { const c = LOOK[i][key]; out.r += c.r * w[i]; out.g += c.g * w[i]; out.b += c.b * w[i]; }
  return out;
}
const blendNum = (key, w) => LOOK.reduce((a, l, i) => a + l[key] * w[i], 0);

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Position, heading and sideways axis of the road at distance s.
function frame(s) {
  const z = -s, x = roadX(z), k = roadDX(z), n = Math.hypot(k, 1);
  const fx = -k / n, fz = -1 / n;
  return { x, z, rx: -fz, rz: fx, yaw: Math.atan(k) };
}
const at = (s, u) => { const f = frame(s); return { x: f.x + f.rx * u, z: f.z + f.rz * u, yaw: f.yaw }; };

function groundH(x, z) {
  const d = Math.abs(x - roadX(z));
  const near = smooth(HALF + 3.5, HALF + 30, d);
  const roll = Math.sin(x * 0.03 + z * 0.017) * Math.sin(z * 0.027 - x * 0.01) * 3.2
    + Math.sin(x * 0.07 - z * 0.05) * 1.1 + Math.sin(x * 0.19 + z * 0.13) * 0.25;
  const hills = smooth(90, 320, d) * (14 + 10 * Math.sin(x * 0.012 + z * 0.009) + 6 * Math.sin(z * 0.021 - x * 0.017));
  return near * (roll + 1.4) + hills - 0.06;
}

/* ---------- Timeline ---------- */

// The years that get a trip: this year, and every earlier year in which a dated game was being played.
export function tripYears(games, today) {
  const ys = new Set([today.getFullYear()]);
  for (const g of games) {
    const a = g.started ?? g.finished;
    const b = g.finished ?? (g.status === 'playing' ? today : a);
    if (a) for (let y = a.getFullYear(); y <= b.getFullYear(); y++) ys.add(y);
  }
  return [...ys].sort((a, b) => b - a);
}

// How many games were being played at some point in a year (a bundle is one game).
function playedIn(games, year, today) {
  return games.filter(g => {
    const a = g.started ?? g.finished;
    const b = g.finished ?? (g.status === 'playing' ? today : a);
    return a && a.getFullYear() <= year && b.getFullYear() >= year;
  }).length;
}
const gamesPlayed = n => (n ? `${n} game${n === 1 ? '' : 's'} played` : 'No games played yet');

// One year's trip, driven backwards in time: it starts at today (or 31 December) at START,
// and every day further back is PER_DAY metres on, pushed further only when two stops would be closer than GAP.
function trip(games, today, year) {
  const y0 = new Date(year, 0, 1);
  const from = year === today.getFullYear() ? today : new Date(year, 11, 31);
  const inTrip = d => d && d >= y0 && d <= from;
  const ev = [];
  // One stop a game: where it started, or where it finished if it started in an earlier year.
  for (const g of games) {
    const date = inTrip(g.started) ? g.started : inTrip(g.finished) && g.finishedPart !== 'year' ? g.finished : null;
    if (date) ev.push({ date, g });
  }
  ev.sort((a, b) => b.date - a.date);
  // Games known only to have been finished this year share one sign at the start of the trip.
  const someday = games.filter(g => !inTrip(g.started) && g.finishedPart === 'year' && g.finished.getFullYear() === year);
  if (someday.length) ev.unshift({ date: from, someday });
  let last = START;
  for (const e of ev) { e.s = Math.max(START + ((from - e.date) / DAY) * PER_DAY, last + GAP); last = e.s; }
  const yearEnd = Math.max(START + ((from - y0) / DAY) * PER_DAY, last + 12);
  const knots = [{ s: START, date: from }, ...ev.map(e => ({ s: e.s, date: e.date })), { s: yearEnd, date: y0 }];
  return { ev, knots, end: yearEnd + 40, y0, from, yearEnd };
}

function dateAt(knots, s) {
  if (s <= knots[0].s) return knots[0].date;
  for (let i = 1; i < knots.length; i++) {
    if (s <= knots[i].s) {
      const a = knots[i - 1], b = knots[i], t = (s - a.s) / ((b.s - a.s) || 1);
      return new Date(+a.date + t * (b.date - a.date));
    }
  }
  return knots[knots.length - 1].date;
}

// Knots run forward in road distance and backward in time.
function sAtDate(knots, d) {
  if (d >= knots[0].date) return knots[0].s;
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1], b = knots[i];
    if (d < a.date && d >= b.date) return a.s + (b.s - a.s) * ((a.date - d) / ((a.date - b.date) || 1));
  }
  return knots[knots.length - 1].s;
}

/* ---------- Textures ---------- */

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function wrap(x, text, maxW) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const t = line ? `${line} ${word}` : word;
    if (line && x.measureText(t).width > maxW) { lines.push(line); line = word; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

const glowTex = canvasTex(128, 128, x => {
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
});

function fallbackTex(g) {
  return canvasTex(512, 683, (x, w, h) => {
    const hue = g.hue;
    x.fillStyle = `hsl(${hue + 25}, 45%, 16%)`;
    x.fillRect(0, 0, w, h);
    let gr = x.createRadialGradient(w * 0.15, 0, 0, w * 0.15, 0, w * 1.1);
    gr.addColorStop(0, `hsla(${hue}, 85%, 62%, .95)`);
    gr.addColorStop(0.6, `hsla(${hue}, 85%, 62%, 0)`);
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    gr = x.createRadialGradient(w, h, 0, w, h, w);
    gr.addColorStop(0, `hsla(${hue + 60}, 80%, 50%, .9)`);
    gr.addColorStop(0.65, `hsla(${hue + 60}, 80%, 50%, 0)`);
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff';
    x.font = `800 60px ${FONT}`;
    const lines = wrap(x, g.name, w - 90).slice(0, 6);
    lines.forEach((l, i) => x.fillText(l, 45, h - 50 - (lines.length - 1 - i) * 64));
  });
}

function signTex(draw, w = 512, h = 724) {
  return canvasTex(w, h, (x, W, H) => {
    x.fillStyle = '#120c18';
    x.fillRect(0, 0, W, H);
    draw(x, W, H);
  });
}

/* ---------- Geometry helpers ---------- */

function strip(s0, s1, u0, u1, y, step = 2) {
  step = Math.min(step, Math.max(0.25, (s1 - s0) / 2));
  const pos = [], idx = [];
  let n = 0;
  for (let s = s0; s <= s1 + 1e-6; s += step, n++) {
    const f = frame(s);
    pos.push(f.x + f.rx * u0, y, f.z + f.rz * u0, f.x + f.rx * u1, y, f.z + f.rz * u1);
    if (n) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const dummy = new THREE.Object3D();
function instances(geo, mat, list) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  m.count = list.length;
  list.forEach((o, i) => {
    dummy.position.set(o.x, o.y ?? 0, o.z);
    dummy.rotation.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    const sc = o.s ?? 1;
    dummy.scale.set(o.sx ?? sc, o.sy ?? sc, o.sz ?? sc);
    dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix);
    if (o.c) m.setColorAt(i, o.c);
  });
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.frustumCulled = false;
  return m;
}

function glowSprite(color, size, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color, opacity, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  s.scale.setScalar(size);
  return s;
}

function groundMesh(end, weightsAt) {
  const xs = [];
  for (let x = -420; x < -60; x += 20) xs.push(x);
  for (let x = -60; x < -24; x += 6) xs.push(x);
  for (let x = -24; x <= 24; x += 2) xs.push(x);
  for (let x = 30; x <= 60; x += 6) xs.push(x);
  for (let x = 80; x <= 420; x += 20) xs.push(x);
  const zs = [];
  for (let z = 90; z >= -(end + AHEAD + 120); z -= 4) zs.push(z);
  const R = rng(7);
  const pos = new Float32Array(xs.length * zs.length * 3), col = new Float32Array(pos.length);
  const gA = new THREE.Color(), gB = new THREE.Color(), gravel = new THREE.Color(), c = new THREE.Color();
  let i = 0;
  for (const z of zs) {
    const w = weightsAt(-z);
    blend('groundA', w, gA); blend('groundB', w, gB); blend('verge', w, gravel);
    for (const x of xs) {
      const d = Math.abs(x - roadX(z));
      const jitter = smooth(10, 30, d);
      const px = x + (R() - 0.5) * 3 * jitter, pz = z + (R() - 0.5) * 2.4 * jitter;
      const h = groundH(px, pz) + (R() - 0.5) * 0.5 * jitter;
      pos[i] = px; pos[i + 1] = h; pos[i + 2] = pz;
      c.copy(gA).lerp(gB, clamp(h / 16 + 0.3 + 0.3 * Math.sin(px * 0.07 + pz * 0.05) + (R() - 0.5) * 0.12, 0, 1))
        .lerp(gravel, 1 - smooth(HALF + 0.4, HALF + 5, d));
      col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
      i += 3;
    }
  }
  const idx = [], W = xs.length;
  for (let r = 0; r < zs.length - 1; r++) {
    for (let k = 0; k < W - 1; k++) {
      const a = r * W + k, b = a + 1, d = a + W, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0 }));
}

const ridgeMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, fog: false,
  uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } },
  vertexShader: `attribute float lift; attribute float shade; varying float vLift; varying float vShade;
    void main() { vLift = lift; vShade = shade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying float vLift; varying float vShade;
    void main() { gl_FragColor = vec4(mix(bottom, top * vShade, vLift), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
function ridge(radius, base, amp, shade, seed, segs) {
  const R = rng(seed), pos = [], lift = [], sh = [], idx = [];
  const ph = [R() * 6.28, R() * 6.28, R() * 6.28];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const h = Math.max(2, base
      + amp * (0.5 + 0.5 * Math.sin(a * 3 + ph[0])) * (0.6 + 0.4 * Math.sin(a * 7 + ph[1]))
      + amp * 0.22 * Math.sin(a * 17 + ph[2]) + (R() - 0.5) * amp * 0.14);
    const x = Math.cos(a) * radius, z = Math.sin(a) * radius;
    pos.push(x, -14, z, x, h, z);
    lift.push(0, 1); sh.push(shade, shade);
    if (i) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('lift', new THREE.Float32BufferAttribute(lift, 1));
  g.setAttribute('shade', new THREE.Float32BufferAttribute(sh, 1));
  g.setIndex(idx);
  return new THREE.Mesh(g, ridgeMat);
}

function treeGeos() {
  const cone = (r, h, y) => new THREE.ConeGeometry(r, h, 7).translate(0, y, 0);
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 2.8, 6).translate(0, 1.4, 0);
  const pine = mergeGeometries([cone(1.55, 2.3, 2.1), cone(1.2, 2.0, 3.2), cone(0.85, 1.7, 4.2)]);
  const cap = mergeGeometries([cone(1.05, 0.75, 2.95), cone(0.82, 0.7, 3.95), cone(0.56, 0.75, 4.75)]);
  const blob = (r, x, y, z) => new THREE.IcosahedronGeometry(r, 0).translate(x, y, z);
  const crown = mergeGeometries([blob(1.6, 0, 3.6, 0), blob(1.15, 0.85, 3.0, 0.35), blob(1.1, -0.8, 3.1, -0.4)]);
  const branch = (len, rz, ry, y) => new THREE.CylinderGeometry(0.05, 0.09, len, 5).translate(0, len / 2, 0).rotateZ(rz).rotateY(ry).translate(0, y, 0);
  const bare = mergeGeometries([trunk.clone(), branch(1.6, 0.7, 0, 2.2), branch(1.4, -0.75, 0.6, 2.5), branch(1.2, 0.6, 2.2, 2.9), branch(1.1, -0.5, 3.6, 3.1), branch(1.0, 0.3, 1.2, 3.3)]);
  return { trunk, pine, cap, crown, bare };
}

function poleGeo() {
  const pole = new THREE.CylinderGeometry(0.1, 0.14, 8, 6);
  pole.translate(0, 4, 0);
  const bar = new THREE.BoxGeometry(0.14, 0.14, 2.6);
  bar.translate(0, 7.3, 0);
  return mergeGeometries([pole, bar]);
}

/* ---------- Car ---------- */

function buildCar() {
  const car = new THREE.Group();
  const body = new THREE.Group();
  body.rotation.y = Math.PI / 2; // model is built facing +x
  car.add(body);

  const paint = new THREE.MeshPhysicalMaterial({ color: '#c8203c', metalness: 0.5, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.55 });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#2b3550', metalness: 0.35, roughness: 0.12, clearcoat: 1 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#dfe3ec', metalness: 1, roughness: 0.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#131217', roughness: 0.9 });

  const p = new THREE.Shape();
  p.moveTo(-2.2, 0.34);
  p.lineTo(-2.26, 0.62);
  p.quadraticCurveTo(-2.26, 0.92, -1.9, 0.96);
  p.lineTo(-1.05, 1.0);
  p.lineTo(1.0, 1.0);
  p.quadraticCurveTo(1.95, 0.97, 2.2, 0.8);
  p.quadraticCurveTo(2.34, 0.66, 2.3, 0.42);
  p.lineTo(2.22, 0.34);
  p.lineTo(1.92, 0.34);
  p.absarc(1.36, 0.34, 0.56, 0, Math.PI, false);
  p.lineTo(-0.8, 0.34);
  p.absarc(-1.36, 0.34, 0.56, 0, Math.PI, false);
  p.lineTo(-2.2, 0.34);
  const shell = new THREE.ExtrudeGeometry(p, { depth: 1.56, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.1, bevelSegments: 5, curveSegments: 18 });
  shell.translate(0, 0, -0.78);
  body.add(new THREE.Mesh(shell, paint));

  const c = new THREE.Shape();
  c.moveTo(-1.02, 0.98);
  c.lineTo(-0.62, 1.44);
  c.quadraticCurveTo(-0.12, 1.53, 0.4, 1.47);
  c.lineTo(1.0, 0.98);
  c.lineTo(-1.02, 0.98);
  const cabin = new THREE.ExtrudeGeometry(c, { depth: 1.3, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 4, curveSegments: 10 });
  cabin.translate(0, 0, -0.65);
  body.add(new THREE.Mesh(cabin, glass));
  const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 1.48), paint);
  pillar.position.set(-0.12, 1.24, 0);
  body.add(pillar);

  for (const [x, y] of [[2.38, 0.42], [-2.34, 0.44]]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.15, 1.86), chrome);
    b.position.set(x, y, 0);
    body.add(b);
  }

  const head = new THREE.MeshBasicMaterial({ color: '#fff4dc', toneMapped: false });
  const tail = new THREE.MeshBasicMaterial({ color: '#ff1e3c', toneMapped: false });
  const tails = [];
  // Reversing lights: clear lenses beside the tail lights that shine white while the car backs up.
  const rev = new THREE.MeshBasicMaterial({ color: '#4a4d55', toneMapped: false });
  const revs = [];
  const lampGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.06, 16);
  lampGeo.rotateZ(Math.PI / 2);
  for (const z of [-0.58, 0.58]) {
    const h = new THREE.Mesh(lampGeo, head);
    h.position.set(2.31, 0.64, z);
    const hg = glowSprite('#ffe6bf', 1.5, 0.9);
    hg.position.set(2.45, 0.64, z);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.34), tail);
    t.position.set(-2.31, 0.7, z);
    const tg = glowSprite('#ff2244', 1.1, 0.85);
    tg.position.set(-2.42, 0.7, z);
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.14), rev);
    r.position.set(-2.31, 0.7, z * 0.52);
    const rg = glowSprite('#ffffff', 1.25, 0);
    rg.position.set(-2.42, 0.7, z * 0.52);
    rg.userData.max = 1;
    body.add(h, hg, t, tg, r, rg);
    tails.push(tg);
    revs.push(rg);
  }
  // and the white light they throw on the road behind
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    map: glowTex, color: '#ffffff', transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4,
  }));
  pool.position.set(-3.7, 0.06, 0);
  pool.userData.max = 0.45;
  body.add(pool);
  revs.push(pool);
  for (const r of revs) r.visible = false;

  const spot = new THREE.SpotLight('#ffe8c4', 70, 50, 0.5, 0.7, 1.2);
  spot.position.set(2.1, 0.8, 0);
  spot.target.position.set(16, -1.2, 0);
  body.add(spot, spot.target);

  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 28);
  tireGeo.rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.32, 18);
  rimGeo.rotateX(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.44, 0.07, 0.34);
  const wheels = [];
  for (const [x, z] of [[1.36, 0.8], [1.36, -0.8], [-1.36, 0.8], [-1.36, -0.8]]) {
    const w = new THREE.Group();
    w.position.set(x, 0.42, z);
    const s1 = new THREE.Mesh(spokeGeo, rubber), s2 = s1.clone();
    s2.rotation.z = Math.PI / 2;
    w.add(new THREE.Mesh(tireGeo, rubber), new THREE.Mesh(rimGeo, chrome), s1, s2);
    body.add(w);
    wheels.push(w);
  }

  const shadowTex = canvasTex(128, 128, x => {
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,.75)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  });
  const shadowGeo = new THREE.PlaneGeometry(5.6, 2.9);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
  shadow.position.y = 0.05;
  body.add(shadow);

  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 10).rotateZ(Math.PI / 2), chrome);
  pipe.position.set(-2.3, 0.28, 0.5);
  body.add(pipe);
  body.rotation.order = 'YXZ'; // y turns the model to face the road, then x rolls and z pitches it

  return { car, body, wheels, tails, tail, rev, revs, exhaust: new THREE.Vector3(-2.5, 0.28, 0.5) };
}

// Exhaust smoke: a soft round puff with no bright core.
const smokeTex = canvasTex(64, 64, x => {
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,.6)');
  g.addColorStop(0.45, 'rgba(255,255,255,.32)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
});

// Soft puffs for clouds.
function puffTex(n, seed) {
  return canvasTex(256, 128, x => {
    const R = rng(seed);
    for (let i = 0; i < n; i++) {
      const t = R(), cx = 30 + t * 196, cy = 84 - Math.sin(t * Math.PI) * 26 + (R() - 0.5) * 14, r = 16 + R() * 26 * (0.6 + Math.sin(t * Math.PI));
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, 'rgba(255,255,255,.5)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g;
      x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
    }
  });
}

// Merged, vertex-coloured shapes: one draw call per signboard frame or animal.
function part(geo, color, x, y, z, rz = 0, ry = 0) {
  if (rz) geo.rotateZ(rz);
  if (ry) geo.rotateY(ry);
  geo.translate(x, y, z);
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const WHITE = new THREE.Color('#ffffff');
const cyl = (r0, r1, h, n = 7) => new THREE.CylinderGeometry(r0, r1, h, n);

// Signboard builds behind the cover. top is where the label floats.
const BOARD_STYLES = ['wood', 'concrete', 'steel', 'brick'];
function boardBuild(style) {
  const parts = {
    wood: () => [
      ...[-1.95, 1.95].map(x => part(cyl(0.13, 0.16, 7.7), '#6e4b30', x, 3.85, -0.05)),
      part(box(3.6, 5, 0.08), '#5a3e28', 0, 5, -0.06),
      part(box(4.3, 0.32, 0.16), '#8d6844', 0, 7.55, 0.04), part(box(4.3, 0.32, 0.16), '#7f5c3a', 0, 2.47, 0.04),
      part(box(0.3, 5.4, 0.16), '#86613f', -1.82, 5, 0.04), part(box(0.3, 5.4, 0.16), '#8a6541', 1.82, 5, 0.04),
      part(box(2.55, 0.08, 0.8), '#4b3322', -1.15, 8.12, 0.1, 0.24), part(box(2.55, 0.08, 0.8), '#4b3322', 1.15, 8.12, 0.1, -0.24),
      part(box(4.1, 0.12, 0.1), '#5a3e28', 0, 1.3, -0.12, 0.5), part(box(4.1, 0.12, 0.1), '#5a3e28', 0, 1.3, -0.12, -0.5),
    ],
    concrete: () => [
      part(box(4.4, 0.6, 1.3), '#8e8a84', 0, 0.3, 0),
      part(box(1.6, 2.3, 0.7), '#a19c95', 0, 1.7, -0.05),
      part(box(4.1, 5.5, 0.55), '#b3aea6', 0, 5, -0.18),
      part(box(4.4, 0.28, 0.8), '#9a958e', 0, 7.86, -0.12),
    ],
    steel: () => [
      part(box(0.36, 2.9, 0.36), '#3b3f47', 0, 1.45, -0.3),
      part(box(3.7, 5.05, 0.2), '#2b2e35', 0, 5, 0),
      part(box(3.4, 0.12, 0.12), '#3b3f47', 0, 3.6, -0.2), part(box(3.4, 0.12, 0.12), '#3b3f47', 0, 6.4, -0.2),
      part(box(0.12, 4.6, 0.12), '#3b3f47', -1.2, 5, -0.2), part(box(0.12, 4.6, 0.12), '#3b3f47', 1.2, 5, -0.2),
      part(box(4, 0.08, 0.75), '#4a4e57', 0, 2.42, 0.36), part(box(4, 0.05, 0.05), '#5a5f69', 0, 2.95, 0.7),
      ...[-1.9, -0.95, 0, 0.95, 1.9].map(x => part(box(0.05, 0.5, 0.05), '#5a5f69', x, 2.7, 0.7)),
      ...[-1.1, 1.1].flatMap(x => [part(box(0.06, 0.06, 0.9), '#22252b', x, 7.75, 0.35), part(box(0.34, 0.12, 0.22), '#22252b', x, 7.72, 0.82)]),
    ],
    brick: () => {
      // Pillars and a low wall laid in courses of alternating shades, with stone caps.
      const BR = ['#b5553a', '#a14a32', '#c0603f', '#9a4430'], courses = [];
      for (const x of [-2.05, 2.05]) {
        courses.push(part(box(0.62, 7.4, 0.62), '#d8cfc2', x, 3.7, 0)); // mortar core
        for (let i = 0; i < 18; i++) courses.push(part(box(0.7, 0.36, 0.7), BR[(i + (x > 0 ? 1 : 0)) % 4], x + (i % 2 ? 0.02 : -0.02), 0.2 + i * 0.41, 0));
      }
      for (let i = 0; i < 6; i++) courses.push(part(box(3.4, 0.36, 0.5), BR[(i + 2) % 4], 0, 0.2 + i * 0.41, -0.05));
      return [
        ...courses,
        part(box(0.86, 0.25, 0.86), '#cfc6b8', -2.05, 7.52, 0), part(box(0.86, 0.25, 0.86), '#cfc6b8', 2.05, 7.52, 0),
        part(box(3.5, 0.34, 0.5), '#a14a32', 0, 7.5, -0.05),
        part(box(3.6, 0.16, 0.62), '#cfc6b8', 0, 2.6, -0.05),
        part(box(3.4, 4.8, 0.12), '#2a2225', 0, 5, -0.1),
      ];
    },
  }[style]();
  return { geo: mergeGeometries(parts), top: { wood: 8.75, concrete: 8.45, steel: 8.3, brick: 8.35 }[style] };
}

// Low-poly animals, built facing +x. The deer's head is separate so it can graze.
function deerGeos() {
  const body = mergeGeometries([
    part(box(1.1, 0.42, 0.38), '#8a5a36', 0, 0.98, 0),
    ...[[0.42, 0.13], [0.42, -0.13], [-0.4, 0.13], [-0.4, -0.13]].map(([x, z]) => part(box(0.09, 0.8, 0.09), '#5e3d26', x, 0.42, z)),
    part(box(0.1, 0.14, 0.12), '#f0e8dc', -0.58, 1.08, 0),
  ]);
  const head = mergeGeometries([
    part(box(0.16, 0.72, 0.15), '#8a5a36', 0.1, 0.32, 0, -0.32),
    part(box(0.34, 0.17, 0.16), '#7a4e2f', 0.36, 0.68, 0),
    part(box(0.06, 0.16, 0.05), '#6a432a', 0.22, 0.82, 0.08, 0.3), part(box(0.06, 0.16, 0.05), '#6a432a', 0.22, 0.82, -0.08, 0.3),
  ]);
  return { body, head };
}
function rabbitGeo() {
  return mergeGeometries([
    part(new THREE.IcosahedronGeometry(0.16, 0).scale(1.35, 1, 1), '#ffffff', 0, 0.16, 0),
    part(new THREE.IcosahedronGeometry(0.09, 0), '#ffffff', 0.2, 0.27, 0),
    part(box(0.04, 0.17, 0.035), '#ffffff', 0.17, 0.42, 0.04, 0.2), part(box(0.04, 0.17, 0.035), '#ffffff', 0.17, 0.42, -0.04, 0.2),
  ].map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }));
}
function birdGeo() {
  // Two wings along ±z and a body along x; the shader flaps vertices by their distance from the body.
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0.22, 0, 0, -0.22, 0, 0, 0, 0, 0.55,
    0.22, 0, 0, 0, 0, -0.55, -0.22, 0, 0,
    0.3, 0, 0, -0.25, 0.04, 0, -0.25, -0.04, 0,
  ], 3));
  return g;
}

/* ---------- Road ---------- */

// One renderer for every year's road, so switching years keeps the same WebGL context.
let shared = null;

export function createRoad({ games, today, fmt, igdbImg, openPass, year, years, onYear }) {
  const canvas = document.getElementById('road-canvas');
  const ui = document.getElementById('road-ui');
  const spacer = document.getElementById('road-spacer');
  const coarse = matchMedia('(pointer: coarse)').matches;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer;
  try {
    renderer = shared ??= new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    ui.innerHTML = `<p class="road-msg">The road needs WebGL, which this browser has turned off.</p>`;
    return { start() {}, stop() {}, destroy() {} };
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const T = trip(games, today, year);
  const { ev, end, knots } = T;
  const thisYear = year === today.getFullYear();
  const older = years.filter(y => y < year)[0] ?? null, newer = years.filter(y => y > year).at(-1) ?? null;
  const ac = new AbortController(), on = { passive: true, signal: ac.signal };
  // The oldest trip ends with everything played before the journal had dates.
  const undated = older == null ? games.filter(g => g.status === 'played' && !g.started && !g.finished).length : 0;
  const doyAt = s => (dateAt(knots, s) - T.y0) / DAY;
  const weightsAt = (s, out) => seasonWeights(doyAt(s), out);
  const w0 = weightsAt(0);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(blend('fog', w0), 25, 330);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1600);

  /* Sky, sun, stars and far ridges travel with the camera */
  const skyGroup = new THREE.Group();
  scene.add(skyGroup);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: blend('top', w0) },
      mid: { value: blend('mid', w0) },
      horizon: { value: blend('horizon', w0) },
      glow: { value: blend('glow', w0) },
      sunDir: { value: SUN_DIR },
    },
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 glow; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizon, mid, smoothstep(-0.02, 0.22, h));
        col = mix(col, top, smoothstep(0.2, 0.75, h));
        float sd = max(dot(d, sunDir), 0.0);
        col += glow * (pow(sd, 6.0) * 0.5 + pow(sd, 48.0) * 0.7) * (1.0 - smoothstep(0.0, 0.55, h));
        col = mix(col, horizon * 0.55, 1.0 - smoothstep(-0.15, 0.0, h));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), skyMat);
  sky.renderOrder = -2;
  skyGroup.add(sky);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
  let envRT = null;
  const refreshEnv = () => { envRT?.dispose(); envRT = pmrem.fromScene(envScene, 0.02); scene.environment = envRT.texture; };
  refreshEnv();
  scene.environmentIntensity = 0.5;

  const sunTex = canvasTex(256, 256, x => {
    const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, '#fff6dc');
    g.addColorStop(0.3, '#ffc98a');
    g.addColorStop(0.36, '#ff9a6e');
    g.addColorStop(0.38, 'rgba(255,120,110,.32)');
    g.addColorStop(1, 'rgba(255,90,120,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
  });
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, fog: false, depthWrite: false, transparent: true, toneMapped: false }));
  sun.position.copy(SUN_DIR).multiplyScalar(700);
  sun.scale.setScalar(230);
  sun.renderOrder = -1;
  skyGroup.add(sun);

  let starMat;
  {
    const R = rng(3), pos = [], col = [];
    for (let i = 0; i < 1500; i++) {
      const th = R() * Math.PI * 2, y = 0.06 + Math.pow(R(), 0.8) * 0.94, r = Math.sqrt(1 - y * y);
      pos.push(Math.cos(th) * r * 850, y * 850, Math.sin(th) * r * 850);
      const b = (0.35 + R() * 0.65) * smooth(0.06, 0.4, y);
      col.push(b, b, b * (0.9 + R() * 0.1));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    starMat = new THREE.PointsMaterial({
      map: glowTex, size: 2.6 * renderer.getPixelRatio(), sizeAttenuation: false, vertexColors: true,
      fog: false, transparent: true, depthWrite: false,
    });
    const stars = new THREE.Points(g, starMat);
    stars.renderOrder = -1.5;
    skyGroup.add(stars);
  }

  // Clouds: one instanced mesh of soft puffs above the ridges, turned to face the camera, drifting slowly.
  const cloudMat = new THREE.MeshBasicMaterial({ map: puffTex(30, 8), transparent: true, depthWrite: false, fog: false, opacity: 0.8 });
  const clouds = [];
  {
    const R = rng(12), n = 18;
    for (let i = 0; i < n; i++) {
      clouds.push({ th: (i / n) * Math.PI * 2 + R() * 0.3, r: 430 + R() * 130, y: 60 + R() * 95, w: 130 + R() * 170, h: 0.38 + R() * 0.2, speed: 0.0015 + R() * 0.002 });
    }
  }
  const cloudMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.5), cloudMat, clouds.length);
  cloudMesh.renderOrder = -0.5;
  cloudMesh.frustumCulled = false;
  skyGroup.add(cloudMesh);
  function updateClouds(dt) {
    clouds.forEach((c, i) => {
      c.th += c.speed * dt;
      const x = Math.cos(c.th) * c.r, z = Math.sin(c.th) * c.r;
      dummy.position.set(x, c.y, z);
      dummy.rotation.set(0, Math.atan2(-x, -z), 0);
      dummy.scale.set(c.w, c.w * c.h * 2, 1);
      dummy.updateMatrix();
      cloudMesh.setMatrixAt(i, dummy.matrix);
    });
    cloudMesh.instanceMatrix.needsUpdate = true;
  }
  skyGroup.add(ridge(640, 16, 44, 1, 11, 120), ridge(530, 4, 30, 0.62, 23, 90));

  /* Light */
  const hemi = new THREE.HemisphereLight('#8f6fc0', '#2a1a22', 0.85);
  scene.add(hemi);
  const sunLight = new THREE.DirectionalLight('#ffa06c', 2.6);
  const fill = new THREE.DirectionalLight('#7480ff', 0.7);
  scene.add(sunLight, sunLight.target, fill, fill.target);

  /* Ground and road */
  scene.add(groundMesh(end, weightsAt));
  const sFrom = -90, sTo = end + AHEAD;
  scene.add(new THREE.Mesh(strip(sFrom, sTo, -HALF, HALF, 0, 2), new THREE.MeshStandardMaterial({ color: '#25222b', roughness: 0.82, metalness: 0.05, side: THREE.DoubleSide })));
  const lineMat = new THREE.MeshBasicMaterial({ color: '#d6cec4', side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(strip(sFrom, sTo, -HALF + 0.18, -HALF + 0.32, 0.02), lineMat));
  scene.add(new THREE.Mesh(strip(sFrom, sTo, HALF - 0.32, HALF - 0.18, 0.02), lineMat));

  const dashGeo = new THREE.PlaneGeometry(0.15, 2.6);
  dashGeo.rotateX(-Math.PI / 2);
  const dashes = [];
  for (let s = sFrom; s < sTo; s += 6) { const f = frame(s); dashes.push({ x: f.x, y: 0.025, z: f.z, ry: f.yaw }); }
  scene.add(instances(dashGeo, new THREE.MeshBasicMaterial({ color: '#f2b640' }), dashes));

  {
    const posts = [], tips = [];
    for (let s = sFrom; s < sTo; s += 24) {
      for (const side of [-1, 1]) {
        const p = at(s, side * (HALF + 0.9));
        posts.push({ x: p.x, y: 0.45, z: p.z, ry: p.yaw });
        tips.push({ x: p.x, y: 0.82, z: p.z, ry: p.yaw });
      }
    }
    scene.add(instances(new THREE.BoxGeometry(0.1, 0.9, 0.1), new THREE.MeshStandardMaterial({ color: '#cfc8c4', roughness: 0.6 }), posts));
    scene.add(instances(new THREE.BoxGeometry(0.11, 0.16, 0.11), new THREE.MeshBasicMaterial({ color: '#ffb02e', toneMapped: false }), tips));
  }

  /* Scenery: each tree, bush and patch of ground takes the season of the stretch it stands on */
  const R = rng(66), tint = new THREE.Color(), w = [0, 0, 0, 0];
  {
    const G = treeGeos();
    const pineT = [], pineC = [], caps = [], leafT = [], leafC = [], bare = [], bushes = [], rocks = [], cover = [];
    const CROWN = [null, ['#7fbf4d', '#9ccf5a', '#f2a7c3', '#f7c6d8', '#6fae45'], ['#3f7a2e', '#4d8a34', '#35692a', '#5a9438'], ['#d9622b', '#e8a23a', '#b8361f', '#c98a2e', '#a8481f']];
    const GROUND = [null, ['#f4a6c8', '#ffffff', '#ffd75e', '#c9a2ff', '#ff8fb1'], ['#b9b04a', '#9caa3e', '#d0b65a'], ['#d9622b', '#b8361f', '#e8a23a', '#7a4a22']];
    const BUSH = ['#e9eef7', '#5f9a3e', '#4f7d2a', '#9a5a2a'];
    const pick = list => list[Math.floor(R() * list.length)];
    const spot = (s, u, scale) => {
      const p = at(s, u);
      weightsAt(s, w);
      return { x: p.x, y: groundH(p.x, p.z) - 0.1, z: p.z, ry: R() * 6.28, s: scale, season: pickSeason(w, R()) };
    };
    const tree = (o, pineChance) => {
      if (R() < pineChance) {
        pineT.push(o); pineC.push({ ...o, c: tint.setHSL(0.36 + R() * 0.05, 0.38, 0.19 + R() * 0.06).clone() });
        if (o.season === 0) caps.push(o);
      } else if (o.season === 0) bare.push({ ...o, c: tint.set('#4a3a34').clone() });
      else { leafT.push(o); leafC.push({ ...o, c: tint.set(pick(CROWN[o.season])).offsetHSL(0, 0, (R() - 0.5) * 0.06).clone() }); }
    };
    for (let s = sFrom; s < sTo; s += 1.5) {
      if (R() < 0.4) continue;
      const side = R() < 0.5 ? -1 : 1;
      tree(spot(s + R() * 1.5, side * (HALF + 7 + Math.pow(R(), 1.5) * 80), 0.8 + R() * 0.8), 0.45);
    }
    for (let s = sFrom - 60; s < sTo + 120; s += 2.6) {
      const side = R() < 0.5 ? -1 : 1;
      tree(spot(s, side * (90 + R() * 160), 1.4 + R() * 1.4), 0.7);
    }
    for (let s = sFrom; s < sTo; s += 2.4) {
      if (R() < 0.35) continue;
      const side = R() < 0.5 ? -1 : 1;
      const o = spot(s, side * (HALF + 2.2 + Math.pow(R(), 2) * 30), 0.5 + R() * 0.8);
      bushes.push({ ...o, sy: o.s * (o.season === 0 ? 0.45 : 0.75), c: tint.set(BUSH[o.season]).offsetHSL(0, 0, (R() - 0.5) * 0.05).clone() });
    }
    for (let s = sFrom; s < sTo; s += 3.4) {
      const side = R() < 0.5 ? -1 : 1;
      const p = at(s, side * (HALF + 2 + Math.pow(R(), 2) * 110));
      const sc = 0.25 + Math.pow(R(), 3) * 2.2;
      weightsAt(s, w);
      rocks.push({ x: p.x, y: groundH(p.x, p.z), z: p.z, rx: R() * 3, ry: R() * 6.28, sx: sc * (0.8 + R() * 0.6), sy: sc * (0.4 + R() * 0.4), sz: sc, c: tint.setHSL(0.6, 0.06, 0.3 + R() * 0.1).lerp(LOOK[0].groundB, w[0] * 0.55).clone() });
    }
    for (let s = sFrom; s < sTo; s += 0.35) {
      const side = R() < 0.5 ? -1 : 1;
      const o = spot(s, side * (HALF + 1.2 + Math.pow(R(), 1.4) * 26), 1);
      if (o.season === 0) continue;
      const f = o.season === 1 ? [0.12, 0.07, 0.12] : o.season === 2 ? [0.06, 0.45 + R() * 0.35, 0.06] : [0.24, 0.025, 0.16];
      cover.push({ ...o, y: o.y + 0.04 + f[1] / 2, sx: f[0], sy: f[1], sz: f[2], c: tint.set(pick(GROUND[o.season])).clone() });
    }
    const flat = c => new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.95, ...c });
    const bark = new THREE.MeshStandardMaterial({ color: '#4a3528', flatShading: true, roughness: 1 });
    scene.add(instances(G.trunk, bark, pineT), instances(G.pine, flat(), pineC), instances(G.cap, flat({ color: '#f3f7ff' }), caps));
    scene.add(instances(G.trunk, bark, leafT), instances(G.crown, flat(), leafC), instances(G.bare, flat(), bare));
    scene.add(instances(new THREE.IcosahedronGeometry(1, 0), flat(), bushes), instances(new THREE.DodecahedronGeometry(1, 0), flat(), rocks));
    scene.add(instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), cover));
  }

  // Weathered wood that stays brown on its shaded side: the telephone poles and the frames of the signs over the road.
  const wood = new THREE.MeshStandardMaterial({ color: '#9c7556', emissive: '#2e1f14', roughness: 0.95 });

  /* Telephone poles and wires, Route 66 style */
  {
    const poles = [], wire = [];
    const U = -(HALF + 9);
    let prev = null;
    for (let s = sFrom; s < sTo; s += 34) {
      const p = at(s, U);
      poles.push({ x: p.x, y: groundH(p.x, p.z) - 0.2, z: p.z, ry: p.yaw });
      const ends = [-1.1, 1.1].map(o => { const q = at(s, U + o); return new THREE.Vector3(q.x, 7.3 + groundH(p.x, p.z) - 0.2, q.z); });
      if (prev) {
        for (let k = 0; k < 2; k++) {
          const a = prev[k], b = ends[k];
          for (let i = 0; i < 10; i++) {
            const t0 = i / 10, t1 = (i + 1) / 10;
            const sag = t => 0.9 * 4 * t * (1 - t);
            wire.push(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0 - sag(t0), a.z + (b.z - a.z) * t0);
            wire.push(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1 - sag(t1), a.z + (b.z - a.z) * t1);
          }
        }
      }
      prev = ends;
    }
    scene.add(instances(poleGeo(), wood, poles));
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: '#140c16', transparent: true, opacity: 0.8 })));
  }

  /* Stops along the road */
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  const dark = new THREE.MeshStandardMaterial({ color: '#17131c', roughness: 0.55, metalness: 0.4 });
  const tags = [], dots = [];
  const boardGeo = {
    rim: new THREE.PlaneGeometry(3.5, 4.6),
    face: new THREE.PlaneGeometry(3.3, 4.4), // 3:4, like IGDB's covers
    pool: new THREE.PlaneGeometry(7, 4.4).rotateX(-Math.PI / 2),
  };

  function coverMat(g) {
    const mat = new THREE.MeshBasicMaterial({ map: fallbackTex(g), toneMapped: false, color: '#e8e8e8' });
    if (g.igdb?.cover) {
      loader.load(igdbImg(g.igdb.cover, 'cover_big_2x'), t => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = maxAniso;
        mat.map.dispose();
        mat.map = t;
        mat.needsUpdate = true;
      });
    }
    return mat;
  }

  const boardMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.1, flatShading: true });
  const builds = {};
  function board(s, side, color, mat, style = 'steel') {
    const grp = new THREE.Group();
    const p = at(s, side * (HALF + 4.4));
    grp.position.set(p.x, 0, p.z);
    grp.rotation.y = p.yaw - side * 0.42;
    const b = builds[style] ??= boardBuild(style);
    grp.add(new THREE.Mesh(b.geo, boardMat));
    if (style === 'steel') for (const x of [-1.1, 1.1]) { const l = glowSprite('#ffd9a0', 1.3, 0.85); l.position.set(x, 7.6, 0.9); grp.add(l); }
    const rim = new THREE.Mesh(boardGeo.rim, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    rim.position.set(0, 5, 0.11);
    const face = new THREE.Mesh(boardGeo.face, mat);
    face.position.set(0, 5, 0.14);
    const pool = new THREE.Mesh(boardGeo.pool, new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    pool.position.set(0, 0.06, 1.6);
    grp.add(rim, face, pool);
    scene.add(grp);
    grp.updateMatrixWorld(true);
    return new THREE.Vector3(0, b.top, 0).applyMatrix4(grp.matrixWorld);
  }

  function tag(s, pos, color, title, sub, onClick) {
    const el = document.createElement('button');
    el.className = 'tag glass';
    el.style.setProperty('--c', color);
    el.style.visibility = 'hidden';
    const b = document.createElement('b');
    b.textContent = title;
    el.append(b);
    if (sub) { const sm = document.createElement('small'); sm.textContent = sub; el.append(sm); }
    if (onClick) el.addEventListener('click', () => onClick(el)); else el.style.pointerEvents = 'none';
    ui.append(el);
    tags.push({ el, pos, s, vis: false });
  }

  // A sign that counts games instead of showing one: those from before the journal, or from sometime in a year.
  function countBoard(s, side, n, line) {
    const played = n === 1 ? 'game played' : 'games played';
    const tex = signTex((x, w) => {
      x.fillStyle = '#fa2d48';
      x.fillRect(0, 0, w, 14);
      x.textAlign = 'center';
      x.fillStyle = '#fff';
      x.font = `800 250px ${FONT}`;
      x.fillText(String(n), w / 2, 360);
      x.font = `700 46px ${FONT}`;
      x.fillStyle = 'rgba(255,255,255,.8)';
      x.fillText(played, w / 2, 450);
      x.fillText(line, w / 2, 510);
    });
    const pos = board(s, side, '#fa2d48', new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), 'concrete');
    tag(s, pos, '#fa2d48', `${n} ${played}`, line, () => { location.hash = '#/'; });
  }

  function dot(s, color, label, cls = '') {
    dots.push({ s, color, label, cls });
  }

  // An overhead sign across the road, like the Today gantry. `sub` adds a second, smaller line.
  function gantry(at_s, draw, sub = '') {
    const f = frame(at_s);
    const grp = new THREE.Group();
    grp.position.set(f.x, 0, f.z);
    grp.rotation.y = f.yaw;
    const span = HALF + 1.8;
    for (const x of [-span, span]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 7.2, 0.28), wood);
      post.position.set(x, 3.6, 0);
      const lamp = glowSprite('#ff5a6e', 1.3, 0.8);
      lamp.position.set(x, 7.5, 0);
      grp.add(post, lamp);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.28, 0.32, 0.32), wood);
    beam.position.y = 7.1;
    const tall = sub ? 1.5 : 1;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.6 * tall), new THREE.MeshBasicMaterial({ map: canvasTex(1024, 256 * tall, (x, w, h) => {
      x.fillStyle = '#120c18';
      x.fillRect(0, 0, w, h);
      x.strokeStyle = '#fa2d48';
      x.lineWidth = 10;
      x.strokeRect(5, 5, w - 10, h - 10);
      x.textBaseline = 'middle';
      draw(x, w, 256);
      if (!sub) return;
      x.fillStyle = 'rgba(255,255,255,.14)';
      x.fillRect(56, 236, w - 112, 3);
      x.textAlign = 'center';
      x.fillStyle = 'rgba(255,255,255,.78)';
      x.font = `650 64px ${FONT}`;
      x.fillText(sub, w / 2, 310);
    }), toneMapped: false }));
    panel.position.set(0, 6.9 - 0.8 * tall, 0.18);
    grp.add(beam, panel);
    scene.add(grp);
    return grp;
  }

  // Start of the trip: Today overhead on this year's trip, the year on earlier ones.
  const startGantry = gantry(22, (x, w, h) => {
    if (thisYear) {
      x.font = `800 96px ${FONT}`;
      x.fillStyle = '#fa2d48';
      x.fillText('TODAY', 56, h / 2 + 4);
      x.textAlign = 'right';
      x.fillStyle = '#fff';
      x.font = `700 80px ${FONT}`;
      x.fillText(fmt(today), w - 56, h / 2 + 4);
    } else {
      x.textAlign = 'center';
      x.font = `800 120px ${FONT}`;
      x.fillStyle = '#fff';
      x.fillText(String(year), w / 2, h / 2 + 6);
    }
  }, gamesPlayed(playedIn(games, year, today)));
  if (thisYear) {
    const lineGeo = new THREE.PlaneGeometry(HALF * 2, 0.32);
    lineGeo.rotateX(-Math.PI / 2);
    const line = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color: '#fa2d48', toneMapped: false }));
    line.position.y = 0.035;
    startGantry.add(line);
  }
  dot(0, '#ffffff', thisYear ? 'Today' : `End of ${year}`, 'today');

  let side = -1;
  const lanes = [];
  for (const e of ev) {
    side = -side;
    if (e.someday) {
      countBoard(e.s + 3, side, e.someday.length, `sometime in ${year}`);
      dot(e.s, '#fa2d48', `Sometime in ${year}`);
      continue;
    }
    const color = COLORS[e.g.status] ?? COLORS.played;
    const pos = board(e.s + 3, side, color, coverMat(e.g), BOARD_STYLES[e.g.hue % BOARD_STYLES.length]);
    // Both dates when there are both, the year once when they share it: 22 Mar – 28 Mar 2026.
    const { started: a, finished: b } = e.g;
    const sub = a && b && !e.g.finishedPart ? `${a.getFullYear() === b.getFullYear() ? fmt(a).replace(/ \d{4}$/, '') : fmt(a)} – ${fmt(b)}` : a ? `Started ${fmt(a)}` : `Finished ${e.g.finishedLabel}`;
    tag(e.s, pos, color, e.g.name, sub, el => openPass(e.g, el));
    dot(e.s, color, e.g.name);
  }

  // Glowing lines on the road for how long each game was played.
  for (const g of games) {
    const a = g.started, b = g.finished ?? (g.status === 'playing' ? today : null);
    if (!a || !b || b < T.y0 || a > T.from) continue;
    const s0 = sAtDate(knots, b), s1 = sAtDate(knots, a);
    if (s1 <= s0) continue;
    const e = { s: s0, g };
    let lane = lanes.findIndex(endS => endS < e.s);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = s1;
    const u = -HALF + 0.55 + (lane % 4) * 0.34;
    scene.add(new THREE.Mesh(strip(e.s, s1, u, u + 0.16, 0.03, 1), new THREE.MeshBasicMaterial({ color: COLORS[e.g.status] ?? COLORS.played, toneMapped: false, side: THREE.DoubleSide })));
  }

  // A sign where each month begins, driving back: at the start of the month after it.
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthMid = MONTHS.map((_, m) => (new Date(year, m, 1) <= T.from ? sAtDate(knots, new Date(year, m, 15)) : null));
  {
    const placed = [...ev.map(e => e.s), 22];
    for (let m = 0; m < 11; m++) {
      if (new Date(year, m + 1, 1) > T.from) continue;
      let s = sAtDate(knots, new Date(year, m + 1, 1));
      for (const q of placed) if (Math.abs(s - q) < 10) s = q + 10;
      placed.push(s);
      const tex = canvasTex(512, 200, (x, w, h) => {
        x.fillStyle = '#1f5b3d';
        x.beginPath(); x.roundRect(6, 6, w - 12, h - 12, 26); x.fill();
        x.strokeStyle = '#f4f1ea'; x.lineWidth = 7;
        x.beginPath(); x.roundRect(20, 20, w - 40, h - 40, 16); x.stroke();
        x.fillStyle = '#f4f1ea'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.font = `800 86px ${FONT}`;
        x.fillText(MONTHS[m], w / 2, h / 2 + 4);
      });
      const p = at(s, -(HALF + 1.8));
      const grp = new THREE.Group();
      grp.position.set(p.x, 0, p.z);
      grp.rotation.y = p.yaw + 0.35;
      for (const px of [-0.7, 0.7]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.2, 0.09), dark);
        post.position.set(px, 1.1, 0);
        grp.add(post);
      }
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.9), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      plate.position.set(0, 2.4, 0.06);
      grp.add(plate);
      scene.add(grp);
    }
  }

  // End of the trip: the way back to the year before, or on the oldest trip, the games from before the journal.
  if (older) {
    gantry(end + 12, (x, w, h) => {
      x.textAlign = 'center';
      x.font = `800 96px ${FONT}`;
      x.fillStyle = '#fff';
      x.fillText(`Back to ${older}  →`, w / 2, h / 2 + 4);
    }, gamesPlayed(playedIn(games, older, today)));
  } else if (undated) {
    countBoard(end + 30, -1, undated, 'before the journal');
    dot(end, '#fa2d48', 'Before the journal');
  }

  /* Weather that follows the season at the car */
  const weather = [
    { color: '#ffffff', size: 0.38, fall: 1.5, sway: 0.5, opacity: 0.95, top: 22 },
    { color: '#ffc4dc', size: 0.26, fall: 0.55, sway: 1.3, opacity: 0.9, top: 16 },
    { color: '#ffe88a', size: 0.26, fall: 0, sway: 0.7, opacity: 1, top: 4, add: true },
    { color: '#ff9a3c', size: 0.3, fall: 1.0, sway: 1.5, opacity: 0.95, top: 18 },
  ].map((o, i) => {
    const n = coarse ? 450 : 900, R = rng(90 + i), pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let k = 0; k < n; k++) { pos.set([(R() - 0.5) * 90, R() * o.top, (R() - 0.5) * 90], k * 3); seed[k] = R() * 100; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({
      map: glowTex, color: o.color, size: o.size, transparent: true, depthWrite: false, opacity: 0,
      blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: !o.add,
    }));
    pts.frustumCulled = false;
    pts.visible = false;
    scene.add(pts);
    return { ...o, pts, pos, seed, n };
  });
  function updateWeather(dt, wNow, cx, cz) {
    weather.forEach((o, i) => {
      const k = wNow[i] * (i === 0 ? smooth(0.2, 0.7, wNow[0]) * 1.2 : 1);
      o.pts.visible = k > 0.01;
      if (!o.pts.visible) return;
      o.pts.material.opacity = Math.min(1, k) * o.opacity;
      const p = o.pos;
      for (let j = 0; j < o.n; j++) {
        const a = j * 3, sd = o.seed[j];
        if (o.fall) {
          p[a + 1] -= o.fall * dt * (0.7 + (sd % 1) * 0.6);
          p[a] += Math.sin(time * 1.3 + sd) * o.sway * dt;
          p[a + 2] += Math.cos(time * 1.1 + sd) * o.sway * dt * 0.6;
          if (p[a + 1] < 0) p[a + 1] += o.top;
        } else {
          p[a] += Math.sin(time * 0.7 + sd) * o.sway * dt;
          p[a + 1] = 0.6 + (o.top - 0.6) * (0.5 + 0.5 * Math.sin(time * 0.4 + sd * 3));
          p[a + 2] += Math.cos(time * 0.5 + sd) * o.sway * dt;
        }
        if (p[a] - cx > 45) p[a] -= 90; else if (p[a] - cx < -45) p[a] += 90;
        if (p[a + 2] - cz > 45) p[a + 2] -= 90; else if (p[a + 2] - cz < -45) p[a + 2] += 90;
      }
      o.pts.geometry.attributes.position.needsUpdate = true;
    });
  }

  /* The car */
  const { car, body, wheels, tails, tail, rev, revs, exhaust } = buildCar();
  const REV_OFF = new THREE.Color('#4a4d55'), REV_ON = new THREE.Color('#ffffff');
  scene.add(car);

  // Exhaust smoke: a small pool of soft points left behind in the world, thicker in the cold and when accelerating.
  const SMOKE = coarse ? 40 : 64;
  const smoke = { pos: new Float32Array(SMOKE * 3), size: new Float32Array(SMOKE), alpha: new Float32Array(SMOKE), vel: new Float32Array(SMOKE * 3), life: new Float32Array(SMOKE), max: new Float32Array(SMOKE).fill(1), next: 0, due: 0 };
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smoke.pos, 3));
  smokeGeo.setAttribute('size', new THREE.BufferAttribute(smoke.size, 1));
  smokeGeo.setAttribute('alpha', new THREE.BufferAttribute(smoke.alpha, 1));
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: smokeTex }, color: { value: new THREE.Color('#dcd8e0') }, scale: { value: 400 } },
    vertexShader: `attribute float size; attribute float alpha; uniform float scale; varying float vA;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vA = alpha * smoothstep(1.5, 4.5, -mv.z);
        gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 color; varying float vA;
      void main() { float a = texture2D(map, gl_PointCoord).a * vA; if (a < 0.004) discard; gl_FragColor = vec4(color, a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
  const smokePts = new THREE.Points(smokeGeo, smokeMat);
  smokePts.frustumCulled = false;
  scene.add(smokePts);
  const pipeAt = new THREE.Vector3(), back = new THREE.Vector3();
  function updateSmoke(dt, throttle, cold) {
    car.updateMatrixWorld();
    pipeAt.copy(exhaust);
    body.localToWorld(pipeAt);
    back.set(Math.sin(car.rotation.y), 0, Math.cos(car.rotation.y)); // behind the car
    smoke.due += dt * (10 + throttle * 40);
    while (smoke.due >= 1) {
      smoke.due -= 1;
      const i = smoke.next, a = i * 3;
      smoke.next = (i + 1) % SMOKE;
      smoke.pos[a] = pipeAt.x; smoke.pos[a + 1] = pipeAt.y; smoke.pos[a + 2] = pipeAt.z;
      const out = 1.2 + throttle * 2.5;
      smoke.vel[a] = back.x * out + (Math.random() - 0.5) * 0.5;
      smoke.vel[a + 1] = 0.35 + Math.random() * 0.4;
      smoke.vel[a + 2] = back.z * out + (Math.random() - 0.5) * 0.5;
      smoke.life[i] = 0;
      smoke.max[i] = 0.9 + Math.random() * 0.6;
    }
    const strength = 0.05 + cold * 0.17 + throttle * 0.14;
    for (let i = 0; i < SMOKE; i++) {
      const a = i * 3;
      smoke.life[i] += dt;
      const t = smoke.life[i] / smoke.max[i];
      if (t >= 1) { smoke.alpha[i] = 0; continue; }
      const drag = Math.exp(-dt * 1.6);
      smoke.vel[a] *= drag; smoke.vel[a + 2] *= drag; smoke.vel[a + 1] = smoke.vel[a + 1] * drag + dt * 0.25;
      smoke.pos[a] += smoke.vel[a] * dt; smoke.pos[a + 1] += smoke.vel[a + 1] * dt; smoke.pos[a + 2] += smoke.vel[a + 2] * dt;
      smoke.size[i] = 0.35 + t * 2.2;
      smoke.alpha[i] = strength * smooth(0, 0.08, t) * Math.pow(1 - t, 1.6);
    }
    for (const k of ['position', 'size', 'alpha']) smokeGeo.attributes[k].needsUpdate = true;
  }

  /* Animals: deer in the fields, rabbits (white hares in winter) by the verge, birds overhead */
  const animalMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
  const deer = [], rabbits = [];
  {
    const R = rng(404);
    for (let s0 = 70; s0 < end + 120; s0 += 120 + R() * 110) {
      const side = R() < 0.5 ? -1 : 1, u0 = side * (HALF + 7 + R() * 16), n = 2 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const o = { s: s0 + (R() - 0.5) * 14, u: u0 + side * (R() - 0.3) * 8, side, yaw: R() * 6.28, head: -1.5, state: 0, t: R() * 4, phase: R() * 6 };
        o.home = { ...o };
        deer.push(o);
      }
    }
    for (let s0 = 50; s0 < end + 80; s0 += 35 + R() * 55) {
      const side = R() < 0.5 ? -1 : 1;
      const o = { s: s0, u: side * (HALF + 2 + R() * 7), side, yaw: R() * 6.28, state: 0, t: R() * 3, hop: 0 };
      weightsAt(s0, w);
      o.c = new THREE.Color(w[0] > 0.5 ? '#eef0f4' : R() < 0.5 ? '#8b6b4e' : '#9c7b5a');
      rabbits.push(o);
    }
  }
  const DG = deerGeos();
  const deerBody = new THREE.InstancedMesh(DG.body, animalMat, Math.max(1, deer.length));
  const deerHead = new THREE.InstancedMesh(DG.head, animalMat, Math.max(1, deer.length));
  const rabbitMesh = new THREE.InstancedMesh(rabbitGeo(), new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.95 }), Math.max(1, rabbits.length));
  deerBody.count = deerHead.count = deer.length;
  rabbitMesh.count = rabbits.length;
  rabbits.forEach((o, i) => rabbitMesh.setColorAt(i, o.c));
  for (const m of [deerBody, deerHead, rabbitMesh]) { m.frustumCulled = false; scene.add(m); }
  const headM = new THREE.Matrix4(), pivot = new THREE.Matrix4().makeTranslation(0.5, 1.05, 0), tilt = new THREE.Matrix4();
  const pose = new THREE.Object3D();
  pose.rotation.order = 'YXZ';
  function placeAnimal(mesh, i, o, lift, pitch) {
    const p = at(o.s, o.u);
    pose.position.set(p.x, groundH(p.x, p.z) - 0.05 + lift, p.z);
    pose.rotation.set(0, o.yaw, pitch);
    pose.updateMatrix();
    mesh.setMatrixAt(i, pose.matrix);
  }
  // Yaw that points a +x model at a world direction; and the way out of the road for an animal.
  const yawTo = (dx, dz) => Math.atan2(-dz, dx);
  const awayYaw = o => { const f = frame(o.s); return yawTo(f.rx * o.side, f.rz * o.side); };
  // Ease an angle toward another the short way round.
  const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
  function updateAnimals(dt) {
    const moving = Math.abs(vel) > 2, cf = frame(s);
    deer.forEach((o, i) => {
      const near = Math.abs(o.s - s), close = near < 90;
      if (!close && o.state === 0 && o.drawn) return;
      o.t -= dt;
      if (o.state === 0) { // grazing, now and then lifting the head
        if (moving && near < 34) { o.state = 1; o.t = 0.5 + Math.random() * 0.6; }
        else if (o.t < 0) o.t = 2 + Math.random() * 5;
        o.head += ((o.t < 1.2 ? -0.1 : -2.1) - o.head) * (1 - Math.exp(-dt * 3));
      } else if (o.state === 1) { // alert: head up, turned toward the car
        o.head += (0.1 - o.head) * (1 - Math.exp(-dt * 6));
        const p = at(o.s, o.u);
        o.yaw = turn(o.yaw, yawTo(cf.x - p.x, cf.z - p.z), 1 - Math.exp(-dt * 3));
        if (o.t < 0) {
          if (moving && near < 20) { o.state = 2; o.t = 2.2 + Math.random(); o.run = o.side * (0.6 + Math.random() * 0.5); }
          else if (!moving || near > 40) { o.state = 0; o.t = 3; }
          else o.t = 0.3;
        }
      } else { // bounding away from the road
        o.u += o.run * dt * 8;
        o.s += (Math.random() - 0.5) * dt * 2;
        o.yaw = turn(o.yaw, awayYaw(o), 1 - Math.exp(-dt * 8));
        o.phase += dt * 9;
        o.head += (-0.15 - o.head) * (1 - Math.exp(-dt * 8));
        if (o.t < 0) { o.state = 0; o.t = 4 + Math.random() * 4; }
      }
      const lift = o.state === 2 ? Math.abs(Math.sin(o.phase)) * 0.8 : 0;
      const pitch = o.state === 2 ? Math.cos(o.phase) * 0.18 : 0;
      placeAnimal(deerBody, i, o, lift, pitch);
      deerBody.getMatrixAt(i, headM);
      headM.multiply(pivot).multiply(tilt.makeRotationZ(o.head));
      deerHead.setMatrixAt(i, headM);
      o.drawn = true;
    });
    rabbits.forEach((o, i) => {
      const near = Math.abs(o.s - s);
      if (near > 70 && o.state === 0 && o.drawn) return;
      o.t -= dt;
      if (o.state === 0) {
        if (moving && near < 14) { o.state = 1; o.t = 1.2 + Math.random(); o.yaw = awayYaw(o) + (Math.random() - 0.5) * 0.6; }
        else if (o.t < 0) { o.t = 1.5 + Math.random() * 3; o.yaw += (Math.random() - 0.5) * 2; o.hop = Math.PI; }
        if (o.hop > 0) o.hop -= dt * 9;
      } else {
        o.hop = (o.hop <= 0 ? o.hop + Math.PI : o.hop) - dt * 14;
        o.u += o.side * dt * 5;
        if (o.t < 0) { o.state = 0; o.t = 3; o.hop = 0; }
      }
      placeAnimal(rabbitMesh, i, o, o.hop > 0 ? Math.sin(o.hop) * 0.32 : 0, 0);
      o.drawn = true;
    });
    deerBody.instanceMatrix.needsUpdate = deerHead.instanceMatrix.needsUpdate = rabbitMesh.instanceMatrix.needsUpdate = true;
  }

  // Birds: a few flocks crossing the sky. Geese in a V in spring and autumn, loose flocks otherwise.
  const FLOCKS = coarse ? 3 : 4, PER = 11;
  const birdMat = new THREE.MeshBasicMaterial({ color: '#1d1620', side: THREE.DoubleSide });
  const flapTime = { value: 0 };
  birdMat.onBeforeCompile = sh => {
    sh.uniforms.uTime = flapTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; attribute float phase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += sin(uTime * 10.0 + phase) * abs(position.z) * 0.7;');
  };
  const birdMesh = new THREE.InstancedMesh(birdGeo(), birdMat, FLOCKS * PER);
  birdMesh.geometry.setAttribute('phase', new THREE.InstancedBufferAttribute(Float32Array.from({ length: FLOCKS * PER }, () => Math.random() * 6.28), 1));
  birdMesh.frustumCulled = false;
  scene.add(birdMesh);
  const flocks = Array.from({ length: FLOCKS }, (_, i) => ({ t: -i * 6, dead: true }));
  function spawnFlock(f, w4) {
    const season = w4.indexOf(Math.max(...w4));
    const geese = season === 1 || season === 3;
    const from = Math.random() < 0.5 ? -1 : 1;
    const c = frame(s + 60 + Math.random() * 160);
    f.x = c.x + c.rx * from * 140; f.z = c.z + c.rz * from * 140;
    f.y = 18 + Math.random() * 26;
    const ang = Math.atan2(-c.rz * from, -c.rx * from) + (Math.random() - 0.5) * 0.7;
    f.vx = Math.cos(ang) * (geese ? 11 : 8); f.vz = Math.sin(ang) * (geese ? 11 : 8);
    f.n = season === 0 ? 4 + Math.floor(Math.random() * 4) : geese ? 7 + Math.floor(Math.random() * 5) : 6 + Math.floor(Math.random() * 6);
    f.size = geese ? 1.7 : 0.9;
    f.geese = geese;
    f.offs = Array.from({ length: PER }, (_, k) => geese
      ? { a: (Math.ceil(k / 2) * (k % 2 ? 1 : -1)), b: Math.ceil(k / 2), y: 0 }
      : { a: (Math.random() - 0.5) * 9, b: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 3 });
    f.dead = false;
    f.age = 0;
  }
  function updateBirds(dt) {
    flapTime.value = time;
    flocks.forEach((f, fi) => {
      f.t += dt;
      if (f.dead) { if (f.t > 0) spawnFlock(f, wNow); else { for (let k = 0; k < PER; k++) hideBird(fi * PER + k); return; } }
      f.age += dt;
      f.x += f.vx * dt; f.z += f.vz * dt;
      const yaw = Math.atan2(-f.vz, f.vx);
      for (let k = 0; k < PER; k++) {
        const idx = fi * PER + k;
        if (k >= f.n) { hideBird(idx); continue; }
        const o = f.offs[k];
        // V: a = sideways rank, b = rows back; loose: scattered
        const side = f.geese ? o.a * 2.2 : o.a, backw = f.geese ? o.b * 2.4 : o.b;
        const cx = Math.cos(yaw), sz = Math.sin(yaw);
        dummy.position.set(f.x - cx * backw + sz * side, f.y + o.y + Math.sin(time * 0.8 + k) * 0.4, f.z + sz * backw + cx * side);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(f.size);
        dummy.updateMatrix();
        birdMesh.setMatrixAt(idx, dummy.matrix);
      }
      if (f.age > 40) { f.dead = true; f.t = -(4 + Math.random() * 10); }
    });
    birdMesh.instanceMatrix.needsUpdate = true;
  }
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const hideBird = i => birdMesh.setMatrixAt(i, hidden);

  /* HUD, scrubber, buttons */
  const top = document.createElement('div');
  top.className = 'road-top';
  const hud = document.createElement('div');
  hud.className = 'road-hud glass';
  hud.innerHTML = '<small></small><b></b>';
  const [hudCap, hudDate] = hud.children;
  const yearBtn = (y, dir) => {
    const b = document.createElement('button');
    b.className = 'year-btn glass';
    if (y == null) b.style.visibility = 'hidden';
    else { b.textContent = dir < 0 ? `‹ ${y}` : `${y} ›`; b.addEventListener('click', () => onYear?.(y)); }
    return b;
  };
  top.append(yearBtn(older, -1), hud, yearBtn(newer, 1));
  const scrub = document.createElement('div');
  scrub.className = 'scrub';
  scrub.innerHTML = '<div class="scrub-track"></div>';
  for (const d of dots) {
    const b = document.createElement('button');
    b.className = `scrub-dot ${d.cls}`;
    b.style.top = `${(d.s / end) * 100}%`;
    b.style.setProperty('--c', d.color);
    b.setAttribute('aria-label', d.label);
    b.title = d.label;
    b.addEventListener('click', () => glide(d.s * PX, 1100));
    scrub.append(b);
  }
  MONTHS.forEach((m, i) => {
    if (monthMid[i] == null) return;
    const l = document.createElement('span');
    l.className = 'scrub-month';
    l.textContent = m[0];
    l.style.top = `${(monthMid[i] / end) * 100}%`;
    scrub.append(l);
  });
  const carDot = document.createElement('div');
  carDot.className = 'scrub-car';
  scrub.append(carDot);
  const todayBtn = document.createElement('button');
  todayBtn.className = 'road-btn glass';
  todayBtn.textContent = 'Back to today';
  todayBtn.addEventListener('click', () => { if (thisYear) glide(0, 1400); else onYear?.(today.getFullYear()); });
  const hint = document.createElement('div');
  hint.className = 'road-hint';
  hint.innerHTML = `<i></i><span>${coarse ? 'Swipe up' : 'Scroll'} to drive</span>`;
  ui.prepend(top, scrub, todayBtn, hint);

  /* Motion */
  let active = false, first = true, raf = 0, last = 0, time = 0;
  let s = 0, vel = 0, accel = 0, W = 1, H = 1, baseFov = 50;
  let pitch = 0, pitchV = 0, roll = 0, rollV = 0, brakeGlow = 0, revGlow = 0, travel = false;
  let px = 0, py = 0, ppx = 0, ppy = 0;
  let tween = 0, hudText = '', dominant = -1;
  const wNow = [0, 0, 0, 0], cTmp = new THREE.Color();
  function updateSeason() {
    weightsAt(s, wNow);
    blend('top', wNow, skyMat.uniforms.top.value);
    blend('mid', wNow, skyMat.uniforms.mid.value);
    blend('horizon', wNow, skyMat.uniforms.horizon.value);
    blend('glow', wNow, skyMat.uniforms.glow.value);
    blend('fog', wNow, scene.fog.color);
    blend('ridgeTop', wNow, ridgeMat.uniforms.top.value);
    blend('ridgeBot', wNow, ridgeMat.uniforms.bottom.value);
    blend('hemiSky', wNow, hemi.color);
    blend('hemiGround', wNow, hemi.groundColor);
    blend('sun', wNow, sunLight.color);
    sunLight.intensity = blendNum('sunI', wNow);
    hemi.intensity = blendNum('hemiI', wNow);
    sun.material.color.copy(blend('glow', wNow, cTmp)).lerp(new THREE.Color('#ffffff'), 0.5);
    starMat.opacity = blendNum('star', wNow);
    blend('horizon', wNow, cloudMat.color).lerp(blend('glow', wNow, cTmp), 0.45).lerp(WHITE, 0.3);
    const top = wNow.indexOf(Math.max(...wNow));
    if (top !== dominant) { dominant = top; refreshEnv(); }
  }
  const camPos = new THREE.Vector3(), look = new THREE.Vector3(), want = new THREE.Vector3(), wantLook = new THREE.Vector3(), v = new THREE.Vector3();

  function glide(toY, dur) {
    cancelGlide();
    travel = true;
    const from = scrollY, t0 = performance.now();
    if (reduced) { scrollTo(0, toY); return; }
    const step = t => {
      const k = Math.min(1, (t - t0) / dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      scrollTo(0, from + (toY - from) * e);
      tween = k < 1 ? requestAnimationFrame(step) : 0;
    };
    tween = requestAnimationFrame(step);
  }
  function cancelGlide() { if (tween) cancelAnimationFrame(tween); tween = 0; }
  for (const type of ['wheel', 'touchstart', 'keydown']) {
    addEventListener(type, e => {
      if (!active || e.target.closest?.('.scrub, .road-btn')) return;
      cancelGlide();
      travel = false;
      hint.classList.add('gone');
    }, on);
  }
  addEventListener('pointermove', e => {
    if (!active || coarse) return;
    px = (e.clientX / innerWidth - 0.5) * 2;
    py = (e.clientY / innerHeight - 0.5) * 2;
  }, on);

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    W = w; H = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    baseFov = camera.aspect < 0.8 ? 64 : camera.aspect < 1.3 ? 56 : 48;
    spacer.style.height = `${Math.ceil(end * PX + innerHeight)}px`;
  }
  addEventListener('resize', () => { if (active) resize(); }, on);

  function placeCamera(dt) {
    const narrow = camera.aspect < 0.8;
    const back = narrow ? 11.5 : 8.8, up = narrow ? 4.4 : 3.4;
    ppx += (px - ppx) * (1 - Math.exp(-dt * 3));
    ppy += (py - ppy) * (1 - Math.exp(-dt * 3));
    const b = at(s - back, ppx * 1.6);
    want.set(b.x, up - ppy * 0.8, b.z);
    const a = at(s + 10, 0);
    wantLook.set(a.x, 1.3, a.z);
    const k = dt ? 1 - Math.exp(-dt * 6) : 1;
    camPos.lerp(want, k);
    // Going forward the camera falls a little behind; backing up, the same lag would bring it over the car,
    // so it never comes closer than `back` along the road.
    const c = at(s, 0), t = at(s - 1, 0), fx = c.x - t.x, fz = c.z - t.z;
    const d = (c.x - camPos.x) * fx + (c.z - camPos.z) * fz;
    if (d < back) { camPos.x -= fx * (back - d); camPos.z -= fz * (back - d); }
    look.lerp(wantLook, k);
    camera.position.copy(camPos);
    camera.lookAt(look);
  }

  function updateTags() {
    for (const t of tags) {
      const ahead = t.s - s;
      let o = ahead < -6 ? 0 : ahead < 0 ? 1 + ahead / 6 : 1 - smooth(50, 95, ahead);
      if (o > 0.01) {
        v.copy(t.pos).project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1.15 || v.y > 1.1 || v.y < -1.2) o = 0;
      }
      if (o <= 0.01) {
        if (t.vis) { t.el.style.visibility = 'hidden'; t.vis = false; }
        continue;
      }
      if (!t.vis) { t.el.style.visibility = 'visible'; t.vis = true; t.w = t.el.offsetWidth; }
      const sc = clamp(1.15 - ahead / 170, 0.72, 1.05);
      const half = (t.w * sc) / 2 + 10;
      const x = clamp(((v.x + 1) / 2) * W, half, Math.max(half, W - half - 36));
      t.el.style.transform = `translate3d(${x.toFixed(1)}px, ${((1 - v.y) / 2 * H).toFixed(1)}px, 0) translate(-50%, -100%) scale(${sc.toFixed(3)})`;
      t.el.style.opacity = o.toFixed(3);
      t.el.style.zIndex = String(1000 - Math.round(ahead));
    }
  }

  function updateHud() {
    const raw = dateAt(knots, s);
    const d = new Date(raw.getFullYear(), raw.getMonth(), raw.getDate() + (raw.getHours() >= 12 ? 1 : 0));
    const diff = Math.round((d - today) / DAY);
    const season = SEASON_NAMES[wNow.indexOf(Math.max(...wNow))];
    const cap = `${season} · ${diff >= 0 ? 'You are here' : 'Looking back'}`;
    const txt = fmt(d);
    if (cap + txt !== hudText) { hudText = cap + txt; hudCap.textContent = cap; hudDate.textContent = txt; }
    carDot.style.top = `${(s / end) * 100}%`;
    const away = !tween && (!thisYear || s > 60);
    todayBtn.classList.toggle('show', away);
    if (away) hint.classList.add('gone');
  }

  function loop(t) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    time += dt;
    // The car drives toward the scroll position: limited acceleration, firmer braking, and a speed that
    // lets it stop right there. Long scrolls raise all three a little. Jumps from the scrubber or
    // Back to today travel with the glide instead, so they take a second or two, not ten.
    const target = clamp(scrollY / PX, 0, end);
    const prev = s, prevVel = vel;
    const gap = target - s, far = Math.abs(gap);
    if (travel) {
      s += gap * (1 - Math.exp(-dt * 3.2));
      vel = dt ? (s - prev) / dt : 0;
      if (!tween && far < 3) travel = false;
    } else {
      const k = 1 + Math.max(0, far - 40) / 25;
      const want = Math.sign(gap) * Math.min(TOP * k, Math.sqrt(2 * BRAKE * k * far) * 0.85);
      const speeding = Math.abs(want) > Math.abs(vel) && Math.sign(want) === Math.sign(vel || want);
      const lim = (speeding ? ACCEL : BRAKE * 1.6) * k * dt;
      vel += clamp(want - vel, -lim, lim);
      s += vel * dt;
      if ((far < 0.05 && Math.abs(vel) < 0.6) || (s - target) * Math.sign(gap) > 0) { s = target; vel = Math.abs(vel) < 0.6 ? 0 : vel * 0.5; }
    }
    s = clamp(s, 0, end);
    const ds = s - prev;
    accel += ((dt ? (vel - prevVel) / dt : 0) - accel) * (1 - Math.exp(-dt * 6));

    const f = frame(s);
    car.position.set(f.x, 0, f.z);
    car.rotation.y = f.yaw;
    for (const w of wheels) w.rotation.z -= ds / 0.42;
    const speed = Math.min(1, Math.abs(vel) / 25);
    body.position.y = Math.sin(time * 31) * 0.004 + Math.sin(time * 9) * 0.012 * speed;
    // Suspension: the nose lifts when speeding up and dips when braking; the body leans out of curves.
    const curve = (frame(s + 2).yaw - f.yaw) / 2;
    const pitchT = clamp(accel * 0.0035, -0.045, 0.045);
    const rollT = clamp(vel * vel * curve * 0.009, -0.04, 0.04);
    pitchV += ((pitchT - pitch) * 70 - pitchV * 9) * dt; pitch += pitchV * dt;
    rollV += ((rollT - roll) * 50 - rollV * 8) * dt; roll += rollV * dt;
    body.rotation.z = pitch;
    body.rotation.x = roll;
    // Brake lights brighten while slowing down.
    const braking = Math.abs(vel) > 0.5 && accel * Math.sign(vel) < -1.5 ? 1 : 0;
    brakeGlow += (braking - brakeGlow) * (1 - Math.exp(-dt * 12));
    tail.color.setRGB(1, 0.12, 0.24).multiplyScalar(1 + brakeGlow * 1.2);
    for (const t of tails) { t.material.opacity = 0.85 + brakeGlow * 0.15; t.scale.setScalar(1.1 + brakeGlow * 0.45); }
    // Reversing lights while it backs up toward today.
    revGlow += ((vel < -0.5 ? 1 : 0) - revGlow) * (1 - Math.exp(-dt * 14));
    rev.color.copy(REV_OFF).lerp(REV_ON, revGlow);
    for (const r of revs) { r.visible = revGlow > 0.02; r.material.opacity = r.userData.max * revGlow; }
    updateSmoke(dt, clamp(accel * Math.sign(vel || 1) / ACCEL, 0, 1), wNow[0]);
    smokeMat.uniforms.scale.value = (H * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));

    updateSeason();
    placeCamera(dt);
    updateWeather(dt, wNow, camera.position.x, camera.position.z);
    updateClouds(dt);
    updateAnimals(dt);
    updateBirds(dt);
    const fov = baseFov + Math.min(7, Math.abs(vel) * 0.06);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * (1 - Math.exp(-dt * 4)); camera.updateProjectionMatrix(); }

    skyGroup.position.set(camera.position.x, 0, camera.position.z);
    sunLight.position.set(f.x - 40, 60, f.z - 120);
    sunLight.target.position.set(f.x, 0, f.z);
    fill.position.set(f.x + 10, 30, f.z + 60);
    fill.target.position.set(f.x, 0, f.z);

    updateTags();
    updateHud();
    renderer.render(scene, camera);
  }

  return {
    start() {
      active = true;
      resize();
      if (first) {
        first = false;
        scrollTo(0, 0);
        s = 0;
        placeCamera(0);
      } else {
        s = clamp(scrollY / PX, 0, end);
      }
      last = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    },
    stop() {
      active = false;
      cancelGlide();
      cancelAnimationFrame(raf);
    },
    // Free this year's road so another can be built on the same canvas.
    destroy() {
      this.stop();
      ac.abort();
      scene.traverse(o => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material ?? [])) { m.map?.dispose(); m.dispose(); }
      });
      envRT?.dispose();
      pmrem.dispose();
      renderer.renderLists.dispose();
      ui.replaceChildren();
    },
  };
}
