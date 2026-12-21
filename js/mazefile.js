// MazeWeb — .maz file reader/writer.
// Reads MazeSuite "MazeFile version 2.0" (XML) and legacy "Maze File 1.2" (text).
// Writes XML 2.0 so files open in both MazeWeb and the desktop MazeWalker/MazeMaker.

export const num = (v, d = 0) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
};
const bool = (v, d = false) => (v == null ? d : String(v).trim().toLowerCase() === 'true');

export function emptyMaze() {
  return {
    format: 'xml',
    author: 'Anonymous',
    comments: '',
    global: {
      Avatar: { scale: '1', rotX: '0', rotY: '0', rotZ: '0' },
      General: {},
      Speed: { moveSpeed: '3', turnSpeed: '45' },
      AmbientLight: { r: '1', g: '1', b: '1', intensity: '0.6' },
      StartMessage: { enabled: 'False', message: '' },
      DefaultStartPosition: { id: '1' },
      Timeout: { enabled: 'False', message: '', timeoutValue: '0' },
      PointOptions: { exitThreshold: '0', messageText: '' },
      PerspectiveSettings: {
        avatarHeight: '0', cameraHeight: '15', cameraMode: 'First-Person', fieldOfView: '45',
        fixCameraX: 'False', fixedCameraX: '20', fixCameraZ: 'False', fixedCameraZ: '20',
        topDownOrientation: 'North', xRayRendering: 'False',
      },
    },
    globalOrder: ['Avatar', 'General', 'Speed', 'AmbientLight', 'StartMessage', 'DefaultStartPosition',
      'Timeout', 'PointOptions', 'PerspectiveSettings'],
    skyboxId: null,
    images: {}, models: {}, audio: {},
    walls: [], floors: [], staticModels: [], dynamicObjects: [],
    starts: [], endRegions: [], lights: [],
    rawActiveRegions: '',
    rawLights: '',
  };
}

// ---------------------------------------------------------------- settings helpers
export function settings(maze) {
  const g = maze.global;
  const ps = g.PerspectiveSettings || {};
  return {
    moveSpeed: num(g.Speed?.moveSpeed, 3),
    turnSpeed: num(g.Speed?.turnSpeed, 45),
    ambient: {
      r: num(g.AmbientLight?.r, 1), g: num(g.AmbientLight?.g, 1), b: num(g.AmbientLight?.b, 1),
      intensity: num(g.AmbientLight?.intensity, 0.6),
    },
    startMessage: bool(g.StartMessage?.enabled) ? (g.StartMessage?.message || '') : '',
    defaultStartId: g.DefaultStartPosition?.id ?? null,
    timeoutSec: bool(g.Timeout?.enabled) ? num(g.Timeout?.timeoutValue, 0) : 0,
    timeoutMessage: g.Timeout?.message || '',
    exitThreshold: num(g.PointOptions?.exitThreshold, 0),
    pointMessage: g.PointOptions?.messageText || '',
    fov: num(ps.fieldOfView, 45),
    cameraMode: ps.cameraMode || 'First-Person',
  };
}

// ---------------------------------------------------------------- parse entry
export function parseMaze(text) {
  const t = text.replace(/^﻿/, '').trimStart();
  if (t.startsWith('<')) return parseXml(t);
  if (/^Maze File/i.test(t)) return parseLegacy(t);
  throw new Error('Not a recognised .maz file (expected XML 2.0 or "Maze File 1.2").');
}

// ---------------------------------------------------------------- XML 2.0
function attrs(el) {
  const o = {};
  if (!el) return o;
  for (const a of el.attributes) o[a.name] = a.value;
  return o;
}
const kid = (el, name) => (el ? [...el.children].find((c) => c.tagName === name) : null);
const kids = (el, name) => (el ? [...el.children].filter((c) => c.tagName === name) : []);

