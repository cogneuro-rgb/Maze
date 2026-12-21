// MazeWeb — turns a parsed maze into a three.js scene.
import * as THREE from 'three';
import { OBJLoader } from '../vendor/OBJLoader.js';
import { MTLLoader } from '../vendor/MTLLoader.js';
import { TGALoader } from '../vendor/TGALoader.js';

// .tga textures (used by several Library models) need their own decoder
const tgaLoader = new TGALoader();
THREE.DefaultLoadingManager.addHandler(/\.tga(\?.*)?$/i, tgaLoader);
import { settings, wallSegment, isWallBlocking } from './mazefile.js';

// Asset URLs come from backend.js: the local server, or the online build's data folder.
import { assetUrl } from './backend.js';
export { assetUrl };

const texLoader = new THREE.TextureLoader();
const texCache = new Map();

function loadTexture(name, mazeRel) {
  const key = mazeRel + '|' + name;
  if (texCache.has(key)) return texCache.get(key);
  const p = new Promise((resolve) => {
    if (!name) return resolve(null);
    (/\.tga$/i.test(name) ? tgaLoader : texLoader).load(assetUrl(name, mazeRel), (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      resolve(t);
    }, undefined, () => resolve(null));
  });
  texCache.set(key, p);
  return p;
}

function quadGeometry(pts, uvKey = ['u', 'v'], yOverride = null) {
  const g = new THREE.BufferGeometry();
  const pos = [], uv = [];
  for (const idx of [0, 1, 2, 0, 2, 3]) {
    const p = pts[idx];
    pos.push(p.x, yOverride ?? p.y, p.z);
    uv.push(p[uvKey[0]] ?? 0, p[uvKey[1]] ?? 0);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Floor height under (x,z): the highest floor at or below `belowY` that contains the point. */
export function makeFloorAt(maze) {
  const polys = maze.floors.filter((f) => f.visible !== false).map((f) => ({ y: f.pts[0].y, pts: f.pts }));
  const inside = (pts, x, z) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if ((pts[i].z > z) !== (pts[j].z > z) &&
        x < ((pts[j].x - pts[i].x) * (z - pts[i].z)) / (pts[j].z - pts[i].z) + pts[i].x) c = !c;
    }
    return c;
  };
  return (x, z, belowY = Infinity) => {
    let best = null;
    for (const p of polys) if (p.y <= belowY + 1e-6 && inside(p.pts, x, z) && (best === null || p.y > best)) best = p.y;
    return best ?? -1;
  };
}

/**
 * Material files from many exporters disagree on transparency: 3ds Max writes "d 1" (opaque)
 * together with "Tr 1", which three.js reads as fully transparent, so the model vanishes.
 * When a material has a "d" line, it is the one to trust; drop its "Tr" lines.
 */
function sanitizeMtl(text) {
  return text.split(/^(?=\s*newmtl\s)/m).map((block) =>
    (/^\s*d\s+[\d.]+/m.test(block) ? block.replace(/^\s*Tr\s+.*$/gm, '') : block)).join('');
}

/** Colour for an untextured material by its name, when the file gives only a default grey. */
function colourByName(name) {
  const n = (name || '').toLowerCase();
  if (/leaf|leaves|foliage|grass|bush|hedge|needle|plant|green/.test(n)) return 0x4f8a3a;
  if (/flower|petal|blossom/.test(n)) return 0xd889b8;
  if (/trunk|bark|branch|root|wood|stem/.test(n)) return 0x7a5636;
  if (/pot|terracotta|clay/.test(n)) return 0xb5653d;
  if (/soil|dirt|ground|earth/.test(n)) return 0x4a3626;
  if (/metal|steel|iron|chrome/.test(n)) return 0x9aa0a6;
  return null;
}

