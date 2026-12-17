/**
 * Workout Tracker PWA (v3.0) — Main Application Orchestrator
 */

import {
  APP_VERSION,
  addDaysIso,
  applyMutationsToStore,
  computeBarbellPlates,
  dayNameForIso,
  escapeHtml,
  formatShortDateWithWeekday,
  getActiveGym,
  isBarbellExercise,
  isMultiSetMode,
  localDateIso,
  mergeDateSliceIntoStore,
  normalizeServerPayload,
  pruneStaleDrafts,
  resolveMode,
  selectDayCardio,
  selectDayCheckIn,
  selectDayLogs,
  selectLastSessionBefore,
} from './domain.js';
import { callApi } from './api.js';
import { createSyncEngine } from './sync.js';
import { createTimerController, holdSwButtonId } from './timer.js';
import {
  isCardCollapsed,
  isExerciseComplete,
  plateReadoutId,
  renderAdHocCardHtml,
  renderAnalyticsModalHtml,
  renderCheckInCardHtml,
  renderContextStripHtml,
  renderDayStripHtml,
  renderExerciseCardHtml,
  renderHistoryResultsHtml,
  renderSettingsModalHtml,
  renderSetupHtml,
  renderTimerDockHtml,
  renderTrendModalHtml,
} from './render.js';

const CREDS_KEY = 'workout_pwa_creds_v1';
const CACHE_KEY = 'workout_pwa_state_v3';
const LEGACY_CACHE_KEY = 'workout_pwa_state_v1';
const QUEUE_KEY = 'workout_pwa_queue_v1';
const PREFS_KEY = 'workout_pwa_prefs_v1';
const GYM_KEY = 'workout_pwa_gym_v1';

// Clean cache-bust query param from Force Update
if (window.location.search && window.history && window.history.replaceState) {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has('v')) {
      params.delete('v');
      const qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    }
  } catch {}
}

// Register service worker with HTTP revalidation
if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => { reg.update().catch(() => {}); })
    .catch(() => {});
  if (hadController) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });
  }
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function consumeFragmentCreds() {
  if (!window.location.hash || window.location.hash.length < 2) return null;
  try {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const url = (params.get('url') || '').trim();
    const token = (params.get('token') || '').trim();
    if (url && token) {
      const creds = { apiUrl: url, apiToken: token };
      saveJson(CREDS_KEY, creds);
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      return creds;
    }
  } catch {}
  return null;
}

