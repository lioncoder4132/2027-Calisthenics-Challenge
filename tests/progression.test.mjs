import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyProgressionDecision,
  computeWeeklyProgression,
  evaluateExerciseWeek,
  getEffectiveTarget
} from "../js/domain/progression.js";

const baseTargets = [
  { exercise_key: "pushups", starting_value: 5, current_value: 5, current_sets: 1, max_cap: 50, consecutive_success_weeks: 0, last_evaluated_week: null },
  { exercise_key: "pullups", starting_value: 2, current_value: 2, current_sets: 3, max_cap: 15, consecutive_success_weeks: 0, last_evaluated_week: null },
  { exercise_key: "dips", starting_value: 3, current_value: 3, current_sets: 3, max_cap: 20, consecutive_success_weeks: 0, last_evaluated_week: null },
  { exercise_key: "plank", starting_value: 30, current_value: 30, current_sets: 3, max_cap: 120, consecutive_success_weeks: 0, last_evaluated_week: null }
];

const weekDates = [
  "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07",
  "2027-01-08", "2027-01-09", "2027-01-10"
];

function makeSuccessPushups(dates, count = 5, feel = "comfortable") {
  return dates.slice(0, count).map((d) => ({
    log_date: d,
    exercise_key: "pushups",
    status: "completed",
    target_value_at_log: 5,
    target_sets_at_log: 1,
    set_values: [5],
    feel,
    is_practice: false
  }));
}

function makeStrengthLogs(dates, key, targetVal, sets = 3, feel = "comfortable") {
  return dates.map((d) => ({
    log_date: d,
    exercise_key: key,
    status: "completed",
    target_value_at_log: targetVal,
    target_sets_at_log: sets,
    set_values: Array(sets).fill(targetVal),
    feel,
    is_practice: false
  }));
}

