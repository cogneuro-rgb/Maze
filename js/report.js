// MazeWeb — shared log parsing, MazeAnalyzer-equivalent measures, map drawing and PDF reports.
// Used by both the Walker (report after a block of trials) and the Analyzer (any logs,
// including logs recorded with the desktop MazeWalker).
import { wallSegment, mazeBounds } from './mazefile.js';

export const COLORS = ['#2563c9', '#d1495b', '#2a9d8f', '#e09f3e', '#7b4fc9', '#3d405b', '#c2185b', '#00838f', '#6d8a1e', '#8d5524'];

// ------------------------------------------------------------------ log parsing
export function parseLog(text, file) {
  const lines = text.split(/\r?\n/);
  const s = { file, samples: [], events: [], mazePath: '', date: '', walker: '', outcome: 'incomplete', returnValue: '', pauses: 0 };
  let inData = false;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const t = raw.split('\t');
    if (!inData) {
      if (t[0] === 'Maze' && t[1] === ':') s.mazePath = t.slice(2).join('\t').trim();
      else if (t[0] === 'Time' && t[1] === ':') s.date = t.slice(2).join('\t').trim();
      else if (t[0] === 'Walker' && t[1] === ':') s.walker = t.slice(2).join('\t').trim();
      else if (t[1] === 'Loading' && !s.mazePath) s.mazePath = t.slice(2).join('\t').trim();
      else if (t[0].startsWith('Time(ms)')) inData = true;
      continue;
    }
    if (t[0] === '-1') {
      const msg = t.slice(1).join(' ');
      const m = msg.match(/completed.*Return Value\s*(-?\d+)/i);
      if (m) { s.outcome = 'completed'; s.returnValue = +m[1]; } else if (/timed out/i.test(msg)) s.outcome = 'timeout';
      else if (/experimenter|abort/i.test(msg)) s.outcome = 'aborted';
      continue;
    }
    if (t[2] === 'Event') {
      const e = { t: +t[0], mt: +t[1], c1: +t[3], c2: +t[4], c3: +t[5], text: t.slice(6).join(' ') };
      s.events.push(e);
      if (e.c1 === 9 && e.c2 === 900) s.pauses++;
      continue;
    }
    if (t.length >= 8) {
      const v = t.slice(0, 8).map(Number);
      if (v.every(Number.isFinite)) s.samples.push(v); // [t, mazeTime, x, z, y, viewX, viewZ, viewY]
    }
  }
  computeMetrics(s);
  return s;
}

/**
 * Whole-path measures. PathTime, PathLength, PathLengthXZ and AvgVelocity follow MazeAnalyzer's
 * "Analyze" tool (MazeSuite manual §9e): PathLength is the 3-D distance travelled, PathLengthXZ the
 * distance on the floor plane, AvgVelocity = PathLength / PathTime.
 */
export function computeMetrics(s) {
  const S = s.samples;
  const base = s.file.replace(/\.txt$/i, '');
  const m = base.match(/^(.*?)_(\d+)(\(\d+\))?$/);
  s.participant = m ? m[1] : base;
  s.session = m ? +m[2] : '';
  s.mazeName = (s.mazePath.split(/[\\/]/).pop() || '').trim();
  let len3 = 0, lenXZ = 0, idle = 0, moving = 0, turn = 0;
  for (let i = 1; i < S.length; i++) {
    const a = S[i - 1], b = S[i];
    const dt = Math.max(0, b[1] - a[1]) / 1000;
    const dx = b[2] - a[2], dz = b[3] - a[3], dy = b[4] - a[4];
    const dxz = Math.hypot(dx, dz);
    const h1 = Math.atan2(a[6] - a[3], a[5] - a[2]), h2 = Math.atan2(b[6] - b[3], b[5] - b[2]);
    let dh = Math.abs(h2 - h1);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    len3 += Math.hypot(dx, dy, dz);
    lenXZ += dxz;
    turn += dh;
    if (dxz < 1e-4 && dh < 1e-4) idle += dt; else if (dxz >= 1e-4) moving += dt;
  }
  const first = S[0], last = S[S.length - 1];
  s.pathTime = first && last ? (last[1] - first[1]) / 1000 : 0;
  const rvEv = s.events.find((e) => e.c2 === 100 && e.c1 === 3);
  s.mazeTime = rvEv ? rvEv.mt / 1000 : s.pathTime;
  s.pathLength = len3;
  s.pathLengthXZ = lenXZ;
  s.avgVelocity = s.pathTime > 0 ? len3 / s.pathTime : 0;
  s.idleTime = idle;
  s.movingTime = moving;
  s.meanSpeed = moving > 0 ? lenXZ / moving : 0;
  s.turning = (turn * 180) / Math.PI;
  s.collected = s.events.filter((e) => e.c2 === 202).length;
  s.start = first ? { x: first[2], z: first[3] } : null;
  s.end = last ? { x: last[2], z: last[3] } : null;
  return s;
}

