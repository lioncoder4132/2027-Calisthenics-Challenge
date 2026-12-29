// 2027 Calisthenics Challenge — Main Entry Point & App Orchestrator (v1.0)

import { getRepository } from "./data/repository.js";
import { evaluateAchievements } from "./domain/achievements.js";
import {
  buildAchievementSharePayload,
  buildWorkoutSharePayload,
  computeUnreadCount,
  getMessagePreviewText
} from "./domain/chat.js";
import { ACHIEVEMENT_DEFS, CHALLENGE_START } from "./domain/constants.js";
import { addDays, getChallengeWeek, getWeekBounds, toLocalDateString } from "./domain/dates.js";
import { CUSTOM_EXERCISE_ICONS, getAllExercises } from "./domain/exercises.js";
import { computeWeeklyProgression } from "./domain/progression.js";
import { computeUserStats, evaluateMilestones } from "./domain/stats.js";
import { disableWebPush, enableWebPush, getPushEnvironment, syncExistingPushSubscription } from "./push.js";
import { getInitial, getTargetByKey, setState, state } from "./state.js";
import { renderAuthScreen } from "./ui/authView.js";
import { renderChatView } from "./ui/chatView.js";
import { closeModal, escapeHtml, openModal, renderLoadingSkeleton, toast } from "./ui/components.js";
import { renderHomeView } from "./ui/homeView.js";
import { renderLeaderboardView, renderMemberProgressModal } from "./ui/leaderboardView.js";
import { openOnboardingWizard, renderOnboardingScreen } from "./ui/onboardingView.js";
import { renderProfileView } from "./ui/profileView.js";
import { renderProgressView } from "./ui/progressView.js";
import { clearWorkoutDraft, renderWorkoutView } from "./ui/workoutView.js";

const VALID_PAGES = ["home", "workout", "progress", "leaderboard", "chat", "profile"];
const PAGE_TITLES = {
  home: "Home",
  workout: "Workout",
  progress: "Progress",
  leaderboard: "Leaderboard",
  chat: "Chat",
  profile: "Profile"
};

let repo = null;
let confirmCallback = null;
let chatUnsubscribe = null;
let subscribedGroupId = null;
let markReadTimer = null;
let selectedCustomIcon = CUSTOM_EXERCISE_ICONS[0];

function parseHashPage() {
  const raw = (window.location.hash || "").replace(/^#/, "").split("&")[0].trim().toLowerCase();
  return VALID_PAGES.includes(raw) ? raw : "home";
}

function navigate(page, { pushHash = true } = {}) {
  const target = VALID_PAGES.includes(page) ? page : "home";
  setState({ activePage: target });
  if (pushHash && window.location.hash !== `#${target}`) {
    window.location.hash = `#${target}`;
  }
  document.body.classList.toggle("chat-page-active", target === "chat");
  document.querySelectorAll(".page").forEach((el) => {
    el.classList.toggle("active", el.id === `page-${target}`);
  });
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    if (btn.classList.contains("nav-item") || btn.classList.contains("mobile-nav-item")) {
      btn.classList.toggle("active", btn.dataset.nav === target);
    }
  });
  const crumb = document.getElementById("breadcrumb-current");
  if (crumb) crumb.textContent = PAGE_TITLES[target] || "Home";
  updateChrome();
  renderActivePage();
  if (target === "chat" && state.profile?.id && state.group?.id) {
    scheduleMarkChatRead(0);
  }
  window.scrollTo({ top: 0, behavior: target === "chat" ? "auto" : "smooth" });
}

function updateChrome() {
  const pill = document.getElementById("mode-pill");
  if (pill) {
    const pending = Number(state.pendingSyncCount) || 0;
    pill.removeAttribute("title");
    if (state.mode === "demo") {
      pill.className = "mode-pill demo";
      pill.innerHTML = `<i></i> DEMO MODE`;
    } else if (!state.isOnline) {
      pill.className = "mode-pill offline";
      pill.innerHTML = pending > 0
        ? `<i></i> OFFLINE · ${pending} PENDING`
        : `<i></i> OFFLINE`;
    } else if (state.isSyncing) {
      pill.className = "mode-pill syncing";
      pill.innerHTML = `<i></i> SYNCING...`;
    } else if (pending > 0) {
      pill.className = "mode-pill offline clickable";
      pill.innerHTML = `<i></i> SYNC (${pending})`;
      pill.setAttribute("title", "Click to sync pending offline changes now");
    } else {
      pill.className = "mode-pill live";
      pill.innerHTML = `<i></i> LIVE SYNC`;
    }
  }
  const avatar = document.getElementById("top-avatar");
  if (avatar) {
    avatar.textContent = getInitial(state.profile?.display_name || "?");
    avatar.classList.toggle("active", state.activePage === "profile");
  }
  const groupNote = document.getElementById("sidebar-group-note");
  if (groupNote && state.group) {
    groupNote.textContent = state.group.name;
  }
  const unread = Number(state.unreadChatCount) || 0;
  const badgeText = unread > 99 ? "99+" : String(unread);
  ["sidebar-chat-badge", "mobile-chat-badge"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = badgeText;
    el.classList.toggle("hidden", unread <= 0);
  });
}

function recomputeUnread() {
  const count = computeUnreadCount(state.chatMessages, state.chatReadAt, state.profile?.id);
  setState({ unreadChatCount: count });
  updateChrome();
}

