// Full localStorage-backed Demo Mode adapter with realistic group peers.
// Mirrors the exact async API surface of supabaseAdapter.js so every v1.0 feature
// works immediately before Supabase credentials are connected.

import {
  DEFAULT_GROUP_SLUG,
  DEFAULT_STRENGTH_DAYS,
  EXERCISE_KEYS,
  EXERCISES
} from "../domain/constants.js";
import { toLocalDateString, isPracticeDate } from "../domain/dates.js";
import { applyProgressionDecision } from "../domain/progression.js";
import { computeUserStats } from "../domain/stats.js";

const DEMO_STORAGE_KEY = "calisthenics-2027-v1-demo";
const DEMO_USER_ID = "demo-user-0001";
const DEMO_GROUP_ID = "demo-group-2027";

function uid(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
}

function buildDefaultTargets() {
  return EXERCISE_KEYS.map((key) => {
    const meta = EXERCISES[key];
    return {
      id: `target-${key}`,
      user_id: DEMO_USER_ID,
      exercise_key: key,
      starting_value: meta.defaultTarget,
      starting_sets: meta.defaultSets,
      current_value: meta.defaultTarget,
      current_sets: meta.defaultSets,
      max_cap: meta.defaultCap,
      consecutive_success_weeks: 0,
      last_evaluated_week: null,
      updated_at: new Date().toISOString()
    };
  });
}

function buildSeedPeers() {
  return [
    {
      user_id: "peer-alex",
      display_name: "Alex",
      joined_at: "2027-01-01T08:00:00Z",
      consistency_pct: 94.5,
      improvement_pct: 18.2,
      pushup_streak: 14,
      strength_week_streak: 2,
      total_pushups: 148,
      total_pullups: 36,
      total_dips: 54,
      total_plank_seconds: 720,
      completed_strength_sessions: 6,
      badges_count: 3
    },
    {
      user_id: "peer-maya",
      display_name: "Maya",
      joined_at: "2027-01-01T09:15:00Z",
      consistency_pct: 89.2,
      improvement_pct: 22.5,
      pushup_streak: 11,
      strength_week_streak: 2,
      total_pushups: 112,
      total_pullups: 18,
      total_dips: 36,
      total_plank_seconds: 630,
      completed_strength_sessions: 6,
      badges_count: 3
    },
    {
      user_id: "peer-jordan",
      display_name: "Jordan",
      joined_at: "2027-01-02T11:30:00Z",
      consistency_pct: 81.0,
      improvement_pct: 12.5,
      pushup_streak: 6,
      strength_week_streak: 1,
      total_pushups: 96,
      total_pullups: 24,
      total_dips: 42,
      total_plank_seconds: 540,
      completed_strength_sessions: 5,
      badges_count: 2
    },
    {
      user_id: "peer-sam",
      display_name: "Sam",
      joined_at: "2027-01-01T14:00:00Z",
      consistency_pct: 74.0,
      improvement_pct: 8.3,
      pushup_streak: 4,
      strength_week_streak: 1,
      total_pushups: 84,
      total_pullups: 15,
      total_dips: 27,
      total_plank_seconds: 480,
      completed_strength_sessions: 4,
      badges_count: 2
    }
  ];
}

