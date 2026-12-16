/**
 * Workout Tracker — Zero-PII Headless Google Apps Script JSON API (v3)
 *
 * Attach directly to your private workout Google Sheet via Extensions -> Apps Script.
 * All personal configuration (gyms, check-in labels, cardio modalities, quick ad-hoc chips,
 * bands, RIR options) lives in the private `Config` tab of your Sheet, and all exercise
 * rules (Mode, Sets, Tags, Form Cue, Load Basis, Unilateral) live in `Sheet1`.
 *
 * Security:
 * - Run setupToken() ONCE in the Apps Script editor to generate & print a 256-bit API_TOKEN
 *   stored privately in Script Properties.
 * - Deploy Web App as: Execute as "Me", Who has access "Anyone".
 * - All data endpoints require POST with JSON body { token, action, ... } (Content-Type: text/plain)
 *   so tokens never appear in URLs and cross-origin PWA calls skip CORS OPTIONS preflight.
 */

const API_VERSION = 3;
const SCHEDULE_SHEET_NAME = 'Sheet1';
const LOG_SHEET_NAME = 'Log';
const CARDIO_SHEET_NAME = 'Cardio';
const CHECKIN_SHEET_NAME = 'Check-Ins';
const CONFIG_SHEET_NAME = 'Config';
const DEFAULT_TIMEZONE = 'America/Los_Angeles';
const TOKEN_PROPERTY_KEY = 'API_TOKEN';
const BOOT_LOG_LIMIT = 1200;

const DAYS_OF_WEEK = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const LOG_HEADERS = [
  'Entry ID',
  'Timestamp',
  'Date',
  'Day',
  'Category',
  'Exercise',
  'Set',
  'Weight (lb)',
  'Reps',
  'Duration (s)',
  'Notes',
  'Gym',
  'RIR / Feel',
];

const CARDIO_HEADERS = [
  'Entry ID',
  'Timestamp',
  'Date',
  'Day',
  'Session Type',
  'Modality',
  'Duration (min)',
  'Avg HR',
  'Output / Load',
  'Distance (mi)',
  'HR Drift %',
  'Gym',
  'Notes',
];

const CHECKIN_HEADERS = [
  'Entry ID',
  'Timestamp',
  'Date',
  'Day',
  'Pain (0-10)',
  'Bodyweight (lb)',
  'Bonus Target',
  'Notes',
  'Readiness / Back Feel',
];

const CONFIG_HEADERS = [
  'Section',
  'Key',
  'Value',
  'Extra 1',
  'Extra 2',
  'Extra 3',
];

const VALID_MODES = new Set(['weighted', 'reps', 'timed', 'check', 'cardio']);

const DEFAULT_UI_CONFIG = {
  appTitle: 'Workout',
  checkinLabels: {
    painLabel: 'Soreness / Pain (0-10)',
    painShort: 'Pain',
    lumbarLabel: 'Readiness / Back Feel',
    lumbarOptions: ['Good', 'Tight', 'Guarded'],
    bonusLabel: 'Nutrition Target',
    bonusShort: 'Nutrition',
    bonusOptions: ['Done', 'Partial', 'N/A'],
    bonusDays: [],
    notePlaceholder: 'Sleep, soreness, recovery notes...',
  },
  cardioModalities: ['Run', 'Elliptical', 'Bike', 'Other'],
  bandOptions: ['Red band', 'Blue band', 'Green band', 'Black band'],
  rirOptions: ['2+ RIR', '1 RIR', '0 RIR', 'Caution'],
  barbellBarWeight: 45,
  barbellExercises: [],
  gyms: [],
  gymMachineExercises: [],
  gymCues: {},
  quickAdHoc: [
    { name: 'Dead Hangs', category: 'Ad-Hoc', mode: 'timed', defaultSets: 1, cue: 'Log hold seconds' },
    { name: 'Mobility Drill', category: 'Ad-Hoc', mode: 'check', defaultSets: 1, cue: '' },
    { name: 'Loaded Carries', category: 'Ad-Hoc', mode: 'weighted', defaultSets: 2, cue: '' },
  ],
};

/* =========================================================================
 * Token Setup & Auth Helpers
 * ========================================================================= */

function generateRandomHexToken_() {
  const seed = Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + Date.now();
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed);
  return bytes
    .map(function (b) {
      return ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2);
    })
    .join('');
}

/**
 * Run ONCE from the Apps Script editor (Run -> setupToken).
 * Generates API_TOKEN if absent and logs it so you can paste it into your PWA.
 */
function setupToken() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(TOKEN_PROPERTY_KEY);
  if (!token) {
    token = generateRandomHexToken_();
    props.setProperty(TOKEN_PROPERTY_KEY, token);
    Logger.log('Created new API_TOKEN:');
  } else {
    Logger.log('Existing API_TOKEN (unchanged):');
  }
  Logger.log(token);
  return token;
}

/**
 * Run manually only to invalidate and replace your API_TOKEN.
 */
