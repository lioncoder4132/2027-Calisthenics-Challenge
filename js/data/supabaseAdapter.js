// Live Supabase adapter (loaded only when SUPABASE_URL & SUPABASE_PUBLISHABLE_KEY are set).
// Uses pinned @supabase/supabase-js ESM CDN with zero build step.

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../config.js";
import { toLocalDateString } from "../domain/dates.js";
import {
  getExerciseMeta,
  isCustomExerciseKey,
  makeCustomExerciseKey,
  MAX_CUSTOM_EXERCISES
} from "../domain/exercises.js";
import { applyProgressionDecision } from "../domain/progression.js";

const SUPABASE_ESM_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/+esm";

export async function createSupabaseAdapter() {
  const { createClient } = await import(SUPABASE_ESM_URL);
  const client = createClient(SUPABASE_URL.trim(), SUPABASE_PUBLISHABLE_KEY.trim(), {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  let cachedUser = null;
  let cachedGroup = null;

  async function requireUser() {
    if (cachedUser) return cachedUser;
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user) throw new Error("Please sign in to continue.");
    cachedUser = data.user;
    return cachedUser;
  }

  function getRedirectUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  return {
    mode: "supabase",

    async getSession() {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      cachedUser = data?.session?.user || null;
      const hash = window.location.hash || "";
      const isRecovery = hash.includes("type=recovery");
      return {
        user: cachedUser,
        isRecovery
      };
    },

    onAuthStateChange(callback) {
      const { data } = client.auth.onAuthStateChange((event, session) => {
        cachedUser = session?.user || null;
        if (!cachedUser) cachedGroup = null;
        callback(event, session);
      });
      return () => data.subscription.unsubscribe();
    },

    async checkInviteCode(code) {
      const { data, error } = await client.rpc("check_invite_code", {
        p_code: String(code || "").trim().toUpperCase()
      });
      if (error) throw error;
      return data || { valid: false, group_name: null };
    },

    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({
        email: String(email || "").trim(),
        password
      });
      if (error) throw error;
      cachedUser = data.user;
      cachedGroup = null;
      return { user: data.user };
    },

    async signUpWithInvite({ email, password, displayName, inviteCode }) {
      const normalizedCode = String(inviteCode || "").trim().toUpperCase();
      const cleanName = String(displayName || "").trim().slice(0, 32);

      // 1. Validate invite code before creating auth user
      const check = await this.checkInviteCode(normalizedCode);
      if (!check?.valid) {
        throw new Error("Invalid, expired, or inactive invite code.");
      }

      // 2. Register user (store pending invite/name only for UX; server RPC enforces access)
      const { data, error } = await client.auth.signUp({
        email: String(email || "").trim(),
        password,
        options: {
          emailRedirectTo: getRedirectUrl(),
          data: {
            display_name: cleanName
          }
        }
      });
      if (error) throw error;
      cachedUser = data.user;

      // 3. If email confirmation is disabled, session exists immediately -> redeem invite now
      if (data.session) {
        const { data: joined, error: joinErr } = await client.rpc("join_group_with_invite", {
          p_code: normalizedCode,
          p_display_name: cleanName
        });
        if (joinErr) throw joinErr;
        cachedGroup = {
          id: joined.group_id,
          name: joined.group_name,
          role: joined.role,
          joined_at: toLocalDateString()
        };
        return { user: data.user, group: cachedGroup, needsEmailConfirmation: false };
      }

      // If email confirmation IS enabled, caller should instruct user to confirm email then enter code on first login
      return { user: data.user, group: null, needsEmailConfirmation: true };
    },

    async sendPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(
        String(email || "").trim(),
        { redirectTo: getRedirectUrl() }
      );
      if (error) throw error;
      return { ok: true };
    },

    async updatePassword(newPassword) {
      const { error } = await client.auth.updateUser({ password: newPassword });
      if (error) throw error;
      return { ok: true };
    },

    async signOut() {
      const { error } = await client.auth.signOut();
      cachedUser = null;
      cachedGroup = null;
      if (error) throw error;
      return { ok: true };
    },

    async getGroupMembership() {
      const user = await requireUser();
      const { data, error } = await client
        .from("group_members")
        .select("group_id, role, joined_at, groups(id, slug, name, start_date, end_date)")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        cachedGroup = null;
        return null;
      }
      cachedGroup = {
        id: data.groups.id,
        slug: data.groups.slug,
        name: data.groups.name,
        start_date: data.groups.start_date,
        end_date: data.groups.end_date,
        role: data.role,
        joined_at: String(data.joined_at || "").slice(0, 10) || toLocalDateString()
      };
      return cachedGroup;
    },

    async joinGroupWithInvite(code, displayName) {
      await requireUser();
      const { data, error } = await client.rpc("join_group_with_invite", {
        p_code: String(code || "").trim().toUpperCase(),
        p_display_name: String(displayName || "").trim().slice(0, 32)
      });
      if (error) throw error;
      cachedGroup = null;
      return this.getGroupMembership();
    },

    async getProfile() {
      const user = await requireUser();
      const { data, error } = await client
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { ...data, email: user.email };
    },

    async updateProfile(patch) {
      const user = await requireUser();
      const allowed = {};
      if (patch.display_name !== undefined) allowed.display_name = patch.display_name;
      if (patch.strength_days !== undefined) allowed.strength_days = patch.strength_days;
      if (patch.deload_enabled !== undefined) allowed.deload_enabled = patch.deload_enabled;
      if (patch.weeks_to_progress !== undefined) allowed.weeks_to_progress = patch.weeks_to_progress;
      if (patch.onboarding_completed !== undefined) allowed.onboarding_completed = patch.onboarding_completed;
      if (patch.chat_push_mode !== undefined) allowed.chat_push_mode = patch.chat_push_mode;
      if (patch.daily_reminder_enabled !== undefined) allowed.daily_reminder_enabled = Boolean(patch.daily_reminder_enabled);
      if (patch.daily_reminder_time !== undefined) allowed.daily_reminder_time = patch.daily_reminder_time;
      if (patch.timezone !== undefined) allowed.timezone = patch.timezone;

      const { data, error } = await client
        .from("profiles")
        .update(allowed)
        .eq("id", user.id)
        .select("*")
        .single();
      if (error) throw error;
      return { ...data, email: user.email };
    },

    async getTargets() {
      const user = await requireUser();
      const { data, error } = await client
        .from("user_targets")
        .select("*")
        .eq("user_id", user.id);
      if (error) throw error;
      return data || [];
    },

    async saveTargetsBatch(targetUpdates, { reason = "manual_edit", effectiveDate = toLocalDateString() } = {}) {
      const user = await requireUser();
      const hasCustom = targetUpdates.some((u) => isCustomExerciseKey(u.exercise_key));
      const [existingRows, customRows] = await Promise.all([
        this.getTargets(),
        hasCustom ? this.getCustomExercises() : Promise.resolve([])
      ]);
      const existingMap = new Map(existingRows.map((r) => [r.exercise_key, r]));

      const upsertRows = targetUpdates.map((upd) => {
        const prev = existingMap.get(upd.exercise_key);
        const meta = getExerciseMeta(upd.exercise_key, customRows);
        return {
          user_id: user.id,
          exercise_key: upd.exercise_key,
          starting_value: upd.starting_value ?? prev?.starting_value ?? upd.current_value ?? meta.defaultTarget,
          starting_sets: upd.starting_sets ?? prev?.starting_sets ?? upd.current_sets ?? meta.defaultSets,
          current_value: upd.current_value ?? prev?.current_value ?? meta.defaultTarget,
          current_sets: upd.current_sets ?? prev?.current_sets ?? meta.defaultSets,
          max_cap: upd.max_cap ?? prev?.max_cap ?? meta.defaultCap,
          consecutive_success_weeks: upd.consecutive_success_weeks ?? prev?.consecutive_success_weeks ?? 0,
          last_evaluated_week: upd.last_evaluated_week !== undefined ? upd.last_evaluated_week : (prev?.last_evaluated_week ?? null)
        };
      });

      const { data, error } = await client
        .from("user_targets")
        .upsert(upsertRows, { onConflict: "user_id,exercise_key" })
        .select("*");
      if (error) throw error;

      // Append target_history audit entries when values/sets change or are initialized
      const historyRows = [];
      for (const row of data || []) {
        const prev = existingMap.get(row.exercise_key);
        if (!prev) {
          historyRows.push({
            user_id: user.id,
            exercise_key: row.exercise_key,
            previous_value: null,
            new_value: row.current_value,
            previous_sets: null,
            new_sets: row.current_sets,
            reason: "initial",
            effective_date: effectiveDate
          });
        } else if (prev.current_value !== row.current_value || prev.current_sets !== row.current_sets) {
          historyRows.push({
            user_id: user.id,
            exercise_key: row.exercise_key,
            previous_value: prev.current_value,
            new_value: row.current_value,
            previous_sets: prev.current_sets,
            new_sets: row.current_sets,
            reason,
            effective_date: effectiveDate
          });
        }
      }
      if (historyRows.length > 0) {
        await client.from("target_history").insert(historyRows);
      }

      return data || [];
    },

    async getTargetHistory() {
      const user = await requireUser();
      const { data, error } = await client
        .from("target_history")
        .select("*")
        .eq("user_id", user.id)
        .order("effective_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data || [];
    },

    async getWorkoutLogs({ fromDate = null, toDate = null } = {}) {
      const user = await requireUser();
      let query = client
        .from("workout_logs")
        .select("*")
        .eq("user_id", user.id)
        .order("log_date", { ascending: false });
      if (fromDate) query = query.gte("log_date", fromDate);
      if (toDate) query = query.lte("log_date", toDate);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async getWorkoutLogByDateAndExercise(logDate, exerciseKey) {
      const user = await requireUser();
      const { data, error } = await client
        .from("workout_logs")
        .select("*")
        .eq("user_id", user.id)
        .eq("log_date", logDate)
        .eq("exercise_key", exerciseKey)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertWorkoutLog(entry) {
      const user = await requireUser();
      const setValues = Array.isArray(entry.set_values)
        ? entry.set_values.map((n) => Math.max(0, Math.round(Number(n) || 0)))
        : [];
      const payload = {
        user_id: user.id,
        log_date: entry.log_date,
        exercise_key: entry.exercise_key,
        status: entry.status,
        target_value_at_log: Number(entry.target_value_at_log) || 1,
        target_sets_at_log: Number(entry.target_sets_at_log) || 1,
        set_values: setValues,
        total_volume: setValues.reduce((sum, v) => sum + v, 0),
        feel: entry.feel || null,
        is_deload: Boolean(entry.is_deload),
        is_practice: Boolean(entry.is_practice),
        note: entry.note ? String(entry.note).trim().slice(0, 280) : null
      };

      const { data, error } = await client
        .from("workout_logs")
        .upsert(payload, { onConflict: "user_id,log_date,exercise_key" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async deleteWorkoutLog(logId) {
      const user = await requireUser();
      const { error } = await client
        .from("workout_logs")
        .delete()
        .eq("id", logId)
        .eq("user_id", user.id);
      if (error) throw error;
      return { ok: true };
    },

    async getPendingSuggestions() {
      const user = await requireUser();
      const { data, error } = await client
        .from("progression_suggestions")
        .select("*")
        .eq("user_id", user.id)
        .eq("status", "pending")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async savePendingSuggestions(newSuggestions) {
      const user = await requireUser();
      if (Array.isArray(newSuggestions) && newSuggestions.length > 0) {
        const rows = newSuggestions.map((s) => ({
          user_id: user.id,
          exercise_key: s.exercise_key,
          week_key: s.week_key,
          current_value: s.current_value,
          suggested_value: s.suggested_value,
          reason: s.reason,
          status: "pending"
        }));
        await client
          .from("progression_suggestions")
          .upsert(rows, { onConflict: "user_id,exercise_key,week_key", ignoreDuplicates: true });
      }
      return this.getPendingSuggestions();
    },

    async resolveSuggestion(suggestionId, decision, effectiveDate = toLocalDateString()) {
      const user = await requireUser();
      const { data: sug, error: sugErr } = await client
        .from("progression_suggestions")
        .select("*")
        .eq("id", suggestionId)
        .eq("user_id", user.id)
        .single();
      if (sugErr || !sug) throw sugErr || new Error("Suggestion not found.");

      const { data: target, error: tErr } = await client
        .from("user_targets")
        .select("*")
        .eq("user_id", user.id)
        .eq("exercise_key", sug.exercise_key)
        .single();
      if (tErr || !target) throw tErr || new Error("Target not found.");

      const customRows = isCustomExerciseKey(sug.exercise_key)
        ? await this.getCustomExercises()
        : [];
      const { updatedTarget, historyEntry, suggestionStatus } = applyProgressionDecision(
        target,
        sug,
        decision,
        effectiveDate,
        { customExercises: customRows }
      );

      const { data: savedTarget, error: updErr } = await client
        .from("user_targets")
        .update({
          current_value: updatedTarget.current_value,
          consecutive_success_weeks: updatedTarget.consecutive_success_weeks
        })
        .eq("id", target.id)
        .eq("user_id", user.id)
        .select("*")
        .single();
      if (updErr) throw updErr;

      await client.from("target_history").insert({
        user_id: user.id,
        ...historyEntry
      });

      const { data: savedSug, error: resErr } = await client
        .from("progression_suggestions")
        .update({ status: suggestionStatus, resolved_at: new Date().toISOString() })
        .eq("id", sug.id)
        .eq("user_id", user.id)
        .select("*")
        .single();
      if (resErr) throw resErr;

      return { target: savedTarget, suggestion: savedSug };
    },

    async getGroupLeaderboard(asOfDate = toLocalDateString()) {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) return [];
      const { data, error } = await client.rpc("get_group_leaderboard", {
        p_group_id: group.id,
        p_as_of_date: asOfDate
      });
      if (error) throw error;
      return (data || []).map((r) => ({ ...r, is_demo_peer: false }));
    },

    async getGroupSummary(asOfDate = toLocalDateString()) {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) {
        return {
          member_count: 0,
          total_pushups: 0,
          total_pullups: 0,
          total_dips: 0,
          total_plank_seconds: 0,
          completed_strength_sessions: 0,
          last_7d_pushups: 0,
          last_30d_pushups: 0,
          last_7d_sessions: 0,
          last_30d_sessions: 0
        };
      }
      const { data, error } = await client.rpc("get_group_summary", {
        p_group_id: group.id,
        p_as_of_date: asOfDate
      });
      if (error) throw error;
      return data;
    },

    async getAchievements() {
      const user = await requireUser();
      const { data, error } = await client
        .from("user_achievements")
        .select("*")
        .eq("user_id", user.id);
      if (error) throw error;
      return data || [];
    },

    async syncAchievements(keys) {
      const user = await requireUser();
      const current = await this.getAchievements();
      const existing = new Set(current.map((a) => a.achievement_key));
      const newlyUnlocked = (keys || []).filter((k) => !existing.has(k));

      if (newlyUnlocked.length > 0) {
        const rows = newlyUnlocked.map((k) => ({ user_id: user.id, achievement_key: k }));
        await client
          .from("user_achievements")
          .upsert(rows, { onConflict: "user_id,achievement_key", ignoreDuplicates: true });
      }
      const latest = await this.getAchievements();
      return { achievements: latest, newlyUnlocked };
    },

    async listInviteCodes() {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group || group.role !== "admin") return [];
      const { data, error } = await client
        .from("invite_codes")
        .select("*")
        .eq("group_id", group.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async createInviteCode({ code, label = "", max_uses = null, expires_at = null }) {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) throw new Error("Group not found.");
      const { data, error } = await client.rpc("admin_create_invite_code", {
        p_group_id: group.id,
        p_code: String(code || "").trim().toUpperCase(),
        p_label: label ? String(label).trim() : null,
        p_max_uses: max_uses ? Number(max_uses) : null,
        p_expires_at: expires_at || null
      });
      if (error) throw error;
      return data;
    },

    async toggleInviteCode(codeId, isActive) {
      const { data, error } = await client.rpc("admin_toggle_invite_code", {
        p_code_id: codeId,
        p_is_active: Boolean(isActive)
      });
      if (error) throw error;
      return data;
    },

    // -------------------------------------------------------------------------
    // Group Chat, Private Media, Realtime & Web Push
    // -------------------------------------------------------------------------
    async getGroupMembers() {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) return [];
      const { data, error } = await client
        .from("group_members")
        .select("user_id, role, joined_at, profiles(display_name)")
        .eq("group_id", group.id);
      if (error) throw error;
      return (data || [])
        .map((row) => {
          const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
          return {
            user_id: row.user_id,
            display_name: prof?.display_name || "Member",
            role: row.role,
            joined_at: row.joined_at
          };
        })
        .sort((a, b) => a.display_name.localeCompare(b.display_name));
    },

    async getChatMessages({ limit = 60, before = null } = {}) {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) return { messages: [], reactions: [], pinnedMessages: [], hasMore: false };

      let query = client
        .from("chat_messages")
        .select("*")
        .eq("group_id", group.id)
        .order("created_at", { ascending: false })
        .limit(limit + 1);
      if (before) {
        query = query.lt("created_at", before);
      }

      const [pageRes, pinnedRes] = await Promise.all([
        query,
        before
          ? Promise.resolve({ data: null, error: null })
          : client
              .from("chat_messages")
              .select("*")
              .eq("group_id", group.id)
              .eq("is_pinned", true)
              .is("deleted_at", null)
              .order("pinned_at", { ascending: false })
              .limit(10)
      ]);

      if (pageRes.error) throw pageRes.error;
      const rawRows = pageRes.data || [];
      const hasMore = rawRows.length > limit;
      const pageRows = rawRows.slice(0, limit).reverse();

      const msgIdSet = new Set(pageRows.map((m) => m.id));
      const missingReplyIds = [
        ...new Set(pageRows.map((m) => m.reply_to_id).filter((id) => id && !msgIdSet.has(id)))
      ];

      let extraReplyRows = [];
      if (missingReplyIds.length > 0) {
        const { data: replyData } = await client
          .from("chat_messages")
          .select("id, group_id, user_id, message_type, body, attachment_path, metadata, deleted_at, created_at")
          .eq("group_id", group.id)
          .in("id", missingReplyIds);
        extraReplyRows = replyData || [];
      }

      const targetIds = [...msgIdSet];
      let reactions = [];
      if (targetIds.length > 0) {
        const { data: rxData, error: rxErr } = await client
          .from("chat_reactions")
          .select("*")
          .eq("group_id", group.id)
          .in("message_id", targetIds);
        if (rxErr) throw rxErr;
        reactions = rxData || [];
      }

      return {
        messages: pageRows,
        replyTargets: extraReplyRows,
        reactions,
        pinnedMessages: pinnedRes.data || [],
        hasMore
      };
    },

    async getChatReadState() {
      const user = await requireUser();
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) return { last_read_at: null };
      const { data, error } = await client
        .from("chat_read_state")
        .select("last_read_at")
        .eq("group_id", group.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      return { last_read_at: data?.last_read_at || null };
    },

    async markChatRead(timestampIso = new Date().toISOString()) {
      const user = await requireUser();
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) return { last_read_at: null };
      const { data, error } = await client
        .from("chat_read_state")
        .upsert(
          { group_id: group.id, user_id: user.id, last_read_at: timestampIso },
          { onConflict: "group_id,user_id" }
        )
        .select("last_read_at")
        .single();
      if (error) throw error;
      return { last_read_at: data?.last_read_at || timestampIso };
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
      const user = await requireUser();
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) throw new Error("Group not found.");

      let attachmentPath = null;
      if (attachment_file?.blob) {
        const ext = attachment_file.ext || "jpg";
        const fileId = typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const path = `${group.id}/${user.id}/${fileId}.${ext}`;
        const { error: uploadErr } = await client.storage
          .from("chat-media")
          .upload(path, attachment_file.blob, {
            contentType: attachment_file.mimeType || "image/jpeg",
            upsert: false
          });
        if (uploadErr) throw uploadErr;
        attachmentPath = path;
      }

      const cleanBody = body != null ? String(body).trim().slice(0, 2000) : null;
      const rowPayload = {
        group_id: group.id,
        user_id: user.id,
        message_type,
        body: cleanBody || null,
        reply_to_id: reply_to_id || null,
        mentioned_user_ids: Array.isArray(mentioned_user_ids) ? mentioned_user_ids : [],
        attachment_path: attachmentPath,
        metadata: metadata || {},
        system_event_key: system_event_key || null
      };

      const { data, error } = await client
        .from("chat_messages")
        .insert(rowPayload)
        .select("*")
        .single();

      if (error) {
        // Deduplicate concurrent system milestone posts cleanly
        if (system_event_key && error.code === "23505") {
          return null;
        }
        // Clean up uploaded blob on DB insert failure
        if (attachmentPath) {
          client.storage.from("chat-media").remove([attachmentPath]).catch(() => {});
        }
        throw error;
      }

      // Non-blocking push fan-out for real user messages (never block chat send)
      if (data && message_type !== "system_milestone") {
        client.functions
          .invoke("chat-push", { body: { action: "notify", messageId: data.id } })
          .catch(() => {});
      }

      return data;
    },

    async editChatMessage(messageId, { body, mentioned_user_ids = [] }) {
      const cleanBody = String(body || "").trim().slice(0, 2000);
      if (!cleanBody) throw new Error("Message cannot be empty.");
      const { data, error } = await client
        .from("chat_messages")
        .update({
          body: cleanBody,
          mentioned_user_ids: Array.isArray(mentioned_user_ids) ? mentioned_user_ids : [],
          edited_at: new Date().toISOString()
        })
        .eq("id", messageId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async deleteChatMessage(messageId, attachmentPath = null) {
      const { data, error } = await client
        .from("chat_messages")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", messageId)
        .select("*")
        .single();
      if (error) throw error;
      if (attachmentPath) {
        client.storage.from("chat-media").remove([attachmentPath]).catch(() => {});
      }
      return data;
    },

    async togglePinChatMessage(messageId, isPinned) {
      const user = await requireUser();
      const { data, error } = await client
        .from("chat_messages")
        .update({
          is_pinned: Boolean(isPinned),
          pinned_at: isPinned ? new Date().toISOString() : null,
          pinned_by: isPinned ? user.id : null
        })
        .eq("id", messageId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async toggleChatReaction(messageId, emoji, currentlyReacted) {
      const user = await requireUser();
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) throw new Error("Group not found.");

      if (currentlyReacted) {
        const { error } = await client
          .from("chat_reactions")
          .delete()
          .eq("message_id", messageId)
          .eq("user_id", user.id)
          .eq("emoji", emoji);
        if (error) throw error;
        return { action: "removed", reaction: { message_id: messageId, group_id: group.id, user_id: user.id, emoji } };
      }

      const { data, error } = await client
        .from("chat_reactions")
        .insert({
          message_id: messageId,
          group_id: group.id,
          user_id: user.id,
          emoji
        })
        .select("*")
        .single();
      if (error && error.code !== "23505") throw error;
      return {
        action: "added",
        reaction: data || { message_id: messageId, group_id: group.id, user_id: user.id, emoji }
      };
    },

    async getChatAttachmentUrl(attachmentPath) {
      if (!attachmentPath) return null;
      if (!this._signedUrlCache) this._signedUrlCache = new Map();
      const cached = this._signedUrlCache.get(attachmentPath);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.url;
      }
      const { data, error } = await client.storage
        .from("chat-media")
        .createSignedUrl(attachmentPath, 3600);
      if (error || !data?.signedUrl) return null;
      this._signedUrlCache.set(attachmentPath, {
        url: data.signedUrl,
        expiresAt: Date.now() + 50 * 60 * 1000
      });
      return data.signedUrl;
    },

    subscribeToChat({ onMessageEvent, onReactionEvent }) {
      if (!cachedGroup?.id) return () => {};
      const groupId = cachedGroup.id;
      const channel = client
        .channel(`chat-group-${groupId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "chat_messages", filter: `group_id=eq.${groupId}` },
          (payload) => {
            if (typeof onMessageEvent === "function") onMessageEvent(payload);
          }
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "chat_reactions", filter: `group_id=eq.${groupId}` },
          (payload) => {
            if (typeof onReactionEvent === "function") onReactionEvent(payload);
          }
        )
        .subscribe();

      return () => {
        client.removeChannel(channel).catch(() => {});
      };
    },

    async getPushVapidPublicKey() {
      const { data, error } = await client.functions.invoke("chat-push", {
        body: { action: "public-key" }
      });
      if (error) throw error;
      return data?.publicKey || null;
    },

    async savePushSubscription({ endpoint, p256dh, auth, user_agent = "" }) {
      const user = await requireUser();
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) throw new Error("Group not found.");
      const { error } = await client
        .from("push_subscriptions")
        .upsert(
          {
            user_id: user.id,
            group_id: group.id,
            endpoint,
            p256dh,
            auth,
            user_agent: String(user_agent || "").slice(0, 256) || null
          },
          { onConflict: "endpoint" }
        );
      if (error) throw error;
      return { ok: true };
    },

    async deletePushSubscription(endpoint) {
      const user = await requireUser();
      const { error } = await client
        .from("push_subscriptions")
        .delete()
        .eq("user_id", user.id)
        .eq("endpoint", endpoint);
      if (error) throw error;
      return { ok: true };
    },

    async sendTestReminder() {
      const { data, error } = await client.functions.invoke("chat-push", {
        body: { action: "test-reminder" }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },

    // -------------------------------------------------------------------------
    // Custom Exercises & Member Progress
    // -------------------------------------------------------------------------
    async getCustomExercises() {
      const user = await requireUser();
      const { data, error } = await client
        .from("custom_exercises")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async getGroupCustomExercises() {
      await requireUser();
      const { data, error } = await client
        .from("custom_exercises")
        .select("id, user_id, exercise_key, label, unit, schedule, icon, is_archived")
        .eq("is_archived", false);
      if (error) throw error;
      return data || [];
    },

    async createCustomExercise({
      label,
      unit = "reps",
      schedule = "strength",
      icon = "★",
      starting_value,
      starting_sets,
      max_cap,
      effectiveDate = toLocalDateString()
    }) {
      const user = await requireUser();
      const existing = await this.getCustomExercises();
      const activeCount = existing.filter((c) => !c.is_archived).length;
      if (activeCount >= MAX_CUSTOM_EXERCISES) {
        throw new Error(`You can have up to ${MAX_CUSTOM_EXERCISES} active custom exercises. Archive one to add another.`);
      }

      const cleanLabel = String(label || "").trim().slice(0, 40);
      if (!cleanLabel) throw new Error("Please enter an exercise name.");
      const cleanUnit = unit === "seconds" ? "seconds" : "reps";
      const cleanSchedule = schedule === "daily" || schedule === "anytime" ? schedule : "strength";
      const cleanIcon = String(icon || "★").trim().slice(0, 8) || "★";
      const exerciseKey = makeCustomExerciseKey();

      const minVal = cleanUnit === "seconds" ? 5 : 1;
      const defaultVal = cleanUnit === "seconds" ? 30 : 10;
      const defaultSets = cleanSchedule === "daily" ? 1 : 3;
      const startVal = Math.max(minVal, Math.round(Number(starting_value) || defaultVal));
      const startSets = Math.max(1, Math.min(5, Math.round(Number(starting_sets) || defaultSets)));
      const cap = Math.max(startVal, Math.round(Number(max_cap) || (cleanUnit === "seconds" ? 180 : 50)));

      const { data: created, error } = await client
        .from("custom_exercises")
        .insert({
          user_id: user.id,
          exercise_key: exerciseKey,
          label: cleanLabel,
          unit: cleanUnit,
          schedule: cleanSchedule,
          icon: cleanIcon,
          is_archived: false
        })
        .select("*")
        .single();
      if (error) throw error;

      const { error: targetErr } = await client
        .from("user_targets")
        .upsert(
          {
            user_id: user.id,
            exercise_key: exerciseKey,
            starting_value: startVal,
            starting_sets: startSets,
            current_value: startVal,
            current_sets: startSets,
            max_cap: cap,
            consecutive_success_weeks: 0
          },
          { onConflict: "user_id,exercise_key" }
        );
      if (targetErr) throw targetErr;

      await client.from("target_history").insert({
        user_id: user.id,
        exercise_key: exerciseKey,
        previous_value: null,
        new_value: startVal,
        previous_sets: null,
        new_sets: startSets,
        reason: "initial",
        effective_date: effectiveDate
      });

      return created;
    },

    async updateCustomExercise(
      id,
      { label, schedule, icon, current_value, current_sets, max_cap, effectiveDate = toLocalDateString() }
    ) {
      const user = await requireUser();
      const exPatch = {};
      if (label !== undefined) {
        const cleanLabel = String(label || "").trim().slice(0, 40);
        if (!cleanLabel) throw new Error("Please enter an exercise name.");
        exPatch.label = cleanLabel;
      }
      if (schedule !== undefined) {
        exPatch.schedule = schedule === "daily" || schedule === "anytime" ? schedule : "strength";
      }
      if (icon !== undefined) {
        exPatch.icon = String(icon || "★").trim().slice(0, 8) || "★";
      }

      const { data: updated, error } = await client
        .from("custom_exercises")
        .update(exPatch)
        .eq("id", id)
        .eq("user_id", user.id)
        .select("*")
        .single();
      if (error) throw error;

      if (current_value !== undefined || current_sets !== undefined || max_cap !== undefined) {
        const { data: prevTarget } = await client
          .from("user_targets")
          .select("*")
          .eq("user_id", user.id)
          .eq("exercise_key", updated.exercise_key)
          .maybeSingle();

        const minVal = updated.unit === "seconds" ? 5 : 1;
        const nextVal = current_value !== undefined
          ? Math.max(minVal, Math.round(Number(current_value) || minVal))
          : (prevTarget?.current_value ?? (updated.unit === "seconds" ? 30 : 10));
        const nextSets = current_sets !== undefined
          ? Math.max(1, Math.min(5, Math.round(Number(current_sets) || 1)))
          : (prevTarget?.current_sets ?? 1);
        const nextCap = max_cap !== undefined
          ? Math.max(nextVal, Math.round(Number(max_cap) || nextVal))
          : Math.max(nextVal, prevTarget?.max_cap ?? (updated.unit === "seconds" ? 180 : 50));

        await client
          .from("user_targets")
          .upsert(
            {
              user_id: user.id,
              exercise_key: updated.exercise_key,
              starting_value: prevTarget?.starting_value ?? nextVal,
              starting_sets: prevTarget?.starting_sets ?? nextSets,
              current_value: nextVal,
              current_sets: nextSets,
              max_cap: nextCap,
              consecutive_success_weeks: prevTarget?.consecutive_success_weeks ?? 0,
              last_evaluated_week: prevTarget?.last_evaluated_week ?? null
            },
            { onConflict: "user_id,exercise_key" }
          );

        if (!prevTarget) {
          await client.from("target_history").insert({
            user_id: user.id,
            exercise_key: updated.exercise_key,
            previous_value: null,
            new_value: nextVal,
            previous_sets: null,
            new_sets: nextSets,
            reason: "initial",
            effective_date: effectiveDate
          });
        } else if (prevTarget.current_value !== nextVal || prevTarget.current_sets !== nextSets) {
          await client.from("target_history").insert({
            user_id: user.id,
            exercise_key: updated.exercise_key,
            previous_value: prevTarget.current_value,
            new_value: nextVal,
            previous_sets: prevTarget.current_sets,
            new_sets: nextSets,
            reason: "manual_edit",
            effective_date: effectiveDate
          });
        }
      }

      return updated;
    },

    async archiveCustomExercise(id, isArchived = true) {
      const user = await requireUser();
      if (!isArchived) {
        const existing = await this.getCustomExercises();
        const activeCount = existing.filter((c) => !c.is_archived && c.id !== id).length;
        if (activeCount >= MAX_CUSTOM_EXERCISES) {
          throw new Error(`You can have up to ${MAX_CUSTOM_EXERCISES} active custom exercises. Archive one first.`);
        }
      }

      const { data: updated, error } = await client
        .from("custom_exercises")
        .update({ is_archived: Boolean(isArchived) })
        .eq("id", id)
        .eq("user_id", user.id)
        .select("*")
        .single();
      if (error) throw error;

      if (isArchived && updated?.exercise_key) {
        await client
          .from("progression_suggestions")
          .update({ status: "dismissed", resolved_at: new Date().toISOString() })
          .eq("user_id", user.id)
          .eq("exercise_key", updated.exercise_key)
          .eq("status", "pending");
      }

      return updated;
    },

    async getMemberProgress(targetUserId, asOfDate = toLocalDateString()) {
      const group = cachedGroup || (await this.getGroupMembership());
      if (!group) throw new Error("Group not found.");
      const { data, error } = await client.rpc("get_member_progress", {
        p_group_id: group.id,
        p_target_user_id: targetUserId,
        p_as_of_date: asOfDate
      });
      if (error) throw error;
      return data;
    }
  };
}