function scheduleMarkChatRead(delayMs = 350) {
  clearTimeout(markReadTimer);
  markReadTimer = setTimeout(async () => {
    if (!repo || !state.profile?.id || !state.group?.id) return;
    if (state.activePage !== "chat" || document.visibilityState !== "visible") return;
    const latestTs = (state.chatMessages || []).reduce(
      (max, m) => (m?.created_at && m.created_at > max ? m.created_at : max),
      new Date().toISOString()
    );
    const readTs = latestTs > new Date().toISOString() ? latestTs : new Date().toISOString();
    setState({ chatReadAt: readTs, unreadChatCount: 0 });
    updateChrome();
    try {
      await repo.markChatRead(readTs);
    } catch {
      // Non-fatal
    }
  }, delayMs);
}

function syncPinnedList(messages) {
  return [...(messages || [])]
    .filter((m) => m && m.is_pinned && !m.deleted_at)
    .sort((a, b) => (b.pinned_at || "").localeCompare(a.pinned_at || ""));
}

function upsertMessageInState(row) {
  if (!row?.id) return false;
  const existingIdx = (state.chatMessages || []).findIndex((m) => m.id === row.id);
  let next;
  let isNew = false;
  if (existingIdx >= 0) {
    next = [...state.chatMessages];
    next[existingIdx] = row;
  } else {
    isNew = true;
    next = [...(state.chatMessages || []), row].sort((a, b) =>
      (a.created_at || "").localeCompare(b.created_at || "")
    );
  }
  setState({ chatMessages: next, chatPinned: syncPinnedList(next) });
  return isNew;
}

function getMemberDisplayName(userId) {
  return (
    (state.chatMembers || []).find((m) => m.user_id === userId)?.display_name ||
    (userId === state.profile?.id ? state.profile?.display_name : "Member") ||
    "Member"
  );
}

function ensureChatSubscription() {
  if (!repo || repo.mode !== "supabase" || !state.group?.id) return;
  if (subscribedGroupId === state.group.id && chatUnsubscribe) return;
  if (typeof chatUnsubscribe === "function") {
    chatUnsubscribe();
    chatUnsubscribe = null;
  }
  subscribedGroupId = state.group.id;

  chatUnsubscribe = repo.subscribeToChat({
    onMessageEvent: (payload) => {
      const eventType = payload.eventType;
      if (eventType === "DELETE" && payload.old?.id) {
        const next = (state.chatMessages || []).filter((m) => m.id !== payload.old.id);
        setState({ chatMessages: next, chatPinned: syncPinnedList(next) });
        recomputeUnread();
        if (state.activePage === "chat") renderChatView(state, buildHandlers());
        else if (state.activePage === "home") renderHomeView(state, buildHandlers());
        return;
      }

      const row = payload.new;
      if (!row?.id) return;
      const isNew = upsertMessageInState(row);
      const isFromMe = row.user_id === state.profile?.id;
      const isChatVisible = state.activePage === "chat" && document.visibilityState === "visible";

      if (isChatVisible) {
        renderChatView(state, buildHandlers());
        if (isNew && !isFromMe && !row.deleted_at) {
          scheduleMarkChatRead(300);
        }
      } else {
        recomputeUnread();
        if (state.activePage === "home") renderHomeView(state, buildHandlers());
        if (isNew && !isFromMe && !row.deleted_at && row.message_type !== "system_milestone") {
          toast(`${getMemberDisplayName(row.user_id)}: ${getMessagePreviewText(row)}`);
        }
      }
    },
    onReactionEvent: (payload) => {
      const eventType = payload.eventType;
      let next = [...(state.chatReactions || [])];
      if (eventType === "INSERT" && payload.new) {
        const rx = payload.new;
        const exists = next.some(
          (r) => r.message_id === rx.message_id && r.user_id === rx.user_id && r.emoji === rx.emoji
        );
        if (!exists) next.push(rx);
      } else if (eventType === "DELETE" && payload.old) {
        const old = payload.old;
        next = next.filter(
          (r) => !(r.message_id === old.message_id && r.user_id === old.user_id && r.emoji === old.emoji)
        );
      } else {
        return;
      }
      setState({ chatReactions: next });
      if (state.activePage === "chat") renderChatView(state, buildHandlers());
    }
  });
}

async function postSystemMilestonesIfNeeded(newlyUnlockedKeys, groupSummary) {
  if (!repo || !state.group?.id || !state.profile?.id) return;
  if (state.mode === "supabase" && !state.isOnline) return;

  const existingKeys = new Set(
    (state.chatMessages || []).map((m) => m.system_event_key).filter(Boolean)
  );
  const toPost = [];

  for (const key of newlyUnlockedKeys || []) {
    const def = ACHIEVEMENT_DEFS.find((d) => d.key === key);
    if (!def) continue;
    const eventKey = `ach:${state.profile.id}:${key}`;
    if (existingKeys.has(eventKey)) continue;
    toPost.push({
      message_type: "system_milestone",
      body: `${state.profile.display_name} unlocked "${def.title}"!`,
      metadata: { kind: "achievement", title: `${state.profile.display_name} unlocked ${def.title}`, icon: def.icon || "🏅" },
      system_event_key: eventKey
    });
  }

  for (const m of evaluateMilestones(groupSummary)) {
    if (!m.reached) continue;
    const eventKey = `milestone:${state.group.id}:${m.key}`;
    if (existingKeys.has(eventKey)) continue;
    toPost.push({
      message_type: "system_milestone",
      body: `Group milestone reached: ${m.label}!`,
      metadata: { kind: "group_milestone", title: m.label, icon: "🏆" },
      system_event_key: eventKey
    });
  }

  let added = false;
  for (const item of toPost) {
    try {
      const inserted = await repo.sendChatMessage(item);
      if (inserted) {
        upsertMessageInState(inserted);
        added = true;
      }
    } catch {
      // Non-fatal deduplication / offline guard
    }
  }
  if (added && state.activePage === "chat") {
    renderChatView(state, buildHandlers());
  }
}