function rotateToken() {
  const props = PropertiesService.getScriptProperties();
  const token = generateRandomHexToken_();
  props.setProperty(TOKEN_PROPERTY_KEY, token);
  Logger.log('Rotated API_TOKEN:');
  Logger.log(token);
  return token;
}

function constantTimeEqual_(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function verifyToken_(providedToken) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_PROPERTY_KEY);
  if (!expected) return false;
  return constantTimeEqual_(providedToken, expected);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/* =========================================================================
 * HTTP Entry Points (Headless JSON API)
 * ========================================================================= */

/**
 * Health check only — exposes zero personal data on GET.
 */
function doGet() {
  return jsonOut_({
    ok: true,
    apiVersion: API_VERSION,
    service: 'workout-tracker-api',
    message: 'Use POST with token + action.',
  });
}

/**
 * Main JSON API endpoint (accepts text/plain JSON body to avoid CORS preflight).
 * Supported actions:
 * - { token, action: 'getAppState', date?: 'YYYY-MM-DD' }
 * - { token, action: 'getDateSlice', date: 'YYYY-MM-DD' }
 * - { token, action: 'syncMutations', mutations: [...] }
 */
function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (!raw) return jsonOut_({ ok: false, error: 'Empty request body' });

    let body;
    try {
      body = JSON.parse(raw);
    } catch (parseErr) {
      return jsonOut_({ ok: false, error: 'Invalid JSON body' });
    }

    if (!verifyToken_(body.token)) {
      return jsonOut_({ ok: false, error: 'Unauthorized (invalid API_TOKEN)' });
    }

    if (body.action === 'getAppState') {
      const data = getAppState(body.date);
      return jsonOut_({ ok: true, data: data });
    }

    if (body.action === 'getDateSlice') {
      const data = getDateSlice(body.date);
      return jsonOut_({ ok: true, data: data });
    }

    if (body.action === 'syncMutations') {
      const result = syncMutations(body.mutations || []);
      return jsonOut_(result);
    }

    return jsonOut_({ ok: false, error: 'Unknown action: ' + String(body.action || '') });
  } catch (err) {
    return jsonOut_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

/* =========================================================================
 * Parsing Utilities (Config, Schedule, Logs, Cardio, Check-Ins)
 * ========================================================================= */

function splitCsv_(val) {
  return String(val || '')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
}

function toNumOrEmpty_(val) {
  if (val === '' || val === null || val === undefined) return '';
  const n = Number(val);
  return isNaN(n) ? '' : n;
}

function normalizeDateIso_(val, tz) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz || DEFAULT_TIMEZONE, 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, tz || DEFAULT_TIMEZONE, 'yyyy-MM-dd');
  }
  return s;
}

function addDaysIso_(isoDate, deltaDays) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return (
    dt.getUTCFullYear() + '-' +
    String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(dt.getUTCDate()).padStart(2, '0')
  );
}

function getMondayIso_(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay();
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  return addDaysIso_(isoDate, offsetToMon);
}

function parseConfigRows_(rows) {
  const cfg = {
    appTitle: DEFAULT_UI_CONFIG.appTitle,
    checkinLabels: Object.assign({}, DEFAULT_UI_CONFIG.checkinLabels),
    cardioModalities: DEFAULT_UI_CONFIG.cardioModalities.slice(),
    bandOptions: DEFAULT_UI_CONFIG.bandOptions.slice(),
    rirOptions: DEFAULT_UI_CONFIG.rirOptions.slice(),
    barbellBarWeight: DEFAULT_UI_CONFIG.barbellBarWeight,
    gyms: [],
    quickAdHoc: [],
  };

  if (!rows || rows.length < 2) {
    cfg.quickAdHoc = DEFAULT_UI_CONFIG.quickAdHoc.slice();
    return cfg;
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const section = String(row[0] || '').trim().toLowerCase();
    const key = String(row[1] || '').trim();
    const val = row[2] === undefined || row[2] === null ? '' : String(row[2]).trim();
    const extra1 = row[3] === undefined || row[3] === null ? '' : String(row[3]).trim();
    const extra2 = row[4] === undefined || row[4] === null ? '' : String(row[4]).trim();
    const extra3 = row[5] === undefined || row[5] === null ? '' : String(row[5]).trim();
    if (!section || !key) continue;

    if (section === 'general') {
      if (key === 'appTitle' && val) cfg.appTitle = val;
      if (key === 'barbellBarWeight' && Number(val) > 0) cfg.barbellBarWeight = Number(val);
    } else if (section === 'checkin') {
      if (key === 'bonusOptions' || key === 'bonusDays' || key === 'lumbarOptions') {
        const list = splitCsv_(val);
        if (list.length) cfg.checkinLabels[key] = list;
      } else if (val) {
        cfg.checkinLabels[key] = val;
      }
    } else if (section === 'cardio' && key === 'modalities') {
      const list = splitCsv_(val);
      if (list.length) cfg.cardioModalities = list;
    } else if (section === 'bands' && key === 'options') {
      const list = splitCsv_(val);
      if (list.length) cfg.bandOptions = list;
    } else if (section === 'rir' && key === 'options') {
      const list = splitCsv_(val);
      if (list.length) cfg.rirOptions = list;
    } else if (section === 'gym') {
      const patterns = extra3
        ? extra3.split('|').map(function (p) { return p.trim(); }).filter(Boolean)
        : [];
      cfg.gyms.push({
        id: key,
        label: val || key,
        tag: extra1,
        defaultDays: splitCsv_(extra2),
        matchPatterns: patterns,
      });
    } else if (section === 'quickadhoc') {
      const setsNum = Number(extra2);
      cfg.quickAdHoc.push({
        name: key,
        category: val || 'Ad-Hoc',
        mode: VALID_MODES.has(extra1.toLowerCase()) ? extra1.toLowerCase() : 'check',
        defaultSets: !isNaN(setsNum) && setsNum >= 1 ? Math.round(setsNum) : 1,
        cue: extra3,
      });
    }
  }

  if (cfg.quickAdHoc.length === 0) {
    cfg.quickAdHoc = DEFAULT_UI_CONFIG.quickAdHoc.slice();
  }
  return cfg;
}

