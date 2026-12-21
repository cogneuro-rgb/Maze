// MazeWeb — a model chooser with thumbnails, categories and search, for the Maker.
//
// Models come from /api/library (every .obj under Library/). Models added from the CC0 packs
// are listed in Library/Objs/Web/catalog.json with a category and a friendly name; all other
// models are shown under "Lab library". Thumbnails are pre-rendered into MazeWeb/thumbs/models/.

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const thumbUrl = (file) => `thumbs/models/${encodeURIComponent(String(file).replace(/[^\w.-]/g, '_'))}.png`;
const LAB = 'Lab library';

let catalog = null;
/** [{ file, name, category }] for every model in the Library, lab models first. */
export async function loadCatalog(files) {
  if (catalog) return catalog;
  let web = [];
  try { web = (await (await fetch('/Library/Objs/Web/catalog.json')).json()).models || []; } catch { /* no added models */ }
  const byFile = new Map(web.map((m) => [m.file.toLowerCase(), m]));
  catalog = files.map((f) => byFile.get(f.toLowerCase()) || { file: f, name: f.replace(/\.obj$/i, ''), category: LAB });
  return catalog;
}

export const modelName = (file) => catalog?.find((m) => m.file.toLowerCase() === String(file).toLowerCase())?.name || String(file || '').replace(/\.obj$/i, '');

/** Button HTML showing the current model; wire it up with attachPicker(). */
export const pickerButton = (id, file) => `
  <button type="button" class="mp-btn" id="${id}" title="Choose a 3D object">
    ${file ? `<img src="${thumbUrl(file)}" alt="" onerror="this.style.visibility='hidden'">` : '<span class="mp-noimg"></span>'}
    <span class="mp-btn-text"><b>${esc(file ? modelName(file) : 'Choose an object…')}</b>${file ? `<small>${esc(file)}</small>` : ''}</span>
    <span class="mp-btn-arrow">▾</span>
  </button>`;

export function attachPicker(id, current, onPick) {
  const el = document.getElementById(id);
  if (el) el.onclick = async () => { const f = await pickModel(current); if (f) onPick(f); };
}

let lastCategory = null, lastQuery = '';