function makeId(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

const initialCreds = consumeFragmentCreds() || loadJson(CREDS_KEY, { apiUrl: '', apiToken: '' });
const initialToday = localDateIso();

const state = {
  creds: initialCreds,
  baseStore: null,
  todayIso: initialToday,
  todayDay: dayNameForIso(initialToday),
  loadingDate: '',
  fetchedSlices: {},
  workoutDrafts: {},
  adHocExercises: {},
  cardCollapsed: {},
  catCollapsed: {},
  prefs: Object.assign({ autoRest: false, collapseDone: false }, loadJson(PREFS_KEY, {})),
  gymByDate: loadJson(GYM_KEY, {}),
  checkinOpen: false,
  checkinDirty: false,
  checkin: { entryId: 'checkin_' + initialToday, pfPain: '', bodyweight: '', snacks: '', notes: '', lumbarFeel: '', saved: false },
  syncing: false,
  connectError: '',
  connecting: false,
  trendFilter: { exercise: '', metric: '', gym: '' },
};

let activeLoadSeq = 0;

function hasCreds() {
  return Boolean(state.creds && state.creds.apiUrl && state.creds.apiToken);
}

function persistBaseStore(store) {
  if (!store) return;
  if (state.todayIso === localDateIso() || !store.isLegacyBackend) {
    saveJson(CACHE_KEY, store);
  }
}

const sync = createSyncEngine({
  initialQueue: loadJson(QUEUE_KEY, []),
  saveQueue: (q) => saveJson(QUEUE_KEY, q),
  sendBatch: (mutations) => callApi(state.creds, 'syncMutations', { mutations }),
  isLegacyBackend: () => Boolean(state.baseStore && state.baseStore.isLegacyBackend),
  canSync: hasCreds,
  debounceMs: 500,
  onBatchCommitted: (committedMutations) => {
    if (!state.baseStore || !committedMutations.length) return;
    state.baseStore = applyMutationsToStore(state.baseStore, committedMutations);
    persistBaseStore(state.baseStore);
  },
  onStateChange: () => {
    updateSyncPill();
  },
});

const timerCtrl = createTimerController({
  onRenderTimer: () => renderTimer(),
  onHoldTick: (exerciseName, setIdx, sec) => {
    const btn = document.getElementById(holdSwButtonId(exerciseName, setIdx));
    if (btn) btn.textContent = '⏹ ' + sec + 's';
  },
});

/**
 * Single projected store: server state + all local queued mutations overlaid.
 * Every view (Feed, History, Trends, Analytics) derives from this single object.
 */
function getStore() {
  if (!state.baseStore) return null;
  return applyMutationsToStore(state.baseStore, sync.getQueue());
}

function getActiveGymObj(store) {
  return getActiveGym(store.config, state.gymByDate, state.todayIso, state.todayDay);
}

function isFeedInputFocused() {
  const el = document.activeElement;
  if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT')) return false;
  const feed = document.getElementById('feed');
  return Boolean(feed && feed.contains(el));
}

function updateSyncPill() {
  const pill = document.getElementById('syncPill');
  const txt = document.getElementById('syncText');
  if (!pill || !txt) return;
  pill.className = 'sync-pill';
  const pending = sync.getPendingCount();
  const err = sync.getError();
  if (!hasCreds()) {
    pill.classList.add('pending');
    txt.textContent = 'Connect';
  } else if (sync.isFlushing() || state.syncing) {
    pill.classList.add('syncing');
    txt.textContent = 'Syncing…';
  } else if (pending > 0) {
    pill.classList.add('pending');
    txt.textContent = pending + ' pending ↻';
  } else if (err) {
    pill.classList.add('error');
    txt.textContent = 'Offline ↻';
  } else {
    pill.classList.add('synced');
    txt.textContent = 'Synced ✓';
  }
}

function syncCheckInStateFromStore(store, preserveDirty) {
  if (preserveDirty && state.checkinDirty) return;
  const ci = selectDayCheckIn(store, state.todayIso);
  if (ci) {
    state.checkin = {
      entryId: ci.entryId || ('checkin_' + state.todayIso),
      pfPain: ci.pfPain,
      bodyweight: ci.bodyweight,
      snacks: ci.snacks || '',
      notes: ci.notes || '',
      lumbarFeel: ci.lumbarFeel || '',
      saved: true,
    };
  } else {
    state.checkin = {
      entryId: 'checkin_' + state.todayIso,
      pfPain: '',
      bodyweight: '',
      snacks: '',
      notes: '',
      lumbarFeel: '',
      saved: false,
    };
  }
  state.checkinDirty = false;
}

function rebuildAdHocForDate(store) {
  const schedNames = new Set(((store.scheduleByDay && store.scheduleByDay[state.todayDay]) || []).map((e) => e.name));
  const adHocKey = state.todayIso + '::' + state.todayDay;
  const manualPicks = (state.adHocExercises[adHocKey] || []).filter((a) => a._manual);
  const rebuilt = manualPicks.slice();

  const addIfMissing = (name, fallbackCat, fallbackMode) => {
    if (!name || schedNames.has(name) || rebuilt.some((a) => a.name === name)) return;
    const fromCatalog = store.catalogByName[name];
    const fromQuick = (store.config.quickAdHoc || []).find((q) => q.name === name);
    if (fromCatalog) {
      rebuilt.push(Object.assign({}, fromCatalog));
    } else if (fromQuick) {
      rebuilt.push(Object.assign({ estMinutes: 3, modeExplicit: true }, fromQuick));
    } else {
      rebuilt.push({
        category: fallbackCat || 'Ad-Hoc',
        name,
        estMinutes: 3,
        mode: fallbackMode || 'check',
        defaultSets: 1,
        cue: '',
      });
    }
  };

  selectDayLogs(store, state.todayIso).forEach((l) => {
    const inferred = l.weight !== '' && l.weight != null
      ? 'weighted'
      : (l.duration !== '' && Number(l.duration) > 0 ? 'timed' : (l.reps !== '' && l.reps != null ? 'reps' : 'check'));
    addIfMissing(l.exercise, l.category, inferred);
  });

  selectDayCardio(store, state.todayIso).forEach((c) => {
    addIfMissing(c.sessionType, 'Cardio', 'cardio');
  });

  state.adHocExercises[adHocKey] = rebuilt;
}

function draftKey(exerciseName) {
  return state.todayIso + '::' + exerciseName;
}

function getExercisesForDay(store) {
  const base = ((store.scheduleByDay && store.scheduleByDay[state.todayDay]) || []).slice();
  const adHocKey = state.todayIso + '::' + state.todayDay;
  return base.concat(state.adHocExercises[adHocKey] || []);
}

function getOrInitDraft(store, ex) {
  const key = draftKey(ex.name);
  if (state.workoutDrafts[key]) return state.workoutDrafts[key];

  const mode = resolveMode(ex);
  const activeGym = getActiveGymObj(store);
  const hist = selectLastSessionBefore(store, ex.name, state.todayIso);
  let draft;

  if (mode === 'cardio') {
    const todayCardio = selectDayCardio(store, state.todayIso).find((c) => c.sessionType === ex.name);
    const prevCardio = hist && hist.cardio;
    const defaultMod = (store.config.cardioModalities && store.config.cardioModalities[0]) || 'Run';
    draft = {
      mode: 'cardio',
      entryId: todayCardio ? todayCardio.entryId : makeId('cardio'),
      logged: Boolean(todayCardio),
      modality: todayCardio ? todayCardio.modality : ((prevCardio && prevCardio.modality) || defaultMod),
      durationMin: todayCardio && todayCardio.durationMin !== '' ? todayCardio.durationMin : (ex.estMinutes || 45),
      avgHr: todayCardio && todayCardio.avgHr !== '' ? todayCardio.avgHr : '',
      outputLoad: todayCardio ? (todayCardio.outputLoad || '') : ((prevCardio && prevCardio.outputLoad) || ''),
      distanceMi: todayCardio && todayCardio.distanceMi !== '' ? todayCardio.distanceMi : '',
      hrDriftPct: todayCardio && todayCardio.hrDriftPct !== '' ? todayCardio.hrDriftPct : '',
      note: todayCardio ? (todayCardio.notes || '') : '',
    };
  } else if (isMultiSetMode(mode)) {
    const todayEntries = selectDayLogs(store, state.todayIso).filter((e) => e.exercise === ex.name);
    const gymHist = activeGym ? selectLastSessionBefore(store, ex.name, state.todayIso, activeGym.id) : null;
    const seedHist = gymHist || hist;
    const baseSets = Number(ex.defaultSets) >= 1 ? Number(ex.defaultSets) : 2;
    const numSets = Math.max(
      baseSets,
      todayEntries.length,
      seedHist && seedHist.sets ? Math.min(seedHist.sets.length, 6) : 0
    );
    const sets = [];
    for (let i = 0; i < numSets; i++) {
      const existing = todayEntries[i];
      const prevSet = seedHist && seedHist.sets && (seedHist.sets[i] || seedHist.sets[seedHist.sets.length - 1]);
      sets.push({
        entryId: existing ? existing.entryId : makeId('log'),
        set: i + 1,
        weight: existing ? existing.weight : (prevSet && prevSet.weight !== '' && prevSet.weight != null ? prevSet.weight : ''),
        reps: existing ? existing.reps : (prevSet && prevSet.reps !== '' && prevSet.reps != null ? prevSet.reps : ''),
        duration: existing ? existing.duration : (prevSet && prevSet.duration !== '' && prevSet.duration != null ? prevSet.duration : ''),
        logged: Boolean(existing),
      });
    }
    draft = {
      mode,
      prevMode: ex._prevMode || '',
      sets,
      note: (todayEntries[0] && todayEntries[0].notes) || '',
      rir: (todayEntries.map((e) => e.rir).find(Boolean)) || '',
    };
  } else {
    const existing = selectDayLogs(store, state.todayIso).find((e) => e.exercise === ex.name);
    draft = {
      mode: 'check',
      entryId: existing ? existing.entryId : makeId('log'),
      logged: Boolean(existing),
      reps: existing ? existing.reps : '',
      duration: existing ? existing.duration : '',
      note: existing ? existing.notes : '',
      expanded: false,
    };
  }

  state.workoutDrafts[key] = draft;
  return draft;
}

function renderSetupView() {
  document.getElementById('dayStrip').classList.add('hidden');
  document.getElementById('contextStrip').classList.add('hidden');
  document.getElementById('progressWrap').classList.add('hidden');
  document.getElementById('timerDockWrap').classList.add('hidden');
  document.getElementById('dateLabel').textContent = '';
  document.getElementById('scheduleSub').textContent = 'Connect private Google Apps Script API';
  updateSyncPill();
  document.getElementById('feed').innerHTML = renderSetupHtml(state);
}

function renderProgress(store, exercises) {
  let doneCount = 0;
  let totalMin = 0;
  let remMin = 0;
  exercises.forEach((ex) => {
    const d = getOrInitDraft(store, ex);
    const est = Number(ex.estMinutes) || 0;
    totalMin += est;
    if (isExerciseComplete(ex, d)) doneCount++;
    else remMin += est;
  });
  const pct = exercises.length ? Math.round((doneCount / exercises.length) * 100) : 0;
  document.getElementById('progressCount').innerHTML = '<strong>' + doneCount + ' / ' + exercises.length + '</strong> completed';
  document.getElementById('progressTime').textContent =
    doneCount === exercises.length && exercises.length > 0
      ? 'All done ✓'
      : '~' + remMin + 'm left of ' + totalMin + 'm';
  document.getElementById('progressFill').style.width = pct + '%';

  const colBtn = document.getElementById('collapseDoneBtn');
  if (colBtn) {
    colBtn.classList.toggle('active', Boolean(state.prefs.collapseDone));
    colBtn.textContent = state.prefs.collapseDone ? 'Collapsed ✓' : 'Collapse ✓';
  }
}

function renderTimer() {
  const dock = document.getElementById('timerDock');
  if (!dock) return;
  dock.innerHTML = renderTimerDockHtml(timerCtrl.timer, Boolean(state.prefs.autoRest));
}

function renderFeed() {
  const store = getStore();
  if (!store) return;

  const realToday = localDateIso();
  let bannerHtml = '';
  if (state.todayIso < realToday) {
    bannerHtml =
      '<div class="info-banner backfill">' +
        '<span>Viewing past date: <strong>' + escapeHtml(formatShortDateWithWeekday(state.todayIso)) + '</strong></span>' +
        '<button class="banner-btn" onclick="setActiveDate(localDateIso())">Today</button>' +
      '</div>';
  } else if (state.todayIso > realToday) {
    bannerHtml =
      '<div class="info-banner template">' +
        '<span>Upcoming preview: <strong>' + escapeHtml(formatShortDateWithWeekday(state.todayIso)) + '</strong></span>' +
        '<button class="banner-btn" onclick="setActiveDate(localDateIso())">Today</button>' +
      '</div>';
  }

  if (store.isLegacyBackend) {
    bannerHtml +=
      '<div class="info-banner legacy">' +
        '<span>Backend update ready: paste <code>backend/Code.gs</code> into Apps Script for v3 instant sync &amp; Cardio tab.</span>' +
      '</div>';
  }

  if (state.loadingDate === state.todayIso) {
    document.getElementById('progressCount').innerHTML = '<strong>Loading…</strong>';
    document.getElementById('progressTime').textContent = '';
    document.getElementById('progressFill').style.width = '0%';
    document.getElementById('feed').innerHTML =
      '<div class="feed">' + bannerHtml + '<div class="empty-state">Loading ' + escapeHtml(formatShortDateWithWeekday(state.todayIso)) + '…</div></div>';
    return;
  }

  const exercises = getExercisesForDay(store);
  renderProgress(store, exercises);

  const grouped = {};
  exercises.forEach((ex) => {
    const cat = ex.category || 'Other';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(ex);
  });

  const catOrder = store.categoryOrder || store.config.categoryOrder || [];
  const orderedCats = Object.keys(grouped).sort((a, b) => {
    const ia = catOrder.indexOf(a);
    const ib = catOrder.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const holdSw = timerCtrl.getHoldSw();
  const sectionsHtml = orderedCats
    .map((cat) => {
      const items = grouped[cat];
      const done = items.filter((ex) => isExerciseComplete(ex, getOrInitDraft(store, ex))).length;
      const isCatCollapsed = Boolean(state.catCollapsed[cat]);
      const encodedCat = encodeURIComponent(cat);
      return (
        '<section class="cat-section' + (isCatCollapsed ? ' is-cat-collapsed' : '') + '">' +
          '<button class="cat-header" onclick="toggleCategoryCollapse(\'' + encodedCat + '\')" aria-expanded="' + (!isCatCollapsed) + '">' +
            '<span class="cat-title">' + escapeHtml(cat) + '</span>' +
            '<span class="cat-right"><span class="cat-count">' + done + '/' + items.length + '</span><span class="cat-chev">' + (isCatCollapsed ? '▸' : '▾') + '</span></span>' +
          '</button>' +
          (isCatCollapsed ? '' : items.map((ex) => renderExerciseCardHtml(store, state, ex, getOrInitDraft(store, ex), holdSw)).join('')) +
        '</section>'
      );
    })
    .join('');

  document.getElementById('feed').innerHTML =
    '<div class="feed">' +
      bannerHtml +
      renderCheckInCardHtml(store, state) +
      (sectionsHtml || '<div class="empty-state">No scheduled exercises on ' + escapeHtml(state.todayDay) + '.</div>') +
      renderAdHocCardHtml(store, state) +
    '</div>';
}

function renderAll({ preserveFocus = false } = {}) {
  const store = getStore();
  if (!store) {
    renderSetupView();
    return;
  }
  document.getElementById('dayStrip').classList.remove('hidden');
  document.getElementById('contextStrip').classList.remove('hidden');
  document.getElementById('progressWrap').classList.remove('hidden');
  document.getElementById('timerDockWrap').classList.remove('hidden');

  document.getElementById('appTitle').textContent = store.config.appTitle;
  const realToday = localDateIso();
  document.getElementById('dateLabel').textContent =
    state.todayIso < realToday ? 'Past' : (state.todayIso > realToday ? 'Preview' : '');
  document.getElementById('scheduleSub').textContent =
    (store.sheetName || 'Google Sheet') + ' • ' + (store.scheduleColumnName || 'Schedule');

  document.getElementById('dayStrip').innerHTML = renderDayStripHtml(store, state.todayIso);
  document.getElementById('contextStrip').innerHTML = renderContextStripHtml(store, state);

  // Protect active mobile keyboard/input focus during silent background boot refresh
  if (!(preserveFocus && isFeedInputFocused())) {
    renderFeed();
  } else {
    renderProgress(store, getExercisesForDay(store));
  }

  renderTimer();
  updateSyncPill();
}

function hydrateFromServer(rawPayload, { background = false } = {}) {
  if (!rawPayload) return;
  const normalized = normalizeServerPayload(rawPayload);
  if (!normalized) return;

  state.baseStore = normalized;
  state.loadingDate = '';
  // Drop stale pristine drafts (e.g. initialized from localStorage cache before background refresh)
  // while preserving any card the user actively started editing.
  state.workoutDrafts = pruneStaleDrafts(state.workoutDrafts);
  const store = getStore();
  syncCheckInStateFromStore(store, background);
  rebuildAdHocForDate(store);

  persistBaseStore(normalized);
  renderAll({ preserveFocus: background });
}

async function loadFromServer(forceResetDrafts = false, { background = false } = {}) {
  if (!hasCreds()) {
    renderSetupView();
    return;
  }
  const reqSeq = ++activeLoadSeq;
  const targetDate = state.todayIso || localDateIso();
  if (forceResetDrafts) {
    state.workoutDrafts = {};
    state.checkinDirty = false;
  }
  state.syncing = true;
  updateSyncPill();

  try {
    if (sync.getPendingCount() > 0 || sync.isFlushing()) {
      await sync.flush(false);
    }
    if (reqSeq !== activeLoadSeq) return;

    const res = await callApi(state.creds, 'getAppState', { date: targetDate });
    if (reqSeq !== activeLoadSeq) return;

    state.syncing = false;
    if (forceResetDrafts) state.workoutDrafts = {};
    hydrateFromServer(res.data, { background });
    updateSyncPill();
  } catch (err) {
    if (reqSeq !== activeLoadSeq) return;
    state.syncing = false;
    state.loadingDate = '';
    updateSyncPill();
    if (!state.baseStore) {
      state.connectError = (err && err.message) || 'Network error';
      renderSetupView();
    } else if (!background) {
      renderAll();
    }
  }
}

async function fetchOlderDateSlice(isoDate) {
  const reqSeq = ++activeLoadSeq;
  state.loadingDate = isoDate;
  renderAll();
  try {
    const res = await callApi(state.creds, 'getDateSlice', { date: isoDate });
    if (reqSeq !== activeLoadSeq || isoDate !== state.todayIso) return;
    state.baseStore = mergeDateSliceIntoStore(state.baseStore, res.data);
    state.fetchedSlices[isoDate] = true;
    state.loadingDate = '';
    const store = getStore();
    syncCheckInStateFromStore(store, false);
    rebuildAdHocForDate(store);
    renderAll();
  } catch {
    if (reqSeq !== activeLoadSeq) return;
    state.loadingDate = '';
    renderAll();
  }
}

function findExerciseObj(encodedName) {
  const store = getStore();
  if (!store) return null;
  const name = decodeURIComponent(encodedName);
  return getExercisesForDay(store).find((e) => e.name === name) || null;
}

function buildSetLogEntry(store, ex, draft, s, idx) {
  const mode = resolveMode(ex);
  const activeGym = getActiveGymObj(store);
  return {
    entryId: s.entryId,
    timestamp: new Date().toISOString(),
    date: state.todayIso,
    day: state.todayDay,
    category: ex.category,
    exercise: ex.name,
    set: idx + 1,
    weight: mode === 'weighted' ? s.weight : '',
    reps: mode === 'weighted' || mode === 'reps' ? s.reps : '',
    duration: mode === 'timed' ? s.duration : '',
    notes: String(draft.note || '').trim(),
    gym: activeGym ? activeGym.id : '',
    rir: mode === 'weighted' ? String(draft.rir || '') : '',
  };
}

function buildCardioEntry(store, ex, draft) {
  const activeGym = getActiveGymObj(store);
  return {
    entryId: draft.entryId,
    timestamp: new Date().toISOString(),
    date: state.todayIso,
    day: state.todayDay,
    sessionType: ex.name,
    modality: draft.modality || 'Cardio',
    durationMin: draft.durationMin === '' ? '' : Number(draft.durationMin),
    avgHr: draft.avgHr === '' ? '' : Number(draft.avgHr),
    outputLoad: String(draft.outputLoad || '').trim(),
    distanceMi: draft.distanceMi === '' ? '' : Number(draft.distanceMi),
    hrDriftPct: draft.hrDriftPct === '' ? '' : Number(draft.hrDriftPct),
    gym: activeGym ? activeGym.id : '',
    notes: String(draft.note || '').trim(),
  };
}

function commitCheckIn(keepOpen) {
  const c = state.checkin;
  const entryId = c.entryId || ('checkin_' + state.todayIso);
  c.entryId = entryId;
  c.saved = true;
  state.checkinDirty = false;
  if (!keepOpen) state.checkinOpen = false;
  sync.enqueue({
    type: 'upsert_checkin',
    checkin: {
      entryId,
      timestamp: new Date().toISOString(),
      date: state.todayIso,
      day: state.todayDay,
      pfPain: c.pfPain,
      bodyweight: c.bodyweight,
      snacks: c.snacks,
      notes: c.notes,
      lumbarFeel: c.lumbarFeel,
    },
  });
  renderFeed();
}

/* =========================================================================
 * Lifecycle Events (Visibility, Page Hide, Online Recovery)
 * ========================================================================= */

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    timerCtrl.onVisibilityVisible();
  } else {
    sync.flushDebounced({ autoFlush: true });
  }
});