function findScheduleColumnIndex_(headers) {
  let updateIdx = -1;
  let canonicalIdx = -1;
  let suggestedIdx = -1;

  for (let i = 0; i < headers.length; i++) {
    const lower = String(headers[i] || '').trim().toLowerCase();
    if (lower.indexOf('update') === 0) {
      updateIdx = i;
    } else if (lower === 'days' || lower === 'day of week' || lower === 'schedule') {
      canonicalIdx = i;
    } else if (lower === 'day of week suggested') {
      suggestedIdx = i;
    }
  }
  if (updateIdx >= 0) return updateIdx;
  if (canonicalIdx >= 0) return canonicalIdx;
  if (suggestedIdx >= 0) return suggestedIdx;
  return 3;
}

function findHeaderIndex_(headers, targetNames, fallbackIdx) {
  const names = Array.isArray(targetNames) ? targetNames : [targetNames];
  const targets = names.map(function (n) { return String(n).toLowerCase(); });
  for (let i = 0; i < headers.length; i++) {
    const cell = String(headers[i] || '').trim().toLowerCase();
    if (targets.indexOf(cell) !== -1) return i;
  }
  return fallbackIdx;
}

function parseExerciseTags_(tagsRaw) {
  const out = {
    raw: [],
    isBarbell: false,
    isGymMachine: false,
    isBand: false,
    restSeconds: null,
  };
  const text = String(tagsRaw || '').trim();
  if (!text) return out;

  text.split(',').forEach(function (part) {
    const token = part.trim().toLowerCase();
    if (!token) return;
    out.raw.push(token);
    if (token === 'barbell') {
      out.isBarbell = true;
    } else if (token === 'machine' || token === 'cable' || token === 'gym-machine') {
      out.isGymMachine = true;
    } else if (token === 'band') {
      out.isBand = true;
    } else if (token.indexOf('rest:') === 0) {
      const secs = Number(token.slice(5).trim());
      if (!isNaN(secs) && secs > 0) out.restSeconds = Math.round(secs);
    }
  });
  return out;
}

function resolveModeFromSpec_(modeSpec, dayName) {
  const raw = String(modeSpec || '').trim().toLowerCase();
  if (!raw) return '';
  const isWeekend = dayName === 'Saturday' || dayName === 'Sunday';
  if (raw.indexOf('/') !== -1) {
    const parts = raw.split('/').map(function (p) { return p.trim(); });
    const weekdayMode = VALID_MODES.has(parts[0]) ? parts[0] : '';
    const weekendMode = VALID_MODES.has(parts[1]) ? parts[1] : weekdayMode;
    return isWeekend ? weekendMode : weekdayMode;
  }
  return VALID_MODES.has(raw) ? raw : '';
}

function parseGymCuesFromText_(cueText, gyms) {
  const text = String(cueText || '').trim();
  if (!text || text.indexOf(':') === -1 || !Array.isArray(gyms) || !gyms.length) return null;
  const gymByKey = {};
  gyms.forEach(function (g) {
    if (g && g.id) gymByKey[String(g.id).toLowerCase()] = g.id;
    if (g && g.label) gymByKey[String(g.label).toLowerCase()] = g.id;
  });

  const parsed = {};
  let found = false;
  text.split('|').forEach(function (seg) {
    const m = seg.trim().match(/^([A-Za-z][A-Za-z0-9 _-]{0,18}):\s*(.+)$/);
    if (!m) return;
    const gymId = gymByKey[m[1].trim().toLowerCase()];
    if (gymId) {
      const labelObj = gyms.find(function (g) { return g.id === gymId; });
      const prefix = labelObj && labelObj.label ? labelObj.label + ': ' : '';
      parsed[gymId] = prefix + m[2].trim();
      found = true;
    }
  });
  return found ? parsed : null;
}

