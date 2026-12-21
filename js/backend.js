// MazeWeb — where mazes, assets and saved files come from.
//
// In the lab, pages are served by serve.py, which answers the /api/... calls and writes logs to disk.
// In the online build (tools/build_site.py, e.g. on GitHub Pages) there is no server: the pages carry
// <meta name="mazeweb-static" content="site.json">, and this module answers the same /api/... calls
// in the browser from site.json, reads mazes and assets from the site's data/ folder, and gives saved
// logs, reports and mazes to the participant's browser as downloads. Nothing is uploaded anywhere.
//
// Import this module before any other MazeWeb module fetches anything (scene.js imports it).

const meta = document.querySelector('meta[name="mazeweb-static"]');
export const STATIC = !!meta;

const realFetch = window.fetch.bind(window);
const enc = (rel) => rel.split('/').map(encodeURIComponent).join('/');
let site = null;

if (STATIC) {
  site = await (await realFetch(meta.content || 'site.json', { cache: 'no-cache' })).json();
  site.data = site.data || 'data/';
  window.fetch = staticFetch;
}

/** The online build's manifest (null in the lab). */
export const siteInfo = () => site;

/** URL of an asset (texture, model, sound) named in a maze, found the way MazeWalker does. */
export function assetUrl(name, mazeRel = '') {
  const n = (name || '').trim();
  if (!STATIC) return `/api/asset?maze=${encodeURIComponent(mazeRel || '')}&name=${encodeURIComponent(n)}`;
  const rel = findAsset(n, mazeRel);
  return site.data + (rel ? enc(rel) : 'missing/' + encodeURIComponent(n));
}

// ---------------------------------------------------------------- asset lookup (same ranking as serve.py)
function findAsset(name, mazeRel = '') {
  const base = name.replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
  const hits = site.assets[base];
  if (!hits || !hits.length) return null;
  const mazeDir = (mazeRel || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/').toLowerCase();
  const rank = (rel) => {
    const r = rel.toLowerCase();
    const d = r.split('/').slice(0, -1).join('/');
    if (mazeDir && d === mazeDir) return 0;
    if (mazeDir && d.startsWith(mazeDir + '/library')) return 1;
    if (mazeDir && d.startsWith(mazeDir + '/')) return 2;
    if (d.startsWith('library')) return 3;
    return 4 + (r.match(/\//g) || []).length;
  };
  return [...hits].sort((a, b) => rank(a) - rank(b))[0];
}

// ---------------------------------------------------------------- files saved in this browser tab
// Saved mazes and text logs are kept for this tab only (sessionStorage), so "Test in Walker" and
// "Open in Analyzer" work online. They disappear when the tab is closed; the downloads are the copies.
const VFS_KEY = 'mazeweb.savedFiles';
function vfs() { try { return JSON.parse(sessionStorage.getItem(VFS_KEY) || '{}'); } catch { return {}; } }
function vfsPut(path, content) {
  const v = vfs(); v[path] = content;
  try { sessionStorage.setItem(VFS_KEY, JSON.stringify(v)); } catch { /* storage full: the download still has it */ }
}

function download(filename, content, base64 = false) {
  let blob;
  if (base64) {
    const bin = atob(content), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], { type: /\.pdf$/i.test(filename) ? 'application/pdf' : 'application/octet-stream' });
  } else {
    blob = new Blob([String(content).replace(/\r?\n/g, '\r\n')], { type: 'text/plain' });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const safeName = (s, d) => (String(s || '').replace(/\\/g, '/').split('/').pop().replace(/[^A-Za-z0-9 _.\-()]/g, '_').replace(/^[ .]+|[ .]+$/g, '') || d);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const SESS_KEY = 'mazeweb.lastSession';

// ---------------------------------------------------------------- the /api/... calls, answered here
async function staticFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  if (!url.startsWith('/') || url.startsWith('//')) return realFetch(input, init);
  const u = new URL(url, location.origin);
  const q = Object.fromEntries(u.searchParams);
  const body = () => { try { return JSON.parse(init.body || '{}'); } catch { return {}; } };

  switch (u.pathname) {
    case '/api/info':
      return json({ root: site.name || 'MazeWeb', name: site.name || 'MazeWeb', static: true });
    case '/api/mazes': {
      const own = Object.keys(vfs()).filter((k) => /\.maz$/i.test(k));
      return json({ mazes: [...new Set([...site.mazes, ...own])].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())) });
    }
    case '/api/folders':
      return json({ folders: ['MazeSuite_results'] });   // logs saved in this tab are listed here
    case '/api/library':
      return json(site.library);
    case '/api/results': {
      const dir = (q.dir || 'MazeSuite_results') + '/';
      return json({ dir: q.dir, files: Object.keys(vfs()).filter((k) => k.startsWith(dir) && /\.txt$/i.test(k)).map((k) => k.slice(dir.length)) });
    }
    case '/api/next-session': {
      const last = JSON.parse(localStorage.getItem(SESS_KEY) || '{}');
      return json({ session: (last[safeName(q.id, 'participant')] || 0) + 1 });
    }
    case '/api/asset': {
      const rel = findAsset(q.name || '', q.maze || '');
      return rel ? realFetch(site.data + enc(rel), init) : new Response('asset not found', { status: 404 });
    }
    case '/api/save-log': {
      const b = body();
      let fn = safeName(b.filename, 'log.txt');
      if (!/\.(txt|pdf|csv)$/i.test(fn)) fn += '.txt';
      const isB64 = b.encoding === 'base64';
      download(fn, b.content || '', isB64);
      const dir = b.dir || 'MazeSuite_results';
      if (!isB64) vfsPut(dir + '/' + fn, b.content || '');
      const m = fn.match(/^(.*)_(\d+)\.txt$/i);
      if (m) {
        const last = JSON.parse(localStorage.getItem(SESS_KEY) || '{}');
        last[m[1]] = Math.max(last[m[1]] || 0, +m[2]);
        localStorage.setItem(SESS_KEY, JSON.stringify(last));
      }
      return json({ ok: true, path: dir + '/' + fn, downloaded: true });
    }
    case '/api/save-maze': {
      const b = body();
      let rel = String(b.path || '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..').map((p) => safeName(p, '_')).join('/');
      if (!/\.maz$/i.test(rel)) rel += '.maz';
      if ((site.mazes.includes(rel) || rel in vfs()) && !b.overwrite) return json({ ok: false, exists: true, error: 'file exists' }, 409);
      vfsPut(rel, b.content || '');
      download(rel.split('/').pop(), b.content || '');
      return json({ ok: true, path: rel, downloaded: true });
    }
    default: {
      // any other site-absolute path: a file saved in this tab, else the data folder
      const rel = decodeURIComponent(u.pathname.slice(1));
      const v = vfs();
      if (rel in v) return new Response(v[rel], { headers: { 'Content-Type': 'text/plain' } });
      return realFetch(site.data + enc(rel), init);
    }
  }
}