describe("progression domain module", () => {
  it("scales deload targets to ~75% while respecting minimum floors", () => {
    const push = getEffectiveTarget({ exercise_key: "pushups", current_value: 20, current_sets: 1 }, { isDeload: true });
    assert.equal(push.value, 15);
    assert.equal(push.isDeload, true);

    const lowPull = getEffectiveTarget({ exercise_key: "pullups", current_value: 1, current_sets: 3 }, { isDeload: true });
    assert.equal(lowPull.value, 1);

    const plank = getEffectiveTarget({ exercise_key: "plank", current_value: 10, current_sets: 3 }, { isDeload: true });
    assert.equal(plank.value, 10);
  });

  it("passes push-ups with 5 completed days + 2 rest days, fails with 4 completed", () => {
    const logs5 = [
      ...makeSuccessPushups(weekDates, 5),
      { log_date: "2027-01-09", exercise_key: "pushups", status: "rest", feel: null, is_practice: false },
      { log_date: "2027-01-10", exercise_key: "pushups", status: "rest", feel: null, is_practice: false }
    ];
    assert.equal(evaluateExerciseWeek("pushups", logs5, baseTargets[0]).succeeded, true);

    const logs4 = makeSuccessPushups(weekDates, 4);
    assert.equal(evaluateExerciseWeek("pushups", logs4, baseTargets[0]).succeeded, false);
  });

  it("blocks progression when any session is flagged with pain", () => {
    const painLogs = makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "pullups", 2, 3, "pain");
    const res = evaluateExerciseWeek("pullups", painLogs, baseTargets[1]);
    assert.equal(res.succeeded, false);
    assert.equal(res.painCount, 3);
    assert.equal(res.needsRecoveryHint, true);
  });

  it("triggers suggest-and-confirm after 2 consecutive successful weeks and enforces caps", () => {
    const wk1Logs = [
      ...makeSuccessPushups(weekDates, 5),
      ...makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "pullups", 2),
      ...makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "dips", 3),
      ...makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "plank", 30)
    ];

    const wk1 = computeWeeklyProgression({
      targets: baseTargets,
      logs: wk1Logs,
      completedWeekKey: "2027-W01",
      completedWeekDates: weekDates,
      challengeWeek: 2,
      deloadEnabled: true,
      weeksToProgress: 2
    });
    assert.equal(wk1.newSuggestions.length, 0);
    assert.equal(wk1.updatedTargets[0].consecutive_success_weeks, 1);

    const wk2Dates = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-16", "2027-01-17"];
    const wk2Logs = [
      ...makeSuccessPushups(wk2Dates, 6),
      ...makeStrengthLogs(["2027-01-11", "2027-01-13", "2027-01-15"], "pullups", 2),
      ...makeStrengthLogs(["2027-01-11", "2027-01-13", "2027-01-15"], "dips", 3),
      ...makeStrengthLogs(["2027-01-11", "2027-01-13", "2027-01-15"], "plank", 30)
    ];

    const wk2 = computeWeeklyProgression({
      targets: wk1.updatedTargets,
      logs: wk2Logs,
      completedWeekKey: "2027-W02",
      completedWeekDates: wk2Dates,
      challengeWeek: 3,
      deloadEnabled: true,
      weeksToProgress: 2
    });

    assert.equal(wk2.newSuggestions.length, 4);
    assert.equal(wk2.newSuggestions.find((s) => s.exercise_key === "pushups").suggested_value, 6);
    assert.equal(wk2.newSuggestions.find((s) => s.exercise_key === "plank").suggested_value, 35);

    // Cap enforcement check
    const cappedTargets = baseTargets.map((t) =>
      t.exercise_key === "pushups" ? { ...t, current_value: 50, consecutive_success_weeks: 1 } : t
    );
    const cappedRes = computeWeeklyProgression({
      targets: cappedTargets,
      logs: wk2Logs,
      completedWeekKey: "2027-W03",
      completedWeekDates: wk2Dates,
      challengeWeek: 3,
      deloadEnabled: true,
      weeksToProgress: 2
    });
    assert.equal(cappedRes.newSuggestions.some((s) => s.exercise_key === "pushups"), false);
  });

  it("applies accepted, maintained, and eased_back decisions with history snapshots", () => {
    const target = { ...baseTargets[0], current_value: 10, consecutive_success_weeks: 2 };
    const suggestion = { exercise_key: "pushups", current_value: 10, suggested_value: 11 };

    const acc = applyProgressionDecision(target, suggestion, "accepted", "2027-01-18");
    assert.equal(acc.updatedTarget.current_value, 11);
    assert.equal(acc.updatedTarget.consecutive_success_weeks, 0);
    assert.equal(acc.historyEntry.reason, "progression_accepted");

    const maint = applyProgressionDecision(target, suggestion, "maintained", "2027-01-18");
    assert.equal(maint.updatedTarget.current_value, 10);
    assert.equal(maint.historyEntry.reason, "progression_maintained");

    const ease = applyProgressionDecision(target, suggestion, "eased_back", "2027-01-18");
    assert.equal(ease.updatedTarget.current_value, 9);
    assert.equal(ease.historyEntry.reason, "ease_back");
  });

  it("evaluates active custom exercises, skips archived ones, and uses 5s steps for seconds", () => {
    const customExercises = [
      { id: "c1", exercise_key: "custom_lsit", label: "L-sit", unit: "seconds", schedule: "strength", is_archived: false },
      { id: "c2", exercise_key: "custom_archived", label: "Old move", unit: "reps", schedule: "anytime", is_archived: true }
    ];
    const customTargets = [
      { exercise_key: "custom_lsit", starting_value: 20, current_value: 20, current_sets: 3, max_cap: 60, consecutive_success_weeks: 1, last_evaluated_week: null },
      { exercise_key: "custom_archived", starting_value: 5, current_value: 5, current_sets: 3, max_cap: 20, consecutive_success_weeks: 1, last_evaluated_week: null }
    ];
    const customLogs = [
      ...makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "custom_lsit", 20, 3),
      ...makeStrengthLogs(["2027-01-04", "2027-01-06", "2027-01-08"], "custom_archived", 5, 3)
    ];

    const res = computeWeeklyProgression({
      targets: customTargets,
      logs: customLogs,
      customExercises,
      completedWeekKey: "2027-W01",
      completedWeekDates: weekDates,
      challengeWeek: 2,
      deloadEnabled: true,
      weeksToProgress: 2
    });

    assert.equal(res.newSuggestions.length, 1);
    assert.equal(res.newSuggestions[0].exercise_key, "custom_lsit");
    assert.equal(res.newSuggestions[0].suggested_value, 25);

    const easeSec = applyProgressionDecision(
      customTargets[0],
      res.newSuggestions[0],
      "eased_back",
      "2027-01-11",
      { customExercises }
    );
    assert.equal(easeSec.updatedTarget.current_value, 15);
  });
});