function inferFallbackMode_(category, exerciseName) {
  const catLower = String(category || '').trim().toLowerCase();
  const name = String(exerciseName || '').trim();
  if (catLower === 'cardio' || catLower === 'runs') return 'cardio';
  if (catLower === 'heavy' || catLower === 'upper body' || catLower === 'lower body' || catLower === 'calves') {
    return 'weighted';
  }
  if (/plank|hang|hold|isometric/i.test(name) && !/clamshell/i.test(name)) return 'timed';
  if (/weighted|cable|dumbbell|kettlebell|barbell|press|row|curl|squat|deadlift|pull-up|dip/i.test(name)) {
    return 'weighted';
  }
  if (catLower === 'core' || catLower === 'running core') return 'reps';
  return 'check';
}

function inferFallbackSets_(category, mode) {
  const catLower = String(category || '').trim().toLowerCase();
  if (mode === 'cardio' || mode === 'check') return 1;
  if ((catLower === 'calves' || catLower === 'foot & ankle') && mode === 'weighted') return 3;
  return 2;
}

function parseScheduleRows_(rows, gyms) {
  const scheduleByDay = {};
  DAYS_OF_WEEK.forEach(function (d) { scheduleByDay[d] = []; });

  if (!rows || rows.length < 2) {
    return {
      scheduleColumnName: 'Day Of Week',
      scheduleByDay: scheduleByDay,
      allExercises: [],
      categoryOrder: ['Ad-Hoc'],
      barbellExercises: [],
      gymMachineExercises: [],
      gymCues: {},
      cardioExerciseNames: new Set(),
    };
  }

  const headers = rows[0];
  const catIdx = findHeaderIndex_(headers, 'Category', 0);
  const nameIdx = findHeaderIndex_(headers, 'Exercise Name', 1);
  const targetIdx = findHeaderIndex_(headers, ['Number of times a week Target', 'Weekly Target', 'Target'], 2);
  const schedIdx = findScheduleColumnIndex_(headers);
  const timeIdx = findHeaderIndex_(headers, ['Estimated time', 'Est Minutes', 'Minutes'], 4);
  const modeIdx = findHeaderIndex_(headers, ['Mode', 'Logging Mode'], -1);
  const setsIdx = findHeaderIndex_(headers, ['Sets', 'Default Sets'], -1);
  const tagsIdx = findHeaderIndex_(headers, ['Tags', 'Equipment'], -1);
  const cueIdx = findHeaderIndex_(headers, ['Form Cue', 'Cue', 'Cues'], -1);
  const loadBasisIdx = findHeaderIndex_(headers, ['Load Basis', 'LoadBasis', 'Unit'], -1);
  const unilateralIdx = findHeaderIndex_(headers, ['Unilateral', 'Per Side'], -1);
  const scheduleColumnName = String(headers[schedIdx] || 'Day Of Week').trim();

  const allExercises = [];
  const seenNames = new Set();
  const categoryOrder = [];
  const seenCategories = new Set();
  const barbellSet = new Set();
  const gymMachineSet = new Set();
  const gymCues = {};
  const cardioExerciseNames = new Set();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const category = String(row[catIdx] || '').trim() || 'Other';
    const name = String(row[nameIdx] || '').trim();
    if (!name) continue;

    if (!seenCategories.has(category)) {
      seenCategories.add(category);
      categoryOrder.push(category);
    }

    const target = Number(row[targetIdx]) || 0;
    const estMinutes = Number(row[timeIdx]) || 0;
    const daysText = String(row[schedIdx] || '').trim();
    const modeSpec = modeIdx >= 0 ? String(row[modeIdx] || '').trim() : '';
    const setsRaw = setsIdx >= 0 ? row[setsIdx] : '';
    const setsNum = setsRaw === '' || setsRaw === null || setsRaw === undefined ? NaN : Number(setsRaw);
    const tags = parseExerciseTags_(tagsIdx >= 0 ? row[tagsIdx] : '');
    const cue = cueIdx >= 0 ? String(row[cueIdx] || '').trim() : '';
    const loadBasis = loadBasisIdx >= 0 ? String(row[loadBasisIdx] || '').trim().toLowerCase() : '';
    const uniRaw = unilateralIdx >= 0 ? String(row[unilateralIdx] || '').trim().toLowerCase() : '';
    const unilateral = uniRaw === 'y' || uniRaw === 'yes' || uniRaw === 'true' || uniRaw === '1';

    const baseMode = resolveModeFromSpec_(modeSpec, 'Monday') || inferFallbackMode_(category, name);
    const defaultSets = !isNaN(setsNum) && setsNum >= 1 ? Math.round(setsNum) : inferFallbackSets_(category, baseMode);
    const isBarbell = tags.isBarbell || loadBasis === 'barbell_total';
    const isGymMachine = tags.isGymMachine;
    const restSeconds = tags.restSeconds || (isBarbell || category === 'Heavy' ? 180 : (baseMode === 'weighted' ? 90 : 60));

    if (baseMode === 'cardio') cardioExerciseNames.add(name);
    if (isBarbell) barbellSet.add(name);
    if (isGymMachine) gymMachineSet.add(name);

    const parsedGymCues = parseGymCuesFromText_(cue, gyms || []);
    if (parsedGymCues) gymCues[name] = parsedGymCues;

    const exObj = {
      category: category,
      name: name,
      estMinutes: estMinutes,
      target: target,
      mode: baseMode,
      modeExplicit: Boolean(resolveModeFromSpec_(modeSpec, 'Monday')),
      defaultSets: defaultSets,
      restSeconds: restSeconds,
      tags: tags.raw,
      isBand: tags.isBand || loadBasis === 'band',
      loadBasis: loadBasis || (isBarbell ? 'barbell_total' : ''),
      unilateral: unilateral,
      cue: cue,
    };

    const scheduledDays = [];
    const dayModes = {};
    if (daysText) {
      DAYS_OF_WEEK.forEach(function (day) {
        if (daysText.toLowerCase().indexOf(day.toLowerCase()) === -1) return;
        scheduledDays.push(day);
        const dayMode = resolveModeFromSpec_(modeSpec, day) || baseMode;
        if (dayMode !== baseMode) dayModes[day] = dayMode;
        scheduleByDay[day].push(Object.assign({}, exObj, {
          mode: dayMode,
          modeExplicit: Boolean(resolveModeFromSpec_(modeSpec, day)),
        }));
      });
    }

    exObj.days = scheduledDays;
    if (Object.keys(dayModes).length > 0) exObj.dayModes = dayModes;

    if (!seenNames.has(name)) {
      seenNames.add(name);
      allExercises.push(exObj);
    }
  }

  if (!seenCategories.has('Ad-Hoc')) categoryOrder.push('Ad-Hoc');

  return {
    scheduleColumnName: scheduleColumnName,
    scheduleByDay: scheduleByDay,
    allExercises: allExercises,
    categoryOrder: categoryOrder,
    barbellExercises: Array.from(barbellSet),
    gymMachineExercises: Array.from(gymMachineSet),
    gymCues: gymCues,
    cardioExerciseNames: cardioExerciseNames,
  };
}

