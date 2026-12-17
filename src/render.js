/**
 * Pure HTML view renderers for the Workout Tracker PWA (v3).
 */

import {
  APP_VERSION,
  DAYS,
  addDaysIso,
  buildCardioSummary,
  buildSessionSetSummary,
  chooseDefaultTrendMetric,
  computeBarbellPlates,
  dayNameForIso,
  escapeHtml,
  extractTrendPoints,
  formatLastSummary,
  formatShortDate,
  formatShortDateWithWeekday,
  getActiveGym,
  getEffectiveCue,
  getMondayIso,
  isBandExercise,
  isBarbellExercise,
  isGymMachineExercise,
  isMultiSetMode,
  localDateIso,
  parseNumericOutput,
  resolveMode,
  safeDomKey,
  selectExerciseSessions,
  selectLastCheckInBefore,
  selectLastSessionBefore,
  selectLatestBodyweight,
  selectRecentSessions,
  selectRecoveryWindow,
  selectWeeklyAdherence,
} from './domain.js';
import { formatClock, holdSwButtonId } from './timer.js';
import { CARDIO_MOD_PALETTE, renderProgressionSvg, renderRecoverySvg } from './charts.js';

export function plateReadoutId(exerciseName) {
  return 'plate_' + safeDomKey(exerciseName);
}

export function isExerciseComplete(ex, draft) {
  return isMultiSetMode(resolveMode(ex))
    ? draft.sets.some((s) => s.logged)
    : Boolean(draft.logged);
}

export function isAllSetsComplete(ex, draft, mode) {
  if (mode === 'cardio') return Boolean(draft.logged);
  if (isMultiSetMode(mode) && Array.isArray(draft.sets)) {
    return draft.sets.length > 0 && draft.sets.every((s) => s.logged);
  }
  return Boolean(draft.logged);
}

export function isCardCollapsed(state, ex, draft, mode) {
  if (mode !== 'cardio' && !isMultiSetMode(mode)) return false;
  if (Object.prototype.hasOwnProperty.call(state.cardCollapsed, ex.name)) {
    return Boolean(state.cardCollapsed[ex.name]);
  }
  return Boolean(state.prefs.collapseDone && isAllSetsComplete(ex, draft, mode));
}

function summarizeDraftForCollapse(ex, draft, mode) {
  if (mode === 'cardio') {
    if (!draft.logged) return ex.estMinutes ? ex.estMinutes + 'm' : 'Cardio';
    return buildCardioSummary({
      modality: draft.modality,
      durationMin: draft.durationMin,
      avgHr: draft.avgHr,
      outputLoad: draft.outputLoad,
      distanceMi: draft.distanceMi,
    }) || 'Cardio';
  }
  if (isMultiSetMode(mode) && Array.isArray(draft.sets)) {
    const logged = draft.sets.filter((s) => s.logged);
    if (!logged.length) return '0/' + draft.sets.length;
    return buildSessionSetSummary(logged);
  }
  if (draft.reps) return draft.reps + ' reps';
  if (draft.duration) return draft.duration + 's';
  return 'Done';
}

export function renderSetupHtml(state) {
  return (
    '<section class="setup-card">' +
      '<h2>Connect Your Google Sheet</h2>' +
      '<p>Paste your private Google Apps Script Web App URL and API Token once. Both stay strictly in this device\'s local storage.</p>' +
      (state.connectError ? '<div class="err-banner">' + escapeHtml(state.connectError) + '</div>' : '') +
      '<div>' +
        '<label class="field-label">Apps Script Web App URL</label>' +
        '<input id="setupUrl" class="text-input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="' + escapeHtml(state.creds.apiUrl || '') + '" />' +
      '</div>' +
      '<div>' +
        '<label class="field-label">API Token</label>' +
        '<input id="setupToken" class="text-input" type="password" placeholder="Paste API_TOKEN from Apps Script" value="' + escapeHtml(state.creds.apiToken || '') + '" />' +
      '</div>' +
      '<button class="primary-btn" onclick="submitSetup()">' +
        (state.connecting ? 'Testing connection…' : 'Test & Connect Sheet') +
      '</button>' +
    '</section>'
  );
}

export function renderDayStripHtml(store, activeIso) {
  const weekStart = getMondayIso(activeIso);
  const realToday = localDateIso();
  const weekIsos = [];
  for (let i = 0; i < 7; i++) weekIsos.push(addDaysIso(weekStart, i));

  return weekIsos
    .map((iso) => {
      const day = dayNameForIso(iso);
      const shortName = day.slice(0, 3);
      const dayNum = Number(iso.slice(8, 10));
      const list = (store.scheduleByDay && store.scheduleByDay[day]) || [];
      const mins = list.reduce((acc, e) => acc + (Number(e.estMinutes) || 0), 0);
      const classes = ['day-pill'];
      if (iso === realToday) classes.push('is-today');
      if (iso === activeIso) classes.push('active');
      if (iso > realToday) classes.push('is-future');
      return (
        '<button class="' + classes.join(' ') + '" onclick="setActiveDate(\'' + iso + '\')">' +
          '<span class="d-name">' + shortName + '</span>' +
          '<span class="d-date">' + dayNum + '</span>' +
          '<span class="d-min">' + mins + 'm</span>' +
        '</button>'
      );
    })
    .join('');
}

export function renderContextStripHtml(store, state) {
  const backfill = state.todayIso !== localDateIso();
  const gyms = store.config.gyms || [];
  const activeGym = getActiveGym(store.config, state.gymByDate, state.todayIso, state.todayDay);

  const gymHtml = gyms.length
    ? '<div class="gym-pills">' +
        gyms
          .map((g) => {
            const act = activeGym && activeGym.id === g.id ? ' active' : '';
            return '<button class="gym-pill' + act + '" onclick="selectGym(\'' + escapeHtml(g.id) + '\')">' + escapeHtml(g.label) + '</button>';
          })
          .join('') +
      '</div>'
    : '';

  return (
    '<div class="date-nav">' +
      '<button class="date-nav-btn" onclick="shiftActiveDate(-1)" title="Previous day" aria-label="Previous day">‹</button>' +
      '<button class="date-pill-btn' + (backfill ? ' is-backfill' : '') + '" onclick="openDatePicker()" title="Pick logging date">' +
        escapeHtml(formatShortDateWithWeekday(state.todayIso)) +
      '</button>' +
      '<input id="datePickerInput" type="date" class="hidden-date-input" value="' + escapeHtml(state.todayIso) + '" onchange="setActiveDate(this.value)" />' +
      '<button class="date-nav-btn" onclick="shiftActiveDate(1)" title="Next day" aria-label="Next day">›</button>' +
    '</div>' +
    gymHtml
  );
}