async function syncNow({ silentIfEmpty = true } = {}) {
  if (!repo || typeof repo.syncPendingQueue !== "function") return;
  if (!state.isOnline) {
    if (!silentIfEmpty) toast("You're still offline — changes stay queued safely.", "error");
    return;
  }
  const before = repo.getPendingSyncCount ? repo.getPendingSyncCount() : 0;
  if (before === 0) {
    if (!silentIfEmpty) toast("Everything is already synced!");
    return;
  }

  setState({ isSyncing: true });
  updateChrome();
  try {
    const res = await repo.syncPendingQueue();
    setState({ isSyncing: false, pendingSyncCount: res.remaining });
    if (res.conflicts && res.conflicts.length > 0) {
      const serverWins = res.conflicts.filter((c) => c.winner === "server").length;
      toast(
        serverWins > 0
          ? `Synced ${res.synced} item(s). ${serverWins} newer edit from another device was kept.`
          : `Synced ${res.synced} item(s) with latest offline edits.`
      );
    } else if (res.synced > 0) {
      toast(`Synced ${res.synced} offline ${res.synced === 1 ? "change" : "changes"}!`);
    }
    await loadAppData();
  } catch (err) {
    setState({ isSyncing: false, pendingSyncCount: repo.getPendingSyncCount ? repo.getPendingSyncCount() : 0 });
    updateChrome();
    toast(err.message || "Could not finish syncing.", "error");
  }
}

function syncCustomExerciseFormUnitUI() {
  const unit = document.getElementById("ce-unit")?.value === "seconds" ? "seconds" : "reps";
  const isSec = unit === "seconds";
  const valLabel = document.getElementById("ce-value-label");
  const valInput = document.getElementById("ce-value");
  const capInput = document.getElementById("ce-cap");
  if (valLabel) valLabel.textContent = isSec ? "Target (sec / set)" : "Target (reps / set)";
  if (valInput) {
    valInput.min = isSec ? "5" : "1";
    valInput.max = isSec ? "900" : "500";
  }
  if (capInput) {
    capInput.min = isSec ? "5" : "1";
    capInput.max = isSec ? "900" : "500";
  }
}

function renderCustomIconPicker() {
  const picker = document.getElementById("ce-icon-picker");
  if (!picker) return;
  picker.innerHTML = CUSTOM_EXERCISE_ICONS.map(
    (ic) => `<button type="button" class="ce-icon-btn ${ic === selectedCustomIcon ? "active" : ""}" data-ce-icon="${escapeHtml(ic)}" aria-pressed="${ic === selectedCustomIcon ? "true" : "false"}">${escapeHtml(ic)}</button>`
  ).join("");
  picker.querySelectorAll("[data-ce-icon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedCustomIcon = btn.dataset.ceIcon;
      picker.querySelectorAll("[data-ce-icon]").forEach((el) => {
        const active = el.dataset.ceIcon === selectedCustomIcon;
        el.classList.toggle("active", active);
        el.setAttribute("aria-pressed", active ? "true" : "false");
      });
    });
  });
}

function openCustomExerciseModal(existing = null) {
  const idEl = document.getElementById("ce-id");
  const titleEl = document.getElementById("custom-exercise-modal-title");
  const submitEl = document.getElementById("ce-submit-btn");
  const labelEl = document.getElementById("ce-label");
  const unitEl = document.getElementById("ce-unit");
  const schedEl = document.getElementById("ce-schedule");
  const valEl = document.getElementById("ce-value");
  const setsEl = document.getElementById("ce-sets");
  const capEl = document.getElementById("ce-cap");
  if (!idEl || !labelEl || !unitEl || !schedEl || !valEl || !setsEl || !capEl) return;

  if (existing) {
    const t = getTargetByKey(existing.exercise_key);
    idEl.value = existing.id;
    titleEl.textContent = "Edit custom exercise";
    submitEl.textContent = "Save changes →";
    labelEl.value = existing.label || "";
    unitEl.value = existing.unit === "seconds" ? "seconds" : "reps";
    unitEl.disabled = true;
    schedEl.value = existing.schedule || "strength";
    selectedCustomIcon = existing.icon || CUSTOM_EXERCISE_ICONS[0];
    valEl.value = t?.current_value ?? (unitEl.value === "seconds" ? 30 : 10);
    setsEl.value = String(t?.current_sets ?? (schedEl.value === "daily" ? 1 : 3));
    capEl.value = t?.max_cap ?? (unitEl.value === "seconds" ? 180 : 50);
  } else {
    idEl.value = "";
    titleEl.textContent = "Add custom exercise";
    submitEl.textContent = "Add exercise →";
    labelEl.value = "";
    unitEl.value = "reps";
    unitEl.disabled = false;
    schedEl.value = "strength";
    selectedCustomIcon = CUSTOM_EXERCISE_ICONS[0];
    valEl.value = "10";
    setsEl.value = "3";
    capEl.value = "50";
  }

  syncCustomExerciseFormUnitUI();
  renderCustomIconPicker();
  openModal("custom-exercise-modal", "#ce-label");
}

