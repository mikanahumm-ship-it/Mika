'use strict';
/* ============================================================
   RIG: animated low-poly characters (Quaternius, CC0)
   One skinned mesh per person (all body parts merged, coloured
   per vertex), so a crowd stays cheap to draw.
   ============================================================ */
const RIG = { human: null, animals: {}, cars: {}, active: new Set(), boneScale: 1 };
const HUMAN_CLIPS = { idle: 'Man_Idle', walk: 'Man_Walk', run: 'Man_Run', sit: 'Man_Sitting', stand: 'Man_Standing', clap: 'Man_Clapping', punch: 'Man_Punch', death: 'Man_Death', jump: 'Man_Jump' };
const HUMAN_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 });
const _rv = new THREE.Vector3(), _rq = new THREE.Quaternion(), _re = new THREE.Euler();

function toFloatAttr(a, itemSize) {
  const n = a.count, out = new Float32Array(n * itemSize);
  for (let i = 0; i < n; i++) for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = a.getComponent ? a.getComponent(i, k) : [a.getX(i), a.getY(i), a.getZ(i), a.getW(i)][k];
  return new THREE.BufferAttribute(out, itemSize);
}
function toUint16Attr(a) {
  const out = new Uint16Array(a.count * 4);
  for (let i = 0; i < a.count; i++) { out[i * 4] = a.getX(i); out[i * 4 + 1] = a.getY(i); out[i * 4 + 2] = a.getZ(i); out[i * 4 + 3] = a.getW(i); }
  return new THREE.BufferAttribute(out, 4);
}
function normGeo(g) {
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', toFloatAttr(g.getAttribute('position'), 3));
  o.setAttribute('normal', toFloatAttr(g.getAttribute('normal'), 3));
  if (g.getAttribute('skinIndex')) { o.setAttribute('skinIndex', toUint16Attr(g.getAttribute('skinIndex'))); o.setAttribute('skinWeight', toFloatAttr(g.getAttribute('skinWeight'), 4)); }
  if (g.getAttribute('uv')) o.setAttribute('uv', toFloatAttr(g.getAttribute('uv'), 2));
  o.setIndex(g.index ? Array.from(g.index.array) : null);
  return o;
}

/* merge the 6 material primitives of the Quaternius man into one skinned mesh */
function prepHuman(gltf) {
  const src = gltf.scene, meshes = [];
  src.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  const geos = [], ranges = {};
  let off = 0;
  for (const m of meshes) {
    const g = normGeo(m.geometry); geos.push(g);
    ranges[m.material.name] = [off, off + g.getAttribute('position').count]; off += g.getAttribute('position').count;
  }
  const merged = THREE_X.mergeGeometries(geos, false);
  const first = meshes[0];
  const sm = new THREE.SkinnedMesh(merged, HUMAN_MAT);
  sm.name = 'BodyMesh'; sm.position.copy(first.position); sm.quaternion.copy(first.quaternion); sm.scale.copy(first.scale);
  first.parent.add(sm); sm.bind(first.skeleton, first.bindMatrix);
  for (const m of meshes) m.parent.remove(m);
  src.updateMatrixWorld(true);
  let head = null; src.traverse((o) => { if (o.isBone && o.name === 'Head') head = o; });
  const hp = head.getWorldPosition(new THREE.Vector3());
  const clips = {};
  for (const k in HUMAN_CLIPS) clips[k] = gltf.animations.find((a) => a.name.endsWith(HUMAN_CLIPS[k]));
  // the idle pose's head height defines the scale (head ≈ 1.62 m)
  const mx = new THREE.AnimationMixer(src); mx.clipAction(clips.idle).play(); mx.update(0.01); src.updateMatrixWorld(true);
  head.getWorldPosition(hp);
  RIG.human = { scene: src, ranges, clips, scale: 1.62 / hp.y, count: merged.getAttribute('position').count, geo: merged };
  mx.stopAllAction(); mx.uncacheRoot(src);
  const bs = head.getWorldScale(new THREE.Vector3()); RIG.boneScale = bs.x * RIG.human.scale;
}

