import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

function walkPublicFiles(dir, relPrefix = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'tests') continue;
    const full = path.join(dir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...walkPublicFiles(full, rel));
    } else if (/\.(html|css|js|gs|json|md)$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results;
}

test('manifest.json satisfies Chrome Android standalone WebAPK requirements', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192'));
  assert.ok(sizes.includes('512x512'));
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/png');
    const iconPath = path.join(ROOT, icon.src.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(iconPath), `Missing icon file: ${icon.src}`);
  }
});

test('sw.js compiles cleanly, bypasses HTTP cache, skips non-GET, and caches every ES module and asset', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.doesNotThrow(() => new Function(sw));
  assert.ok(sw.includes("cache: 'no-cache'"), 'sw.js must bypass GitHub Pages max-age HTTP cache');
  assert.ok(sw.includes("event.request.method !== 'GET'"), 'sw.js must never intercept non-GET requests');

  const srcFiles = fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js'));
  for (const f of srcFiles) {
    assert.ok(sw.includes(`./src/${f}`), `sw.js SHELL_ASSETS missing ./src/${f}`);
  }
  assert.ok(sw.includes('./styles.css'), 'sw.js SHELL_ASSETS missing ./styles.css');
  assert.ok(sw.includes('./index.html'), 'sw.js SHELL_ASSETS missing ./index.html');
});

test('public repository (frontend + backend/Code.gs) contains zero personal data, sheet IDs, or secrets', () => {
  const forbidden = [
    'semko',
    'jeremy',
    'brittany',
    'humboldt',
    'bay view',
    'sunnyvale',
    'plantar',
    'vibram',
    '1vljpm',
    '1xkxnhl',
    '1pujpzl',
    'macros/s/akfy',
  ];
  const files = walkPublicFiles(ROOT);
  assert.ok(files.includes('backend/Code.gs'), 'backend/Code.gs must be scanned by zero-PII test');
  assert.ok(files.includes('src/app.js'), 'src/app.js must be scanned by zero-PII test');

  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').toLowerCase();
    for (const term of forbidden) {
      assert.ok(!text.includes(term), `Forbidden personal token "${term}" found in public file ${rel}`);
    }
  }
});

test('every onclick/oninput/onchange window handler referenced in index.html and src/render.js is bound on window in src/app.js', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'src/app.js'), 'utf8');
  const bound = new Set([...appJs.matchAll(/window\.([A-Za-z0-9_]+)\s*=/g)].map((m) => m[1]));

  const sources = [
    fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'src/render.js'), 'utf8'),
  ];

  const referenced = new Set();
  for (const src of sources) {
    for (const m of src.matchAll(/(?:onclick|oninput|onchange)="([^"]+)"/g)) {
      for (const call of m[1].matchAll(/(?:^|[;\s(])([a-z][A-Za-z0-9_]+)\s*\(/g)) {
        const fn = call[1];
        if (!['if', 'event', 'stopPropagation', 'escapeHtml', 'encodeURIComponent'].includes(fn)) {
          referenced.add(fn);
        }
      }
    }
  }

  const missing = [...referenced].filter((fn) => !bound.has(fn));
  assert.deepEqual(missing, [], `Unbound DOM event handlers: ${missing.join(', ')}`);
});

test('index.html loads modular styles.css and src/app.js with zero inline script bloat', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('href="./styles.css"'));
  assert.ok(html.includes('<script type="module" src="./src/app.js"></script>'));
  assert.ok(html.split('\n').length < 180, 'index.html should remain a lean shell');
});

test('app.js preserves core mobile PWA safety invariants', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'src/app.js'), 'utf8');
  assert.ok(appJs.includes("updateViaCache: 'none'"), 'app.js must register SW with updateViaCache: none');
  assert.ok(appJs.includes('revertFromWeighted'), 'app.js must expose revertFromWeighted');
  assert.ok(appJs.includes('forceAppUpdate'), 'app.js must expose forceAppUpdate');
  assert.ok(appJs.includes('visibilitychange'), 'app.js must hook visibilitychange');
  assert.ok(appJs.includes('pagehide'), 'app.js must flush debounced edits on pagehide');
  assert.ok(appJs.includes('isFeedInputFocused'), 'app.js must protect active input focus on background refresh');
  assert.ok(appJs.includes('checkinDirty'), 'app.js must protect unsaved check-ins on background refresh');
  assert.ok(!/day:\s*state\.selectedDay/.test(appJs), 'Mutations must never stamp stale selectedDay');
});
