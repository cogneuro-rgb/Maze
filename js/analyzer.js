// MazeWeb Analyzer — reads MazeWalker / MazeWeb logs, plots paths, computes MazeAnalyzer-style measures.
import './backend.js';
import { parseMaze } from './mazefile.js';
import { parseLog, goalMetrics, drawMap, buildPdf, COLORS } from './report.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

let serverMazes = [];
const mazeCache = new Map();     // rel -> Promise<maze|null>
let sessions = [];
let selected = new Set();
let sortKey = 'file', sortDir = 1;

// ------------------------------------------------------------------ maze loading
function findMazeRel(path) {
  if (!path) return null;
  const name = path.split(/[\\/]/).pop().toLowerCase().trim();
  return serverMazes.find((m) => m.split('/').pop().toLowerCase() === name) || null;
}
function getMaze(rel) {
  if (!rel) return Promise.resolve(null);
  if (!mazeCache.has(rel)) {
    mazeCache.set(rel, fetch('/' + rel.split('/').map(encodeURIComponent).join('/'))
      .then((r) => (r.ok ? r.text() : Promise.reject()))
      .then(parseMaze).catch(() => null));
  }
  return mazeCache.get(rel);
}

// ------------------------------------------------------------------ UI: files
let dirFiles = [];
async function init() {
  try {
    serverMazes = (await (await fetch('/api/mazes')).json()).mazes;
    $('mazeSel').innerHTML = '<option value="">(detect from each log)</option>' + serverMazes.map((m) => `<option>${esc(m)}</option>`).join('');
    const { folders } = await (await fetch('/api/folders')).json();
    const pref = ['MazeSuite_results', 'MazeTask'];
    const list = [...new Set([...pref.filter((p) => folders.includes(p)), ...folders.filter((f) => f !== 'MazeWeb')])];
    $('dirSel').innerHTML = list.map((f) => `<option>${esc(f)}</option>`).join('');
    await listDir();
  } catch {
    $('files').innerHTML = '<span class="muted">Server not running: drop files below instead.</span>';
  }
  const q = new URLSearchParams(location.search);
  if (q.get('maze')) $('mazeSel').value = q.get('maze');
  if (q.get('log')) {
    const out = [];
    for (const rel of q.get('log').split('|')) {
      const text = await (await fetch('/' + rel.split('/').map(encodeURIComponent).join('/'))).text();
      out.push(parseLog(text, rel.split('/').pop()));
    }
    await addSessions(out);
    selected = new Set(sessions);
    renderTable(); draw();
  }

  $('dirSel').onchange = listDir;
  $('filter').oninput = renderFiles;
  $('allBtn').onclick = () => document.querySelectorAll('#files input').forEach((c) => (c.checked = true));
  $('noneBtn').onclick = () => document.querySelectorAll('#files input').forEach((c) => (c.checked = false));
  $('loadBtn').onclick = loadTicked;
  $('fileIn').onchange = (e) => loadLocal([...e.target.files]);
  const drop = $('drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); loadLocal([...e.dataTransfer.files].filter((f) => /\.txt$/i.test(f.name))); };
  $('mazeSel').onchange = async () => { await refreshGoals(); renderTable(); draw(); };
  $('heat').onchange = draw;
  $('showEvents').onchange = draw;
  $('scrub').oninput = () => { stopPlay(); draw(); };
  $('playBtn').onclick = togglePlay;
  $('csvBtn').onclick = exportCsv;
  $('pdfBtn').onclick = exportPdf;
  $('selParticipant').onclick = () => {
    const first = [...selected][0];
    if (!first) return;
    selected = new Set(sortedSessions().filter((s) => s.participant === first.participant));
    renderTable(); draw();
  };
  addEventListener('resize', draw);
}

async function listDir() {
  const dir = $('dirSel').value;
  dirFiles = (await (await fetch('/api/results?dir=' + encodeURIComponent(dir))).json()).files || [];
  renderFiles();
}
function renderFiles() {
  const f = $('filter').value.trim().toLowerCase();
  const shown = dirFiles.filter((n) => !f || n.toLowerCase().includes(f));
  $('files').innerHTML = shown.length
    ? shown.map((n) => `<label><input type="checkbox" value="${esc(n)}">${esc(n)}</label>`).join('')
    : '<span class="muted">No .txt logs in this folder.</span>';
}

async function loadTicked() {
  const dir = $('dirSel').value;
  const names = [...document.querySelectorAll('#files input:checked')].map((c) => c.value);
  if (!names.length) return;
  $('loadBtn').disabled = true;
  const out = [];
  let i = 0;
  const worker = async () => {
    while (i < names.length) {
      const n = names[i++];
      $('loadBtn').textContent = `Loading ${i}/${names.length}…`;
      try {
        const txt = await (await fetch('/' + [dir, n].map(encodeURIComponent).join('/'))).text();
        out.push(parseLog(txt, n));
      } catch (e) { console.warn(n, e); }
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
  $('loadBtn').disabled = false;
  $('loadBtn').textContent = 'Load ticked';
  await addSessions(out);
}
async function loadLocal(files) {
  const out = [];
  for (const f of files) out.push(parseLog(await f.text(), f.name));
  await addSessions(out);
}
async function addSessions(list) {
  const have = new Set(sessions.map((s) => s.file));
  for (const s of list) if (!have.has(s.file)) sessions.push(s);
  await refreshGoals();
  $('csvBtn').disabled = !sessions.length;
  if (!selected.size && sessions.length) selected.add(sortedSessions()[0]);
  renderTable();
  draw();
}
async function refreshGoals() {
  const override = $('mazeSel').value;
  const missing = new Set();
  for (const s of sessions) {
    s.mazeRel = override || findMazeRel(s.mazePath);
    if (!s.mazeRel && s.mazeName) missing.add(s.mazeName);
    goalMetrics(s, await getMaze(s.mazeRel));
  }
  $('mazeNote').innerHTML = missing.size
    ? `Not found on this computer: ${[...missing].map(esc).join(', ')}. Choose a maze above to draw those logs against it and get goal measures.`
    : '';
}

// ------------------------------------------------------------------ table
const goalCol = (k) => (s) => (s.goal ? s.goal[k] : '');
const COLS = [
  ['file', 'File'], ['participant', 'Participant'], ['session', 'Trial', 'num'], ['mazeName', 'Maze'], ['date', 'Date'],
  ['outcome', 'Outcome'], ['returnValue', 'Return', 'num'],
  ['pathTime', 'PathTime (s)', 'num', 2], ['pathLength', 'PathLength', 'num', 3], ['pathLengthXZ', 'PathLengthXZ', 'num', 3],
  ['avgVelocity', 'AvgVelocity', 'num', 3],
  ['goalTime', 'Goal time (s)', 'num', 2, goalCol('time')], ['goalPath', 'Goal path', 'num', 3, goalCol('path')], ['goalEntered', 'Goal entries', 'num', 0, goalCol('entered')],
  ['meanSpeed', 'Speed moving', 'num', 3], ['movingTime', 'Moving (s)', 'num', 1], ['idleTime', 'Still (s)', 'num', 1],
  ['turning', 'Turning (°)', 'num', 0], ['collected', 'Objects', 'num'], ['goalDirect', 'Start→goal', 'num', 2],
  ['efficiency', 'Efficiency', 'num', 3], ['finalToGoal', 'End→goal', 'num', 2],
];
const val = (s, col) => (col[4] ? col[4](s) : s[col[0]]);
function sortedSessions() {
  const col = COLS.find((c) => c[0] === sortKey) || COLS[0];
  return [...sessions].sort((a, b) => {
    const x = val(a, col), y = val(b, col);
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sortDir;
    return String(x).localeCompare(String(y), undefined, { numeric: true }) * sortDir;
  });
}
function renderTable() {
  $('thead').innerHTML = '<tr>' + COLS.map(([k, l, c]) => `<th class="${c || ''}" data-k="${k}">${l}${sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr>';
  $('thead').querySelectorAll('th').forEach((th) => (th.onclick = () => {
    const k = th.dataset.k;
    if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = 1; }
    renderTable();
  }));
  const rows = sortedSessions();
  const pillFor = (o) => `<span class="pill ${o === 'completed' ? 'good' : o === 'timeout' ? 'warn' : 'bad'}">${o}</span>`;
  const selList = [...selected];
  $('tbody').innerHTML = rows.map((s, i) => {
    const color = selected.has(s) ? COLORS[selList.indexOf(s) % COLORS.length] : 'transparent';
    return `<tr data-i="${i}" class="${selected.has(s) ? 'sel' : ''}">` + COLS.map((col, ci) => {
      const [k, , c, d] = col;
      let v = val(s, col);
      if (k === 'outcome') v = pillFor(v);
      else if (typeof v === 'number' && d != null) v = v.toFixed(d);
      else v = esc(v);
      const sw = ci === 0 ? `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${color};margin-right:.4rem"></span>` : '';
      return `<td class="${c || ''}">${sw}${v}</td>`;
    }).join('') + '</tr>';
  }).join('') || '<tr><td class="muted">Load some logs to begin.</td></tr>';
  $('tbody').querySelectorAll('tr[data-i]').forEach((tr) => (tr.onclick = (e) => {
    const s = rows[+tr.dataset.i];
    if (e.ctrlKey || e.metaKey || e.shiftKey) { if (selected.has(s)) selected.delete(s); else selected.add(s); } else selected = new Set([s]);
    renderTable(); draw();
  }));
  $('pdfBtn').disabled = !selected.size;
  $('pdfBtn').textContent = selected.size ? `PDF report (${selected.size} selected)` : 'PDF report';
}