function parseLogRowsCompact_(rows, tz, cardioExerciseNames, maxBootRows) {
  const allEntries = [];
  const legacyCardio = [];
  const cardioSet = cardioExerciseNames || new Set();

  if (rows && rows.length >= 2) {
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const entryId = String(row[0] || '').trim();
      const exercise = String(row[5] || '').trim();
      if (!entryId && !exercise) continue;

      const dateIso = normalizeDateIso_(row[2], tz);
      const category = String(row[4] || '').trim();
      const catLower = category.toLowerCase();
      const notes = String(row[10] || '').trim();
      const gym = row.length > 11 ? String(row[11] || '').trim() : '';
      const rir = row.length > 12 ? String(row[12] || '').trim() : '';

      // Graceful bridge if any legacy cardio rows remain in Log
      if (catLower === 'runs' || catLower === 'cardio' || cardioSet.has(exercise)) {
        const mMod = notes.match(/Modality:\s*([^|]+)/i);
        const mHr = notes.match(/HR:\s*(\d+)/i);
        const mNote = notes.match(/Note:\s*(.+)$/i);
        const durSec = toNumOrEmpty_(row[9]);
        legacyCardio.push([
          entryId || ('legacy_c_' + r),
          dateIso,
          String(row[3] || '').trim(),
          exercise,
          mMod ? mMod[1].trim() : 'Cardio',
          durSec !== '' ? Math.round(Number(durSec) / 60) : '',
          mHr ? Number(mHr[1]) : '',
          '',
          '',
          '',
          gym,
          mNote ? mNote[1].trim() : (!mMod && !mHr ? notes : ''),
        ]);
        continue;
      }

      allEntries.push([
        entryId || ('legacy_' + r),
        dateIso,
        String(row[3] || '').trim(),
        category,
        exercise,
        row[6] === '' || row[6] === null || row[6] === undefined ? 1 : Number(row[6]),
        toNumOrEmpty_(row[7]),
        toNumOrEmpty_(row[8]),
        toNumOrEmpty_(row[9]),
        notes,
        gym,
        rir,
      ]);
    }
  }

  // Sort ascending by date, then set
  allEntries.sort(function (a, b) {
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    if (a[4] !== b[4]) return a[4] < b[4] ? -1 : 1;
    return (Number(a[5]) || 0) - (Number(b[5]) || 0);
  });

  const limit = Number(maxBootRows) > 0 ? Number(maxBootRows) : BOOT_LOG_LIMIT;
  let logs = allEntries;
  let truncated = false;
  let windowStartIso = allEntries.length ? allEntries[0][1] : '';
  const priorLastLogs = [];

  if (allEntries.length > limit) {
    truncated = true;
    const cutIdx = allEntries.length - limit;
    windowStartIso = allEntries[cutIdx][1];
    // Include all rows on windowStartIso so no date is split across the boundary
    let startIdx = cutIdx;
    while (startIdx > 0 && allEntries[startIdx - 1][1] === windowStartIso) {
      startIdx--;
    }
    logs = allEntries.slice(startIdx);

    // Keep latest prior session per exercise absent from the window
    const inWindowEx = new Set();
    logs.forEach(function (r) { inWindowEx.add(r[4]); });
    const latestDateByEx = {};
    for (let i = 0; i < startIdx; i++) {
      const ex = allEntries[i][4];
      if (!inWindowEx.has(ex)) {
        latestDateByEx[ex] = allEntries[i][1];
      }
    }
    for (let i = 0; i < startIdx; i++) {
      const ex = allEntries[i][4];
      if (latestDateByEx[ex] && allEntries[i][1] === latestDateByEx[ex]) {
        priorLastLogs.push(allEntries[i]);
      }
    }
  }

  return {
    logs: logs,
    priorLastLogs: priorLastLogs,
    legacyCardio: legacyCardio,
    truncated: truncated,
    windowStartIso: windowStartIso,
    totalLogRows: allEntries.length,
  };
}

