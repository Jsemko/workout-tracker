import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { normalizeServerPayload, selectDayCardio, selectDayCheckIn, selectDayLogs } from '../src/domain.js';

const require = createRequire(import.meta.url);
const backend = require('../backend/Code.gs');

function createMockSheet(name, initialRows = []) {
  const grid = initialRows.map((r) => r.slice());
  let setValuesCalls = 0;
  let deleteRowCalls = 0;

  return {
    name,
    grid,
    getStats: () => ({ setValuesCalls, deleteRowCalls }),
    getLastRow: () => grid.length,
    getLastColumn: () => grid.reduce((max, r) => Math.max(max, r.length), 0),
    setFrozenRows: () => {},
    getDataRange: () => ({
      getValues: () => grid.map((r) => r.slice()),
    }),
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = grid[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(src[col - 1 + c] === undefined ? '' : src[col - 1 + c]);
          }
          out.push(slice);
        }
        return out;
      },
      setValues: (vals) => {
        setValuesCalls++;
        for (let r = 0; r < vals.length; r++) {
          const targetIdx = row - 1 + r;
          while (grid.length <= targetIdx) grid.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            grid[targetIdx][col - 1 + c] = vals[r][c];
          }
        }
      },
    }),
    deleteRow: (rowIdx) => {
      deleteRowCalls++;
      grid.splice(rowIdx - 1, 1);
    },
  };
}

function installMockAppsScript(sheetsByName) {
  const sheets = new Map(Object.entries(sheetsByName));
  const ss = {
    getName: () => 'Mock Workout Sheet',
    getSpreadsheetTimeZone: () => 'America/Los_Angeles',
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, []);
      sheets.set(name, sh);
      return sh;
    },
  };
  globalThis.SpreadsheetApp = {
    getActiveSpreadsheet: () => ss,
    flush: () => {},
  };
  globalThis.LockService = {
    getDocumentLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
  };
  globalThis.Utilities = {
    formatDate: (d) => d.toISOString().slice(0, 10),
  };
  return { ss, sheets };
}

test('parseConfigRows_ hydrates gyms, check-in labels, modalities, bands, RIR, and quickAdHoc from Config tab', () => {
  const cfg = backend.parseConfigRows_([
    backend.CONFIG_HEADERS,
    ['general', 'appTitle', 'Training Log', '', '', ''],
    ['general', 'barbellBarWeight', 45, '', '', ''],
    ['checkin', 'painLabel', 'Morning Foot Pain (0-10)', '', '', ''],
    ['checkin', 'lumbarOptions', 'Good, Tight, Guarded', '', '', ''],
    ['checkin', 'bonusDays', 'Monday, Tuesday', '', '', ''],
    ['cardio', 'modalities', 'Elliptical, Trail Run, Bike', '', '', ''],
    ['bands', 'options', 'Red band, Blue band', '', '', ''],
    ['rir', 'options', '2+ RIR, 1 RIR, 0 RIR, Caution', '', '', ''],
    ['gym', 'G1', 'North Gym', '[G1]', 'Monday, Friday', '\\[g1\\]|north'],
    ['gym', 'G2', 'Campus Gym', '[G2]', 'Tuesday, Wednesday, Thursday', '\\[g2\\]|campus'],
    ['quickAdHoc', 'Dead Hangs', 'Ad-Hoc', 'timed', 1, 'Log seconds'],
  ]);

  assert.equal(cfg.appTitle, 'Training Log');
  assert.equal(cfg.barbellBarWeight, 45);
  assert.deepEqual(cfg.checkinLabels.bonusDays, ['Monday', 'Tuesday']);
  assert.deepEqual(cfg.checkinLabels.lumbarOptions, ['Good', 'Tight', 'Guarded']);
  assert.deepEqual(cfg.cardioModalities, ['Elliptical', 'Trail Run', 'Bike']);
  assert.deepEqual(cfg.bandOptions, ['Red band', 'Blue band']);
  assert.equal(cfg.gyms.length, 2);
  assert.equal(cfg.gyms[0].id, 'G1');
  assert.deepEqual(cfg.gyms[0].defaultDays, ['Monday', 'Friday']);
  assert.equal(cfg.quickAdHoc[0].name, 'Dead Hangs');
  assert.equal(cfg.quickAdHoc[0].mode, 'timed');
});