/* colour a private copy of the colour attribute; everything else is shared */
const _hc = new THREE.Color();
function personGeometry(colors) {
  const H = RIG.human, base = H.geo;
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'skinIndex', 'skinWeight']) g.setAttribute(k, base.getAttribute(k));
  g.setIndex(base.index);
  const col = new Float32Array(H.count * 3);
  for (const part in H.ranges) {
    _hc.set(colors[part] != null ? colors[part] : 0x888888);
    const [a, b] = H.ranges[part];
    for (let i = a; i < b; i++) { col[i * 3] = _hc.r; col[i * 3 + 1] = _hc.g; col[i * 3 + 2] = _hc.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 300);
  return g;
}

/* attach a prop to a bone, giving it in metres relative to the bone */
function boneAttach(bone, obj) {
  const s = 1 / RIG.boneScale; obj.scale.multiplyScalar(s); obj.position.multiplyScalar(s); bone.add(obj); return obj;
}

function makeRigPerson(o) {
  const H = RIG.human;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const model = THREE_X.SkeletonUtils.clone(H.scene); model.scale.setScalar(H.scale * (o.scale || 1)); body.add(model);
  const bones = {}; let sm = null;
  model.traverse((n) => { if (n.isBone) bones[n.name] = n; if (n.isSkinnedMesh) sm = n; });
  const skin = o.skin, female = o.female;
  sm.geometry = personGeometry({ Shirt: o.shirtless ? skin : o.shirt, Skin: skin, Pants: o.pants, Eyes: 0x1b1b1b, Socks: o.shoes, Hair: female || o.beard === false ? (o.cap || o.hat ? skin : skin) : o.hair });
  sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
  // hair / headwear props on the head bone
  const head = bones.Head;
  const prop = (geo, color, x, y, z, sx, sy, sz, rx) => { const m = new THREE.Mesh(geo, MAT(color, { flatShading: false })); m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (rx) m.rotation.x = rx; m.castShadow = true; return boneAttach(head, m); };
  const HEADY = 0.1; // bone origin sits at the neck; the skull centre is ~0.1 m above
  if (female && !o.cap && !o.hat) {
    prop(_pg.hairTop, o.hair, 0, HEADY + 0.03, -0.01, 1.08, 1.1, 1.12);
    prop(_pg.hairTop, o.hair, 0, HEADY - 0.02, -0.035, 1.06, 0.9, 1.08, Math.PI);
    prop(_pg.pony, o.hair, 0, HEADY - 0.06, -0.15, 1.2, 1.3, 1.2, 0.6);
  }
  if (o.cap) { prop(_pg.hairTop, o.cap, 0, HEADY + 0.04, 0, 1.08, 1.0, 1.1); prop(_pg.brim, o.cap, 0, HEADY + 0.06, 0.15, 1.1, 1, 1.1); }
  if (o.hat === 'fedora') { prop(_pg.hatBrim, 0x111111, 0, HEADY + 0.12, 0, 1, 1, 1); prop(_pg.hatTop, 0x111111, 0, HEADY + 0.22, 0, 1, 1, 1); }
  if (o.kippa) prop(_pg.kippa, o.kippa, 0, HEADY + 0.13, -0.03, 1, 1, 1);
  if (o.helmet) { prop(new THREE.SphereGeometry(0.19, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), o.helmet, 0, HEADY + 0.03, 0, 1, 1, 1); prop(GEO.box, 0xf3c341, 0, HEADY + 0.1, 0.15, 0.25, 0.035, 0.12, -0.25); }
  if (o.chain) { const c = new THREE.Mesh(_pg.chain, MAT(0xf2c230, { metalness: 0.7, roughness: 0.3, flatShading: false })); c.rotation.x = Math.PI / 2 - 0.2; c.position.set(0, -0.03, 0.03); c.scale.set(0.78, 0.86, 0.7); boneAttach(bones.Neck || head, c); }
  const mixer = new THREE.AnimationMixer(model);
  const dummy = () => new THREE.Object3D();
  const p = {
    rig: true, root, body, model, mesh: sm, mixer, bones, actions: {}, cur: null, o, phase: Math.random() * 6,
    head, chest: bones.Torso || head, hips: dummy(),
    armL: dummy(), armR: dummy(), elbowL: dummy(), elbowR: dummy(), legL: dummy(), legR: dummy(), kneeL: dummy(), kneeR: dummy(),
    over: { arms: 0, cuffed: 0, talk: 0, wave: 0 },
  };
  p.rest = {}; for (const n of OVERLAY_BONES) if (bones[n]) p.rest[n] = bones[n].quaternion.clone();
  root.userData.rigPerson = p;
  RIG.active.add(p);
  rigPlay(p, 'idle', 1, 0);
  p.mixer.update(Math.random() * 2);
  return p;
}

