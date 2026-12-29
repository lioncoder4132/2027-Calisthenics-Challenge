// Offline-resilient wrapper around supabaseAdapter.
// Caches read snapshots per user, queues offline mutations with deduplication,
// and syncs cleanly with timestamp conflict detection when back online.

import {
  applyQueueToLogs,
  clearOfflineData,
  emptyOfflineData,
  enqueueProfileUpdate,
  enqueueWorkoutDelete,
  enqueueWorkoutUpsert,
  getLastUserId,
  loadOfflineData,
  reconcileWorkoutConflict,
  saveOfflineData,
  setLastUserId,
  workoutDedupKey
} from "./offlineQueue.js";

function isBrowserOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export function isNetworkError(err) {
  if (!isBrowserOnline()) return true;
  if (!err) return false;
  const msg = String(err.message || err || "").toLowerCase();
  return (
    err.name === "TypeError" && msg.includes("fetch") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("network request failed") ||
    msg.includes("offline")
  );
}

export function createOfflineWrapper(initialAdapter, { createAdapterFn = null } = {}) {
  let adapter = initialAdapter || null;
  let currentUserId = getLastUserId();
  let store = currentUserId ? loadOfflineData(currentUserId) : emptyOfflineData();
  let syncInFlight = null;

  function ensureStoreForUser(userId) {
    if (!userId) return;
    if (currentUserId !== userId) {
      currentUserId = userId;
      setLastUserId(userId);
      store = loadOfflineData(userId);
    }
  }

  function persist() {
    if (currentUserId) saveOfflineData(currentUserId, store);
  }

  async function ensureLiveAdapter() {
    if (adapter) return adapter;
    if (typeof createAdapterFn === "function" && isBrowserOnline()) {
      adapter = await createAdapterFn();
      return adapter;
    }
    return null;
  }

  function getCachedProfileWithPending() {
    const base = store.snapshot.profile;
    if (!base) return null;
    const pending = store.queue.find((q) => q.key === "profile");
    return pending ? { ...base, ...pending.payload } : { ...base };
  }

  async function readWithCache(snapshotKey, remoteFn, fallbackValue) {
    const live = await ensureLiveAdapter().catch(() => null);
    if (live && isBrowserOnline()) {
      try {
        const result = await remoteFn(live);
        store.snapshot[snapshotKey] = result;
        persist();
        return result;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
      }
    }
    const cached = store.snapshot[snapshotKey];
    return cached !== undefined && cached !== null ? cached : fallbackValue;
  }

  return {
    mode: "supabase",

    getPendingSyncCount() {
      return store.queue.length;
    },

    getPendingWorkoutKeys() {
      return store.queue
        .filter((q) => q.type === "upsert_workout" || q.type === "delete_workout")
        .map((q) => q.key);
    },

    async getSession() {
      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline()) {
        try {
          const session = await live.getSession();
          if (session?.user?.id) {
            ensureStoreForUser(session.user.id);
          }
          return session;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }

      const lastId = currentUserId || getLastUserId();
      if (lastId) {
        ensureStoreForUser(lastId);
        if (store.snapshot.profile) {
          return {
            user: { id: lastId, email: store.snapshot.profile.email || "" },
            isRecovery: false,
            offlineFallback: true
          };
        }
      }
      return { user: null, isRecovery: false, offlineFallback: true };
    },

    onAuthStateChange(callback) {
      if (adapter && typeof adapter.onAuthStateChange === "function") {
        return adapter.onAuthStateChange(callback);
      }
      return () => {};
    },

    async checkInviteCode(code) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to verify an invite code.");
      return live.checkInviteCode(code);
    },

    async signIn(email, password) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to sign in.");
      const res = await live.signIn(email, password);
      if (res?.user?.id) ensureStoreForUser(res.user.id);
      return res;
    },

    async signUpWithInvite(payload) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to create your account.");
      const res = await live.signUpWithInvite(payload);
      if (res?.user?.id) ensureStoreForUser(res.user.id);
      return res;
    },

    async sendPasswordReset(email) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to reset your password.");
      return live.sendPasswordReset(email);
    },

    async updatePassword(newPassword) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to update your password.");
      return live.updatePassword(newPassword);
    },

    async signOut() {
      const prevUserId = currentUserId;
      currentUserId = null;
      store = emptyOfflineData();
      setLastUserId(null);
      if (prevUserId) clearOfflineData(prevUserId);
      const live = await ensureLiveAdapter().catch(() => null);
      if (live) return live.signOut();
      return { ok: true };
    },

    async getGroupMembership() {
      return readWithCache("group", (live) => live.getGroupMembership(), null);
    },

    async joinGroupWithInvite(code, displayName) {
      const live = await ensureLiveAdapter();
      if (!live) throw new Error("You are offline. Connect to join the group.");
      return live.joinGroupWithInvite(code, displayName);
    },

    async getProfile() {
      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline()) {
        try {
          const prof = await live.getProfile();
          if (prof?.id) ensureStoreForUser(prof.id);
          store.snapshot.profile = prof;
          persist();
          return getCachedProfileWithPending();
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }
      return getCachedProfileWithPending();
    },

    async updateProfile(patch) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline() && !store.queue.some((q) => q.key === "profile")) {
        try {
          const updated = await live.updateProfile(patch);
          store.snapshot.profile = updated;
          persist();
          return updated;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }
      store.queue = enqueueProfileUpdate(store.queue, patch);
      if (store.snapshot.profile) {
        store.snapshot.profile = { ...store.snapshot.profile, ...patch };
      }
      persist();
      return { ...(store.snapshot.profile || patch), _queuedOffline: true };
    },

    async getTargets() {
      return readWithCache("targets", (live) => live.getTargets(), []);
    },

    async saveTargetsBatch(targetUpdates, options) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Target changes require an internet connection.");
      }
      const saved = await live.saveTargetsBatch(targetUpdates, options);
      store.snapshot.targets = saved;
      persist();
      return saved;
    },

    async getTargetHistory() {
      return readWithCache("targetHistory", (live) => live.getTargetHistory(), []);
    },

    async getWorkoutLogs(filters = {}) {
      const hasRange = Boolean(filters.fromDate || filters.toDate);
      let baseLogs = store.snapshot.logs || [];

      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline()) {
        try {
          const remote = await live.getWorkoutLogs(filters);
          if (!hasRange) {
            store.snapshot.logs = remote;
            persist();
          }
          baseLogs = remote;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }

      const merged = applyQueueToLogs(baseLogs, store.queue);
      if (!hasRange) return merged;
      return merged.filter((l) => {
        if (filters.fromDate && l.log_date < filters.fromDate) return false;
        if (filters.toDate && l.log_date > filters.toDate) return false;
        return true;
      });
    },

    async upsertWorkoutLog(entry) {
      const key = workoutDedupKey(entry.log_date, entry.exercise_key);
      const existingCached = (store.snapshot.logs || []).find(
        (l) => l.log_date === entry.log_date && l.exercise_key === entry.exercise_key
      );
      const hasPriorQueueForKey = store.queue.some((q) => q.key === key);

      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline() && !hasPriorQueueForKey) {
        try {
          const saved = await live.upsertWorkoutLog(entry);
          const nextLogs = (store.snapshot.logs || []).filter(
            (l) => !(l.log_date === saved.log_date && l.exercise_key === saved.exercise_key)
          );
          nextLogs.push(saved);
          store.snapshot.logs = nextLogs;
          persist();
          return saved;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }

      store.queue = enqueueWorkoutUpsert(store.queue, entry, {
        baseUpdatedAt: existingCached?.updated_at || null
      });
      persist();
      const setValues = Array.isArray(entry.set_values)
        ? entry.set_values.map((n) => Math.max(0, Math.round(Number(n) || 0)))
        : [];
      return {
        ...entry,
        id: existingCached?.id || `offline-${entry.log_date}-${entry.exercise_key}`,
        set_values: setValues,
        total_volume: setValues.reduce((sum, v) => sum + v, 0),
        _pendingSync: true,
        _queuedOffline: true
      };
    },

    async deleteWorkoutLog(logId, meta = {}) {
      let logDate = meta.log_date;
      let exKey = meta.exercise_key;
      if (!logDate || !exKey) {
        const found = (store.snapshot.logs || []).find((l) => l.id === logId);
        if (found) {
          logDate = found.log_date;
          exKey = found.exercise_key;
        }
      }
      const isLocalOnly = String(logId || "").startsWith("offline-");
      const live = await ensureLiveAdapter().catch(() => null);

      if (live && isBrowserOnline() && !isLocalOnly) {
        try {
          await live.deleteWorkoutLog(logId);
          store.snapshot.logs = (store.snapshot.logs || []).filter((l) => l.id !== logId);
          if (logDate && exKey) {
            const key = workoutDedupKey(logDate, exKey);
            store.queue = store.queue.filter((q) => q.key !== key);
          }
          persist();
          return { ok: true };
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }

      if (logDate && exKey) {
        store.queue = enqueueWorkoutDelete(store.queue, {
          id: logId,
          log_date: logDate,
          exercise_key: exKey
        });
        persist();
      }
      return { ok: true, _queuedOffline: true };
    },

    async syncPendingQueue() {
      if (syncInFlight) return syncInFlight;
      syncInFlight = (async () => {
        if (!isBrowserOnline() || store.queue.length === 0) {
          return { synced: 0, conflicts: [], remaining: store.queue.length };
        }
        const live = await ensureLiveAdapter().catch(() => null);
        if (!live) {
          return { synced: 0, conflicts: [], remaining: store.queue.length };
        }

        let synced = 0;
        const conflicts = [];
        const remaining = [];
        let stoppedForNetwork = false;

        for (let i = 0; i < store.queue.length; i++) {
          const item = store.queue[i];
          if (stoppedForNetwork) {
            remaining.push(item);
            continue;
          }
          try {
            if (item.type === "upsert_workout") {
              const serverRow = await live.getWorkoutLogByDateAndExercise(
                item.payload.log_date,
                item.payload.exercise_key
              );
              const decision = reconcileWorkoutConflict({ serverRow, queuedItem: item });
              if (decision.conflict) {
                conflicts.push({
                  key: item.key,
                  log_date: item.payload.log_date,
                  exercise_key: item.payload.exercise_key,
                  winner: decision.winner
                });
              }
              if (decision.action === "apply_local") {
                await live.upsertWorkoutLog(item.payload);
              }
              synced += 1;
            } else if (item.type === "delete_workout") {
              if (item.payload?.id && !String(item.payload.id).startsWith("offline-")) {
                await live.deleteWorkoutLog(item.payload.id);
              }
              synced += 1;
            } else if (item.type === "update_profile") {
              await live.updateProfile(item.payload);
              synced += 1;
            }
          } catch (err) {
            if (isNetworkError(err)) {
              stoppedForNetwork = true;
              remaining.push(item);
            } else {
              // Non-network server error: drop only if unrecoverable, otherwise keep & log
              console.warn("Offline sync error for item", item.key, err);
              remaining.push(item);
            }
          }
        }

        store.queue = remaining;
        persist();
        return { synced, conflicts, remaining: remaining.length };
      })().finally(() => {
        syncInFlight = null;
      });

      return syncInFlight;
    },

    async getPendingSuggestions() {
      return readWithCache("suggestions", (live) => live.getPendingSuggestions(), []);
    },

    async savePendingSuggestions(newSuggestions) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) return store.snapshot.suggestions || [];
      const saved = await live.savePendingSuggestions(newSuggestions);
      store.snapshot.suggestions = saved;
      persist();
      return saved;
    },

    async resolveSuggestion(suggestionId, decision, effectiveDate) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Resolving progression suggestions requires an internet connection.");
      }
      return live.resolveSuggestion(suggestionId, decision, effectiveDate);
    },

    async getGroupLeaderboard(asOfDate) {
      return readWithCache("leaderboard", (live) => live.getGroupLeaderboard(asOfDate), []);
    },

    async getGroupSummary(asOfDate) {
      return readWithCache("groupSummary", (live) => live.getGroupSummary(asOfDate), null);
    },

    async getAchievements() {
      return readWithCache("achievements", (live) => live.getAchievements(), []);
    },

    async syncAchievements(keys) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        return { achievements: store.snapshot.achievements || [], newlyUnlocked: [] };
      }
      try {
        const res = await live.syncAchievements(keys);
        store.snapshot.achievements = res.achievements;
        persist();
        return res;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        return { achievements: store.snapshot.achievements || [], newlyUnlocked: [] };
      }
    },

    async listInviteCodes() {
      return readWithCache("inviteCodes", (live) => live.listInviteCodes(), []);
    },

    async createInviteCode(payload) {
      const live = await ensureLiveAdapter();
      if (!live || !isBrowserOnline()) {
        throw new Error("Creating invite codes requires an internet connection.");
      }
      return live.createInviteCode(payload);
    },

    async toggleInviteCode(codeId, isActive) {
      const live = await ensureLiveAdapter();
      if (!live || !isBrowserOnline()) {
        throw new Error("Updating invite codes requires an internet connection.");
      }
      return live.toggleInviteCode(codeId, isActive);
    },

    // -------------------------------------------------------------------------
    // Group Chat (offline read cache; mutations require connection)
    // -------------------------------------------------------------------------
    async getGroupMembers() {
      return readWithCache("chatMembers", (live) => live.getGroupMembers(), []);
    },

    async getChatMessages(opts = {}) {
      const isInitialPage = !opts.before;
      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline()) {
        try {
          const res = await live.getChatMessages(opts);
          if (isInitialPage) {
            store.snapshot.chatMessages = res.messages;
            store.snapshot.chatReplyTargets = res.replyTargets || [];
            store.snapshot.chatReactions = res.reactions;
            store.snapshot.chatPinned = res.pinnedMessages;
            store.snapshot.chatHasMore = res.hasMore;
            persist();
          }
          return res;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }
      if (!isInitialPage) {
        throw new Error("Reconnect to load earlier messages.");
      }
      return {
        messages: store.snapshot.chatMessages || [],
        replyTargets: store.snapshot.chatReplyTargets || [],
        reactions: store.snapshot.chatReactions || [],
        pinnedMessages: store.snapshot.chatPinned || [],
        hasMore: Boolean(store.snapshot.chatHasMore)
      };
    },

    async getChatReadState() {
      return readWithCache("chatReadState", (live) => live.getChatReadState(), { last_read_at: null });
    },

    async markChatRead(timestampIso) {
      store.snapshot.chatReadState = { last_read_at: timestampIso };
      persist();
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        return { last_read_at: timestampIso };
      }
      try {
        const res = await live.markChatRead(timestampIso);
        store.snapshot.chatReadState = res;
        persist();
        return res;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        return { last_read_at: timestampIso };
      }
    },

    async sendChatMessage(payload) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to interact in chat.");
      }
      return live.sendChatMessage(payload);
    },

    async editChatMessage(messageId, payload) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to interact in chat.");
      }
      return live.editChatMessage(messageId, payload);
    },

    async deleteChatMessage(messageId, attachmentPath = null) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to interact in chat.");
      }
      return live.deleteChatMessage(messageId, attachmentPath);
    },

    async togglePinChatMessage(messageId, isPinned) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to interact in chat.");
      }
      return live.togglePinChatMessage(messageId, isPinned);
    },

    async toggleChatReaction(messageId, emoji, currentlyReacted) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to interact in chat.");
      }
      return live.toggleChatReaction(messageId, emoji, currentlyReacted);
    },

    async getChatAttachmentUrl(attachmentPath) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) return null;
      return live.getChatAttachmentUrl(attachmentPath);
    },

    subscribeToChat(callbacks) {
      if (adapter && typeof adapter.subscribeToChat === "function") {
        return adapter.subscribeToChat(callbacks);
      }
      return () => {};
    },

    async getPushVapidPublicKey() {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Connect to the internet to enable notifications.");
      }
      return live.getPushVapidPublicKey();
    },

    async savePushSubscription(sub) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) return { ok: false };
      return live.savePushSubscription(sub);
    },

    async deletePushSubscription(endpoint) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) return { ok: false };
      return live.deletePushSubscription(endpoint);
    },

    async sendTestReminder() {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Reconnect to the internet to send a test notification.");
      }
      return live.sendTestReminder();
    },

    // -------------------------------------------------------------------------
    // Custom Exercises & Member Progress (offline read cache; mutations online)
    // -------------------------------------------------------------------------
    async getCustomExercises() {
      return readWithCache("customExercises", (live) => live.getCustomExercises(), []);
    },

    async getGroupCustomExercises() {
      return readWithCache("groupCustomExercises", (live) => live.getGroupCustomExercises(), []);
    },

    async createCustomExercise(payload) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Creating custom exercises requires an internet connection.");
      }
      const created = await live.createCustomExercise(payload);
      store.snapshot.customExercises = [...(store.snapshot.customExercises || []), created];
      persist();
      return created;
    },

    async updateCustomExercise(id, patch) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Editing custom exercises requires an internet connection.");
      }
      const updated = await live.updateCustomExercise(id, patch);
      store.snapshot.customExercises = (store.snapshot.customExercises || []).map((c) =>
        c.id === id ? updated : c
      );
      persist();
      return updated;
    },

    async archiveCustomExercise(id, isArchived = true) {
      const live = await ensureLiveAdapter().catch(() => null);
      if (!live || !isBrowserOnline()) {
        throw new Error("Updating custom exercises requires an internet connection.");
      }
      const updated = await live.archiveCustomExercise(id, isArchived);
      store.snapshot.customExercises = (store.snapshot.customExercises || []).map((c) =>
        c.id === id ? updated : c
      );
      persist();
      return updated;
    },

    async getMemberProgress(targetUserId, asOfDate) {
      if (!store.snapshot.memberProgressCache) store.snapshot.memberProgressCache = {};
      const live = await ensureLiveAdapter().catch(() => null);
      if (live && isBrowserOnline()) {
        try {
          const data = await live.getMemberProgress(targetUserId, asOfDate);
          store.snapshot.memberProgressCache[targetUserId] = data;
          persist();
          return data;
        } catch (err) {
          if (!isNetworkError(err)) throw err;
        }
      }
      const cached = store.snapshot.memberProgressCache[targetUserId];
      if (cached) return cached;
      throw new Error("Reconnect to load this member's progress.");
    }
  };
}
