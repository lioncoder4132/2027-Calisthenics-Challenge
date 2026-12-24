// Shared UI helpers: XSS escaping, toast, accessible modal helpers, SVG charts.

import { addDays, formatShortDate } from "../domain/dates.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

let toastTimer = null;
export function toast(message, variant = "success") {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.className = `toast show ${variant}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, 2800);
}

let lastFocusedBeforeModal = null;
export function openModal(modalId, focusSelector = null) {
  const backdrop = document.getElementById(modalId);
  if (!backdrop) return;
  lastFocusedBeforeModal = document.activeElement;
  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  if (focusSelector) {
    const target = backdrop.querySelector(focusSelector);
    if (target) setTimeout(() => target.focus(), 20);
  }
}

export function closeModal(modalId) {
  const backdrop = document.getElementById(modalId);
  if (!backdrop) return;
  backdrop.classList.remove("open");
  backdrop.setAttribute("aria-hidden", "true");
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
    lastFocusedBeforeModal.focus();
  }
}

export function formatNumber(n) {
  return Number(n || 0).toLocaleString();
}

export function renderLoadingSkeleton(lines = 3) {
  const items = Array.from(
    { length: lines },
    (_, i) => `<div class="skeleton-line" style="width:${i === lines - 1 ? 65 : 100}%"></div>`
  ).join("");
  return `<div class="panel skeleton-card" aria-busy="true">${items}</div>`;
}

/**
 * Pure responsive inline SVG bar chart for last 30 days of activity.
 */
export function renderActivityBarChartSvg(logs, endDateStr) {
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = addDays(endDateStr, -i);
    const dayLogs = (logs || []).filter((l) => l.log_date === d);
    const completed = dayLogs.filter((l) => l.status === "completed").length;
    const reduced = dayLogs.filter((l) => l.status === "reduced").length;
    const rest = dayLogs.some((l) => l.exercise_key === "pushups" && l.status === "rest");
    const practice = dayLogs.some((l) => l.is_practice);

    let level = 0;
    let color = "#24312b";
    let label = "No log";
    if (completed >= 4) {
      level = 4; color = "#80d6a8"; label = "Full strength + push-ups";
    } else if (completed >= 2) {
      level = 3; color = "#65be8f"; label = `${completed} completed`;
    } else if (completed >= 1 || reduced >= 1) {
      level = 2; color = "#439169"; label = `${completed + reduced} logged`;
    } else if (rest) {
      level = 1; color = "#5f7a6d"; label = "Rest day";
    }
    if (practice && level > 0) {
      color = "#6ea9d6";
      label += " (practice)";
    }

    days.push({ date: d, level, color, label });
  }

  const w = 600;
  const h = 110;
  const padX = 12;
  const barGap = 4;
  const barW = (w - padX * 2 - barGap * 29) / 30;

  const bars = days
    .map((day, i) => {
      const barH = Math.max(8, (day.level / 4) * 74);
      const x = padX + i * (barW + barGap);
      const y = 84 - barH;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${day.color}"><title>${escapeHtml(formatShortDate(day.date))}: ${escapeHtml(day.label)}</title></rect>`;
    })
    .join("");

  const startLabel = formatShortDate(days[0].date);
  const midLabel = formatShortDate(days[15].date);
  const endLabel = formatShortDate(days[29].date);

  return `
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Last 30 days workout consistency chart">
      <line x1="${padX}" y1="86" x2="${w - padX}" y2="86" stroke="#2b3933" stroke-width="1" />
      ${bars}
      <text x="${padX}" y="103" fill="#91a29a" font-size="11">${escapeHtml(startLabel)}</text>
      <text x="${w / 2}" y="103" fill="#91a29a" font-size="11" text-anchor="middle">${escapeHtml(midLabel)}</text>
      <text x="${w - padX}" y="103" fill="#91a29a" font-size="11" text-anchor="end">${escapeHtml(endLabel)}</text>
    </svg>
  `;
}

/**
 * Pure responsive inline SVG line chart for an exercise's target progression.
 */
export function renderProgressionLineChartSvg(target, historyEntries) {
  if (!target) {
    return `<div class="chart-empty">Set up targets to view progression over time.</div>`;
  }

  const points = (historyEntries || [])
    .filter((h) => h.exercise_key === target.exercise_key)
    .slice()
    .reverse()
    .map((h) => ({ date: h.effective_date, value: Number(h.new_value) || 0 }));

  if (points.length === 0) {
    points.push({ date: "Start", value: Number(target.starting_value) || 1 });
  }
  const lastVal = points[points.length - 1].value;
  if (lastVal !== Number(target.current_value)) {
    points.push({ date: "Now", value: Number(target.current_value) || lastVal });
  }
  if (points.length === 1) {
    points.push({ date: "Current", value: points[0].value });
  }

  const vals = points.map((p) => p.value);
  const minVal = Math.max(0, Math.min(...vals) - 1);
  const maxVal = Math.max(...vals, minVal + 2) + 1;

  const w = 600;
  const h = 150;
  const padL = 40;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const coords = points.map((p, idx) => {
    const x = padL + (idx / (points.length - 1)) * plotW;
    const y = padT + plotH - ((p.value - minVal) / (maxVal - minVal)) * plotH;
    return { ...p, x, y };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const area = `${coords[0].x.toFixed(1)},${padT + plotH} ${polyline} ${coords[coords.length - 1].x.toFixed(1)},${padT + plotH}`;

  const dots = coords
    .map(
      (c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="#80d6a8" stroke="#101715" stroke-width="2"><title>${escapeHtml(c.date)}: ${c.value}</title></circle>`
    )
    .join("");

  const midVal = Math.round((minVal + maxVal) / 2);

  return `
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Target progression chart">
      <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#24312b" stroke-dasharray="4 4" />
      <line x1="${padL}" y1="${padT + plotH / 2}" x2="${w - padR}" y2="${padT + plotH / 2}" stroke="#24312b" stroke-dasharray="4 4" />
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#2b3933" />
      <polygon points="${area}" fill="rgba(128, 214, 168, 0.14)" />
      <polyline points="${polyline}" fill="none" stroke="#80d6a8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
      <text x="${padL - 8}" y="${padT + 4}" fill="#91a29a" font-size="11" text-anchor="end">${maxVal}</text>
      <text x="${padL - 8}" y="${padT + plotH / 2 + 4}" fill="#91a29a" font-size="11" text-anchor="end">${midVal}</text>
      <text x="${padL - 8}" y="${padT + plotH + 4}" fill="#91a29a" font-size="11" text-anchor="end">${minVal}</text>
      <text x="${padL}" y="${h - 6}" fill="#91a29a" font-size="11">${escapeHtml(points[0].date)}</text>
      <text x="${w - padR}" y="${h - 6}" fill="#91a29a" font-size="11" text-anchor="end">${escapeHtml(points[points.length - 1].date)}</text>
    </svg>
  `;
}
