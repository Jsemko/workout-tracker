import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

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

test('sw.js and index.html inline JS compile cleanly with zero syntax errors', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.doesNotThrow(() => new Function(sw));

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html must contain inline script');
  assert.doesNotThrow(() => new Function(match[1]));
});

test('public repository contains zero personal data, sheet IDs, or secrets', () => {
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
  const files = ['index.html', 'manifest.json', 'sw.js', 'README.md'];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').toLowerCase();
    for (const term of forbidden) {
      assert.ok(!text.includes(term), `Forbidden personal token "${term}" found in public file ${rel}`);
    }
  }
});

test('index.html resolveMode routes core exercises to reps and static planks/hangs to timed', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const fnMatch = html.match(/function resolveMode\(ex\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(fnMatch, 'resolveMode helper must exist in index.html');
  const resolveMode = new Function('ex', fnMatch[0].replace(/^function resolveMode\(ex\)\s*\{/, '').replace(/\}$/, ''));

  assert.equal(resolveMode({ category: 'Core', name: 'Dead Bug', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Core', name: 'Glute Bridge', mode: 'reps' }), 'timed');
  assert.equal(resolveMode({ category: 'Core', name: 'Glute Bridge', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Core', name: 'Side Plank Clamshell', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Copenhagen Plank', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Ad-Hoc', name: 'Dead Hangs', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Suggested', name: 'Russian Twists', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Split Squats', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Suggested', name: 'Chin Tucks', mode: 'check' }), 'check');
  assert.equal(resolveMode({ category: 'Heavy', name: 'Squat', mode: 'weighted' }), 'weighted');
  assert.equal(resolveMode({ category: 'Cardio', name: 'Zone 2', mode: 'check' }), 'cardio');
  assert.equal(resolveMode({ category: 'Mobility & Rotation', name: 'Weighted Hip Airplanes', mode: 'check' }), 'weighted');
  assert.equal(resolveMode({ category: 'Mobility & Rotation', name: '90/90 Hip IR Lift-Offs', mode: 'check' }), 'check');
  assert.equal(resolveMode({ category: 'Shoulder & Posture', name: 'External Cable Rotation', mode: 'check' }), 'weighted');
  assert.equal(resolveMode({ category: 'Shoulder & Posture', name: 'Y-T-W Raises', mode: 'check' }), 'check');
  assert.equal(resolveMode({ category: 'Foot & Ankle', name: 'Calf Raises', mode: 'check' }), 'weighted');
  assert.equal(resolveMode({ category: 'Foot & Ankle', name: 'Tibialis Raises', mode: 'check' }), 'check');
});

test('service worker revalidates HTTP cache and UI exposes undo-weight + force-update controls', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(sw.includes("cache: 'no-cache'"), 'sw.js must bypass GitHub Pages max-age HTTP cache');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes("updateViaCache: 'none'"), 'index.html must register SW with updateViaCache: none');
  assert.ok(html.includes('revertFromWeighted'), 'index.html must include revertFromWeighted undo handler');
  assert.ok(html.includes('forceAppUpdate'), 'index.html must expose forceAppUpdate in Settings');
});

test('v2.0 fixes: wall-clock rest timer, half-rep inputs, date/day stamping, hold stopwatch, and analytics modals', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  // Date/day stamping bug fix: mutations must stamp state.todayDay, never state.selectedDay
  assert.ok(!/day:\s*state\.selectedDay/.test(html), 'Mutations must never stamp day: state.selectedDay');
  assert.ok(/day:\s*state\.todayDay/.test(html), 'Mutations must stamp day: state.todayDay');

  // Half-rep inputs
  assert.ok(html.includes('step="0.5" inputmode="decimal"'), 'Reps inputs must allow .5 increments on mobile keypads');

  // Wall-clock rest timer + wake lock + visibility resync
  assert.ok(html.includes('endTimeMs'), 'Rest timer must anchor to wall-clock endTimeMs');
  assert.ok(html.includes('visibilitychange'), 'Timer & stopwatch must resync on visibilitychange');
  assert.ok(html.includes('wakeLock'), 'Timer must support Screen Wake Lock API');

  // Hold stopwatch, backfill switcher, gym switcher, progression & analytics modals
  assert.ok(html.includes('toggleHoldTimer'), 'Timed exercises must include inline hold stopwatch');
  assert.ok(html.includes('shiftActiveDate'), 'Header must support backfilling prior dates');
  assert.ok(html.includes('selectGym'), 'App must support config-driven gym selector');
  assert.ok(html.includes('openExerciseTrend'), 'App must expose per-exercise progression chart modal');
  assert.ok(html.includes('openAnalytics'), 'App must expose weekly adherence and recovery modal');
});

test('computeBarbellPlates computes exact per-side weight and standard plate breakdown', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const fnMatch = html.match(/function computeBarbellPlates\(totalLb, barLb\)\s*\{[\s\S]*?\n      \}/);
  assert.ok(fnMatch, 'computeBarbellPlates helper must exist in index.html');
  const computeBarbellPlates = new Function(
    'totalLb',
    'barLb',
    fnMatch[0].replace(/^function computeBarbellPlates\(totalLb, barLb\)\s*\{/, '').replace(/\}$/, '')
  );

  assert.equal(computeBarbellPlates(45, 45).text, 'Empty bar (45 lb)');
  assert.equal(computeBarbellPlates(135, 45).text, '45/side (45)');
  assert.equal(computeBarbellPlates(175, 45).text, '65/side (45+10+10)');
  assert.equal(computeBarbellPlates(185, 45).text, '70/side (45+25)');
  assert.equal(computeBarbellPlates(195, 45).text, '75/side (45+25+5)');
  assert.equal(computeBarbellPlates(95, 45).text, '25/side (25)');
  assert.equal(computeBarbellPlates(105, 45).text, '30/side (25+5)');
  assert.equal(computeBarbellPlates(115, 45).text, '35/side (35)');
  assert.equal(computeBarbellPlates(0, 45), null);
});

