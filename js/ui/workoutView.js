// Workout logging view: 7-day backfill bar, per-set steppers, flex-swap strength toggle, status/feel/notes.

import { DEFAULT_STRENGTH_DAYS, EXERCISE_LIST } from "../domain/constants.js";
import {
  formatDayShort,
  formatFullDate,
  formatShortDate,
  getBackfillDates,
  getChallengePhase,
  getIsoWeekday,
  isDeloadWeek,
  isPracticeDate
} from "../domain/dates.js";
import { getEffectiveTarget } from "../domain/progression.js";
import { getLogForDateAndExercise, getTargetByKey } from "../state.js";
import { escapeHtml } from "./components.js";

const drafts = {}; // key: `${dateStr}:${exerciseKey}` -> draft object

function getOrCreateDraft(dateStr, ex, eff, existingLog) {
  const key = `${dateStr}:${ex.key}`;
  if (drafts[key]) return drafts[key];

  const defaultSets = Array(eff.sets).fill(eff.value);
  const base = existingLog
    ? {
        status: existingLog.status || "completed",
        setValues:
          Array.isArray(existingLog.set_values) && existingLog.set_values.length > 0
            ? [...existingLog.set_values]
            : defaultSets,
        feel: existingLog.feel || "comfortable",
        note: existingLog.note || ""
      }
    : {
        status: "completed",
        setValues: defaultSets,
        feel: "comfortable",
        note: ""
      };

  // Ensure strength drafts match set count length when new
  if (!existingLog && base.setValues.length !== eff.sets) {
    base.setValues = Array(eff.sets).fill(eff.value);
  }

  drafts[key] = base;
  return drafts[key];
}

export function clearWorkoutDraft(dateStr, exerciseKey) {
  delete drafts[`${dateStr}:${exerciseKey}`];
}