function rigPlay(p, name, speed, fade) {
  const clip = RIG.human.clips[name]; if (!clip) return;
  let a = p.actions[name];
  if (!a) { a = p.actions[name] = p.mixer.clipAction(clip); if (name === 'death' || name === 'sit') { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; } }
  a.timeScale = speed == null ? 1 : speed;
  if (p.cur === name) return;
  const prev = p.cur ? p.actions[p.cur] : null;
  a.reset(); a.enabled = true; a.setEffectiveWeight(1); a.play();
  if (name === 'sit') a.time = clip.duration * 0.999; // the clip is a sit-down motion: start already seated
  // the sitting clip puts the hips 0.23 m behind and 0.3 m lower than a chair seat: line them up
  if (name === 'sit') p.model.position.set(0, 0.15, 0.18); else p.model.position.set(0, 0, 0);
  if (prev && fade !== 0) prev.crossFadeTo(a, fade == null ? 0.25 : fade, false); else if (prev) prev.stop();
  p.cur = name;
}

/* procedural layers on top of the clips (arms to handlebars, cuffs, talking hands) */
const OVERLAY_BONES = ['UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'Head'];
function rigOverlay(p, t) {
  const B = p.bones, O = p.over;
  const rot = (b, x, y, z) => { if (!b) return; _re.set(x, y, z); _rq.setFromEuler(_re); b.quaternion.multiply(_rq); };
  if (O.arms) { const k = O.arms; rot(B.UpperArmR, 0.25 * k, 0, 0.45 * k); rot(B.LowerArmR, 0, 0, 1.0 * k); rot(B.UpperArmL, -0.25 * k, 0, 0.45 * k); rot(B.LowerArmL, 0, 0, 1.0 * k); }
  if (O.cuffed) { rot(B.UpperArmR, 0, 0, -0.2); rot(B.UpperArmL, 0, 0, 0.2); rot(B.Head, 0.25, 0, 0); }
  if (O.talk) {
    const k = O.talk, s1 = Math.sin(t * 3.3 + p.phase), s2 = Math.sin(t * 2.4 + p.phase * 2), s3 = Math.sin(t * 1.7 + p.phase);
    rot(B.UpperArmR, (0.2 + 0.15 * s1) * k, 0, (0.35 + 0.25 * Math.abs(s1)) * k); rot(B.LowerArmR, 0, 0, (0.9 + 0.45 * s2) * k);
    rot(B.UpperArmL, -(0.15 + 0.1 * s2) * k, 0, (0.25 + 0.2 * Math.abs(s2)) * k); rot(B.LowerArmL, 0, 0, (0.7 + 0.35 * s1) * k);
    rot(B.Head, Math.sin(t * 4.2 + p.phase) * 0.05 * k, s3 * 0.14 * k, 0);
  }
  if (O.wave) { rot(B.UpperArmR, 2.4, 0, 0); rot(B.LowerArmR, 0, 0, 0.55 + Math.sin(t * 10) * 0.25); }
}

function rigTick(dt, t) {
  for (const p of RIG.active) {
    if (!p.root.parent) { RIG.active.delete(p); continue; }
    if (!p.root.visible) continue;
    if (p.rest) for (const n in p.rest) p.bones[n].quaternion.copy(p.rest[n]);
    p.mixer.update(dt);
    if (p.over.arms || p.over.cuffed || p.over.talk || p.over.wave) rigOverlay(p, t);
  }
}
function rigDispose(p) { RIG.active.delete(p); }

/* ---------------- animals ---------------- */
function prepAnimal(name, gltf, height) {
  const src = gltf.scene; src.updateMatrixWorld(true);
  src.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const box = new THREE.Box3();
  src.traverse((o) => { if (o.isSkinnedMesh) { o.computeBoundingBox && o.computeBoundingBox(); if (o.boundingBox) box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
  const h = Math.max(0.01, box.max.y - box.min.y);
  const clips = {}; for (const a of gltf.animations) { const n = a.name.split('|').pop(); if (!clips[n]) clips[n] = a; }
  RIG.animals[name] = { scene: src, scale: height / h, clips };
}
function makeRigAnimal(name) {
  const A = RIG.animals[name]; if (!A) return null;
  const g = new THREE.Group(), m = THREE_X.SkeletonUtils.clone(A.scene); m.scale.setScalar(A.scale); g.add(m);
  const mixer = new THREE.AnimationMixer(m), actions = {};
  const play = (n, sp) => { const c = A.clips[n]; if (!c) return; for (const k in actions) if (k !== n) actions[k].stop(); const a = actions[n] || (actions[n] = mixer.clipAction(c)); a.timeScale = sp || 1; if (!a.isRunning()) a.play(); };
  const p = { rig: true, root: g, body: m, mixer, play, over: {}, animal: true };
  RIG.active.add(p);
  return p;
}

/* ---------------- cars (Kenney car kit, CC0) ---------------- */
/* each car becomes one merged mesh so it is a single draw call */
function prepCar(name, gltf, length) {
  const src = gltf.scene; src.updateMatrixWorld(true);
  const geos = []; let mat = null;
  src.traverse((o) => {
    if (!o.isMesh) return;
    const g = normGeo(o.geometry); g.applyMatrix4(o.matrixWorld); geos.push(g);
    if (!mat) { mat = o.material.clone(); mat.roughness = 0.55; mat.metalness = 0.1; }
  });
  const merged = THREE_X.mergeGeometries(geos.map((g) => { if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); return g; }), false);
  merged.computeBoundingBox();
  const bb = merged.boundingBox, L = Math.max(bb.max.z - bb.min.z, bb.max.x - bb.min.x), s = length / L;
  merged.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  merged.scale(s, s, s);
  merged.computeBoundingSphere(); merged.computeBoundingBox();
  RIG.cars[name] = { geo: merged, mat, len: length, wid: (bb.max.x - bb.min.x) * s, h: (bb.max.y - bb.min.y) * s };
}
function carMesh(name) {
  const C = RIG.cars[name]; const m = new THREE.Mesh(C.geo, C.mat); m.castShadow = true; m.receiveShadow = true; return m;
}

let CAR_FLIP = 0; // set once we know which way the Kenney cars face
function chestProp(p, w, h, d, x, y, z, color) {
  const m = new THREE.Mesh(GEO.box, MAT(color)); m.scale.set(w, h, d); m.position.set(x, y, z); m.castShadow = true;
  if (p.rig) boneAttach(p.chest, m); else p.chest.add(m);
  return m;
}
function initAssets() {
  const A = window.ASSETS || {};
  if (A.worker) prepHuman(A.worker);
  if (A.cat) prepAnimal('cat', A.cat, 0.32);
  if (A.shiba) prepAnimal('dog', A.shiba, 0.5);
  const cars = { sedan: 4.3, suv: 4.5, van: 4.9, hatchback_sports: 4.1, taxi: 4.4, police_car: 4.6, ambulance: 5.4, delivery_van: 5.0 };
  for (const k in cars) if (A[k]) prepCar(k, A[k], cars[k]);
}