window.addEventListener('pagehide', () => {
  sync.flushDebounced({ autoFlush: true });
});

window.addEventListener('online', () => {
  if (sync.getPendingCount() > 0) void sync.flush(false);
});

/* =========================================================================
 * Window Event Handlers (Bound for Declarative HTML Event Attributes)
 * ========================================================================= */

window.localDateIso = localDateIso;

window.flushQueue = async function (manual) {
  if (!hasCreds()) {
    if (manual) window.openSettings();
    return;
  }
  const res = await sync.flush(Boolean(manual));
  if (manual && res && !res.ok && res.error) {
    alert('Sync failed (saved offline): ' + res.error);
  }
};

window.loadFromServer = (forceReset) => loadFromServer(Boolean(forceReset), { background: false });

window.togglePref = function (key) {
  state.prefs[key] = !state.prefs[key];
  saveJson(PREFS_KEY, state.prefs);
  if (key === 'collapseDone') state.cardCollapsed = {};
  renderAll();
  const settingsModal = document.getElementById('settingsModal');
  if (settingsModal && !settingsModal.classList.contains('hidden')) window.openSettings();
};

window.toggleCardCollapse = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  const name = decodeURIComponent(encodedName);
  if (!store || !ex) {
    state.cardCollapsed[name] = !state.cardCollapsed[name];
    renderFeed();
    return;
  }
  const mode = resolveMode(ex);
  const draft = getOrInitDraft(store, ex);
  state.cardCollapsed[name] = !isCardCollapsed(state, ex, draft, mode);
  renderFeed();
};

