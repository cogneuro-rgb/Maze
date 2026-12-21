// MazeWeb Maker — top-down maze editor that saves MazeSuite XML 2.0 .maz files.
import * as THREE from 'three';
import { parseMaze, serializeMaze, emptyMaze, wallSegment, mazeBounds, nextId, num } from './mazefile.js';
import { buildScene, assetUrl } from './scene.js';
import { STATIC } from './backend.js';
import { loadCatalog, pickerButton, attachPicker } from './modelpicker.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const cv = $('cv');
const ctx = cv.getContext('2d');

let maze = emptyMaze();
let tool = 'select';
let sel = null;                       // { kind, item }
let view = { k: 24, ox: -2, oz: -2 };  // pixels per unit, world coords at the canvas's top-left corner
let lib = { images: [], models: [], audio: [] };
let catCount = 0;                      // model categories shown in the object chooser
const defaults = { wallTex: 'wall_bricks.jpg', wallHeight: 2, wallTile: 2, floorTex: 'ground_bricks.jpg', floorTile: 1, model: 'cube.obj', dynModel: 'cube green.obj' };
let undo = [], redo = [], saved = '';
let prevJSON = '';

// ------------------------------------------------------------------ helpers
const snapV = () => +$('snap').value;
const snap = (v) => { const s = snapV(); return s ? Math.round(v / s) * s : v; };
const toScreen = (x, z) => [(x - view.ox) * view.k, (z - view.oz) * view.k];
const toWorld = (px, pz) => [px / view.k + view.ox, pz / view.k + view.oz];
const fmt = (n) => +(+n).toFixed(3);

function ensureImage(file) {
  if (!file) return null;
  for (const [id, f] of Object.entries(maze.images)) if (f.toLowerCase() === file.toLowerCase()) return id;
  const id = String(Math.max(100, ...Object.keys(maze.images).map(Number).filter(Number.isFinite)) + 1);
  maze.images[id] = file;
  return id;
}
function ensureModel(file) {
  for (const [id, f] of Object.entries(maze.models)) if (f.toLowerCase() === file.toLowerCase()) return id;
  const id = String(Math.max(99, ...Object.keys(maze.models).map(Number).filter(Number.isFinite)) + 1);
  maze.models[id] = file;
  return id;
}
function ensureAudio(file) {
  for (const [id, f] of Object.entries(maze.audio)) if (f.toLowerCase() === file.toLowerCase()) return id;
  const id = String(Math.max(99, ...Object.keys(maze.audio).map(Number).filter(Number.isFinite)) + 1);
  maze.audio[id] = file;
  return id;
}
const texObj = (id, tile, extra = {}) => (id ? { id, attrs: { id, aspectRatio: '1', flip: 'False', mode: 'Tile', rotation: '0', tileSize: String(tile), ...extra } } : null);

/** A vertical wall from (x1,z1) to (x2,z2), laid out like MazeMaker's own walls. */
function makeWall(x1, z1, x2, z2, o = {}) {
  const base = o.base ?? -1, top = base + (o.height ?? defaults.wallHeight), tile = o.tile ?? defaults.wallTile;
  const len = Math.hypot(x2 - x1, z2 - z1), U = len / tile, V = (top - base) / tile;
  return {
    id: o.id ?? nextId(maze.walls), label: o.label ?? '',
    pts: [
      { x: x1, y: top, z: z1, u: U, v: V }, { x: x1, y: base, z: z1, u: U, v: 0 },
      { x: x2, y: base, z: z2, u: 0, v: 0 }, { x: x2, y: top, z: z2, u: 0, v: V },
    ],
    tex: o.tex !== undefined ? o.tex : texObj(ensureImage(defaults.wallTex), tile),
    color: o.color ?? { r: 1, g: 1, b: 1 }, visible: o.visible ?? true,
  };
}
function wallInfo(w) {
  const ys = w.pts.map((p) => p.y);
  const s = (Math.hypot(w.pts[0].x - w.pts[1].x, w.pts[0].z - w.pts[1].z) < 1e-6)
    ? { x1: w.pts[0].x, z1: w.pts[0].z, x2: w.pts[2].x, z2: w.pts[2].z } : wallSegment(w);
  return { ...s, base: Math.min(...ys), height: Math.max(...ys) - Math.min(...ys), tile: num(w.tex?.attrs?.tileSize, defaults.wallTile) };
}
function rebuildWall(w, ch) {
  const i = wallInfo(w);
  const n = makeWall(ch.x1 ?? i.x1, ch.z1 ?? i.z1, ch.x2 ?? i.x2, ch.z2 ?? i.z2,
    { id: w.id, label: w.label, base: ch.base ?? i.base, height: ch.height ?? i.height, tile: ch.tile ?? i.tile, tex: w.tex, color: w.color, visible: w.visible });
  if (n.tex && ch.tile != null) n.tex = { ...n.tex, attrs: { ...n.tex.attrs, tileSize: String(ch.tile) } };
  w.pts = n.pts; w.tex = n.tex;
}
function makeFloor(x0, z0, x1, z1, o = {}) {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)], [c, d] = [Math.min(z0, z1), Math.max(z0, z1)];
  const y = o.y ?? -1, t = o.tile ?? defaults.floorTile;
  const P = (x, z) => ({ x, y, z, u: (x - a) / t, v: (z - c) / t, cu: (x - a) / t, cv: (z - c) / t });
  return {
    id: o.id ?? nextId(maze.floors), label: '', pts: [P(a, c), P(b, c), P(b, d), P(a, d)],
    tex: o.tex !== undefined ? o.tex : texObj(ensureImage(defaults.floorTex), t), ceilTex: null,
    color: { r: 1, g: 1, b: 1 }, ceilColor: { r: 1, g: 1, b: 1 }, hasCeiling: false, ceilingHeight: 2, visible: true,
  };
}
function newDynamic(x, z) {
  return {
    id: nextId(maze.dynamicObjects), label: '', x, y: 0, z, modelId: ensureModel(defaults.dynModel), scale: 0.4, rotX: 0, rotY: 0, rotZ: 0,
    collision: true, kinematic: false, mass: 1,
    p1: { criteria: 'Proximity', radius: 40, style: 'Rotate', triggerTime: 0, pointThreshold: 0, audioId: null, audioLoop: false },
    p2: { criteria: 'Proximity', radius: 1, action: 'Destroy Model', triggerTime: 1, actionTime: 1, pointThreshold: 0, pointsGranted: 1, audioId: null, audioLoop: false, audioBehavior: '0', end: { x: 0, y: 3, z: 0 }, endRot: { x: 0, y: 0, z: 0 }, endScale: 1 },
  };
}

