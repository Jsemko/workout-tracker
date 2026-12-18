/**
 * Pure domain logic, v2/v3 payload normalization, strength/cardio metrics,
 * and single-source-of-truth client store selectors.
 * Zero DOM dependencies — directly importable in Node tests.
 */

export const APP_VERSION = 'v3.3';
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DEFAULT_CAT_ORDER = [
  'Heavy',
  'Lower Body',
  'Upper Body',
  'Running Core',
  'Core',
  'Mobility & Rotation',
  'Shoulder & Posture',
  'Foot & Ankle',
  'Cardio',
  'Calves',
  'Suggested',
  'Runs',
  'Ad-Hoc',
];

export const DEFAULT_CONFIG = {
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
 * Date Utilities
 * ========================================================================= */

export function localDateIso(now = new Date()) {
  return (
    now.getFullYear() + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' +
    String(now.getDate()).padStart(2, '0')
  );
}

export function addDaysIso(isoDate, deltaDays) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return (
    dt.getUTCFullYear() + '-' +
    String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(dt.getUTCDate()).padStart(2, '0')
  );
}

export function daysBetweenIso(aIso, bIso) {
  const pa = String(aIso || '').split('-').map(Number);
  const pb = String(bIso || '').split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return 0;
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((tb - ta) / 86400000);
}

export function dayNameForIso(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return DAYS[new Date().getDay()];
  const dt = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return DAYS[dt.getDay()];
}

export function getSundayIso(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  return addDaysIso(isoDate, -dow);
}

export function getMondayIso(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay();
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  return addDaysIso(isoDate, offsetToMon);
}