test('every onclick/oninput/onchange window handler referenced in index.html is bound on window', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const bound = new Set([...html.matchAll(/window\.([A-Za-z0-9_]+)\s*=/g)].map((m) => m[1]));
  const referenced = new Set();
  for (const m of html.matchAll(/(?:onclick|oninput|onchange)="([^"]+)"/g)) {
    for (const call of m[1].matchAll(/(?:^|[;\s(])([a-z][A-Za-z0-9_]+)\s*\(/g)) {
      const fn = call[1];
      if (!['if', 'event', 'stopPropagation', 'escapeHtml', 'encodeURIComponent'].includes(fn)) referenced.add(fn);
    }
  }
  const missing = [...referenced].filter((fn) => !bound.has(fn));
  assert.deepEqual(missing, [], `Unbound DOM event handlers: ${missing.join(', ')}`);
});

test('v2.1 date isolation: 7-day strip switches real dates and prevents cross-day draft/log bleeding', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!html.includes('onclick="selectDay('), '7-day strip must switch real calendar dates via setActiveDate, never decoupled selectDay');
  assert.ok(html.includes('onclick="setActiveDate(\\\''), '7-day strip must bind pills to setActiveDate(iso)');
  assert.ok(html.includes('state.server.todayIso === state.todayIso'), 'getOrInitDraft must guard against hydrating from another date payload');
  assert.ok(html.includes('rawPayload.todayIso !== state.todayIso'), 'hydrateFromServer must discard stale payloads for other dates');
  assert.ok(html.includes('reqSeq !== activeLoadSeq'), 'loadFromServer must guard against out-of-order async responses');
  assert.ok(html.includes('applyPendingQueueToPayload'), 'pending mutations must be applied strictly to matching dates');
});

test('v2.3 sheet-driven rules: dynamic categoryOrder, restSeconds, and ad-hoc metadata', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(/const APP_VERSION = 'v\d+\.\d+'/.test(html), 'index.html must declare semantic APP_VERSION');
  assert.ok(html.includes('function getCategoryOrder()'), 'index.html must expose dynamic getCategoryOrder helper');
  assert.ok(html.includes('ex.restSeconds'), 'toggleSetDone must honor sheet-provided ex.restSeconds');
  assert.ok(html.includes('found.defaultSets'), 'addSelectedAdHoc must honor sheet-provided defaultSets');
});

test('v2.4 per-workout collapse: supports individual card and category collapse without premature 1-of-2 collapse', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('toggleCardCollapse'), 'individual exercise cards must expose toggleCardCollapse');
  assert.ok(html.includes('toggleCategoryCollapse'), 'category section headers must expose toggleCategoryCollapse');
  assert.ok(html.includes('isAllSetsComplete'), 'auto-collapse must wait until all sets on a card are logged');
  assert.ok(html.includes('status-toggle-btn'), 'expanded multi-set/cardio cards must render clickable collapse pill');
});

test('v2.5 honors defaultSets=1 on weighted/reps/timed cards instead of clamping to 2', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes("const APP_VERSION = 'v2.5'"), 'index.html must bump APP_VERSION to v2.5');
  assert.ok(html.includes('Number(ex.defaultSets) >= 1 ? Number(ex.defaultSets) : 2'), 'getOrInitDraft must honor defaultSets === 1');
});