// ------------------------------------------------------------------ history
function snapshot() { return JSON.stringify(maze); }
function commit() {
  const now = snapshot();
  if (now === prevJSON) return;
  undo.push(prevJSON); if (undo.length > 200) undo.shift();
  redo = []; prevJSON = now;
  updateTitle();
}
function restore(json) { maze = JSON.parse(json); prevJSON = json; sel = null; renderSide(); draw(); updateTitle(); }
function doUndo() { if (undo.length) { redo.push(prevJSON); restore(undo.pop()); } }
function doRedo() { if (redo.length) { undo.push(prevJSON); restore(redo.pop()); } }
function resetHistory() { undo = []; redo = []; prevJSON = snapshot(); saved = prevJSON; updateTitle(); }
function updateTitle() { $('title').textContent = ($('savePath').value || 'Untitled.maz') + (prevJSON !== saved ? ' •' : ''); }

// ------------------------------------------------------------------ drawing
function resize() {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  cv.width = r.width * d; cv.height = r.height * d;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  draw();
}
function fit() {
  const b = mazeBounds(maze), r = cv.getBoundingClientRect();
  const w = Math.max(4, b.maxX - b.minX), h = Math.max(4, b.maxZ - b.minZ);
  view.k = Math.max(4, Math.min(120, Math.min((r.width - 60) / w, (r.height - 60) / h)));
  view.ox = b.minX - ((r.width / view.k) - w) / 2;
  view.oz = b.minZ - ((r.height / view.k) - h) / 2;
  draw();
}

