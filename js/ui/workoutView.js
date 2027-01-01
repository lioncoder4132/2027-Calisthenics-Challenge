// Workout logging view: 7-day backfill bar, per-set steppers, flex-swap strength toggle,
// core 4 exercises + personal custom exercises, status/feel/private notes, and Share to Chat.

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
import { enrichCoreExercise, normalizeCustomExercise } from "../domain/exercises.js";
import { getEffectiveTarget } from "../domain/progression.js";
import { getLogForDateAndExercise, getTargetByKey } from "../state.js";
import { escapeHtml } from "./components.js";

const drafts = {}; // key: `${dateStr}:${exerciseKey}` -> draft object
const editingCards = new Set(); // keys of logged cards currently expanded for editing

const FEEL_LABELS = {
  easy: "Easy",
  comfortable: "Comfortable",
  hard: "Hard",
  pain: "Pain / discomfort"
};

const STATUS_META = {
  completed: { label: "COMPLETED", cls: "ok" },
  reduced: { label: "REDUCED", cls: "warn" },
  rest: { label: "REST DAY", cls: "practice" },
  skipped: { label: "SKIPPED", cls: "danger" }
};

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

  if (!existingLog && base.setValues.length !== eff.sets) {
    base.setValues = Array(eff.sets).fill(eff.value);
  }

  drafts[key] = base;
  return drafts[key];
}

export function clearWorkoutDraft(dateStr, exerciseKey) {
  const key = `${dateStr}:${exerciseKey}`;
  delete drafts[key];
  editingCards.delete(key);
}