window.toggleCategoryCollapse = function (encodedCat) {
  const cat = decodeURIComponent(encodedCat);
  state.catCollapsed[cat] = !state.catCollapsed[cat];
  renderFeed();
};

window.selectGym = function (gymId) {
  state.gymByDate[state.todayIso] = gymId;
  saveJson(GYM_KEY, state.gymByDate);
  // Reset unlogged drafts so gym-specific last weights prefill cleanly
  Object.keys(state.workoutDrafts).forEach((k) => {
    if (!k.startsWith(state.todayIso + '::')) return;
    const d = state.workoutDrafts[k];
    const hasLogged = Array.isArray(d.sets) ? d.sets.some((s) => s.logged) : Boolean(d.logged);
    if (!hasLogged) delete state.workoutDrafts[k];
  });
  renderAll();
};

window.openDatePicker = function () {
  const inp = document.getElementById('datePickerInput');
  if (!inp) return;
  if (typeof inp.showPicker === 'function') {
    try { inp.showPicker(); return; } catch {}
  }
  inp.focus();
  inp.click();
};

window.setActiveDate = function (isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || isoDate === state.todayIso) return;
  sync.flushDebounced({ autoFlush: true });
  timerCtrl.stopHoldStopwatchSilent();

  state.todayIso = isoDate;
  state.todayDay = dayNameForIso(isoDate);
  state.workoutDrafts = {};
  state.cardCollapsed = {};
  state.catCollapsed = {};
  state.checkinOpen = false;
  state.checkinDirty = false;

  const store = getStore();
  if (!store) {
    loadFromServer(true);
    return;
  }

  // v3: Instant 0ms offline switch for any date inside the loaded window!
  if (!store.isLegacyBackend) {
    const needsOlderSlice =
      store.logsTruncated &&
      store.windowStartIso &&
      isoDate < store.windowStartIso &&
      !state.fetchedSlices[isoDate];
    if (needsOlderSlice) {
      fetchOlderDateSlice(isoDate);
      return;
    }
    state.loadingDate = '';
    syncCheckInStateFromStore(store, false);
    rebuildAdHocForDate(store);
    renderAll();
    return;
  }

  // Legacy v2 backend: render immediately from cache, then refresh in background
  syncCheckInStateFromStore(store, false);
  rebuildAdHocForDate(store);
  renderAll();
  loadFromServer(false, { background: true });
};

