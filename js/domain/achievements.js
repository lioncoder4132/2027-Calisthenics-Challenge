// Pure achievement evaluator for the 2027 Calisthenics Challenge.

import { ACHIEVEMENT_DEFS } from "./constants.js";
import { evaluateMilestones } from "./stats.js";

/**
 * Returns array of unlocked achievement keys for the user.
 */
export function evaluateAchievements(userStats, groupSummary = null) {
  const unlocked = new Set();
  if (!userStats) return [];

  if ((userStats.active_days || 0) >= 1) {
    unlocked.add("first_workout");
  }

  if (userStats.has_full_week) {
    unlocked.add("first_full_week");
  }

  if ((userStats.active_days || 0) >= 30) {
    unlocked.add("first_month");
  }

  if ((userStats.improvement_pct || 0) > 0) {
    unlocked.add("personal_best");
  }

  if ((userStats.elapsed_days || 0) >= 28 && (userStats.consistency_pct || 0) >= 80) {
    unlocked.add("consistent_month");
  }

  if ((userStats.active_days || 0) >= 100) {
    unlocked.add("century_club");
  }

  if (groupSummary) {
    const milestones = evaluateMilestones(groupSummary);
    if (milestones.some((m) => m.reached)) {
      unlocked.add("group_milestone");
    }
  }

  return ACHIEVEMENT_DEFS
    .map((def) => def.key)
    .filter((key) => unlocked.has(key));
}
