import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMutationsToStore,
  chooseDefaultTrendMetric,
  computeBarbellPlates,
  computeEpleyE1RM,
  extractTrendPoints,
  getSundayIso,
  normalizeServerPayload,
  pruneStaleDrafts,
  resolveMode,
  selectDayCheckIn,
  selectDayLogs,
  selectExerciseSessions,
  selectLastCheckInBefore,
  selectRecentSessions,
  selectWeeklyAdherence,
} from '../src/domain.js';
import { CARDIO_MOD_PALETTE, computeCalendarCoords, renderRecoverySvg } from '../src/charts.js';
import { renderDayStripHtml } from '../src/render.js';

test('resolveMode honors explicit Sheet1 modes (including check and Glute Bridge override) and falls back cleanly', () => {
  // Explicit mode from Sheet1 must NEVER be overridden by name/category heuristics
  assert.equal(resolveMode({ category: 'Heavy', name: 'Squat', mode: 'check', modeExplicit: true }), 'check');
  assert.equal(resolveMode({ category: 'Core', name: 'Glute Bridge', mode: 'reps', modeExplicit: true }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Copenhagen Plank', mode: 'check', modeExplicit: true }), 'check');

  // Legacy / unset modeExplicit still uses heuristics
  assert.equal(resolveMode({ category: 'Core', name: 'Dead Bug', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Core', name: 'Glute Bridge', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Core', name: 'Side Plank Clamshell', mode: 'check' }), 'reps');
  assert.equal(resolveMode({ category: 'Running Core', name: 'Copenhagen Plank', mode: 'check' }), 'timed');
  assert.equal(resolveMode({ category: 'Cardio', name: 'Zone 2', mode: 'check' }), 'cardio');
  assert.equal(resolveMode({ category: 'Foot & Ankle', name: 'Tibialis Raises', mode: 'check' }), 'check');
});

test('computeBarbellPlates computes exact per-side weight and plate breakdown', () => {
  assert.equal(computeBarbellPlates(45, 45).text, 'Empty bar (45 lb)');
  assert.equal(computeBarbellPlates(135, 45).text, '45/side (45)');
  assert.equal(computeBarbellPlates(175, 45).text, '65/side (45+10+10)');
  assert.equal(computeBarbellPlates(185, 45).text, '70/side (45+25)');
  assert.equal(computeBarbellPlates(195, 45).text, '75/side (45+25+5)');
  assert.equal(computeBarbellPlates(0, 45), null);
});

test('computeEpleyE1RM computes standard and assisted_offset (BW + counterweight) e1RM accurately', () => {
  // Standard lift: 185 x 6 -> 185 * 1.2 = 222.0
  assert.equal(computeEpleyE1RM(185, 6, 'barbell_total', 184), 222);
  // Single rep returns load directly
  assert.equal(computeEpleyE1RM(200, 1, 'barbell_total', 184), 200);
  // Assisted Pull-Ups: -15 lb counterweight at 184 lb BW -> effective 169 lb x 6 -> 169 * 1.2 = 202.8
  assert.equal(computeEpleyE1RM(-15, 6, 'assisted_offset', 184), 202.8);
  // Unassisted bodyweight Pull-Ups: 0 lb offset at 184 lb BW -> 184 * (1 + 3/30) = 202.4
  assert.equal(computeEpleyE1RM(0, 3, 'assisted_offset', 184), 202.4);
});

test('mixed weighted and bodyweight sessions do not drop bodyweight history from trend chart', () => {
  const sessions = [
    { date: '2026-12-09', day: 'Wednesday', sets: [{ set: 1, weight: '', reps: 13, duration: '', notes: '' }] },
    { date: '2026-12-11', day: 'Friday', sets: [{ set: 1, weight: 4, reps: 11, duration: '', notes: 'Red band' }] },
    { date: '2026-12-13', day: 'Sunday', sets: [{ set: 1, weight: '', reps: 12, duration: '', notes: 'Red band' }] },
  ];
  const metric = chooseDefaultTrendMetric(sessions, { name: 'Side Plank Clamshell', mode: 'reps', modeExplicit: true });
  assert.equal(metric, 'reps', 'Majority unweighted sessions must default to reps instead of hiding 2/3 points');
  const { points } = extractTrendPoints(sessions, metric, { name: 'Side Plank Clamshell' }, 184);
  assert.equal(points.length, 3);
  assert.deepEqual(points.map((p) => p.value), [13, 11, 12]);
});

test('computeCalendarCoords spaces x-coordinates proportionally to real calendar days', () => {
  const coords = computeCalendarCoords(
    [
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-04', value: 105 }, // +3 days
      { date: '2026-01-31', value: 110 }, // +30 days total
    ],
    { padL: 0, padT: 0, plotW: 300, plotH: 100 }
  );
  assert.equal(Math.round(coords[0].x), 0);
  assert.equal(Math.round(coords[1].x), 30, '3 days out of 30 should map to x=30, not x=150');
  assert.equal(Math.round(coords[2].x), 300);
});

test('v3 normalized store overlays live mutations across Feed, History, Trends, and Weekly Adherence consistently', () => {
  const rawV3 = {
    apiVersion: 3,
    sheetName: 'Test Sheet',
    scheduleColumnName: 'Day Of Week',
    categoryOrder: ['Heavy', 'Foot & Ankle', 'Cardio'],
    config: {
      gyms: [{ id: 'G1', label: 'Gym One', tag: '[G1]', defaultDays: ['Monday'], matchPatterns: ['\\[g1\\]'] }],
    },
    todayIso: '2026-12-16',
    todayDay: 'Wednesday',
    allExercises: [
      { category: 'Heavy', name: 'Squat', estMinutes: 12, target: 1, mode: 'weighted', modeExplicit: true, defaultSets: 2, loadBasis: 'barbell_total', days: ['Monday'] },
      { category: 'Foot & Ankle', name: 'Calf Protocol', estMinutes: 5, target: 3, mode: 'weighted', modeExplicit: true, defaultSets: 2, days: ['Tuesday', 'Thursday', 'Saturday'] },
      { category: 'Cardio', name: 'Zone 2', estMinutes: 60, target: 3, mode: 'cardio', modeExplicit: true, defaultSets: 1, days: ['Wednesday', 'Friday', 'Sunday'] },
    ],
    logs: [
      // Historical category drift ('Calves' instead of 'Foot & Ankle') must still roll up under Sheet1's 'Foot & Ankle'
      ['l1', '2026-12-15', 'Tuesday', 'Calves', 'Calf Protocol', 1, '', 12, '', '', 'G1', '2+ RIR'],
    ],
    priorLastLogs: [],
    cardio: [],
    checkIns: [
      ['ci_1', '2026-12-15', 'Tuesday', 1, 184, '', '', 'Good'],
    ],
  };

  const baseStore = normalizeServerPayload(rawV3);
  assert.equal(baseStore.isLegacyBackend, false);
  assert.equal(baseStore.scheduleByDay.Monday.length, 1);
  assert.equal(baseStore.scheduleByDay.Wednesday[0].name, 'Zone 2');

  // Check-in for today is absent, while prior check-in gives placeholder bodyweight
  assert.equal(selectDayCheckIn(baseStore, '2026-12-16'), null);
  assert.equal(selectLastCheckInBefore(baseStore, '2026-12-16').bodyweight, 184);

  // Overlay live queued mutations for today (strength + cardio + check-in)
  const projected = applyMutationsToStore(baseStore, [
    {
      type: 'upsert_log',
      entry: { entryId: 'l2', date: '2026-12-16', day: 'Wednesday', category: 'Heavy', exercise: 'Squat', set: 1, weight: 185, reps: 5, duration: '', notes: '', gym: 'G1', rir: '1 RIR' },
    },
    {
      type: 'upsert_cardio',
      entry: { entryId: 'c1', date: '2026-12-16', day: 'Wednesday', sessionType: 'Zone 2', modality: 'Elliptical', durationMin: 60, avgHr: 136, outputLoad: 'Resistance 15', distanceMi: '', hrDriftPct: 2.5, gym: 'G1', notes: '' },
    },
    {
      type: 'upsert_checkin',
      checkin: { entryId: 'checkin_2026-12-16', date: '2026-12-16', day: 'Wednesday', pfPain: 0, bodyweight: '', snacks: '', notes: '', lumbarFeel: 'Good' },
    },
  ]);

  assert.equal(selectDayLogs(projected, '2026-12-16').length, 1);
  assert.equal(selectDayCheckIn(projected, '2026-12-16').pfPain, 0);
  assert.equal(selectDayCheckIn(projected, '2026-12-16').bodyweight, '', 'Blank bodyweight must stay blank, not fabricate prior value');

  // History includes today's live logs AND cardio immediately without server refresh
  const recent = selectRecentSessions(projected, '2026-12-16', 10);
  assert.equal(recent[0].date, '2026-12-16');
  assert.equal(recent[0].exerciseCount, 2);

  // Weekly adherence joins Sheet1 category ('Foot & Ankle', not drifted 'Calves') and includes Cardio tab
  const weekly = selectWeeklyAdherence(projected, '2026-12-16');
  assert.equal(weekly.byCategory['Foot & Ankle'].hits, 1);
  assert.equal(weekly.byCategory['Heavy'].hits, 1);
  assert.equal(weekly.byCategory['Cardio'].hits, 1);

  // Trend sessions include gym + RIR metadata
  const squatSessions = selectExerciseSessions(projected, 'Squat', '2026-12-16');
  assert.equal(squatSessions.length, 1);
  assert.equal(squatSessions[0].gym, 'G1');
  assert.equal(squatSessions[0].sets[0].rir, '1 RIR');
});

test('normalizeServerPayload adapts legacy v2 payload seamlessly before Apps Script upgrade', () => {
  const legacyV2 = {
    sheetName: 'Legacy Sheet',
    scheduleColumnName: 'Update 12/15',
    todayIso: '2026-12-16',
    todayDay: 'Wednesday',
    scheduleByDay: {
      Sunday: [], Monday: [], Tuesday: [],
      Wednesday: [{ category: 'Cardio', name: 'Zone 2', estMinutes: 60, mode: 'cardio', defaultSets: 1 }],
      Thursday: [], Friday: [], Saturday: [],
    },
    allExercises: [{ category: 'Cardio', name: 'Zone 2', estMinutes: 60, target: 3, mode: 'cardio', defaultSets: 1 }],
    todayLogs: [
      { entryId: 'log_c1', date: '2026-12-16', day: 'Wednesday', category: 'Cardio', exercise: 'Zone 2', set: 1, weight: '', reps: '', duration: 3600, notes: 'Modality: Elliptical | HR: 138 bpm | Note: Resistance 15' },
    ],
    recentSessions: [],
    exerciseHistory: {},
    recentCheckIns: [{ entryId: 'ci_1', date: '2026-12-15', day: 'Tuesday', pfPain: 0, bodyweight: 184, snacks: '', notes: '' }],
  };

  const store = normalizeServerPayload(legacyV2);
  assert.equal(store.isLegacyBackend, true);
  assert.equal(store.cardio.length, 1);
  assert.equal(store.cardio[0].durationMin, 60);
  assert.equal(store.cardio[0].avgHr, 138);
  assert.equal(store.cardio[0].outputLoad, 'Resistance 15');
  assert.equal(store.checkIns.length, 1);
});

test('pruneStaleDrafts drops unedited stale cached drafts while preserving actively edited _dirty drafts', () => {
  const drafts = {
    '2026-12-16::Y-T-W Raises': { mode: 'check', logged: false, reps: '', duration: '', note: '' },
    '2026-12-16::Chin Tucks': { mode: 'check', logged: false, reps: '', duration: '', note: '' },
    '2026-12-16::Dead Bug': { mode: 'reps', sets: [{ reps: 10, logged: false }], _dirty: true },
  };
  const next = pruneStaleDrafts(drafts);
  assert.equal(next['2026-12-16::Y-T-W Raises'], undefined, 'Pristine stale draft must be pruned so fresh server logs render');
  assert.equal(next['2026-12-16::Chin Tucks'], undefined);
  assert.ok(next['2026-12-16::Dead Bug'], 'Actively edited _dirty draft must survive background refresh');
});

test('normalizeServerPayload is idempotent when reloading a normalized baseStore from localStorage cache', () => {
  const raw = {
    apiVersion: 3,
    sheetName: 'Test',
    scheduleColumnName: 'Day Of Week',
    categoryOrder: ['Shoulder & Posture'],
    config: {},
    todayIso: '2026-12-16',
    todayDay: 'Wednesday',
    allExercises: [{ category: 'Shoulder & Posture', name: 'Chin Tucks', estMinutes: 2, target: 2, mode: 'check', modeExplicit: true, defaultSets: 1, days: ['Wednesday'] }],
    logs: [['l1', '2026-12-16', 'Wednesday', 'Shoulder & Posture', 'Chin Tucks', 1, '', '', '', '', 'Home', '']],
    priorLastLogs: [],
    cardio: [],
    checkIns: [],
  };
  const first = normalizeServerPayload(raw);
  const cached = JSON.parse(JSON.stringify(first));
  const reloaded = normalizeServerPayload(cached);
  assert.equal(reloaded.isLegacyBackend, false);
  assert.equal(selectDayLogs(reloaded, '2026-12-16').length, 1);
  assert.equal(selectDayLogs(reloaded, '2026-12-16')[0].exercise, 'Chin Tucks');
});

test('renderRecoverySvg renders 14-day aligned upright cardio bars over numbered PF and Back status squares without color collisions', () => {
  // Modality colors must not collide with traffic-light green/amber/red status colors
  for (const statusCol of ['#10b981', '#f59e0b', '#ef4444']) {
    assert.ok(!CARDIO_MOD_PALETTE.includes(statusCol), `Modality palette must not collide with status color ${statusCol}`);
  }

  const svg = renderRecoverySvg(
    '2026-12-16',
    [
      { date: '2026-12-10', pfPain: 0, lumbarFeel: '' },
      { date: '2026-12-16', pfPain: 0, lumbarFeel: 'Good' },
    ],
    [
      { date: '2026-12-09', modality: 'Elliptical', durationMin: 75 },
      { date: '2026-12-13', modality: 'Elliptical', durationMin: 70 },
    ],
    ['Elliptical', 'Run', 'Bike', 'Other'],
    'PF'
  );

  assert.ok(svg.includes('75m'), 'Cardio duration label must appear above upright bar');
  assert.ok(svg.includes('70m'));
  assert.ok(svg.includes('>0</text>'), 'Logged PF score must render inside status square');
  assert.ok(svg.includes('>✓</text>'), 'Logged Back Good must render checkmark glyph');
  assert.ok(svg.includes('Dec 3'), '14-day window ending Dec 16 must start on Dec 3');
  assert.ok(svg.includes('Dec 16'));
});

test('weeks run Sunday through Saturday (matching Google Health) in adherence and 7-day strip', () => {
  // Dec 13 (Sun) .. Dec 19 (Sat) all belong to week 2026-12-13..2026-12-19; Dec 20 (Sun) starts next week
  assert.equal(getSundayIso('2026-12-13'), '2026-12-13');
  assert.equal(getSundayIso('2026-12-14'), '2026-12-13');
  assert.equal(getSundayIso('2026-12-18'), '2026-12-13');
  assert.equal(getSundayIso('2026-12-19'), '2026-12-13');
  assert.equal(getSundayIso('2026-12-20'), '2026-12-20');

  const store = normalizeServerPayload({
    apiVersion: 3,
    allExercises: [
      { category: 'Cardio', name: 'Zone 2', estMinutes: 60, target: 3, mode: 'cardio', modeExplicit: true, defaultSets: 1, days: ['Sunday', 'Wednesday', 'Friday'] },
    ],
    logs: [],
    cardio: [
      ['c_sun', '2026-12-13', 'Sunday', 'Zone 2', 'Elliptical', 75, 138, '', '', '', '', ''],
      ['c_fri', '2026-12-18', 'Friday', 'Zone 2', 'Elliptical', 60, 136, '', '', '', '', ''],
      ['c_next_sun', '2026-12-20', 'Sunday', 'Zone 2', 'Elliptical', 60, 137, '', '', '', '', ''],
    ],
    checkIns: [],
  });

  // On Fri Dec 18, Sunday Dec 13 counts in THIS week (2/3), and next Sunday Dec 20 does NOT
  const wk = selectWeeklyAdherence(store, '2026-12-18');
  assert.equal(wk.weekStart, '2026-12-13');
  assert.equal(wk.weekEnd, '2026-12-19');
  assert.equal(wk.byExercise['Zone 2'], 2);

  // 7-day strip starts with Sun 13 and ends with Sat 19
  const stripHtml = renderDayStripHtml(store, '2026-12-18');
  const dayNames = [...stripHtml.matchAll(/<span class="d-name">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(dayNames, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
});
