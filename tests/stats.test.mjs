import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeUserStats } from "../js/domain/stats.js";

const targets = [
  { exercise_key: "pushups", starting_value: 5, current_value: 10 },
  { exercise_key: "pullups", starting_value: 2, current_value: 2 },
  { exercise_key: "dips", starting_value: 4, current_value: 4 },
  { exercise_key: "plank", starting_value: 30, current_value: 30 }
];

describe("stats domain module", () => {
  it("excludes pre-launch practice logs from 2027 official stats", () => {
    const logs = [
      { log_date: "2026-12-24", exercise_key: "pushups", status: "completed", target_value_at_log: 5, total_volume: 5, is_practice: true },
      { log_date: "2026-12-30", exercise_key: "pullups", status: "completed", target_value_at_log: 2, total_volume: 6, is_practice: true }
    ];
    const stats = computeUserStats({ targets, logs, joinedDate: "2026-12-24", asOfDate: "2026-12-30" });
    assert.equal(stats.total_pushups, 0);
    assert.equal(stats.total_pullups, 0);
    assert.equal(stats.consistency_pct, 0);
    assert.equal(stats.pushup_streak, 0);
  });

  it("preserves push-up streak with up to 2 rest days/week and breaks on 3rd rest day", () => {
    const logs = [
      { log_date: "2027-01-04", exercise_key: "pushups", status: "completed", target_value_at_log: 5, total_volume: 5, is_practice: false },
      { log_date: "2027-01-05", exercise_key: "pushups", status: "rest", target_value_at_log: 5, total_volume: 0, is_practice: false },
      { log_date: "2027-01-06", exercise_key: "pushups", status: "rest", target_value_at_log: 5, total_volume: 0, is_practice: false },
      { log_date: "2027-01-07", exercise_key: "pushups", status: "completed", target_value_at_log: 5, total_volume: 5, is_practice: false }
    ];
    const statsOk = computeUserStats({ targets, logs, joinedDate: "2027-01-04", asOfDate: "2027-01-07" });
    assert.equal(statsOk.pushup_streak, 4);

    // Add a 3rd rest day in same ISO week (chronological 3rd rest resets streak to 0)
    const logs3Rest = [
      ...logs,
      { log_date: "2027-01-08", exercise_key: "pushups", status: "rest", target_value_at_log: 5, total_volume: 0, is_practice: false }
    ];
    const statsBroken = computeUserStats({ targets, logs: logs3Rest, joinedDate: "2027-01-04", asOfDate: "2027-01-08" });
    assert.equal(statsBroken.pushup_streak, 0);
  });

  it("computes verified improvement % ignoring uncompleted target inflation", () => {
    const logs = [
      // Push-ups completed at 5, NOT at inflated current_value 10
      { log_date: "2027-01-04", exercise_key: "pushups", status: "completed", target_value_at_log: 5, total_volume: 5, is_practice: false }
    ];
    const unverified = computeUserStats({ targets, logs, joinedDate: "2027-01-04", asOfDate: "2027-01-04" });
    assert.equal(unverified.improvement_pct, 0);

    // Now log a completed workout at 10 push-ups (+100% on 1 of 4 exercises = +25% average)
    const verifiedLogs = [
      ...logs,
      { log_date: "2027-01-05", exercise_key: "pushups", status: "completed", target_value_at_log: 10, total_volume: 10, is_practice: false }
    ];
    const verified = computeUserStats({ targets, logs: verifiedLogs, joinedDate: "2027-01-04", asOfDate: "2027-01-05" });
    assert.equal(verified.improvement_pct, 25);
  });

  it("isolates custom exercise logs from core leaderboard stats while tracking PRs and totals", () => {
    const withCustomTargets = [
      ...targets,
      { exercise_key: "custom_lsit", starting_value: 10, current_value: 30 }
    ];
    const logs = [
      { log_date: "2027-01-04", exercise_key: "pushups", status: "completed", target_value_at_log: 5, set_values: [5], total_volume: 5, is_practice: false },
      { log_date: "2027-01-05", exercise_key: "custom_lsit", status: "completed", target_value_at_log: 30, set_values: [30, 32, 30], total_volume: 92, is_practice: false }
    ];

    const stats = computeUserStats({
      targets: withCustomTargets,
      logs,
      joinedDate: "2027-01-04",
      asOfDate: "2027-01-05"
    });

    // Core-only metrics remain untouched by custom_lsit (+200% custom gain does NOT affect improvement_pct)
    assert.equal(stats.improvement_pct, 0);
    assert.equal(stats.active_days, 1);
    assert.equal(stats.completed_strength_sessions, 0);
    assert.equal(stats.total_plank_seconds, 0);

    // Custom exercise PR & total are still tracked for the Progress view
    assert.equal(stats.personal_bests.custom_lsit, 32);
    assert.equal(stats.exercise_totals.custom_lsit, 92);
  });
});