function openTargetsModal() {
  const fieldsEl = document.getElementById("targets-modal-fields");
  if (!fieldsEl) return;

  const editableExercises = getAllExercises(state.customExercises, { includeArchived: false });
  fieldsEl.innerHTML = editableExercises
    .map((ex) => {
      const t = getTargetByKey(ex.key);
      const val = t?.current_value ?? ex.defaultTarget;
      const sets = t?.current_sets ?? ex.defaultSets;
      const cap = t?.max_cap ?? ex.defaultCap;
      return `
        <div class="target-edit-group">
          <strong style="font-size:14px">${escapeHtml(ex.label)}${ex.isCustom ? ` <span class="tag custom" style="margin-left:6px;vertical-align:middle">CUSTOM</span>` : ""}</strong>
          <label>
            <span>Target (${escapeHtml(ex.valueLabel)})</span>
            <input type="number" id="modal-val-${escapeHtml(ex.key)}" min="${ex.minValue}" max="${ex.maxInput}" value="${val}" required>
          </label>
          ${
            ex.key === "pushups"
              ? ""
              : `
            <label>
              <span>Sets per session</span>
              <select id="modal-sets-${escapeHtml(ex.key)}">
                ${[1, 2, 3, 4, 5].map((s) => `<option value="${s}" ${sets === s ? "selected" : ""}>${s} ${s === 1 ? "set" : "sets"}</option>`).join("")}
              </select>
            </label>`
          }
          <label>
            <span>Max progression cap</span>
            <input type="number" id="modal-cap-${escapeHtml(ex.key)}" min="${ex.minValue}" max="${ex.maxInput}" value="${cap}" required>
          </label>
        </div>`;
    })
    .join("");

  openModal("targets-modal", `#modal-val-${editableExercises[0].key}`);
}

function askConfirm(title, body, onOk) {
  document.getElementById("confirm-modal-title").textContent = title;
  document.getElementById("confirm-modal-body").textContent = body;
  confirmCallback = onOk;
  openModal("confirm-modal", "#confirm-modal-ok");
}

