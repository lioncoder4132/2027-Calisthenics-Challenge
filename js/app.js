// 2027 Calisthenics Challenge — Main Entry Point & App Orchestrator (v1.0)

import { getRepository } from "./data/repository.js";
import { evaluateAchievements } from "./domain/achievements.js";
import { ACHIEVEMENT_DEFS, CHALLENGE_START, EXERCISE_LIST } from "./domain/constants.js";
import { addDays, getChallengeWeek, getWeekBounds, toLocalDateString } from "./domain/dates.js";
import { computeWeeklyProgression } from "./domain/progression.js";
import { computeUserStats } from "./domain/stats.js";
import { getInitial, getTargetByKey, setState, state } from "./state.js";
import { renderAuthScreen } from "./ui/authView.js";
import { closeModal, openModal, renderLoadingSkeleton, toast } from "./ui/components.js";
import { renderHomeView } from "./ui/homeView.js";
import { renderLeaderboardView } from "./ui/leaderboardView.js";
import { openOnboardingWizard, renderOnboardingScreen } from "./ui/onboardingView.js";
import { renderProfileView } from "./ui/profileView.js";
import { renderProgressView } from "./ui/progressView.js";
import { clearWorkoutDraft, renderWorkoutView } from "./ui/workoutView.js";

const VALID_PAGES = ["home", "workout", "progress", "leaderboard", "profile"];
const PAGE_TITLES = {
  home: "Home",
  workout: "Workout",
  progress: "Progress",
  leaderboard: "Leaderboard",
  profile: "Profile"
};

let repo = null;
let confirmCallback = null;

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
  renderActivePage();
  window.scrollTo({ top: 0, behavior: "smooth" });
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
  }
  const groupNote = document.getElementById("sidebar-group-note");
  if (groupNote && state.group) {
    groupNote.textContent = state.group.name;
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

function openTargetsModal() {
  const fieldsEl = document.getElementById("targets-modal-fields");
  if (!fieldsEl) return;

  fieldsEl.innerHTML = EXERCISE_LIST.map((ex) => {
    const t = getTargetByKey(ex.key);
    const val = t?.current_value ?? ex.defaultTarget;
    const sets = t?.current_sets ?? ex.defaultSets;
    const cap = t?.max_cap ?? ex.defaultCap;
    return `
      <div class="target-edit-group">
        <strong style="font-size:14px">${ex.label}</strong>
        <label>
          <span>Target (${ex.valueLabel})</span>
          <input type="number" id="modal-val-${ex.key}" min="${ex.minValue}" max="${ex.maxInput}" value="${val}" required>
        </label>
        ${
          ex.isDaily
            ? ""
            : `
          <label>
            <span>Sets per session</span>
            <select id="modal-sets-${ex.key}">
              ${[1, 2, 3, 4, 5].map((s) => `<option value="${s}" ${sets === s ? "selected" : ""}>${s} ${s === 1 ? "set" : "sets"}</option>`).join("")}
            </select>
          </label>`
        }
        <label>
          <span>Max progression cap</span>
          <input type="number" id="modal-cap-${ex.key}" min="${ex.minValue}" max="${ex.maxInput}" value="${cap}" required>
        </label>
      </div>`;
  }).join("");

  openModal("targets-modal", `#modal-val-${EXERCISE_LIST[0].key}`);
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
        await repo.signOut();
        setState({ sessionUser: null, group: null, profile: null, needsInviteJoin: false });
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

async function runWeeklyProgressionCheck(todayStr, profile, targets, logs) {
  if (!profile || !targets || targets.length === 0) return targets;
  // Evaluate the most recently completed ISO week only when it ends on or after Jan 1, 2027
  const prevWeekDay = addDays(todayStr, -7);
  const completedBounds = getWeekBounds(prevWeekDay);
  if (completedBounds.end < CHALLENGE_START) return targets;

  const needsEval = targets.some((t) => t.last_evaluated_week !== completedBounds.weekKey);
  if (!needsEval) return targets;

  const challengeWeek = getChallengeWeek(completedBounds.end);
  const result = computeWeeklyProgression({
    targets,
    logs,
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

    const [profile, group, rawTargets, targetHistory, logs] = await Promise.all([
      repo.getProfile(),
      repo.getGroupMembership(),
      repo.getTargets(),
      repo.getTargetHistory(),
      repo.getWorkoutLogs()
    ]);

    const targets = await runWeeklyProgressionCheck(todayStr, profile, rawTargets, logs);
    const suggestions = await repo.getPendingSuggestions();
    const [leaderboard, groupSummary] = await Promise.all([
      repo.getGroupLeaderboard(todayStr),
      repo.getGroupSummary(todayStr)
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

    setState({
      loading: false,
      todayStr,
      profile,
      group,
      targets,
      targetHistory,
      logs,
      suggestions,
      leaderboard,
      groupSummary,
      achievements,
      inviteCodes,
      userStats,
      pendingSyncCount
    });

    updateChrome();
    renderOnboardingScreen(repo, state, { onComplete: loadAppData });
    renderActivePage();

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

  // Edit Targets modal submit
  document.getElementById("targets-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const updates = EXERCISE_LIST.map((ex) => {
        const val = Math.max(ex.minValue, Math.round(Number(document.getElementById(`modal-val-${ex.key}`).value) || ex.defaultTarget));
        const sets = ex.isDaily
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
