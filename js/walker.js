// MazeWeb Walker — runs a participant through a maze (one or more trials) and records
// MazeWalker-format logs, then produces a MazeAnalyzer-style summary and PDF report.
import * as THREE from 'three';
import { STATIC } from './backend.js';
import { parseMaze, settings, num } from './mazefile.js';
import { buildScene, moveWithCollision, assetUrl } from './scene.js';
import { makeAvatar } from './avatar.js';
import { AnaglyphRenderer } from './anaglyph.js';
import { parseLog, goalMetrics, drawMap, buildPdf, blobToBase64, COLORS } from './report.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
let T0 = performance.now();                           // "Time(ms)": restarts with each trial, like a new MazeWalker run
const now = () => Math.round(performance.now() - T0);
const RADIUS = 0.3;   // avatar collision radius (maze units): real MazeWalker paths stay >= ~0.35 from walls
const MOUSE_TURN = 0.0035;                            // radians per pixel of mouse movement

let serverRoot = '';
let maze = null, mazeRel = '', mazeName = '', built = null;
let buildToken = 0;

// ------------------------------------------------------------------ setup screen
const PREFS = ['trials', 'viewMode', 'useMouse', 'showGoal', 'makePdf', 'fullscreen', 'depth3d'];   // 'display' comes from the page (Walker / Walker 3D)
function loadPrefs() {
  // v2: the walking-person view became the default; drop an older saved first-person choice once
  if (localStorage.getItem('mazeweb.prefsVersion') !== '2') {
    localStorage.removeItem('mazeweb.viewMode');
    localStorage.setItem('mazeweb.prefsVersion', '2');
  }
  for (const id of PREFS) {
    const v = localStorage.getItem('mazeweb.' + id);
    if (v == null) continue;
    const el = $(id);
    if (el.type === 'checkbox') el.checked = v === '1'; else el.value = v;
  }
  for (const id of PREFS) $(id).addEventListener('change', () => { const el = $(id); localStorage.setItem('mazeweb.' + id, el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value); updateFileName(); });
}

async function init() {
  loadPrefs();
  // walker.html?display=anaglyph is the "Walker 3D" page: red-cyan display preselected
  const disp = new URLSearchParams(location.search).get('display');
  if (disp) {
    const want = disp === 'anaglyph' || disp === 'dubois' ? 'dubois' : disp === 'color' ? 'color' : 'normal';
    $('display').value = want;
    if (want !== 'normal') {
      $('pageTitle').textContent = 'Walker 3D (red-cyan glasses)';
      document.title = 'MazeWeb Walker 3D';
      $('navWalker').classList.remove('on'); $('navWalker3d').classList.add('on');
    }
  }
  const showAnaNote = () => $('anaNote').classList.toggle('hidden', $('display').value === 'normal');
  $('display').addEventListener('change', showAnaNote);
  showAnaNote();
  try {
    serverRoot = (await (await fetch('/api/info')).json()).root;
    const { mazes } = await (await fetch('/api/mazes')).json();
    const sel = $('mazeSel');
    sel.innerHTML = '<option value="">— choose a maze —</option>' +
      mazes.map((m) => `<option value="${m.replace(/"/g, '&quot;')}">${esc(m)}</option>`).join('');
    const want = new URLSearchParams(location.search).get('maze') || localStorage.getItem('mazeweb.lastMaze');
    if (want && mazes.includes(want)) { sel.value = want; loadFromServer(want); }
    const { folders } = await (await fetch('/api/folders')).json();
    const out = $('outDir');
    const pref = localStorage.getItem('mazeweb.outDir') || 'MazeSuite_results';
    const opts = new Set(['MazeSuite_results', ...folders.filter((f) => f !== 'MazeWeb')]);
    out.innerHTML = [...opts].map((f) => `<option ${f === pref ? 'selected' : ''}>${esc(f)}</option>`).join('');
    if (STATIC) { out.innerHTML = '<option value="MazeSuite_results">Downloads folder of this computer</option>'; out.disabled = true; }
  } catch (e) {
    $('mazeSel').innerHTML = '<option value="">Server not running</option>';
    $('mazeInfo').innerHTML = '<div class="note bad">The MazeWeb server is not running, so textures cannot be loaded and logs cannot be saved automatically. Start <code>Start-MazeWeb.bat</code>.</div>';
  }
  $('mazeSel').onchange = (e) => e.target.value && loadFromServer(e.target.value);
  $('mazeUpload').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('mazeSel').value = '';
    await useMaze(await f.text(), '', f.name);
  };
  let t;
  $('pid').oninput = () => { clearTimeout(t); t = setTimeout(refreshSession, 300); updateFileName(); updateStart(); };
  $('sess').oninput = updateFileName;
  $('trials').oninput = updateFileName;
  $('practice').onchange = () => { updateFileName(); updateStart(); };
  $('outDir').onchange = () => { localStorage.setItem('mazeweb.outDir', $('outDir').value); refreshSession(); };
  $('startBtn').onclick = startBlock;
  $('nextBtn').onclick = () => { $('done').classList.add('hidden'); $('setup').classList.remove('hidden'); $('topbar').classList.remove('hidden'); refreshSession(); $('pid').focus(); };
  updateFileName();
}

