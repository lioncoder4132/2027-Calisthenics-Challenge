// Pure exercise helpers combining the 4 core challenge exercises with per-member custom exercises.
// Zero DOM or network dependencies.

import { EXERCISE_KEYS, EXERCISES } from "./constants.js";

export const MAX_CUSTOM_EXERCISES = 12;
export const CUSTOM_EXERCISE_ICONS = ["★", "◆", "▲", "●", "◈", "⚡", "◷", "↗"];

const CUSTOM_KEY_REGEX = /^custom_[a-z0-9_]{4,48}$/;

export function isCoreExerciseKey(key) {
  return EXERCISE_KEYS.includes(key);
}

export function isCustomExerciseKey(key) {
  return typeof key === "string" && CUSTOM_KEY_REGEX.test(key);
}

export function makeCustomExerciseKey() {
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `custom_${rand.toLowerCase().replace(/[^a-z0-9_]/g, "")}`;
}

export function enrichCoreExercise(ex) {
  if (!ex) return null;
  const isSeconds = ex.key === "plank";
  return {
    ...ex,
    unitType: isSeconds ? "seconds" : "reps",
    unitShort: isSeconds ? "sec" : "reps",
    stepDelta: isSeconds ? 5 : 1,
    schedule: ex.isDaily ? "daily" : "strength",
    isStrength: !ex.isDaily,
    isAnytime: false,
    isCustom: false,
    isArchived: false
  };
}

export function normalizeCustomExercise(row) {
  if (!row || !row.exercise_key) return null;
  const unitType = row.unit === "seconds" ? "seconds" : "reps";
  const isSeconds = unitType === "seconds";
  const unitShort = isSeconds ? "sec" : "reps";
  const schedule =
    row.schedule === "daily" || row.schedule === "anytime" ? row.schedule : "strength";
  const isDaily = schedule === "daily";
  const isStrength = schedule === "strength";
  const isAnytime = schedule === "anytime";
  const label = String(row.label || "Custom exercise").trim().slice(0, 40) || "Custom exercise";
  const frequency = isDaily ? "DAILY" : isAnytime ? "ANYTIME" : "3× / WEEK";

  return {
    id: row.id || null,
    key: row.exercise_key,
    exercise_key: row.exercise_key,
    user_id: row.user_id || null,
    label,
    shortLabel: label,
    unit: isDaily ? `${unitShort} / day` : `${unitShort} / set`,
    unitType,
    unitShort,
    valueLabel: isDaily
      ? isSeconds
        ? "seconds per set"
        : "reps per set"
      : isSeconds
        ? "seconds per set"
        : "reps per set",
    schedule,
    frequency,
    isDaily,
    isStrength,
    isAnytime,
    isCustom: true,
    isArchived: Boolean(row.is_archived),
    note: isDaily ? "Daily custom exercise" : isAnytime ? "Optional anytime exercise" : "Strength day custom exercise",
    defaultTarget: isSeconds ? 30 : 10,
    defaultSets: isDaily ? 1 : 3,
    minSets: 1,
    maxSets: 5,
    minValue: isSeconds ? 5 : 1,
    defaultCap: isSeconds ? 180 : 50,
    maxInput: isSeconds ? 900 : 500,
    stepDelta: isSeconds ? 5 : 1,
    stepFor(value) {
      if (isSeconds) return 5;
      return Number(value) >= 20 ? 2 : 1;
    },
    icon: String(row.icon || "★").trim().slice(0, 8) || "★",
    style: "custom"
  };
}

export function getAllExercises(customExercises = [], { includeArchived = false } = {}) {
  const core = EXERCISE_KEYS.map((key) => enrichCoreExercise(EXERCISES[key]));
  const custom = (Array.isArray(customExercises) ? customExercises : [])
    .filter((row) => row && (includeArchived || !row.is_archived))
    .map(normalizeCustomExercise)
    .filter(Boolean);
  return [...core, ...custom];
}

export function getExerciseMeta(exerciseKey, customExercises = []) {
  if (isCoreExerciseKey(exerciseKey)) {
    return enrichCoreExercise(EXERCISES[exerciseKey]);
  }
  const match = (Array.isArray(customExercises) ? customExercises : []).find(
    (row) => row && (row.exercise_key === exerciseKey || row.key === exerciseKey)
  );
  if (match) {
    return normalizeCustomExercise(match);
  }
  // Safe fallback for archived or not-yet-loaded custom keys
  const fallbackLabel = isCustomExerciseKey(exerciseKey) ? "Custom exercise" : String(exerciseKey || "Exercise");
  return normalizeCustomExercise({
    exercise_key: exerciseKey || "custom_unknown",
    label: fallbackLabel,
    unit: "reps",
    schedule: "anytime",
    icon: "★",
    is_archived: true
  });
}