export function formatShortDate(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-').map(Number);
  if (parts.length !== 3) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatShortDateWithWeekday(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-').map(Number);
  if (parts.length !== 3) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeDomKey(str) {
  return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

/* =========================================================================
 * Exercise Classification, Barbell Plates & Gym Helpers
 * ========================================================================= */

/**
 * Resolves logging mode while respecting explicit Sheet1 Mode specifications.
 * Only falls back to category/name heuristics when modeExplicit is not true
 * and mode is missing or legacy default 'check'.
 */
export function resolveMode(ex) {
  if (!ex) return 'check';
  const m = String(ex.mode || '').trim().toLowerCase();
  const name = String(ex.name || '').trim();
  const valid = m === 'weighted' || m === 'reps' || m === 'timed' || m === 'check' || m === 'cardio';

  if (ex.modeExplicit && valid) return m;
  if (m === 'weighted' || m === 'cardio' || m === 'timed') return m;
  if (/^glute bridge$/i.test(name)) return 'timed';
  if (m === 'reps') return m;

  const cat = String(ex.category || '');
  if (cat === 'Cardio' || cat === 'Runs') return 'cardio';
  if (/plank|hang|hold|isometric/i.test(name) && !/clamshell/i.test(name)) return 'timed';
  if (cat === 'Heavy' || cat === 'Lower Body' || cat === 'Upper Body' || cat === 'Calves') return 'weighted';
  if (cat === 'Foot & Ankle') return /tibialis|toe|arch|short foot/i.test(name) ? 'check' : 'weighted';
  if (cat === 'Shoulder & Posture') {
    return /cable|rotation|face pull|dumbbell|kettlebell|press|fly/i.test(name) && !/y-t-w|ytw/i.test(name)
      ? 'weighted'
      : 'check';
  }
  if (cat === 'Mobility & Rotation') {
    return /weighted|cable|dumbbell|kettlebell|barbell|landmine/i.test(name) ? 'weighted' : 'check';
  }
  if (cat === 'Core' || cat === 'Running Core' || /twist/i.test(name)) return 'reps';
  return 'check';
}

export function isMultiSetMode(mode) {
  return mode === 'weighted' || mode === 'reps' || mode === 'timed';
}

export function computeBarbellPlates(totalLb, barLb = 45) {
  const bar = Number(barLb) || 45;
  const w = Number(totalLb);
  if (!w || isNaN(w) || w <= 0) return null;
  if (w < bar) {
    return { perSide: 0, plates: [], text: w + ' lb (< ' + bar + ' lb bar)' };
  }
  if (w === bar) {
    return { perSide: 0, plates: [], text: 'Empty bar (' + bar + ' lb)' };
  }
  const perSide = Math.round(((w - bar) / 2) * 100) / 100;
  const avail = [45, 35, 25, 10, 5, 2.5];
  let rem = perSide;
  const plates = [];
  for (let i = 0; i < avail.length; i++) {
    const p = avail[i];
    while (rem + 0.001 >= p) {
      plates.push(p);
      rem = Math.round((rem - p) * 100) / 100;
    }
  }
  if (rem >= 0.25) plates.push(rem);
  const plateText = plates.length ? ' (' + plates.join('+') + ')' : '';
  return {
    perSide,
    plates,
    text: perSide + '/side' + plateText,
  };
}

export function mergeConfig(serverConfig) {
  const sc = serverConfig || {};
  return {
    appTitle: sc.appTitle || DEFAULT_CONFIG.appTitle,
    checkinLabels: Object.assign({}, DEFAULT_CONFIG.checkinLabels, sc.checkinLabels || {}),
    cardioModalities: Array.isArray(sc.cardioModalities) && sc.cardioModalities.length
      ? sc.cardioModalities
      : DEFAULT_CONFIG.cardioModalities,
    bandOptions: Array.isArray(sc.bandOptions) && sc.bandOptions.length
      ? sc.bandOptions
      : DEFAULT_CONFIG.bandOptions,
    rirOptions: Array.isArray(sc.rirOptions) && sc.rirOptions.length
      ? sc.rirOptions
      : DEFAULT_CONFIG.rirOptions,
    barbellBarWeight: Number(sc.barbellBarWeight) || DEFAULT_CONFIG.barbellBarWeight,
    barbellExercises: Array.isArray(sc.barbellExercises) ? sc.barbellExercises : DEFAULT_CONFIG.barbellExercises,
    gyms: Array.isArray(sc.gyms) ? sc.gyms : DEFAULT_CONFIG.gyms,
    gymMachineExercises: Array.isArray(sc.gymMachineExercises)
      ? sc.gymMachineExercises
      : DEFAULT_CONFIG.gymMachineExercises,
    gymCues: sc.gymCues && typeof sc.gymCues === 'object' ? sc.gymCues : DEFAULT_CONFIG.gymCues,
    quickAdHoc: Array.isArray(sc.quickAdHoc) && sc.quickAdHoc.length
      ? sc.quickAdHoc
      : DEFAULT_CONFIG.quickAdHoc,
    categoryOrder: Array.isArray(sc.categoryOrder) && sc.categoryOrder.length
      ? sc.categoryOrder
      : DEFAULT_CAT_ORDER,
  };
}

export function isBarbellExercise(ex, cfg) {
  if (!ex) return false;
  if (ex.loadBasis === 'barbell_total') return true;
  if (Array.isArray(ex.tags) && ex.tags.includes('barbell')) return true;
  if (cfg && Array.isArray(cfg.barbellExercises) && cfg.barbellExercises.length) {
    return cfg.barbellExercises.includes(ex.name);
  }
  return ex.category === 'Heavy';
}

export function isGymMachineExercise(ex, cfg) {
  if (!ex) return false;
  if (Array.isArray(ex.tags) && (ex.tags.includes('machine') || ex.tags.includes('cable'))) return true;
  const list = (cfg && cfg.gymMachineExercises) || [];
  return list.length > 0 && list.includes(ex.name);
}

export function isBandExercise(ex) {
  if (!ex) return false;
  return Boolean(ex.isBand || ex.loadBasis === 'band' || (Array.isArray(ex.tags) && ex.tags.includes('band')));
}

export function getActiveGym(cfg, gymByDate, isoDate, dayName) {
  const gyms = (cfg && cfg.gyms) || [];
  if (!gyms.length) return null;
  const savedId = gymByDate && gymByDate[isoDate];
  if (savedId) {
    const found = gyms.find((g) => g.id === savedId);
    if (found) return found;
  }
  const byDay = gyms.find((g) => Array.isArray(g.defaultDays) && g.defaultDays.includes(dayName));
  return byDay || gyms[0];
}

export function getEffectiveCue(ex, cfg, activeGym) {
  if (activeGym && cfg && cfg.gymCues && cfg.gymCues[ex.name] && cfg.gymCues[ex.name][activeGym.id]) {
    return cfg.gymCues[ex.name][activeGym.id];
  }
  return (ex && ex.cue) || '';
}

export function noteMatchesGym(noteText, gym) {
  if (!noteText || !gym || !Array.isArray(gym.matchPatterns)) return false;
  const s = String(noteText);
  return gym.matchPatterns.some((pat) => {
    try {
      return new RegExp(pat, 'i').test(s);
    } catch {
      return false;
    }
  });
}

export function resolveEntryGymId(entry, gyms) {
  if (!entry) return '';
  if (entry.gym) return String(entry.gym).trim();
  if (!Array.isArray(gyms) || !gyms.length || !entry.notes) return '';
  for (const g of gyms) {
    if (noteMatchesGym(entry.notes, g)) return g.id;
  }
  return '';
}

/* =========================================================================
 * Cardio Note Helpers (Legacy Compatibility + Output Efficiency Parsing)
 * ========================================================================= */

export function parseCardioNote(raw, defaultModality = 'Run') {
  const out = { modality: defaultModality, avgHr: '', outputLoad: '', note: '' };
  if (!raw) return out;
  const mMod = raw.match(/Modality:\s*([^|]+)/i);
  const mHr = raw.match(/HR:\s*(\d+)/i);
  const mNote = raw.match(/Note:\s*(.+)$/i);
  if (mMod) out.modality = mMod[1].trim();
  if (mHr) out.avgHr = mHr[1].trim();
  if (mNote) {
    const rest = mNote[1].trim();
    if (/^(?:Resistance|Res|Level|Watts?)\s*[:=]?\s*\d/i.test(rest)) {
      out.outputLoad = rest;
    } else {
      out.note = rest;
    }
  } else if (!mMod && !mHr) {
    out.note = raw;
  }
  return out;
}

export function buildLegacyCardioNote(entry) {
  const parts = ['Modality: ' + (entry.modality || 'Cardio')];
  if (entry.avgHr !== '' && entry.avgHr != null) parts.push('HR: ' + entry.avgHr + ' bpm');
  const tail = [
    entry.outputLoad || '',
    entry.distanceMi !== '' && entry.distanceMi != null ? (entry.distanceMi + ' mi') : '',
    entry.hrDriftPct !== '' && entry.hrDriftPct != null ? ('Drift ' + entry.hrDriftPct + '%') : '',
    entry.notes || '',
  ].filter(Boolean).join('; ');
  if (tail) parts.push('Note: ' + tail);
  return parts.join(' | ');
}

export function parseNumericOutput(outputLoad) {
  const s = String(outputLoad || '').trim();
  if (!s) return null;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

/* =========================================================================
 * Unified v3 + Legacy v2 Payload Normalization
 * ========================================================================= */

function unpackTupleRow(cols, row) {
  const obj = {};
  for (let i = 0; i < cols.length; i++) {
    obj[cols[i]] = row[i] === undefined ? '' : row[i];
  }
  return obj;
}

export function buildScheduleByDay(allExercises, legacyScheduleByDay) {
  const out = {};
  DAYS.forEach((d) => { out[d] = []; });

  if (legacyScheduleByDay) {
    DAYS.forEach((d) => {
      out[d] = (legacyScheduleByDay[d] || []).map((e) => Object.assign({}, e));
    });
    return out;
  }

  (allExercises || []).forEach((ex) => {
    const days = Array.isArray(ex.days) ? ex.days : [];
    days.forEach((day) => {
      if (!out[day]) return;
      const modeOverride = ex.dayModes && ex.dayModes[day];
      out[day].push(
        modeOverride
          ? Object.assign({}, ex, { mode: modeOverride })
          : Object.assign({}, ex)
      );
    });
  });

  return out;
}

/**
 * Normalizes either a v3 compact backend response OR a legacy v2 backend response
 * into one canonical client store shape:
 * { apiVersion, isLegacyBackend, sheetName, scheduleColumnName, categoryOrder, config,
 *   todayIso, todayDay, allExercises, catalogByName, scheduleByDay,
 *   logs, priorLastLogs, logsTruncated, windowStartIso, cardio, checkIns }
 */
export function normalizeServerPayload(raw) {
  if (!raw) return null;
  if (raw._normalized === true) {
    const config = mergeConfig(raw.config);
    const allExercises = (raw.allExercises || []).map((e) => Object.assign({}, e));
    const catalogByName = {};
    allExercises.forEach((e) => { catalogByName[e.name] = e; });
    return Object.assign({}, raw, {
      _normalized: true,
      config,
      allExercises,
      catalogByName,
      scheduleByDay: buildScheduleByDay(allExercises, raw.scheduleByDay || null),
      logs: (raw.logs || []).map((l) => Object.assign({}, l)),
      priorLastLogs: (raw.priorLastLogs || []).map((l) => Object.assign({}, l)),
      cardio: (raw.cardio || []).map((c) => Object.assign({}, c)),
      checkIns: (raw.checkIns || []).map((c) => Object.assign({}, c)),
    });
  }
  const config = mergeConfig(raw.config);
  const categoryOrder = Array.isArray(raw.categoryOrder) && raw.categoryOrder.length
    ? raw.categoryOrder
    : config.categoryOrder;
  const allExercises = (raw.allExercises || []).map((e) => Object.assign({}, e));
  const catalogByName = {};
  allExercises.forEach((e) => { catalogByName[e.name] = e; });

  if (Number(raw.apiVersion) >= 3) {
    const logCols = raw.logCols || ['entryId', 'date', 'day', 'category', 'exercise', 'set', 'weight', 'reps', 'duration', 'notes', 'gym', 'rir'];
    const cardioCols = raw.cardioCols || ['entryId', 'date', 'day', 'sessionType', 'modality', 'durationMin', 'avgHr', 'outputLoad', 'distanceMi', 'hrDriftPct', 'gym', 'notes'];
    const checkInCols = raw.checkInCols || ['entryId', 'date', 'day', 'pfPain', 'bodyweight', 'snacks', 'notes', 'lumbarFeel'];

    const logs = (raw.logs || []).map((row) =>
      Array.isArray(row) ? unpackTupleRow(logCols, row) : Object.assign({}, row)
    );
    const priorLastLogs = (raw.priorLastLogs || []).map((row) =>
      Array.isArray(row) ? unpackTupleRow(logCols, row) : Object.assign({}, row)
    );
    const cardio = (raw.cardio || []).map((row) =>
      Array.isArray(row) ? unpackTupleRow(cardioCols, row) : Object.assign({}, row)
    );
    const checkIns = (raw.checkIns || []).map((row) =>
      Array.isArray(row) ? unpackTupleRow(checkInCols, row) : Object.assign({}, row)
    );

    return {
      _normalized: true,
      apiVersion: Number(raw.apiVersion),
      isLegacyBackend: false,
      sheetName: raw.sheetName || 'Google Sheet',
      scheduleColumnName: raw.scheduleColumnName || 'Day Of Week',
      categoryOrder,
      config,
      todayIso: raw.todayIso || localDateIso(),
      todayDay: raw.todayDay || dayNameForIso(raw.todayIso || localDateIso()),
      allExercises,
      catalogByName,
      scheduleByDay: buildScheduleByDay(allExercises, raw.scheduleByDay || null),
      logs,
      priorLastLogs,
      logsTruncated: Boolean(raw.logsTruncated),
      windowStartIso: raw.windowStartIso || '',
      cardio,
      checkIns,
    };
  }

  // Legacy v2 payload adapter so the PWA keeps working before Code.gs is updated
  const logById = {};
  const cardioByKey = {};
  const cardioNames = new Set(
    allExercises.filter((e) => resolveMode(e) === 'cardio').map((e) => e.name)
  );
  cardioNames.add('Zone 2');
  cardioNames.add('Interval');

  const ingestLegacyLog = (e) => {
    if (!e || !e.exercise) return;
    const catLower = String(e.category || '').toLowerCase();
    const isCardio = catLower === 'cardio' || catLower === 'runs' || cardioNames.has(e.exercise);
    const id = e.entryId || ('leg_' + e.date + '_' + e.exercise + '_' + (e.set || 1));
    if (isCardio) {
      const parsed = parseCardioNote(e.notes, config.cardioModalities[0] || 'Run');
      cardioByKey[e.date + '::' + e.exercise] = {
        entryId: id,
        date: e.date,
        day: e.day || dayNameForIso(e.date),
        sessionType: e.exercise,
        modality: parsed.modality,
        durationMin: e.duration ? Math.round(Number(e.duration) / 60) : '',
        avgHr: parsed.avgHr !== '' ? Number(parsed.avgHr) : '',
        outputLoad: parsed.outputLoad,
        distanceMi: '',
        hrDriftPct: '',
        gym: resolveEntryGymId(e, config.gyms),
        notes: parsed.note,
      };
      return;
    }
    logById[id] = {
      entryId: id,
      date: e.date,
      day: e.day || dayNameForIso(e.date),
      category: e.category || '',
      exercise: e.exercise,
      set: e.set === '' || e.set == null ? 1 : Number(e.set),
      weight: e.weight === '' || e.weight == null ? '' : Number(e.weight),
      reps: e.reps === '' || e.reps == null ? '' : Number(e.reps),
      duration: e.duration === '' || e.duration == null ? '' : Number(e.duration),
      notes: String(e.notes || ''),
      gym: resolveEntryGymId(e, config.gyms),
      rir: '',
    };
  };

  // Ingest exerciseHistory first (lowest detail), then recentSessions, then todayLogs (highest detail)
  const eh = raw.exerciseHistory || {};
  Object.keys(eh).forEach((exName) => {
    const cat = (catalogByName[exName] && catalogByName[exName].category) || '';
    (eh[exName] || []).forEach((sess) => {
      (sess.sets || []).forEach((s, idx) => {
        ingestLegacyLog({
          entryId: 'eh_' + sess.date + '_' + exName + '_' + (s.set || idx + 1),
          date: sess.date,
          day: sess.day,
          category: cat,
          exercise: exName,
          set: s.set || idx + 1,
          weight: s.weight,
          reps: s.reps,
          duration: s.duration,
          notes: s.notes,
        });
      });
    });
  });

  // Replace any date present in recentSessions with real entryIds
  const detailedDates = new Set();
  (raw.recentSessions || []).forEach((sess) => {
    detailedDates.add(sess.date);
    Object.keys(logById).forEach((k) => {
      if (k.startsWith('eh_' + sess.date + '_')) delete logById[k];
    });
    (sess.exercises || []).forEach((ex) => {
      (ex.sets || []).forEach((s) => ingestLegacyLog(s));
    });
  });

  if (raw.todayIso) {
    detailedDates.add(raw.todayIso);
    Object.keys(logById).forEach((k) => {
      if (k.startsWith('eh_' + raw.todayIso + '_')) delete logById[k];
    });
    (raw.todayLogs || []).forEach(ingestLegacyLog);
  }

  (raw.cardioLog || []).forEach((c) => {
    const key = c.date + '::' + c.exercise;
    if (!cardioByKey[key]) {
      cardioByKey[key] = {
        entryId: 'cardio_' + c.date + '_' + c.exercise,
        date: c.date,
        day: c.day || dayNameForIso(c.date),
        sessionType: c.exercise || 'Zone 2',
        modality: c.modality || 'Cardio',
        durationMin: c.durationMin || '',
        avgHr: c.avgHr || '',
        outputLoad: '',
        distanceMi: '',
        hrDriftPct: '',
        gym: '',
        notes: c.notes || '',
      };
    }
  });

  const ciByDate = {};
  (raw.recentCheckIns || []).forEach((c) => {
    if (c && c.date) ciByDate[c.date] = Object.assign({ lumbarFeel: '' }, c);
  });
  if (raw.lastCheckIn && raw.lastCheckIn.date && !ciByDate[raw.lastCheckIn.date]) {
    ciByDate[raw.lastCheckIn.date] = Object.assign({ lumbarFeel: '' }, raw.lastCheckIn);
  }
  if (raw.todayCheckIn && raw.todayCheckIn.date) {
    ciByDate[raw.todayCheckIn.date] = Object.assign({ lumbarFeel: '' }, raw.todayCheckIn);
  }

  const logs = Object.values(logById).sort((a, b) =>
    a.date !== b.date ? a.date.localeCompare(b.date) : (a.set || 0) - (b.set || 0)
  );
  const cardio = Object.values(cardioByKey).sort((a, b) => a.date.localeCompare(b.date));
  const checkIns = Object.values(ciByDate).sort((a, b) => a.date.localeCompare(b.date));

  return {
    _normalized: true,
    apiVersion: 2,
    isLegacyBackend: true,
    sheetName: raw.sheetName || 'Google Sheet',
    scheduleColumnName: raw.scheduleColumnName || 'Schedule',
    categoryOrder,
    config,
    todayIso: raw.todayIso || localDateIso(),
    todayDay: raw.todayDay || dayNameForIso(raw.todayIso || localDateIso()),
    allExercises,
    catalogByName,
    scheduleByDay: buildScheduleByDay(allExercises, raw.scheduleByDay || null),
    logs,
    priorLastLogs: [],
    logsTruncated: true,
    windowStartIso: '',
    cardio,
    checkIns,
  };
}

/**
 * Drops all non-dirty workoutDrafts when fresh server state arrives so stale
 * drafts initialized from localStorage CACHE_KEY never shadow newly synced logs.
 */
export function pruneStaleDrafts(workoutDrafts) {
  const next = {};
  Object.keys(workoutDrafts || {}).forEach((k) => {
    if (workoutDrafts[k] && workoutDrafts[k]._dirty) {
      next[k] = workoutDrafts[k];
    }
  });
  return next;
}

/**
 * Merges a targeted getDateSlice response into an existing normalized store.
 */
export function mergeDateSliceIntoStore(store, slice) {
  if (!store || !slice || !slice.date) return store;
  const iso = slice.date;
  const logCols = ['entryId', 'date', 'day', 'category', 'exercise', 'set', 'weight', 'reps', 'duration', 'notes', 'gym', 'rir'];
  const cardioCols = ['entryId', 'date', 'day', 'sessionType', 'modality', 'durationMin', 'avgHr', 'outputLoad', 'distanceMi', 'hrDriftPct', 'gym', 'notes'];
  const checkInCols = ['entryId', 'date', 'day', 'pfPain', 'bodyweight', 'snacks', 'notes', 'lumbarFeel'];

  const nextLogs = store.logs.filter((l) => l.date !== iso);
  (slice.logs || []).forEach((r) => nextLogs.push(Array.isArray(r) ? unpackTupleRow(logCols, r) : Object.assign({}, r)));
  nextLogs.sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : (a.set || 0) - (b.set || 0)));

  const nextCardio = store.cardio.filter((c) => c.date !== iso);
  (slice.cardio || []).forEach((r) => nextCardio.push(Array.isArray(r) ? unpackTupleRow(cardioCols, r) : Object.assign({}, r)));
  nextCardio.sort((a, b) => a.date.localeCompare(b.date));

  const nextCheckIns = store.checkIns.filter((c) => c.date !== iso);
  if (slice.checkIn) {
    nextCheckIns.push(Array.isArray(slice.checkIn) ? unpackTupleRow(checkInCols, slice.checkIn) : Object.assign({}, slice.checkIn));
    nextCheckIns.sort((a, b) => a.date.localeCompare(b.date));
  }

  return Object.assign({}, store, {
    logs: nextLogs,
    cardio: nextCardio,
    checkIns: nextCheckIns,
  });
}

/**
 * Returns a derived store with all queued mutations overlaid on top of server state.
 * Because every view reads from this projected store, Feed, History, Trends, and Analytics
 * stay 100% consistent immediately on every tap.
 */
export function applyMutationsToStore(baseStore, queue) {
  if (!baseStore) return null;
  if (!Array.isArray(queue) || queue.length === 0) return baseStore;

  const logs = baseStore.logs.slice();
  const cardio = baseStore.cardio.slice();
  const checkIns = baseStore.checkIns.slice();

  for (const mut of queue) {
    if (!mut || !mut.type) continue;
    if (mut.type === 'upsert_log' && mut.entry && mut.entry.entryId) {
      const idx = logs.findIndex((l) => l.entryId === mut.entry.entryId);
      const clean = Object.assign({ gym: '', rir: '' }, mut.entry);
      if (idx >= 0) logs[idx] = clean;
      else logs.push(clean);
    } else if (mut.type === 'delete_log' && mut.entryId) {
      const idx = logs.findIndex((l) => l.entryId === mut.entryId);
      if (idx >= 0) logs.splice(idx, 1);
    } else if (mut.type === 'upsert_cardio' && mut.entry && mut.entry.entryId) {
      const idx = cardio.findIndex((c) => c.entryId === mut.entry.entryId);
      const clean = Object.assign({ outputLoad: '', distanceMi: '', hrDriftPct: '', gym: '', notes: '' }, mut.entry);
      if (idx >= 0) cardio[idx] = clean;
      else cardio.push(clean);
    } else if (mut.type === 'delete_cardio' && mut.entryId) {
      const idx = cardio.findIndex((c) => c.entryId === mut.entryId);
      if (idx >= 0) cardio.splice(idx, 1);
    } else if (mut.type === 'upsert_checkin' && mut.checkin && mut.checkin.date) {
      const idx = checkIns.findIndex((c) => c.date === mut.checkin.date);
      const clean = Object.assign({ lumbarFeel: '' }, mut.checkin);
      if (idx >= 0) checkIns[idx] = clean;
      else checkIns.push(clean);
    }
  }

  logs.sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : (a.set || 0) - (b.set || 0)));
  cardio.sort((a, b) => a.date.localeCompare(b.date));
  checkIns.sort((a, b) => a.date.localeCompare(b.date));

  return Object.assign({}, baseStore, { logs, cardio, checkIns });
}