function buildSeedChat() {
  const now = Date.now();
  const min = 60 * 1000;
  const hr = 60 * min;

  const messages = [
    {
      id: "demo-msg-1",
      group_id: DEMO_GROUP_ID,
      user_id: DEMO_USER_ID,
      message_type: "text",
      body: "Welcome to the 2027 crew lounge! Drop your wins, form checks, and daily check-ins here.",
      reply_to_id: null,
      mentioned_user_ids: [],
      attachment_path: null,
      metadata: {},
      system_event_key: null,
      is_pinned: true,
      pinned_at: new Date(now - 26 * hr).toISOString(),
      pinned_by: DEMO_USER_ID,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
      created_at: new Date(now - 26 * hr).toISOString(),
      updated_at: new Date(now - 26 * hr).toISOString()
    },
    {
      id: "demo-msg-2",
      group_id: DEMO_GROUP_ID,
      user_id: "peer-alex",
      message_type: "workout_share",
      body: "Push-ups: completed 25 reps",
      reply_to_id: null,
      mentioned_user_ids: [],
      attachment_path: null,
      metadata: {
        exercise_key: "pushups",
        exercise_label: "Push-ups",
        icon: "↑",
        style: "push",
        log_date: toLocalDateString(),
        status: "completed",
        set_values: [25],
        total_volume: 25,
        unit: "reps",
        is_deload: false,
        is_practice: true
      },
      system_event_key: null,
      is_pinned: false,
      pinned_at: null,
      pinned_by: null,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
      created_at: new Date(now - 5 * hr).toISOString(),
      updated_at: new Date(now - 5 * hr).toISOString()
    },
    {
      id: "demo-msg-3",
      group_id: DEMO_GROUP_ID,
      user_id: "peer-maya",
      message_type: "text",
      body: "Crushing it @Alex! Starting my dips right after work.",
      reply_to_id: "demo-msg-2",
      mentioned_user_ids: ["peer-alex"],
      attachment_path: null,
      metadata: {},
      system_event_key: null,
      is_pinned: false,
      pinned_at: null,
      pinned_by: null,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
      created_at: new Date(now - 4 * hr).toISOString(),
      updated_at: new Date(now - 4 * hr).toISOString()
    },
    {
      id: "demo-msg-4",
      group_id: DEMO_GROUP_ID,
      user_id: "peer-jordan",
      message_type: "system_milestone",
      body: "Jordan unlocked \"First Week Strong\"!",
      reply_to_id: null,
      mentioned_user_ids: [],
      attachment_path: null,
      metadata: {
        kind: "achievement",
        title: "Jordan unlocked First Week Strong",
        icon: "🏅"
      },
      system_event_key: "ach:peer-jordan:first_week_strong",
      is_pinned: false,
      pinned_at: null,
      pinned_by: null,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
      created_at: new Date(now - 2 * hr).toISOString(),
      updated_at: new Date(now - 2 * hr).toISOString()
    },
    {
      id: "demo-msg-5",
      group_id: DEMO_GROUP_ID,
      user_id: "peer-sam",
      message_type: "text",
      body: "Quick tip: slowing down the eccentric on pull-ups made my reps way cleaner this week.",
      reply_to_id: null,
      mentioned_user_ids: [],
      attachment_path: null,
      metadata: {},
      system_event_key: null,
      is_pinned: false,
      pinned_at: null,
      pinned_by: null,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
      created_at: new Date(now - 18 * min).toISOString(),
      updated_at: new Date(now - 18 * min).toISOString()
    }
  ];

  const reactions = [
    { message_id: "demo-msg-2", group_id: DEMO_GROUP_ID, user_id: "peer-maya", emoji: "🔥", created_at: new Date(now - 4.5 * hr).toISOString() },
    { message_id: "demo-msg-2", group_id: DEMO_GROUP_ID, user_id: "peer-jordan", emoji: "🔥", created_at: new Date(now - 4.4 * hr).toISOString() },
    { message_id: "demo-msg-2", group_id: DEMO_GROUP_ID, user_id: "peer-sam", emoji: "💪", created_at: new Date(now - 4.3 * hr).toISOString() },
    { message_id: "demo-msg-3", group_id: DEMO_GROUP_ID, user_id: "peer-alex", emoji: "👏", created_at: new Date(now - 3.8 * hr).toISOString() },
    { message_id: "demo-msg-4", group_id: DEMO_GROUP_ID, user_id: "peer-alex", emoji: "🎉", created_at: new Date(now - 1.9 * hr).toISOString() },
    { message_id: "demo-msg-4", group_id: DEMO_GROUP_ID, user_id: "peer-maya", emoji: "🔥", created_at: new Date(now - 1.8 * hr).toISOString() }
  ];

  return {
    chatMessages: messages,
    chatReactions: reactions,
    chatMedia: {},
    chatReadAt: new Date(now - 75 * min).toISOString()
  };
}