function parseCardioRowsCompact_(rows, tz, legacyCardio) {
  const byId = {};
  const list = [];

  if (rows && rows.length >= 2) {
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const entryId = String(row[0] || '').trim();
      const dateIso = normalizeDateIso_(row[2], tz);
      const sessionType = String(row[4] || '').trim();
      if (!entryId && !dateIso) continue;
      const id = entryId || ('cardio_' + r);
      const rec = [
        id,
        dateIso,
        String(row[3] || '').trim(),
        sessionType || 'Zone 2',
        String(row[5] || '').trim() || 'Other',
        toNumOrEmpty_(row[6]),
        toNumOrEmpty_(row[7]),
        String(row[8] || '').trim(),
        toNumOrEmpty_(row[9]),
        toNumOrEmpty_(row[10]),
        String(row[11] || '').trim(),
        String(row[12] || '').trim(),
      ];
      byId[id] = true;
      list.push(rec);
    }
  }

  (legacyCardio || []).forEach(function (rec) {
    if (!byId[rec[0]]) {
      byId[rec[0]] = true;
      list.push(rec);
    }
  });

  list.sort(function (a, b) {
    return a[1] < b[1] ? -1 : (a[1] > b[1] ? 1 : 0);
  });

  return list;
}

function parseCheckInRowsCompact_(rows, tz) {
  const byDate = {};
  if (!rows || rows.length < 2) return [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const dateIso = normalizeDateIso_(row[2], tz);
    if (!dateIso) continue;
    byDate[dateIso] = [
      String(row[0] || '').trim() || ('checkin_' + dateIso),
      dateIso,
      String(row[3] || '').trim(),
      toNumOrEmpty_(row[4]),
      toNumOrEmpty_(row[5]),
      String(row[6] || '').trim(),
      String(row[7] || '').trim(),
      row.length > 8 ? String(row[8] || '').trim() : '',
    ];
  }

  return Object.keys(byDate).sort().map(function (d) { return byDate[d]; });
}

/* =========================================================================
 * Sheet Helpers & API Handlers
 * ========================================================================= */

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else {
    const lastCol = sheet.getLastColumn();
    if (lastCol < headers.length) {
      const missing = headers.slice(lastCol);
      sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
    }
  }
  return sheet;
}