/* =========================================================================
 * Single-Source View Selectors
 * ========================================================================= */

export function selectDayLogs(store, iso) {
  if (!store) return [];
  return store.logs
    .filter((l) => l.date === iso)
    .sort((a, b) => (a.set || 0) - (b.set || 0));
}

export function selectDayCardio(store, iso) {
  if (!store) return [];
  return store.cardio.filter((c) => c.date === iso);
}

export function selectDayCheckIn(store, iso) {
  if (!store) return null;
  return store.checkIns.find((c) => c.date === iso) || null;
}

export function selectLastCheckInBefore(store, iso) {
  if (!store) return null;
  let best = null;
  for (const c of store.checkIns) {
    if (c.date < iso && (!best || c.date >= best.date)) best = c;
  }
  return best;
}

export function selectLatestBodyweight(store, upToIso) {
  if (!store) return null;
  let best = null;
  for (const c of store.checkIns) {
    if (c.date <= upToIso && c.bodyweight !== '' && c.bodyweight != null && !isNaN(Number(c.bodyweight))) {
      best = Number(c.bodyweight);
    }
  }
  return best;
}

export function selectExerciseSessions(store, exerciseName, upToIso = null) {
  if (!store) return [];
  const exMeta = store.catalogByName[exerciseName];
  const isCardio = exMeta && resolveMode(exMeta) === 'cardio';

  if (isCardio) {
    const byDate = {};
    store.cardio.forEach((c) => {
      if (c.sessionType !== exerciseName) return;
      if (upToIso && c.date > upToIso) return;
      byDate[c.date] = {
        date: c.date,
        day: c.day || dayNameForIso(c.date),
        isCardio: true,
        cardio: c,
        gym: c.gym || '',
        sets: [{
          set: 1,
          weight: '',
          reps: '',
          duration: c.durationMin ? Number(c.durationMin) * 60 : '',
          notes: buildCardioSummary(c),
          gym: c.gym || '',
          rir: '',
        }],
      };
    });
    return Object.keys(byDate).sort().map((d) => byDate[d]);
  }

  const byDate = {};
  const allRows = (store.priorLastLogs || []).concat(store.logs || []);
  const gyms = (store.config && store.config.gyms) || [];

  allRows.forEach((l) => {
    if (l.exercise !== exerciseName) return;
    if (upToIso && l.date > upToIso) return;
    if (!byDate[l.date]) {
      byDate[l.date] = { date: l.date, day: l.day || dayNameForIso(l.date), isCardio: false, sets: [] };
    }
    const existingIdx = byDate[l.date].sets.findIndex((s) => s.entryId && s.entryId === l.entryId);
    const item = {
      entryId: l.entryId,
      set: Number(l.set) || 1,
      weight: l.weight,
      reps: l.reps,
      duration: l.duration,
      notes: l.notes || '',
      gym: resolveEntryGymId(l, gyms),
      rir: l.rir || '',
    };
    if (existingIdx >= 0) byDate[l.date].sets[existingIdx] = item;
    else byDate[l.date].sets.push(item);
  });

  return Object.keys(byDate).sort().map((d) => {
    const sess = byDate[d];
    sess.sets.sort((a, b) => (a.set || 0) - (b.set || 0));
    sess.gym = sess.sets.map((s) => s.gym).find(Boolean) || '';
    return sess;
  });
}