async function loadFromServer(rel) {
  localStorage.setItem('mazeweb.lastMaze', rel);
  const res = await fetch('/' + rel.split('/').map(encodeURIComponent).join('/'));
  await useMaze(await res.text(), rel, rel.split('/').pop());
}

async function useMaze(text, rel, name) {
  const token = ++buildToken;
  built = null;
  $('startBtn').disabled = true;
  try {
    maze = parseMaze(text);
  } catch (e) {
    $('mazeInfo').innerHTML = `<div class="note bad">${esc(e.message)}</div>`;
    return;
  }
  mazeRel = rel; mazeName = name;
  const st = settings(maze);
  const parts = [
    `${maze.walls.length} walls`, `${maze.floors.length} floors`,
    `${maze.staticModels.length + maze.dynamicObjects.length} objects`,
    `${maze.endRegions.length} goal region${maze.endRegions.length === 1 ? '' : 's'}`,
    `speed ${st.moveSpeed}/s, turn ${st.turnSpeed}°/s`,
    st.timeoutSec ? `time limit ${st.timeoutSec}s` : 'no time limit',
    maze.format === 'legacy' ? 'older v1.2 format' : 'XML v2.0',
  ];
  $('mazeInfo').textContent = 'Loading 3D scene… ' + parts.join(' · ');
  $('loadbar').classList.remove('hidden');
  const ss = $('startSel');
  ss.innerHTML = maze.starts.map((s) => `<option value="${esc(s.id)}">Start ${esc(s.id)}${s.label ? ' – ' + esc(s.label) : ''} (${s.x.toFixed(1)}, ${s.z.toFixed(1)})</option>`).join('');
  if (st.defaultStartId && maze.starts.some((s) => s.id === st.defaultStartId)) ss.value = st.defaultStartId;
  $('startPosWrap').classList.toggle('hidden', maze.starts.length < 2);
  const cm = (maze.global.PerspectiveSettings?.cameraMode || '').toLowerCase();
  if (!localStorage.getItem('mazeweb.viewMode')) $('viewMode').value = cm.includes('third') ? 'third' : cm.includes('top') ? 'top' : 'auto';

  const b = await buildScene(maze, mazeRel, { onProgress: (p) => { $('loadbar').firstElementChild.style.width = (p * 100).toFixed(0) + '%'; } });
  if (token !== buildToken) return;
  built = b;
  $('loadbar').classList.add('hidden');
  let html = esc(parts.join(' · '));
  if (!maze.starts.length) html += '<div class="note warn" style="margin-top:.5rem">This maze has no start position; the walker will start at the centre.</div>';
  if (!maze.endRegions.length) html += '<div class="note warn" style="margin-top:.5rem">This maze has no goal region, so a trial only ends on time-out or when the experimenter ends it (Esc).</div>';
  if (b.missing.length) html += `<div class="note warn" style="margin-top:.5rem">${b.missing.length} texture/model file(s) were not found and will show as plain colour: ${b.missing.slice(0, 8).map(esc).join(', ')}${b.missing.length > 8 ? '…' : ''}</div>`;
  $('mazeInfo').innerHTML = html;
  updateStart();
}