window.shiftActiveDate = function (deltaDays) {
  const target = addDaysIso(state.todayIso, deltaDays);
  if (target) window.setActiveDate(target);
};

window.loadDayTemplateIntoActiveDate = function () {
  const store = getStore();
  const sel = document.getElementById('templateDaySelect');
  if (!store || !sel || !sel.value) return;
  const srcList = (store.scheduleByDay && store.scheduleByDay[sel.value]) || [];
  const key = state.todayIso + '::' + state.todayDay;
  if (!state.adHocExercises[key]) state.adHocExercises[key] = [];
  const existingNames = new Set(getExercisesForDay(store).map((e) => e.name));
  srcList.forEach((ex) => {
    if (!existingNames.has(ex.name)) {
      state.adHocExercises[key].push(Object.assign({}, ex, { _manual: true }));
      existingNames.add(ex.name);
    }
  });
  sel.value = '';
  renderFeed();
};

window.submitSetup = async function () {
  const urlEl = document.getElementById('setupUrl') || document.getElementById('settingsUrl');
  const tokEl = document.getElementById('setupToken') || document.getElementById('settingsToken');
  const apiUrl = (urlEl ? urlEl.value : '').trim();
  const apiToken = (tokEl ? tokEl.value : '').trim();
  if (!apiUrl || !apiToken) {
    state.connectError = 'Both Web App URL and API Token are required.';
    renderSetupView();
    return;
  }
  state.connecting = true;
  state.connectError = '';
  if (!state.baseStore) renderSetupView();
  try {
    const testCreds = { apiUrl, apiToken };
    const res = await callApi(testCreds, 'getAppState', { date: state.todayIso || localDateIso() });
    state.creds = testCreds;
    saveJson(CREDS_KEY, testCreds);
    state.connecting = false;
    state.workoutDrafts = {};
    state.fetchedSlices = {};
    window.closeSettings();
    hydrateFromServer(res.data, { background: false });
  } catch (err) {
    state.connecting = false;
    state.connectError = (err && err.message) || 'Connection failed';
    if (!state.baseStore) renderSetupView();
    else window.openSettings();
  }
};