function buildHandlers() {
  return {
    openTargetsModal,
    openCustomExerciseModal,
    async archiveCustomExercise(id, isArchived = true) {
      const target = (state.customExercises || []).find((c) => c.id === id);
      const run = async () => {
        try {
          await repo.archiveCustomExercise(id, isArchived);
          toast(isArchived ? "Custom exercise archived (past logs kept)." : "Custom exercise restored.");
          await loadAppData();
        } catch (err) {
          toast(err.message || "Could not update custom exercise.", "error");
        }
      };
      if (isArchived && target) {
        askConfirm(
          `Archive "${target.label}"?`,
          "It will be hidden from your active routine, but all past logs and PRs stay preserved. You can restore it anytime from Profile.",
          run
        );
      } else {
        await run();
      }
    },
    async openMemberProgress(userId) {
      const memberRow = (state.leaderboard || []).find((r) => r.user_id === userId) || null;
      renderMemberProgressModal(memberRow, null, { loading: true });
      openModal("member-progress-modal");
      try {
        const data = await repo.getMemberProgress(userId, state.todayStr);
        renderMemberProgressModal(memberRow, data, { loading: false });
      } catch (err) {
        renderMemberProgressModal(memberRow, null, {
          loading: false,
          error: err.message || "Could not load member progress."
        });
      }
    },
    syncNow: () => syncNow({ silentIfEmpty: false }),
    openOnboardingWizard() {
      openOnboardingWizard(state);
      renderOnboardingScreen(repo, state, { onComplete: loadAppData });
    },
    async resolveSuggestion(id, decision) {
      try {
        await repo.resolveSuggestion(id, decision, state.todayStr);
        const msg =
          decision === "accepted"
            ? "Target leveled up! History preserved."
            : decision === "eased_back"
              ? "Target eased back safely."
              : "Target maintained — consistency first.";
        toast(msg);
        await loadAppData();
      } catch (err) {
        toast(err.message || "Could not update suggestion.", "error");
      }
    },
    selectWorkoutDate(dateStr) {
      setState({ selectedDate: dateStr });
      renderWorkoutView(state, buildHandlers());
    },
    toggleFlexStrength(dateStr) {
      const next = { ...state.flexStrengthForDate, [dateStr]: !state.flexStrengthForDate[dateStr] };
      setState({ flexStrengthForDate: next });
      renderWorkoutView(state, buildHandlers());
    },
    async saveWorkoutLog(entry) {
      try {
        const saved = await repo.upsertWorkoutLog(entry);
        clearWorkoutDraft(entry.log_date, entry.exercise_key);
        if (saved?._queuedOffline) {
          toast("Saved offline — will sync automatically when reconnected.");
        } else {
          toast(entry.is_practice ? "Practice entry saved." : "Workout saved!");
        }
        await loadAppData();
      } catch (err) {
        toast(err.message || "Could not save workout.", "error");
        renderWorkoutView(state, buildHandlers());
      }
    },
    deleteWorkoutLog(logId, dateStr, exKey) {
      askConfirm("Remove workout entry?", "This deletes only this exercise entry for that date.", async () => {
        try {
          const res = await repo.deleteWorkoutLog(logId, { log_date: dateStr, exercise_key: exKey });
          clearWorkoutDraft(dateStr, exKey);
          toast(res?._queuedOffline ? "Removal queued offline." : "Entry removed.");
          await loadAppData();
        } catch (err) {
          toast(err.message || "Could not remove entry.", "error");
        }
      });
    },
    setProgressChartExercise(exKey) {
      setState({ progressChartExercise: exKey });
      renderProgressView(state, buildHandlers());
    },
    setHistoryFilter(filter) {
      setState({ historyFilter: filter });
      renderProgressView(state, buildHandlers());
    },
    jumpToEditDate(dateStr) {
      setState({ selectedDate: dateStr });
      navigate("workout");
    },
    setLeaderboardTab(tab) {
      setState({ leaderboardTab: tab });
      renderLeaderboardView(state, buildHandlers());
    },
    async saveProfile(patch) {
      try {
        const res = await repo.updateProfile(patch);
        toast(res?._queuedOffline ? "Saved offline — will sync when reconnected." : "Profile updated.");
        await loadAppData();
      } catch (err) {
        toast(err.message || "Could not save profile.", "error");
      }
    },
    async createInviteCode(payload) {
      try {
        const created = await repo.createInviteCode(payload);
        toast(`Created invite code ${created.code}`);
        await loadAppData();
      } catch (err) {
        toast(err.message || "Could not create invite code.", "error");
      }
    },
    async toggleInviteCode(codeId, isActive) {
      try {
        await repo.toggleInviteCode(codeId, isActive);
        toast(isActive ? "Invite code activated." : "Invite code revoked.");
        await loadAppData();
      } catch (err) {
        toast(err.message || "Could not update invite code.", "error");
      }
    },
    async simulateProgression() {
      if (repo.mode !== "demo") return;
      const list = await repo.simulateProgressionPrompt();
      if (!list || list.length === 0) {
        toast("Push-ups are already at max cap.");
        return;
      }
      toast("Simulated progression prompt added on Home!");
      await loadAppData();
      navigate("home");
    },
    resetDemoData() {
      if (repo.mode !== "demo") return;
      askConfirm(
        "Reset all demo data?",
        "This clears your local demo logs, targets, and achievements and restores the starting state.",
        async () => {
          await repo.resetDemoData();
          toast("Demo data reset.");
          await loadAppData();
        }
      );
    },
    async signOut() {
      try {
        if (typeof chatUnsubscribe === "function") {
          chatUnsubscribe();
          chatUnsubscribe = null;
          subscribedGroupId = null;
        }
        await repo.signOut();
        setState({
          sessionUser: null,
          group: null,
          profile: null,
          needsInviteJoin: false,
          chatMembers: [],
          chatMessages: [],
          chatReactions: [],
          chatPinned: [],
          unreadChatCount: 0
        });
        renderAuthScreen(repo, state, { onAuthenticated: bootstrapSession });
      } catch (err) {
        toast(err.message || "Could not sign out.", "error");
      }
    },
    async sendPasswordReset() {
      try {
        const email = state.profile?.email || state.sessionUser?.email;
        if (!email) throw new Error("No account email found.");
        await repo.sendPasswordReset(email);
        toast("Password reset email sent.");
      } catch (err) {
        toast(err.message || "Could not send reset email.", "error");
      }
    },

    // -------------------------------------------------------------------------
    // Group Chat & Web Push handlers
    // -------------------------------------------------------------------------
    async sendChatMessage(payload) {
      try {
        const saved = await repo.sendChatMessage(payload);
        if (saved) {
          upsertMessageInState(saved);
          scheduleMarkChatRead(100);
          return true;
        }
        return false;
      } catch (err) {
        toast(err.message || "Could not send message.", "error");
        return false;
      }
    },
    async editChatMessage(messageId, payload) {
      try {
        const updated = await repo.editChatMessage(messageId, payload);
        if (updated) {
          upsertMessageInState(updated);
          return true;
        }
        return false;
      } catch (err) {
        toast(err.message || "Could not edit message.", "error");
        return false;
      }
    },
    deleteChatMessage(messageId, attachmentPath) {
      askConfirm("Delete message?", "If others have replied, a clean removed notice stays in place.", async () => {
        try {
          const updated = await repo.deleteChatMessage(messageId, attachmentPath);
          if (updated) upsertMessageInState(updated);
          if (state.activePage === "chat") renderChatView(state, buildHandlers());
          toast("Message deleted.");
        } catch (err) {
          toast(err.message || "Could not delete message.", "error");
        }
      });
    },
    async togglePinChatMessage(messageId, isPinned) {
      try {
        const updated = await repo.togglePinChatMessage(messageId, isPinned);
        if (updated) upsertMessageInState(updated);
        if (state.activePage === "chat") renderChatView(state, buildHandlers());
        toast(isPinned ? "Message pinned." : "Message unpinned.");
      } catch (err) {
        toast(err.message || "Could not update pin.", "error");
      }
    },
    async toggleChatReaction(messageId, emoji, currentlyReacted) {
      try {
        const res = await repo.toggleChatReaction(messageId, emoji, currentlyReacted);
        let next = [...(state.chatReactions || [])];
        if (res.action === "removed") {
          next = next.filter(
            (r) => !(r.message_id === messageId && r.user_id === state.profile?.id && r.emoji === emoji)
          );
        } else if (res.reaction) {
          const exists = next.some(
            (r) => r.message_id === messageId && r.user_id === res.reaction.user_id && r.emoji === emoji
          );
          if (!exists) next.push(res.reaction);
        }
        setState({ chatReactions: next });
        if (state.activePage === "chat") renderChatView(state, buildHandlers());
      } catch (err) {
        toast(err.message || "Could not update reaction.", "error");
      }
    },
    async loadOlderChatMessages() {
      const oldest = (state.chatMessages || [])[0];
      if (!oldest || state.chatLoadingOlder) return;
      setState({ chatLoadingOlder: true });
      if (state.activePage === "chat") renderChatView(state, buildHandlers());
      try {
        const older = await repo.getChatMessages({ limit: 60, before: oldest.created_at });
        const existingIds = new Set((state.chatMessages || []).map((m) => m.id));
        const mergedMsgs = [
          ...(older.messages || []).filter((m) => !existingIds.has(m.id)),
          ...(state.chatMessages || [])
        ].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));

        const rxKey = (r) => `${r.message_id}:${r.user_id}:${r.emoji}`;
        const existingRx = new Set((state.chatReactions || []).map(rxKey));
        const mergedRx = [
          ...(older.reactions || []).filter((r) => !existingRx.has(rxKey(r))),
          ...(state.chatReactions || [])
        ];

        const mergedReplyTargets = [
          ...(state.chatReplyTargets || []),
          ...(older.replyTargets || [])
        ];

        setState({
          chatMessages: mergedMsgs,
          chatReactions: mergedRx,
          chatReplyTargets: mergedReplyTargets,
          chatHasMore: older.hasMore,
          chatLoadingOlder: false
        });
      } catch (err) {
        setState({ chatLoadingOlder: false });
        toast(err.message || "Could not load earlier messages.", "error");
      }
      if (state.activePage === "chat") renderChatView(state, buildHandlers());
    },
    async resolveChatAttachmentUrl(path) {
      try {
        return await repo.getChatAttachmentUrl(path);
      } catch {
        return null;
      }
    },
    async shareWorkoutToChat(log, exerciseMeta) {
      try {
        const share = buildWorkoutSharePayload(log, exerciseMeta);
        const saved = await repo.sendChatMessage(share);
        if (saved) upsertMessageInState(saved);
        toast("Shared workout to Group Chat!");
      } catch (err) {
        toast(err.message || "Could not share workout.", "error");
      }
    },
    async shareAchievementToChat(def) {
      try {
        const share = buildAchievementSharePayload(def);
        const saved = await repo.sendChatMessage(share);
        if (saved) upsertMessageInState(saved);
        toast(`Shared "${def.title}" to Group Chat!`);
      } catch (err) {
        toast(err.message || "Could not share badge.", "error");
      }
    },
    async updateChatPushMode(mode) {
      try {
        await repo.updateProfile({ chat_push_mode: mode });
        setState({ profile: { ...state.profile, chat_push_mode: mode } });
        toast(
          mode === "off"
            ? "Chat notifications muted."
            : mode === "all"
              ? "Notifying for all chat messages."
              : "Notifying for replies & @mentions."
        );
        renderActivePage();
      } catch (err) {
        toast(err.message || "Could not update notification mode.", "error");
      }
    },
    async enablePush() {
      try {
        await enableWebPush(repo);
        const env = await getPushEnvironment();
        setState({ pushEnv: env });
        toast("Push notifications enabled on this device!");
        renderActivePage();
      } catch (err) {
        toast(err.message || "Could not enable push notifications.", "error");
      }
    },
    async disablePush() {
      try {
        await disableWebPush(repo);
        const env = await getPushEnvironment();
        setState({ pushEnv: env });
        toast("Push notifications disabled on this device.");
        renderActivePage();
      } catch (err) {
        toast(err.message || "Could not disable push notifications.", "error");
      }
    },
    async updateDailyReminder(patch) {
      try {
        const tz = (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC") || "UTC";
        const nextPatch = { ...patch, timezone: tz };
        await repo.updateProfile(nextPatch);
        const updatedProfile = { ...state.profile, ...nextPatch };
        setState({ profile: updatedProfile });
        if (patch.daily_reminder_enabled === false) {
          toast("Daily reminder turned off.");
        } else {
          const timeVal = updatedProfile.daily_reminder_time || "18:00";
          const [hh, mm] = timeVal.split(":").map(Number);
          const h12 = hh % 12 === 0 ? 12 : hh % 12;
          const ampm = hh >= 12 ? "PM" : "AM";
          toast(`Daily reminder set for ${h12}:${String(mm).padStart(2, "0")} ${ampm}.`);
        }
        renderActivePage();
      } catch (err) {
        toast(err.message || "Could not update daily reminder.", "error");
      }
    },
    async sendTestReminder() {
      try {
        const res = await repo.sendTestReminder();
        if (res?.demo) {
          toast("Demo mode — live test pushes run when connected to Supabase.");
        } else if ((res?.sent || 0) > 0) {
          toast("Test notification sent!");
        } else {
          toast("No active push subscriptions found for this device.", "error");
        }
      } catch (err) {
        toast(err.message || "Could not send test notification.", "error");
      }
    }
  };
}

