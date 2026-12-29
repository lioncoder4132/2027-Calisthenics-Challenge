// Progress view: KPIs, inline SVG charts, personal records, target history, editable workout log history.
// Includes personal custom exercises alongside core 4 exercises.

import { formatDuration, formatShortDate, isDateEditable } from "../domain/dates.js";
import { getAllExercises, getExerciseMeta } from "../domain/exercises.js";
import { getTargetByKey } from "../state.js";
import {
  escapeHtml,
  formatNumber,
  renderActivityBarChartSvg,
  renderProgressionLineChartSvg
} from "./components.js";

const REASON_LABELS = {
  initial: "Baseline set",
  progression_accepted: "Progression accepted",
  progression_maintained: "Target maintained",
  ease_back: "Eased back safely",
  manual_edit: "Manual update"
};

export function renderProgressView(state, handlers) {
  const container = document.getElementById("page-progress");
  if (!container) return;

  const stats = state.userStats || {
    consistency_pct: 0,
    improvement_pct: 0,
    pushup_streak: 0,
    strength_week_streak: 0,
    total_pushups: 0,
    total_pullups: 0,
    total_dips: 0,
    total_plank_seconds: 0,
    personal_bests: {},
    exercise_totals: {}
  };

  const activeExercises = getAllExercises(state.customExercises, { includeArchived: false });
  const filterExercises = getAllExercises(state.customExercises, { includeArchived: true });

  let chartEx = state.progressChartExercise || "pushups";
  if (!activeExercises.some((ex) => ex.key === chartEx)) {
    chartEx = "pushups";
  }
  const chartTarget = getTargetByKey(chartEx);

  const filteredLogs = (state.logs || []).filter((l) => {
    if (state.historyFilter === "all") return true;
    if (state.historyFilter === "official") return !l.is_practice;
    if (state.historyFilter === "practice") return l.is_practice;
    return l.exercise_key === state.historyFilter;
  });

  const prRowsHtml = activeExercises
    .map((ex) => {
      const target = getTargetByKey(ex.key);
      const pr = stats.personal_bests?.[ex.key] || 0;
      const isSeconds = ex.unitType === "seconds";
      const rawTotal =
        stats.exercise_totals?.[ex.key] ??
        (ex.key === "pushups"
          ? stats.total_pushups
          : ex.key === "pullups"
            ? stats.total_pullups
            : ex.key === "dips"
              ? stats.total_dips
              : ex.key === "plank"
                ? stats.total_plank_seconds
                : 0);
      const total = isSeconds ? formatDuration(rawTotal) : `${formatNumber(rawTotal)} reps`;
      return `
        <div class="target-row">
          <span>
            ${escapeHtml(ex.label)}
            ${ex.isCustom ? `<span class="tag custom" style="margin-left:5px;vertical-align:middle">CUSTOM</span>` : ""}
            <small style="color:var(--muted)"> (start: ${target?.starting_value ?? ex.defaultTarget})</small>
          </span>
          <span><strong>${pr > 0 ? `${pr} ${ex.unitShort}` : "—"}</strong> · <small style="color:var(--muted)">${total}</small></span>
        </div>`;
    })
    .join("");

  const historyTargetHtml = (state.targetHistory || []).length
    ? state.targetHistory
        .slice(0, 12)
        .map((h) => {
          const ex = getExerciseMeta(h.exercise_key, state.customExercises);
          return `
            <div class="history-row">
              <div class="history-meta">
                <strong>${escapeHtml(ex?.label || h.exercise_key)}: ${h.previous_value ?? "—"} → ${h.new_value}</strong>
                <small>${escapeHtml(REASON_LABELS[h.reason] || h.reason)} · ${escapeHtml(formatShortDate(h.effective_date))}</small>
              </div>
              <span class="tag">${h.new_sets}× set</span>
            </div>`;
        })
        .join("")
    : `<div class="empty-state"><strong>No target changes yet</strong>Target adjustments and accepted progressions appear here without altering past workouts.</div>`;

  const logsHtml = filteredLogs.length
    ? filteredLogs
        .slice(0, 40)
        .map((l) => {
          const ex = getExerciseMeta(l.exercise_key, state.customExercises);
          const editable = isDateEditable(l.log_date, state.todayStr, 7);
          const unitShort = ex?.unitShort || (ex?.key === "plank" ? "sec" : "reps");
          const volText =
            l.status === "rest"
              ? "Rest day"
              : l.status === "skipped"
                ? "Skipped"
                : `${l.total_volume} ${unitShort}`;
          return `
            <div class="history-row">
              <div class="history-meta">
                <strong>
                  ${escapeHtml(ex?.label || l.exercise_key)}
                  ${ex?.isCustom ? `<span class="tag custom" style="margin-left:5px;vertical-align:middle">CUSTOM</span>` : ""}
                  · ${escapeHtml(formatShortDate(l.log_date))}
                </strong>
                <small>${volText}${l.feel ? ` · Felt ${escapeHtml(l.feel)}` : ""}${l.note ? ` · "${escapeHtml(l.note)}"` : ""}</small>
              </div>
              <div class="history-right">
                ${l._pendingSync ? `<span class="tag pending">PENDING SYNC</span>` : ""}
                ${l.is_practice ? `<span class="tag practice">PRACTICE</span>` : ""}
                ${l.is_deload ? `<span class="tag deload">DELOAD</span>` : ""}
                <span class="tag ${l.status === "completed" ? "ok" : l.status === "reduced" ? "warn" : l.status === "skipped" ? "danger" : ""}">${escapeHtml(l.status.toUpperCase())}</span>
                ${editable ? `<button type="button" class="secondary-button btn-sm" data-edit-log-date="${escapeHtml(l.log_date)}">Edit</button>` : ""}
              </div>
            </div>`;
        })
        .join("")
    : `<div class="empty-state"><strong>No workouts logged yet</strong>Head to the Workout tab to log your first session or pre-launch practice workout.</div>`;

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <div class="eyebrow">YOUR JOURNEY</div>
        <h1>Progress &amp; <em>history.</em></h1>
        <p class="subheading">Official 2027 metrics, personal records, target progression, and editable recent logs.</p>
      </div>
    </div>

    <div class="kpi-grid-4">
      <div class="kpi-card"><span>Consistency</span><strong>${stats.consistency_pct}%</strong><small>Core 4 recovery-friendly score</small></div>
      <div class="kpi-card"><span>Verified improvement</span><strong>+${stats.improvement_pct}%</strong><small>Core 4 vs baseline</small></div>
      <div class="kpi-card"><span>Push-up streak</span><strong>${stats.pushup_streak}d</strong><small>≤2 rest days/wk allowed</small></div>
      <div class="kpi-card"><span>Strength streak</span><strong>${stats.strength_week_streak} wk</strong><small>Consecutive 3× weeks</small></div>
    </div>

    <div class="chart-grid">
      <section class="panel">
        <div class="panel-heading">
          <div><h3>Last 30 days activity</h3><p>Green = official 2027 · Blue = pre-launch practice</p></div>
        </div>
        ${renderActivityBarChartSvg(state.logs, state.todayStr)}
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div><h3>Target progression</h3><p>Select an exercise to inspect growth over time</p></div>
          <select id="chart-ex-select" class="select-input" style="width:auto;padding:6px 10px;font-size:12px">
            ${activeExercises.map((ex) => `<option value="${escapeHtml(ex.key)}" ${chartEx === ex.key ? "selected" : ""}>${escapeHtml(ex.shortLabel)}${ex.isCustom ? " ★" : ""}</option>`).join("")}
          </select>
        </div>
        ${renderProgressionLineChartSvg(chartTarget, state.targetHistory)}
      </section>
    </div>

    <div class="bottom-grid" style="margin-top:0;margin-bottom:18px">
      <section class="panel">
        <div class="panel-heading"><div><h3>Personal bests &amp; volume</h3><p>Official 2027 totals</p></div></div>
        <div class="target-list">${prRowsHtml}</div>
      </section>
      <section class="panel">
        <div class="panel-heading"><div><h3>Target history</h3><p>Independent from workout logs</p></div></div>
        <div class="history-list">${historyTargetHtml}</div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-heading">
        <div><h3>Workout log history</h3><p>Entries within the last 7 days can be edited directly</p></div>
        <select id="history-filter-select" class="select-input" style="width:auto;padding:6px 10px;font-size:12px">
          <option value="all" ${state.historyFilter === "all" ? "selected" : ""}>All logs</option>
          <option value="official" ${state.historyFilter === "official" ? "selected" : ""}>Official 2027</option>
          <option value="practice" ${state.historyFilter === "practice" ? "selected" : ""}>Practice only</option>
          ${filterExercises.map((ex) => `<option value="${escapeHtml(ex.key)}" ${state.historyFilter === ex.key ? "selected" : ""}>${escapeHtml(ex.label)}${ex.isArchived ? " (archived)" : ex.isCustom ? " ★" : ""}</option>`).join("")}
        </select>
      </div>
      <div class="history-list">${logsHtml}</div>
    </section>

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>YOUR PACE. YOUR PROGRESS.</span>
    </footer>
  `;

  container.querySelector("#chart-ex-select")?.addEventListener("change", (e) => {
    handlers.setProgressChartExercise(e.target.value);
  });

  container.querySelector("#history-filter-select")?.addEventListener("change", (e) => {
    handlers.setHistoryFilter(e.target.value);
  });

  container.querySelectorAll("[data-edit-log-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.jumpToEditDate(btn.dataset.editLogDate);
    });
  });
}