window.openSettings = function () {
  const modal = document.getElementById('settingsModal');
  const body = document.getElementById('settingsBody');
  body.innerHTML = renderSettingsModalHtml(state, hasCreds(), Boolean(state.baseStore && state.baseStore.isLegacyBackend));
  modal.classList.remove('hidden');
};

window.closeSettings = function () {
  state.connectError = '';
  document.getElementById('settingsModal').classList.add('hidden');
};

window.forceAppUpdate = async function () {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {}
  window.location.replace(window.location.pathname + '?v=' + Date.now());
};

window.copyMagicLink = function () {
  if (!hasCreds()) return;
  const base = window.location.origin + window.location.pathname;
  const link = base + '#url=' + encodeURIComponent(state.creds.apiUrl) + '&token=' + encodeURIComponent(state.creds.apiToken);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(() => {
      alert('Copied setup link (contains your private token — do not share publicly).');
    });
  } else {
    prompt('Copy your private setup link:', link);
  }
};

window.disconnectSheet = function () {
  if (!confirm('Disconnect this device from your Google Sheet?')) return;
  localStorage.removeItem(CREDS_KEY);
  localStorage.removeItem(CACHE_KEY);
  localStorage.removeItem(LEGACY_CACHE_KEY);
  localStorage.removeItem(QUEUE_KEY);
  sync.clear();
  state.creds = { apiUrl: '', apiToken: '' };
  state.baseStore = null;
  state.workoutDrafts = {};
  state.fetchedSlices = {};
  window.closeSettings();
  renderSetupView();
};

// Check-In handlers (1-tap quick save + full expand)
window.toggleCheckIn = function () {
  state.checkinOpen = !state.checkinOpen;
  renderFeed();
};

window.setCheckInField = function (field, value, silent) {
  state.checkin[field] = value;
  state.checkin.saved = false;
  state.checkinDirty = true;
  if (!silent) renderFeed();
};

window.quickCheckInPain = function (val) {
  state.checkin.pfPain = val;
  commitCheckIn(state.checkinOpen);
};

window.quickCheckInLumbar = function (val) {
  state.checkin.lumbarFeel = state.checkin.lumbarFeel === val ? '' : val;
  commitCheckIn(state.checkinOpen);
};

window.quickCheckInBonus = function (val) {
  state.checkin.snacks = state.checkin.snacks === val ? '' : val;
  commitCheckIn(true);
};

window.saveCheckIn = function (keepOpen = false) {
  commitCheckIn(Boolean(keepOpen));
};

// Check-mode exercise handlers
window.toggleCheckDone = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const activeGym = getActiveGymObj(store);
  draft.logged = !draft.logged;
  draft._dirty = false;
  if (draft.logged) {
    sync.enqueue({
      type: 'upsert_log',
      entry: {
        entryId: draft.entryId,
        timestamp: new Date().toISOString(),
        date: state.todayIso,
        day: state.todayDay,
        category: ex.category,
        exercise: ex.name,
        set: 1,
        weight: '',
        reps: draft.reps,
        duration: draft.duration,
        notes: draft.note,
        gym: activeGym ? activeGym.id : '',
        rir: '',
      },
    });
  } else {
    sync.enqueue({ type: 'delete_log', entryId: draft.entryId });
  }
  renderFeed();
};

window.toggleCheckExpand = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.expanded = !draft.expanded;
  draft._dirty = true;
  renderFeed();
};

window.setCheckDetailLocal = function (encodedName, field, value) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft[field] = value;
  draft._dirty = true;
};

window.updateCheckDetail = function (encodedName, field, value) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const activeGym = getActiveGymObj(store);
  draft[field] = value;
  if (draft.logged) {
    draft._dirty = false;
    sync.enqueue({
      type: 'upsert_log',
      entry: {
        entryId: draft.entryId,
        timestamp: new Date().toISOString(),
        date: state.todayIso,
        day: state.todayDay,
        category: ex.category,
        exercise: ex.name,
        set: 1,
        weight: '',
        reps: draft.reps,
        duration: draft.duration,
        notes: draft.note,
        gym: activeGym ? activeGym.id : '',
        rir: '',
      },
    });
  } else {
    draft._dirty = true;
  }
};

window.convertToWeighted = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const prevMode = resolveMode(ex);
  if (!ex._prevMode) ex._prevMode = prevMode;
  const existingDraft = state.workoutDrafts[draftKey(ex.name)];
  ex.mode = 'weighted';
  ex.modeExplicit = true;
  ex.defaultSets = Math.max(Number(ex.defaultSets) || 1, 2);
  if (existingDraft && Array.isArray(existingDraft.sets)) {
    existingDraft.mode = 'weighted';
    existingDraft.prevMode = ex._prevMode;
    existingDraft._dirty = true;
  } else {
    delete state.workoutDrafts[draftKey(ex.name)];
  }
  renderFeed();
};

window.revertFromWeighted = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const existingDraft = state.workoutDrafts[draftKey(ex.name)];
  const targetMode = ex._prevMode || (existingDraft && existingDraft.prevMode);
  if (!targetMode) return;
  ex.mode = targetMode;
  ex.modeExplicit = true;
  delete ex._prevMode;
  if (existingDraft) delete existingDraft.prevMode;

  if (existingDraft && Array.isArray(existingDraft.sets)) {
    if (targetMode === 'reps') {
      existingDraft.mode = 'reps';
      existingDraft.sets.forEach((s, idx) => {
        s.weight = '';
        if (s.logged) {
          sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, existingDraft, s, idx) });
        }
      });
    } else {
      const first = existingDraft.sets[0];
      existingDraft.sets.slice(1).forEach((extra) => {
        if (extra.logged) sync.enqueue({ type: 'delete_log', entryId: extra.entryId });
      });
      state.workoutDrafts[draftKey(ex.name)] = {
        mode: 'check',
        entryId: first ? first.entryId : makeId('log'),
        logged: Boolean(first && first.logged),
        reps: first ? first.reps : '',
        duration: '',
        note: existingDraft.note || '',
        expanded: false,
      };
      if (first && first.logged) {
        const activeGym = getActiveGymObj(store);
        sync.enqueue({
          type: 'upsert_log',
          entry: {
            entryId: first.entryId,
            timestamp: new Date().toISOString(),
            date: state.todayIso,
            day: state.todayDay,
            category: ex.category,
            exercise: ex.name,
            set: 1,
            weight: '',
            reps: first.reps,
            duration: '',
            notes: existingDraft.note || '',
            gym: activeGym ? activeGym.id : '',
            rir: '',
          },
        });
      }
    }
  } else {
    delete state.workoutDrafts[draftKey(ex.name)];
  }
  renderFeed();
};

