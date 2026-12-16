/**
 * Calendar-scaled SVG progression charts (with gym series coloring)
 * and 30-day recovery + lumbar + cardio overlay chart.
 */

import {
  addDaysIso,
  daysBetweenIso,
  escapeHtml,
  formatShortDate,
} from './domain.js';

const GYM_COLORS = ['#38bdf8', '#a78bfa', '#10b981', '#f59e0b'];
const MOD_PALETTE = ['#38bdf8', '#10b981', '#f59e0b', '#a78bfa', '#f472b6'];

export function computeCalendarCoords(points, { padL, padT, plotW, plotH }) {
  if (!points || points.length < 2) return [];
  const vals = points.map((p) => p.value);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (minV === maxV) {
    minV -= 5;
    maxV += 5;
  } else {
    const pad = (maxV - minV) * 0.14;
    minV -= pad;
    maxV += pad;
  }

  const firstDate = points[0].date;
  const lastDate = points[points.length - 1].date;
  const totalSpanDays = Math.max(1, daysBetweenIso(firstDate, lastDate));

  return points.map((p) => {
    const dayOffset = Math.max(0, daysBetweenIso(firstDate, p.date));
    const x = padL + (plotW * dayOffset) / totalSpanDays;
    const y = padT + plotH - ((p.value - minV) / (maxV - minV)) * plotH;
    return { x, y, p };
  });
}

export function renderProgressionSvg(points, unitLabel, gyms = []) {
  if (!points || points.length < 2) {
    return '<div class="chart-empty">Log at least 2 sessions with numbers to plot a trend line.</div>';
  }
  const W = 340;
  const H = 134;
  const padL = 40;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const coords = computeCalendarCoords(points, { padL, padT, plotW, plotH });
  const vals = points.map((p) => p.value);
  const maxLabel = Math.round(Math.max(...vals) * 10) / 10;
  const minLabel = Math.round(Math.min(...vals) * 10) / 10;
  const firstDate = formatShortDate(points[0].date);
  const lastDate = formatShortDate(points[points.length - 1].date);

  const gymIds = [];
  points.forEach((p) => {
    if (p.gym && !gymIds.includes(p.gym)) gymIds.push(p.gym);
  });
  const useGymColors = gymIds.length > 1;
  const colorForGym = (gymId) => {
    if (!gymId) return '#38bdf8';
    const idx = gymIds.indexOf(gymId);
    return GYM_COLORS[idx % GYM_COLORS.length];
  };

  const linePts = coords.map((c) => c.x.toFixed(1) + ',' + c.y.toFixed(1)).join(' ');
  const areaPts =
    coords[0].x.toFixed(1) + ',' + (padT + plotH) + ' ' +
    linePts + ' ' +
    coords[coords.length - 1].x.toFixed(1) + ',' + (padT + plotH);

  const dots = coords
    .map((c, i) => {
      const isLast = i === coords.length - 1;
      const fill = useGymColors ? colorForGym(c.p.gym) : (isLast ? '#10b981' : '#38bdf8');
      const r = isLast ? 4.2 : 3.0;
      return '<circle cx="' + c.x.toFixed(1) + '" cy="' + c.y.toFixed(1) + '" r="' + r + '" fill="' + fill + '" stroke="#0b1116" stroke-width="1.2" />';
    })
    .join('');

  const legendHtml = useGymColors
    ? '<div class="legend-row">' +
        gymIds
          .map((gid) => {
            const gObj = gyms.find((g) => g.id === gid);
            const label = gObj ? gObj.label : gid;
            return '<span class="legend-item"><span class="legend-dot" style="background:' + colorForGym(gid) + '"></span>' + escapeHtml(label) + '</span>';
          })
          .join('') +
      '</div>'
    : '';

  return (
    '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Calendar-scaled progression chart">' +
      '<defs><linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.30" />' +
        '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02" />' +
      '</linearGradient></defs>' +
      '<line x1="' + padL + '" y1="' + padT + '" x2="' + (W - padR) + '" y2="' + padT + '" stroke="#243342" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + (padT + plotH / 2) + '" x2="' + (W - padR) + '" y2="' + (padT + plotH / 2) + '" stroke="#243342" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (W - padR) + '" y2="' + (padT + plotH) + '" stroke="#243342" />' +
      '<polygon points="' + areaPts + '" fill="url(#trendGrad)" />' +
      '<polyline points="' + linePts + '" fill="none" stroke="#38bdf8" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" />' +
      dots +
      '<text x="' + (padL - 5) + '" y="' + (padT + 4) + '" text-anchor="end" fill="#8ea1b2" font-size="9.5">' + maxLabel + '</text>' +
      '<text x="' + (padL - 5) + '" y="' + (padT + plotH + 3) + '" text-anchor="end" fill="#627586" font-size="9.5">' + minLabel + '</text>' +
      '<text x="' + padL + '" y="' + (H - 6) + '" text-anchor="start" fill="#627586" font-size="9.5">' + escapeHtml(firstDate) + '</text>' +
      '<text x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end" fill="#8ea1b2" font-size="9.5">' + escapeHtml(lastDate) + (unitLabel ? ' (' + escapeHtml(unitLabel) + ')' : '') + '</text>' +
    '</svg>' +
    legendHtml
  );
}