let ghost = null;   // in-progress shape while drawing
function draw() {
  const r = cv.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  // grid
  const [wx0, wz0] = toWorld(0, 0), [wx1, wz1] = toWorld(r.width, r.height);
  let step = snapV() || 1;
  while (step * view.k < 8) step *= 2;
  ctx.lineWidth = 1;
  for (let x = Math.floor(wx0 / step) * step; x <= wx1; x += step) {
    const major = Math.abs(x / 5 - Math.round(x / 5)) < 1e-6;
    ctx.strokeStyle = Math.abs(x) < 1e-6 ? '#9db4d8' : major ? '#dfe4ec' : '#eff2f6';
    const [sx] = toScreen(x, 0); ctx.beginPath(); ctx.moveTo(sx + 0.5, 0); ctx.lineTo(sx + 0.5, r.height); ctx.stroke();
  }
  for (let z = Math.floor(wz0 / step) * step; z <= wz1; z += step) {
    const major = Math.abs(z / 5 - Math.round(z / 5)) < 1e-6;
    ctx.strokeStyle = Math.abs(z) < 1e-6 ? '#9db4d8' : major ? '#dfe4ec' : '#eff2f6';
    const [, sz] = toScreen(0, z); ctx.beginPath(); ctx.moveTo(0, sz + 0.5); ctx.lineTo(r.width, sz + 0.5); ctx.stroke();
  }
  ctx.fillStyle = '#8a93a3'; ctx.font = '11px system-ui';
  for (let x = Math.ceil(wx0 / 5) * 5; x <= wx1; x += 5) { const [sx] = toScreen(x, 0); ctx.fillText(x, sx + 3, 12); }
  for (let z = Math.ceil(wz0 / 5) * 5; z <= wz1; z += 5) { const [, sz] = toScreen(0, z); ctx.fillText(z, 3, sz - 3); }

  const isSel = (kind, it) => sel && sel.kind === kind && sel.item === it;
  // floors
  for (const f of maze.floors) {
    ctx.beginPath(); f.pts.forEach((p, i) => { const [x, z] = toScreen(p.x, p.z); i ? ctx.lineTo(x, z) : ctx.moveTo(x, z); }); ctx.closePath();
    ctx.fillStyle = isSel('floor', f) ? 'rgba(37,99,201,.12)' : 'rgba(120,130,150,.10)'; ctx.fill();
    ctx.strokeStyle = isSel('floor', f) ? '#2563c9' : 'rgba(120,130,150,.35)'; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
  }
  // goals
  for (const e of maze.endRegions) {
    const [x1, z1] = toScreen(e.x1, e.z1), [x2, z2] = toScreen(e.x2, e.z2);
    ctx.fillStyle = 'rgba(31,138,76,.18)'; ctx.fillRect(x1, z1, x2 - x1, z2 - z1);
    ctx.strokeStyle = isSel('goal', e) ? '#2563c9' : '#1f8a4c'; ctx.lineWidth = isSel('goal', e) ? 2.5 : 1.5; ctx.strokeRect(x1, z1, x2 - x1, z2 - z1);
    ctx.fillStyle = '#1f8a4c'; ctx.font = '600 11px system-ui'; ctx.fillText('GOAL', x1 + 4, z1 + 13);
  }
  // walls
  ctx.lineCap = 'round';
  for (const w of maze.walls) {
    const s = wallInfo(w);
    const [x1, z1] = toScreen(s.x1, s.z1), [x2, z2] = toScreen(s.x2, s.z2);
    ctx.strokeStyle = isSel('wall', w) ? '#2563c9' : w.visible === false ? '#c5cad3' : '#2f3746';
    ctx.lineWidth = Math.max(2.5, 0.15 * view.k);
    ctx.beginPath(); ctx.moveTo(x1, z1); ctx.lineTo(x2, z2); ctx.stroke();
  }
  // objects
  for (const o of maze.staticModels) {
    const [x, z] = toScreen(o.x, o.z), s = Math.max(5, 0.25 * view.k * (o.scale || 1));
    ctx.fillStyle = isSel('model', o) ? '#2563c9' : '#8b95a7'; ctx.fillRect(x - s, z - s, 2 * s, 2 * s);
    ctx.fillStyle = '#fff'; ctx.font = '10px system-ui'; ctx.fillText('M', x - 3.5, z + 3.5);
  }
  for (const o of maze.dynamicObjects) {
    const [x, z] = toScreen(o.x, o.z), s = Math.max(6, 0.3 * view.k);
    if (isSel('dynamic', o)) {
      ctx.strokeStyle = 'rgba(224,159,62,.7)'; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(x, z, o.p2.radius * view.k, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = isSel('dynamic', o) ? '#2563c9' : '#e09f3e';
    ctx.beginPath(); ctx.moveTo(x, z - s); ctx.lineTo(x + s, z); ctx.lineTo(x, z + s); ctx.lineTo(x - s, z); ctx.closePath(); ctx.fill();
  }
  // starts
  maze.starts.forEach((s, i) => {
    const [x, z] = toScreen(s.x, s.z), a = (s.angle * Math.PI) / 180, R = Math.max(7, 0.3 * view.k);
    ctx.fillStyle = isSel('start', s) ? '#0b3d91' : '#2563c9';
    ctx.beginPath(); ctx.arc(x, z, R, 0, 7); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, z); ctx.lineTo(x + Math.cos(a) * R, z + Math.sin(a) * R); ctx.stroke();
    ctx.fillStyle = '#2563c9'; ctx.font = '600 11px system-ui'; ctx.fillText('START' + (maze.starts.length > 1 ? ' ' + (i + 1) : ''), x + R + 3, z - R);
  });
  // handles for selected item
  for (const h of handles()) {
    const [x, z] = toScreen(h.x, h.z);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2563c9'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(x - 5, z - 5, 10, 10); ctx.fill(); ctx.stroke();
  }
  // ghost
  if (ghost) {
    ctx.strokeStyle = '#2563c9'; ctx.fillStyle = 'rgba(37,99,201,.12)'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    const [x1, z1] = toScreen(ghost.x1, ghost.z1), [x2, z2] = toScreen(ghost.x2, ghost.z2);
    if (ghost.type === 'line') { ctx.beginPath(); ctx.moveTo(x1, z1); ctx.lineTo(x2, z2); ctx.stroke(); }
    else { ctx.fillRect(x1, z1, x2 - x1, z2 - z1); ctx.strokeRect(x1, z1, x2 - x1, z2 - z1); }
    ctx.setLineDash([]);
    const len = ghost.type === 'line' ? Math.hypot(ghost.x2 - ghost.x1, ghost.z2 - ghost.z1).toFixed(2) : `${Math.abs(ghost.x2 - ghost.x1).toFixed(2)} × ${Math.abs(ghost.z2 - ghost.z1).toFixed(2)}`;
    ctx.fillStyle = '#2563c9'; ctx.font = '600 12px system-ui'; ctx.fillText(len, x2 + 8, z2 - 8);
  }
}

function handles() {
  if (!sel) return [];
  const it = sel.item;
  if (sel.kind === 'wall') { const s = wallInfo(it); return [{ x: s.x1, z: s.z1, h: 'a' }, { x: s.x2, z: s.z2, h: 'b' }]; }
  if (sel.kind === 'floor') return it.pts.map((p, i) => ({ x: p.x, z: p.z, h: i }));
  if (sel.kind === 'goal') return [{ x: it.x1, z: it.z1, h: 'x1z1' }, { x: it.x2, z: it.z1, h: 'x2z1' }, { x: it.x2, z: it.z2, h: 'x2z2' }, { x: it.x1, z: it.z2, h: 'x1z2' }];
  return [];
}

// ------------------------------------------------------------------ hit testing
function hit(wx, wz) {
  const tol = 8 / view.k;
  const near = (o, r = tol * 1.3) => Math.hypot(o.x - wx, o.z - wz) <= Math.max(r, 0.3);
  for (const s of maze.starts) if (near(s)) return { kind: 'start', item: s };
  for (const o of maze.dynamicObjects) if (near(o)) return { kind: 'dynamic', item: o };
  for (const o of maze.staticModels) if (near(o, Math.max(tol, 0.25 * (o.scale || 1)))) return { kind: 'model', item: o };
  let best = null, bd = tol;
  for (const w of maze.walls) {
    const s = wallInfo(w), vx = s.x2 - s.x1, vz = s.z2 - s.z1, L = vx * vx + vz * vz || 1e-9;
    const t = Math.max(0, Math.min(1, ((wx - s.x1) * vx + (wz - s.z1) * vz) / L));
    const d = Math.hypot(wx - (s.x1 + t * vx), wz - (s.z1 + t * vz));
    if (d < bd) { bd = d; best = w; }
  }
  if (best) return { kind: 'wall', item: best };
  for (const e of maze.endRegions) if (wx >= e.x1 && wx <= e.x2 && wz >= e.z1 && wz <= e.z2) return { kind: 'goal', item: e };
  for (let i = maze.floors.length - 1; i >= 0; i--) {
    const p = maze.floors[i].pts; let c = false;
    for (let a = 0, b = p.length - 1; a < p.length; b = a++) if ((p[a].z > wz) !== (p[b].z > wz) && wx < ((p[b].x - p[a].x) * (wz - p[a].z)) / (p[b].z - p[a].z) + p[a].x) c = !c;
    if (c) return { kind: 'floor', item: maze.floors[i] };
  }
  return null;
}

// ------------------------------------------------------------------ mouse
let drag = null;
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('mousedown', (e) => {
  cv.focus();
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left, pz = e.clientY - r.top;
  const [wx, wz] = toWorld(px, pz), sx = snap(wx), sz = snap(wz);
  if (e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey)) { drag = { mode: 'pan', px, pz, ox: view.ox, oz: view.oz }; return; }
  if (tool === 'select') {
    for (const h of handles()) {
      const [hx, hz] = toScreen(h.x, h.z);
      if (Math.abs(hx - px) < 8 && Math.abs(hz - pz) < 8) { drag = { mode: 'handle', h: h.h }; return; }
    }
    const h = hit(wx, wz);
    sel = h; renderSide();
    drag = h ? { mode: 'move', lx: sx, lz: sz, moved: false } : { mode: 'pan', px, pz, ox: view.ox, oz: view.oz };
    draw(); return;
  }
  if (tool === 'wall') { ghost = { type: 'line', x1: sx, z1: sz, x2: sx, z2: sz }; drag = { mode: 'draw' }; }
  else if (tool === 'floor' || tool === 'goal') { ghost = { type: 'rect', x1: sx, z1: sz, x2: sx, z2: sz }; drag = { mode: 'draw' }; }
  else if (tool === 'start') {
    const s = { id: nextId(maze.starts), label: '', x: sx, y: 0, z: sz, angle: 0, vertAngle: 0, randomAngle: false, randomVertAngle: false };
    maze.starts.push(s);
    if (maze.starts.length === 1) maze.global.DefaultStartPosition = { id: s.id };
    sel = { kind: 'start', item: s }; drag = { mode: 'aim' };
  } else if (tool === 'model') {
    const o = { id: nextId(maze.staticModels), label: '', x: sx, y: 0, z: sz, modelId: ensureModel(defaults.model), scale: 1, rotX: 0, rotY: 0, rotZ: 0, collision: true, kinematic: false, mass: 1 };
    maze.staticModels.push(o); sel = { kind: 'model', item: o }; commit(); renderSide();
  } else if (tool === 'dynamic') {
    const o = newDynamic(sx, sz); maze.dynamicObjects.push(o); sel = { kind: 'dynamic', item: o }; commit(); renderSide();
  }
  draw();
});
addEventListener('mousemove', (e) => {
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left, pz = e.clientY - r.top;
  const [wx, wz] = toWorld(px, pz);
  let sx = snap(wx), sz = snap(wz);
  if (e.target === cv || drag) $('status').textContent = `x ${wx.toFixed(2)}  z ${wz.toFixed(2)}   ·   ${maze.walls.length} walls, ${maze.floors.length} floors, ${maze.staticModels.length + maze.dynamicObjects.length} objects`;
  if (!drag) return;
  if (drag.mode === 'pan') { view.ox = drag.ox - (px - drag.px) / view.k; view.oz = drag.oz - (pz - drag.pz) / view.k; draw(); return; }
  if (drag.mode === 'draw') {
    if (ghost.type === 'line' && e.shiftKey) { if (Math.abs(sx - ghost.x1) > Math.abs(sz - ghost.z1)) sz = ghost.z1; else sx = ghost.x1; }
    ghost.x2 = sx; ghost.z2 = sz; draw(); return;
  }
  if (drag.mode === 'aim') {
    const s = sel.item; if (Math.hypot(wx - s.x, wz - s.z) > 0.2) { let a = (Math.atan2(wz - s.z, wx - s.x) * 180) / Math.PI; if (!e.altKey) a = Math.round(a / 15) * 15; s.angle = (a + 360) % 360; draw(); }
    return;
  }
  if (drag.mode === 'move') {
    const dx = sx - drag.lx, dz = sz - drag.lz;
    if (!dx && !dz) return;
    drag.lx = sx; drag.lz = sz; drag.moved = true;
    translate(sel, dx, dz); draw(); return;
  }
  if (drag.mode === 'handle') {
    const it = sel.item;
    if (sel.kind === 'wall') rebuildWall(it, drag.h === 'a' ? { x1: sx, z1: sz } : { x2: sx, z2: sz });
    else if (sel.kind === 'floor') { it.pts[drag.h].x = sx; it.pts[drag.h].z = sz; }
    else if (sel.kind === 'goal') {
      if (drag.h.includes('x1')) it.x1 = sx; else it.x2 = sx;
      if (drag.h.includes('z1')) it.z1 = sz; else it.z2 = sz;
    }
    draw();
  }
});
addEventListener('mouseup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.mode === 'draw') {
    const g = ghost; ghost = null;
    if (tool === 'wall' && Math.hypot(g.x2 - g.x1, g.z2 - g.z1) > 0.05) { const w = makeWall(g.x1, g.z1, g.x2, g.z2); maze.walls.push(w); sel = { kind: 'wall', item: w }; commit(); }
    if (tool === 'floor' && Math.abs(g.x2 - g.x1) > 0.05 && Math.abs(g.z2 - g.z1) > 0.05) { const f = makeFloor(g.x1, g.z1, g.x2, g.z2); maze.floors.push(f); sel = { kind: 'floor', item: f }; commit(); }
    if (tool === 'goal' && Math.abs(g.x2 - g.x1) > 0.05 && Math.abs(g.z2 - g.z1) > 0.05) {
      const e = { id: nextId(maze.endRegions), label: '', x1: Math.min(g.x1, g.x2), x2: Math.max(g.x1, g.x2), z1: Math.min(g.z1, g.z2), z2: Math.max(g.z1, g.z2), y1: -1, y2: 1, returnValue: 0, pointThreshold: 0, message: '' };
      maze.endRegions.push(e); sel = { kind: 'goal', item: e }; commit();
    }
    renderSide(); draw(); return;
  }
  if (d.mode === 'handle' && sel?.kind === 'goal') {
    const it = sel.item; [it.x1, it.x2] = [Math.min(it.x1, it.x2), Math.max(it.x1, it.x2)]; [it.z1, it.z2] = [Math.min(it.z1, it.z2), Math.max(it.z1, it.z2)];
  }
  if (['handle', 'move', 'aim'].includes(d.mode)) { commit(); renderSide(); draw(); }
});
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left, pz = e.clientY - r.top;
  const [wx, wz] = toWorld(px, pz);
  view.k = Math.max(3, Math.min(400, view.k * Math.exp(-e.deltaY * 0.0015)));
  view.ox = wx - px / view.k; view.oz = wz - pz / view.k;
  draw();
}, { passive: false });