function buildDefaultStore() {
  const today = toLocalDateString();
  const seedChat = buildSeedChat();
  return {
    version: 2,
    group: {
      id: DEMO_GROUP_ID,
      slug: DEFAULT_GROUP_SLUG,
      name: "2027 Calisthenics Challenge",
      start_date: "2027-01-01",
      end_date: "2027-12-31",
      role: "admin",
      joined_at: today
    },
    profile: {
      id: DEMO_USER_ID,
      email: "demo@2027challenge.local",
      display_name: "Benaiah",
      strength_days: [...DEFAULT_STRENGTH_DAYS],
      deload_enabled: true,
      weeks_to_progress: 2,
      chat_push_mode: "mentions",
      daily_reminder_enabled: false,
      daily_reminder_time: "18:00",
      timezone: (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC") || "UTC",
      onboarding_completed: true,
      created_at: new Date().toISOString()
    },
    targets: buildDefaultTargets(),
    targetHistory: [],
    suggestions: [],
    logs: [],
    achievements: [],
    inviteCodes: [
      {
        id: "demo-code-1",
        group_id: DEMO_GROUP_ID,
        code: "CALI-2027-DEMO",
        label: "Friends & Launch Group (Demo)",
        is_active: true,
        max_uses: null,
        uses_count: 4,
        expires_at: null,
        created_at: new Date().toISOString()
      }
    ],
    seedPeers: buildSeedPeers(),
    showDemoPeers: true,
    ...seedChat
  };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.profile && Array.isArray(parsed.targets)) {
        return { ...buildDefaultStore(), ...parsed };
      }
    }
  } catch (err) {
    console.warn("Could not read demo storage, resetting:", err);
  }
  const fresh = buildDefaultStore();
  saveStore(fresh);
  return fresh;
}

function saveStore(store) {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(store));
}

