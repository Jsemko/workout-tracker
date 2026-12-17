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
// Cardio modality colors deliberately avoid traffic-light green/amber/red used for PF & Back status
export const CARDIO_MOD_PALETTE = ['#38bdf8', '#a78bfa', '#f472b6', '#94a3b8', '#2dd4bf'];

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

/**
 * 14-day aligned two-panel load-response visual:
 * - Top panel: upright Cardio volume bars (0m -> max m) with duration labels.
 * - Bottom panel (exact same 14 date columns): numbered PF pain badges + Back feel badges.
 */
export function renderRecoverySvg(endIso, checkIns, cardioItems, modalities, painShort = 'PF') {
  const NUM_DAYS = 14;
  const startIso = addDaysIso(endIso, -(NUM_DAYS - 1));
  const days = [];
  for (let i = 0; i < NUM_DAYS; i++) days.push(addDaysIso(startIso, i));

  const W = 340;
  const H = 162;
  const padL = 34;
  const padR = 8;
  const plotW = W - padL - padR;
  const colW = plotW / NUM_DAYS;

  // Panel 1: Upright Cardio bars
  const barTop = 20;
  const barBottom = 78;
  const barAreaH = barBottom - barTop;

  // Panel 2: Aligned PF & Back rows
  const pfCenterY = 100;
  const backCenterY = 124;
  const dateY = 152;
  const boxSize = 16;

  const cxForIdx = (i) => padL + colW * (i + 0.5);

  const colorForMod = (mod) => {
    const idx = (modalities || []).indexOf(mod);
    return CARDIO_MOD_PALETTE[(idx === -1 ? 3 : idx) % CARDIO_MOD_PALETTE.length];
  };

  // Index check-ins and cardio by date within the 14-day window
  const ciByDate = {};
  (checkIns || []).forEach((c) => {
    if (c && c.date >= startIso && c.date <= endIso) ciByDate[c.date] = c;
  });

  const cardioByDate = {};
  (cardioItems || []).forEach((c) => {
    if (!c || c.date < startIso || c.date > endIso) return;
    const mins = Number(c.durationMin) || 0;
    if (!cardioByDate[c.date]) {
      cardioByDate[c.date] = { minutes: mins, modality: c.modality || 'Other' };
    } else {
      cardioByDate[c.date].minutes += mins;
    }
  });

  const maxLoggedMin = Math.max(
    0,
    ...Object.values(cardioByDate).map((x) => x.minutes)
  );
  const scaleMax = Math.max(60, Math.ceil(maxLoggedMin / 20) * 20);
  const midLabel = Math.round(scaleMax / 2);

  // Subtle highlight column for Today (rightmost day)
  const todayColX = (padL + colW * (NUM_DAYS - 1) + 1).toFixed(1);
  const todayColBg =
    '<rect x="' + todayColX + '" y="' + (barTop - 4) + '" width="' + (colW - 2).toFixed(1) + '" height="' + (backCenterY + 12 - (barTop - 4)) + '" rx="4" fill="rgba(56,189,248,0.06)" />';

  const barsSvg = days
    .map((iso, i) => {
      const entry = cardioByDate[iso];
      if (!entry || entry.minutes <= 0) return '';
      const cx = cxForIdx(i);
      const h = Math.max(5, (Math.min(entry.minutes, scaleMax) / scaleMax) * barAreaH);
      const y = barBottom - h;
      const bw = 12;
      const col = colorForMod(entry.modality);
      return (
        '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw + '" height="' + h.toFixed(1) + '" rx="3" fill="' + col + '" />' +
        '<text x="' + cx.toFixed(1) + '" y="' + (y - 3.5).toFixed(1) + '" text-anchor="middle" fill="#cbd5e1" font-size="8" font-weight="700">' + Math.round(entry.minutes) + 'm</text>'
      );
    })
    .join('');

  const pfSvg = days
    .map((iso, i) => {
      const cx = cxForIdx(i);
      const ci = ciByDate[iso];
      const hasPain = ci && ci.pfPain !== '' && ci.pfPain != null && !isNaN(Number(ci.pfPain));
      if (!hasPain) {
        return '<circle cx="' + cx.toFixed(1) + '" cy="' + pfCenterY + '" r="1.6" fill="#2c3e4f" />';
      }
      const v = Number(ci.pfPain);
      const fill = v <= 1 ? 'rgba(16,185,129,0.22)' : (v <= 3 ? 'rgba(245,158,11,0.24)' : 'rgba(239,68,68,0.24)');
      const stroke = v <= 1 ? '#10b981' : (v <= 3 ? '#f59e0b' : '#ef4444');
      const txtCol = v <= 1 ? '#6ee7b7' : (v <= 3 ? '#fcd34d' : '#fca5a5');
      const label = v >= 6 ? '6+' : String(v);
      return (
        '<rect x="' + (cx - boxSize / 2).toFixed(1) + '" y="' + (pfCenterY - boxSize / 2).toFixed(1) + '" width="' + boxSize + '" height="' + boxSize + '" rx="4" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1" />' +
        '<text x="' + cx.toFixed(1) + '" y="' + (pfCenterY + 3.2).toFixed(1) + '" text-anchor="middle" fill="' + txtCol + '" font-size="9" font-weight="800">' + label + '</text>'
      );
    })
    .join('');

  const backSvg = days
    .map((iso, i) => {
      const cx = cxForIdx(i);
      const ci = ciByDate[iso];
      const feel = ci && ci.lumbarFeel ? String(ci.lumbarFeel).trim().toLowerCase() : '';
      if (!feel) {
        return '<circle cx="' + cx.toFixed(1) + '" cy="' + backCenterY + '" r="1.6" fill="#2c3e4f" />';
      }
      const isGood = feel === 'good';
      const isTight = feel === 'tight';
      const fill = isGood ? 'rgba(16,185,129,0.22)' : (isTight ? 'rgba(245,158,11,0.24)' : 'rgba(239,68,68,0.24)');
      const stroke = isGood ? '#10b981' : (isTight ? '#f59e0b' : '#ef4444');
      const txtCol = isGood ? '#6ee7b7' : (isTight ? '#fcd34d' : '#fca5a5');
      const glyph = isGood ? '✓' : (isTight ? '~' : '!');
      return (
        '<rect x="' + (cx - boxSize / 2).toFixed(1) + '" y="' + (backCenterY - boxSize / 2).toFixed(1) + '" width="' + boxSize + '" height="' + boxSize + '" rx="4" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1" />' +
        '<text x="' + cx.toFixed(1) + '" y="' + (backCenterY + 3.4).toFixed(1) + '" text-anchor="middle" fill="' + txtCol + '" font-size="9.5" font-weight="800">' + glyph + '</text>'
      );
    })
    .join('');

  const midIdx = 6;
  const emptyCardio = maxLoggedMin === 0
    ? '<text x="' + (padL + plotW / 2).toFixed(1) + '" y="' + (barTop + barAreaH / 2 + 3).toFixed(1) + '" text-anchor="middle" fill="#627586" font-size="10">No cardio logged in last 14 days</text>'
    : '';

  return (
    '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="14-day aligned cardio volume and daily PF and back recovery chart">' +
      todayColBg +
      '<line x1="' + padL + '" y1="' + barTop + '" x2="' + (W - padR) + '" y2="' + barTop + '" stroke="#1e2d3b" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + (barTop + barAreaH / 2).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + (barTop + barAreaH / 2).toFixed(1) + '" stroke="#1e2d3b" stroke-dasharray="3,3" />' +
      '<line x1="' + padL + '" y1="' + barBottom + '" x2="' + (W - padR) + '" y2="' + barBottom + '" stroke="#32475b" />' +
      '<text x="' + (padL - 5) + '" y="' + (barTop + 3) + '" text-anchor="end" fill="#627586" font-size="8.5">' + scaleMax + 'm</text>' +
      '<text x="' + (padL - 5) + '" y="' + (barTop + barAreaH / 2 + 3).toFixed(1) + '" text-anchor="end" fill="#627586" font-size="8.5">' + midLabel + 'm</text>' +
      '<text x="' + (padL - 5) + '" y="' + (barBottom + 3) + '" text-anchor="end" fill="#627586" font-size="8.5">0m</text>' +
      barsSvg +
      emptyCardio +
      '<text x="' + (padL - 5) + '" y="' + (pfCenterY + 3) + '" text-anchor="end" fill="#8ea1b2" font-size="9" font-weight="700">' + escapeHtml(painShort) + '</text>' +
      pfSvg +
      '<text x="' + (padL - 5) + '" y="' + (backCenterY + 3) + '" text-anchor="end" fill="#8ea1b2" font-size="9" font-weight="700">Back</text>' +
      backSvg +
      '<text x="' + cxForIdx(0).toFixed(1) + '" y="' + dateY + '" text-anchor="start" fill="#627586" font-size="8.5">' + escapeHtml(formatShortDate(days[0])) + '</text>' +
      '<text x="' + cxForIdx(midIdx).toFixed(1) + '" y="' + dateY + '" text-anchor="middle" fill="#627586" font-size="8.5">' + escapeHtml(formatShortDate(days[midIdx])) + '</text>' +
      '<text x="' + (W - padR) + '" y="' + dateY + '" text-anchor="end" fill="#bae6fd" font-size="8.5" font-weight="700">' + escapeHtml(formatShortDate(days[NUM_DAYS - 1])) + '</text>' +
    '</svg>'
  );
}