/** Per-region measures, as MazeAnalyzer reports them: Time, PathLength, AvgVelocity, TimesEntered. */
export function regionMetrics(s, region) {
  const S = s.samples;
  const inside = (p) => p[2] >= region.x1 && p[2] <= region.x2 && p[3] >= region.z1 && p[3] <= region.z2;
  let time = 0, path = 0, entered = 0, was = false;
  for (let i = 0; i < S.length; i++) {
    const now = inside(S[i]);
    if (now && !was) entered++;
    if (i > 0 && inside(S[i - 1])) {
      time += Math.max(0, S[i][1] - S[i - 1][1]) / 1000;
      path += Math.hypot(S[i][2] - S[i - 1][2], S[i][4] - S[i - 1][4], S[i][3] - S[i - 1][3]);
    }
    was = now;
  }
  const firstIn = S.find(inside);
  return { time, path, velocity: time > 0 ? path / time : 0, entered, firstEntry: firstIn ? firstIn[1] / 1000 : null };
}

/** Goal-related measures, using the maze's end regions. */
export function goalMetrics(s, maze) {
  s.goalDirect = ''; s.efficiency = ''; s.finalToGoal = ''; s.goal = null;
  if (!maze || !maze.endRegions.length || !s.start || !s.end) return;
  const near = (p) => Math.min(...maze.endRegions.map((e) => {
    const cx = Math.max(e.x1, Math.min(p.x, e.x2)), cz = Math.max(e.z1, Math.min(p.z, e.z2));
    return Math.hypot(p.x - cx, p.z - cz);
  }));
  s.goalDirect = near(s.start);
  s.finalToGoal = near(s.end);
  s.efficiency = s.pathLengthXZ > 0 ? Math.min(1, s.goalDirect / s.pathLengthXZ) : '';
  s.goal = regionMetrics(s, maze.endRegions[0]);
  s.regions = maze.endRegions.map((e) => ({ id: e.id, label: e.label, ...regionMetrics(s, e) }));
}

// ------------------------------------------------------------------ map drawing
/**
 * Draw the maze plan and paths. x runs right, z runs down (same as MazeMaker's plan view).
 * paths: [{ samples, color, events }]. opts: { tCut, heat, events, pad, bottomPad, labels }.
 */