function getAppState(clientDateIso) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone ? (ss.getSpreadsheetTimeZone() || DEFAULT_TIMEZONE) : DEFAULT_TIMEZONE;
  const now = new Date();
  const todayIso =
    clientDateIso && /^\d{4}-\d{2}-\d{2}$/.test(clientDateIso)
      ? clientDateIso
      : Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const parts = todayIso.split('-').map(Number);
  const todayDay = DAYS_OF_WEEK[new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0).getDay()];

  const configSheet = ss.getSheetByName(CONFIG_SHEET_NAME);
  const configRows = configSheet && configSheet.getLastRow() > 0 ? configSheet.getDataRange().getValues() : [];
  const baseConfig = parseConfigRows_(configRows);

  const scheduleSheet = ss.getSheetByName(SCHEDULE_SHEET_NAME);
  const scheduleRows = scheduleSheet && scheduleSheet.getLastRow() > 0 ? scheduleSheet.getDataRange().getValues() : [];
  const parsedSchedule = parseScheduleRows_(scheduleRows, baseConfig.gyms);

  const logSheet = ensureSheet_(ss, LOG_SHEET_NAME, LOG_HEADERS);
  const logRows = logSheet.getLastRow() > 0 ? logSheet.getDataRange().getValues() : [];
  const parsedLogs = parseLogRowsCompact_(logRows, tz, parsedSchedule.cardioExerciseNames, BOOT_LOG_LIMIT);

  const cardioSheet = ensureSheet_(ss, CARDIO_SHEET_NAME, CARDIO_HEADERS);
  const cardioRows = cardioSheet.getLastRow() > 0 ? cardioSheet.getDataRange().getValues() : [];
  const cardio = parseCardioRowsCompact_(cardioRows, tz, parsedLogs.legacyCardio);

  const checkinSheet = ensureSheet_(ss, CHECKIN_SHEET_NAME, CHECKIN_HEADERS);
  const checkinRows = checkinSheet.getLastRow() > 0 ? checkinSheet.getDataRange().getValues() : [];
  const checkIns = parseCheckInRowsCompact_(checkinRows, tz);

  const mergedConfig = Object.assign({}, baseConfig, {
    barbellExercises: parsedSchedule.barbellExercises,
    gymMachineExercises: parsedSchedule.gymMachineExercises,
    gymCues: parsedSchedule.gymCues,
    categoryOrder: parsedSchedule.categoryOrder,
  });

  return {
    apiVersion: API_VERSION,
    sheetName: ss.getName(),
    scheduleColumnName: parsedSchedule.scheduleColumnName,
    categoryOrder: parsedSchedule.categoryOrder,
    config: mergedConfig,
    todayIso: todayIso,
    todayDay: todayDay,
    allExercises: parsedSchedule.allExercises,
    logCols: ['entryId', 'date', 'day', 'category', 'exercise', 'set', 'weight', 'reps', 'duration', 'notes', 'gym', 'rir'],
    logs: parsedLogs.logs,
    priorLastLogs: parsedLogs.priorLastLogs,
    logsTruncated: parsedLogs.truncated,
    windowStartIso: parsedLogs.windowStartIso,
    cardioCols: ['entryId', 'date', 'day', 'sessionType', 'modality', 'durationMin', 'avgHr', 'outputLoad', 'distanceMi', 'hrDriftPct', 'gym', 'notes'],
    cardio: cardio,
    checkInCols: ['entryId', 'date', 'day', 'pfPain', 'bodyweight', 'snacks', 'notes', 'lumbarFeel'],
    checkIns: checkIns,
    serverTimeIso: now.toISOString(),
  };
}

/**
 * Lightweight targeted fetch for dates older than the boot window.
 */
function getDateSlice(targetDateIso) {
  if (!targetDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateIso)) {
    throw new Error('Invalid date (expected YYYY-MM-DD)');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone ? (ss.getSpreadsheetTimeZone() || DEFAULT_TIMEZONE) : DEFAULT_TIMEZONE;

  const logSheet = ensureSheet_(ss, LOG_SHEET_NAME, LOG_HEADERS);
  const logRows = logSheet.getLastRow() > 0 ? logSheet.getDataRange().getValues() : [];
  const parsedLogs = parseLogRowsCompact_(logRows, tz, new Set(), 999999);
  const logsForDate = parsedLogs.logs.filter(function (r) { return r[1] === targetDateIso; });

  const cardioSheet = ensureSheet_(ss, CARDIO_SHEET_NAME, CARDIO_HEADERS);
  const cardioRows = cardioSheet.getLastRow() > 0 ? cardioSheet.getDataRange().getValues() : [];
  const cardioForDate = parseCardioRowsCompact_(cardioRows, tz, parsedLogs.legacyCardio)
    .filter(function (r) { return r[1] === targetDateIso; });

  const checkinSheet = ensureSheet_(ss, CHECKIN_SHEET_NAME, CHECKIN_HEADERS);
  const checkinRows = checkinSheet.getLastRow() > 0 ? checkinSheet.getDataRange().getValues() : [];
  const checkInForDate = parseCheckInRowsCompact_(checkinRows, tz)
    .find(function (r) { return r[1] === targetDateIso; }) || null;

  return {
    date: targetDateIso,
    logs: logsForDate,
    cardio: cardioForDate,
    checkIn: checkInForDate,
    serverTimeIso: new Date().toISOString(),
  };
}

/* =========================================================================
 * Batched Idempotent Mutation Engine
 * ========================================================================= */

function buildIdMap_(sheet) {
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    const id = String(ids[i][0] || '').trim();
    if (id) map[id] = i + 2;
  }
  return map;
}

/**
 * Applies collapsed upsert/delete mutations to a single sheet:
 * - 1 column-A read per touched sheet
 * - In-place updates for existing rows
 * - Single batched setValues() call for all appended rows
 * - Bottom-up row deletion (descending index order, zero ID map rebuilds)
 */
function applySheetPlan_(sheet, colCount, opsById) {
  const ids = Object.keys(opsById);
  if (!ids.length) return 0;

  const idMap = buildIdMap_(sheet);
  const appends = [];
  const deleteRows = [];
  let applied = 0;

  ids.forEach(function (id) {
    const op = opsById[id];
    const existingRow = idMap[id];
    if (op.kind === 'upsert') {
      if (existingRow) {
        sheet.getRange(existingRow, 1, 1, colCount).setValues([op.values]);
      } else {
        appends.push(op.values);
      }
      applied++;
    } else if (op.kind === 'delete') {
      if (existingRow) {
        deleteRows.push(existingRow);
      }
      applied++;
    }
  });

  if (appends.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, appends.length, colCount).setValues(appends);
  }

  if (deleteRows.length > 0) {
    deleteRows.sort(function (a, b) { return b - a; });
    for (let i = 0; i < deleteRows.length; i++) {
      sheet.deleteRow(deleteRows[i]);
    }
  }

  return applied;
}