function texRef(el) {
  if (!el) return null;
  const a = attrs(el);
  return { id: a.id, attrs: a };
}

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const err = doc.querySelector('parsererror');
  if (err) throw new Error('XML error in maze file: ' + err.textContent.slice(0, 200));
  const root = doc.documentElement;
  const m = emptyMaze();
  m.format = 'xml';
  m.version = root.getAttribute('version') || '2.0';
  const author = kid(kid(root, 'Info'), 'Author');
  if (author) { m.author = author.getAttribute('name') || ''; m.comments = author.getAttribute('comments') || ''; }

  const g = kid(root, 'Global');
  if (g) {
    m.global = {};
    m.globalOrder = [];
    m.globalExtra = [];
    for (const c of g.children) {
      m.global[c.tagName] = attrs(c);
      m.globalOrder.push(c.tagName);
      if (c.children.length) m.globalExtra.push(new XMLSerializer().serializeToString(c));
    }
    const sky = kid(g, 'Skybox') || kid(g, 'SkyBox');
    if (sky) m.skyboxId = sky.getAttribute('id');
  }
  for (const im of kids(kid(root, 'ImageLibrary'), 'Image')) m.images[im.getAttribute('id')] = (im.getAttribute('file') || '').trim();
  for (const md of kids(kid(root, 'ModelLibrary'), 'Model')) m.models[md.getAttribute('id')] = (md.getAttribute('file') || '').trim();
  for (const s of kids(kid(root, 'AudioLibrary'), 'Sound')) m.audio[s.getAttribute('id')] = (s.getAttribute('file') || '').trim();

  const items = kid(root, 'MazeItems');
  const pt = (el, ceiling) => {
    const a = attrs(el);
    const p = { x: num(a.x), y: num(a.y), z: num(a.z), u: num(a.texX), v: num(a.texY) };
    if (ceiling) { p.cu = num(a.texX_Ceiling); p.cv = num(a.texY_Ceiling); }
    return p;
  };
  const col = (el) => { const a = attrs(el); return { r: num(a.r, 1), g: num(a.g, 1), b: num(a.b, 1) }; };

  for (const w of kids(kid(items, 'Walls'), 'Wall')) {
    m.walls.push({
      id: w.getAttribute('id'), label: w.getAttribute('label') || '',
      pts: [1, 2, 3, 4].map((i) => pt(kid(w, 'MzPoint' + i))),
      tex: texRef(kid(w, 'Texture')),
      color: kid(w, 'Color') ? col(kid(w, 'Color')) : { r: 1, g: 1, b: 1 },
      visible: bool(kid(w, 'Appearance')?.getAttribute('visible'), true),
    });
  }
  for (const f of kids(kid(items, 'Floors'), 'Floor')) {
    const ap = attrs(kid(f, 'Appearance'));
    m.floors.push({
      id: f.getAttribute('id'), label: f.getAttribute('label') || '',
      pts: [1, 2, 3, 4].map((i) => pt(kid(f, 'MzPoint' + i), true)),
      tex: texRef(kid(f, 'FloorTexture')),
      ceilTex: texRef(kid(f, 'CeilingTexture')),
      color: kid(f, 'FloorColor') ? col(kid(f, 'FloorColor')) : { r: 1, g: 1, b: 1 },
      ceilColor: kid(f, 'CeilingColor') ? col(kid(f, 'CeilingColor')) : { r: 1, g: 1, b: 1 },
      hasCeiling: bool(ap.hasCeiling), ceilingHeight: num(ap.ceilingHeight, 2), visible: bool(ap.visible, true),
    });
  }
  const modelItem = (el) => {
    const p = attrs(kid(el, 'MzPoint'));
    const md = attrs(kid(el, 'Model'));
    const ph = attrs(kid(el, 'Physics'));
    return {
      id: el.getAttribute('id'), label: el.getAttribute('label') || '',
      x: num(p.x), y: num(p.y), z: num(p.z),
      modelId: md.id, scale: num(md.scale, 1), rotX: num(md.rotX), rotY: num(md.rotY), rotZ: num(md.rotZ),
      collision: bool(ph.collision, true), kinematic: bool(ph.kinematic), mass: num(ph.mass, 1),
    };
  };
  for (const s of kids(kid(items, 'StaticModels'), 'StaticModel')) m.staticModels.push(modelItem(s));
  for (const d of kids(kid(items, 'DynamicObjects'), 'DynamicObject')) {
    const o = modelItem(d);
    const p1 = kid(d, 'Phase1Highlight'), p2 = kid(d, 'Phase2Event');
    const a1 = attrs(p1), a2 = attrs(p2);
    const au1 = attrs(kid(p1, 'Audio')), au2 = attrs(kid(p2, 'Audio'));
    const ep = attrs(kid(p2, 'EndMzPoint')), em = attrs(kid(p2, 'EndModel'));
    o.p1 = {
      criteria: a1.criteria || 'None', radius: num(a1.radius), style: a1.highlightStyle || 'None',
      triggerTime: num(a1.triggerTime), pointThreshold: num(a1.pointThreshold), audioId: au1.id || null,
      audioLoop: bool(au1.loop),
    };
    o.p2 = {
      criteria: a2.criteria || 'None', radius: num(a2.radius), action: a2.triggerAction || 'None',
      triggerTime: num(a2.triggerTime), actionTime: num(a2.actionTime, 1), pointThreshold: num(a2.pointThreshold),
      pointsGranted: num(a2.pointsGranted), audioId: au2.id || null, audioLoop: bool(au2.loop),
      audioBehavior: au2.audioBehavior || '0',
      end: { x: num(ep.x), y: num(ep.y), z: num(ep.z) },
      endRot: { x: num(em.rotX), y: num(em.rotY), z: num(em.rotZ) }, endScale: num(em.endScale, 1),
    };
    m.dynamicObjects.push(o);
  }
  for (const s of kids(kid(items, 'StartPositions'), 'StartPosition')) {
    const p = attrs(kid(s, 'MzPoint')), v = attrs(kid(s, 'ViewAngle'));
    m.starts.push({
      id: s.getAttribute('id'), label: s.getAttribute('label') || '',
      x: num(p.x), y: num(p.y), z: num(p.z),
      angle: num(v.angle), vertAngle: num(v.vertAngle),
      randomAngle: bool(v.randomAngle), randomVertAngle: bool(v.randomVertAngle),
    });
  }
  for (const e of kids(kid(items, 'EndRegions'), 'EndRegion')) {
    const c = attrs(kid(e, 'MzCoord')), a = attrs(kid(e, 'Action'));
    m.endRegions.push({
      id: e.getAttribute('id'), label: e.getAttribute('label') || '',
      x1: Math.min(num(c.x1), num(c.x2)), x2: Math.max(num(c.x1), num(c.x2)),
      z1: Math.min(num(c.z1), num(c.z2)), z2: Math.max(num(c.z1), num(c.z2)),
      y1: num(c.y1, -1), y2: num(c.y2, 1),
      returnValue: num(a.returnValue), pointThreshold: num(a.pointThreshold), message: a.successMessage || '',
    });
  }
  const lights = kid(items, 'Lights');
  if (lights) {
    m.rawLights = lights.children.length ? new XMLSerializer().serializeToString(lights) : '';
    for (const l of lights.children) {
      const p = attrs(kid(l, 'MzPoint'));
      const d = attrs(kid(l, 'Diffuse') || kid(l, 'DiffuseColor') || kid(l, 'Color'));
      m.lights.push({
        id: l.getAttribute('id'), x: num(p.x), y: num(p.y, 1), z: num(p.z),
        color: { r: num(d.r, 1), g: num(d.g, 1), b: num(d.b, 1) }, intensity: num(d.intensity, 0.5),
      });
    }
  }
  const ar = kid(items, 'ActiveRegions');
  if (ar && ar.children.length) m.rawActiveRegions = new XMLSerializer().serializeToString(ar);
  return m;
}