export function selectLastSessionBefore(store, exerciseName, beforeIso, gymId = null) {
  const sessions = selectExerciseSessions(store, exerciseName);
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    if (s.date >= beforeIso) continue;
    if (gymId && s.gym !== gymId) continue;
    return s;
  }
  return null;
}

export function selectRecentSessions(store, upToIso, limit = 25) {
  if (!store) return [];
  const byDate = {};
  const ensureDate = (d, day) => {
    if (!byDate[d]) byDate[d] = { date: d, day: day || dayNameForIso(d), exMap: {} };
    return byDate[d];
  };

  store.logs.forEach((l) => {
    if (!l.date || (upToIso && l.date > upToIso)) return;
    const bucket = ensureDate(l.date, l.day);
    if (!bucket.exMap[l.exercise]) bucket.exMap[l.exercise] = [];
    bucket.exMap[l.exercise].push(l);
  });

  store.cardio.forEach((c) => {
    if (!c.date || (upToIso && c.date > upToIso)) return;
    const bucket = ensureDate(c.date, c.day);
    if (!bucket.exMap[c.sessionType]) bucket.exMap[c.sessionType] = [];
    bucket.exMap[c.sessionType].push({
      set: 1,
      weight: '',
      reps: '',
      duration: c.durationMin ? Number(c.durationMin) * 60 : '',
      notes: buildCardioSummary(c),
      gym: c.gym || '',
      rir: '',
      _isCardio: true,
      _cardio: c,
    });
  });

  return Object.keys(byDate)
    .sort()
    .reverse()
    .slice(0, limit)
    .map((d) => {
      const b = byDate[d];
      const exercises = Object.keys(b.exMap).map((name) => {
        const sets = b.exMap[name].slice().sort((a, b2) => (a.set || 0) - (b2.set || 0));
        return {
          name,
          category: (store.catalogByName[name] && store.catalogByName[name].category) || sets[0].category || '',
          sets,
        };
      });
      return {
        date: b.date,
        day: b.day,
        exerciseCount: exercises.length,
        exercises,
      };
    });
}