export function renderRecoverySvg(endIso, checkIns, cardioItems, modalities) {
  const startIso = addDaysIso(endIso, -29);
  const days = [];
  for (let i = 0; i < 30; i++) days.push(addDaysIso(startIso, i));

  const W = 340;
  const H = 152;
  const padL = 28;
  const padR = 14;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xForDate = (iso) => {
    const idx = days.indexOf(iso);
    if (idx === -1) return null;
    return padL + (plotW * idx) / 29;
  };

  const painPts = (checkIns || [])
    .filter((c) => c.pfPain !== '' && c.pfPain != null && !isNaN(Number(c.pfPain)))
    .map((c) => {
      const x = xForDate(c.date);
      const v = Math.min(6, Math.max(0, Number(c.pfPain)));
      const y = padT + plotH - (v / 6) * plotH;
      return x !== null ? { x, y, v, date: c.date } : null;
    })
    .filter(Boolean);

  const lumbarStrip = (checkIns || [])
    .filter((c) => c.lumbarFeel)
    .map((c) => {
      const x = xForDate(c.date);
      if (x === null) return '';
      const f = String(c.lumbarFeel).toLowerCase();
      const fill = f === 'good' ? '#10b981' : (f === 'tight' ? '#f59e0b' : '#ef4444');
      return '<rect x="' + (x - 3).toFixed(1) + '" y="6" width="6" height="5" rx="2" fill="' + fill + '" />';
    })
    .join('');

  const colorForMod = (mod) => {
    const i = (modalities || []).indexOf(mod);
    return MOD_PALETTE[(i === -1 ? 3 : i) % MOD_PALETTE.length];
  };

  const painLine = painPts.length >= 2
    ? '<polyline points="' + painPts.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + '" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-linejoin="round" />'
    : '';

  const painDots = painPts
    .map((p) => {
      const fill = p.v <= 1 ? '#10b981' : (p.v <= 3 ? '#f59e0b' : '#ef4444');
      return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="3.6" fill="' + fill + '" stroke="#0b1116" stroke-width="1.2" />';
    })
    .join('');

  const cardioMarkers = (cardioItems || [])
    .map((c) => {
      const x = xForDate(c.date);
      if (x === null) return '';
      const col = colorForMod(c.modality);
      const barH = Math.min(18, Math.max(6, Math.round((Number(c.durationMin) || 30) / 4)));
      return '<line x1="' + x.toFixed(1) + '" y1="' + (padT + plotH + 1) + '" x2="' + x.toFixed(1) + '" y2="' + (padT + plotH + barH) + '" stroke="' + col + '" stroke-width="3.2" stroke-linecap="round" />';
    })
    .join('');

  const emptyOverlay = !painPts.length && !(cardioItems || []).length
    ? '<text x="' + (W / 2) + '" y="' + (padT + plotH / 2) + '" text-anchor="middle" fill="#627586" font-size="11">Log check-ins &amp; cardio to populate 30-day trend</text>'
    : '';

  return (
    '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="30-day recovery and cardio chart">' +
      lumbarStrip +
      '<rect x="' + padL + '" y="' + (padT + plotH * (5 / 6)) + '" width="' + plotW + '" height="' + (plotH / 6) + '" fill="rgba(16,185,129,0.08)" />' +
      '<line x1="' + padL + '" y1="' + padT + '" x2="' + (W - padR) + '" y2="' + padT + '" stroke="#243342" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + (padT + plotH / 2) + '" x2="' + (W - padR) + '" y2="' + (padT + plotH / 2) + '" stroke="#243342" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (W - padR) + '" y2="' + (padT + plotH) + '" stroke="#32475b" />' +
      painLine +
      painDots +
      cardioMarkers +
      emptyOverlay +
      '<text x="' + (padL - 5) + '" y="11" text-anchor="end" fill="#627586" font-size="8">Back</text>' +
      '<text x="' + (padL - 5) + '" y="' + (padT + 4) + '" text-anchor="end" fill="#8ea1b2" font-size="9">6+</text>' +
      '<text x="' + (padL - 5) + '" y="' + (padT + plotH / 2 + 3) + '" text-anchor="end" fill="#627586" font-size="9">3</text>' +
      '<text x="' + (padL - 5) + '" y="' + (padT + plotH + 3) + '" text-anchor="end" fill="#10b981" font-size="9">0</text>' +
      '<text x="' + padL + '" y="' + (H - 3) + '" text-anchor="start" fill="#627586" font-size="9">' + escapeHtml(formatShortDate(startIso)) + '</text>' +
      '<text x="' + (W - padR) + '" y="' + (H - 3) + '" text-anchor="end" fill="#8ea1b2" font-size="9">' + escapeHtml(formatShortDate(endIso)) + '</text>' +
    '</svg>'
  );
}