// ---------------------------------------------------------------- legacy 1.2 text
// Layout: library blocks "-1 -1" (images), "-10 -1" (models), "-11 -1" (audio), each a list of
// "\tid\tfile" ending in "\t-1"; then records "type <lineCount> [id]" followed by that many lines.
function parseLegacy(text) {
  const lines = text.split(/\r?\n/);
  const m = emptyMaze();
  m.format = 'legacy';
  m.version = '1.2';
  const toks = (s) => s.trim().split(/\s+/).filter(Boolean);
  let i = 1;
  const readList = (target) => {
    while (i < lines.length) {
      const raw = lines[i++];
      const s = raw.trim();
      if (s === '-1') break;
      if (!s) continue;
      const mm = raw.match(/^\s*(\d+)\s+(.*)$/);
      if (mm) target[mm[1]] = mm[2].trim();
    }
  };
  while (i < lines.length) {
    const s = lines[i].trim();
    if (!s) { i++; continue; }
    const h = toks(s);
    const type = parseInt(h[0], 10);
    const count = parseInt(h[1], 10);
    const id = h[2];
    i++;
    if (count === -1) {
      if (type === -1) readList(m.images);
      else if (type === -10) readList(m.models);
      else if (type === -11) readList(m.audio);
      else readList({});
      continue;
    }
    const n = Number.isFinite(count) ? count : 0;
    const body = lines.slice(i, i + n);
    i += n;
    const L = body.map(toks).map((a) => a.map(Number));
    try {
      if (type === 0 && L.length >= 5) {
        const [texId, r, g, b] = L[0];
        const pts = [1, 2, 3, 4].map((k) => ({ u: L[k][0], v: L[k][1], x: L[k][2], y: L[k][3], z: L[k][4] }));
        const ys = pts.map((p) => p.y);
        const flat = Math.max(...ys) - Math.min(...ys) < 1e-6;
        const tex = texId > 0 ? { id: String(texId), attrs: { id: String(texId) } } : null;
        const color = { r: Number.isFinite(r) ? r : 1, g: Number.isFinite(g) ? g : 1, b: Number.isFinite(b) ? b : 1 };
        if (flat) m.floors.push({ id, label: '', pts: pts.map((p) => ({ ...p, cu: p.u, cv: p.v })), tex, ceilTex: null, color, ceilColor: color, hasCeiling: false, ceilingHeight: 2, visible: true });
        else m.walls.push({ id, label: '', pts, tex, color, visible: true });
      } else if ((type === 10 || type === 11) && L.length >= 2) {
        const [modelId, x, y, z] = L[0];
        const [scale, rx, ry, rz] = L[1];
        const o = { id, label: '', x, y, z, modelId: String(modelId), scale: scale || 1, rotX: rx || 0, rotY: ry || 0, rotZ: rz || 0, collision: true, kinematic: true, mass: 1 };
        m.staticModels.push(o);
      } else if (type === -2 && L.length >= 1) {
        const [x, y, z, angle] = L[0];
        m.starts.push({ id, label: '', x, y, z, angle: angle || 0, vertAngle: 0, randomAngle: false, randomVertAngle: false });
      } else if (type === -3 && L.length >= 1) {
        const [x1, x2, z1, z2] = L[0];
        const act = L[1] || [];
        m.endRegions.push({ id, label: '', x1: Math.min(x1, x2), x2: Math.max(x1, x2), z1: Math.min(z1, z2), z2: Math.max(z1, z2), y1: -1, y2: 1, returnValue: act[1] || 0, pointThreshold: 0, message: '' });
      } else if (type === -9 && L.length >= 2) {
        const [x, y, z] = L[0];
        const [r, g, b, intensity] = L[1];
        m.lights.push({ id, x, y, z, color: { r, g, b }, intensity: intensity ?? 0.5 });
      } else if (type === -5) m.author = (body[0] || '').trim();
      else if (type === -6) m.comments = (body[0] || '').trim();
      else if (type === -8 && L[0]) {
        // legacy speeds are per millisecond: units/ms and degrees/ms
        m.global.Speed = { moveSpeed: String(+(L[0][0] * 1000).toFixed(3)), turnSpeed: String(+(L[0][1] * 1000).toFixed(3)) };
      } else if (type === -20 && L[0]) {
        const [r, g, b, inten] = L[0];
        m.global.AmbientLight = { r: String(r), g: String(g), b: String(b), intensity: String(Math.max(inten ?? 0.6, 0.35)) };
      } else if (type === -22 && L[0] && L[0][0] > 0) m.skyboxId = String(L[0][0]);
    } catch (e) {
      console.warn('Skipped legacy record', type, id, e);
    }
  }
  if (m.starts[0]) m.global.DefaultStartPosition = { id: m.starts[0].id };
  return m;
}