async function refreshSession() {
  const id = $('pid').value.trim();
  if (!id) return;
  try {
    const r = await (await fetch(`/api/next-session?id=${encodeURIComponent(safeId(id))}&dir=${encodeURIComponent($('outDir').value)}`)).json();
    $('sess').value = r.session;
  } catch { /* offline */ }
  updateFileName();
}
const safeId = (s) => s.trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_.\-()]/g, '_');
const trialCount = () => Math.max(1, Math.min(20, parseInt($('trials').value, 10) || 1));
const logFileName = (k = 0) => `${safeId($('pid').value) || 'participant'}_${(parseInt($('sess').value, 10) || 1) + k}.txt`;
function updateFileName() {
  const n = trialCount();
  if ($('practice').checked) { $('fileName').textContent = 'Practice run: no logs or report will be saved.'; return; }
  const files = n === 1 ? `<code>${esc(logFileName(0))}</code>` : `<code>${esc(logFileName(0))}</code> … <code>${esc(logFileName(n - 1))}</code> (${n} trials)`;
  $('fileName').innerHTML = `Logs: <code>${STATIC ? 'Downloads' : esc($('outDir').value)}/</code>${files}` + ($('makePdf').checked ? `, report <code>${esc(safeId($('pid').value) || 'participant')}_report.pdf</code>` : '');
}
function updateStart() { $('startBtn').disabled = !(built && ($('pid').value.trim() || $('practice').checked)); }

// ------------------------------------------------------------------ renderer & input
let renderer, camera, run = null;
let stereo = null;                                    // AnaglyphRenderer when the red-cyan 3D display is on
const keys = new Set();
const mouse = { left: false, right: false, used: false };

