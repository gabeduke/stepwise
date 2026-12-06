// The 3D view. It draws whatever the Game says is true and animates the
// events it is handed; it never decides anything. Animations are cosmetic,
// so a throttled or hidden tab cannot stall the game.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { INTERVALS, isNatural, mod12, pcName } from './theory.js';
import { WORLDS } from './levels.js';

const STEP = Math.PI / 6; // one semitone = 30 degrees, so an octave is one full turn
const SPAN = STEP * 0.88;
const RISE = 0.55; // height gained per semitone
const R_IN = 4.3;
const R_OUT = 7.3;
const R_MID = (R_IN + R_OUT) / 2;
const THICK = 0.4;
const CORE = 0.75;

const IVORY = new THREE.Color('#efe4cc');
const INDIGO = new THREE.Color('#343a6e');
const MIST = new THREE.Color('#bfe9ff');

const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
const polar = (ang, r, y) => new THREE.Vector3(Math.cos(ang) * r, y, -Math.sin(ang) * r);

function sectorGeometry(rIn, rOut, span, depth) {
  const s = new THREE.Shape();
  s.absarc(0, 0, rOut, -span / 2, span / 2, false);
  s.absarc(0, 0, rIn, span / 2, -span / 2, true);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); // lay it flat: the top face is at y = depth
  g.translate(0, -depth, 0); // top face at y = 0
  return g;
}

function sectorOutline(rIn, rOut, span) {
  const pts = [];
  const n = 6;
  for (let k = 0; k <= n; k++) pts.push(polar(lerp(-span / 2, span / 2, k / n), rOut, 0));
  for (let k = n; k >= 0; k--) pts.push(polar(lerp(-span / 2, span / 2, k / n), rIn, 0));
  return new THREE.BufferGeometry().setFromPoints(pts);
}