/**
 * Renders the zero-friction Daily Check-In card:
 * - When unsaved and collapsed, exposes a 1-tap inline pain scale + lumbar pills
 *   that save immediately on tap (no open -> tap -> Save ceremony).
 * - Bodyweight uses placeholder="Last: 184" rather than prefilling stale values.
 * - Bonus target (e.g. Mon/Tue Snacks) surfaces prominently on configured bonusDays.
 */
export function renderCheckInCardHtml(store, state) {
  const c = state.checkin;
  const lbl = store.config.checkinLabels;
  const prevCi = selectLastCheckInBefore(store, state.todayIso);
  const bwPlaceholder = prevCi && prevCi.bodyweight !== '' && prevCi.bodyweight != null
    ? ('Last: ' + prevCi.bodyweight)
    : 'lb';

  const summaryParts = [];
  if (c.pfPain !== '' && c.pfPain != null) summaryParts.push(lbl.painShort + ' ' + c.pfPain + '/10');
  if (c.lumbarFeel) summaryParts.push(c.lumbarFeel);
  if (c.bodyweight !== '' && c.bodyweight != null) summaryParts.push(c.bodyweight + ' lb');
  if (c.snacks) summaryParts.push(lbl.bonusShort + ': ' + c.snacks);
  const summaryText = summaryParts.length
    ? summaryParts.join(' • ')
    : ('Tap ' + lbl.painShort + ' to log');

  const painButtons = [0, 1, 2, 3, 4, 5, 6]
    .map((v) => {
      let cls = 'pain-btn';
      if (String(c.pfPain) === String(v)) {
        cls += v <= 1 ? ' sel-low' : v <= 3 ? ' sel-med' : ' sel-high';
      }
      return '<button class="' + cls + '" onclick="quickCheckInPain(' + v + ')">' + (v === 6 ? '6+' : v) + '</button>';
    })
    .join('');

  const lumbarOptions = lbl.lumbarOptions || ['Good', 'Tight', 'Guarded'];
  const lumbarButtons = lumbarOptions
    .map((opt) => {
      const active = c.lumbarFeel === opt;
      const lower = opt.toLowerCase();
      let cls = 'choice-pill';
      if (active) {
        cls += lower === 'good' ? ' active-good' : (lower === 'tight' ? ' active-warn' : ' active-bad');
      }
      return '<button class="' + cls + '" onclick="quickCheckInLumbar(\'' + escapeHtml(opt) + '\')">' + escapeHtml(opt) + '</button>';
    })
    .join('');

  const bonusDays = Array.isArray(lbl.bonusDays) ? lbl.bonusDays : [];
  const showBonus = bonusDays.length === 0 || bonusDays.includes(state.todayDay) || Boolean(c.snacks);
  const bonusChoices = (lbl.bonusOptions || ['Done', 'Partial', 'N/A'])
    .map((opt) => {
      const cls = 'choice-pill' + (c.snacks === opt ? ' active' : '');
      return '<button class="' + cls + '" onclick="quickCheckInBonus(\'' + escapeHtml(opt) + '\')">' + escapeHtml(opt) + '</button>';
    })
    .join('');

  const needsQuickBar = c.pfPain === '' || c.pfPain == null || !c.lumbarFeel;
  const quickBarHtml = !state.checkinOpen && needsQuickBar
    ? '<div class="checkin-quick-bar">' +
        '<div class="quick-ci-row">' +
          '<span class="quick-ci-label">' + escapeHtml(lbl.painShort) + '</span>' +
          '<div class="pain-scale compact">' + painButtons + '</div>' +
        '</div>' +
        '<div class="quick-ci-row">' +
          '<span class="quick-ci-label">Back</span>' +
          '<div class="pill-group">' + lumbarButtons + '</div>' +
        '</div>' +
      '</div>'
    : '';

  return (
    '<section class="checkin-card' + (c.saved ? ' is-saved' : '') + '">' +
      '<button class="checkin-header" onclick="toggleCheckIn()">' +
        '<span>Daily Check-In ' + (c.saved ? '<span class="ci-saved-dot">✓</span>' : '') + '</span>' +
        '<span class="checkin-summary">' + escapeHtml(summaryText) + ' ' + (state.checkinOpen ? '▴' : '▾') + '</span>' +
      '</button>' +
      quickBarHtml +
      (state.checkinOpen
        ? '<div class="checkin-body">' +
            '<div>' +
              '<label class="field-label">' + escapeHtml(lbl.painLabel) + '</label>' +
              '<div class="pain-scale">' + painButtons + '</div>' +
            '</div>' +
            '<div>' +
              '<label class="field-label">' + escapeHtml(lbl.lumbarLabel || 'Lumbar / Hip Feel') + '</label>' +
              '<div class="pill-group">' + lumbarButtons + '</div>' +
            '</div>' +
            '<div class="' + (showBonus ? 'checkin-grid' : '') + '">' +
              '<div>' +
                '<label class="field-label">Bodyweight (lb)</label>' +
                '<input class="num-input" style="min-height:38px;padding:7px;" type="number" step="0.1" inputmode="decimal" placeholder="' + escapeHtml(bwPlaceholder) + '" value="' + escapeHtml(c.bodyweight) + '" oninput="setCheckInField(\'bodyweight\', this.value, true)" onchange="saveCheckIn(true)" />' +
              '</div>' +
              (showBonus
                ? '<div>' +
                    '<label class="field-label">' + escapeHtml(lbl.bonusLabel) + '</label>' +
                    '<div class="pill-group">' + bonusChoices + '</div>' +
                  '</div>'
                : '') +
            '</div>' +
            '<div>' +
              '<label class="field-label">Quick Note</label>' +
              '<input class="text-input" style="padding:8px 10px;font-size:13px;" type="text" placeholder="' + escapeHtml(lbl.notePlaceholder) + '" value="' + escapeHtml(c.notes) + '" oninput="setCheckInField(\'notes\', this.value, true)" onchange="saveCheckIn(true)" />' +
            '</div>' +
            '<button class="primary-btn ' + (c.saved ? 'done' : '') + '" onclick="saveCheckIn(false)">' +
              (c.saved ? 'Check-In Saved ✓' : 'Save Daily Check-In') +
            '</button>' +
          '</div>'
        : '') +
    '</section>'
  );
}

