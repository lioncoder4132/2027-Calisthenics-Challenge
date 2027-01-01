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

  it("unlocks day and streak milestones using best_* or current streak values", () => {
    const fromBest = evaluateAchievements({
      active_days: 60,
      elapsed_days: 70,
      consistency_pct: 70,
      improvement_pct: 0,
      pushup_streak: 0,
      best_pushup_streak: 14,
      strength_week_streak: 1,
      best_strength_week_streak: 4,
      has_full_week: false
    });
    assert.equal(fromBest.includes("streak_7"), true);
    assert.equal(fromBest.includes("streak_14"), true);
    assert.equal(fromBest.includes("strength_streak_4"), true);
    assert.equal(fromBest.includes("active_60"), true);
    assert.equal(fromBest.includes("halfway_hero"), false);

    const fromCurrent = evaluateAchievements({
      active_days: 180,
      elapsed_days: 185,
      consistency_pct: 80,
      improvement_pct: 0,
      pushup_streak: 7,
      strength_week_streak: 4,
      has_full_week: false
    });
    assert.equal(fromCurrent.includes("streak_7"), true);
    assert.equal(fromCurrent.includes("streak_14"), false);
    assert.equal(fromCurrent.includes("strength_streak_4"), true);
    assert.equal(fromCurrent.includes("halfway_hero"), true);
  });

  it("unlocks session and improvement milestones at exact thresholds", () => {
    const badges = evaluateAchievements({
      active_days: 50,
      elapsed_days: 60,
      consistency_pct: 75,
      completed_strength_sessions: 50,
      improvement_pct: 50,
      has_full_week: false
    });
    assert.equal(badges.includes("strength_10"), true);
    assert.equal(badges.includes("strength_25"), true);
    assert.equal(badges.includes("strength_50"), true);
    assert.equal(badges.includes("improvement_25"), true);
    assert.equal(badges.includes("improvement_50"), true);

    const partial = evaluateAchievements({
      active_days: 12,
      elapsed_days: 20,
      consistency_pct: 60,
      completed_strength_sessions: 10,
      improvement_pct: 25,
      has_full_week: false
    });
    assert.equal(partial.includes("strength_10"), true);
    assert.equal(partial.includes("strength_25"), false);
    assert.equal(partial.includes("improvement_25"), true);
    assert.equal(partial.includes("improvement_50"), false);
  });
});