function syncMutations(mutations) {
  if (!mutations || !mutations.length) {
    return { ok: true, appliedCount: 0, serverTimeIso: new Date().toISOString() };
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(15000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const logOps = {};
    const cardioOps = {};
    const checkinOps = {};

    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (!m || !m.type) continue;

      if (m.type === 'upsert_log' && m.entry && m.entry.entryId) {
        const e = m.entry;
        logOps[String(e.entryId)] = {
          kind: 'upsert',
          values: [
            String(e.entryId),
            e.timestamp || new Date().toISOString(),
            String(e.date || ''),
            String(e.day || ''),
            String(e.category || ''),
            String(e.exercise || ''),
            e.set === '' || e.set === null || e.set === undefined ? 1 : Number(e.set),
            toNumOrEmpty_(e.weight),
            toNumOrEmpty_(e.reps),
            toNumOrEmpty_(e.duration),
            String(e.notes || ''),
            String(e.gym || ''),
            String(e.rir || ''),
          ],
        };
      } else if (m.type === 'delete_log' && m.entryId) {
        logOps[String(m.entryId)] = { kind: 'delete' };
      } else if (m.type === 'upsert_cardio' && m.entry && m.entry.entryId) {
        const c = m.entry;
        cardioOps[String(c.entryId)] = {
          kind: 'upsert',
          values: [
            String(c.entryId),
            c.timestamp || new Date().toISOString(),
            String(c.date || ''),
            String(c.day || ''),
            String(c.sessionType || c.exercise || 'Zone 2'),
            String(c.modality || ''),
            toNumOrEmpty_(c.durationMin),
            toNumOrEmpty_(c.avgHr),
            String(c.outputLoad || ''),
            toNumOrEmpty_(c.distanceMi),
            toNumOrEmpty_(c.hrDriftPct),
            String(c.gym || ''),
            String(c.notes || ''),
          ],
        };
      } else if (m.type === 'delete_cardio' && m.entryId) {
        cardioOps[String(m.entryId)] = { kind: 'delete' };
      } else if (m.type === 'upsert_checkin' && m.checkin && m.checkin.entryId) {
        const ci = m.checkin;
        checkinOps[String(ci.entryId)] = {
          kind: 'upsert',
          values: [
            String(ci.entryId),
            ci.timestamp || new Date().toISOString(),
            String(ci.date || ''),
            String(ci.day || ''),
            toNumOrEmpty_(ci.pfPain),
            toNumOrEmpty_(ci.bodyweight),
            String(ci.snacks || ''),
            String(ci.notes || ''),
            String(ci.lumbarFeel || ''),
          ],
        };
      }
    }

    let appliedCount = 0;
    if (Object.keys(logOps).length > 0) {
      const logSheet = ensureSheet_(ss, LOG_SHEET_NAME, LOG_HEADERS);
      appliedCount += applySheetPlan_(logSheet, LOG_HEADERS.length, logOps);
    }
    if (Object.keys(cardioOps).length > 0) {
      const cardioSheet = ensureSheet_(ss, CARDIO_SHEET_NAME, CARDIO_HEADERS);
      appliedCount += applySheetPlan_(cardioSheet, CARDIO_HEADERS.length, cardioOps);
    }
    if (Object.keys(checkinOps).length > 0) {
      const checkinSheet = ensureSheet_(ss, CHECKIN_SHEET_NAME, CHECKIN_HEADERS);
      appliedCount += applySheetPlan_(checkinSheet, CHECKIN_HEADERS.length, checkinOps);
    }

    SpreadsheetApp.flush();
    return {
      ok: true,
      appliedCount: appliedCount,
      serverTimeIso: new Date().toISOString(),
    };
  } finally {
    lock.releaseLock();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    API_VERSION,
    DAYS_OF_WEEK,
    LOG_HEADERS,
    CARDIO_HEADERS,
    CHECKIN_HEADERS,
    CONFIG_HEADERS,
    DEFAULT_UI_CONFIG,
    constantTimeEqual_,
    parseConfigRows_,
    findScheduleColumnIndex_,
    findHeaderIndex_,
    parseExerciseTags_,
    resolveModeFromSpec_,
    parseGymCuesFromText_,
    inferFallbackMode_,
    inferFallbackSets_,
    parseScheduleRows_,
    parseLogRowsCompact_,
    parseCardioRowsCompact_,
    parseCheckInRowsCompact_,
    applySheetPlan_,
    getAppState,
    getDateSlice,
    syncMutations,
    getMondayIso_,
    addDaysIso_,
  };
}
