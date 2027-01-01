// Pure achievement evaluator for the 2027 Calisthenics Challenge.

import { ACHIEVEMENT_DEFS } from "./constants.js";
import { evaluateMilestones } from "./stats.js";

/**
 * Returns array of unlocked achievement keys for the user.
 */
export function evaluateAchievements(userStats, groupSummary = null) {
  const unlocked = new Set();
  if (!userStats) return [];

  const activeDays = userStats.active_days || 0;
  const bestPushupStreak = Math.max(userStats.best_pushup_streak || 0, userStats.pushup_streak || 0);
  const bestStrengthStreak = Math.max(userStats.best_strength_week_streak || 0, userStats.strength_week_streak || 0);
  const strengthSessions = userStats.completed_strength_sessions || 0;
  const improvementPct = userStats.improvement_pct || 0;

  if (activeDays >= 1) {
    unlocked.add("first_workout");
  }

  if (userStats.has_full_week) {
    unlocked.add("first_full_week");
  }

  if (bestPushupStreak >= 7) {
    unlocked.add("streak_7");
  }

  if (bestPushupStreak >= 14) {
    unlocked.add("streak_14");
  }

  if (strengthSessions >= 10) {
    unlocked.add("strength_10");
  }

  if (activeDays >= 30) {
    unlocked.add("first_month");
  }

  if (improvementPct > 0) {
    unlocked.add("personal_best");
  }

  if ((userStats.elapsed_days || 0) >= 28 && (userStats.consistency_pct || 0) >= 80) {
    unlocked.add("consistent_month");
  }

  if (bestStrengthStreak >= 4) {
    unlocked.add("strength_streak_4");
  }

  if (strengthSessions >= 25) {
    unlocked.add("strength_25");
  }

  if (improvementPct >= 25) {
    unlocked.add("improvement_25");
  }

  if (activeDays >= 60) {
    unlocked.add("active_60");
  }

  if (strengthSessions >= 50) {
    unlocked.add("strength_50");
  }

  if (activeDays >= 100) {
    unlocked.add("century_club");
  }

  if (improvementPct >= 50) {
    unlocked.add("improvement_50");
  }

  if (activeDays >= 180) {
    unlocked.add("halfway_hero");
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