// ------------------------------------------------------------------ plot
let playTimer = null;
function togglePlay() {
  if (playTimer) return stopPlay();
  const sc = $('scrub');
  if (+sc.value >= 1000) sc.value = 0;
  $('playBtn').textContent = '❚❚';
  const maxT = Math.max(1, ...[...selected].map((s) => s.pathTime));
  const speed = Math.max(1, maxT / 20);
  let last = performance.now();
  playTimer = setInterval(() => {
    const n = performance.now();
    sc.value = Math.min(1000, +sc.value + ((n - last) / 1000) * (speed / maxT) * 1000);
    last = n;
    draw();
    if (+sc.value >= 1000) stopPlay();
  }, 33);
}
function stopPlay() { clearInterval(playTimer); playTimer = null; $('playBtn').textContent = '▶'; }

let drawSeq = 0;
async function draw() {
  const seq = ++drawSeq;
  const sel = [...selected].filter((s) => sessions.includes(s));
  const maze = await getMaze($('mazeSel').value || sel[0]?.mazeRel);
  if (seq !== drawSeq) return;
  const cv = $('plot');
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const maxT = Math.max(0, ...sel.map((s) => (s.samples.at(-1)?.[1] || 0)));
  const tCut = (+$('scrub').value / 1000) * maxT;
  $('tlabel').textContent = sel.length ? `${(tCut / 1000).toFixed(1)} s / ${(maxT / 1000).toFixed(1)} s` : '—';
  const ok = drawMap(ctx, r.width, r.height, maze, sel.map((s, i) => ({ samples: s.samples, events: s.events, color: COLORS[i % COLORS.length] })),
    { tCut, heat: $('heat').checked, events: $('showEvents').checked, bottomPad: 40 });
  if (!ok) { ctx.fillStyle = '#5d6778'; ctx.font = '14px system-ui'; ctx.fillText('Select a session to see its path.', 20, 30); }
  const lg = $('legend');
  lg.classList.toggle('hidden', !sel.length);
  lg.innerHTML = sel.map((s, i) => `<div><span class="sw" style="background:${COLORS[i % COLORS.length]}"></span>${esc(s.file)}</div>`).join('') +
    (maze ? '<div class="muted" style="margin-top:.3rem">● start &nbsp; <span style="color:#1f8a4c">■</span> goal &nbsp; <span style="color:#e09f3e">●</span> object</div>' : '<div class="muted">maze not found: paths only</div>');
}

// ------------------------------------------------------------------ export
function exportCsv() {
  const head = COLS.map(([, l]) => l);
  head.push('Maze path', 'Pauses', 'Samples');
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = sortedSessions().map((s) => [...COLS.map((col) => { const v = val(s, col); return typeof v === 'number' && col[3] != null ? v.toFixed(col[3]) : v; }), s.mazePath, s.pauses, s.samples.length].map(q).join(','));
  const csv = [head.map(q).join(','), ...rows].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `maze_summary_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

async function exportPdf() {
  const sel = [...selected].sort((a, b) => (a.participant.localeCompare(b.participant)) || ((a.session || 0) - (b.session || 0)) || a.file.localeCompare(b.file));
  if (!sel.length) return;
  const maze = await getMaze($('mazeSel').value || sel[0].mazeRel);
  const pids = [...new Set(sel.map((s) => s.participant))];
  const blob = buildPdf(sel, maze, {
    participant: pids.join(', '), mazeName: sel[0].mazeName,
    trialLabels: pids.length > 1 ? sel.map((s) => `${s.participant} T${s.session}`) : null,
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${pids.length === 1 ? pids[0] : 'maze'}_report.pdf`;
  a.click();
}

init();