// Multi-set weighted / reps / timed handlers
window.bumpCardWeight = function (encodedName, deltaLb) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  if (!draft.sets || !draft.sets.length) return;
  const barLb = store.config.barbellBarWeight || 45;
  const targets = draft.sets.filter((s) => !s.logged);
  const list = targets.length ? targets : [draft.sets[draft.sets.length - 1]];
  list.forEach((s) => {
    const cur = s.weight === '' || s.weight == null ? barLb : Number(s.weight);
    s.weight = Math.max(0, Math.round((cur + deltaLb) * 2) / 2);
    if (s.logged) {
      const idx = draft.sets.indexOf(s);
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    } else {
      draft._dirty = true;
    }
  });
  renderFeed();
};

window.setWeightBySide = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const barLb = store.config.barbellBarWeight || 45;
  const activeSet = draft.sets.find((s) => s.weight !== '' && s.weight != null && Number(s.weight) > 0);
  const activeWeight = activeSet ? Number(activeSet.weight) : 0;
  const curSide = activeWeight >= barLb ? Math.round(((activeWeight - barLb) / 2) * 100) / 100 : '';
  const raw = prompt('Plates per side (lb, excluding ' + barLb + ' lb bar):', curSide !== '' ? String(curSide) : '');
  if (raw === null) return;
  const side = Number(raw);
  if (isNaN(side) || side < 0) return;
  const total = Math.round((side * 2 + barLb) * 2) / 2;
  const targets = draft.sets.filter((s) => !s.logged);
  const list = targets.length ? targets : draft.sets;
  list.forEach((s) => {
    s.weight = total;
    if (s.logged) {
      const idx = draft.sets.indexOf(s);
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    } else {
      draft._dirty = true;
    }
  });
  renderFeed();
};

window.updateSetField = function (encodedName, idx, field, value) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const s = draft.sets[idx];
  if (!s) return;
  s[field] = value;

  if (field === 'weight' && isBarbellExercise(ex, store.config)) {
    const plateEl = document.getElementById(plateReadoutId(ex.name));
    if (plateEl) {
      const info = computeBarbellPlates(Number(value), store.config.barbellBarWeight || 45);
      plateEl.textContent = info ? info.text : 'Tap to enter /side';
    }
  }
  if (s.logged) {
    // Debounced so typing multi-digit corrections produces 1 clean sync instead of N keystroke POSTs
    sync.scheduleDebounced('log::' + s.entryId, () => {
      const latestStore = getStore();
      if (!latestStore || !s.logged) return null;
      return { type: 'upsert_log', entry: buildSetLogEntry(latestStore, ex, draft, s, idx) };
    });
  } else {
    draft._dirty = true;
  }
};

window.toggleSetDone = function (encodedName, idx) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const s = draft.sets[idx];
  if (!s) return;
  const holdSw = timerCtrl.getHoldSw();
  if (holdSw.exerciseName === ex.name && holdSw.setIdx === idx) {
    timerCtrl.stopHoldStopwatchSilent();
  }
  s.logged = !s.logged;
  if (draft.sets.every((x) => x.logged)) draft._dirty = false;
  if (s.logged) {
    sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    const mode = resolveMode(ex);
    const suggested = Number(ex.restSeconds) > 0 ? Number(ex.restSeconds) : (ex.category === 'Heavy' ? 180 : (mode === 'weighted' ? 90 : 60));
    if (state.prefs.autoRest) timerCtrl.startTimer(suggested);
    else timerCtrl.setSuggested(suggested);
  } else {
    sync.enqueue({ type: 'delete_log', entryId: s.entryId });
  }
  renderFeed();
};

window.toggleHoldTimer = function (encodedName, idx) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const s = draft.sets[idx];
  if (!s) return;

  const holdSw = timerCtrl.getHoldSw();
  if (holdSw.exerciseName === ex.name && holdSw.setIdx === idx) {
    const sec = timerCtrl.stopHoldAndReadSeconds();
    s.duration = sec;
    s.logged = true;
    if (draft.sets.every((x) => x.logged)) draft._dirty = false;
    sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    const rest = Number(ex.restSeconds) > 0 ? Number(ex.restSeconds) : 60;
    if (state.prefs.autoRest) timerCtrl.startTimer(rest);
    else timerCtrl.setSuggested(rest);
    renderFeed();
    return;
  }

  timerCtrl.startHoldStopwatch(ex.name, idx);
  renderFeed();
};

window.addSet = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const prev = draft.sets[draft.sets.length - 1] || { weight: '', reps: '', duration: '' };
  draft.sets.push({
    entryId: makeId('log'),
    set: draft.sets.length + 1,
    weight: prev.weight,
    reps: prev.reps,
    duration: prev.duration || '',
    logged: false,
  });
  draft._dirty = true;
  renderFeed();
};

window.removeSet = function (encodedName, idx) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  const holdSw = timerCtrl.getHoldSw();
  if (holdSw.exerciseName === ex.name && holdSw.setIdx === idx) {
    timerCtrl.stopHoldStopwatchSilent();
  }
  const removed = draft.sets.splice(idx, 1)[0];
  if (removed && removed.logged) {
    sync.enqueue({ type: 'delete_log', entryId: removed.entryId });
  }
  // Renumber remaining sets AND re-sync shifted logged sets so Log never has set-number gaps
  draft.sets.forEach((s, i) => {
    const shifted = s.set !== i + 1;
    s.set = i + 1;
    if (shifted && s.logged) {
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, i) });
    }
  });
  renderFeed();
};

window.toggleExerciseRir = function (encodedName, val) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.rir = draft.rir === val ? '' : val;
  let synced = false;
  draft.sets.forEach((s, idx) => {
    if (s.logged) {
      synced = true;
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    }
  });
  if (!synced) draft._dirty = true;
  renderFeed();
};