/**
 * Computes Sun-Sat weekly adherence (matching Google Health) joining current Sheet1 categories
 * (never stale Log.Category) and unioning both Log and Cardio tables.
 */
export function selectWeeklyAdherence(store, activeIso) {
  const weekStart = getSundayIso(activeIso);
  const weekEnd = addDaysIso(weekStart, 6);
  const exDates = {};

  const record = (exName, dateIso) => {
    if (!exName || dateIso < weekStart || dateIso > weekEnd) return;
    if (!exDates[exName]) exDates[exName] = new Set();
    exDates[exName].add(dateIso);
  };

  if (store) {
    store.logs.forEach((l) => record(l.exercise, l.date));
    store.cardio.forEach((c) => record(c.sessionType, c.date));
  }

  const byExercise = {};
  Object.keys(exDates).forEach((k) => { byExercise[k] = exDates[k].size; });

  const targeted = ((store && store.allExercises) || []).filter((e) => Number(e.target) > 0);
  const byCategory = {};
  let totalHits = 0;
  let totalTarget = 0;

  targeted.forEach((e) => {
    const cat = e.category || 'Other';
    const count = byExercise[e.name] || 0;
    const target = Number(e.target) || 0;
    totalHits += Math.min(count, target);
    totalTarget += target;
    if (!byCategory[cat]) byCategory[cat] = { hits: 0, target: 0, items: [] };
    byCategory[cat].hits += Math.min(count, target);
    byCategory[cat].target += target;
    byCategory[cat].items.push({ name: e.name, count, target });
  });

  return { weekStart, weekEnd, byExercise, byCategory, totalHits, totalTarget };
}