export function drawMap(ctx, W, H, maze, paths, opts = {}) {
  const tCut = opts.tCut ?? Infinity;
  ctx.clearRect(0, 0, W, H);
  if (opts.background) { ctx.fillStyle = opts.background; ctx.fillRect(0, 0, W, H); }
  const b = maze ? mazeBounds(maze) : { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const p of paths) for (const q of p.samples) {
    b.minX = Math.min(b.minX, q[2]); b.maxX = Math.max(b.maxX, q[2]); b.minZ = Math.min(b.minZ, q[3]); b.maxZ = Math.max(b.maxZ, q[3]);
  }
  if (!Number.isFinite(b.minX)) return null;
  const pad = opts.pad ?? 30, w = W - 2 * pad, h = H - 2 * pad - (opts.bottomPad ?? 0);
  const k = Math.min(w / Math.max(1e-6, b.maxX - b.minX), h / Math.max(1e-6, b.maxZ - b.minZ));
  const ox = pad + (w - (b.maxX - b.minX) * k) / 2, oz = pad + (h - (b.maxZ - b.minZ) * k) / 2;
  const X = (x) => ox + (x - b.minX) * k, Z = (z) => oz + (z - b.minZ) * k;
  const lw = opts.lineScale ?? 1;

  if (maze) {
    ctx.fillStyle = '#f1f3f6';
    for (const f of maze.floors) {
      ctx.beginPath(); f.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Z(p.z)) : ctx.moveTo(X(p.x), Z(p.z)))); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = 'rgba(31,138,76,.18)'; ctx.strokeStyle = '#1f8a4c'; ctx.lineWidth = 1.5 * lw;
    for (const e of maze.endRegions) { ctx.fillRect(X(e.x1), Z(e.z1), (e.x2 - e.x1) * k, (e.z2 - e.z1) * k); ctx.strokeRect(X(e.x1), Z(e.z1), (e.x2 - e.x1) * k, (e.z2 - e.z1) * k); }
    ctx.strokeStyle = '#3a4252'; ctx.lineWidth = 2.5 * lw; ctx.lineCap = 'round';
    for (const wl of maze.walls) {
      if (wl.visible === false) continue;
      const s = wallSegment(wl);
      ctx.beginPath(); ctx.moveTo(X(s.x1), Z(s.z1)); ctx.lineTo(X(s.x2), Z(s.z2)); ctx.stroke();
    }
    for (const o of maze.staticModels) { ctx.fillStyle = '#9aa3b2'; ctx.beginPath(); ctx.arc(X(o.x), Z(o.z), 4 * lw, 0, 7); ctx.fill(); }
    for (const o of maze.dynamicObjects) { ctx.fillStyle = '#e09f3e'; ctx.beginPath(); ctx.arc(X(o.x), Z(o.z), 5 * lw, 0, 7); ctx.fill(); }
    for (const s of maze.starts) { ctx.fillStyle = '#2563c9'; ctx.beginPath(); ctx.arc(X(s.x), Z(s.z), 5 * lw, 0, 7); ctx.fill(); }
  }

  if (opts.heat && paths.length) {
    const cell = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 80;
    const grid = new Map(); let mx = 0;
    for (const p of paths) for (let i = 1; i < p.samples.length; i++) {
      const q = p.samples[i]; if (q[1] > tCut) break;
      const key = Math.floor((q[2] - b.minX) / cell) + ',' + Math.floor((q[3] - b.minZ) / cell);
      const v = (grid.get(key) || 0) + (q[1] - p.samples[i - 1][1]);
      grid.set(key, v); mx = Math.max(mx, v);
    }
    for (const [key, v] of grid) {
      const [i, j] = key.split(',').map(Number);
      ctx.fillStyle = `rgba(209,73,91,${(0.15 + 0.75 * Math.sqrt(v / mx)).toFixed(3)})`;
      ctx.fillRect(X(b.minX + i * cell), Z(b.minZ + j * cell), cell * k + 0.5, cell * k + 0.5);
    }
  }

  for (const p of paths) {
    const S = p.samples;
    if (!S.length) continue;
    if (!opts.heat) {
      ctx.strokeStyle = p.color; ctx.lineWidth = 2 * lw; ctx.globalAlpha = 0.9; ctx.lineJoin = 'round';
      ctx.beginPath();
      let n = 0;
      for (const q of S) { if (q[1] > tCut) break; n++ ? ctx.lineTo(X(q[2]), Z(q[3])) : ctx.moveTo(X(q[2]), Z(q[3])); }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (opts.events !== false) {
      for (const e of p.events || []) {
        if (e.c2 !== 202 || e.mt > tCut) continue;
        const q = S.find((r) => r[1] >= e.mt) || S.at(-1);
        const r = 7 * lw;
        ctx.fillStyle = p.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * lw;
        ctx.beginPath(); ctx.moveTo(X(q[2]), Z(q[3]) - r); ctx.lineTo(X(q[2]) + r * 0.85, Z(q[3])); ctx.lineTo(X(q[2]), Z(q[3]) + r); ctx.lineTo(X(q[2]) - r * 0.85, Z(q[3])); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    let cur = S[0];
    for (const q of S) { if (q[1] > tCut) break; cur = q; }
    if (opts.endMarkers) {
      // start ring, end square
      ctx.strokeStyle = p.color; ctx.lineWidth = 2.5 * lw;
      ctx.beginPath(); ctx.arc(X(S[0][2]), Z(S[0][3]), 7 * lw, 0, 7); ctx.stroke();
      ctx.fillStyle = p.color; const e = S.at(-1); ctx.fillRect(X(e[2]) - 5 * lw, Z(e[3]) - 5 * lw, 10 * lw, 10 * lw);
    } else {
      const hx = cur[5] - cur[2], hz = cur[6] - cur[3], hl = Math.hypot(hx, hz) || 1;
      ctx.fillStyle = p.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * lw;
      ctx.beginPath(); ctx.arc(X(cur[2]), Z(cur[3]), 6 * lw, 0, 7); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = p.color; ctx.lineWidth = 2.5 * lw;
      ctx.beginPath(); ctx.moveTo(X(cur[2]), Z(cur[3])); ctx.lineTo(X(cur[2]) + (hx / hl) * 16 * lw, Z(cur[3]) + (hz / hl) * 16 * lw); ctx.stroke();
    }
  }
  return { X, Z, k };
}

function mapImage(maze, paths, size = 900) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  drawMap(ctx, size, size, maze, paths, { pad: 24, background: '#ffffff', endMarkers: true, lineScale: size / 600 });
  return c.toDataURL('image/jpeg', 0.9);
}

// ------------------------------------------------------------------ PDF report
const f2 = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '-');
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/**
 * Build a PDF report for one participant's trials (any number; usually 3).
 * sessions: parsed logs (parseLog + goalMetrics). Returns a Blob.
 */