// ---------------------------------------------------------------- write XML 2.0
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (n) => (Number.isFinite(+n) ? String(+(+n).toFixed(10)) : '0');
const B = (b) => (b ? 'True' : 'False');
const at = (o) => Object.entries(o).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

export function serializeMaze(m) {
  const o = [];
  o.push('<?xml version="1.0" encoding="UTF-8"?>');
  o.push('<MazeFile version="2.0" url="http://www.mazesuite.com">');
  o.push('  <Info>');
  o.push(`    <Author name="${esc(m.author)}" comments="${esc(m.comments)}" />`);
  o.push('  </Info>');
  o.push('  <Global>');
  const order = m.globalOrder?.length ? m.globalOrder : Object.keys(m.global);
  for (const k of order) {
    const extra = (m.globalExtra || []).find((x) => x.startsWith('<' + k + ' ') || x.startsWith('<' + k + '>'));
    if (extra) o.push('    ' + extra);
    else o.push(`    <${k}${at(m.global[k] || {})} />`);
  }
  o.push('  </Global>');
  const lib = (tag, item, obj, extra = () => '') => {
    const ids = Object.keys(obj);
    if (!ids.length) { o.push(`  <${tag} />`); return; }
    o.push(`  <${tag}>`);
    for (const id of ids) o.push(`    <${item} id="${esc(id)}" file="${esc(obj[id])}"${extra(id)} />`);
    o.push(`  </${tag}>`);
  };
  lib('ImageLibrary', 'Image', m.images);
  lib('ModelLibrary', 'Model', m.models);
  lib('AudioLibrary', 'Sound', m.audio);
  o.push('  <MazeItems>');

  const section = (tag, arr, fn) => {
    if (!arr.length) { o.push(`    <${tag} />`); return; }
    o.push(`    <${tag}>`);
    arr.forEach(fn);
    o.push(`    </${tag}>`);
  };
  const tex = (tag, t) => {
    if (!t || !t.id) return;
    const a = { aspectRatio: '1', flip: 'False', mode: 'Tile', rotation: '0', tileSize: '1', ...(t.attrs || {}), id: t.id };
    if (tag !== 'Texture') delete a.flip;
    const { id, ...rest } = a;
    o.push(`        <${tag} id="${esc(id)}"${at(rest)} />`);
  };
  section('Walls', m.walls, (w) => {
    o.push(`      <Wall label="${esc(w.label)}" id="${esc(w.id)}">`);
    w.pts.forEach((p, i) => o.push(`        <MzPoint${i + 1} x="${f(p.x)}" y="${f(p.y)}" z="${f(p.z)}" texX="${f(p.u)}" texY="${f(p.v)}" />`));
    tex('Texture', w.tex);
    o.push(`        <Color r="${f(w.color.r)}" g="${f(w.color.g)}" b="${f(w.color.b)}" />`);
    o.push(`        <Appearance visible="${B(w.visible)}" />`);
    o.push('      </Wall>');
  });
  section('Floors', m.floors, (fl) => {
    o.push(`      <Floor label="${esc(fl.label)}" id="${esc(fl.id)}">`);
    fl.pts.forEach((p, i) => o.push(`        <MzPoint${i + 1} x="${f(p.x)}" y="${f(p.y)}" z="${f(p.z)}" texX="${f(p.u)}" texY="${f(p.v)}" texX_Ceiling="${f(p.cu ?? p.u)}" texY_Ceiling="${f(p.cv ?? p.v)}" />`));
    o.push(`        <FloorColor r="${f(fl.color.r)}" g="${f(fl.color.g)}" b="${f(fl.color.b)}" />`);
    tex('FloorTexture', fl.tex);
    o.push(`        <CeilingColor r="${f(fl.ceilColor.r)}" g="${f(fl.ceilColor.g)}" b="${f(fl.ceilColor.b)}" />`);
    tex('CeilingTexture', fl.ceilTex);
    o.push(`        <Appearance hasCeiling="${B(fl.hasCeiling)}" ceilingHeight="${f(fl.ceilingHeight)}" visible="${B(fl.visible)}" />`);
    o.push('      </Floor>');
  });
  const modelBody = (s) => {
    o.push(`        <MzPoint x="${f(s.x)}" y="${f(s.y)}" z="${f(s.z)}" />`);
    o.push(`        <Model id="${esc(s.modelId)}" scale="${f(s.scale)}" rotX="${f(s.rotX)}" rotY="${f(s.rotY)}" rotZ="${f(s.rotZ)}" />`);
    o.push(`        <Physics collision="${B(s.collision)}" kinematic="${B(s.kinematic)}" mass="${f(s.mass)}" />`);
  };
  section('StaticModels', m.staticModels, (s) => {
    o.push(`      <StaticModel label="${esc(s.label)}" id="${esc(s.id)}">`);
    modelBody(s);
    o.push('      </StaticModel>');
  });
  section('DynamicObjects', m.dynamicObjects, (d) => {
    o.push(`      <DynamicObject label="${esc(d.label)}" id="${esc(d.id)}">`);
    modelBody(d);
    const p1 = d.p1, p2 = d.p2;
    o.push(`        <Phase1Highlight criteria="${esc(p1.criteria)}" radius="${f(p1.radius)}" highlightStyle="${esc(p1.style)}" triggerTime="${f(p1.triggerTime)}" pointThreshold="${f(p1.pointThreshold)}">`);
    o.push(p1.audioId ? `          <Audio id="${esc(p1.audioId)}" loop="${B(p1.audioLoop)}" />` : '          <Audio />');
    o.push('        </Phase1Highlight>');
    o.push(`        <Phase2Event criteria="${esc(p2.criteria)}" radius="${f(p2.radius)}" triggerAction="${esc(p2.action)}" triggerTime="${f(p2.triggerTime)}" actionTime="${f(p2.actionTime)}" pointThreshold="${f(p2.pointThreshold)}" pointsGranted="${f(p2.pointsGranted)}">`);
    o.push(p2.audioId ? `          <Audio id="${esc(p2.audioId)}" loop="${B(p2.audioLoop)}" audioBehavior="${esc(p2.audioBehavior || '0')}" />` : '          <Audio />');
    o.push(`          <EndMzPoint x="${f(p2.end.x)}" y="${f(p2.end.y)}" z="${f(p2.end.z)}" />`);
    o.push(`          <EndModel rotX="${f(p2.endRot.x)}" rotY="${f(p2.endRot.y)}" rotZ="${f(p2.endRot.z)}" endScale="${f(p2.endScale)}" />`);
    o.push('        </Phase2Event>');
    o.push('      </DynamicObject>');
  });
  section('StartPositions', m.starts, (s) => {
    o.push(`      <StartPosition label="${esc(s.label)}" id="${esc(s.id)}">`);
    o.push(`        <MzPoint x="${f(s.x)}" y="${f(s.y)}" z="${f(s.z)}" />`);
    o.push(`        <ViewAngle angle="${f(s.angle)}" vertAngle="${f(s.vertAngle)}" randomAngle="${B(s.randomAngle)}" randomVertAngle="${B(s.randomVertAngle)}" />`);
    o.push('      </StartPosition>');
  });
  section('EndRegions', m.endRegions, (e) => {
    o.push(`      <EndRegion label="${esc(e.label)}" id="${esc(e.id)}">`);
    o.push(`        <MzCoord x1="${f(e.x1)}" x2="${f(e.x2)}" z1="${f(e.z1)}" z2="${f(e.z2)}" y1="${f(e.y1)}" y2="${f(e.y2)}" />`);
    o.push(`        <Action returnValue="${f(e.returnValue)}" pointThreshold="${f(e.pointThreshold)}" successMessage="${esc(e.message)}" />`);
    o.push('      </EndRegion>');
  });
  o.push(m.rawLights ? '    ' + m.rawLights : '    <Lights />');
  o.push(m.rawActiveRegions ? '    ' + m.rawActiveRegions : '    <ActiveRegions />');
  o.push('  </MazeItems>');
  o.push('</MazeFile>');
  return o.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- geometry helpers
export function isWallBlocking(w, eyeY = 0) {
  if (w.visible === false) return false;
  const ys = w.pts.map((p) => p.y);
  return Math.min(...ys) <= eyeY + 0.05 && Math.max(...ys) >= eyeY - 0.9;
}

/** 2-D footprint of a wall on the floor plan: the longest horizontal edge. */
export function wallSegment(w) {
  const p = w.pts;
  let best = null, bestLen = -1;
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      const d = Math.hypot(p[i].x - p[j].x, p[i].z - p[j].z);
      if (d > bestLen) { bestLen = d; best = [p[i], p[j]]; }
    }
  }
  return { x1: best[0].x, z1: best[0].z, x2: best[1].x, z2: best[1].z };
}

export function mazeBounds(m) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (x, z) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); };
  for (const w of [...m.walls, ...m.floors]) for (const p of w.pts) add(p.x, p.z);
  for (const s of [...m.starts, ...m.staticModels, ...m.dynamicObjects]) add(s.x, s.z);
  for (const e of m.endRegions) { add(e.x1, e.z1); add(e.x2, e.z2); }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 20, minZ: 0, maxZ: 20 };
  return { minX, maxX, minZ, maxZ };
}

export function nextId(arr) {
  let n = 0;
  for (const a of arr) n = Math.max(n, parseInt(a.id, 10) || 0);
  return String(n + 1);
}
