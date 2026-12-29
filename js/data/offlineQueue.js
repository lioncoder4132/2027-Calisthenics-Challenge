// Pure offline storage, deduplicating mutation queue, and conflict resolution.
// Zero browser-only globals required — accepts injectable storage for Node tests.

const OFFLINE_PREFIX = "calisthenics-2027-offline-v1:";
const LAST_USER_KEY = "calisthenics-2027-last-user-v1";

function defaultStorage() {
  return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
}

export function getLastUserId(storage = defaultStorage()) {
  try {
    return storage ? storage.getItem(LAST_USER_KEY) : null;
  } catch {
    return null;
  }
}

export function setLastUserId(userId, storage = defaultStorage()) {
  if (!storage) return;
  try {
    if (userId) storage.setItem(LAST_USER_KEY, String(userId));
    else storage.removeItem(LAST_USER_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function emptyOfflineData() {
  return {
    version: 1,
    savedAt: null,
    snapshot: {
      group: null,
      profile: null,
      targets: [],
      targetHistory: [],
      logs: [],
      suggestions: [],
      customExercises: [],
      groupCustomExercises: [],
      memberProgressCache: {},
      leaderboard: [],
      groupSummary: null,
      achievements: [],
      inviteCodes: []
    },
    queue: []
  };
}

export function loadOfflineData(userId, storage = defaultStorage()) {
  if (!userId || !storage) return emptyOfflineData();
  try {
    const raw = storage.getItem(`${OFFLINE_PREFIX}${userId}`);
    if (!raw) return emptyOfflineData();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyOfflineData();
    const base = emptyOfflineData();
    return {
      ...base,
      ...parsed,
      snapshot: {
        ...base.snapshot,
        ...(parsed.snapshot || {})
      },
      queue: Array.isArray(parsed.queue) ? parsed.queue : []
    };
  } catch {
    return emptyOfflineData();
  }
}

export function saveOfflineData(userId, data, storage = defaultStorage()) {
  if (!userId || !storage) return;
  try {
    const payload = {
      ...data,
      version: 1,
      savedAt: new Date().toISOString()
    };
    storage.setItem(`${OFFLINE_PREFIX}${userId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineData(userId, storage = defaultStorage()) {
  if (!userId || !storage) return;
  try {
    storage.removeItem(`${OFFLINE_PREFIX}${userId}`);
  } catch {
    // Ignore
  }
}

export function workoutDedupKey(logDate, exerciseKey) {
  return `workout:${logDate}:${exerciseKey}`;
}

/**
 * Enqueues or coalesces a workout upsert by natural key (log_date, exercise_key).
 * Preserves the original baseUpdatedAt when replacing an existing queued item so
 * multi-device conflict detection remains accurate across repeated offline edits.
 */
export function enqueueWorkoutUpsert(queue, entry, { baseUpdatedAt = null, nowIso = new Date().toISOString() } = {}) {
  const key = workoutDedupKey(entry.log_date, entry.exercise_key);
  const next = Array.isArray(queue) ? queue.map((item) => ({ ...item })) : [];
  const idx = next.findIndex((item) => item.key === key);

  const preservedBase = idx >= 0 ? (next[idx].baseUpdatedAt ?? baseUpdatedAt ?? null) : (baseUpdatedAt ?? null);
  const queuedItem = {
    key,
    type: "upsert_workout",
    payload: { ...entry },
    baseUpdatedAt: preservedBase,
    clientUpdatedAt: nowIso
  };

  if (idx >= 0) {
    next[idx] = queuedItem;
  } else {
    next.push(queuedItem);
  }
  return next;
}

/**
 * Enqueues a workout deletion by natural key (log_date, exercise_key).
 * If deleting a row that was created purely offline (no server row), removes the
 * queued upsert completely (net no-op).
 */
export function enqueueWorkoutDelete(
  queue,
  { id, log_date, exercise_key },
  { nowIso = new Date().toISOString() } = {}
) {
  const key = workoutDedupKey(log_date, exercise_key);
  const next = Array.isArray(queue) ? queue.map((item) => ({ ...item })) : [];
  const idx = next.findIndex((item) => item.key === key);
  const isOfflineOnly = !id || String(id).startsWith("offline-");

  if (idx >= 0 && next[idx].type === "upsert_workout" && isOfflineOnly && !next[idx].baseUpdatedAt) {
    next.splice(idx, 1);
    return next;
  }

  if (isOfflineOnly) {
    if (idx >= 0) next.splice(idx, 1);
    return next;
  }

  const deleteItem = {
    key,
    type: "delete_workout",
    payload: { id, log_date, exercise_key },
    baseUpdatedAt: idx >= 0 ? (next[idx].baseUpdatedAt ?? null) : null,
    clientUpdatedAt: nowIso
  };

  if (idx >= 0) {
    next[idx] = deleteItem;
  } else {
    next.push(deleteItem);
  }
  return next;
}

/**
 * Coalesces profile updates into a single queued patch object.
 */
export function enqueueProfileUpdate(queue, patch, { nowIso = new Date().toISOString() } = {}) {
  const next = Array.isArray(queue) ? queue.map((item) => ({ ...item })) : [];
  const idx = next.findIndex((item) => item.key === "profile");
  const merged = idx >= 0 ? { ...next[idx].payload, ...patch } : { ...patch };

  const item = {
    key: "profile",
    type: "update_profile",
    payload: merged,
    clientUpdatedAt: nowIso
  };

  if (idx >= 0) {
    next[idx] = item;
  } else {
    next.push(item);
  }
  return next;
}

/**
 * Overlays queued offline workout mutations onto a cached/server logs array
 * without mutating baseLogs. Sorted newest log_date first.
 */
export function applyQueueToLogs(baseLogs, queue) {
  const map = new Map();
  for (const log of baseLogs || []) {
    map.set(workoutDedupKey(log.log_date, log.exercise_key), { ...log });
  }

  for (const item of queue || []) {
    if (item.type === "delete_workout") {
      map.delete(item.key);
    } else if (item.type === "upsert_workout") {
      const p = item.payload;
      const setValues = Array.isArray(p.set_values)
        ? p.set_values.map((n) => Math.max(0, Math.round(Number(n) || 0)))
        : [];
      const existing = map.get(item.key);
      map.set(item.key, {
        ...(existing || {}),
        ...p,
        id: existing?.id || p.id || `offline-${p.log_date}-${p.exercise_key}`,
        set_values: setValues,
        total_volume: setValues.reduce((sum, v) => sum + v, 0),
        updated_at: item.clientUpdatedAt,
        _pendingSync: true
      });
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    String(b.log_date || "").localeCompare(String(a.log_date || ""))
  );
}

/**
 * Resolves potential multi-device conflicts between a server row and a queued offline edit.
 * Last-write-wins using timestamps when concurrent edits occurred on different devices.
 */
export function reconcileWorkoutConflict({ serverRow, queuedItem }) {
  if (!serverRow) {
    return { action: "apply_local", conflict: false };
  }

  const serverTime = Date.parse(serverRow.updated_at || "");
  const clientTime = Date.parse(queuedItem?.clientUpdatedAt || "");
  const hasBase = Boolean(queuedItem?.baseUpdatedAt);
  const serverChangedSinceBase =
    hasBase &&
    Boolean(serverRow.updated_at) &&
    serverRow.updated_at !== queuedItem.baseUpdatedAt;

  // Concurrent edit on another device OR new offline row colliding with an existing server row
  if (serverChangedSinceBase || !hasBase) {
    if (Number.isFinite(serverTime) && Number.isFinite(clientTime) && serverTime > clientTime) {
      return { action: "keep_server", conflict: true, winner: "server" };
    }
    return { action: "apply_local", conflict: true, winner: "local" };
  }

  return { action: "apply_local", conflict: false };
}