function renderActivePage() {
  const handlers = buildHandlers();
  const pageEl = document.getElementById(`page-${state.activePage}`);
  if (state.loading && pageEl) {
    pageEl.innerHTML = renderLoadingSkeleton(4);
    return;
  }

  // Bind delegated [data-nav] clicks dynamically inside rendered pages
  const runRender = {
    home: () => renderHomeView(state, handlers),
    workout: () => renderWorkoutView(state, handlers),
    progress: () => renderProgressView(state, handlers),
    leaderboard: () => renderLeaderboardView(state, handlers),
    chat: () => renderChatView(state, handlers),
    profile: () => renderProfileView(state, handlers)
  };
  (runRender[state.activePage] || runRender.home)();

  if (pageEl) {
    pageEl.querySelectorAll("[data-nav]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        navigate(el.dataset.nav);
      });
    });
  }
}

async function runWeeklyProgressionCheck(todayStr, profile, targets, logs, customExercises = []) {
  if (!profile || !targets || targets.length === 0) return targets;
  // Evaluate the most recently completed ISO week only when it ends on or after Jan 1, 2027
  const prevWeekDay = addDays(todayStr, -7);
  const completedBounds = getWeekBounds(prevWeekDay);
  if (completedBounds.end < CHALLENGE_START) return targets;

  const needsEval = targets.some((t) => {
    const isArchivedCustom = (customExercises || []).some(
      (c) => c.exercise_key === t.exercise_key && c.is_archived
    );
    if (isArchivedCustom) return false;
    return t.last_evaluated_week !== completedBounds.weekKey;
  });
  if (!needsEval) return targets;

  const challengeWeek = getChallengeWeek(completedBounds.end);
  const result = computeWeeklyProgression({
    targets,
    logs,
    customExercises,
    completedWeekKey: completedBounds.weekKey,
    completedWeekDates: completedBounds.dates,
    challengeWeek,
    deloadEnabled: profile.deload_enabled !== false,
    weeksToProgress: profile.weeks_to_progress || 2
  });

  await repo.saveTargetsBatch(result.updatedTargets, {
    reason: "progression_maintained",
    effectiveDate: todayStr
  });
  if (result.newSuggestions.length > 0) {
    await repo.savePendingSuggestions(result.newSuggestions);
  }
  return result.updatedTargets;
}