async function loadModel(file, mazeRel) {
  const res = await fetch(assetUrl(file, mazeRel));
  if (!res.ok) throw new Error('model not found: ' + file);
  const text = await res.text();
  const loader = new OBJLoader();
  const mtl = text.match(/^\s*mtllib\s+(.+?)\s*$/m);
  const pending = [];
  if (mtl) {
    try {
      const mres = await fetch(assetUrl(mtl[1], mazeRel));
      if (mres.ok) {
        const ml = new MTLLoader();
        const mats = ml.parse(sanitizeMtl(await mres.text()), '');
        // Textures are looked up by file name like every other asset (paths such as
        // "D:\models\x.jpg" or "textures\x.jpg" in the file are reduced to their name).
        // Wait for each one, and note the ones that fail so they can be removed.
        const orig = mats.loadTexture.bind(mats);
        mats.loadTexture = (url, mapping, onLoad, onProgress, onError) => {
          let tex;
          pending.push(new Promise((done) => {
            tex = orig(assetUrl(url, mazeRel), mapping,
              (t) => { onLoad?.(t); done(); }, onProgress,
              (e) => { tex.userData.failed = true; onError?.(e); done(); });
          }));
          return tex;
        };
        mats.preload();
        loader.setMaterials(mats);
      }
    } catch (e) { console.warn('MTL failed for', file, e); }
  }
  const obj = loader.parse(text);
  // give textures up to 20 s; a missing one must not hold up the maze
  await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 20000))]);
  const MAPS = ['map', 'bumpMap', 'normalMap', 'specularMap', 'alphaMap', 'emissiveMap', 'aoMap', 'lightMap', 'displacementMap'];
  obj.traverse((c) => {
    if (!c.isMesh) return;
    if (!mtl) { c.material = new THREE.MeshLambertMaterial({ color: 0xbbbbbb, side: THREE.DoubleSide }); return; }
    const fix = (mat) => {
      mat.side = THREE.DoubleSide;
      let lostColourMap = false;
      for (const k of MAPS) {
        const t = mat[k];
        if (t && (t.userData.failed || (!t.image && !t.isDataTexture))) { mat[k] = null; if (k === 'map') lostColourMap = true; }
      }
      // a texture that cannot be loaded would make the model render black: use a plain colour instead
      if (lostColourMap || !mat.map) {
        const s = mat.color ? mat.color.clone().convertLinearToSRGB() : null;   // as written in the .mtl
        const grey = s && Math.abs(s.r - s.g) < 0.02 && Math.abs(s.g - s.b) < 0.02;
        const blenderDefault = grey && Math.abs(s.r - 0.64) < 0.02;   // "Kd 0.64 0.64 0.64": no colour was set
        const byName = grey && (lostColourMap || blenderDefault) ? colourByName(mat.name) : null;
        if (byName != null) mat.color.setHex(byName);
        else if (lostColourMap && mat.color && mat.color.getHSL({}).l < 0.08) mat.color.setHex(0x9a9a9a);
      }
      if (mat.transparent && mat.opacity <= 0.01) { mat.opacity = 1; mat.transparent = false; }   // never invisible
      mat.needsUpdate = true;
      return mat;
    };
    c.material = Array.isArray(c.material) ? c.material.map(fix) : fix(c.material);
  });
  return obj;
}

const modelCache = new Map();
function getModel(file, mazeRel) {
  const key = mazeRel + '|' + file;
  if (!modelCache.has(key)) modelCache.set(key, loadModel(file, mazeRel));
  return modelCache.get(key).then((o) => o.clone(true));
}

/**
 * Place a model the way MazeWalker does: models are normalised so their largest side is
 * 1 maze unit × scale, rotated (degrees, X→Y→Z), and resting on the floor beneath them.
 */
function placeModel(obj, item, floorAt, float = false) {
  const inner = new THREE.Group();
  inner.add(obj);
  const d = THREE.MathUtils.degToRad;
  inner.rotation.set(d(item.rotX || 0), d(item.rotY || 0), d(item.rotZ || 0), 'XYZ');
  inner.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const s = (item.scale || 1) / maxDim;
  inner.scale.setScalar(s);
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  const outer = new THREE.Group();
  outer.add(inner);
  const floorY = floorAt(item.x, item.z, item.y + 0.5);
  if (float) {
    // Collectibles stay at the height set in the maze file (MazeWalker does not drop models),
    // centred on their point, but never sunk into the floor.
    inner.position.set(-c.x, -c.y, -c.z);
    outer.position.set(item.x, Math.max(item.y, floorY + sz.y / 2), item.z);
  } else {
    inner.position.set(-c.x, -box.min.y, -c.z);
    outer.position.set(item.x, floorY, item.z);
  }
  outer.userData.radius = Math.max(sz.x, sz.z) / 2;
  outer.userData.height = sz.y;
  return outer;
}

function placeholder(item) {
  const s = item.scale || 1;
  const m = new THREE.Mesh(new THREE.BoxGeometry(s * 0.6, s * 0.6, s * 0.6),
    new THREE.MeshLambertMaterial({ color: 0xd08a2e }));
  m.position.y = s * 0.3;
  const g = new THREE.Group();
  g.add(m);
  g.userData.radius = s * 0.3;
  return g;
}

/**
 * Build the scene. Returns { scene, colliders, statics, dynamics, floorAt, missing }.
 * colliders: wall segments {x1,z1,x2,z2}; statics/dynamics: {item, group}.
 */
