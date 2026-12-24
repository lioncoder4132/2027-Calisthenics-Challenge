import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyQueueToLogs,
  enqueueProfileUpdate,
  enqueueWorkoutDelete,
  enqueueWorkoutUpsert,
  loadOfflineData,
  reconcileWorkoutConflict,
  saveOfflineData
} from "../js/data/offlineQueue.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

describe("offlineQueue module", () => {
  it("coalesces duplicate workout upserts and preserves original baseUpdatedAt", () => {
    let q = [];
    q = enqueueWorkoutUpsert(
      q,
      { log_date: "2027-01-05", exercise_key: "pushups", status: "completed", set_values: [5] },
      { baseUpdatedAt: "2027-01-05T10:00:00Z", nowIso: "2027-01-05T10:05:00Z" }
    );
    q = enqueueWorkoutUpsert(
      q,
      { log_date: "2027-01-05", exercise_key: "pushups", status: "reduced", set_values: [3] },
      { baseUpdatedAt: "2027-01-05T10:06:00Z", nowIso: "2027-01-05T10:07:00Z" }
    );
    assert.equal(q.length, 1);
    assert.equal(q[0].payload.status, "reduced");
    assert.deepEqual(q[0].payload.set_values, [3]);
    assert.equal(q[0].baseUpdatedAt, "2027-01-05T10:00:00Z");
    assert.equal(q[0].clientUpdatedAt, "2027-01-05T10:07:00Z");
  });

  it("cancels out create-then-delete offline, and queues delete for existing server rows", () => {
    let q = [];
    q = enqueueWorkoutUpsert(
      q,
      { log_date: "2027-01-06", exercise_key: "pullups", status: "completed", set_values: [2, 2, 2] },
      { baseUpdatedAt: null, nowIso: "2027-01-06T08:00:00Z" }
    );
    q = enqueueWorkoutDelete(q, {
      id: "offline-2027-01-06-pullups",
      log_date: "2027-01-06",
      exercise_key: "pullups"
    });
    assert.equal(q.length, 0);

    // Deleting an existing server row MUST remain queued
    q = enqueueWorkoutDelete(q, {
      id: "srv-uuid-123",
      log_date: "2027-01-06",
      exercise_key: "pullups"
    });
    assert.equal(q.length, 1);
    assert.equal(q[0].type, "delete_workout");
    assert.equal(q[0].payload.id, "srv-uuid-123");
  });

  it("coalesces multiple profile patches into one queued item", () => {
    let q = [];
    q = enqueueProfileUpdate(q, { display_name: "Ben" }, { nowIso: "2027-01-01T09:00:00Z" });
    q = enqueueProfileUpdate(q, { deload_enabled: false }, { nowIso: "2027-01-01T09:05:00Z" });
    assert.equal(q.length, 1);
    assert.deepEqual(q[0].payload, { display_name: "Ben", deload_enabled: false });
  });

  it("overlays pending upserts and hides pending deletes without mutating base logs", () => {
    const baseLogs = [
      { id: "1", log_date: "2027-01-04", exercise_key: "pushups", status: "completed", set_values: [5], total_volume: 5 },
      { id: "2", log_date: "2027-01-05", exercise_key: "dips", status: "completed", set_values: [3, 3, 3], total_volume: 9 }
    ];
    let q = [];
    q = enqueueWorkoutUpsert(
      q,
      { log_date: "2027-01-06", exercise_key: "pushups", status: "completed", set_values: [6] },
      { nowIso: "2027-01-06T12:00:00Z" }
    );
    q = enqueueWorkoutDelete(q, { id: "2", log_date: "2027-01-05", exercise_key: "dips" });

    const merged = applyQueueToLogs(baseLogs, q);
    assert.equal(baseLogs.length, 2); // original unchanged
    assert.equal(merged.length, 2);
    assert.equal(merged[0].log_date, "2027-01-06");
    assert.equal(merged[0]._pendingSync, true);
    assert.equal(merged[0].total_volume, 6);
    assert.equal(merged.some((l) => l.exercise_key === "dips"), false);
  });

  it("reconciles multi-device workout conflicts with timestamp last-write-wins", () => {
    // No server row -> apply local cleanly
    assert.deepEqual(
      reconcileWorkoutConflict({ serverRow: null, queuedItem: { clientUpdatedAt: "2027-01-05T10:00:00Z" } }),
      { action: "apply_local", conflict: false }
    );

    // Server unchanged since base -> apply local cleanly
    assert.deepEqual(
      reconcileWorkoutConflict({
        serverRow: { updated_at: "2027-01-05T09:00:00Z" },
        queuedItem: { baseUpdatedAt: "2027-01-05T09:00:00Z", clientUpdatedAt: "2027-01-05T10:00:00Z" }
      }),
      { action: "apply_local", conflict: false }
    );

    // Another device saved a newer edit -> keep server
    assert.deepEqual(
      reconcileWorkoutConflict({
        serverRow: { updated_at: "2027-01-05T11:00:00Z" },
        queuedItem: { baseUpdatedAt: "2027-01-05T09:00:00Z", clientUpdatedAt: "2027-01-05T10:00:00Z" }
      }),
      { action: "keep_server", conflict: true, winner: "server" }
    );

    // Offline edit is newer than server edit -> apply local
    assert.deepEqual(
      reconcileWorkoutConflict({
        serverRow: { updated_at: "2027-01-05T09:30:00Z" },
        queuedItem: { baseUpdatedAt: "2027-01-05T09:00:00Z", clientUpdatedAt: "2027-01-05T10:00:00Z" }
      }),
      { action: "apply_local", conflict: true, winner: "local" }
    );
  });

  it("persists and restores per-user offline data with injectable storage", () => {
    const storage = makeMemoryStorage();
    const data = loadOfflineData("user-1", storage);
    data.snapshot.profile = { display_name: "Benaiah" };
    saveOfflineData("user-1", data, storage);

    const loaded = loadOfflineData("user-1", storage);
    assert.equal(loaded.snapshot.profile.display_name, "Benaiah");
    assert.ok(loaded.savedAt);
    assert.equal(loadOfflineData("user-2", storage).snapshot.profile, null);
  });
});
