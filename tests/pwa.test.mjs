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
  assert.equal(resolveMode({ category: 'Core', name: 'Side Plank Clamshell', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Copenhagen Plank', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Ad-Hoc', name: 'Dead Hangs', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Suggested', name: 'Russian Twists', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Split Squats', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Suggested', name: 'Chin Tucks', mode: 'check' }), 'check');
  assert.equal(resolveMode({ category: 'Heavy', name: 'Squat', mode: 'weighted' }), 'weighted');
});

test('service worker revalidates HTTP cache and UI exposes undo-weight + force-update controls', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(sw.includes("cache: 'no-cache'"), 'sw.js must bypass GitHub Pages max-age HTTP cache');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes("updateViaCache: 'none'"), 'index.html must register SW with updateViaCache: none');
  assert.ok(html.includes('revertFromWeighted'), 'index.html must include revertFromWeighted undo handler');
  assert.ok(html.includes('forceAppUpdate'), 'index.html must expose forceAppUpdate in Settings');
});