export async function buildScene(maze, mazeRel = '', { onProgress = () => {}, showEndRegions = false } = {}) {
  const st = settings(maze);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ec9ee);
  const amb = st.ambient;
  scene.add(new THREE.AmbientLight(new THREE.Color(amb.r, amb.g, amb.b), 0.55 + 0.6 * amb.intensity));
  const sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.position.set(0.4, 1, 0.25);
  scene.add(sun);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x808080, 0.35);
  scene.add(hemi);
  for (const l of maze.lights) {
    const pl = new THREE.PointLight(new THREE.Color(l.color.r, l.color.g, l.color.b), 1.5 * (l.intensity || 0.5), 12, 1.5);
    pl.position.set(l.x, l.y, l.z);
    scene.add(pl);
  }

  const missing = new Set();
  const texFor = async (ref) => {
    if (!ref || !ref.id) return null;
    const name = maze.images[ref.id];
    if (!name) { missing.add('image id ' + ref.id); return null; }
    const t = await loadTexture(name, mazeRel);
    if (!t) missing.add(name);
    return t;
  };
  const matFor = async (tex, color) => {
    const t = await tex;
    return new THREE.MeshLambertMaterial({
      map: t || null, color: new THREE.Color(color.r, color.g, color.b), side: THREE.DoubleSide,
    });
  };

  if (maze.skyboxId && maze.images[maze.skyboxId]) {
    const t = await loadTexture(maze.images[maze.skyboxId], mazeRel);
    if (t) {
      const sky = t.clone();
      sky.wrapS = sky.wrapT = THREE.ClampToEdgeWrapping;
      sky.needsUpdate = true;
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16),
        new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide, depthWrite: false }));
      sphere.renderOrder = -1;
      sphere.userData.sky = true;
      scene.add(sphere);
    }
  }

  const total = maze.walls.length + maze.floors.length + maze.staticModels.length + maze.dynamicObjects.length;
  let done = 0;
  const tick = () => onProgress(++done / Math.max(1, total));

  const geo = new THREE.Group();
  geo.name = 'geometry';
  scene.add(geo);
  await Promise.all(maze.walls.map(async (w) => {
    if (w.visible !== false) {
      const mesh = new THREE.Mesh(quadGeometry(w.pts), await matFor(texFor(w.tex), w.color));
      mesh.userData.item = w;
      geo.add(mesh);
    }
    tick();
  }));
  await Promise.all(maze.floors.map(async (fl) => {
    if (fl.visible !== false) {
      geo.add(new THREE.Mesh(quadGeometry(fl.pts), await matFor(texFor(fl.tex), fl.color)));
      if (fl.hasCeiling) {
        const y = fl.pts[0].y + (fl.ceilingHeight || 2);
        geo.add(new THREE.Mesh(quadGeometry(fl.pts, ['cu', 'cv'], y), await matFor(texFor(fl.ceilTex || fl.tex), fl.ceilColor)));
      }
    }
    tick();
  }));

  const floorAt = makeFloorAt(maze);
  const makeItem = async (item, float = false) => {
    const file = maze.models[item.modelId];
    let g;
    try {
      if (!file) throw new Error('no model id ' + item.modelId);
      const obj = await getModel(file, mazeRel);
      if (float) obj.traverse((m) => { if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone(); });
      g = placeModel(obj, item, floorAt, float);
    } catch (e) {
      missing.add(file || ('model id ' + item.modelId));
      g = placeholder(item);
      g.position.set(item.x, floorAt(item.x, item.z, item.y + 0.5), item.z);
    }
    scene.add(g);
    tick();
    return { item, group: g };
  };
  const statics = await Promise.all(maze.staticModels.map((s) => makeItem(s, false)));
  const dynamics = await Promise.all(maze.dynamicObjects.map((d) => makeItem(d, true)));

  if (showEndRegions) {
    for (const e of maze.endRegions) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(e.x2 - e.x1, (e.y2 - e.y1) || 2, e.z2 - e.z1),
        new THREE.MeshBasicMaterial({ color: 0x22aa55, transparent: true, opacity: 0.25, depthWrite: false }));
      m.position.set((e.x1 + e.x2) / 2, (e.y1 + e.y2) / 2, (e.z1 + e.z2) / 2);
      scene.add(m);
    }
  }

  const colliders = maze.walls.filter((w) => isWallBlocking(w, 0)).map(wallSegment);
  return { scene, colliders, statics, dynamics, floorAt, missing: [...missing] };
}

// ---------------------------------------------------------------- collision
/** Move a circle (radius r) from p by (dx,dz), sliding along segments and round obstacles. */
export function moveWithCollision(p, dx, dz, r, segs, circles) {
  let x = p.x + dx, z = p.z + dz;
  for (let iter = 0; iter < 4; iter++) {
    let pushed = false;
    for (const s of segs) {
      const vx = s.x2 - s.x1, vz = s.z2 - s.z1;
      const len2 = vx * vx + vz * vz || 1e-9;
      let t = ((x - s.x1) * vx + (z - s.z1) * vz) / len2;
      t = Math.max(0, Math.min(1, t));
      const cx = s.x1 + t * vx, cz = s.z1 + t * vz;
      const ex = x - cx, ez = z - cz;
      const d = Math.hypot(ex, ez);
      if (d < r) {
        const nx = d > 1e-9 ? ex / d : -vz / Math.sqrt(len2);
        const nz = d > 1e-9 ? ez / d : vx / Math.sqrt(len2);
        x = cx + nx * r; z = cz + nz * r;
        pushed = true;
      }
    }
    for (const c of circles) {
      const ex = x - c.x, ez = z - c.z;
      const d = Math.hypot(ex, ez), R = c.r + r;
      if (d < R && d > 1e-9) { x = c.x + (ex / d) * R; z = c.z + (ez / d) * R; pushed = true; }
    }
    if (!pushed) break;
  }
  return { x, z };
}