export function renderWorkoutView(state, handlers) {
  const container = document.getElementById("page-workout");
  if (!container) return;

  const selectedDate = state.selectedDate || state.todayStr;
  const backfillDates = getBackfillDates(state.todayStr, 7);
  const practiceMode = isPracticeDate(selectedDate);
  const phase = getChallengePhase(selectedDate);
  const deloadActive = isDeloadWeek(phase.challengeWeek, state.profile?.deload_enabled !== false);
  const strengthDays = state.profile?.strength_days || DEFAULT_STRENGTH_DAYS;
  const isScheduledStrength = strengthDays.includes(getIsoWeekday(selectedDate));
  const flexEnabled = Boolean(state.flexStrengthForDate[selectedDate]);
  const showStrength = isScheduledStrength || flexEnabled;

  const dateStripHtml = backfillDates
    .map((d) => {
      const hasLog = state.logs.some((l) => l.log_date === d);
      const isActive = d === selectedDate;
      return `
        <button type="button" class="date-chip ${isActive ? "active" : ""} ${hasLog ? "has-log" : ""}" data-log-date="${d}">
          <strong>${d === state.todayStr ? "TODAY" : formatDayShort(d)}</strong>
          <span>${formatShortDate(d).split(" ")[1]}</span>
          <i class="chip-dot"></i>
        </button>`;
    })
    .join("");

  const noticesHtml = `
    ${
      state.mode === "supabase" && (!state.isOnline || state.pendingSyncCount > 0)
        ? `<div class="banner warn"><div><strong>${!state.isOnline ? "Offline logging enabled" : `${state.pendingSyncCount} ${state.pendingSyncCount === 1 ? "entry" : "entries"} pending sync`}</strong><span>${!state.isOnline ? "Entries save locally on this device and sync automatically when internet returns." : "Tap Sync now to push your queued offline entries to Supabase."}</span></div>${state.isOnline ? `<button type="button" class="primary-button btn-sm" id="workout-sync-now">Sync now</button>` : `<span class="tag warn">OFFLINE</span>`}</div>`
        : ""
    }
    ${
      practiceMode
        ? `<div class="banner info"><div><strong>Practice log (${formatShortDate(selectedDate)})</strong><span>Pre-launch entries let you test logging and form now — they stay separate and won't affect 2027 official standings.</span></div><span class="tag practice">PRACTICE</span></div>`
        : ""
    }
    ${
      !practiceMode && deloadActive
        ? `<div class="banner deload"><div><strong>Deload Week targets applied (~75%)</strong><span>Lighter volume this week keeps you healthy and still earns full completion credit.</span></div><span class="tag deload">DELOAD</span></div>`
        : ""
    }
  `;

  const visibleExercises = EXERCISE_LIST.filter((ex) => ex.isDaily || showStrength);

  const cardsHtml = visibleExercises
    .map((ex) => {
      const target = getTargetByKey(ex.key);
      const eff = target
        ? getEffectiveTarget(target, { isDeload: deloadActive })
        : { value: ex.defaultTarget, sets: ex.defaultSets, isDeload: false };
      const existing = getLogForDateAndExercise(selectedDate, ex.key);
      const draft = getOrCreateDraft(selectedDate, ex, eff, existing);
      const statusOptions = ex.isDaily
        ? [
            ["completed", "Completed"],
            ["reduced", "Reduced"],
            ["rest", "Rest day"],
            ["skipped", "Skipped"]
          ]
        : [
            ["completed", "Completed"],
            ["reduced", "Reduced"],
            ["skipped", "Skipped"]
          ];

      const hideInputs = draft.status === "rest" || draft.status === "skipped";
      const setsHtml = hideInputs
        ? `<div class="field-help" style="margin:6px 0 12px">${
            draft.status === "rest"
              ? "Guilt-free rest day — preserves your streak (up to 2 rest days/week)."
              : "Marked skipped — no pressure to make up missed sessions."
          }</div>`
        : `
          <div class="sets-grid">
            ${draft.setValues
              .map(
                (val, idx) => `
              <div class="set-box">
                <label for="set-${ex.key}-${idx}">${ex.isDaily ? "Total reps" : `Set ${idx + 1} (${ex.key === "plank" ? "sec" : "reps"})`}</label>
                <div class="stepper">
                  <button type="button" data-step-ex="${ex.key}" data-step-idx="${idx}" data-step-delta="${ex.key === "plank" ? -5 : -1}" aria-label="Decrease">−</button>
                  <input id="set-${ex.key}-${idx}" type="number" min="0" max="${ex.maxInput * 2}" value="${val}" data-input-ex="${ex.key}" data-input-idx="${idx}">
                  <button type="button" data-step-ex="${ex.key}" data-step-idx="${idx}" data-step-delta="${ex.key === "plank" ? 5 : 1}" aria-label="Increase">+</button>
                </div>
              </div>`
              )
              .join("")}
          </div>`;

      return `
        <article class="logger-card ${existing ? "saved" : ""}" data-ex-card="${ex.key}">
          <div class="logger-head">
            <div class="logger-title">
              <span class="exercise-icon ${ex.style}">${ex.icon}</span>
              <div>
                <h3>${ex.label}</h3>
                <p>Target: ${ex.isDaily ? `${eff.value} reps total` : `${eff.sets} × ${eff.value} ${ex.key === "plank" ? "sec" : "reps"}`}${eff.isDeload ? " (deload)" : ""}</p>
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              ${existing ? (existing._pendingSync ? `<span class="tag pending">PENDING SYNC</span>` : `<span class="tag ok">SAVED</span>`) : `<span class="tag">NOT LOGGED</span>`}
              <button type="button" class="secondary-button btn-sm" data-quick-hit="${ex.key}">${ex.isDaily ? "Hit target" : "Hit all sets"}</button>
            </div>
          </div>

          <span class="pill-label">Status</span>
          <div class="pill-row">
            ${statusOptions
              .map(
                ([val, label]) =>
                  `<button type="button" class="choice-pill ${draft.status === val ? "active" : ""}" data-status-ex="${ex.key}" data-status-val="${val}">${label}</button>`
              )
              .join("")}
          </div>

          ${setsHtml}

          ${
            !hideInputs
              ? `
            <span class="pill-label">How did it feel?</span>
            <div class="pill-row">
              ${[
                ["easy", "Easy"],
                ["comfortable", "Comfortable"],
                ["hard", "Hard"],
                ["pain", "Pain / discomfort"]
              ]
                .map(
                  ([val, label]) =>
                    `<button type="button" class="choice-pill ${val === "pain" ? "pain" : ""} ${draft.feel === val ? "active" : ""}" data-feel-ex="${ex.key}" data-feel-val="${val}">${label}</button>`
                )
                .join("")}
            </div>`
              : ""
          }

          <input type="text" class="logger-note-input" maxlength="280" placeholder="Optional private note (never shared with the group)" value="${escapeHtml(draft.note)}" data-note-ex="${ex.key}">

          <div class="logger-footer">
            <small style="color:var(--muted)">${
              hideInputs
                ? "Volume: 0"
                : `Total volume: ${draft.setValues.reduce((a, b) => a + (Number(b) || 0), 0)} ${ex.key === "plank" ? "sec" : "reps"}`
            }</small>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${existing ? `<button type="button" class="secondary-button btn-sm" data-share-ex="${ex.key}">Share</button>` : ""}
              ${existing ? `<button type="button" class="danger-button btn-sm" data-delete-log="${escapeHtml(existing.id)}" data-delete-ex="${ex.key}">Remove</button>` : ""}
              <button type="button" class="primary-button btn-sm" data-save-ex="${ex.key}">${existing ? "Update entry" : "Save entry"} →</button>
            </div>
          </div>
        </article>`;
    })
    .join("");

  const flexCardHtml = !isScheduledStrength
    ? `
      <div class="banner warn" style="margin-top:16px">
        <div>
          <strong>${showStrength ? "Flex-swap active for this day" : "Recovery day — no strength session scheduled"}</strong>
          <span>${showStrength ? "Strength exercises are shown so you can count this session toward your 3×/week goal." : "Want to do your strength session today instead? You can log it on any day of the week."}</span>
        </div>
        <button type="button" class="secondary-button btn-sm" id="toggle-flex-strength">${showStrength ? "Hide strength exercises" : "Log strength session anyway"}</button>
      </div>`
    : "";

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <div class="eyebrow">${escapeHtml(formatFullDate(selectedDate))}</div>
        <h1>Workout <em>logger.</em></h1>
        <p class="subheading">Log today or backfill up to 7 days back. Re-saving updates the entry without duplicates.</p>
      </div>
    </div>

    <div class="date-strip" role="group" aria-label="Select workout date (last 7 days)">${dateStripHtml}</div>
    ${noticesHtml}
    ${flexCardHtml}
    <div class="logger-list">${cardsHtml}</div>

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>CONSISTENT EFFORT OVER PERFECTION.</span>
    </footer>
  `;

  container.querySelector("#workout-sync-now")?.addEventListener("click", handlers.syncNow);
  container.querySelectorAll("[data-log-date]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.selectWorkoutDate(btn.dataset.logDate));
  });

  container.querySelector("#toggle-flex-strength")?.addEventListener("click", () => {
    handlers.toggleFlexStrength(selectedDate);
  });

  container.querySelectorAll("[data-quick-hit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exKey = btn.dataset.quickHit;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.status = "completed";
      draft.setValues = Array(eff.sets).fill(eff.value);
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-status-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exKey = btn.dataset.statusEx;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.status = btn.dataset.statusVal;
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-feel-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exKey = btn.dataset.feelEx;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.feel = btn.dataset.feelVal;
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-step-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const exKey = btn.dataset.stepEx;
      const idx = Number(btn.dataset.stepIdx);
      const delta = Number(btn.dataset.stepDelta);
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.setValues[idx] = Math.max(0, (Number(draft.setValues[idx]) || 0) + delta);
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-input-ex]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const exKey = inp.dataset.inputEx;
      const idx = Number(inp.dataset.inputIdx);
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.setValues[idx] = Math.max(0, Math.round(Number(inp.value) || 0));
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-note-ex]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const exKey = inp.dataset.noteEx;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      draft.note = inp.value;
    });
  });

  container.querySelectorAll("[data-save-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const exKey = btn.dataset.saveEx;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const target = getTargetByKey(exKey);
      const eff = target ? getEffectiveTarget(target, { isDeload: deloadActive }) : { value: ex.defaultTarget, sets: ex.defaultSets };
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, exKey));
      const hideInputs = draft.status === "rest" || draft.status === "skipped";

      btn.disabled = true;
      await handlers.saveWorkoutLog({
        log_date: selectedDate,
        exercise_key: exKey,
        status: draft.status,
        target_value_at_log: eff.value,
        target_sets_at_log: eff.sets,
        set_values: hideInputs ? [] : draft.setValues,
        feel: hideInputs ? null : draft.feel,
        is_deload: deloadActive,
        is_practice: practiceMode,
        note: draft.note
      });
    });
  });

  container.querySelectorAll("[data-delete-log]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.deleteWorkoutLog(btn.dataset.deleteLog, selectedDate, btn.dataset.deleteEx);
    });
  });

  container.querySelectorAll("[data-share-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const exKey = btn.dataset.shareEx;
      const ex = EXERCISE_LIST.find((e) => e.key === exKey);
      const log = getLogForDateAndExercise(selectedDate, exKey);
      if (!log || !ex) return;
      btn.disabled = true;
      try {
        await handlers.shareWorkoutToChat(log, ex);
      } finally {
        btn.disabled = false;
      }
    });
  });
}