function ctime(d) {
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${D[d.getDay()]} ${M[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getFullYear()}`;
}

function message(text) {
  return new Promise((resolve) => {
    $('msgText').textContent = text;
    $('msg').classList.remove('hidden');
    const done = () => { $('msg').classList.add('hidden'); window.removeEventListener('keydown', onKey, true); resolve(); };
    const onKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); done(); } };
    $('msgOk').onclick = done;
    setTimeout(() => window.addEventListener('keydown', onKey, true), 300);
    $('msgOk').focus();
  });
}

function playAudio(id, loop = false) {
  const file = id && maze.audio[id];
  if (!file) return null;
  const a = new Audio(assetUrl(file, mazeRel));
  a.loop = loop;
  a.play().catch(() => {});
  return a;
}

function setupRenderer() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  $('stage').appendChild(renderer.domElement);
  camera = new THREE.PerspectiveCamera(45, 1, 0.02, 2000);
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    if (stereo) { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); stereo.setSize(v.x, v.y); }
  };
  addEventListener('resize', resize);
  resize();
  addEventListener('keydown', (e) => {
    if (!run) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    if (e.key === 'Escape') { togglePause(true); return; }
    keys.add(e.key.toLowerCase());
  });
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => { keys.clear(); mouse.left = mouse.right = false; });
  // mouse: hold left = forward, right = back, horizontal movement turns
  const cv = renderer.domElement;
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('mousedown', (e) => {
    if (!run || run.paused || !run.useMouse) return;
    if (e.button === 0) mouse.left = true;
    if (e.button === 2) mouse.right = true;
    noteMouse();
    if (document.pointerLockElement !== cv && cv.requestPointerLock) { try { cv.requestPointerLock(); } catch { /* ignore */ } }
  });
  addEventListener('mouseup', (e) => { if (e.button === 0) mouse.left = false; if (e.button === 2) mouse.right = false; });
  addEventListener('mousemove', (e) => {
    if (!run || run.paused || !run.useMouse) return;
    const locked = document.pointerLockElement === cv;
    if (!locked && !mouse.left && !mouse.right) return;
    if (e.movementX) { run.yaw += e.movementX * MOUSE_TURN; noteMouse(); }
  });
  document.addEventListener('pointerlockchange', () => {
    // leaving pointer lock (Esc in most browsers) opens the experimenter menu
    if (run && !run.ended && !run.paused && document.pointerLockElement !== renderer.domElement && run.hadLock) togglePause(true);
    if (run) run.hadLock = document.pointerLockElement === renderer.domElement;
  });
  $('resumeBtn').onclick = () => togglePause(false);
  $('abortSaveBtn').onclick = () => finish('aborted', true);
  $('abortDiscardBtn').onclick = () => finish('discarded', false);
  $('stopBlockBtn').onclick = () => { if (run) run.stopBlock = true; finish('aborted', true); };
}

function noteMouse() {
  if (!run || mouse.used) return;
  mouse.used = true;
  run.ev(9, 910, 0, 'Mouse control started');
  if (run.view === 'auto') setAvatarVisible(true);
}
function setAvatarVisible(on) { if (run?.avatar) run.avatar.visible = on; }
const personView = () => run.view === 'third' || run.view === 'top' || (run.view === 'auto' && mouse.used);

// ------------------------------------------------------------------ trial block
let block = null;

async function startBlock() {
  const n = trialCount();
  block = {
    n, results: [], pid: $('pid').value.trim(), outDir: $('outDir').value, practice: $('practice').checked,
    makePdf: $('makePdf').checked, firstSession: parseInt($('sess').value, 10) || 1,
  };
  $('setup').classList.add('hidden');
  $('topbar').classList.add('hidden');
  $('stage').classList.remove('hidden');
  if ($('fullscreen').checked && document.documentElement.requestFullscreen && !document.fullscreenElement) {
    try { await document.documentElement.requestFullscreen(); } catch { /* ignore */ }
  }
  setupRenderer();
  setupDisplay();
  for (let i = 0; i < n; i++) {
    const res = await runTrial(i);
    block.results.push(res);
    if (res.stopBlock || i === n - 1) break;
    const go = await betweenTrials(i, res);
    if (!go) break;
  }
  await showBlockResults();
}

function betweenTrials(i, res) {
  return new Promise((resolve) => {
    if (document.pointerLockElement) document.exitPointerLock();
    const titles = { completed: 'goal reached', points: 'point target reached', timeout: 'time limit reached', aborted: 'ended by experimenter', discarded: 'ended, not saved' };
    $('betweenTitle').textContent = `Trial ${i + 1} of ${block.n} finished`;
    $('betweenText').innerHTML = `${titles[res.how] || ''} · ${(res.mazeTime / 1000).toFixed(1)} s${res.savedPath ? ` · saved <code>${esc(res.savedPath)}</code>` : ''}<br>Next: trial ${i + 2} of ${block.n}.`;
    $('between').classList.remove('hidden');
    const done = (v) => { $('between').classList.add('hidden'); removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); } };
    $('nextTrialBtn').onclick = () => done(true);
    $('stopNowBtn').onclick = () => done(false);
    setTimeout(() => addEventListener('keydown', onKey, true), 400);
    $('nextTrialBtn').focus();
  });
}

async function runTrial(i) {
  const st = settings(maze);
  const start = maze.starts.find((s) => s.id === $('startSel').value) || maze.starts[0] ||
    { x: 0, y: 0, z: 0, angle: 0, vertAngle: 0 };
  camera.fov = st.fov;
  camera.updateProjectionMatrix();
  keys.clear(); mouse.left = mouse.right = false; mouse.used = false;

  // fresh copy of the scene per trial, so collected objects come back
  const b = await buildScene(maze, mazeRel, { showEndRegions: $('showGoal').checked });
  const mazePath = mazeRel ? (serverRoot + '\\' + mazeRel.replace(/\//g, '\\')) : mazeName;
  const view = $('viewMode').value;
  const avatar = makeAvatar();
  b.scene.add(avatar);

  const angle = start.randomAngle ? Math.random() * 360 : start.angle;
  T0 = performance.now();
  return new Promise(async (resolveTrial) => {
    run = {
      st, b, mazePath, view, avatar, resolveTrial, trialIndex: i,
      useMouse: $('useMouse').checked,
      x: start.x, z: start.z, y: start.y || 0,
      yaw: THREE.MathUtils.degToRad(angle), pitch: THREE.MathUtils.degToRad(start.vertAngle || 0),
      mazeT0: 0, pausedAt: 0, paused: false, points: 0, distance: 0, ended: false, moveAmt: 0,
      lines: [], audios: [],
      dyn: b.dynamics.map((d) => ({ ...d, phase: 0, t: 0, from: d.group.position.clone(), fromScale: d.group.scale.clone() })),
      pid: block.pid, filename: logFileName(i),
    };
    avatar.visible = personView();
    $('trialTag').textContent = block.n > 1 ? `Trial ${i + 1} / ${block.n}` : '';
    $('trialTag').classList.toggle('hidden', block.n < 2);
    const L = run.lines;
    const ev = (c1, c2, c3, text, mt = mazeTime()) => L.push(`${now()}\t${mt}\tEvent\t${c1}\t${c2}\t${c3}\t${text}`);
    run.ev = ev;
    L.push(`0\tLoading\t${mazePath}`);
    ev(0, 60, 0, 'Maze Loading', 0);
    if (st.startMessage && i === 0) { renderOnce(); await message(st.startMessage); ev(2, 201, 3, 'Ok', 0); }
    const tLoaded = now();
    L.push(`${tLoaded}\t${tLoaded}\tEvent\t1\t61\t0\tMaze Loaded`);
    L.push('');
    L.push('Walker\t:\t' + (run.pid || ''));
    L.push('Maze\t:\t' + mazePath);
    L.push('Time\t:\t' + ctime(new Date()));
    L.push('');
    L.push('');
    L.push('Time(ms)\tMazeTime(ms)\tPos X\tPos Z\tPosY\tView X\tView Z\tView Y');
    run.mazeT0 = performance.now();
    L.push(`${now()}\t${tLoaded}\tEvent\t1\t61\t0\tMazeStart`);
    if (stereo) ev(9, 920, 0, displayLabel());
    run.last = performance.now();
    $('hud').classList.toggle('hidden', !maze.dynamicObjects.some((d) => d.p2.pointsGranted) && !st.exitThreshold);
    requestAnimationFrame(frame);
  });
}

function mazeTime() {
  if (!run || !run.mazeT0) return 0;
  const t = run.paused ? run.pausedAt : performance.now();
  return Math.max(0, Math.round(t - run.mazeT0));
}

function togglePause(on) {
  if (!run || run.ended) return;
  if (on && !run.paused) {
    run.paused = true; run.pausedAt = performance.now();
    run.ev(9, 900, 0, 'Paused');
    keys.clear(); mouse.left = mouse.right = false;
    if (document.pointerLockElement) document.exitPointerLock();
    $('stopBlockBtn').classList.toggle('hidden', block.n < 2);
    $('pause').classList.remove('hidden');
    $('resumeBtn').focus();
  } else if (!on && run.paused) {
    run.mazeT0 += performance.now() - run.pausedAt;
    run.paused = false;
    run.ev(9, 901, 0, 'Resumed');
    $('pause').classList.add('hidden');
    run.last = performance.now();
    requestAnimationFrame(frame);
  }
}

function renderOnce() {
  if (!run) return;
  placeCamera(0);
  draw();
}

/** Red-cyan anaglyph or the normal single view, from the Display setting. */
function setupDisplay() {
  const mode = $('display').value;
  if (mode === 'normal') { stereo?.dispose(); stereo = null; return; }
  const sep = 0.045 * Math.max(0.25, Math.min(3, parseFloat($('depth3d').value) || 1));   // ~6.5 cm eye distance for a 1.75 m person
  if (!stereo) stereo = new AnaglyphRenderer(renderer, { mode, eyeSep: sep });
  stereo.setMode(mode);
  stereo.baseSep = sep;
}
const displayLabel = () => (stereo ? `Display: red-cyan 3D (${stereo.mode}, depth ${$('depth3d').value})` : '');

function draw() {
  if (stereo) {
    // keep the depth effect similar in every view: far-away cameras (top-down) get wider-set eyes
    stereo.stereo.eyeSep = stereo.baseSep * Math.max(1, camera.focus / 2.5);
    stereo.render(run.b.scene, camera);
  } else renderer.render(run.b.scene, camera);
}

/** Shorten a camera boom so it doesn't pass through a wall. */
function boomLength(x, z, dx, dz, want) {
  let best = want;
  for (const s of run.b.colliders) {
    const ex = s.x2 - s.x1, ez = s.z2 - s.z1;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((s.x1 - x) * ez - (s.z1 - z) * ex) / den;
    const u = ((s.x1 - x) * dz - (s.z1 - z) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t * 0.85);
  }
  return Math.max(0.35, best);
}

function placeCamera(dt) {
  const fx = Math.cos(run.yaw), fz = Math.sin(run.yaw);
  const floorY = run.b.floorAt(run.x, run.z, run.y + 0.5);
  if (run.avatar) {
    run.avatar.position.set(run.x, floorY, run.z);
    run.avatar.rotation.y = -run.yaw;
    const yawRate = dt > 0 && run.prevYaw != null ? (run.yaw - run.prevYaw) / dt : 0;
    run.prevYaw = run.yaw;
    run.avatar.userData.update(dt, { speed: run.groundSpeed || 0, turn: yawRate });
  }
  const person = personView();
  if (run.avatar) { run.avatar.visible = person; run.avatar.scale.setScalar(run.view === 'top' ? 2.5 : 1); }
  camera.up.set(0, 1, 0);
  camera.focus = 2.5;                         // 3D: things this far away sit at screen depth
  if (!person) {
    camera.position.set(run.x, run.y, run.z);
    camera.lookAt(run.x + fx, run.y + Math.tan(run.pitch), run.z + fz);
  } else if (run.view === 'top') {
    const h = Math.max(6, Math.min(40, num(maze.global.PerspectiveSettings?.cameraHeight, 15)));
    camera.up.set(0, 0, -1);                  // north (-z) at the top of the screen, x to the right
    camera.position.set(run.x, floorY + h, run.z);
    camera.focus = h;
    camera.lookAt(run.x, floorY, run.z);
  } else {
    const back = boomLength(run.x, run.z, -fx, -fz, 2.4);
    camera.position.set(run.x - fx * back, run.y + 0.55, run.z - fz * back);
    camera.focus = back + 0.3;                // the walking person sits just behind the screen
    camera.lookAt(run.x + fx * 1.5, run.y - 0.15, run.z + fz * 1.5);
  }
}

function gamepadAxes() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p) continue;
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    return { fwd: -dz(p.axes[1] || 0), turn: dz(p.axes[0] || 0), act: p.buttons.some((b) => b.pressed) };
  }
  return { fwd: 0, turn: 0, act: false };
}

function frame(tNow) {
  if (!run || run.paused || run.ended) return;
  const dt = Math.min(0.1, (tNow - run.last) / 1000);
  run.last = tNow;
  const st = run.st, gp = gamepadAxes();
  const k = (a, b) => keys.has(a) || keys.has(b);
  let fwd = (k('arrowup', 'w') ? 1 : 0) - (k('arrowdown', 's') ? 1 : 0) + gp.fwd + (mouse.left ? 1 : 0) - (mouse.right ? 1 : 0);
  let turn = (k('arrowright', 'd') ? 1 : 0) - (k('arrowleft', 'a') ? 1 : 0) + gp.turn;
  fwd = Math.max(-1, Math.min(1, fwd)); turn = Math.max(-1, Math.min(1, turn));
  run.yaw += THREE.MathUtils.degToRad(st.turnSpeed) * turn * dt;
  let moved = 0;
  if (fwd) {
    const circles = [...run.b.statics, ...run.dyn.filter((d) => !d.gone)]
      .filter((o) => o.item.collision !== false)
      .map((o) => ({ x: o.group.position.x, z: o.group.position.z, r: Math.min(o.group.userData.radius || 0.3, 1.5) }));
    const step = st.moveSpeed * fwd * dt;
    const p = moveWithCollision(run, Math.cos(run.yaw) * step, Math.sin(run.yaw) * step, RADIUS, run.b.colliders, circles);
    moved = Math.hypot(p.x - run.x, p.z - run.z);
    run.distance += moved;
    run.x = p.x; run.z = p.z;
  }
  run.moveAmt = dt > 0 ? Math.sign(fwd) * Math.min(1, moved / dt / Math.max(0.1, st.moveSpeed)) : 0;
  run.groundSpeed = dt > 0 ? Math.sign(fwd) * moved / dt : 0;   // real speed after collisions, for the avatar's gait
  const mt = mazeTime();
  const interact = keys.has(' ') || keys.has('enter') || gp.act;
  updateDynamics(mt, dt, interact);
  placeCamera(dt);
  draw();

  // one log row per rendered frame, as MazeWalker does
  const vx = run.x + Math.cos(run.yaw), vz = run.z + Math.sin(run.yaw), vy = run.y + Math.tan(run.pitch);
  run.lines.push(`${now()}\t${mt}\t${run.x.toFixed(3)}\t${run.z.toFixed(3)}\t${run.y.toFixed(3)}\t${vx.toFixed(3)}\t${vz.toFixed(3)}\t${vy.toFixed(3)}`);
  if (!$('hud').classList.contains('hidden')) $('hud').textContent = `Points: ${run.points}`;

  for (const e of maze.endRegions) {
    if (run.x >= e.x1 && run.x <= e.x2 && run.z >= e.z1 && run.z <= e.z2 && run.points >= (e.pointThreshold || 0)) {
      return finish('completed', true, e);
    }
  }
  if (st.exitThreshold > 0 && run.points >= st.exitThreshold) return finish('points', true);
  if (st.timeoutSec > 0 && mt >= st.timeoutSec * 1000) return finish('timeout', true);
  requestAnimationFrame(frame);
}

function setGlow(group, amount) {
  group.traverse((m) => {
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      if (!mat.emissive) continue;
      if (!mat.userData.baseEmissive) mat.userData.baseEmissive = mat.emissive.clone();
      mat.emissive.copy(mat.userData.baseEmissive).lerp(mat.color || new THREE.Color(1, 1, 1), amount);
    }
  });
}

function updateDynamics(mt, dt, interact) {
  for (const d of run.dyn) {
    if (d.gone) continue;
    const it = d.item, g = d.group;
    const dist = Math.hypot(g.position.x - run.x, g.position.z - run.z);
    const met = (crit, radius, time, thr) => {
      if (run.points < (thr || 0)) return false;
      if (crit === 'Proximity') return dist <= radius;
      if (crit === 'Time') return mt >= time * 1000;
      if (crit === 'Interact' || crit === 'Interaction' || crit === 'Click') return dist <= Math.max(radius, 1.5) && interact;
      if (crit === 'None') return true;
      return dist <= radius;
    };
    if (d.phase === 0 && met(it.p1.criteria, it.p1.radius, it.p1.triggerTime, it.p1.pointThreshold)) {
      d.phase = 1;
      if (it.p1.criteria !== 'None') run.ev(3, 201, 6, 'd' + it.id);
      if (it.p1.audioId) run.audios.push(playAudio(it.p1.audioId, it.p1.audioLoop));
    }
    if (d.phase === 1) {
      const s = it.p1.style;
      if (s === 'Rotate') g.rotation.y += dt * 1.5;
      else if (s === 'Bounce') g.position.y = d.from.y + Math.abs(Math.sin(mt / 300)) * 0.25;
      else if (s && s !== 'None') g.scale.copy(d.fromScale).multiplyScalar(1 + 0.08 * Math.sin(mt / 200));
      if (s && s !== 'None') setGlow(g, 0.25 + 0.2 * Math.sin(mt / 250));
      if (met(it.p2.criteria, it.p2.radius, it.p2.triggerTime, it.p2.pointThreshold) && it.p2.criteria !== 'None') {
        d.phase = 2; d.t = 0;
        run.ev(3, 202, 6, 'd' + it.id);
        run.points += it.p2.pointsGranted || 0;
        if (it.p2.audioId) run.audios.push(playAudio(it.p2.audioId, it.p2.audioLoop));
        d.startPos = g.position.clone();
      }
    } else if (d.phase === 2) {
      d.t += dt;
      const a = Math.min(1, d.t / Math.max(0.05, it.p2.actionTime || 1));
      const act = it.p2.action || '';
      if (/destroy/i.test(act)) {
        g.scale.copy(d.fromScale).multiplyScalar(Math.max(0.001, 1 - a));
        if (a >= 1) { g.visible = false; d.gone = true; }
      } else if (/move/i.test(act)) {
        const e = it.p2.end;
        g.position.lerpVectors(d.startPos, new THREE.Vector3(e.x, e.y + d.startPos.y, e.z), a);
        g.scale.copy(d.fromScale).multiplyScalar(1 + ((it.p2.endScale || 1) - 1) * a);
        if (a >= 1) d.phase = 3;
      } else if (a >= 1) d.phase = 3;
    }
  }
}

async function finish(how, save, region) {
  if (!run || run.ended) return;
  const r = run;
  r.ended = true;
  $('pause').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  r.audios.forEach((a) => a && a.pause());
  const mt = mazeTime();
  const L = r.lines;
  const rv = region ? region.returnValue : 0;
  if (how === 'completed' || how === 'points') {
    L.push(`-1\tMaze is completed: Return Value ${rv}`);
    r.ev(3, 100, 0, 'Return Value', mt);
  } else if (how === 'timeout') {
    L.push('-1\tMaze timed out');
    r.ev(3, 101, 0, 'Timeout', mt);
  } else {
    L.push('-1\tMaze ended by experimenter');
    r.ev(3, 102, 0, 'Aborted', mt);
  }
  L.push(`${now()}\t0\tEvent\t1\t70\t0\tMaze Ended`);
  L.push(`${now()}\t0\tEvent\t1\t51\t0\tMazeWalker Closing`);
  const content = L.join('\n') + '\n';

  const msg = how === 'completed' ? (region?.message || '') : how === 'timeout' ? r.st.timeoutMessage : '';
  if (msg) await message(msg);

  let savedPath = null, saveError = null;
  if (save && !block.practice) {
    try {
      const res = await (await fetch('/api/save-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: r.filename, dir: block.outDir, content }) })).json();
      if (!res.ok) throw new Error(res.error);
      savedPath = res.path;
    } catch (e) { saveError = e.message; }
  }
  run = null;
  r.resolveTrial({ how, content, filename: savedPath ? savedPath.split('/').pop() : r.filename, savedPath, saveError, keep: save, mazeTime: mt, points: r.points, stopBlock: !!r.stopBlock });
}

// ------------------------------------------------------------------ results & PDF
let lastPdf = null;
async function showBlockResults() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('stage').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('trialTag').classList.add('hidden');
  $('topbar').classList.remove('hidden');
  $('done').classList.remove('hidden');

  const res = block.results;
  const kept = res.filter((x) => x.keep);
  const sessions = kept.map((x) => { const s = parseLog(x.content, x.filename); goalMetrics(s, maze); return s; });
  const titles = { completed: 'Goal reached', points: 'Point target reached', timeout: 'Time limit reached', aborted: 'Ended by experimenter', discarded: 'Ended, log discarded' };
  $('doneTitle').textContent = res.length > 1 ? `${res.length} trial${res.length > 1 ? 's' : ''} finished` : (titles[res[0]?.how] || 'Session finished');

  const status = $('doneStatus');
  const saved = res.filter((x) => x.savedPath), failed = res.filter((x) => x.saveError);
  if (block.practice) { status.className = 'note'; status.textContent = 'Practice run: nothing was saved. You can still download the logs.'; }
  else if (failed.length) { status.className = 'note bad'; status.textContent = `${failed.length} log(s) could not be saved on the server (${failed[0].saveError}). Use "Download logs" to keep them.`; }
  else if (saved.length) { status.className = 'note good'; status.innerHTML = (STATIC ? 'Downloaded to this computer (Downloads folder): ' : 'Saved: ') + saved.map((x) => `<code>${esc(STATIC ? x.savedPath.split('/').pop() : x.savedPath)}</code>`).join(', '); }
  else { status.className = 'note'; status.textContent = 'No logs were saved.'; }

  const cols = ['Trial', 'Outcome', 'PathTime (s)', 'PathLength', 'PathLengthXZ', 'AvgVelocity', 'Goal time (s)', 'Goal entries', 'Objects', 'Points'];
  $('doneHead').innerHTML = '<tr>' + cols.map((c, i) => `<th class="${i > 1 ? 'num' : ''}">${c}</th>`).join('') + '</tr>';
  $('doneStats').innerHTML = sessions.map((s, i) => `<tr><td><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${COLORS[i % COLORS.length]};margin-right:.4rem"></span>Trial ${s.session || i + 1}</td><td>${esc(s.outcome)}</td><td class="num">${s.pathTime.toFixed(2)}</td><td class="num">${s.pathLength.toFixed(2)}</td><td class="num">${s.pathLengthXZ.toFixed(2)}</td><td class="num">${s.avgVelocity.toFixed(3)}</td><td class="num">${s.goal ? s.goal.time.toFixed(2) : '–'}</td><td class="num">${s.goal ? s.goal.entered : '–'}</td><td class="num">${s.collected}</td><td class="num">${kept[i].points}</td></tr>`).join('')
    || '<tr><td class="muted">No trials were kept.</td></tr>';

  const cv = $('doneMap');
  const rect = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  cv.width = rect.width * dpr; cv.height = rect.height * dpr;
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawMap(ctx, rect.width, rect.height, maze, sessions.map((s, i) => ({ samples: s.samples, events: s.events, color: COLORS[i % COLORS.length] })), { endMarkers: true, pad: 20 });

  $('dlBtn').onclick = () => {
    for (const x of res) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([x.content.replace(/\n/g, '\r\n')], { type: 'text/plain' }));
      a.download = x.filename; a.click();
    }
  };
  $('anaBtn').href = saved.length ? `analyzer.html?log=${encodeURIComponent(saved.map((x) => x.savedPath).join('|'))}${mazeRel ? '&maze=' + encodeURIComponent(mazeRel) : ''}` : 'analyzer.html';

  // PDF report
  lastPdf = null;
  $('pdfBtn').disabled = true;
  const ps = $('pdfStatus');
  if (!sessions.length || !block.makePdf) { ps.classList.add('hidden'); return; }
  ps.classList.remove('hidden');
  ps.className = 'note small'; ps.textContent = 'Making the PDF report…';
  try {
    const blob = buildPdf(sessions, maze, { participant: block.pid, mazeName });
    const name = `${safeId(block.pid) || 'participant'}_report.pdf`;
    lastPdf = { blob, name };
    $('pdfBtn').disabled = false;
    $('pdfBtn').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); };
    if (block.practice) { ps.textContent = 'PDF report ready (practice run: not saved, use Download).'; return; }
    const r = await (await fetch('/api/save-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: name, dir: block.outDir, content: await blobToBase64(blob), encoding: 'base64' }) })).json();
    if (!r.ok) throw new Error(r.error);
    ps.className = 'note small good'; ps.innerHTML = STATIC ? `PDF report downloaded: <code>${esc(name)}</code>` : `PDF report saved to <code>${esc(r.path)}</code>`;
  } catch (e) {
    ps.className = 'note small bad'; ps.textContent = 'Could not save the PDF report (' + e.message + '). Use Download PDF report.';
  }
}

init();
