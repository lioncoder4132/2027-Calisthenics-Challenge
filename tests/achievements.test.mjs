import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateAchievements } from "../js/domain/achievements.js";

describe("achievements domain module", () => {
  it("returns empty array with zero activity", () => {
    const badges = evaluateAchievements({
      active_days: 0,
      elapsed_days: 0,
      consistency_pct: 0,
      improvement_pct: 0,
      has_full_week: false
    });
    assert.deepEqual(badges, []);
  });

  it("unlocks expected badges at exact thresholds", () => {
    const badges = evaluateAchievements(
      {
        active_days: 30,
        elapsed_days: 30,
        consistency_pct: 84,
        improvement_pct: 12.5,
        has_full_week: true
      },
      {
        total_pushups: 1200,
        completed_strength_sessions: 10,
        total_plank_seconds: 1000
      }
    );
    assert.deepEqual(badges, [
      "first_workout",
      "first_full_week",
      "first_month",
      "personal_best",
      "consistent_month",
      "group_milestone"
    ]);
  });

  it("unlocks century_club at 100 active days", () => {
    const badges = evaluateAchievements({
      active_days: 100,
      elapsed_days: 110,
      consistency_pct: 79,
      improvement_pct: 0,
      has_full_week: false
    });
    assert.equal(badges.includes("century_club"), true);
    assert.equal(badges.includes("consistent_month"), false);
  });
});
