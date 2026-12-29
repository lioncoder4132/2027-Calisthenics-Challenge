import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getAllExercises,
  getExerciseMeta,
  isCoreExerciseKey,
  isCustomExerciseKey,
  makeCustomExerciseKey,
  normalizeCustomExercise
} from "../js/domain/exercises.js";

describe("exercises domain module", () => {
  it("distinguishes core vs custom exercise keys and generates valid keys", () => {
    assert.equal(isCoreExerciseKey("pushups"), true);
    assert.equal(isCoreExerciseKey("custom_abc123"), false);
    assert.equal(isCustomExerciseKey("pushups"), false);

    const generated = makeCustomExerciseKey();
    assert.equal(isCustomExerciseKey(generated), true);
    assert.match(generated, /^custom_[a-z0-9_]{4,48}$/);
  });

  it("normalizes reps and seconds custom exercises with consistent defaults", () => {
    const repsEx = normalizeCustomExercise({
      id: "ce-1",
      exercise_key: "custom_pistol_squats",
      label: "Pistol squats",
      unit: "reps",
      schedule: "strength",
      icon: "▲",
      is_archived: false
    });
    assert.equal(repsEx.unitType, "reps");
    assert.equal(repsEx.unitShort, "reps");
    assert.equal(repsEx.stepDelta, 1);
    assert.equal(repsEx.isDaily, false);
    assert.equal(repsEx.isStrength, true);
    assert.equal(repsEx.isCustom, true);
    assert.equal(repsEx.stepFor(10), 1);
    assert.equal(repsEx.stepFor(20), 2);

    const secEx = normalizeCustomExercise({
      id: "ce-2",
      exercise_key: "custom_dead_hang",
      label: "Dead hang",
      unit: "seconds",
      schedule: "daily",
      icon: "◆",
      is_archived: false
    });
    assert.equal(secEx.unitType, "seconds");
    assert.equal(secEx.unitShort, "sec");
    assert.equal(secEx.stepDelta, 5);
    assert.equal(secEx.isDaily, true);
    assert.equal(secEx.frequency, "DAILY");
    assert.equal(secEx.defaultSets, 1);
    assert.equal(secEx.stepFor(45), 5);
  });

  it("merges core + custom exercises and resolves archived safely", () => {
    const customList = [
      { id: "1", exercise_key: "custom_lsit", label: "L-sit", unit: "seconds", schedule: "strength", is_archived: false },
      { id: "2", exercise_key: "custom_old", label: "Old move", unit: "reps", schedule: "anytime", is_archived: true }
    ];

    const active = getAllExercises(customList);
    assert.equal(active.length, 5);
    assert.equal(active.some((e) => e.key === "custom_old"), false);

    const withArchived = getAllExercises(customList, { includeArchived: true });
    assert.equal(withArchived.length, 6);

    assert.equal(getExerciseMeta("custom_old", customList).label, "Old move");
    assert.equal(getExerciseMeta("custom_missing", customList).label, "Custom exercise");
    assert.equal(getExerciseMeta("plank", customList).unitShort, "sec");
  });
});