window.selectBandOption = function (encodedName, band) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.note = String(draft.note || '').toLowerCase() === band.toLowerCase() ? '' : band;
  let synced = false;
  draft.sets.forEach((s, idx) => {
    if (s.logged) {
      synced = true;
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    }
  });
  if (!synced) draft._dirty = true;
  renderFeed();
};

window.setExerciseNoteLocal = function (encodedName, note) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.note = note;
  draft._dirty = true;
};

window.updateExerciseNote = function (encodedName, note) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.note = note;
  let synced = false;
  draft.sets.forEach((s, idx) => {
    if (s.logged) {
      synced = true;
      sync.enqueue({ type: 'upsert_log', entry: buildSetLogEntry(store, ex, draft, s, idx) });
    }
  });
  if (synced) draft._dirty = false;
};

// Structured Cardio handlers (writes to dedicated Cardio tab in v3, translates cleanly in v2)
window.setCardioField = function (encodedName, field, value, silent) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft[field] = value;
  if (draft.logged) {
    if (silent) {
      sync.scheduleDebounced('cardio::' + draft.entryId, () => {
        const latestStore = getStore();
        if (!latestStore || !draft.logged) return null;
        return { type: 'upsert_cardio', entry: buildCardioEntry(latestStore, ex, draft) };
      });
    } else {
      sync.enqueue({ type: 'upsert_cardio', entry: buildCardioEntry(store, ex, draft) });
    }
  } else {
    draft._dirty = true;
  }
  if (!silent) renderFeed();
};

window.toggleCardioDone = function (encodedName) {
  const store = getStore();
  const ex = findExerciseObj(encodedName);
  if (!store || !ex) return;
  const draft = getOrInitDraft(store, ex);
  draft.logged = !draft.logged;
  draft._dirty = false;
  if (draft.logged) {
    sync.enqueue({ type: 'upsert_cardio', entry: buildCardioEntry(store, ex, draft) });
  } else {
    sync.enqueue({ type: 'delete_cardio', entryId: draft.entryId });
  }
  renderFeed();
};

// Ad-hoc pickers
window.addQuickAdHoc = function (idx) {
  const store = getStore();
  if (!store) return;
  const tpl = (store.config.quickAdHoc || [])[idx];
  if (!tpl) return;
  const key = state.todayIso + '::' + state.todayDay;
  if (!state.adHocExercises[key]) state.adHocExercises[key] = [];
  if (!getExercisesForDay(store).some((e) => e.name === tpl.name)) {
    const fromCatalog = store.catalogByName[tpl.name];
    state.adHocExercises[key].push(
      fromCatalog
        ? Object.assign({}, fromCatalog, { _manual: true })
        : Object.assign({ estMinutes: 3, modeExplicit: true, _manual: true }, tpl)
    );
  }
  renderFeed();
};

window.addSelectedAdHoc = function () {
  const store = getStore();
  const sel = document.getElementById('adhocSelect');
  if (!store || !sel || !sel.value) return;
  const found = store.catalogByName[sel.value];
  if (!found) return;
  const key = state.todayIso + '::' + state.todayDay;
  if (!state.adHocExercises[key]) state.adHocExercises[key] = [];
  if (!getExercisesForDay(store).some((e) => e.name === found.name)) {
    state.adHocExercises[key].push(Object.assign({}, found, { _manual: true }));
  }
  sel.value = '';
  renderFeed();
};

// Rest timer handlers
window.startTimer = (sec) => timerCtrl.startTimer(sec);
window.adjustTimer = (delta) => timerCtrl.adjustTimer(delta);
window.stopTimer = () => timerCtrl.stopTimer();

// Modals (Trend, Analytics, History)
window.openExerciseTrend = function (encodedName) {
  const store = getStore();
  if (!store) return;
  const name = decodeURIComponent(encodedName);
  state.trendFilter = { exercise: name, metric: '', gym: '' };
  document.getElementById('trendTitle').textContent = name;
  document.getElementById('trendBody').innerHTML = renderTrendModalHtml(store, state, name, '', '');
  document.getElementById('trendModal').classList.remove('hidden');
};

window.setTrendFilter = function (encodedName, metric, gym) {
  const store = getStore();
  if (!store) return;
  const name = decodeURIComponent(encodedName);
  state.trendFilter = { exercise: name, metric, gym };
  document.getElementById('trendBody').innerHTML = renderTrendModalHtml(store, state, name, metric, gym);
};

window.closeTrend = function () {
  document.getElementById('trendModal').classList.add('hidden');
};

window.openAnalytics = function () {
  const store = getStore();
  if (!store) return;
  document.getElementById('analyticsBody').innerHTML = renderAnalyticsModalHtml(store, state);
  document.getElementById('analyticsModal').classList.remove('hidden');
};

window.closeAnalytics = function () {
  document.getElementById('analyticsModal').classList.add('hidden');
};

window.renderHistoryContent = function (query) {
  const store = getStore();
  if (!store) return;
  const body = document.getElementById('historyBody');
  const html = renderHistoryResultsHtml(store, state, query);
  const resultsEl = document.getElementById('historyResults');
  if (resultsEl) {
    resultsEl.innerHTML = html;
  } else {
    body.innerHTML =
      '<input id="historySearch" class="text-input" style="padding:9px 12px;font-size:13px;" type="search" placeholder="Search exercise…" oninput="renderHistoryContent(this.value)" />' +
      '<div id="historyResults" style="display:flex;flex-direction:column;gap:12px;">' + html + '</div>';
  }
};

window.openHistory = function () {
  if (!getStore()) return;
  document.getElementById('historyBody').innerHTML = '';
  window.renderHistoryContent('');
  document.getElementById('historyModal').classList.remove('hidden');
};

window.closeHistory = function () {
  document.getElementById('historyModal').classList.add('hidden');
};

// Boot: instant cached UI if previously connected, then focus-safe background refresh
if (hasCreds()) {
  const cached = loadJson(CACHE_KEY, null) || loadJson(LEGACY_CACHE_KEY, null);
  if (cached) {
    hydrateFromServer(cached, { background: false });
  }
  loadFromServer(false, { background: Boolean(cached) });
} else {
  renderSetupView();
}
