// Decoupled progression engine for the 2027 Calisthenics Challenge.
// Pure functions — never mutates historical workout_logs.

import {
  DELOAD_FACTOR,
  EXERCISE_KEYS,
  STRENGTH_SESSIONS_PER_WEEK
} from "./constants.js";
import { isDeloadWeek } from "./dates.js";
import { getExerciseMeta } from "./exercises.js";

/**
 * Returns the effective target for a workout day, optionally scaled for a deload week.
 */
export function getEffectiveTarget(target, { isDeload = false, customExercises = [] } = {}) {
  const meta = getExerciseMeta(target.exercise_key, customExercises);
  const floor = meta ? meta.minValue : 1;
  const sets = target.exercise_key === "pushups"
    ? 1
    : Math.max(1, Math.min(5, Number(target.current_sets) || meta?.defaultSets || 3));
  const baseValue = Math.max(floor, Number(target.current_value) || floor);

  if (!isDeload) {
    return {
      exercise_key: target.exercise_key,
      value: baseValue,
      sets,
      isDeload: false
    };
  }

  return {
    exercise_key: target.exercise_key,
    value: Math.max(floor, Math.round(baseValue * DELOAD_FACTOR)),
    sets,
    isDeload: true
  };
}

/**
 * Evaluates a single exercise's logs for a completed ISO week.
 * - Daily exercises: succeed with >=5 completed days and 0 pain flags (allows 2 rest/reduced days).
 *   Single-set daily exercises count any completed log; multi-set custom daily exercises check all sets.
 * - Strength / anytime exercises: succeed with >=3 completed sessions hitting full planned sets & target, and 0 pain flags.
 */
export function evaluateExerciseWeek(exerciseKey, weekLogs, target, { isDeload = false, customExercises = [] } = {}) {
  const meta = getExerciseMeta(exerciseKey, customExercises);
  const relevant = (weekLogs || []).filter(
    (log) => log.exercise_key === exerciseKey && !log.is_practice
  );
  const painCount = relevant.filter((log) => log.feel === "pain").length;
  const hardCount = relevant.filter((log) => log.feel === "hard").length;

  const eff = getEffectiveTarget(target, { isDeload, customExercises });
  const hitsSetsTarget = (log) => {
    const expectedTarget = Number(log.target_value_at_log) || eff.value;
    const expectedSets = Number(log.target_sets_at_log) || eff.sets;
    const sets = Array.isArray(log.set_values) ? log.set_values : [];
    if (sets.length === 0) return true;
    if (sets.length < expectedSets) return false;
    return sets.every((v) => Number(v) >= expectedTarget);
  };

  let completedCount = 0;
  if (meta?.isDaily) {
    completedCount = relevant.filter((log) => {
      if (log.status !== "completed") return false;
      const expectedSets = Number(log.target_sets_at_log) || eff.sets;
      if (expectedSets <= 1) return true;
      return hitsSetsTarget(log);
    }).length;
  } else {
    completedCount = relevant.filter((log) => {
      if (log.status !== "completed") return false;
      return hitsSetsTarget(log);
    }).length;
  }

  const required = meta?.isDaily ? 5 : STRENGTH_SESSIONS_PER_WEEK;
  const succeeded = completedCount >= required && painCount === 0;

  return {
    exercise_key: exerciseKey,
    succeeded,
    completedCount,
    required,
    painCount,
    hardCount,
    needsRecoveryHint: painCount > 0 || hardCount >= 2
  };
}

/**
 * Computes weekly progression updates and pending suggest-and-confirm prompts
 * for a single completed week. Does NOT re-evaluate weeks already stored in last_evaluated_week.
 */