function translate(s, dx, dz) {
  const it = s.item;
  if (s.kind === 'wall' || s.kind === 'floor') it.pts.forEach((p) => { p.x += dx; p.z += dz; });
  else if (s.kind === 'goal') { it.x1 += dx; it.x2 += dx; it.z1 += dz; it.z2 += dz; }
  else { it.x += dx; it.z += dz; }
}
const listFor = (kind) => ({ wall: maze.walls, floor: maze.floors, start: maze.starts, goal: maze.endRegions, model: maze.staticModels, dynamic: maze.dynamicObjects })[kind];
function deleteSel() {
  if (!sel) return;
  const L = listFor(sel.kind); const i = L.indexOf(sel.item);
  if (i >= 0) L.splice(i, 1);
  sel = null; commit(); renderSide(); draw();
}
function duplicateSel() {
  if (!sel) return;
  const c = JSON.parse(JSON.stringify(sel.item)); const L = listFor(sel.kind);
  c.id = nextId(L); L.push(c); sel = { kind: sel.kind, item: c }; translate(sel, 1, 1); commit(); renderSide(); draw();
}

// ------------------------------------------------------------------ keyboard
addEventListener('keydown', (e) => {
  if (!$('preview').classList.contains('hidden')) return;
  const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSel(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return; }
  if (e.key === 'Escape') { sel = null; ghost = null; drag = null; setTool('select'); renderSide(); draw(); return; }
  if (e.key === 'f' && e.shiftKey) { fit(); return; }
  const map = { v: 'select', w: 'wall', f: 'floor', s: 'start', g: 'goal', m: 'model', d: 'dynamic' };
  if (!e.ctrlKey && !e.metaKey && map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
  if (sel && e.key.startsWith('Arrow')) {
    e.preventDefault(); const st = snapV() || 0.1;
    translate(sel, e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0);
    commit(); renderSide(); draw();
  }
});
function setTool(t) {
  tool = t;
  document.querySelectorAll('#tools button[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  cv.style.cursor = t === 'select' ? 'default' : 'crosshair';
  if (t !== 'select') renderSide();
}
document.querySelectorAll('#tools button[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));

// ------------------------------------------------------------------ side panel
const opt = (list, cur, blank) => (blank ? `<option value="">${blank}</option>` : '') + list.map((v) => `<option ${v.toLowerCase() === String(cur || '').toLowerCase() ? 'selected' : ''}>${esc(v)}</option>`).join('');
const withCur = (list, cur) => (cur && !list.some((v) => v.toLowerCase() === cur.toLowerCase()) ? [cur, ...list] : list);
const field = (id, label, val, type = 'number', extra = '') => `<div><label for="${id}">${label}</label><input type="${type}" id="${id}" value="${esc(val)}" ${type === 'number' ? 'step="any"' : ''} ${extra}></div>`;
const check = (id, label, on) => `<label style="color:var(--ink)"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${label}</label>`;
const thumb = (file) => (file ? `<img src="${assetUrl(file, $('savePath').value)}" style="width:100%;max-height:90px;object-fit:cover;border-radius:6px;margin-top:.4rem;border:1px solid var(--line)" onerror="this.style.display='none'">` : '');

function bind(id, fn, ev = 'change') { const el = $(id); if (el) el.addEventListener(ev, () => { fn(el.type === 'checkbox' ? el.checked : el.value); commit(); draw(); }); }

function renderSide() {
  const side = $('side');
  if (!sel) return renderGlobal(side);
  const it = sel.item, k = sel.kind;
  const head = { wall: 'Wall', floor: 'Floor', start: 'Start position', goal: 'Goal region', model: 'Object', dynamic: 'Collectible object' }[k];
  let h = `<h2>${head} <span class="muted small">#${esc(it.id)}</span></h2>`;
  h += field('pLabel', 'Label', it.label || '', 'text');
  if (k === 'wall') {
    const w = wallInfo(it), tf = it.tex ? maze.images[it.tex.id] : '';
    h += `<div class="row">${field('pX1', 'Start x', fmt(w.x1))}${field('pZ1', 'Start z', fmt(w.z1))}</div><div class="row">${field('pX2', 'End x', fmt(w.x2))}${field('pZ2', 'End z', fmt(w.z2))}</div>`;
    h += `<div class="row">${field('pBase', 'Bottom (y)', fmt(w.base))}${field('pH', 'Height', fmt(w.height))}</div>`;
    h += `<label for="pTex">Texture</label><select id="pTex">${opt(withCur(lib.images, tf), tf, '(none: plain colour)')}</select>${thumb(tf)}`;
    h += `<div class="row">${field('pTile', 'Texture tile size', fmt(w.tile))}${field('pCol', 'Colour', rgbHex(it.color), 'color')}</div>`;
    h += check('pVis', 'Visible', it.visible !== false);
    h += `<p class="small muted">Length ${Math.hypot(w.x2 - w.x1, w.z2 - w.z1).toFixed(2)} units. Invisible walls still block movement.</p>`;
  } else if (k === 'floor') {
    const tf = it.tex ? maze.images[it.tex.id] : '', cf = it.ceilTex ? maze.images[it.ceilTex.id] : '';
    h += `<div class="row">${field('pY', 'Height (y)', fmt(it.pts[0].y))}${field('pTile', 'Texture tile size', fmt(num(it.tex?.attrs?.tileSize, 1)))}</div>`;
    h += `<label for="pTex">Floor texture</label><select id="pTex">${opt(withCur(lib.images, tf), tf, '(none: plain colour)')}</select>${thumb(tf)}`;
    h += check('pCeil', 'Has ceiling', it.hasCeiling);
    h += `<div class="row">${field('pCeilH', 'Ceiling height', fmt(it.ceilingHeight))}<div></div></div>`;
    h += `<label for="pCTex">Ceiling texture</label><select id="pCTex">${opt(withCur(lib.images, cf), cf, '(same as floor)')}</select>`;
  } else if (k === 'start') {
    h += `<div class="row">${field('pX', 'x', fmt(it.x))}${field('pZ', 'z', fmt(it.z))}</div>`;
    h += `<div class="row">${field('pAng', 'Facing angle (°)', fmt(it.angle))}${field('pVAng', 'Look up/down (°)', fmt(it.vertAngle))}</div>`;
    h += check('pRand', 'Random facing angle', it.randomAngle);
    h += check('pDef', 'Default start position', maze.global.DefaultStartPosition?.id === it.id);
    h += '<p class="small muted">0° faces +x (right on this plan), 90° faces +z (down). Drag while placing to aim.</p>';
  } else if (k === 'goal') {
    h += `<div class="row">${field('pX1', 'x from', fmt(it.x1))}${field('pX2', 'x to', fmt(it.x2))}</div><div class="row">${field('pZ1', 'z from', fmt(it.z1))}${field('pZ2', 'z to', fmt(it.z2))}</div>`;
    h += `<div class="row">${field('pRV', 'Return value', it.returnValue)}${field('pPT', 'Points needed', it.pointThreshold)}</div>`;
    h += field('pMsg', 'Message shown on success', it.message, 'text');
    h += '<p class="small muted">The session ends when the participant walks into this area.</p>';
  } else if (k === 'model' || k === 'dynamic') {
    const mf = maze.models[it.modelId] || '';
    h += `<label for="pModel">3D model</label>${pickerButton('pModel', mf)}`;
    h += `<div class="row">${field('pX', 'x', fmt(it.x))}${field('pZ', 'z', fmt(it.z))}${field('pY', 'y', fmt(it.y))}</div>`;
    h += `<div class="row">${field('pS', 'Size', fmt(it.scale))}${field('pRY', 'Turn (rot Y°)', fmt(it.rotY))}</div>`;
    h += `<div class="row">${field('pRX', 'Rot X°', fmt(it.rotX))}${field('pRZ', 'Rot Z°', fmt(it.rotZ))}</div>`;
    h += check('pColl', 'Blocks movement', it.collision);
    h += '<p class="small muted">Size is the length of the model\'s longest side in maze units. Models made Z-up usually need Rot X 270.</p>';
    if (k === 'dynamic') {
      const p1 = it.p1, p2 = it.p2;
      const crit = ['Proximity', 'Time', 'Interact', 'None'];
      h += `<h3>Phase 1: highlight</h3><div class="row"><div><label>When</label><select id="p1C">${opt(crit, p1.criteria)}</select></div>${field('p1R', 'Radius', p1.radius)}</div>`;
      h += `<div class="row"><div><label>Effect</label><select id="p1S">${opt(['Rotate', 'Bounce', 'Pulse', 'None'], p1.style)}</select></div>${field('p1T', 'Time (s)', p1.triggerTime)}</div>`;
      h += `<h3>Phase 2: collect</h3><div class="row"><div><label>When</label><select id="p2C">${opt(crit, p2.criteria)}</select></div>${field('p2R', 'Radius', p2.radius)}</div>`;
      h += `<div class="row"><div><label>Then</label><select id="p2A">${opt(['Destroy Model', 'Move Model', 'None'], p2.action)}</select></div>${field('p2P', 'Points given', p2.pointsGranted)}</div>`;
      h += `<div class="row">${field('p2AT', 'Action time (s)', p2.actionTime)}${field('p2TT', 'Time (s)', p2.triggerTime)}</div>`;
      const af = p2.audioId ? maze.audio[p2.audioId] : '';
      h += `<label>Sound on collect</label><select id="p2Au">${opt(withCur(lib.audio, af), af, '(none)')}</select>`;
    }
  }
  h += '<div class="actions"><button class="small" id="dupBtn">Duplicate (Ctrl+D)</button><button class="small" id="delBtn" style="color:var(--bad)">Delete</button></div>';
  side.innerHTML = h;
  $('delBtn').onclick = deleteSel;
  $('dupBtn').onclick = duplicateSel;
  bind('pLabel', (v) => (it.label = v));
  const N = (v) => num(v, 0);
  if (k === 'wall') {
    for (const [id, key] of [['pX1', 'x1'], ['pZ1', 'z1'], ['pX2', 'x2'], ['pZ2', 'z2'], ['pBase', 'base'], ['pH', 'height'], ['pTile', 'tile']]) bind(id, (v) => rebuildWall(it, { [key]: N(v) || (key === 'tile' ? 1 : N(v)) }));
    bind('pTex', (v) => { it.tex = v ? texObj(ensureImage(v), wallInfo(it).tile) : null; renderSide(); });
    bind('pCol', (v) => (it.color = hexRgb(v)));
    bind('pVis', (v) => (it.visible = v));
  } else if (k === 'floor') {
    bind('pY', (v) => it.pts.forEach((p) => (p.y = N(v))));
    bind('pTile', (v) => {
      const t = N(v) || 1, x0 = Math.min(...it.pts.map((p) => p.x)), z0 = Math.min(...it.pts.map((p) => p.z));
      it.pts.forEach((p) => { p.u = p.cu = (p.x - x0) / t; p.v = p.cv = (p.z - z0) / t; });
      if (it.tex) it.tex.attrs = { ...it.tex.attrs, tileSize: String(t) };
    });
    bind('pTex', (v) => { it.tex = v ? texObj(ensureImage(v), num(it.tex?.attrs?.tileSize, 1)) : null; renderSide(); });
    bind('pCeil', (v) => (it.hasCeiling = v));
    bind('pCeilH', (v) => (it.ceilingHeight = N(v)));
    bind('pCTex', (v) => (it.ceilTex = v ? texObj(ensureImage(v), 1) : null));
  } else if (k === 'start') {
    bind('pX', (v) => (it.x = N(v))); bind('pZ', (v) => (it.z = N(v)));
    bind('pAng', (v) => (it.angle = N(v))); bind('pVAng', (v) => (it.vertAngle = N(v)));
    bind('pRand', (v) => (it.randomAngle = v));
    bind('pDef', (v) => { maze.global.DefaultStartPosition = v ? { id: it.id } : {}; });
  } else if (k === 'goal') {
    bind('pX1', (v) => (it.x1 = N(v))); bind('pX2', (v) => (it.x2 = N(v))); bind('pZ1', (v) => (it.z1 = N(v))); bind('pZ2', (v) => (it.z2 = N(v)));
    bind('pRV', (v) => (it.returnValue = N(v))); bind('pPT', (v) => (it.pointThreshold = N(v))); bind('pMsg', (v) => (it.message = v));
  } else {
    attachPicker('pModel', maze.models[it.modelId], (v) => { it.modelId = ensureModel(v); commit(); draw(); renderSide(); });
    bind('pX', (v) => (it.x = N(v))); bind('pZ', (v) => (it.z = N(v))); bind('pY', (v) => (it.y = N(v)));
    bind('pS', (v) => (it.scale = N(v) || 1)); bind('pRX', (v) => (it.rotX = N(v))); bind('pRY', (v) => (it.rotY = N(v))); bind('pRZ', (v) => (it.rotZ = N(v)));
    bind('pColl', (v) => (it.collision = v));
    if (k === 'dynamic') {
      bind('p1C', (v) => (it.p1.criteria = v)); bind('p1R', (v) => (it.p1.radius = N(v))); bind('p1S', (v) => (it.p1.style = v)); bind('p1T', (v) => (it.p1.triggerTime = N(v)));
      bind('p2C', (v) => (it.p2.criteria = v)); bind('p2R', (v) => (it.p2.radius = N(v))); bind('p2A', (v) => (it.p2.action = v)); bind('p2P', (v) => (it.p2.pointsGranted = N(v)));
      bind('p2AT', (v) => (it.p2.actionTime = N(v))); bind('p2TT', (v) => (it.p2.triggerTime = N(v)));
      bind('p2Au', (v) => (it.p2.audioId = v ? ensureAudio(v) : null));
    }
  }
}

function renderGlobal(side) {
  const g = maze.global;
  const toolHelp = {
    select: 'Click an item to select it, drag to move it, drag the square handles to reshape. Drag empty space (or right-drag) to pan; scroll to zoom.',
    wall: 'Drag to draw a wall. Hold Shift for a straight horizontal/vertical wall.',
    floor: 'Drag a rectangle to add a floor. Every maze needs one under the walkable area.',
    start: 'Click to place the start, keep the mouse down and drag to set the facing direction.',
    goal: 'Drag a rectangle: the session ends when the participant enters it.',
    model: 'Click to place a 3D object (decoration or landmark).',
    dynamic: 'Click to place a collectible: it highlights when near, disappears and gives points when reached.',
  };
  let h = `<div class="note small">${toolHelp[tool]}</div>`;
  if (tool === 'wall') h += `<h3>New walls</h3><label>Texture</label><select id="dWT">${opt(lib.images, defaults.wallTex, '(none)')}</select>${thumb(defaults.wallTex)}<div class="row">${field('dWH', 'Height', defaults.wallHeight)}${field('dWTile', 'Tile size', defaults.wallTile)}</div>`;
  if (tool === 'floor') h += `<h3>New floors</h3><label>Texture</label><select id="dFT">${opt(lib.images, defaults.floorTex, '(none)')}</select>${thumb(defaults.floorTex)}${field('dFTile', 'Tile size', defaults.floorTile)}`;
  if (tool === 'model') h += `<h3>Object to place</h3>${pickerButton('dM', defaults.model)}<p class="small muted">${lib.models.length} objects in ${catCount} categories: click to browse or search.</p>`;
  if (tool === 'dynamic') h += `<h3>Collectible model</h3>${pickerButton('dDM', defaults.dynModel)}`;
  h += '<h2 style="margin-top:1rem">Maze settings</h2>';
  h += `<div class="row">${field('gMove', 'Walk speed (units/s)', g.Speed?.moveSpeed ?? 3)}${field('gTurn', 'Turn speed (°/s)', g.Speed?.turnSpeed ?? 45)}</div>`;
  h += `<div class="row">${field('gAmb', 'Brightness (0–1)', g.AmbientLight?.intensity ?? 0.6)}${field('gFov', 'Field of view (°)', g.PerspectiveSettings?.fieldOfView ?? 45)}</div>`;
  h += check('gSM', 'Show a message before starting', String(g.StartMessage?.enabled).toLowerCase() === 'true');
  h += field('gSMT', 'Start message', g.StartMessage?.message || '', 'text');
  h += check('gTO', 'Time limit', String(g.Timeout?.enabled).toLowerCase() === 'true');
  h += `<div class="row">${field('gTOV', 'Seconds', g.Timeout?.timeoutValue ?? 0)}${field('gTOM', 'Message on time-out', g.Timeout?.message || '', 'text')}</div>`;
  h += field('gPts', 'End when points reach (0 = off)', g.PointOptions?.exitThreshold ?? 0);
  h += `<label>Sky image</label><select id="gSky">${opt(lib.images, maze.skyboxId ? maze.images[maze.skyboxId] : '', '(plain sky colour)')}</select>`;
  h += `<div class="row">${field('gAuth', 'Author', maze.author, 'text')}</div>${field('gCom', 'Comments', maze.comments, 'text')}`;
  h += `<details><summary>Keyboard</summary><p class="small">V select · W wall · F floor · S start · G goal · M object · D collectible<br>Delete remove · Ctrl+D duplicate · arrows nudge · Ctrl+Z / Ctrl+Y undo/redo · Ctrl+S save · Shift+F fit to screen · Esc cancel</p></details>`;
  h += `<details><summary>Checks</summary><ul class="small">${checks().map((c) => `<li>${c}</li>`).join('') || '<li>No problems found.</li>'}</ul></details>`;
  side.innerHTML = h;
  bind('dWT', (v) => { defaults.wallTex = v; renderSide(); }); bind('dWH', (v) => (defaults.wallHeight = num(v, 2))); bind('dWTile', (v) => (defaults.wallTile = num(v, 2) || 2));
  bind('dFT', (v) => { defaults.floorTex = v; renderSide(); }); bind('dFTile', (v) => (defaults.floorTile = num(v, 1) || 1));
  attachPicker('dM', defaults.model, (v) => { defaults.model = v; renderSide(); });
  attachPicker('dDM', defaults.dynModel, (v) => { defaults.dynModel = v; renderSide(); });
  const set = (sec, key) => (v) => { g[sec] = { ...(g[sec] || {}), [key]: typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v) }; };
  bind('gMove', set('Speed', 'moveSpeed')); bind('gTurn', set('Speed', 'turnSpeed'));
  bind('gAmb', set('AmbientLight', 'intensity')); bind('gFov', set('PerspectiveSettings', 'fieldOfView'));
  bind('gSM', set('StartMessage', 'enabled')); bind('gSMT', set('StartMessage', 'message'));
  bind('gTO', set('Timeout', 'enabled')); bind('gTOV', set('Timeout', 'timeoutValue')); bind('gTOM', set('Timeout', 'message'));
  bind('gPts', set('PointOptions', 'exitThreshold'));
  bind('gSky', (v) => { maze.skyboxId = v ? ensureImage(v) : null; if (v && !maze.global.Skybox) maze.globalOrder.push('Skybox'); maze.global.Skybox = v ? { id: maze.skyboxId } : undefined; if (!v) maze.globalOrder = maze.globalOrder.filter((x) => x !== 'Skybox'); });
  bind('gAuth', (v) => (maze.author = v)); bind('gCom', (v) => (maze.comments = v));
}

function checks() {
  const out = [];
  if (!maze.floors.length) out.push('There is no floor.');
  if (!maze.starts.length) out.push('There is no start position.');
  if (!maze.endRegions.length) out.push('There is no goal region, so sessions only end on time-out or by the experimenter.');
  const used = new Set();
  for (const w of [...maze.walls, ...maze.floors]) { if (w.tex) used.add(w.tex.id); if (w.ceilTex) used.add(w.ceilTex.id); }
  const missing = Object.entries(maze.images).filter(([id, f]) => used.has(id) && lib.images.length && !lib.images.some((x) => x.toLowerCase() === f.toLowerCase()));
  if (missing.length) out.push(`Textures not in Library: ${missing.map(([, f]) => esc(f)).join(', ')} (MazeWeb also looks next to the maze file).`);
  return out;
}
const rgbHex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
const hexRgb = (h) => ({ r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255 });

// ------------------------------------------------------------------ open / save
function loadMaze(text, rel) {
  try { maze = parseMaze(text); } catch (e) { alert(e.message); return; }
  if (maze.format === 'legacy') {
    alert('This maze uses the older v1.2 format. MazeWeb will save it in the newer XML v2.0 format, which the desktop MazeWalker also opens. Lights and some legacy-only settings do not carry over, so it will be saved under a new name and the original is left untouched.');
    rel = rel ? rel.replace(/\.maz$/i, '_v2.maz') : rel;
  }
  $('savePath').value = rel || 'MazeTask/NewMaze.maz';
  sel = null; resetHistory(); renderSide(); fit();
}
function newMaze() {
  if (prevJSON !== saved && !confirm('Discard unsaved changes?')) return;
  maze = emptyMaze();
  maze.floors.push(makeFloor(0, 0, 20, 20));
  const s = { id: '1', label: '', x: 2, y: 0, z: 2, angle: 0, vertAngle: 0, randomAngle: false, randomVertAngle: false };
  maze.starts.push(s);
  for (const [a, b, c, d] of [[0, 0, 20, 0], [20, 0, 20, 20], [20, 20, 0, 20], [0, 20, 0, 0]]) maze.walls.push(makeWall(a, b, c, d));
  $('savePath').value = 'MazeTask/NewMaze.maz';
  sel = null; resetHistory(); renderSide(); fit();
}
async function save(overwrite = false) {
  const path = $('savePath').value.trim();
  if (!path) { alert('Enter a file name to save, e.g. MazeTask/MyMaze.maz'); $('savePath').focus(); return false; }
  const content = serializeMaze(maze);
  try {
    const res = await fetch('/api/save-maze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content, overwrite }) });
    const r = await res.json();
    if (r.exists) { if (confirm(`${path} already exists. Replace it?`)) return save(true); return false; }
    if (!r.ok) throw new Error(r.error);
    $('savePath').value = r.path;
    if (STATIC && !save.told) { save.told = true; alert('Online version: the maze was downloaded to this computer (Downloads folder). It stays in the Open list until this tab is closed.'); }
    saved = prevJSON = snapshot(); updateTitle();
    refreshOpenList();
    return r.path;
  } catch (e) {
    alert('Could not save on the server (' + e.message + '). Use Download instead.');
    return false;
  }
}
function download() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([serializeMaze(maze)], { type: 'text/plain' }));
  a.download = ($('savePath').value.split('/').pop() || 'maze.maz');
  a.click();
}
async function refreshOpenList() {
  try {
    const { mazes } = await (await fetch('/api/mazes?refresh=1')).json();
    $('openSel').innerHTML = '<option value="">Open maze…</option>' + mazes.map((m) => `<option>${esc(m)}</option>`).join('');
  } catch { /* offline */ }
}

// ------------------------------------------------------------------ 3D preview
let pr = null;
async function preview() {
  const box = $('preview');
  box.classList.remove('hidden');
  if (!pr) {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    box.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.02, 2000);
    pr = { renderer, camera, keys: new Set(), yaw: 0, pitch: 0, x: 0, z: 0, y: 0, running: false };
    addEventListener('keydown', (e) => { if (pr.running) { if (e.key === 'Escape') closePreview(); pr.keys.add(e.key.toLowerCase()); if (e.key.startsWith('Arrow')) e.preventDefault(); } });
    addEventListener('keyup', (e) => pr.keys.delete(e.key.toLowerCase()));
    let md = null;
    renderer.domElement.addEventListener('mousedown', (e) => (md = { x: e.clientX, y: e.clientY }));
    addEventListener('mouseup', () => (md = null));
    addEventListener('mousemove', (e) => { if (md && pr.running) { pr.yaw += (e.clientX - md.x) * 0.005; pr.pitch = Math.max(-1.2, Math.min(1.2, pr.pitch - (e.clientY - md.y) * 0.005)); md = { x: e.clientX, y: e.clientY }; } });
    $('closePrev').onclick = closePreview;
  }
  const { renderer, camera } = pr;
  const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  resize(); pr.resize = resize; addEventListener('resize', resize);
  camera.fov = num(maze.global.PerspectiveSettings?.fieldOfView, 45); camera.updateProjectionMatrix();
  const b = await buildScene(maze, $('savePath').value, { showEndRegions: true });
  const s = maze.starts[0] || { x: 0, z: 0, y: 0, angle: 0 };
  Object.assign(pr, { scene: b.scene, x: s.x, z: s.z, y: s.y || 0, yaw: (s.angle * Math.PI) / 180, pitch: 0, running: true, last: performance.now() });
  const speed = num(maze.global.Speed?.moveSpeed, 3), turn = (num(maze.global.Speed?.turnSpeed, 45) * Math.PI) / 180;
  const loop = (t) => {
    if (!pr.running) return;
    const dt = Math.min(0.1, (t - pr.last) / 1000); pr.last = t;
    const K = (a, b2) => pr.keys.has(a) || pr.keys.has(b2);
    pr.yaw += ((K('arrowright', 'd') ? 1 : 0) - (K('arrowleft', 'a') ? 1 : 0)) * turn * dt;
    const f = ((K('arrowup', 'w') ? 1 : 0) - (K('arrowdown', 's') ? 1 : 0)) * speed * dt;
    pr.x += Math.cos(pr.yaw) * f; pr.z += Math.sin(pr.yaw) * f;
    camera.position.set(pr.x, pr.y, pr.z);
    camera.lookAt(pr.x + Math.cos(pr.yaw), pr.y + Math.tan(pr.pitch), pr.z + Math.sin(pr.yaw));
    renderer.render(pr.scene, camera);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
function closePreview() { if (!pr) return; pr.running = false; removeEventListener('resize', pr.resize); $('preview').classList.add('hidden'); }

// ------------------------------------------------------------------ init
async function init() {
  try { lib = await (await fetch('/api/library')).json(); } catch { /* offline */ }
  try { catCount = new Set((await loadCatalog(lib.models)).map((m) => m.category)).size; } catch { /* picker falls back to names */ }
  await refreshOpenList();
  $('newBtn').onclick = newMaze;
  $('openSel').onchange = async (e) => {
    const rel = e.target.value; if (!rel) return;
    if (prevJSON !== saved && !confirm('Discard unsaved changes?')) { e.target.value = ''; return; }
    loadMaze(await (await fetch('/' + rel.split('/').map(encodeURIComponent).join('/'))).text(), rel);
    e.target.value = '';
  };
  $('openFile').onchange = async (e) => { const f = e.target.files[0]; if (f) loadMaze(await f.text(), 'MazeTask/' + f.name); e.target.value = ''; };
  $('saveBtn').onclick = () => save();
  $('dlBtn').onclick = download;
  $('undoBtn').onclick = doUndo; $('redoBtn').onclick = doRedo;
  $('previewBtn').onclick = preview;
  $('testBtn').onclick = async () => { const p = await save(); if (p) window.open('walker.html?maze=' + encodeURIComponent(p), '_blank'); };
  $('savePath').oninput = updateTitle;
  $('snap').onchange = draw;
  addEventListener('resize', resize);
  addEventListener('beforeunload', (e) => { if (prevJSON !== saved) { e.preventDefault(); e.returnValue = ''; } });
  const q = new URLSearchParams(location.search).get('maze');
  if (q) loadMaze(await (await fetch('/' + q.split('/').map(encodeURIComponent).join('/'))).text(), q);
  else { newMaze(); }
  resize(); fit();
}
init();