async function loadAppData() {
  try {
    setState({ loading: true, error: null });
    const todayStr = toLocalDateString();

    const [profile, group, rawTargets, targetHistory, logs, customExercises] = await Promise.all([
      repo.getProfile(),
      repo.getGroupMembership(),
      repo.getTargets(),
      repo.getTargetHistory(),
      repo.getWorkoutLogs(),
      repo.getCustomExercises().catch(() => [])
    ]);

    const targets = await runWeeklyProgressionCheck(todayStr, profile, rawTargets, logs, customExercises);
    const suggestions = await repo.getPendingSuggestions();
    const [leaderboard, groupSummary, groupCustomExercises, chatMembers, chatBundle, chatReadState, pushEnv] = await Promise.all([
      repo.getGroupLeaderboard(todayStr),
      repo.getGroupSummary(todayStr),
      repo.getGroupCustomExercises().catch(() => []),
      repo.getGroupMembers().catch(() => []),
      repo.getChatMessages({ limit: 60 }).catch(() => ({ messages: [], replyTargets: [], reactions: [], pinnedMessages: [], hasMore: false })),
      repo.getChatReadState().catch(() => ({ last_read_at: null })),
      getPushEnvironment().catch(() => state.pushEnv)
    ]);

    const userStats = computeUserStats({
      targets,
      logs,
      joinedDate: group?.joined_at || CHALLENGE_START,
      asOfDate: todayStr
    });

    const unlockedKeys = evaluateAchievements(userStats, groupSummary);
    const { achievements, newlyUnlocked } = await repo.syncAchievements(unlockedKeys);

    let inviteCodes = [];
    if (group?.role === "admin") {
      try {
        inviteCodes = await repo.listInviteCodes();
      } catch {
        inviteCodes = [];
      }
    }

    const pendingSyncCount = typeof repo.getPendingSyncCount === "function"
      ? repo.getPendingSyncCount()
      : 0;

    const chatMessages = chatBundle.messages || [];
    const unreadChatCount =
      state.activePage === "chat"
        ? 0
        : computeUnreadCount(chatMessages, chatReadState?.last_read_at || null, profile?.id);

    setState({
      loading: false,
      todayStr,
      profile,
      group,
      targets,
      targetHistory,
      logs,
      suggestions,
      customExercises,
      groupCustomExercises,
      leaderboard,
      groupSummary,
      achievements,
      inviteCodes,
      userStats,
      pendingSyncCount,
      chatMembers,
      chatMessages,
      chatReplyTargets: chatBundle.replyTargets || [],
      chatReactions: chatBundle.reactions || [],
      chatPinned: chatBundle.pinnedMessages || [],
      chatHasMore: Boolean(chatBundle.hasMore),
      chatReadAt: chatReadState?.last_read_at || null,
      unreadChatCount,
      pushEnv
    });

    updateChrome();
    renderOnboardingScreen(repo, state, { onComplete: loadAppData });
    renderActivePage();

    ensureChatSubscription();
    if (state.mode === "supabase" && pushEnv?.isSubscribed) {
      syncExistingPushSubscription(repo);
    }
    if (state.activePage === "chat") {
      scheduleMarkChatRead(250);
    }
    postSystemMilestonesIfNeeded(newlyUnlocked, groupSummary);

    if (newlyUnlocked.length > 0) {
      const firstDef = ACHIEVEMENT_DEFS.find((d) => d.key === newlyUnlocked[0]);
      if (firstDef) toast(`Achievement unlocked: ${firstDef.title}!`);
    }
  } catch (err) {
    console.error("Failed to load app data:", err);
    setState({ loading: false, error: err.message });
    toast(err.message || "Error loading challenge data.", "error");
    renderActivePage();
  }
}

async function bootstrapSession({ clearRecovery = false } = {}) {
  const session = await repo.getSession();
  const isRecoveryMode = clearRecovery ? false : Boolean(session.isRecovery);
  setState({
    mode: repo.mode,
    sessionUser: session.user,
    isRecoveryMode
  });

  if (repo.mode === "supabase" && (!session.user || isRecoveryMode)) {
    setState({ loading: false });
    updateChrome();
    renderAuthScreen(repo, state, { onAuthenticated: bootstrapSession });
    return;
  }

  if (repo.mode === "supabase") {
    const group = await repo.getGroupMembership();
    if (!group) {
      setState({ loading: false, needsInviteJoin: true, group: null });
      updateChrome();
      renderAuthScreen(repo, state, { onAuthenticated: bootstrapSession });
      return;
    }
  }

  setState({ needsInviteJoin: false });
  renderAuthScreen(repo, state, { onAuthenticated: bootstrapSession });
  await loadAppData();
}