export function selectRecoveryWindow(store, endIso, days = 30) {
  const startIso = addDaysIso(endIso, -(days - 1));
  const checkIns = ((store && store.checkIns) || []).filter((c) => c.date >= startIso && c.date <= endIso);
  const cardio = ((store && store.cardio) || []).filter((c) => c.date >= startIso && c.date <= endIso);
  return { startIso, endIso, checkIns, cardio };
}

/* =========================================================================
 * Strength e1RM, Mixed-Load Handling & Formatting
 * ========================================================================= */

/**
 * Epley e1RM calculation.
 * For assisted_offset exercises (Pull-Ups, Dips with negative counterweight),
 * adds bodyweight so -15 lb x 5 at 184 lb = 169 x (1 + 5/30) = 197.2 lb e1RM.
 */
export function computeEpleyE1RM(weight, reps, loadBasis = '', bodyweightLb = 180) {
  const w = Number(weight);
  const r = Number(reps);
  if (isNaN(w) || isNaN(r) || r <= 0) return null;
  let effectiveLoad = w;
  if (loadBasis === 'assisted_offset') {
    effectiveLoad = (Number(bodyweightLb) || 180) + w;
  }
  if (effectiveLoad <= 0) return null;
  if (r <= 1) return Math.round(effectiveLoad * 10) / 10;
  return Math.round(effectiveLoad * (1 + r / 30) * 10) / 10;
}