export function renderExerciseCardHtml(store, state, ex, draft, holdSw) {
  const mode = resolveMode(ex);
  const cfg = store.config;
  const activeGym = getActiveGym(cfg, state.gymByDate, state.todayIso, state.todayDay);
  const hist = selectLastSessionBefore(store, ex.name, state.todayIso);
  const gymHist = activeGym && isGymMachineExercise(ex, cfg)
    ? selectLastSessionBefore(store, ex.name, state.todayIso, activeGym.id)
    : null;

  const done = isExerciseComplete(ex, draft);
  const allSetsDone = isAllSetsComplete(ex, draft, mode);
  const safeName = escapeHtml(ex.name);
  const encodedName = encodeURIComponent(ex.name);
  const effectiveCue = getEffectiveCue(ex, cfg, activeGym);

  if (isCardCollapsed(state, ex, draft, mode)) {
    const sum = summarizeDraftForCollapse(ex, draft, mode);
    const doneSets = isMultiSetMode(mode) && Array.isArray(draft.sets)
      ? draft.sets.filter((s) => s.logged).length
      : (done ? 1 : 0);
    const totalSets = isMultiSetMode(mode) && Array.isArray(draft.sets) ? draft.sets.length : 1;
    const leadIcon = allSetsDone
      ? '<span class="collapsed-check">✓</span>'
      : '<span class="collapsed-badge' + (done ? ' partial' : '') + '">' + (mode === 'cardio' ? '○' : (doneSets + '/' + totalSets)) + '</span>';
    return (
      '<article class="ex-card' + (done ? ' is-done' : '') + ' is-collapsed" onclick="toggleCardCollapse(\'' + encodedName + '\')">' +
        '<div class="collapsed-row">' +
          leadIcon +
          '<span class="ex-name">' + safeName + '</span>' +
          '<span class="collapsed-sum">' + escapeHtml(sum) + '</span>' +
          '<span class="collapsed-chev">▾</span>' +
        '</div>' +
      '</article>'
    );
  }

  let lastHtml = formatLastSummary(hist);
  if (gymHist && activeGym && (!hist || gymHist.date !== hist.date)) {
    const gymSnippet =
      escapeHtml(activeGym.label) + ' (' + escapeHtml(formatShortDate(gymHist.date)) + '): <strong>' +
      escapeHtml(buildSessionSetSummary(gymHist.sets)) + '</strong>';
    lastHtml = lastHtml ? (lastHtml + '<br />' + gymSnippet) : gymSnippet;
  }
  const hasAnyHist = Boolean(hist || gymHist || selectExerciseSessions(store, ex.name).length > 0);
  const uniBadge = ex.unilateral ? '<span class="meta-pill" title="Log per side">L/R</span>' : '';

  if (mode === 'cardio') {
    const mods = cfg.cardioModalities
      .map((m) =>
        '<button class="choice-pill' + (draft.modality === m ? ' active' : '') + '" onclick="setCardioField(\'' + encodedName + '\',\'modality\',\'' + escapeHtml(m) + '\',false)">' + escapeHtml(m) + '</button>'
      )
      .join('');
    const isRun = /run/i.test(draft.modality || '');
    const outputLabel = isRun ? 'Pace / Effort' : 'Res / Watts';
    const outputPlaceholder = isRun ? 'e.g. 9:30/mi' : 'e.g. Res 15';

    return (
      '<article class="ex-card' + (done ? ' is-done' : '') + '">' +
        '<div class="weighted-head">' +
          '<div class="ex-info">' +
            '<div class="ex-name-row"><span class="ex-name clickable" onclick="openExerciseTrend(\'' + encodedName + '\')">' + safeName + (hasAnyHist ? ' <span class="trend-arrow">↗</span>' : '') + '</span><span class="ex-time">' + (ex.estMinutes || 0) + 'm</span></div>' +
            (effectiveCue ? '<div class="ex-cue">' + escapeHtml(effectiveCue) + '</div>' : '') +
            (lastHtml ? '<div class="ex-last clickable" onclick="openExerciseTrend(\'' + encodedName + '\')">' + lastHtml + '</div>' : '') +
          '</div>' +
          '<button class="status-toggle-btn" onclick="toggleCardCollapse(\'' + encodedName + '\')" title="Collapse card"><span>' + (done ? 'Logged ✓' : 'Cardio') + '</span><span class="head-chev">▴</span></button>' +
        '</div>' +
        '<div class="cardio-body">' +
          '<div class="pill-group">' + mods + '</div>' +
          '<div class="cardio-inputs">' +
            '<div><label class="field-label">Duration (min)</label><input class="num-input" type="number" inputmode="numeric" value="' + escapeHtml(draft.durationMin) + '" oninput="setCardioField(\'' + encodedName + '\',\'durationMin\',this.value,true)" /></div>' +
            '<div><label class="field-label">Avg HR (bpm)</label><input class="num-input" type="number" inputmode="numeric" placeholder="e.g. 137" value="' + escapeHtml(draft.avgHr) + '" oninput="setCardioField(\'' + encodedName + '\',\'avgHr\',this.value,true)" /></div>' +
          '</div>' +
          '<div class="cardio-inputs-3">' +
            '<div><label class="field-label">' + outputLabel + '</label><input class="text-input compact-input" type="text" placeholder="' + outputPlaceholder + '" value="' + escapeHtml(draft.outputLoad) + '" oninput="setCardioField(\'' + encodedName + '\',\'outputLoad\',this.value,true)" /></div>' +
            '<div><label class="field-label">Dist (mi)</label><input class="num-input compact-num" type="number" step="0.1" inputmode="decimal" placeholder="opt" value="' + escapeHtml(draft.distanceMi) + '" oninput="setCardioField(\'' + encodedName + '\',\'distanceMi\',this.value,true)" /></div>' +
            '<div><label class="field-label">Drift %</label><input class="num-input compact-num" type="number" step="0.5" inputmode="decimal" placeholder="<5%" value="' + escapeHtml(draft.hrDriftPct) + '" oninput="setCardioField(\'' + encodedName + '\',\'hrDriftPct\',this.value,true)" /></div>' +
          '</div>' +
          '<input class="text-input note-inline" type="text" placeholder="Cadence, shoes, feel notes…" value="' + escapeHtml(draft.note) + '" oninput="setCardioField(\'' + encodedName + '\',\'note\',this.value,true)" />' +
          '<button class="primary-btn' + (done ? ' done' : '') + '" onclick="toggleCardioDone(\'' + encodedName + '\')">' +
            (done ? 'Completed ✓ (Tap to Undo)' : 'Log ' + safeName + ' ✓') +
          '</button>' +
        '</div>' +
      '</article>'
    );
  }

  if (isMultiSetMode(mode)) {
    const doneSets = draft.sets.filter((s) => s.logged).length;
    const setRows = draft.sets
      .map((s, idx) => {
        const hasRemove = draft.sets.length > 1;
        if (mode === 'weighted') {
          const wtPlaceholder = ex.loadBasis === 'assisted_offset' ? '-lb / 0' : (ex.loadBasis === 'per_hand' ? 'lb/hand' : 'lb');
          return (
            '<div class="set-row' + (s.logged ? ' logged' : '') + (hasRemove ? ' has-remove' : '') + '">' +
              '<span class="set-num">' + (idx + 1) + '</span>' +
              '<input class="num-input" type="number" step="0.5" placeholder="' + wtPlaceholder + '" value="' + escapeHtml(s.weight) + '" oninput="updateSetField(\'' + encodedName + '\',' + idx + ',\'weight\',this.value)" />' +
              '<span class="x-sep">×</span>' +
              '<input class="num-input" type="number" step="0.5" inputmode="decimal" placeholder="' + (ex.unilateral ? 'reps/side' : 'reps') + '" value="' + escapeHtml(s.reps) + '" oninput="updateSetField(\'' + encodedName + '\',' + idx + ',\'reps\',this.value)" />' +
              '<button class="set-check-btn" onclick="toggleSetDone(\'' + encodedName + '\',' + idx + ')" aria-label="Complete set">✓</button>' +
              (hasRemove ? '<button class="set-del-btn" onclick="removeSet(\'' + encodedName + '\',' + idx + ')" title="Remove set">×</button>' : '') +
            '</div>'
          );
        }
        if (mode === 'timed') {
          const isRunning = holdSw && holdSw.exerciseName === ex.name && holdSw.setIdx === idx;
          return (
            '<div class="set-row timed' + (s.logged ? ' logged' : '') + (hasRemove ? ' has-remove' : '') + '">' +
              '<span class="set-num">' + (idx + 1) + '</span>' +
              '<input class="num-input" type="number" inputmode="numeric" placeholder="' + (ex.unilateral ? 'sec/side' : 'sec (hold)') + '" value="' + escapeHtml(s.duration) + '" oninput="updateSetField(\'' + encodedName + '\',' + idx + ',\'duration\',this.value)" />' +
              '<button id="' + holdSwButtonId(ex.name, idx) + '" class="sw-btn' + (isRunning ? ' running' : '') + '" onclick="toggleHoldTimer(\'' + encodedName + '\',' + idx + ')" title="Start/stop hold timer">' +
                (isRunning ? ('⏹ ' + holdSw.elapsedSec + 's') : '▶') +
              '</button>' +
              '<button class="set-check-btn" onclick="toggleSetDone(\'' + encodedName + '\',' + idx + ')" aria-label="Complete set">✓</button>' +
              (hasRemove ? '<button class="set-del-btn" onclick="removeSet(\'' + encodedName + '\',' + idx + ')" title="Remove set">×</button>' : '') +
            '</div>'
          );
        }
        return (
          '<div class="set-row single' + (s.logged ? ' logged' : '') + (hasRemove ? ' has-remove' : '') + '">' +
            '<span class="set-num">' + (idx + 1) + '</span>' +
            '<input class="num-input" type="number" step="0.5" inputmode="decimal" placeholder="' + (ex.unilateral ? 'reps/side' : 'reps') + '" value="' + escapeHtml(s.reps) + '" oninput="updateSetField(\'' + encodedName + '\',' + idx + ',\'reps\',this.value)" />' +
            '<button class="set-check-btn" onclick="toggleSetDone(\'' + encodedName + '\',' + idx + ')" aria-label="Complete set">✓</button>' +
            (hasRemove ? '<button class="set-del-btn" onclick="removeSet(\'' + encodedName + '\',' + idx + ')" title="Remove set">×</button>' : '') +
          '</div>'
        );
      })
      .join('');

    const emptyLast =
      mode === 'weighted'
        ? 'No prior weight logged yet'
        : (mode === 'timed' ? 'No prior hold logged yet' : 'No prior reps logged yet');

    let plateBarHtml = '';
    if (mode === 'weighted' && isBarbellExercise(ex, cfg)) {
      const activeSet = draft.sets.find((s) => s.weight !== '' && s.weight != null && Number(s.weight) > 0);
      const activeW = activeSet ? Number(activeSet.weight) : 0;
      const plateInfo = computeBarbellPlates(activeW, cfg.barbellBarWeight);
      plateBarHtml =
        '<div class="plate-bar">' +
          '<button class="plate-readout" onclick="setWeightBySide(\'' + encodedName + '\')" title="Tap to set weight by plates per side">' +
            '<span id="' + plateReadoutId(ex.name) + '">' + escapeHtml(plateInfo ? plateInfo.text : 'Tap to enter /side') + '</span>' +
          '</button>' +
          '<div class="step-group">' +
            '<button class="step-btn" onclick="bumpCardWeight(\'' + encodedName + '\', -5)">−5</button>' +
            '<button class="step-btn" onclick="bumpCardWeight(\'' + encodedName + '\', 5)">+5</button>' +
          '</div>' +
        '</div>';
    }

    // 1-tap Band chips for band exercises (Pallof Press, Side Plank Clamshell, etc.)
    const bandBarHtml = isBandExercise(ex)
      ? '<div class="chip-strip">' +
          (cfg.bandOptions || []).map((b) => {
            const active = String(draft.note || '').toLowerCase() === b.toLowerCase();
            return '<button class="tag-chip' + (active ? ' active' : '') + '" onclick="selectBandOption(\'' + encodedName + '\',\'' + escapeHtml(b) + '\')">' + escapeHtml(b) + '</button>';
          }).join('') +
        '</div>'
      : '';

    // 1-tap RIR / Feel chips on weighted exercises (recovers lost Keep autoregulation + safety cues)
    const rirBarHtml = mode === 'weighted'
      ? '<div class="chip-strip">' +
          (cfg.rirOptions || []).map((opt) => {
            const active = draft.rir === opt;
            const isCaution = /caution|warn|flag/i.test(opt);
            const cls = 'tag-chip' + (active ? (isCaution ? ' active-warn' : ' active') : '');
            return '<button class="' + cls + '" onclick="toggleExerciseRir(\'' + encodedName + '\',\'' + escapeHtml(opt) + '\')">' + escapeHtml(isCaution ? '⚠ ' + opt : opt) + '</button>';
          }).join('') +
        '</div>'
      : '';

    const gymHint = activeGym && isGymMachineExercise(ex, cfg)
      ? '<span class="meta-pill gym-pill-tag">' + escapeHtml(activeGym.id) + '</span>'
      : '';

    return (
      '<article class="ex-card' + (done ? ' is-done' : '') + '">' +
        '<div class="weighted-head">' +
          '<div class="ex-info">' +
            '<div class="ex-name-row"><span class="ex-name clickable" onclick="openExerciseTrend(\'' + encodedName + '\')">' + safeName + (hasAnyHist ? ' <span class="trend-arrow">↗</span>' : '') + ' ' + uniBadge + gymHint + '</span><span class="ex-time">' + (ex.estMinutes ? ex.estMinutes + 'm' : '') + '</span></div>' +
            (effectiveCue ? '<div class="ex-cue">' + escapeHtml(effectiveCue) + '</div>' : '') +
            (lastHtml ? '<div class="ex-last clickable" onclick="openExerciseTrend(\'' + encodedName + '\')">' + lastHtml + '</div>' : '<div class="ex-last">' + emptyLast + '</div>') +
          '</div>' +
          '<button class="status-toggle-btn" onclick="toggleCardCollapse(\'' + encodedName + '\')" title="Collapse card"><span>' + doneSets + '/' + draft.sets.length + '</span><span class="head-chev">▴</span></button>' +
        '</div>' +
        '<div class="sets-list">' + setRows + '</div>' +
        plateBarHtml +
        bandBarHtml +
        rirBarHtml +
        '<div class="card-footer">' +
          '<button class="mini-btn" onclick="addSet(\'' + encodedName + '\')">+ Set</button>' +
          (mode === 'reps' ? '<button class="mini-btn" onclick="convertToWeighted(\'' + encodedName + '\')">+ lb</button>' : '') +
          (mode === 'weighted' && (ex._prevMode || draft.prevMode) ? '<button class="mini-btn" onclick="revertFromWeighted(\'' + encodedName + '\')">− lb</button>' : '') +
          '<input class="text-input note-inline" type="text" placeholder="Note (form, L vs R, tempo)…" value="' + escapeHtml(draft.note) + '" oninput="setExerciseNoteLocal(\'' + encodedName + '\', this.value)" onchange="updateExerciseNote(\'' + encodedName + '\', this.value)" />' +
        '</div>' +
      '</article>'
    );
  }

  return (
    '<article class="ex-card' + (done ? ' is-done' : '') + '">' +
      '<div class="check-row">' +
        '<div class="check-tap-area" onclick="toggleCheckDone(\'' + encodedName + '\')">' +
          '<div class="check-circle">✓</div>' +
          '<div class="ex-info">' +
            '<div class="ex-name-row"><span class="ex-name">' + safeName + ' ' + uniBadge + '</span><span class="ex-time">' + (ex.estMinutes ? ex.estMinutes + 'm' : '') + '</span></div>' +
            (effectiveCue ? '<div class="ex-cue">' + escapeHtml(effectiveCue) + '</div>' : '') +
            (lastHtml ? '<div class="ex-last clickable" onclick="event.stopPropagation();openExerciseTrend(\'' + encodedName + '\')">' + lastHtml + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<button class="more-btn" onclick="toggleCheckExpand(\'' + encodedName + '\')" title="Log reps/seconds/note">⋯</button>' +
      '</div>' +
      (draft.expanded
        ? '<div class="check-extra">' +
            '<div class="cardio-inputs">' +
              '<input class="num-input" style="min-height:36px;padding:6px;font-size:13px;" type="number" step="0.5" inputmode="decimal" placeholder="Reps (opt)" value="' + escapeHtml(draft.reps) + '" oninput="setCheckDetailLocal(\'' + encodedName + '\',\'reps\',this.value)" onchange="updateCheckDetail(\'' + encodedName + '\',\'reps\',this.value)" />' +
              '<input class="num-input" style="min-height:36px;padding:6px;font-size:13px;" type="number" inputmode="numeric" placeholder="Hold sec (opt)" value="' + escapeHtml(draft.duration) + '" oninput="setCheckDetailLocal(\'' + encodedName + '\',\'duration\',this.value)" onchange="updateCheckDetail(\'' + encodedName + '\',\'duration\',this.value)" />' +
            '</div>' +
            '<div style="display:flex;gap:6px;">' +
              '<input class="text-input note-inline" type="text" placeholder="Optional note…" value="' + escapeHtml(draft.note) + '" oninput="setCheckDetailLocal(\'' + encodedName + '\',\'note\',this.value)" onchange="updateCheckDetail(\'' + encodedName + '\',\'note\',this.value)" />' +
              '<button class="mini-btn" onclick="convertToWeighted(\'' + encodedName + '\')">+ Weight</button>' +
            '</div>' +
          '</div>'
        : '') +
    '</article>'
  );
}

export function renderAdHocCardHtml(store, state) {
  const quickList = store.config.quickAdHoc || [];
  const chips = quickList
    .map((q, idx) => '<button class="quick-chip" onclick="addQuickAdHoc(' + idx + ')">+ ' + escapeHtml(q.name) + '</button>')
    .join('');

  const catalogOptions = (store.allExercises || [])
    .map((e) => '<option value="' + escapeHtml(e.name) + '">' + escapeHtml(e.name) + ' (' + escapeHtml(e.category) + ')</option>')
    .join('');

  const otherDayOptions = DAYS.filter((d) => d !== state.todayDay)
    .map((d) => '<option value="' + escapeHtml(d) + '">' + escapeHtml(d) + '\'s exercises</option>')
    .join('');

  return (
    '<section class="adhoc-card">' +
      '<div class="adhoc-title">Add Ad-Hoc Exercise (' + escapeHtml(formatShortDate(state.todayIso)) + ' Only)</div>' +
      '<div class="quick-chips">' + chips + '</div>' +
      '<div class="adhoc-custom-row">' +
        '<select id="adhocSelect" class="select-input" style="padding:9px 10px;font-size:13px;">' +
          '<option value="">Pick any exercise from Sheet…</option>' +
          catalogOptions +
        '</select>' +
        '<button class="mini-btn" style="padding:0 14px;color:var(--text);" onclick="addSelectedAdHoc()">Add</button>' +
      '</div>' +
      '<div class="adhoc-custom-row">' +
        '<select id="templateDaySelect" class="select-input" style="padding:8px 10px;font-size:12px;color:var(--text-muted);">' +
          '<option value="">Shift another day\'s workout onto ' + escapeHtml(formatShortDate(state.todayIso)) + '…</option>' +
          otherDayOptions +
        '</select>' +
        '<button class="mini-btn" style="padding:0 12px;" onclick="loadDayTemplateIntoActiveDate()">Load</button>' +
      '</div>' +
    '</section>'
  );
}

export function renderTimerDockHtml(timer, autoRest) {
  if (timer.running || timer.totalSec > 0) {
    const finished = timer.remainingSec === 0 && timer.totalSec > 0;
    return (
      '<div class="timer-running">' +
        '<div style="display:flex;align-items:center;gap:10px;">' +
          '<span class="timer-label">Rest</span>' +
          '<span class="timer-display' + (finished ? ' done' : '') + '">' + (finished ? 'GO!' : formatClock(timer.remainingSec)) + '</span>' +
        '</div>' +
        '<div class="timer-controls">' +
          '<button class="timer-chip" onclick="adjustTimer(-15)">−15s</button>' +
          '<button class="timer-chip" onclick="adjustTimer(15)">+15s</button>' +
          '<button class="timer-chip" onclick="stopTimer()">Done</button>' +
        '</div>' +
      '</div>'
    );
  }
  const presets = [
    { sec: 60, lbl: '60s' },
    { sec: 90, lbl: '90s' },
    { sec: 120, lbl: '2m' },
    { sec: 180, lbl: '3m' },
  ];
  return (
    '<div class="timer-presets">' +
      '<span class="timer-label">Rest</span>' +
      presets
        .map((p) => {
          const cls = 'timer-chip' + (timer.suggestedSec === p.sec ? ' suggested' : '');
          return '<button class="' + cls + '" onclick="startTimer(' + p.sec + ')">' + p.lbl + '</button>';
        })
        .join('') +
    '</div>' +
    '<button class="timer-chip' + (autoRest ? ' suggested' : '') + '" onclick="togglePref(\'autoRest\')" title="Auto-start rest timer when a set is checked">' +
      (autoRest ? 'Auto ✓' : 'Auto') +
    '</button>'
  );
}

export function renderTrendModalHtml(store, state, exerciseName, selectedMetric, selectedGym) {
  const exMeta = store.catalogByName[exerciseName] || { name: exerciseName };
  const allSessions = selectExerciseSessions(store, exerciseName, state.todayIso);
  if (!allSessions.length) {
    return '<div class="empty-state">No sessions logged for ' + escapeHtml(exerciseName) + ' yet.</div>';
  }

  const gymsPresent = [];
  allSessions.forEach((s) => {
    if (s.gym && !gymsPresent.includes(s.gym)) gymsPresent.push(s.gym);
  });
  const activeGymFilter = selectedGym && gymsPresent.includes(selectedGym) ? selectedGym : '';
  const sessions = activeGymFilter
    ? allSessions.filter((s) => s.gym === activeGymFilter)
    : allSessions;

  const isCardio = resolveMode(exMeta) === 'cardio';
  const metric = selectedMetric || chooseDefaultTrendMetric(sessions, exMeta);
  const latestBw = selectLatestBodyweight(store, state.todayIso) || 180;
  const { points, unitLabel } = extractTrendPoints(sessions, metric, exMeta, latestBw);

  const metricChoices = isCardio
    ? [
        { id: 'cardioMin', lbl: 'Duration' },
        { id: 'cardioHr', lbl: 'Avg HR' },
        { id: 'cardioEff', lbl: 'Output/HR' },
      ]
    : [
        { id: 'e1rm', lbl: 'e1RM' },
        { id: 'topWeight', lbl: 'Top lb' },
        { id: 'reps', lbl: 'Total Reps' },
        { id: 'duration', lbl: 'Hold Sec' },
      ].filter((opt) => {
        if (opt.id === 'duration') return sessions.some((s) => s.sets.some((x) => Number(x.duration) > 0));
        if (opt.id === 'e1rm' || opt.id === 'topWeight') return sessions.some((s) => s.sets.some((x) => x.weight !== '' && x.weight != null));
        return true;
      });

  const encName = encodeURIComponent(exerciseName);
  const metricPillsHtml = metricChoices.length > 1
    ? '<div class="pill-group">' +
        metricChoices
          .map((m) =>
            '<button class="choice-pill' + (metric === m.id ? ' active' : '') + '" onclick="setTrendFilter(\'' + encName + '\',\'' + m.id + '\',\'' + escapeHtml(activeGymFilter) + '\')">' + escapeHtml(m.lbl) + '</button>'
          )
          .join('') +
      '</div>'
    : '';

  const gymPillsHtml = gymsPresent.length > 1
    ? '<div class="pill-group">' +
        '<button class="choice-pill' + (!activeGymFilter ? ' active' : '') + '" onclick="setTrendFilter(\'' + encName + '\',\'' + escapeHtml(metric) + '\',\'\')">All Gyms</button>' +
        gymsPresent
          .map((gid) => {
            const gObj = (store.config.gyms || []).find((g) => g.id === gid);
            const label = gObj ? gObj.label : gid;
            return '<button class="choice-pill' + (activeGymFilter === gid ? ' active' : '') + '" onclick="setTrendFilter(\'' + encName + '\',\'' + escapeHtml(metric) + '\',\'' + escapeHtml(gid) + '\')">' + escapeHtml(label) + '</button>';
          })
          .join('') +
      '</div>'
    : '';

  const latestSess = sessions[sessions.length - 1];
  const bestVal = points.length ? Math.max(...points.map((p) => p.value)) : null;
  const bestStr = bestVal !== null
    ? (metric === 'cardioMin' ? bestVal + 'm' : metric === 'cardioHr' ? bestVal + ' bpm' : metric === 'duration' ? bestVal + 's' : metric === 'reps' ? bestVal + ' reps' : bestVal + (metric === 'cardioEff' ? '' : ' lb'))
    : '—';

  const rowsHtml = sessions
    .slice()
    .reverse()
    .map((sess) => {
      const uniqNotes = [];
      const uniqRir = [];
      sess.sets.forEach((s) => {
        const n = String(s.notes || '').trim();
        if (n && !uniqNotes.includes(n)) uniqNotes.push(n);
        const r = String(s.rir || '').trim();
        if (r && !uniqRir.includes(r)) uniqRir.push(r);
      });
      const badges = [
        sess.gym ? '<span class="meta-pill gym-pill-tag">' + escapeHtml(sess.gym) + '</span>' : '',
        uniqRir.length ? '<span class="meta-pill">' + escapeHtml(uniqRir.join(', ')) + '</span>' : '',
      ].filter(Boolean).join(' ');

      const summary = sess.isCardio && sess.cardio
        ? buildCardioSummary(sess.cardio)
        : buildSessionSetSummary(sess.sets);

      return (
        '<div class="trend-row">' +
          '<div class="trend-row-top">' +
            '<strong>' + escapeHtml(formatShortDate(sess.date)) + (sess.day ? ' <span class="trend-day">(' + escapeHtml(sess.day.slice(0, 3)) + ')</span>' : '') + ' ' + badges + '</strong>' +
            '<span class="trend-sets">' + escapeHtml(summary) + '</span>' +
          '</div>' +
          (sess.isCardio && sess.cardio && sess.cardio.notes
            ? '<div class="trend-note">' + escapeHtml(sess.cardio.notes) + '</div>'
            : (!sess.isCardio && uniqNotes.length ? '<div class="trend-note">' + escapeHtml(uniqNotes.join(' • ')) + '</div>' : '')) +
        '</div>'
      );
    })
    .join('');

  return (
    '<div class="trend-stats">' +
      '<div class="stat-tile"><span class="stat-k">Sessions</span><strong class="stat-v">' + sessions.length + '</strong></div>' +
      '<div class="stat-tile"><span class="stat-k">Best (' + escapeHtml(unitLabel || metric) + ')</span><strong class="stat-v">' + escapeHtml(bestStr) + '</strong></div>' +
      '<div class="stat-tile"><span class="stat-k">Latest</span><strong class="stat-v">' + escapeHtml(formatShortDate(latestSess.date)) + '</strong></div>' +
    '</div>' +
    (metricPillsHtml || gymPillsHtml ? '<div class="trend-filters">' + metricPillsHtml + gymPillsHtml + '</div>' : '') +
    '<div class="chart-card">' + renderProgressionSvg(points, unitLabel, store.config.gyms) + '</div>' +
    '<div class="trend-list">' + rowsHtml + '</div>'
  );
}

export function renderAnalyticsModalHtml(store, state) {
  const cfg = store.config;
  const weekly = selectWeeklyAdherence(store, state.todayIso);
  const catOrder = store.categoryOrder || cfg.categoryOrder || [];
  const orderedCats = Object.keys(weekly.byCategory).sort((a, b) => {
    const ia = catOrder.indexOf(a);
    const ib = catOrder.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const overallPct = weekly.totalTarget ? Math.round((weekly.totalHits / weekly.totalTarget) * 100) : 0;

  const adherenceHtml = orderedCats
    .map((cat) => {
      const g = weekly.byCategory[cat];
      const pct = g.target ? Math.round((g.hits / g.target) * 100) : 0;
      const chips = g.items
        .map((it) => {
          const met = it.count >= it.target;
          const part = !met && it.count > 0;
          const cls = 'adherence-chip' + (met ? ' hit' : (part ? ' partial' : ''));
          return '<button class="' + cls + '" onclick="openExerciseTrend(\'' + encodeURIComponent(it.name) + '\')">' + escapeHtml(it.name) + ' <strong>' + it.count + '/' + it.target + '</strong></button>';
        })
        .join('');
      return (
        '<div class="adherence-card">' +
          '<div class="adherence-head"><span>' + escapeHtml(cat) + '</span><span>' + g.hits + '/' + g.target + ' (' + pct + '%)</span></div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
          '<div class="adherence-chips">' + chips + '</div>' +
        '</div>'
      );
    })
    .join('');

  const recoveryEnd = localDateIso();
  const recovery = selectRecoveryWindow(store, recoveryEnd, 30);
  const painVals = recovery.checkIns
    .map((c) => (c.pfPain !== '' && c.pfPain != null ? Number(c.pfPain) : NaN))
    .filter((v) => !isNaN(v));
  const avgPain = painVals.length
    ? (painVals.reduce((a, b) => a + b, 0) / painVals.length).toFixed(1)
    : '—';
  const latestBw = selectLatestBodyweight(store, recoveryEnd);
  const latestBwStr = latestBw != null ? latestBw + ' lb' : '—';

  const totalCardioMin = recovery.cardio.reduce((acc, c) => acc + (Number(c.durationMin) || 0), 0);
  const hrVals = recovery.cardio.map((c) => Number(c.avgHr)).filter((v) => !isNaN(v) && v > 0);
  const avgCardioHr = hrVals.length ? Math.round(hrVals.reduce((a, b) => a + b, 0) / hrVals.length) + ' bpm' : '—';

  const legendHtml = cfg.cardioModalities
    .map((m, i) => '<span class="legend-item"><span class="legend-dot" style="background:' + CARDIO_MOD_PALETTE[i % CARDIO_MOD_PALETTE.length] + '"></span>' + escapeHtml(m) + '</span>')
    .join('') +
    '<span class="legend-item" style="margin-left:auto;color:var(--text-dim);">✓ Good · ~ Tight · ! Guarded</span>';

  const recentCiRows = recovery.checkIns
    .slice(-7)
    .reverse()
    .map((c) => {
      const parts = [];
      if (c.pfPain !== '' && c.pfPain != null) parts.push(cfg.checkinLabels.painShort + ' ' + c.pfPain + '/10');
      if (c.lumbarFeel) parts.push('Back: ' + c.lumbarFeel);
      if (c.bodyweight !== '' && c.bodyweight != null) parts.push(c.bodyweight + ' lb');
      if (c.snacks) parts.push(cfg.checkinLabels.bonusShort + ': ' + c.snacks);
      return (
        '<div class="trend-row">' +
          '<div class="trend-row-top"><strong>' + escapeHtml(formatShortDate(c.date)) + '</strong><span class="trend-sets">' + escapeHtml(parts.join(' • ')) + '</span></div>' +
          (c.notes ? '<div class="trend-note">' + escapeHtml(c.notes) + '</div>' : '') +
        '</div>'
      );
    })
    .join('');

  const effRows = recovery.cardio
    .slice(-5)
    .reverse()
    .map((c) => {
      const out = parseNumericOutput(c.outputLoad);
      const hr = Number(c.avgHr);
      const eff = out && hr > 0 ? ' • Eff ' + (out / hr).toFixed(3) : '';
      return (
        '<div class="trend-row">' +
          '<div class="trend-row-top"><strong>' + escapeHtml(formatShortDate(c.date)) + ' (' + escapeHtml(c.sessionType) + ')</strong><span class="trend-sets">' + escapeHtml(buildCardioSummary(c) + eff) + '</span></div>' +
          (c.notes ? '<div class="trend-note">' + escapeHtml(c.notes) + '</div>' : '') +
        '</div>'
      );
    })
    .join('');

  return (
    '<div class="section-label-row">' +
      '<span class="cat-title">This Week (' + escapeHtml(formatShortDate(weekly.weekStart)) + ' – ' + escapeHtml(formatShortDate(weekly.weekEnd)) + ')</span>' +
      '<strong style="font-size:13px;">' + weekly.totalHits + '/' + weekly.totalTarget + ' (' + overallPct + '%)</strong>' +
    '</div>' +
    (adherenceHtml || '<div class="empty-state">No weekly targets configured.</div>') +
    '<div class="section-label-row" style="margin-top:6px;">' +
      '<span class="cat-title">Cardio &amp; Recovery (Last 14d)</span>' +
      '<span style="font-size:10.5px;color:var(--text-dim);">Bars = min · Grid = ' + escapeHtml(cfg.checkinLabels.painShort) + '/Back</span>' +
    '</div>' +
    '<div class="trend-stats four-col">' +
      '<div class="stat-tile"><span class="stat-k">Avg ' + escapeHtml(cfg.checkinLabels.painShort) + ' (30d)</span><strong class="stat-v">' + escapeHtml(String(avgPain)) + '</strong></div>' +
      '<div class="stat-tile"><span class="stat-k">Bodyweight</span><strong class="stat-v">' + escapeHtml(latestBwStr) + '</strong></div>' +
      '<div class="stat-tile"><span class="stat-k">Cardio 30d</span><strong class="stat-v">' + recovery.cardio.length + ' (' + totalCardioMin + 'm)</strong></div>' +
      '<div class="stat-tile"><span class="stat-k">Avg Z2 HR</span><strong class="stat-v">' + escapeHtml(avgCardioHr) + '</strong></div>' +
    '</div>' +
    '<div class="chart-card">' +
      renderRecoverySvg(recoveryEnd, recovery.checkIns, recovery.cardio, cfg.cardioModalities, cfg.checkinLabels.painShort) +
      '<div class="legend-row">' + legendHtml + '</div>' +
    '</div>' +
    (effRows ? '<div class="cat-title" style="margin-top:4px;">Recent Cardio</div><div class="trend-list">' + effRows + '</div>' : '') +
    (recentCiRows ? '<div class="cat-title" style="margin-top:4px;">Recent Check-Ins</div><div class="trend-list">' + recentCiRows + '</div>' : '')
  );
}

export function renderHistoryResultsHtml(store, state, query) {
  const q = String(query || '').trim().toLowerCase();
  const realToday = localDateIso();
  const upToIso = state.todayIso > realToday ? state.todayIso : realToday;
  const sessions = selectRecentSessions(store, upToIso, 25);

  let lookupHtml = '';
  if (q) {
    const names = new Set((store.allExercises || []).map((e) => e.name));
    (store.logs || []).forEach((l) => names.add(l.exercise));
    (store.cardio || []).forEach((c) => names.add(c.sessionType));
    const matches = Array.from(names)
      .filter((name) => name.toLowerCase().includes(q))
      .map((name) => ({ name, last: selectLastSessionBefore(store, name, addDaysIso(upToIso, 1)) }))
      .filter((m) => Boolean(m.last))
      .sort((a, b) => a.name.localeCompare(b.name));

    lookupHtml = matches.length
      ? '<div class="hist-day"><div class="hist-day-head"><span>Matching Latest Logs</span><span style="color:var(--text-muted);font-weight:500;">' + matches.length + ' found</span></div>' +
          matches
            .map((m) => '<div class="hist-line" style="cursor:pointer;" onclick="openExerciseTrend(\'' + encodeURIComponent(m.name) + '\')"><strong>' + escapeHtml(m.name) + ' ↗</strong><span>' + formatLastSummary(m.last) + '</span></div>')
            .join('') +
        '</div>'
      : '<div class="empty-state" style="padding:14px;">No logged exercises matching "' + escapeHtml(query) + '".</div>';
  }

  const filteredSessions = q
    ? sessions
        .map((sess) => Object.assign({}, sess, {
          exercises: sess.exercises.filter((ex) => ex.name.toLowerCase().includes(q)),
        }))
        .filter((sess) => sess.exercises.length > 0)
    : sessions;

  const sessionsHtml = !filteredSessions.length
    ? (q ? '' : '<div class="empty-state">No workouts logged yet.</div>')
    : filteredSessions
        .map((sess) => {
          const lines = sess.exercises
            .map((ex) => {
              const summary = buildSessionSetSummary(ex.sets);
              const gym = ex.sets.map((s) => s.gym).find(Boolean);
              const rir = ex.sets.map((s) => s.rir).find(Boolean);
              const tag = (gym ? ' [' + gym + ']' : '') + (rir ? ' • ' + rir : '');
              return '<div class="hist-line" style="cursor:pointer;" onclick="openExerciseTrend(\'' + encodeURIComponent(ex.name) + '\')"><strong>' + escapeHtml(ex.name) + '</strong><span>' + escapeHtml(summary + tag) + '</span></div>';
            })
            .join('');
          return (
            '<div class="hist-day">' +
              '<div class="hist-day-head"><span>' + escapeHtml(formatShortDate(sess.date)) + ' (' + escapeHtml(sess.day) + ')</span><span style="color:var(--text-muted);font-weight:500;">' + sess.exercises.length + ' exercises</span></div>' +
              lines +
            '</div>'
          );
        })
        .join('');

  return lookupHtml + sessionsHtml;
}

export function renderSettingsModalHtml(state, hasCreds, isLegacyBackend) {
  return (
    (state.connectError ? '<div class="err-banner">' + escapeHtml(state.connectError) + '</div>' : '') +
    (isLegacyBackend
      ? '<div class="soft-hint">Connected to legacy v2 Apps Script. Paste updated <code>backend/Code.gs</code> into Extensions → Apps Script and redeploy to enable instant 7-day switching, Cardio tab, Gym/RIR columns, and Config tab.</div>'
      : '') +
    '<div>' +
      '<label class="field-label">Apps Script Web App URL</label>' +
      '<input id="settingsUrl" class="text-input" style="font-size:13px;" type="url" value="' + escapeHtml(state.creds.apiUrl || '') + '" placeholder="https://script.google.com/macros/s/.../exec" />' +
    '</div>' +
    '<div>' +
      '<label class="field-label">API Token</label>' +
      '<input id="settingsToken" class="text-input" style="font-size:13px;" type="password" value="' + escapeHtml(state.creds.apiToken || '') + '" placeholder="API_TOKEN" />' +
    '</div>' +
    '<button class="primary-btn" onclick="submitSetup()">Save &amp; Test Connection</button>' +
    '<div class="pref-box">' +
      '<div class="pref-row">' +
        '<div><div class="pref-title">Auto-start rest timer</div><div class="pref-sub">Starts suggested rest countdown when checking off a set</div></div>' +
        '<button class="choice-pill' + (state.prefs.autoRest ? ' active' : '') + '" style="flex:0 0 auto;min-width:62px;" onclick="togglePref(\'autoRest\')">' + (state.prefs.autoRest ? 'On' : 'Off') + '</button>' +
      '</div>' +
      '<div class="pref-row">' +
        '<div><div class="pref-title">Auto-collapse finished cards</div><div class="pref-sub">Collapses a workout once all sets are checked (or tap any card\'s ▴ / section header)</div></div>' +
        '<button class="choice-pill' + (state.prefs.collapseDone ? ' active' : '') + '" style="flex:0 0 auto;min-width:62px;" onclick="togglePref(\'collapseDone\')">' + (state.prefs.collapseDone ? 'On' : 'Off') + '</button>' +
      '</div>' +
    '</div>' +
    (hasCreds
      ? '<button class="mini-btn" style="padding:10px;text-align:center;" onclick="copyMagicLink()">Copy 1-Tap Setup Link (for another device)</button>' +
        '<button class="danger-btn" onclick="disconnectSheet()">Disconnect &amp; Clear Local Cache</button>'
      : '') +
    '<div style="border-top:1px solid var(--border);padding-top:10px;margin-top:2px;display:flex;align-items:center;justify-content:space-between;gap:10px;">' +
      '<span style="font-size:12px;color:var(--text-dim);">App version: <strong style="color:var(--text-muted);">' + escapeHtml(APP_VERSION) + '</strong></span>' +
      '<button class="mini-btn" onclick="forceAppUpdate()">Force Update App</button>' +
    '</div>'
  );
}