function renderExerciseCard(ex, selectedDate, deloadActive, customExercises) {
  const target = getTargetByKey(ex.key);
  const eff = target
    ? getEffectiveTarget(target, { isDeload: deloadActive, customExercises })
    : { value: ex.defaultTarget, sets: ex.defaultSets, isDeload: false };
  const existing = getLogForDateAndExercise(selectedDate, ex.key);
  const unitShort = ex.unitShort || (ex.unitType === "seconds" || ex.key === "plank" ? "sec" : "reps");
  const stepDelta = ex.stepDelta || (unitShort === "sec" ? 5 : 1);
  const isSingleDaily = ex.isDaily && eff.sets === 1;
  const cardKey = `${selectedDate}:${ex.key}`;
  const isCompact = Boolean(existing) && !editingCards.has(cardKey);

  if (isCompact) {
    const statusInfo = STATUS_META[existing.status] || { label: String(existing.status || "SAVED").toUpperCase(), cls: "ok" };
    const statusTag = existing._pendingSync
      ? `<span class="tag pending">PENDING SYNC</span>`
      : `<span class="tag ${statusInfo.cls}">${escapeHtml(statusInfo.label)}</span>`;

    let summaryMain = "";
    if (existing.status === "rest" || existing.status === "skipped") {
      summaryMain = `<span class="logger-summary-muted">${
        existing.status === "rest"
          ? ex.isCustom
            ? "Rest day logged"
            : "Guilt-free rest day"
          : "Marked skipped"
      }</span>`;
    } else {
      const sets = Array.isArray(existing.set_values) && existing.set_values.length > 0 ? existing.set_values : null;
      if (sets && sets.length > 1) {
        const totalVol = sets.reduce((a, b) => a + (Number(b) || 0), 0);
        summaryMain = `<span class="logger-summary-sets">${sets.map((v) => Number(v) || 0).join(" · ")} ${escapeHtml(unitShort)} <span class="logger-summary-total">(${totalVol} total)</span></span>`;
      } else if (sets && sets.length === 1) {
        summaryMain = `<span class="logger-summary-sets">${Number(sets[0]) || 0} ${escapeHtml(unitShort)}</span>`;
      } else {
        summaryMain = `<span class="logger-summary-sets">${Number(existing.total_volume) || 0} ${escapeHtml(unitShort)}</span>`;
      }
    }

    const feelChip =
      existing.status !== "rest" && existing.status !== "skipped" && existing.feel
        ? `<span class="logger-summary-feel ${existing.feel === "pain" ? "pain" : ""}">Felt: ${escapeHtml(FEEL_LABELS[existing.feel] || existing.feel)}</span>`
        : "";
    const noteHtml =
      existing.note && String(existing.note).trim()
        ? `<div class="logger-summary-note">Note: ${escapeHtml(existing.note)}</div>`
        : "";

    return `
      <article class="logger-card saved compact ${ex.isCustom ? "custom" : ""}" data-ex-card="${escapeHtml(ex.key)}">
        <div class="logger-head compact-head">
          <div class="logger-title">
            <span class="exercise-icon ${escapeHtml(ex.style)}">${escapeHtml(ex.icon)}</span>
            <div>
              <h3>${escapeHtml(ex.label)} ${ex.isCustom ? `<span class="tag custom" style="margin-left:6px;vertical-align:middle">CUSTOM</span>` : ""}</h3>
              <p>Target: ${isSingleDaily ? `${eff.value} ${unitShort} total` : `${eff.sets} × ${eff.value} ${unitShort}`}${eff.isDeload ? " (deload)" : ""}</p>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${statusTag}
            <button type="button" class="secondary-button btn-sm" data-share-ex="${escapeHtml(ex.key)}">Share</button>
            <button type="button" class="secondary-button btn-sm" data-edit-ex="${escapeHtml(ex.key)}">Edit</button>
          </div>
        </div>
        <div class="logger-summary">
          ${summaryMain}
          ${feelChip}
          ${noteHtml}
        </div>
      </article>`;
  }

  const draft = getOrCreateDraft(selectedDate, ex, eff, existing);
  const alreadySavedAtTarget = Boolean(
    existing &&
      existing.status === "completed" &&
      Array.isArray(existing.set_values) &&
      existing.set_values.length === eff.sets &&
      existing.set_values.every((v) => Number(v) === eff.value)
  );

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
          ? ex.isCustom
            ? "Rest day logged for this custom exercise."
            : "Guilt-free rest day — preserves your streak (up to 2 rest days/week)."
          : "Marked skipped — no pressure to make up missed sessions."
      }</div>`
    : `
      <div class="sets-grid">
        ${draft.setValues
          .map(
            (val, idx) => `
          <div class="set-box">
            <label for="set-${escapeHtml(ex.key)}-${idx}">${isSingleDaily ? `Total ${unitShort}` : `Set ${idx + 1} (${unitShort})`}</label>
            <div class="stepper">
              <button type="button" data-step-ex="${escapeHtml(ex.key)}" data-step-idx="${idx}" data-step-delta="${-stepDelta}" aria-label="Decrease">−</button>
              <input id="set-${escapeHtml(ex.key)}-${idx}" type="number" min="0" max="${ex.maxInput * 2}" value="${val}" data-input-ex="${escapeHtml(ex.key)}" data-input-idx="${idx}">
              <button type="button" data-step-ex="${escapeHtml(ex.key)}" data-step-idx="${idx}" data-step-delta="${stepDelta}" aria-label="Increase">+</button>
            </div>
          </div>`
          )
          .join("")}
      </div>`;

  return `
    <article class="logger-card ${existing ? "saved" : ""} ${ex.isCustom ? "custom" : ""}" data-ex-card="${escapeHtml(ex.key)}">
      <div class="logger-head">
        <div class="logger-title">
          <span class="exercise-icon ${escapeHtml(ex.style)}">${escapeHtml(ex.icon)}</span>
          <div>
            <h3>${escapeHtml(ex.label)} ${ex.isCustom ? `<span class="tag custom" style="margin-left:6px;vertical-align:middle">CUSTOM</span>` : ""}</h3>
            <p>Target: ${isSingleDaily ? `${eff.value} ${unitShort} total` : `${eff.sets} × ${eff.value} ${unitShort}`}${eff.isDeload ? " (deload)" : ""}</p>
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${existing ? (existing._pendingSync ? `<span class="tag pending">PENDING SYNC</span>` : `<span class="tag ok">SAVED</span>`) : `<span class="tag">NOT LOGGED</span>`}
          ${alreadySavedAtTarget ? "" : `<button type="button" class="secondary-button btn-sm" data-quick-hit="${escapeHtml(ex.key)}">${isSingleDaily ? "Hit target & save" : "Hit all sets & save"}</button>`}
        </div>
      </div>

      <span class="pill-label">Status</span>
      <div class="pill-row">
        ${statusOptions
          .map(
            ([val, label]) =>
              `<button type="button" class="choice-pill ${draft.status === val ? "active" : ""}" data-status-ex="${escapeHtml(ex.key)}" data-status-val="${val}">${label}</button>`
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
                `<button type="button" class="choice-pill ${val === "pain" ? "pain" : ""} ${draft.feel === val ? "active" : ""}" data-feel-ex="${escapeHtml(ex.key)}" data-feel-val="${val}">${label}</button>`
            )
            .join("")}
        </div>`
          : ""
      }

      <input type="text" class="logger-note-input" maxlength="280" placeholder="Optional private note (never shared with the group)" value="${escapeHtml(draft.note)}" data-note-ex="${escapeHtml(ex.key)}">

      <div class="logger-footer">
        <small style="color:var(--muted)">${
          hideInputs
            ? "Volume: 0"
            : `Total volume: ${draft.setValues.reduce((a, b) => a + (Number(b) || 0), 0)} ${unitShort}`
        }</small>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${existing ? `<button type="button" class="secondary-button btn-sm" data-cancel-edit-ex="${escapeHtml(ex.key)}">Cancel</button>` : ""}
          ${existing ? `<button type="button" class="danger-button btn-sm" data-delete-log="${escapeHtml(existing.id)}" data-delete-ex="${escapeHtml(ex.key)}">Remove</button>` : ""}
          <button type="button" class="primary-button btn-sm" data-save-ex="${escapeHtml(ex.key)}">${existing ? "Update entry" : "Save entry"} →</button>
        </div>
      </div>
    </article>`;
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

  const coreExercises = EXERCISE_LIST.map(enrichCoreExercise);
  const customList = (state.customExercises || [])
    .filter((c) => c && !c.is_archived)
    .map(normalizeCustomExercise)
    .filter(Boolean);

  const visibleCore = coreExercises.filter((ex) => ex.isDaily || showStrength);
  const visibleCustom = customList.filter((ex) => ex.isDaily || ex.isAnytime || showStrength);
  const hiddenCustomCount = customList.length - visibleCustom.length;
  const allVisibleMap = new Map([...visibleCore, ...visibleCustom].map((ex) => [ex.key, ex]));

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

  const coreCardsHtml = visibleCore
    .map((ex) => renderExerciseCard(ex, selectedDate, deloadActive, state.customExercises))
    .join("");

  const customSectionHtml = customList.length > 0
    ? `
      <div class="section-heading workout-custom-heading">
        <div>
          <h2>Custom exercises</h2>
          <p>${
            hiddenCustomCount > 0
              ? `Showing ${visibleCustom.length} scheduled · ${hiddenCustomCount} set to strength days`
              : "Your personal additions — won't affect Leaderboard standings."
          }</p>
        </div>
        <button type="button" class="secondary-button btn-sm" id="workout-add-custom">+ Add custom</button>
      </div>
      ${
        visibleCustom.length > 0
          ? `<div class="logger-list">${visibleCustom.map((ex) => renderExerciseCard(ex, selectedDate, deloadActive, state.customExercises)).join("")}</div>`
          : `<div class="empty-state" style="margin-top:8px"><strong>Strength day custom exercises hidden today</strong>Tap "Log strength session anyway" above to log them today.</div>`
      }`
    : `
      <div class="workout-custom-cta">
        <div>
          <strong>Want to track extra exercises?</strong>
          <span>Add personal moves like L-sits, dead hangs, or pistol squats — they won't mess with anyone else's routine.</span>
        </div>
        <button type="button" class="secondary-button btn-sm" id="workout-add-custom">+ Add custom exercise</button>
      </div>`;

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
    <div class="logger-list">${coreCardsHtml}</div>
    ${customSectionHtml}

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>CONSISTENT EFFORT OVER PERFECTION.</span>
    </footer>
  `;

  container.querySelector("#workout-sync-now")?.addEventListener("click", handlers.syncNow);
  container.querySelector("#workout-add-custom")?.addEventListener("click", () => handlers.openCustomExerciseModal(null));
  container.querySelectorAll("[data-log-date]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.selectWorkoutDate(btn.dataset.logDate));
  });

  container.querySelector("#toggle-flex-strength")?.addEventListener("click", () => {
    handlers.toggleFlexStrength(selectedDate);
  });

  const getEffFor = (ex) => {
    const target = getTargetByKey(ex.key);
    return target
      ? getEffectiveTarget(target, { isDeload: deloadActive, customExercises: state.customExercises })
      : { value: ex.defaultTarget, sets: ex.defaultSets, isDeload: false };
  };

  container.querySelectorAll("[data-quick-hit]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ex = allVisibleMap.get(btn.dataset.quickHit);
      if (!ex) return;
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.status = "completed";
      draft.setValues = Array(eff.sets).fill(eff.value);
      draft.feel = draft.feel || "comfortable";

      btn.disabled = true;
      btn.textContent = "Saving…";
      const saveBtn = btn.closest("[data-ex-card]")?.querySelector("[data-save-ex]");
      if (saveBtn) saveBtn.disabled = true;

      await handlers.saveWorkoutLog({
        log_date: selectedDate,
        exercise_key: ex.key,
        status: "completed",
        target_value_at_log: eff.value,
        target_sets_at_log: eff.sets,
        set_values: draft.setValues,
        feel: draft.feel,
        is_deload: deloadActive,
        is_practice: practiceMode,
        note: draft.note
      });
    });
  });

  container.querySelectorAll("[data-status-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ex = allVisibleMap.get(btn.dataset.statusEx);
      if (!ex) return;
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.status = btn.dataset.statusVal;
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-feel-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ex = allVisibleMap.get(btn.dataset.feelEx);
      if (!ex) return;
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.feel = btn.dataset.feelVal;
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-step-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ex = allVisibleMap.get(btn.dataset.stepEx);
      if (!ex) return;
      const idx = Number(btn.dataset.stepIdx);
      const delta = Number(btn.dataset.stepDelta);
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.setValues[idx] = Math.max(0, (Number(draft.setValues[idx]) || 0) + delta);
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-input-ex]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const ex = allVisibleMap.get(inp.dataset.inputEx);
      if (!ex) return;
      const idx = Number(inp.dataset.inputIdx);
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.setValues[idx] = Math.max(0, Math.round(Number(inp.value) || 0));
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-note-ex]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const ex = allVisibleMap.get(inp.dataset.noteEx);
      if (!ex) return;
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      draft.note = inp.value;
    });
  });

  container.querySelectorAll("[data-save-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ex = allVisibleMap.get(btn.dataset.saveEx);
      if (!ex) return;
      const eff = getEffFor(ex);
      const draft = getOrCreateDraft(selectedDate, ex, eff, getLogForDateAndExercise(selectedDate, ex.key));
      const hideInputs = draft.status === "rest" || draft.status === "skipped";

      btn.disabled = true;
      await handlers.saveWorkoutLog({
        log_date: selectedDate,
        exercise_key: ex.key,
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

  container.querySelectorAll("[data-edit-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = `${selectedDate}:${btn.dataset.editEx}`;
      delete drafts[key];
      editingCards.add(key);
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-cancel-edit-ex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = `${selectedDate}:${btn.dataset.cancelEditEx}`;
      editingCards.delete(key);
      delete drafts[key];
      renderWorkoutView(state, handlers);
    });
  });

  container.querySelectorAll("[data-share-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ex = allVisibleMap.get(btn.dataset.shareEx);
      const log = getLogForDateAndExercise(selectedDate, btn.dataset.shareEx);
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