test('parseScheduleRows_ reads canonical Day Of Week, Load Basis, Unilateral, Tags, and gym cues', () => {
  const gyms = [
    { id: 'G1', label: 'North', tag: '[G1]', defaultDays: ['Monday'], matchPatterns: [] },
    { id: 'G2', label: 'Campus', tag: '[G2]', defaultDays: ['Tuesday'], matchPatterns: [] },
  ];
  const parsed = backend.parseScheduleRows_([
    ['Category', 'Exercise Name', 'Number of times a week Target', 'Day Of Week', 'Estimated time', 'Mode', 'Sets', 'Tags', 'Form Cue', 'Load Basis', 'Unilateral'],
    ['Heavy', 'Squat', 1, 'Monday', 12, 'weighted', 2, 'barbell, rest:180', 'Low-bar', 'barbell_total', 'N'],
    ['Lower Body', 'Leg Curls', 1, 'Monday', 3, 'weighted', 2, 'machine', 'G1: pad 5/3 | G2: pad 4/2', 'single_implement', 'N'],
    ['Core', 'Pallof Press', 1, 'Tuesday', 2, 'weighted', 2, 'machine, band', 'Ribs stacked', 'band', 'Y'],
    ['Cardio', 'Zone 2', 3, 'Wednesday, Friday, Sunday', 60, 'cardio', 1, '', 'Conversational HR', 'cardio', 'N'],
  ], gyms);

  assert.equal(parsed.scheduleColumnName, 'Day Of Week');
  assert.deepEqual(parsed.barbellExercises, ['Squat']);
  assert.deepEqual(parsed.gymMachineExercises, ['Leg Curls', 'Pallof Press']);
  assert.equal(parsed.gymCues['Leg Curls'].G1, 'North: pad 5/3');
  assert.equal(parsed.gymCues['Leg Curls'].G2, 'Campus: pad 4/2');

  const pallof = parsed.allExercises.find((e) => e.name === 'Pallof Press');
  assert.equal(pallof.isBand, true);
  assert.equal(pallof.unilateral, true);
  assert.equal(pallof.loadBasis, 'band');
  assert.deepEqual(pallof.days, ['Tuesday']);
});