/** Open the chooser; resolves with the chosen file name, or null when cancelled. */
export function pickModel(current) {
  injectStyle();
  return new Promise((resolve) => {
    const cats = [...new Set(catalog.map((m) => m.category))];
    cats.sort((a, b) => (a === LAB ? -1 : b === LAB ? 1 : a.localeCompare(b)));
    const curCat = catalog.find((m) => m.file.toLowerCase() === String(current || '').toLowerCase())?.category;
    let cat = lastCategory && cats.includes(lastCategory) ? lastCategory : (curCat || cats[0]);
    const wrap = document.createElement('div');
    wrap.className = 'mp-overlay';
    wrap.innerHTML = `
      <div class="mp-box" role="dialog" aria-label="Choose a 3D object">
        <div class="mp-head">
          <h2>Choose a 3D object</h2>
          <input type="search" class="mp-search" placeholder="Search all ${catalog.length} objects (e.g. chair, tree, car, apple)" value="${esc(lastQuery)}">
          <button type="button" class="mp-close" title="Close (Esc)">✕</button>
        </div>
        <div class="mp-body">
          <nav class="mp-cats">${cats.map((c) => `<button type="button" data-cat="${esc(c)}">${esc(c)} <span>${catalog.filter((m) => m.category === c).length}</span></button>`).join('')}</nav>
          <div class="mp-grid" tabindex="-1"></div>
        </div>
        <div class="mp-foot small muted">Objects outside "Lab library" are CC0 (public domain) models by Kenney, added to <code>Library/Objs/Web</code>. They also work in the desktop MazeSuite.</div>
      </div>`;
    document.body.appendChild(wrap);
    const grid = wrap.querySelector('.mp-grid'), search = wrap.querySelector('.mp-search');
    const close = (v) => { lastCategory = cat; lastQuery = search.value; wrap.remove(); removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); } };
    addEventListener('keydown', onKey, true);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(null); });
    wrap.querySelector('.mp-close').onclick = () => close(null);

    const render = () => {
      const q = search.value.trim().toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      const list = catalog.filter((m) => (words.length
        ? words.every((w) => (m.name + ' ' + m.file + ' ' + m.category).toLowerCase().includes(w))
        : m.category === cat));
      wrap.querySelectorAll('.mp-cats button').forEach((b) => b.classList.toggle('on', !words.length && b.dataset.cat === cat));
      grid.innerHTML = list.length ? list.map((m) => `
        <button type="button" class="mp-item ${m.file.toLowerCase() === String(current || '').toLowerCase() ? 'cur' : ''}" data-file="${esc(m.file)}" title="${esc(m.file)}">
          <img loading="lazy" src="${thumbUrl(m.file)}" alt="" onerror="this.style.visibility='hidden'">
          <span>${esc(m.name)}</span>${words.length ? `<small>${esc(m.category)}</small>` : ''}
        </button>`).join('') : '<p class="muted" style="padding:1rem">No objects match.</p>';
      grid.scrollTop = 0;
    };
    wrap.querySelector('.mp-cats').onclick = (e) => {
      const b = e.target.closest('button[data-cat]');
      if (!b) return;
      cat = b.dataset.cat; search.value = ''; render();
    };
    grid.onclick = (e) => { const b = e.target.closest('.mp-item'); if (b) close(b.dataset.file); };
    search.oninput = render;
    render();
    search.focus();
  });
}

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
  .mp-btn { display:flex; align-items:center; gap:.6rem; width:100%; text-align:left; padding:.35rem .5rem; background:#fff; border:1px solid var(--line,#ccd); border-radius:8px; cursor:pointer; font:inherit; color:inherit; }
  .mp-btn:hover { border-color: var(--accent,#2f6fd0); }
  .mp-btn img, .mp-noimg { width:52px; height:52px; object-fit:contain; background:#f1f3f6; border-radius:6px; flex:none; }
  .mp-btn-text { flex:1; min-width:0; display:flex; flex-direction:column; }
  .mp-btn-text b { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .mp-btn-text small { color:#778; font-size:.75rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .mp-btn-arrow { color:#889; }
  .mp-overlay { position:fixed; inset:0; background:rgba(10,14,22,.55); z-index:100; display:flex; align-items:center; justify-content:center; }
  .mp-box { background:#fff; border-radius:12px; width:min(1100px,calc(100vw - 2rem)); height:min(760px,calc(100vh - 2rem)); display:flex; flex-direction:column; box-shadow:0 12px 50px rgba(0,0,0,.35); overflow:hidden; }
  .mp-head { display:flex; align-items:center; gap:1rem; padding:.8rem 1rem; border-bottom:1px solid var(--line,#dde); }
  .mp-head h2 { margin:0; font-size:1.1rem; white-space:nowrap; }
  .mp-search { flex:1; padding:.5rem .7rem; font-size:1rem; border:1px solid var(--line,#ccd); border-radius:8px; }
  .mp-close { border:none; background:none; font-size:1.2rem; cursor:pointer; padding:.3rem .5rem; }
  .mp-body { flex:1; display:flex; min-height:0; }
  .mp-cats { width:190px; flex:none; overflow:auto; border-right:1px solid var(--line,#dde); padding:.5rem; display:flex; flex-direction:column; gap:2px; }
  .mp-cats button { text-align:left; border:none; background:none; padding:.45rem .6rem; border-radius:6px; cursor:pointer; font:inherit; display:flex; justify-content:space-between; }
  .mp-cats button span { color:#99a; font-size:.8rem; }
  .mp-cats button:hover { background:#f1f3f6; }
  .mp-cats button.on { background: var(--accent,#2f6fd0); color:#fff; }
  .mp-cats button.on span { color:#dfe8ff; }
  .mp-grid { flex:1; overflow:auto; padding:.75rem; display:grid; grid-template-columns:repeat(auto-fill,minmax(118px,1fr)); gap:.6rem; align-content:start; }
  .mp-item { display:flex; flex-direction:column; align-items:center; gap:.25rem; padding:.4rem; border:1px solid transparent; border-radius:8px; background:#f7f8fa; cursor:pointer; font:inherit; font-size:.8rem; }
  .mp-item:hover { border-color: var(--accent,#2f6fd0); background:#fff; }
  .mp-item.cur { border-color: var(--accent,#2f6fd0); box-shadow: 0 0 0 2px rgba(47,111,208,.25) inset; }
  .mp-item img { width:100%; aspect-ratio:1; object-fit:contain; }
  .mp-item span { text-align:center; line-height:1.15; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
  .mp-item small { color:#99a; font-size:.7rem; }
  .mp-foot { padding:.5rem 1rem; border-top:1px solid var(--line,#dde); }
  `;
  document.head.appendChild(s);
}