const textCache = new Map();
function textTexture(text, color = '#ffffff', glow = 'rgba(0,0,0,0.75)') {
  const key = `${text}|${color}|${glow}`;
  if (textCache.has(key)) return textCache.get(key);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const x = c.getContext('2d');
  x.font = '700 84px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.lineWidth = 14;
  x.strokeStyle = glow;
  x.strokeText(text, 128, 68);
  x.fillStyle = color;
  x.fillText(text, 128, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  textCache.set(key, t);
  return t;
}

function textSprite(text, color, size = 1.5) {
  const m = new THREE.SpriteMaterial({ map: textTexture(text, color), transparent: true, depthWrite: false, fog: false });
  const s = new THREE.Sprite(m);
  s.scale.set(size, size / 2, 1);
  return s;
}

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 600);
    this.orbit = 0; // the player's own nudge to the camera, radians
    this.tilt = 0;
    this.cam = { ang: 0, y: 0 };

    this.hemi = new THREE.HemisphereLight('#cfe0ff', '#40304a', 1.1);
    this.sun = new THREE.DirectionalLight('#ffe2b8', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    Object.assign(sc, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 70 });
    this.sun.shadow.bias = -0.0015;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.env = new THREE.Group(); // sky furniture, rebuilt per world
    this.tower = new THREE.Group(); // the level
    this.fx = new THREE.Group(); // pulses and floating words
    this.scene.add(this.env, this.tower, this.fx);

    this.assets = {};
    this.pulses = [];
    this.words = [];
    this.sparks = null;
    this._buildPlayer();
    this.frames = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this._loadAssets();
    const loop = (ms) => {
      if (!this.paused) this.frame(ms / 1000);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // On a tall, narrow screen pull back so the whole turn stays in view.
    this.dist = w / h < 1 ? 27 : w / h < 1.4 ? 23 : 20;
    this.camera.fov = w / h < 1 ? 64 : 42;
    this.camera.updateProjectionMatrix();
  }

  // ── assets made in Blender: optional, the game runs without them ──
  async _loadAssets() {
    const loader = new GLTFLoader();
    // <html data-assets="json"> is for hosts that will not serve .glb: the same
    // models as glTF JSON (tools/glb_to_json.mjs), turned back into a GLB here.
    const asJson = document.documentElement.dataset.assets === 'json';
    const load = (name) =>
      new Promise((res) => {
        const done = (g) => res(g.scene);
        const fail = () => res(null);
        if (!asJson) return loader.load(`assets/${name}.glb`, done, undefined, fail);
        fetch(`assets/${name}.gltf.json`)
          .then((r) => (r.ok ? r.json() : Promise.reject()))
          .then((json) => loader.parse(glbFromJson(json), '', done, fail))
          .catch(fail);
      });
    const [tuner, bell, rocks, crystal] = await Promise.all(['tuner', 'bell', 'rocks', 'crystal'].map(load));
    this.assets = { tuner, bell, rocks, crystal };
    for (const a of Object.values(this.assets)) {
      a?.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
    }
    if (tuner) this._buildPlayer();
    if (this.level) this.setLevel(this.level, this.game);
  }

  _buildPlayer() {
    if (this.player) this.scene.remove(this.player);
    const g = (this.player = new THREE.Group());
    const body = new THREE.Group();
    g.add(body);
    this.playerBody = body;
    if (this.assets.tuner) {
      body.add(this.assets.tuner);
      this.lantern = this.assets.tuner.getObjectByName('Lantern') || null;
      this.playerHead = this.assets.tuner.getObjectByName('Head') || null;
    } else {
      const cloak = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.52, 1.05, 12),
        new THREE.MeshStandardMaterial({ color: '#e8674a', roughness: 0.75 }),
      );
      cloak.position.y = 0.53;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), new THREE.MeshStandardMaterial({ color: '#f3d9b8', roughness: 0.8 }));
      head.position.y = 1.2;
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.62, 12), new THREE.MeshStandardMaterial({ color: '#c94f36', roughness: 0.75 }));
      hood.position.set(0, 1.42, -0.06);
      hood.rotation.x = -0.25;
      const eyeM = new THREE.MeshBasicMaterial({ color: '#1c1a2a' });
      const eyeG = new THREE.SphereGeometry(0.045, 8, 8);
      const e1 = new THREE.Mesh(eyeG, eyeM);
      const e2 = new THREE.Mesh(eyeG, eyeM);
      e1.position.set(-0.11, 1.22, 0.27);
      e2.position.set(0.11, 1.22, 0.27);
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), new THREE.MeshStandardMaterial({ color: '#fff1c0', emissive: '#ffc860', emissiveIntensity: 3 }));
      lantern.position.set(0.5, 0.75, 0.15);
      this.lantern = lantern;
      this.playerHead = head;
      for (const m of [cloak, head, hood, lantern]) m.castShadow = true;
      body.add(cloak, head, hood, e1, e2, lantern);
    }
    body.scale.setScalar(1);
    g.scale.setScalar(1.3);
    this.glow = new THREE.PointLight('#ffcf8a', 14, 11, 1.8);
    this.glow.position.set(0.4, 1.3, 0.3);
    g.add(this.glow);
    this.scene.add(g);
  }

  // ── level ──
  setLevel(level, game) {
    this.level = level;
    this.game = game;
    const world = (this.world = WORLDS.find((w) => w.id === level.world));
    this._buildEnv(world);
    this.tower.clear();
    this.tiles = [];
    this.gates = [];
    this.crystals = [];
    const accent = new THREE.Color(world.accent);
    const n = level.tiles.length;
    const topY = (n - 1) * RISE;

    // The spire itself, and a rib under every slot (every slot, so the ribs
    // give nothing away about which misty stones are real).
    const coreMat = new THREE.MeshStandardMaterial({ color: '#57527e', roughness: 0.85, emissive: accent, emissiveIntensity: 0.06 });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(CORE * 0.8, CORE * 1.25, topY + 26, 20), coreMat);
    core.position.y = topY / 2 - 6;
    core.receiveShadow = true;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(CORE * 1.5, 5, 20), new THREE.MeshStandardMaterial({ color: accent, roughness: 0.5, emissive: accent, emissiveIntensity: 0.25 }));
    cap.position.y = topY + 9.5;
    this.tower.add(core, cap);
    const bandG = new THREE.TorusGeometry(CORE * 1.02, 0.07, 6, 40);
    for (let o = 0; o * 12 < n + 6; o++) {
      const band = new THREE.Mesh(bandG, new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.2 }));
      band.rotation.x = Math.PI / 2;
      band.position.y = o * 12 * RISE - 0.2;
      this.tower.add(band);
    }
    const ribG = new THREE.BoxGeometry(R_IN - CORE + 0.3, 0.1, 0.16);
    const ribM = new THREE.MeshStandardMaterial({ color: '#6f6a96', roughness: 0.9 });
    const ribs = new THREE.InstancedMesh(ribG, ribM, n);
    const tileG = sectorGeometry(R_IN, R_OUT, SPAN, THICK);
    const outlineG = sectorOutline(R_IN, R_OUT, SPAN);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < n; i++) {
      const ang = i * STEP;
      const y = i * RISE;
      dummy.position.copy(polar(ang, (R_IN + CORE) / 2, y - THICK - 0.1));
      dummy.rotation.set(0, ang, 0);
      dummy.updateMatrix();
      ribs.setMatrixAt(i, dummy.matrix);

      const midi = level.base + i;
      const natural = isNatural(midi);
      const mesh = new THREE.Mesh(tileG, new THREE.MeshStandardMaterial({ roughness: 0.72, transparent: true }));
      mesh.rotation.y = ang;
      mesh.position.y = y;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const outline = new THREE.LineLoop(outlineG, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45 }));
      outline.rotation.y = ang;
      outline.position.y = y;
      const tonic = level.dronePc !== null && mod12(midi) === level.dronePc;
      const label = textSprite(pcName(midi, level.flats), tonic ? '#ffd879' : '#ffffff', 1.25);
      label.position.copy(polar(ang, R_OUT + 0.75, y + 0.35));
      this.tower.add(mesh, outline, label);
      this.tiles.push({ mesh, outline, label, natural, look: null, y, ang, born: 0, died: 0 });
    }
    this.tower.add(ribs);

    // Chord gates: a curtain of light across the stair.
    for (const g of level.gates) {
      const ang = (g.before - 0.5) * STEP;
      const y = (g.before - 0.5) * RISE;
      const grp = new THREE.Group();
      grp.rotation.y = ang;
      grp.position.y = y;
      const postG = new THREE.CylinderGeometry(0.13, 0.16, 3.4, 8);
      const postM = new THREE.MeshStandardMaterial({ color: '#8d7a5a', roughness: 0.6, metalness: 0.3 });
      const p1 = new THREE.Mesh(postG, postM);
      const p2 = new THREE.Mesh(postG, postM);
      p1.position.set(R_IN - 0.1, 1.5, 0);
      p2.position.set(R_OUT + 0.1, 1.5, 0);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(R_OUT - R_IN + 0.7, 0.24, 0.3), postM);
      lintel.position.set(R_MID, 3.25, 0);
      const curtain = new THREE.Mesh(
        new THREE.PlaneGeometry(R_OUT - R_IN, 3.1),
        new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      curtain.position.set(R_MID, 1.6, 0);
      const label = textSprite(g.label, '#ffffff', 2.4);
      label.position.set(R_MID, 4.2, 0);
      for (const m of [p1, p2, lintel]) m.castShadow = true;
      grp.add(p1, p2, lintel, curtain, label);
      this.tower.add(grp);
      this.gates.push({ grp, curtain, label, open: false, openedAt: 0 });
    }

    // Echo stones wear a floating crystal.
    for (const [i, t] of level.tiles.entries()) {
      if (!t.echo) continue;
      let c;
      if (this.assets.crystal) c = this.assets.crystal.clone(true);
      else c = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), new THREE.MeshStandardMaterial({ color: '#c8fbff', emissive: '#2fb8cc', emissiveIntensity: 0.9, roughness: 0.2, flatShading: true }));
      c.position.copy(polar(i * STEP, R_OUT - 0.5, i * RISE + 2.5));
      this.tower.add(c);
      this.crystals.push({ obj: c, index: i, y: i * RISE + 2.5, ringAt: 0 });
    }

    // The goal: a beacon, and a bell if Blender made one.
    const gi = level.goal;
    const goal = (this.goal = new THREE.Group());
    goal.position.copy(polar(gi * STEP, R_MID, gi * RISE));
    goal.rotation.y = gi * STEP + Math.PI / 2;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.9, 30, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    beam.position.y = 15;
    const ring = (this.goalRing = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: accent })));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    const light = new THREE.PointLight(accent, 18, 14, 1.6);
    light.position.y = 2;
    goal.add(beam, ring, light);
    if (this.assets.bell) {
      const bell = this.assets.bell.clone(true);
      bell.position.set(0, 0, -0.9);
      bell.scale.setScalar(0.9);
      this.bell = bell.getObjectByName('Bell') || null;
      goal.add(bell);
    } else {
      this.bell = null;
    }
    this.tower.add(goal);

    // Start the camera and the figure where the player is.
    const ang = game.pos * STEP;
    this.pv = { ang, y: game.pos * RISE, tween: null, face: level.goal >= level.start ? 1 : -1 };
    this.lead = (level.goal >= level.start ? 1 : -1) * 0.55;
    this.orbit = 0;
    this.tilt = 0;
    this.cam = { ang: ang + this.lead, y: this.pv.y };
    this.won = 0;
    this.sync(game, performance.now() / 1000);
  }

  _buildEnv(world) {
    this.env.clear();
    const [top, low] = world.sky;
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, top);
    g.addColorStop(0.55, new THREE.Color(top).lerp(new THREE.Color(low), 0.45).getStyle());
    g.addColorStop(1, low);
    x.fillStyle = g;
    x.fillRect(0, 0, 4, 256);
    const sky = new THREE.CanvasTexture(c);
    sky.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = sky;
    const haze = new THREE.Color(top).lerp(new THREE.Color(low), 0.6);
    this.scene.fog = new THREE.Fog(haze, 45, 190);
    this.hemi.color.set(new THREE.Color(low).lerp(new THREE.Color('#ffffff'), 0.5));
    this.hemi.groundColor.set(new THREE.Color(top).multiplyScalar(0.7));

    const starG = new THREE.BufferGeometry();
    const pts = [];
    for (let k = 0; k < 700; k++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(260);
      if (v.y > -40) pts.push(v.x, v.y, v.z);
    }
    starG.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.env.add(new THREE.Points(starG, new THREE.PointsMaterial({ color: '#ffffff', size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.7, fog: false })));

    // Floating islands. Seeded, so a world always looks the same.
    let seed = world.id * 7919;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    this.islands = [];
    const rockSet = this.assets.rocks ? this.assets.rocks.children.filter((o) => /^Rock/.test(o.name)) : [];
    for (let k = 0; k < 16; k++) {
      let rock;
      if (rockSet.length) {
        rock = rockSet[k % rockSet.length].clone(true);
      } else {
        rock = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 0), new THREE.MeshStandardMaterial({ color: '#5a5670', roughness: 1, flatShading: true }));
        rock.scale.set(1.4, 0.8, 1.2);
      }
      const a = rnd() * Math.PI * 2;
      const d = 40 + rnd() * 60;
      const y = -10 + rnd() * 46;
      rock.position.set(Math.cos(a) * d, y, Math.sin(a) * d);
      rock.rotation.y = rnd() * 6;
      rock.scale.multiplyScalar(0.8 + rnd() * 1.6);
      this.env.add(rock);
      this.islands.push({ rock, y, phase: rnd() * 6 });
    }
  }

  // Bring every tile and gate into line with the game.
  sync(game, now = performance.now() / 1000) {
    this.game = game;
    for (const [i, t] of this.tiles.entries()) {
      const look = game.look(i);
      if (look === t.look) continue;
      const tile = this.level.tiles[i];
      const m = t.mesh.material;
      if (look === 'stone') {
        m.color.copy(t.natural ? IVORY : INDIGO);
        m.emissive.set('#000000');
        m.roughness = 0.72;
        m.depthWrite = true;
        if (t.look === 'veiled') t.born = now;
      } else if (look === 'veiled') {
        m.color.copy(MIST);
        m.emissive.copy(MIST);
        m.emissiveIntensity = 0.35;
        m.roughness = 0.3;
        m.depthWrite = false;
      } else if (t.look === 'veiled') {
        t.died = now;
      }
      t.label.visible = look === 'stone' || (look === 'veiled' && tile.labels);
      t.look = look;
    }
    for (const [gi, g] of this.gates.entries()) {
      const open = game.open.has(gi);
      if (open && !g.open) g.openedAt = now;
      if (!open && g.open) g.openedAt = 0;
      g.open = open;
    }
  }

  // Animate what just happened.
  handle(events, game) {
    const now = performance.now() / 1000;
    const p = this.pv;
    for (const e of events) {
      if (e.type === 'reset') {
        this._snap(game.pos * STEP);
        p.y = game.pos * RISE;
        p.tween = { type: 'spawn', t0: now, dur: 0.3 };
        this.won = 0;
      } else if (e.type === 'move' || e.type === 'fall') {
        // If a fall is still playing out, start again from the stone we never left.
        if (p.tween && p.tween.type === 'hop') {
          // Typing ahead of the animation: finish the last hop at once.
          this._snap(p.tween.aEnd);
          p.y = p.tween.y1;
        }
        if (p.tween && (p.tween.type === 'drop' || p.tween.type === 'fallhop')) {
          this._snap(e.from * STEP);
          p.y = e.from * RISE;
        }
        const a1 = e.semis === 12 ? p.ang : e.to * STEP; // an octave goes straight up
        p.face = Math.sign(e.signed);
        p.tween = {
          type: e.type === 'move' ? 'hop' : 'fallhop',
          t0: now,
          dur: 0.26 + 0.02 * e.semis,
          a0: p.ang,
          a1,
          aEnd: e.to * STEP,
          y0: p.y,
          y1: e.to * RISE,
          h: 0.9 + 0.1 * e.semis,
          home: e.from,
          to: e.to,
        };
        const iv = INTERVALS[e.semis];
        this._word(`${iv.short}${e.signed > 0 ? ' ↑' : ' ↓'}`, polar((e.from + e.signed / 2) * STEP, R_MID, ((e.from + e.to) / 2) * RISE + 2.6), e.type === 'move' ? '#ffffff' : '#ff9a8a');
      } else if (e.type === 'blocked') {
        p.tween = { type: 'bump', t0: now, dur: 0.25, dir: game.last ? game.last.dir : 1, a: game.pos * STEP, y: game.pos * RISE };
        this._snap(game.pos * STEP);
        p.y = game.pos * RISE;
      } else if (e.type === 'gate') {
        const g = this.level.gates[e.gate];
        this._pulse(polar((g.before - 0.5) * STEP, R_MID, (g.before - 0.5) * RISE + 0.1), this.world.accent, 3);
      } else if (e.type === 'echo') {
        const c = this.crystals.find((k) => k.index === e.index);
        if (c) c.ringAt = now;
      } else if (e.type === 'win') {
        this.won = now;
        const at = e.at ?? this.level.goal;
        this._burst(polar(at * STEP, R_MID, at * RISE + 1.5));
      }
    }
    this.sync(game, now);
  }

  // Move the figure's angle without animation. Whole turns are passed on to
  // the camera so it never spins round the spire to catch up.
  _snap(ang) {
    const turns = Math.round((ang - this.pv.ang) / (Math.PI * 2)) * Math.PI * 2;
    this.cam.ang += turns;
    this.pv.ang = ang;
  }

  _pulse(pos, color = '#ffffff', size = 1) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.7, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.copy(pos);
    this.fx.add(m);
    this.pulses.push({ m, t0: performance.now() / 1000, size });
  }

  _word(text, pos, color) {
    const s = textSprite(text, color, 2.1);
    s.position.copy(pos);
    this.fx.add(s);
    this.words.push({ s, t0: performance.now() / 1000, y: pos.y });
  }

  _burst(pos) {
    if (this.sparks) this.fx.remove(this.sparks.pts);
    const n = 140;
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3);
    const v = [];
    for (let k = 0; k < n; k++) {
      p.set([pos.x, pos.y, pos.z], k * 3);
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) + 0.4;
      v.push(d.multiplyScalar(3 + Math.random() * 5));
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: this.world.accent, size: 0.22, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.fx.add(pts);
    this.sparks = { pts, v, t0: performance.now() / 1000, last: performance.now() / 1000 };
  }

  frame(now) {
    this.frames++;
    if (!this.level) return;
    const dt = Math.max(0, Math.min(0.1, now - (this.lastT || now)));
    this.lastT = now;
    const p = this.pv;
    const game = this.game;

    // ── the figure ──
    let hop = 0;
    let drop = 0;
    let scale = 1;
    let shake = 0;
    let squash = 1;
    const tw = p.tween;
    if (tw) {
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      if (tw.type === 'hop' || tw.type === 'fallhop') {
        const e = ease(k);
        p.ang = lerp(tw.a0, tw.a1, e);
        p.y = lerp(tw.y0, tw.y1, e);
        hop = Math.sin(Math.PI * k) * tw.h;
        squash = 1 + 0.18 * Math.sin(Math.PI * k);
        if (k >= 1) {
          this._snap(tw.aEnd);
          if (tw.type === 'hop') {
            p.tween = { type: 'land', t0: now, dur: 0.18 };
            this._pulse(polar(p.ang, R_MID, p.y + 0.06), '#ffffff', 1);
          } else {
            p.tween = { type: 'drop', t0: now, dur: 0.5, home: tw.home };
          }
        }
      } else if (tw.type === 'land') {
        squash = 1 - 0.2 * Math.sin(Math.PI * k);
        if (k >= 1) p.tween = null;
      } else if (tw.type === 'drop') {
        drop = -k * k * 11;
        scale = 1 - 0.6 * k;
        if (k >= 1) {
          this._snap(tw.home * STEP);
          p.y = tw.home * RISE;
          p.tween = { type: 'spawn', t0: now, dur: 0.28 };
        }
      } else if (tw.type === 'spawn') {
        scale = 0.2 + 0.8 * ease(k);
        if (k >= 1) p.tween = null;
      } else if (tw.type === 'bump') {
        shake = Math.sin(Math.PI * k) * 0.09 * tw.dir;
        if (k >= 1) p.tween = null;
      }
    }
    const idle = Math.sin(now * 2.2) * 0.03;
    const pos = polar(p.ang + shake, R_MID, p.y + hop + drop);
    this.player.position.copy(pos);
    // Face along the stair, the way we last moved.
    const a = p.ang + shake;
    const tx = -Math.sin(a) * p.face;
    const tz = -Math.cos(a) * p.face;
    // Turn a little towards the outside so the face is seen from the camera.
    const ox = Math.cos(a);
    const oz = -Math.sin(a);
    this.player.rotation.y = Math.atan2(tx * 0.55 + ox * 0.45, tz * 0.55 + oz * 0.45);
    this.playerBody.scale.set(scale / Math.sqrt(squash), scale * squash * (1 + idle), scale / Math.sqrt(squash));
    if (this.won) this.player.position.y += Math.abs(Math.sin((now - this.won) * 6)) * 0.5 * Math.max(0, 1 - (now - this.won) / 2.5);

    // ── camera: outside the spire, a little ahead of the player, looking down ──
    const follow = 1 - Math.exp(-dt * 3.5);
    this.cam.ang = lerp(this.cam.ang, p.ang + this.lead + this.orbit, follow);
    this.cam.y = lerp(this.cam.y, p.y, follow);
    const H = 14.5 + this.tilt * 8;
    this.camera.position.copy(polar(this.cam.ang, this.dist, this.cam.y + H));
    this.camera.lookAt(0, this.cam.y - 1.2, 0);
    this.sun.position.copy(polar(this.cam.ang + 0.7, 16, this.cam.y + 26));
    this.sun.target.position.set(0, this.cam.y, 0);

    // ── tiles ──
    const here = game.pos;
    for (const [i, t] of this.tiles.entries()) {
      // Stones more than most of a turn above would hide the stair below them.
      const above = i - here;
      const fade = above > 9 ? Math.max(0.1, 1 - (above - 9) / 4) : 1;
      const m = t.mesh.material;
      if (t.look === 'stone') {
        t.mesh.visible = true;
        const k = t.born ? Math.min(1, (now - t.born) / 0.35) : 1;
        m.opacity = fade;
        const hereGlow = i === here ? 0.55 : i === this.level.goal ? 0.25 + 0.15 * Math.sin(now * 3) : 0;
        m.emissive.set(i === this.level.goal ? this.world.accent : '#ffd9a0');
        m.emissiveIntensity = hereGlow + (1 - k) * 1.5;
        t.mesh.scale.setScalar(1);
        t.mesh.position.y = t.y;
        t.outline.visible = false;
      } else if (t.look === 'veiled') {
        t.mesh.visible = true;
        t.mesh.position.y = t.y + 0.07 * Math.sin(now * 1.3 + i * 2.1);
        m.opacity = (0.3 + 0.1 * Math.sin(now * 2.1 + i * 1.7)) * fade;
        m.emissiveIntensity = 0.3 + 0.15 * Math.sin(now * 1.6 + i);
        t.outline.visible = false;
      } else {
        const k = t.died ? Math.min(1, (now - t.died) / 0.4) : 1;
        t.mesh.visible = k < 1;
        m.opacity = (1 - k) * 0.5;
        t.mesh.scale.setScalar(1 - 0.25 * k);
        t.outline.visible = true;
        t.outline.material.opacity = 0.5 * fade;
      }
      t.label.material.opacity = (t.look === 'veiled' ? 0.75 : 1) * fade;
    }

    // ── gates ──
    for (const g of this.gates) {
      const k = g.open ? Math.min(1, (now - g.openedAt) / 0.7) : 0;
      g.curtain.material.opacity = (0.34 + 0.1 * Math.sin(now * 2.4)) * (1 - k);
      g.curtain.scale.y = 1 - 0.95 * k;
      g.curtain.position.y = 1.6 + 1.5 * k;
      g.curtain.visible = k < 1;
      g.label.material.opacity = 1 - 0.65 * k;
    }

    // ── props ──
    for (const c of this.crystals) {
      c.obj.rotation.y = now * 0.9;
      c.obj.position.y = c.y + Math.sin(now * 1.7 + c.index) * 0.18;
      const ring = now - c.ringAt;
      c.obj.scale.setScalar(1 + (ring < 1.6 ? 0.35 * Math.abs(Math.sin(ring * 6)) * (1 - ring / 1.6) : 0));
    }
    this.goalRing.rotation.z = now * 1.2;
    this.goalRing.position.y = 0.3 + 0.12 * Math.sin(now * 2);
    if (this.bell) this.bell.rotation.x = this.won ? Math.sin((now - this.won) * 7) * 0.5 * Math.exp(-(now - this.won) * 0.6) : Math.sin(now * 0.9) * 0.03;
    for (const s of this.islands) s.rock.position.y = s.y + Math.sin(now * 0.3 + s.phase) * 0.8;

    // ── effects ──
    this.pulses = this.pulses.filter((q) => {
      const k = (now - q.t0) / 0.6;
      if (k >= 1) {
        this.fx.remove(q.m);
        q.m.geometry.dispose();
        q.m.material.dispose();
        return false;
      }
      q.m.scale.setScalar((1 + 2.2 * k) * q.size);
      q.m.material.opacity = 0.9 * (1 - k);
      return true;
    });
    this.words = this.words.filter((w) => {
      const k = (now - w.t0) / 1.1;
      if (k >= 1) {
        this.fx.remove(w.s);
        w.s.material.dispose();
        return false;
      }
      w.s.position.y = w.y + k * 1.4;
      w.s.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      return true;
    });
    if (this.sparks) {
      const s = this.sparks;
      const d = Math.min(0.1, now - s.last);
      s.last = now;
      const arr = s.pts.geometry.attributes.position.array;
      for (const [k, v] of s.v.entries()) {
        v.y -= 6 * d;
        arr[k * 3] += v.x * d;
        arr[k * 3 + 1] += v.y * d;
        arr[k * 3 + 2] += v.z * d;
      }
      s.pts.geometry.attributes.position.needsUpdate = true;
      s.pts.material.opacity = Math.max(0, 1 - (now - s.t0) / 2.2);
      if (now - s.t0 > 2.2) {
        this.fx.remove(s.pts);
        this.sparks = null;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  // For tests: what the view believes.
  debug() {
    const looks = {};
    for (const t of this.tiles || []) looks[t.look] = (looks[t.look] || 0) + 1;
    return {
      frames: this.frames,
      looks,
      gatesOpen: (this.gates || []).filter((g) => g.open).length,
      player: this.player.position.toArray().map((n) => +n.toFixed(2)),
      camera: this.camera.position.toArray().map((n) => +n.toFixed(2)),
      assets: Object.fromEntries(Object.entries(this.assets).map(([k, v]) => [k, !!v])),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }
}

// Rebuild a binary glTF from glTF JSON whose single buffer is an inline base64
// data URI, so nothing has to be fetched from a data: address.
function glbFromJson(json) {
  const b64 = json.buffers[0].uri.split(',')[1];
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const head = { ...json, buffers: [{ byteLength: bin.length }] };
  const text = new TextEncoder().encode(JSON.stringify(head));
  const pad = (n) => (4 - (n % 4)) % 4;
  const jsonLen = text.length + pad(text.length);
  const binLen = bin.length + pad(bin.length);
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.fill(0x20, 20, 20 + jsonLen);
  out.set(text, 20);
  view.setUint32(20 + jsonLen, binLen, true);
  view.setUint32(24 + jsonLen, 0x004e4942, true); // 'BIN'
  out.set(bin, 28 + jsonLen);
  return out.buffer;
}