export function chooseDefaultTrendMetric(sessions, exMeta) {
  if (exMeta && resolveMode(exMeta) === 'cardio') return 'cardioMin';
  if (!sessions || !sessions.length) return 'reps';

  let weightedSessions = 0;
  let durationSessions = 0;
  let repSessions = 0;

  sessions.forEach((sess) => {
    const hasW = sess.sets.some((s) => s.weight !== '' && s.weight != null && !isNaN(Number(s.weight)));
    const hasD = sess.sets.some((s) => s.duration !== '' && Number(s.duration) > 0);
    const hasR = sess.sets.some((s) => s.reps !== '' && Number(s.reps) > 0);
    if (hasW) weightedSessions++;
    if (hasD) durationSessions++;
    if (hasR) repSessions++;
  });

  // Guard against a single accidental weighted row hiding bodyweight history
  if (weightedSessions > 0 && weightedSessions >= sessions.length * 0.5) {
    return repSessions > 0 ? 'e1rm' : 'topWeight';
  }
  if (durationSessions > 0 && durationSessions >= repSessions) return 'duration';
  if (repSessions > 0) return 'reps';
  if (weightedSessions > 0) return 'topWeight';
  return 'reps';
}

export function extractTrendPoints(sessions, metric, exMeta, latestBw = 180) {
  const loadBasis = (exMeta && exMeta.loadBasis) || '';
  const points = [];
  let unitLabel = '';

  for (const sess of sessions || []) {
    if (metric === 'cardioMin') {
      unitLabel = 'min';
      const mins = Number(sess.cardio && sess.cardio.durationMin);
      if (!isNaN(mins) && mins > 0) points.push({ date: sess.date, value: mins, gym: sess.gym || '' });
    } else if (metric === 'cardioHr') {
      unitLabel = 'bpm';
      const hr = Number(sess.cardio && sess.cardio.avgHr);
      if (!isNaN(hr) && hr > 0) points.push({ date: sess.date, value: hr, gym: sess.gym || '' });
    } else if (metric === 'cardioEff') {
      unitLabel = 'out/HR';
      const out = parseNumericOutput(sess.cardio && sess.cardio.outputLoad);
      const hr = Number(sess.cardio && sess.cardio.avgHr);
      if (out && hr > 0) {
        points.push({ date: sess.date, value: Math.round((out / hr) * 1000) / 1000, gym: sess.gym || '' });
      }
    } else if (metric === 'e1rm') {
      unitLabel = loadBasis === 'assisted_offset' ? 'e1RM (BW+off)' : 'e1RM lb';
      const vals = sess.sets
        .filter((s) => s.weight !== '' && s.weight != null && s.reps !== '' && Number(s.reps) > 0)
        .map((s) => computeEpleyE1RM(s.weight, s.reps, loadBasis, latestBw))
        .filter((v) => v != null);
      if (vals.length) points.push({ date: sess.date, value: Math.max(...vals), gym: sess.gym || '' });
    } else if (metric === 'topWeight') {
      unitLabel = 'top lb';
      const ws = sess.sets
        .map((s) => (s.weight !== '' && s.weight != null ? Number(s.weight) : NaN))
        .filter((v) => !isNaN(v));
      if (ws.length) points.push({ date: sess.date, value: Math.max(...ws), gym: sess.gym || '' });
    } else if (metric === 'duration') {
      unitLabel = 'sec';
      const ds = sess.sets.map((s) => Number(s.duration) || 0).filter((v) => v > 0);
      if (ds.length) points.push({ date: sess.date, value: Math.max(...ds), gym: sess.gym || '' });
    } else {
      unitLabel = 'total reps';
      const rs = sess.sets
        .map((s) => (s.reps !== '' && s.reps != null ? Number(s.reps) : 0))
        .filter((v) => !isNaN(v) && v > 0);
      if (rs.length) points.push({ date: sess.date, value: rs.reduce((a, b) => a + b, 0), gym: sess.gym || '' });
    }
  }

  return { points, unitLabel };
}