export function buildPdf(sessions, maze, meta = {}) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 14;
  const pid = meta.participant || sessions[0]?.participant || '';
  const mazeName = meta.mazeName || sessions[0]?.mazeName || '';
  let page = 1;

  const header = (title) => {
    doc.setFillColor(29, 36, 51); doc.rect(0, 0, W, 18, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text(title, M, 11.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`Participant: ${pid}`, W - M, 11.5, { align: 'right' });
    doc.setTextColor(29, 36, 51);
  };
  const footer = () => {
    doc.setFontSize(7.5); doc.setTextColor(110);
    doc.text(`MazeWeb report - generated ${new Date().toLocaleString()} - page ${page}`, M, 290);
    doc.setTextColor(29, 36, 51);
  };
  const table = (x, y, cols, rows, widths) => {
    doc.setFontSize(8); doc.setFont('helvetica', 'bold');
    doc.setFillColor(238, 241, 246); doc.rect(x, y - 4, widths.reduce((a, b) => a + b, 0), 6, 'F');
    let cx = x;
    cols.forEach((c, i) => { doc.text(c, cx + (i ? widths[i] - 1.5 : 1.5), y, { align: i ? 'right' : 'left' }); cx += widths[i]; });
    doc.setFont('helvetica', 'normal');
    rows.forEach((r, ri) => {
      const yy = y + 6 * (ri + 1);
      if (r.color) { doc.setFillColor(...hexRgb(r.color)); doc.rect(x + 1, yy - 2.8, 2.2, 2.2, 'F'); }
      let cx2 = x;
      r.cells.forEach((c, i) => { doc.text(String(c), cx2 + (i ? widths[i] - 1.5 : (r.color ? 4.5 : 1.5)), yy, { align: i ? 'right' : 'left' }); cx2 += widths[i]; });
      doc.setDrawColor(225); doc.line(x, yy + 2, x + widths.reduce((a, b) => a + b, 0), yy + 2);
    });
    return y + 6 * (rows.length + 1);
  };
  const bars = (x, y, w, h, title, values, unit) => {
    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.text(title, x, y);
    doc.setFont('helvetica', 'normal');
    const top = y + 4, maxV = Math.max(1e-9, ...values.map((v) => v.value));
    const bw = Math.min(18, (w - 6) / values.length - 4);
    doc.setDrawColor(200); doc.line(x, top + h, x + w, top + h);
    values.forEach((v, i) => {
      const bh = (v.value / maxV) * (h - 6), bx = x + 4 + i * (bw + 4);
      doc.setFillColor(...hexRgb(v.color)); doc.rect(bx, top + h - bh, bw, bh, 'F');
      doc.setFontSize(7.5); doc.text(f2(v.value, 1), bx + bw / 2, top + h - bh - 1.2, { align: 'center' });
      doc.text(v.label, bx + bw / 2, top + h + 4, { align: 'center' });
    });
    doc.setFontSize(7); doc.setTextColor(110); doc.text(unit, x + w, y, { align: 'right' }); doc.setTextColor(29, 36, 51);
  };

  // ---------- page 1: summary
  header('Maze navigation report');
  doc.setFontSize(9.5);
  const info = [
    ['Participant', pid], ['Maze', mazeName], ['Trials', String(sessions.length)],
    ['Recorded', sessions[0]?.date || '-'], ['Log files', sessions.map((s) => s.file).join(', ')],
  ];
  let y = 27;
  for (const [k, v] of info) {
    doc.setFont('helvetica', 'bold'); doc.text(k, M, y);
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(v || '-', W - M - 45);
    doc.text(lines, M + 30, y); y += 5 * lines.length;
  }
  y += 3;
  const lab = (s, i) => meta.trialLabels?.[i] || `Trial ${s.session || i + 1}`;
  const rows = sessions.map((s, i) => ({
    color: COLORS[i % COLORS.length],
    cells: [lab(s, i), s.outcome, f2(s.pathTime), f2(s.pathLength), f2(s.pathLengthXZ), f2(s.avgVelocity, 3),
      s.goal ? f2(s.goal.time) : '-', s.goal ? s.goal.entered : '-', s.collected, s.efficiency === '' ? '-' : f2(s.efficiency, 3)],
  }));
  y = table(M, y + 2, ['Trial', 'Outcome', 'PathTime s', 'PathLength', 'PathLengthXZ', 'AvgVelocity', 'Goal time s', 'Goal entries', 'Objects', 'Efficiency'],
    rows, [18, 19, 18, 19, 22, 19, 18, 18, 15, 16]);
  if (sessions.length > 1) {
    const mean = (k) => sessions.reduce((a, s) => a + (s[k] || 0), 0) / sessions.length;
    doc.setFontSize(8); doc.setFont('helvetica', 'bold');
    doc.text(`Mean of ${sessions.length} trials: PathTime ${f2(mean('pathTime'))} s, PathLength ${f2(mean('pathLength'))}, PathLengthXZ ${f2(mean('pathLengthXZ'))}, AvgVelocity ${f2(mean('avgVelocity'), 3)}`, M, y + 1);
    doc.setFont('helvetica', 'normal');
    const a = sessions[0], z = sessions.at(-1);
    if (a.pathLengthXZ > 0) {
      const ch = ((z.pathLengthXZ - a.pathLengthXZ) / a.pathLengthXZ) * 100, ct = a.pathTime > 0 ? ((z.pathTime - a.pathTime) / a.pathTime) * 100 : 0;
      doc.text(`Change from first to last trial: path length ${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%, time ${ct >= 0 ? '+' : ''}${ct.toFixed(1)}%.`, M, y + 6);
    }
    y += 10;
  }
  y += 4;
  const values = (k) => sessions.map((s, i) => ({ value: s[k] || 0, color: COLORS[i % COLORS.length], label: `T${s.session || i + 1}` }));
  bars(M, y, 85, 38, 'Distance travelled (PathLengthXZ)', values('pathLengthXZ'), 'maze units');
  bars(M + 97, y, 85, 38, 'Time to finish (PathTime)', values('pathTime'), 'seconds');
  y += 52;
  doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.text('All trials overlaid', M, y);
  doc.setFont('helvetica', 'normal');
  const imgSize = Math.min(W - 2 * M, 282 - y - 18);
  const paths = sessions.map((s, i) => ({ samples: s.samples, events: s.events, color: COLORS[i % COLORS.length] }));
  doc.addImage(mapImage(maze, paths), 'JPEG', (W - imgSize) / 2, y + 2, imgSize, imgSize);
  doc.setFontSize(7.5); doc.setTextColor(90);
  doc.text('Ring = where the trial started, square = where it ended, diamond = object collected, green box = goal area.', M, y + imgSize + 6);
  doc.setTextColor(29, 36, 51);
  footer();

  // ---------- one page per trial
  sessions.forEach((s, i) => {
    doc.addPage(); page++;
    header(`${lab(s, i)} - ${s.outcome}`);
    const col = COLORS[i % COLORS.length];
    const size = 182;
    doc.addImage(mapImage(maze, [{ samples: s.samples, events: s.events, color: col }]), 'JPEG', M, 24, size, size);
    let yy = 24 + size + 8;
    const items = [
      ['PathTime', f2(s.pathTime) + ' s'], ['PathLength (3-D)', f2(s.pathLength)], ['PathLengthXZ (floor)', f2(s.pathLengthXZ)],
      ['AvgVelocity', f2(s.avgVelocity, 3) + ' units/s'], ['Speed while moving', f2(s.meanSpeed, 3) + ' units/s'],
      ['Time moving', f2(s.movingTime, 1) + ' s'], ['Time standing still', f2(s.idleTime, 1) + ' s'], ['Total turning', f2(s.turning, 0) + ' deg'],
      ['Objects collected', String(s.collected)], ['Return value', String(s.returnValue === '' ? '-' : s.returnValue)],
      ['Start to goal (straight line)', s.goalDirect === '' ? '-' : f2(s.goalDirect)], ['Path efficiency', s.efficiency === '' ? '-' : f2(s.efficiency, 3)],
    ];
    if (s.goal) items.push(['Goal area: time inside', f2(s.goal.time) + ' s'], ['Goal area: path inside', f2(s.goal.path)], ['Goal area: times entered', String(s.goal.entered)], ['Goal area: first reached at', s.goal.firstEntry == null ? 'never' : f2(s.goal.firstEntry) + ' s']);
    doc.setFontSize(9);
    items.forEach(([k, v], j) => {
      const cx = M + (j % 2) * 92, cy = yy + Math.floor(j / 2) * 5.5;
      doc.setFont('helvetica', 'bold'); doc.text(k, cx, cy);
      doc.setFont('helvetica', 'normal'); doc.text(v, cx + 88, cy, { align: 'right' });
    });
    doc.setFontSize(7.5); doc.setTextColor(90);
    doc.text(`Log file: ${s.file}`, M, 284);
    doc.setTextColor(29, 36, 51);
    footer();
  });

  // ---------- definitions
  doc.addPage(); page++;
  header('How the measures are calculated');
  doc.setFontSize(9.5);
  const defs = [
    ['PathTime', 'Maze time from the first to the last recorded position, in seconds (MazeAnalyzer "PathTime").'],
    ['PathLength', 'Sum of the 3-D distances between consecutive logged positions (x, y, z) (MazeAnalyzer "PathLength").'],
    ['PathLengthXZ', 'The same sum on the floor plane only (x, z), ignoring height (MazeAnalyzer "PathLengthXZ"). This is the usual "distance travelled".'],
    ['AvgVelocity', 'PathLength divided by PathTime, in maze units per second (MazeAnalyzer "Overall Velocity").'],
    ['Goal area measures', 'Using the maze\'s first end region as a MazeAnalyzer region: time spent inside, path length inside, and the number of times it was entered. The maze ends the moment the goal is reached, so the last logged position can be just outside it: a completed trial may show 0 entries.'],
    ['Speed while moving', 'PathLengthXZ divided by the time the participant was actually moving.'],
    ['Time standing still', 'Total time when neither the position nor the viewing direction changed.'],
    ['Path efficiency', 'Straight-line distance from the start to the nearest edge of the goal area, divided by PathLengthXZ. 1.0 would be a perfectly straight route; walls usually make the best possible value lower.'],
    ['Units', 'Distances are in maze units, the same units as in MazeMaker and MazeAnalyzer.'],
  ];
  y = 30;
  for (const [k, v] of defs) {
    doc.setFont('helvetica', 'bold'); doc.text(k, M, y);
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(v, W - M - 60);
    doc.text(lines, M + 46, y); y += 5 * lines.length + 3;
  }
  footer();
  return doc.output('blob');
}

export function blobToBase64(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.readAsDataURL(blob);
  });
}
