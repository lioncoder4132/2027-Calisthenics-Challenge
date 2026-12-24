// Live Supabase adapter (loaded only when SUPABASE_URL & SUPABASE_PUBLISHABLE_KEY are set).
// Uses pinned @supabase/supabase-js ESM CDN with zero build step.

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../config.js";
import { EXERCISES } from "../domain/constants.js";
import { toLocalDateString } from "../domain/dates.js";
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
      const existingRows = await this.getTargets();
      const existingMap = new Map(existingRows.map((r) => [r.exercise_key, r]));

      const upsertRows = targetUpdates.map((upd) => {
        const prev = existingMap.get(upd.exercise_key);
        const meta = EXERCISES[upd.exercise_key];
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

      const { updatedTarget, historyEntry, suggestionStatus } = applyProgressionDecision(
        target,
        sug,
        decision,
        effectiveDate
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
    }
  };
}