export function buildCardioSummary(c) {
  if (!c) return '';
  const parts = [];
  if (c.modality) parts.push(c.modality);
  if (c.durationMin !== '' && c.durationMin != null) parts.push(c.durationMin + 'm');
  if (c.avgHr !== '' && c.avgHr != null) parts.push(c.avgHr + ' bpm');
  if (c.outputLoad) parts.push(c.outputLoad);
  if (c.distanceMi !== '' && c.distanceMi != null) parts.push(c.distanceMi + ' mi');
  if (c.hrDriftPct !== '' && c.hrDriftPct != null) parts.push('drift ' + c.hrDriftPct + '%');
  return parts.join(' • ');
}

export function buildSessionSetSummary(sets) {
  if (!sets || !sets.length) return '✓';
  if (sets[0] && sets[0]._isCardio && sets[0]._cardio) {
    return buildCardioSummary(sets[0]._cardio) || '✓';
  }
  const allRepsOnly = sets.every(
    (s) => (s.weight === '' || s.weight == null) && (s.reps !== '' && s.reps != null)
  );
  if (allRepsOnly) {
    return sets.map((s) => s.reps).join(', ') + ' reps';
  }
  return sets
    .map((s) => {
      if (s.weight !== '' && s.weight != null && s.reps !== '' && s.reps != null) {
        return s.weight + '×' + s.reps;
      }
      if (s.duration !== '' && s.duration != null && Number(s.duration) > 0) {
        const d = Number(s.duration);
        return d >= 300 ? Math.round(d / 60) + 'm' : d + 's';
      }
      if (s.reps !== '' && s.reps != null) return s.reps + ' reps';
      if (s.weight !== '' && s.weight != null) return s.weight + ' lb';
      return '✓';
    })
    .join(', ');
}

export function formatLastSummary(sess) {
  if (!sess) return '';
  if (sess.isCardio && sess.cardio) {
    const sum = buildCardioSummary(sess.cardio);
    const note = sess.cardio.notes ? ' • ' + sess.cardio.notes : '';
    return 'Last ' + formatShortDate(sess.date) + ': <strong>' + escapeHtml(sum) + '</strong>' + escapeHtml(note);
  }
  if (!sess.sets || !sess.sets.length) return '';
  const summaryText = buildSessionSetSummary(sess.sets);
  const gymBadge = sess.gym ? ' [' + sess.gym + ']' : '';
  const firstRir = sess.sets.map((s) => s.rir).find(Boolean);
  const rirBadge = firstRir ? ' • ' + firstRir : '';
  const firstNote = sess.sets.map((s) => s.notes).find(Boolean);
  const noteStr = firstNote ? ' • ' + firstNote : '';
  return (
    'Last ' +
    formatShortDate(sess.date) +
    ': <strong>' +
    escapeHtml(summaryText) +
    '</strong>' +
    escapeHtml(gymBadge + rirBadge + noteStr)
  );
}