function bindGlobalListeners() {
  // Static sidebar + mobile nav buttons
  document.querySelectorAll(".sidebar [data-nav], .mobile-nav [data-nav], .topbar [data-nav]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      navigate(el.dataset.nav);
    });
  });

  document.getElementById("top-avatar")?.addEventListener("click", () => navigate("profile"));
  document.getElementById("mode-pill")?.addEventListener("click", () => {
    if (state.mode === "supabase" && state.isOnline && state.pendingSyncCount > 0) {
      syncNow({ silentIfEmpty: false });
    }
  });

  window.addEventListener("offline", () => {
    setState({ isOnline: false });
    updateChrome();
    renderActivePage();
    toast("You're offline — workouts will save locally and sync later.", "error");
  });

  window.addEventListener("online", async () => {
    setState({ isOnline: true });
    updateChrome();
    if (repo && typeof repo.getPendingSyncCount === "function" && repo.getPendingSyncCount() > 0) {
      toast("Back online — syncing pending changes...");
      await syncNow({ silentIfEmpty: true });
    } else {
      toast("Back online!");
      if (state.sessionUser) await loadAppData();
    }
  });

  window.addEventListener("hashchange", () => {
    const page = parseHashPage();
    if (page !== state.activePage) navigate(page, { pushHash: false });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.activePage === "chat") {
      scheduleMarkChatRead(200);
    }
  });

  // Modal close handlers
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop.open").forEach((m) => closeModal(m.id));
    }
  });

  document.getElementById("confirm-modal-ok")?.addEventListener("click", async () => {
    closeModal("confirm-modal");
    if (typeof confirmCallback === "function") {
      const fn = confirmCallback;
      confirmCallback = null;
      await fn();
    }
  });

  // Edit Targets modal submit (core 4 + active custom exercises)
  document.getElementById("targets-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const editableExercises = getAllExercises(state.customExercises, { includeArchived: false });
      const updates = editableExercises.map((ex) => {
        const val = Math.max(ex.minValue, Math.round(Number(document.getElementById(`modal-val-${ex.key}`).value) || ex.defaultTarget));
        const sets = ex.key === "pushups"
          ? 1
          : Math.max(1, Math.min(5, Number(document.getElementById(`modal-sets-${ex.key}`).value) || ex.defaultSets));
        const cap = Math.max(val, Math.round(Number(document.getElementById(`modal-cap-${ex.key}`).value) || ex.defaultCap));
        const existing = getTargetByKey(ex.key);
        return {
          exercise_key: ex.key,
          starting_value: existing?.starting_value ?? val,
          starting_sets: existing?.starting_sets ?? sets,
          current_value: val,
          current_sets: sets,
          max_cap: cap
        };
      });
      await repo.saveTargetsBatch(updates, { reason: "manual_edit", effectiveDate: state.todayStr });
      closeModal("targets-modal");
      toast("Targets saved.");
      await loadAppData();
    } catch (err) {
      toast(err.message || "Could not save targets.", "error");
    }
  });

  // Add / Edit Custom Exercise modal events
  document.getElementById("ce-unit")?.addEventListener("change", () => {
    const unit = document.getElementById("ce-unit")?.value;
    const valEl = document.getElementById("ce-value");
    const capEl = document.getElementById("ce-cap");
    if (unit === "seconds") {
      if (valEl && Number(valEl.value) === 10) valEl.value = "30";
      if (capEl && Number(capEl.value) === 50) capEl.value = "180";
    } else {
      if (valEl && Number(valEl.value) === 30) valEl.value = "10";
      if (capEl && Number(capEl.value) === 180) capEl.value = "50";
    }
    syncCustomExerciseFormUnitUI();
  });

  document.getElementById("ce-schedule")?.addEventListener("change", () => {
    const id = document.getElementById("ce-id")?.value;
    if (id) return; // Don't overwrite sets when editing an existing exercise
    const sched = document.getElementById("ce-schedule")?.value;
    const setsEl = document.getElementById("ce-sets");
    if (setsEl) setsEl.value = sched === "daily" ? "1" : "3";
  });

  document.getElementById("custom-exercise-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById("ce-submit-btn");
    if (submitBtn) submitBtn.disabled = true;
    try {
      const id = document.getElementById("ce-id").value.trim();
      const label = document.getElementById("ce-label").value.trim();
      const unit = document.getElementById("ce-unit").value;
      const schedule = document.getElementById("ce-schedule").value;
      const value = Number(document.getElementById("ce-value").value);
      const sets = Number(document.getElementById("ce-sets").value);
      const cap = Number(document.getElementById("ce-cap").value);

      if (id) {
        await repo.updateCustomExercise(id, {
          label,
          schedule,
          icon: selectedCustomIcon,
          current_value: value,
          current_sets: sets,
          max_cap: cap,
          effectiveDate: state.todayStr
        });
        toast("Custom exercise updated.");
      } else {
        await repo.createCustomExercise({
          label,
          unit,
          schedule,
          icon: selectedCustomIcon,
          starting_value: value,
          starting_sets: sets,
          max_cap: cap,
          effectiveDate: state.todayStr
        });
        toast(`Added "${label}" to your routine!`);
      }
      closeModal("custom-exercise-modal");
      await loadAppData();
    } catch (err) {
      toast(err.message || "Could not save custom exercise.", "error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

async function init() {
  bindGlobalListeners();
  const initialPage = parseHashPage();
  state.activePage = initialPage;
  navigate(initialPage, { pushHash: false });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((err) => {
      console.warn("Service worker registration skipped:", err);
    });
  }

  repo = await getRepository();
  repo.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      setState({ isRecoveryMode: true });
      renderAuthScreen(repo, state, { onAuthenticated: bootstrapSession });
    }
  });

  await bootstrapSession();
  if (state.isOnline && typeof repo.getPendingSyncCount === "function" && repo.getPendingSyncCount() > 0) {
    await syncNow({ silentIfEmpty: true });
  }
}

init().catch((err) => {
  console.error("Bootstrap error:", err);
  toast("Failed to initialize app.", "error");
});