export function computeWeeklyProgression({
  targets,
  logs,
  customExercises = [],
  completedWeekKey,
  completedWeekDates,
  challengeWeek,
  deloadEnabled = true,
  weeksToProgress = 2
}) {
  const targetMap = new Map((targets || []).map((t) => [t.exercise_key, { ...t }]));
  const dateSet = new Set(completedWeekDates || []);
  const weekLogs = (logs || []).filter((log) => !log.is_practice && dateSet.has(log.log_date));
  const deload = isDeloadWeek(challengeWeek, deloadEnabled);
  const threshold = Math.max(1, Math.min(4, Number(weeksToProgress) || 2));

  const activeCustomKeys = (Array.isArray(customExercises) ? customExercises : [])
    .filter((c) => c && !c.is_archived && (c.exercise_key || c.key))
    .map((c) => c.exercise_key || c.key);
  const evalKeys = [...new Set([...EXERCISE_KEYS, ...activeCustomKeys])];

  const updatedTargets = [];
  const newSuggestions = [];
  const evaluations = [];

  for (const key of evalKeys) {
    const target = targetMap.get(key);
    if (!target) continue;

    // Skip if already evaluated for this ISO week
    if (target.last_evaluated_week === completedWeekKey) {
      updatedTargets.push(target);
      continue;
    }

    const evaluation = evaluateExerciseWeek(key, weekLogs, target, {
      isDeload: deload,
      customExercises
    });
    evaluations.push(evaluation);

    const nextTarget = {
      ...target,
      last_evaluated_week: completedWeekKey
    };

    if (deload) {
      // Deload week preserves consecutive success streak without incrementing or emitting a bump.
      updatedTargets.push(nextTarget);
      continue;
    }

    if (evaluation.succeeded) {
      nextTarget.consecutive_success_weeks = (Number(target.consecutive_success_weeks) || 0) + 1;
      const meta = getExerciseMeta(key, customExercises);
      const cap = Number(target.max_cap) || meta.defaultCap;

      if (nextTarget.consecutive_success_weeks >= threshold && nextTarget.current_value < cap) {
        const step = meta.stepFor(nextTarget.current_value);
        const suggestedValue = Math.min(cap, nextTarget.current_value + step);
        if (suggestedValue > nextTarget.current_value) {
          newSuggestions.push({
            exercise_key: key,
            week_key: completedWeekKey,
            current_value: nextTarget.current_value,
            suggested_value: suggestedValue,
            reason: `Completed ${nextTarget.consecutive_success_weeks} consecutive strong weeks comfortably.`,
            status: "pending"
          });
        }
      }
    } else {
      nextTarget.consecutive_success_weeks = 0;
    }

    updatedTargets.push(nextTarget);
  }

  return {
    updatedTargets,
    newSuggestions,
    evaluations,
    isDeload: deload
  };
}

/**
 * Applies a user's decision ('accepted' | 'maintained' | 'eased_back') to a progression suggestion.
 * Returns updated target and an immutable target_history entry.
 */
export function applyProgressionDecision(
  target,
  suggestion,
  decision,
  effectiveDate,
  { customExercises = [] } = {}
) {
  const meta = getExerciseMeta(target.exercise_key, customExercises);
  const floor = meta ? meta.minValue : 1;
  const cap = Number(target.max_cap) || meta?.defaultCap || 100;
  const prevValue = Number(target.current_value) || floor;
  const prevSets = Number(target.current_sets) || (target.exercise_key === "pushups" ? 1 : meta?.defaultSets || 3);

  let newValue = prevValue;
  let reason = "progression_maintained";
  let suggestionStatus = "maintained";

  if (decision === "accepted") {
    newValue = Math.min(cap, Math.max(prevValue, Number(suggestion.suggested_value) || prevValue));
    reason = "progression_accepted";
    suggestionStatus = "accepted";
  } else if (decision === "eased_back") {
    const step = meta ? meta.stepFor(prevValue) : 1;
    newValue = Math.max(floor, prevValue - step);
    reason = "ease_back";
    suggestionStatus = "eased_back";
  }

  const updatedTarget = {
    ...target,
    current_value: newValue,
    consecutive_success_weeks: 0
  };

  const historyEntry = {
    exercise_key: target.exercise_key,
    previous_value: prevValue,
    new_value: newValue,
    previous_sets: prevSets,
    new_sets: prevSets,
    reason,
    effective_date: effectiveDate
  };

  return {
    updatedTarget,
    historyEntry,
    suggestionStatus
  };
}