export function createDemoAdapter() {
  let store = loadStore();

  function persist() {
    saveStore(store);
  }

  function isPreLaunchToday() {
    return isPracticeDate(toLocalDateString());
  }

  return {
    mode: "demo",

    async getSession() {
      return {
        user: { id: store.profile.id, email: store.profile.email },
        isRecovery: false
      };
    },

    onAuthStateChange() {
      return () => {};
    },

    async checkInviteCode(code) {
      const normalized = String(code || "").trim().toUpperCase();
      const match = store.inviteCodes.find(
        (c) =>
          c.code === normalized &&
          c.is_active &&
          (c.max_uses == null || c.uses_count < c.max_uses)
      );
      return { valid: Boolean(match), group_name: match ? store.group.name : null };
    },

    async signIn() {
      return { user: { id: store.profile.id, email: store.profile.email } };
    },

    async signUpWithInvite({ displayName, inviteCode }) {
      const check = await this.checkInviteCode(inviteCode);
      if (!check.valid) throw new Error("Invalid or inactive invite code.");
      store.profile.display_name = String(displayName || "Participant").trim().slice(0, 32);
      persist();
      return { user: { id: store.profile.id, email: store.profile.email }, group: store.group };
    },

    async sendPasswordReset() {
      return { ok: true, demo: true };
    },

    async updatePassword() {
      return { ok: true, demo: true };
    },

    async signOut() {
      return { ok: true };
    },

    async getGroupMembership() {
      return store.group;
    },

    async joinGroupWithInvite(code, displayName) {
      const check = await this.checkInviteCode(code);
      if (!check.valid) throw new Error("Invalid or inactive invite code.");
      if (displayName) store.profile.display_name = displayName.trim().slice(0, 32);
      persist();
      return store.group;
    },

    async getProfile() {
      return { ...store.profile };
    },

    async updateProfile(patch) {
      store.profile = { ...store.profile, ...patch, updated_at: new Date().toISOString() };
      persist();
      return { ...store.profile };
    },

    async getTargets() {
      return store.targets.map((t) => ({ ...t }));
    },

    async saveTargetsBatch(targetUpdates, { reason = "manual_edit", effectiveDate = toLocalDateString() } = {}) {
      const nextTargets = [];
      for (const upd of targetUpdates) {
        const idx = store.targets.findIndex((t) => t.exercise_key === upd.exercise_key);
        const existing = idx >= 0 ? store.targets[idx] : null;
        const meta = EXERCISES[upd.exercise_key];

        if (existing) {
          const prevVal = existing.current_value;
          const prevSets = existing.current_sets;
          const updated = {
            ...existing,
            ...upd,
            updated_at: new Date().toISOString()
          };
          store.targets[idx] = updated;
          nextTargets.push({ ...updated });
          if (prevVal !== updated.current_value || prevSets !== updated.current_sets) {
            store.targetHistory.unshift({
              id: uid("hist"),
              user_id: DEMO_USER_ID,
              exercise_key: updated.exercise_key,
              previous_value: prevVal,
              new_value: updated.current_value,
              previous_sets: prevSets,
              new_sets: updated.current_sets,
              reason,
              effective_date: effectiveDate,
              created_at: new Date().toISOString()
            });
          }
        } else {
          const created = {
            id: `target-${upd.exercise_key}`,
            user_id: DEMO_USER_ID,
            exercise_key: upd.exercise_key,
            starting_value: upd.starting_value ?? upd.current_value ?? meta.defaultTarget,
            starting_sets: upd.starting_sets ?? upd.current_sets ?? meta.defaultSets,
            current_value: upd.current_value ?? meta.defaultTarget,
            current_sets: upd.current_sets ?? meta.defaultSets,
            max_cap: upd.max_cap ?? meta.defaultCap,
            consecutive_success_weeks: upd.consecutive_success_weeks ?? 0,
            last_evaluated_week: upd.last_evaluated_week ?? null,
            updated_at: new Date().toISOString()
          };
          store.targets.push(created);
          nextTargets.push({ ...created });
          store.targetHistory.unshift({
            id: uid("hist"),
            user_id: DEMO_USER_ID,
            exercise_key: created.exercise_key,
            previous_value: null,
            new_value: created.current_value,
            previous_sets: null,
            new_sets: created.current_sets,
            reason: "initial",
            effective_date: effectiveDate,
            created_at: new Date().toISOString()
          });
        }
      }
      persist();
      return nextTargets;
    },

    async getTargetHistory() {
      return [...store.targetHistory].sort((a, b) =>
        (b.effective_date || "").localeCompare(a.effective_date || "") ||
        (b.created_at || "").localeCompare(a.created_at || "")
      );
    },

    async getWorkoutLogs({ fromDate = null, toDate = null } = {}) {
      return store.logs
        .filter((l) => {
          if (fromDate && l.log_date < fromDate) return false;
          if (toDate && l.log_date > toDate) return false;
          return true;
        })
        .sort((a, b) => b.log_date.localeCompare(a.log_date));
    },

    async upsertWorkoutLog(entry) {
      const idx = store.logs.findIndex(
        (l) => l.log_date === entry.log_date && l.exercise_key === entry.exercise_key
      );
      const now = new Date().toISOString();
      const setValues = Array.isArray(entry.set_values)
        ? entry.set_values.map((n) => Math.max(0, Math.round(Number(n) || 0)))
        : [];
      const totalVolume = setValues.reduce((sum, v) => sum + v, 0);

      const row = {
        id: idx >= 0 ? store.logs[idx].id : uid("log"),
        user_id: DEMO_USER_ID,
        log_date: entry.log_date,
        exercise_key: entry.exercise_key,
        status: entry.status,
        target_value_at_log: Number(entry.target_value_at_log) || 1,
        target_sets_at_log: Number(entry.target_sets_at_log) || 1,
        set_values: setValues,
        total_volume: totalVolume,
        feel: entry.feel || null,
        is_deload: Boolean(entry.is_deload),
        is_practice: Boolean(entry.is_practice),
        note: entry.note ? String(entry.note).trim().slice(0, 280) : null,
        created_at: idx >= 0 ? store.logs[idx].created_at : now,
        updated_at: now
      };

      if (idx >= 0) {
        store.logs[idx] = row;
      } else {
        store.logs.push(row);
      }
      persist();
      return { ...row };
    },

    async deleteWorkoutLog(logId) {
      store.logs = store.logs.filter((l) => l.id !== logId);
      persist();
      return { ok: true };
    },

    async getPendingSuggestions() {
      return store.suggestions.filter((s) => s.status === "pending").map((s) => ({ ...s }));
    },

    async savePendingSuggestions(newSuggestions) {
      for (const sug of newSuggestions || []) {
        const exists = store.suggestions.some(
          (s) => s.exercise_key === sug.exercise_key && s.week_key === sug.week_key
        );
        if (!exists) {
          store.suggestions.push({
            id: uid("sug"),
            user_id: DEMO_USER_ID,
            ...sug,
            status: "pending",
            created_at: new Date().toISOString(),
            resolved_at: null
          });
        }
      }
      persist();
      return this.getPendingSuggestions();
    },

    async resolveSuggestion(suggestionId, decision, effectiveDate = toLocalDateString()) {
      const sug = store.suggestions.find((s) => s.id === suggestionId);
      if (!sug) throw new Error("Suggestion not found.");
      const targetIdx = store.targets.findIndex((t) => t.exercise_key === sug.exercise_key);
      if (targetIdx < 0) throw new Error("Target not found.");

      const { updatedTarget, historyEntry, suggestionStatus } = applyProgressionDecision(
        store.targets[targetIdx],
        sug,
        decision,
        effectiveDate
      );
      store.targets[targetIdx] = { ...updatedTarget, updated_at: new Date().toISOString() };
      store.targetHistory.unshift({
        id: uid("hist"),
        user_id: DEMO_USER_ID,
        ...historyEntry,
        created_at: new Date().toISOString()
      });
      sug.status = suggestionStatus;
      sug.resolved_at = new Date().toISOString();
      persist();
      return { target: { ...store.targets[targetIdx] }, suggestion: { ...sug } };
    },

    async getGroupLeaderboard(asOfDate = toLocalDateString()) {
      const myStats = computeUserStats({
        targets: store.targets,
        logs: store.logs,
        joinedDate: store.group.joined_at,
        asOfDate
      });

      const meRow = {
        user_id: store.profile.id,
        display_name: store.profile.display_name,
        joined_at: store.group.joined_at,
        consistency_pct: myStats.consistency_pct,
        improvement_pct: myStats.improvement_pct,
        pushup_streak: myStats.pushup_streak,
        strength_week_streak: myStats.strength_week_streak,
        total_pushups: myStats.total_pushups,
        total_pullups: myStats.total_pullups,
        total_dips: myStats.total_dips,
        total_plank_seconds: myStats.total_plank_seconds,
        completed_strength_sessions: myStats.completed_strength_sessions,
        badges_count: store.achievements.length,
        is_demo_peer: false
      };

      const peers = store.showDemoPeers
        ? store.seedPeers.map((p) => ({ ...p, is_demo_peer: true }))
        : [];
      return [meRow, ...peers];
    },

    async getGroupSummary(asOfDate = toLocalDateString()) {
      const rows = await this.getGroupLeaderboard(asOfDate);
      const totals = rows.reduce(
        (acc, r) => {
          acc.total_pushups += Number(r.total_pushups) || 0;
          acc.total_pullups += Number(r.total_pullups) || 0;
          acc.total_dips += Number(r.total_dips) || 0;
          acc.total_plank_seconds += Number(r.total_plank_seconds) || 0;
          acc.completed_strength_sessions += Number(r.completed_strength_sessions) || 0;
          return acc;
        },
        {
          member_count: rows.length,
          total_pushups: 0,
          total_pullups: 0,
          total_dips: 0,
          total_plank_seconds: 0,
          completed_strength_sessions: 0
        }
      );

      return {
        ...totals,
        last_7d_pushups: Math.round(totals.total_pushups * (isPreLaunchToday() ? 0.35 : 0.4)),
        last_30d_pushups: totals.total_pushups,
        last_7d_sessions: Math.round(totals.completed_strength_sessions * 0.45),
        last_30d_sessions: totals.completed_strength_sessions
      };
    },

    async getAchievements() {
      return store.achievements.map((a) => ({ ...a }));
    },

    async syncAchievements(keys) {
      const existing = new Set(store.achievements.map((a) => a.achievement_key));
      const newlyUnlocked = [];
      for (const key of keys || []) {
        if (!existing.has(key)) {
          const item = {
            user_id: DEMO_USER_ID,
            achievement_key: key,
            unlocked_at: new Date().toISOString()
          };
          store.achievements.push(item);
          existing.add(key);
          newlyUnlocked.push(key);
        }
      }
      if (newlyUnlocked.length > 0) persist();
      return { achievements: store.achievements.map((a) => ({ ...a })), newlyUnlocked };
    },

    async listInviteCodes() {
      return store.inviteCodes.map((c) => ({ ...c }));
    },

    async createInviteCode({ code, label = "", max_uses = null, expires_at = null }) {
      const normalized = String(code || "").trim().toUpperCase();
      if (normalized.length < 4) throw new Error("Invite code must be at least 4 characters.");
      if (store.inviteCodes.some((c) => c.code === normalized)) {
        throw new Error("That invite code already exists.");
      }
      const created = {
        id: uid("code"),
        group_id: DEMO_GROUP_ID,
        code: normalized,
        label: label.trim() || null,
        is_active: true,
        max_uses: max_uses ? Number(max_uses) : null,
        uses_count: 0,
        expires_at: expires_at || null,
        created_at: new Date().toISOString()
      };
      store.inviteCodes.unshift(created);
      persist();
      return { ...created };
    },

    async toggleInviteCode(codeId, isActive) {
      const found = store.inviteCodes.find((c) => c.id === codeId);
      if (!found) throw new Error("Invite code not found.");
      found.is_active = Boolean(isActive);
      persist();
      return { ...found };
    },

    // Demo-only helpers so the user can test every UX flow before launch
    async simulateProgressionPrompt() {
      const push = store.targets.find((t) => t.exercise_key === "pushups");
      if (!push) return null;
      const meta = EXERCISES.pushups;
      const nextVal = Math.min(push.max_cap, push.current_value + meta.stepFor(push.current_value));
      if (nextVal <= push.current_value) return null;
      const weekKey = `DEMO-${Date.now().toString().slice(-4)}`;
      await this.savePendingSuggestions([
        {
          exercise_key: "pushups",
          week_key: weekKey,
          current_value: push.current_value,
          suggested_value: nextVal,
          reason: "Simulated 2 consecutive strong weeks so you can preview the prompt."
        }
      ]);
      return this.getPendingSuggestions();
    },

    async resetDemoData() {
      store = buildDefaultStore();
      persist();
      return true;
    },

    // -------------------------------------------------------------------------
    // Group Chat (full localStorage-backed Demo Mode)
    // -------------------------------------------------------------------------
    async getGroupMembers() {
      const me = {
        user_id: store.profile.id,
        display_name: store.profile.display_name,
        role: store.group.role,
        joined_at: store.group.joined_at
      };
      const peers = (store.seedPeers || []).map((p) => ({
        user_id: p.user_id,
        display_name: p.display_name,
        role: "member",
        joined_at: p.joined_at
      }));
      return [me, ...peers].sort((a, b) => a.display_name.localeCompare(b.display_name));
    },

    async getChatMessages({ limit = 60, before = null } = {}) {
      const all = [...(store.chatMessages || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
      const filtered = before ? all.filter((m) => m.created_at < before) : all;
      const start = Math.max(0, filtered.length - limit);
      const page = filtered.slice(start);
      const pageIds = new Set(page.map((m) => m.id));
      const reactions = (store.chatReactions || []).filter((r) => pageIds.has(r.message_id));
      const pinnedMessages = all
        .filter((m) => m.is_pinned && !m.deleted_at)
        .sort((a, b) => (b.pinned_at || "").localeCompare(a.pinned_at || ""));
      return {
        messages: page,
        replyTargets: [],
        reactions,
        pinnedMessages,
        hasMore: start > 0
      };
    },

    async getChatReadState() {
      return { last_read_at: store.chatReadAt || null };
    },

    async markChatRead(timestampIso = new Date().toISOString()) {
      store.chatReadAt = timestampIso;
      persist();
      return { last_read_at: timestampIso };
    },

    async sendChatMessage({
      body = null,
      message_type = "text",
      reply_to_id = null,
      mentioned_user_ids = [],
      attachment_file = null,
      metadata = {},
      system_event_key = null
    }) {
      if (system_event_key && (store.chatMessages || []).some((m) => m.system_event_key === system_event_key)) {
        return null;
      }

      let attachmentPath = null;
      if (attachment_file?.dataUrl) {
        attachmentPath = `demo-media/${uid("img")}.${attachment_file.ext || "jpg"}`;
        if (!store.chatMedia) store.chatMedia = {};
        store.chatMedia[attachmentPath] = attachment_file.dataUrl;
      }

      const now = new Date().toISOString();
      const row = {
        id: uid("msg"),
        group_id: DEMO_GROUP_ID,
        user_id: store.profile.id,
        message_type,
        body: body != null ? String(body).trim().slice(0, 2000) || null : null,
        reply_to_id: reply_to_id || null,
        mentioned_user_ids: Array.isArray(mentioned_user_ids) ? mentioned_user_ids : [],
        attachment_path: attachmentPath,
        metadata: metadata || {},
        system_event_key: system_event_key || null,
        is_pinned: false,
        pinned_at: null,
        pinned_by: null,
        edited_at: null,
        deleted_at: null,
        deleted_by: null,
        created_at: now,
        updated_at: now
      };
      if (!store.chatMessages) store.chatMessages = [];
      store.chatMessages.push(row);
      persist();
      return { ...row };
    },

    async editChatMessage(messageId, { body, mentioned_user_ids = [] }) {
      const msg = (store.chatMessages || []).find((m) => m.id === messageId);
      if (!msg) throw new Error("Message not found.");
      const cleanBody = String(body || "").trim().slice(0, 2000);
      if (!cleanBody) throw new Error("Message cannot be empty.");
      const now = new Date().toISOString();
      msg.body = cleanBody;
      msg.mentioned_user_ids = Array.isArray(mentioned_user_ids) ? mentioned_user_ids : [];
      msg.edited_at = now;
      msg.updated_at = now;
      persist();
      return { ...msg };
    },

    async deleteChatMessage(messageId) {
      const msg = (store.chatMessages || []).find((m) => m.id === messageId);
      if (!msg) throw new Error("Message not found.");
      if (msg.attachment_path && store.chatMedia?.[msg.attachment_path]) {
        delete store.chatMedia[msg.attachment_path];
      }
      const now = new Date().toISOString();
      msg.body = null;
      msg.attachment_path = null;
      msg.mentioned_user_ids = [];
      msg.metadata = {};
      msg.is_pinned = false;
      msg.pinned_at = null;
      msg.pinned_by = null;
      msg.deleted_at = now;
      msg.deleted_by = store.profile.id;
      msg.updated_at = now;
      persist();
      return { ...msg };
    },

    async togglePinChatMessage(messageId, isPinned) {
      const msg = (store.chatMessages || []).find((m) => m.id === messageId);
      if (!msg) throw new Error("Message not found.");
      const now = new Date().toISOString();
      msg.is_pinned = Boolean(isPinned);
      msg.pinned_at = isPinned ? now : null;
      msg.pinned_by = isPinned ? store.profile.id : null;
      msg.updated_at = now;
      persist();
      return { ...msg };
    },

    async toggleChatReaction(messageId, emoji, currentlyReacted) {
      if (!store.chatReactions) store.chatReactions = [];
      if (currentlyReacted) {
        store.chatReactions = store.chatReactions.filter(
          (r) => !(r.message_id === messageId && r.user_id === store.profile.id && r.emoji === emoji)
        );
        persist();
        return { action: "removed", reaction: { message_id: messageId, user_id: store.profile.id, emoji } };
      }
      const reaction = {
        message_id: messageId,
        group_id: DEMO_GROUP_ID,
        user_id: store.profile.id,
        emoji,
        created_at: new Date().toISOString()
      };
      store.chatReactions.push(reaction);
      persist();
      return { action: "added", reaction };
    },

    async getChatAttachmentUrl(attachmentPath) {
      return store.chatMedia?.[attachmentPath] || null;
    },

    subscribeToChat() {
      return () => {};
    },

    async getPushVapidPublicKey() {
      return null;
    },

    async savePushSubscription() {
      return { ok: true, demo: true };
    },

    async deletePushSubscription() {
      return { ok: true, demo: true };
    },

    async sendTestReminder() {
      return { sent: 1, demo: true };
    }
  };
}