test('end-to-end contract: syncMutations batches appends + bottom-up deletes, and getAppState hydrates client cleanly', () => {
  const configSheet = createMockSheet('Config', [
    backend.CONFIG_HEADERS,
    ['gym', 'G1', 'North', '[G1]', 'Monday', '\\[g1\\]'],
  ]);
  const scheduleSheet = createMockSheet('Sheet1', [
    ['Category', 'Exercise Name', 'Number of times a week Target', 'Day Of Week', 'Estimated time', 'Mode', 'Sets', 'Tags', 'Form Cue', 'Load Basis', 'Unilateral'],
    ['Heavy', 'Squat', 1, 'Monday', 12, 'weighted', 2, 'barbell, rest:180', '', 'barbell_total', 'N'],
    ['Cardio', 'Zone 2', 3, 'Wednesday', 60, 'cardio', 1, '', '', 'cardio', 'N'],
  ]);
  const logSheet = createMockSheet('Log', [
    backend.LOG_HEADERS,
    ['old_1', '2026-12-01T12:00:00Z', '2026-12-01', 'Tuesday', 'Heavy', 'Squat', 1, 175, 5, '', '', 'G1', ''],
    ['old_2', '2026-12-01T12:05:00Z', '2026-12-01', 'Tuesday', 'Heavy', 'Squat', 2, 175, 5, '', '', 'G1', ''],
    ['old_3', '2026-12-08T12:00:00Z', '2026-12-08', 'Tuesday', 'Heavy', 'Squat', 1, 180, 5, '', '', 'G1', ''],
  ]);
  const cardioSheet = createMockSheet('Cardio', [backend.CARDIO_HEADERS]);
  const checkinSheet = createMockSheet('Check-Ins', [backend.CHECKIN_HEADERS]);

  installMockAppsScript({
    Config: configSheet,
    Sheet1: scheduleSheet,
    Log: logSheet,
    Cardio: cardioSheet,
    'Check-Ins': checkinSheet,
  });

  // 1. Batch 3 new log appends + 1 update + 2 deletes (rows 2 and 4 -> bottom-up delete must preserve row 3!)
  //    plus 1 cardio insert and 1 check-in with lumbarFeel
  const res = backend.syncMutations([
    { type: 'upsert_log', entry: { entryId: 'new_1', date: '2026-12-16', day: 'Wednesday', category: 'Heavy', exercise: 'Squat', set: 1, weight: 185, reps: 5, gym: 'G1', rir: '1 RIR' } },
    { type: 'upsert_log', entry: { entryId: 'new_2', date: '2026-12-16', day: 'Wednesday', category: 'Heavy', exercise: 'Squat', set: 2, weight: 185, reps: 6, gym: 'G1', rir: '0 RIR' } },
    { type: 'upsert_log', entry: { entryId: 'new_3', date: '2026-12-16', day: 'Wednesday', category: 'Heavy', exercise: 'Squat', set: 3, weight: 185, reps: 5, gym: 'G1', rir: 'Caution' } },
    { type: 'delete_log', entryId: 'old_1' },
    { type: 'delete_log', entryId: 'old_3' },
    { type: 'upsert_cardio', entry: { entryId: 'cardio_1', date: '2026-12-16', day: 'Wednesday', sessionType: 'Zone 2', modality: 'Elliptical', durationMin: 60, avgHr: 136, outputLoad: 'Resistance 15', distanceMi: '', hrDriftPct: 2.1, gym: 'G1', notes: 'Smooth' } },
    { type: 'upsert_checkin', checkin: { entryId: 'checkin_2026-12-16', date: '2026-12-16', day: 'Wednesday', pfPain: 0, bodyweight: 183.5, snacks: '', notes: 'Fresh', lumbarFeel: 'Good' } },
  ]);

  assert.equal(res.ok, true);
  // All 3 appends on Log MUST execute in ONE single setValues call!
  assert.equal(logSheet.getStats().setValuesCalls, 1, '3 new log rows must batch into 1 setValues() call');
  assert.equal(logSheet.getStats().deleteRowCalls, 2);

  // Verify exact surviving rows in Log: header + old_2 + new_1 + new_2 + new_3
  const survivingIds = logSheet.grid.slice(1).map((r) => r[0]);
  assert.deepEqual(survivingIds, ['old_2', 'new_1', 'new_2', 'new_3']);

  // 2. Fetch getAppState and feed directly into frontend normalizeServerPayload (contract test!)
  const wireState = backend.getAppState('2026-12-16');
  assert.equal(wireState.apiVersion, 3);
  assert.equal(wireState.scheduleByDay, undefined, 'v3 wire payload omits redundant scheduleByDay');

  const clientStore = normalizeServerPayload(wireState);
  assert.equal(selectDayLogs(clientStore, '2026-12-16').length, 3);
  assert.equal(selectDayLogs(clientStore, '2026-12-16')[0].rir, '1 RIR');
  assert.equal(selectDayCardio(clientStore, '2026-12-16').length, 1);
  assert.equal(selectDayCardio(clientStore, '2026-12-16')[0].outputLoad, 'Resistance 15');
  assert.equal(selectDayCheckIn(clientStore, '2026-12-16').lumbarFeel, 'Good');

  // 3. Test getDateSlice targeted historical fetch
  const slice = backend.getDateSlice('2026-12-01');
  assert.equal(slice.logs.length, 1);
  assert.equal(slice.logs[0][0], 'old_2');
});

test('parseLogRowsCompact_ preserves priorLastLogs when total logs exceed boot limit', () => {
  const rows = [backend.LOG_HEADERS];
  rows.push(['ancient_1', '', '2025-06-01', 'Sunday', 'Core', 'Rare Exercise', 1, 25, 10, '', '', '', '']);
  for (let i = 1; i <= 10; i++) {
    const day = String(i).padStart(2, '0');
    rows.push(['recent_' + i, '', `2026-12-${day}`, 'Monday', 'Heavy', 'Squat', 1, 185, 5, '', '', '', '']);
  }

  const parsed = backend.parseLogRowsCompact_(rows, 'America/Los_Angeles', new Set(), 5);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.logs.length, 5);
  assert.equal(parsed.priorLastLogs.length, 1);
  assert.equal(parsed.priorLastLogs[0][4], 'Rare Exercise');
});
