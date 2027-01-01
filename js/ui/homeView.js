// Home dashboard view: countdown / Day XXX/365, progression prompts, today's targets, weekly rhythm.

import { formatRelativeTime, getMessagePreviewText } from "../domain/chat.js";
import { DEFAULT_STRENGTH_DAYS, EXERCISE_LIST, WEEKDAYS } from "../domain/constants.js";
import {
  formatFullDate,
  getChallengePhase,
  getIsoWeekday,
  getWeekBounds,
  isDeloadWeek
} from "../domain/dates.js";
import { getExerciseMeta, normalizeCustomExercise } from "../domain/exercises.js";
import { getEffectiveTarget } from "../domain/progression.js";
import { getInitial, getLogForDateAndExercise, getTargetByKey } from "../state.js";
import { escapeHtml } from "./components.js";

export function renderHomeView(state, handlers) {
  const container = document.getElementById("page-home");
  if (!container) return;

  const today = state.todayStr;
  const phase = getChallengePhase(today);
  const strengthDays = state.profile?.strength_days || DEFAULT_STRENGTH_DAYS;
  const todayIso = getIsoWeekday(today);
  const isTodayStrength = strengthDays.includes(todayIso);
  const deloadActive = isDeloadWeek(phase.challengeWeek, state.profile?.deload_enabled !== false);
  const stats = state.userStats || {
    consistency_pct: 0,
    improvement_pct: 0,
    pushup_streak: 0,
    active_days: 0
  };

  let counterLabel = "CHALLENGE DAY";
  let counterValue = `${String(phase.dayNumber).padStart(3, "0")}<span>/${phase.totalDays}</span>`;
  if (phase.phase === "prelaunch") {
    counterLabel = "STARTS IN";
    counterValue = `${String(phase.daysUntilStart).padStart(2, "0")}<span> ${phase.daysUntilStart === 1 ? "DAY" : "DAYS"}</span>`;
  } else if (phase.phase === "archive") {
    counterLabel = "2027 COMPLETE";
    counterValue = `365<span>/365</span>`;
  }

  const offlineBanner =
    state.mode === "supabase" && (!state.isOnline || state.pendingSyncCount > 0)
      ? `
      <div class="banner warn">
        <div>
          <strong>${!state.isOnline ? "Offline mode — cached data shown" : `${state.pendingSyncCount} offline ${state.pendingSyncCount === 1 ? "change" : "changes"} waiting to sync`}</strong>
          <span>${!state.isOnline ? "You can still log or edit workouts. Everything saves locally and syncs automatically when you reconnect." : "You're back online. Sync now to update your group leaderboard."}</span>
        </div>
        ${state.isOnline ? `<button type="button" class="primary-button btn-sm" id="home-sync-now">Sync now</button>` : `<span class="tag warn">OFFLINE</span>`}
      </div>`
      : "";

  const prelaunchBanner =
    phase.phase === "prelaunch"
      ? `
      <div class="banner info">
        <div>
          <strong>Pre-launch warm-up (${phase.daysUntilStart} ${phase.daysUntilStart === 1 ? "day" : "days"} until Jan 1, 2027)</strong>
          <span>Use this week to dial in your starting targets and test optional <em>practice</em> workouts — practice logs are automatically excluded from official 2027 standings.</span>
        </div>
        <button type="button" class="secondary-button btn-sm" data-nav="workout">Try practice log →</button>
      </div>`
      : "";

  const deloadBanner = deloadActive
    ? `
      <div class="banner deload">
        <div>
          <strong>Week ${phase.challengeWeek} · Optional Deload Week (~75% targets)</strong>
          <span>Recovery weeks help joints and tendons adapt so you stay strong all year. Full credit counts toward consistency and streaks!</span>
        </div>
        <button type="button" class="secondary-button btn-sm" data-nav="profile">Manage setting</button>
      </div>`
    : "";

  const suggestionsHtml = (state.suggestions || []).length
    ? `<div class="suggestion-stack">
        ${state.suggestions
          .map((s) => {
            const ex = getExerciseMeta(s.exercise_key, state.customExercises);
            if (!ex) return "";
            return `
              <article class="suggestion-card">
                <div>
                  <span class="tag ok">${ex.isCustom ? "CUSTOM · " : ""}PROGRESSION READY</span>
                  <h3>${escapeHtml(ex.label)}: ${s.current_value} → ${s.suggested_value} ${escapeHtml(ex.unit)}</h3>
                  <p>${escapeHtml(s.reason)}</p>
                </div>
                <div class="suggestion-actions">
                  <button type="button" class="primary-button btn-sm" data-sug-id="${escapeHtml(s.id)}" data-sug-decision="accepted">Accept ↑</button>
                  <button type="button" class="secondary-button btn-sm" data-sug-id="${escapeHtml(s.id)}" data-sug-decision="maintained">Maintain</button>
                  <button type="button" class="secondary-button btn-sm" data-sug-id="${escapeHtml(s.id)}" data-sug-decision="eased_back">Ease back</button>
                </div>
              </article>`;
          })
          .join("")}
      </div>`
    : "";

  const week = getWeekBounds(today);
  const weekStripHtml = WEEKDAYS.map((day, idx) => {
    const dateStr = week.dates[idx];
    const isStrength = strengthDays.includes(day.iso);
    const isToday = dateStr === today;
    const hasLog = state.logs.some(
      (l) => l.log_date === dateStr && (l.status === "completed" || l.status === "reduced" || l.status === "rest")
    );
    return `
      <div class="week-day ${isStrength ? "strength" : ""} ${hasLog ? "logged" : ""} ${isToday ? "today" : ""}" title="${day.full} · ${isStrength ? "Strength day" : "Recovery day"}${hasLog ? " · Logged" : ""}">
        <strong>${day.short}</strong>
        <small>${isStrength ? "Strength" : "Recovery"}</small>
        <div class="week-day-indicators">
          <i class="day-dot" aria-hidden="true"></i>
          ${hasLog ? `<span class="day-logged-badge" title="Logged" aria-label="Logged">✓</span>` : ""}
        </div>
      </div>`;
  }).join("");

  const cardsHtml = EXERCISE_LIST.map((ex) => {
    const target = getTargetByKey(ex.key);
    const eff = target
      ? getEffectiveTarget(target, { isDeload: deloadActive })
      : { value: ex.defaultTarget, sets: ex.defaultSets, isDeload: false };
    const log = getLogForDateAndExercise(today, ex.key);
    const isDone = log && (log.status === "completed" || log.status === "reduced");
    const isScheduledToday = ex.isDaily || isTodayStrength;

    let badgeText = ex.frequency;
    let badgeClass = ex.isDaily ? "daily" : "";
    if (log) {
      if (log.status === "completed") { badgeText = "DONE"; badgeClass = "ok"; }
      else if (log.status === "reduced") { badgeText = "REDUCED"; badgeClass = "warn"; }
      else if (log.status === "rest") { badgeText = "REST"; badgeClass = "practice"; }
      else if (log.status === "skipped") { badgeText = "SKIPPED"; badgeClass = "danger"; }
    } else if (deloadActive) {
      badgeText = "DELOAD";
      badgeClass = "deload";
    }

    const displayVal = ex.isDaily
      ? `${eff.value} <small>reps</small>`
      : `${eff.sets}×${eff.value} <small>${ex.key === "plank" ? "sec" : "reps"}</small>`;

    return `
      <article class="exercise-card ${isDone ? "done" : ""}">
        <div class="exercise-top">
          <span class="exercise-icon ${ex.style}">${ex.icon}</span>
          <span class="tag ${badgeClass}">${badgeText}</span>
        </div>
        <div class="exercise-name">${ex.label}</div>
        <div class="exercise-value">${displayVal}</div>
        <div class="exercise-note">${isScheduledToday ? "Scheduled today" : "Next strength day"}</div>
      </article>`;
  }).join("");

  const activeCustomList = (state.customExercises || [])
    .filter((c) => c && !c.is_archived)
    .map(normalizeCustomExercise)
    .filter(Boolean);

  const customCardsHtml = activeCustomList.length
    ? `
      <div class="section-heading" style="margin-top:24px">
        <div>
          <h2>Your custom exercises</h2>
          <p>Personal additions — visible to your group, kept separate from Leaderboard standings.</p>
        </div>
        <button type="button" class="text-button" id="home-add-custom-link">+ Add custom →</button>
      </div>
      <div class="exercise-grid custom-exercise-grid">
        ${activeCustomList
          .map((ex) => {
            const target = getTargetByKey(ex.key);
            const eff = target
              ? getEffectiveTarget(target, { isDeload: deloadActive, customExercises: state.customExercises })
              : { value: ex.defaultTarget, sets: ex.defaultSets, isDeload: false };
            const log = getLogForDateAndExercise(today, ex.key);
            const isDone = log && (log.status === "completed" || log.status === "reduced");
            const isScheduledToday = ex.isDaily || ex.isAnytime || isTodayStrength;

            let badgeText = ex.frequency;
            let badgeClass = "custom";
            if (log) {
              if (log.status === "completed") { badgeText = "DONE"; badgeClass = "ok"; }
              else if (log.status === "reduced") { badgeText = "REDUCED"; badgeClass = "warn"; }
              else if (log.status === "rest") { badgeText = "REST"; badgeClass = "practice"; }
              else if (log.status === "skipped") { badgeText = "SKIPPED"; badgeClass = "danger"; }
            }

            const displayVal = eff.sets === 1
              ? `${eff.value} <small>${ex.unitShort}</small>`
              : `${eff.sets}×${eff.value} <small>${ex.unitShort}</small>`;

            return `
              <article class="exercise-card custom ${isDone ? "done" : ""}">
                <div class="exercise-top">
                  <span class="exercise-icon custom">${escapeHtml(ex.icon)}</span>
                  <span class="tag ${badgeClass}">${badgeText}</span>
                </div>
                <div class="exercise-name">${escapeHtml(ex.label)}</div>
                <div class="exercise-value">${displayVal}</div>
                <div class="exercise-note">${ex.isAnytime ? "Optional anytime" : isScheduledToday ? "Scheduled today" : "Next strength day"}</div>
              </article>`;
          })
          .join("")}
      </div>`
    : "";

  const profileName = state.profile?.display_name || "Participant";

  const latestChatMsg = [...(state.chatMessages || [])]
    .filter((m) => m && !m.deleted_at)
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))[0] || null;
  const latestChatAuthor = latestChatMsg
    ? (state.chatMembers || []).find((m) => m.user_id === latestChatMsg.user_id)?.display_name ||
      (latestChatMsg.user_id === state.profile?.id ? profileName : "Member")
    : null;
  const unreadChat = Number(state.unreadChatCount) || 0;
  const homeChatHtml = `
    <section class="panel home-chat-card" style="margin-top:18px">
      <div class="home-chat-top">
        <div class="home-chat-title">
          <div class="eyebrow">GROUP LOUNGE</div>
          <h3>Latest in Group Chat</h3>
        </div>
        <div class="home-chat-right">
          ${unreadChat > 0 ? `<span class="tag ok">${unreadChat > 99 ? "99+" : unreadChat} UNREAD</span>` : ""}
          <button type="button" class="secondary-button btn-sm" data-nav="chat">Open chat →</button>
        </div>
      </div>
      ${
        latestChatMsg
          ? `
        <button type="button" class="home-chat-preview" data-nav="chat">
          <span class="chat-avatar">${escapeHtml(getInitial(latestChatAuthor))}</span>
          <div class="home-chat-copy">
            <strong>${escapeHtml(latestChatAuthor)} <time>${escapeHtml(formatRelativeTime(latestChatMsg.created_at))}</time></strong>
            <p>${escapeHtml(getMessagePreviewText(latestChatMsg))}</p>
          </div>
        </button>`
          : `<div class="field-help" style="margin:6px 0 0">No messages yet — say hi to the group in Chat!</div>`
      }
    </section>`;

  container.innerHTML = `
    <div class="welcome-row">
      <div>
        <div class="eyebrow">${escapeHtml(formatFullDate(today))} <span class="live-dot"></span></div>
        <h1>Let's build <em>consistency.</em></h1>
        <p class="subheading">A year of showing up, getting stronger, and doing it together.</p>
      </div>
      <div class="day-counter">
        <span>${counterLabel}</span>
        <strong>${counterValue}</strong>
      </div>
    </div>

    ${offlineBanner}
    ${prelaunchBanner}
    ${deloadBanner}
    ${suggestionsHtml}

    <div class="hero-card">
      <div class="hero-copy">
        <span class="hero-kicker">${isTodayStrength ? "STRENGTH SESSION TODAY" : "DAILY PUSH-UPS &amp; RECOVERY DAY"}</span>
        <h2>Small steps.<br><span>Real progress.</span></h2>
        <p>${
          isTodayStrength
            ? "Today includes daily push-ups plus your 3 strength exercises. Keep clean form and leave reps in reserve."
            : "Take it light today — log your daily push-ups, take a guilt-free rest day, or flex-swap a strength session."
        }</p>
        <div class="hero-actions">
          <button type="button" class="primary-button" data-nav="workout">${phase.phase === "prelaunch" ? "Log practice workout" : "Log today's workout"} →</button>
          <button type="button" class="secondary-button" id="home-edit-targets">Edit targets</button>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="orbit orbit-one"></div>
        <div class="orbit orbit-two"></div>
        <div class="art-number">27</div>
        <div class="art-caption">SHOW UP<br>GET STRONGER</div>
      </div>
    </div>

    <div class="section-heading">
      <div>
        <h2>${deloadActive ? "This week's deload targets" : "Your current targets"}</h2>
        <p>Individual goals tailored to your baseline${deloadActive ? " · scaled to ~75% for recovery" : ""}.</p>
      </div>
      <div class="section-heading-actions">
        <button type="button" class="text-button" id="home-add-custom">+ Custom exercise</button>
        <button type="button" class="text-button" id="home-edit-targets-link">Edit targets →</button>
      </div>
    </div>

    <div class="exercise-grid">${cardsHtml}</div>
    ${customCardsHtml}

    <div class="bottom-grid">
      <section class="panel">
        <div class="panel-heading">
          <div>
            <h3>Weekly rhythm</h3>
            <p>Your personalized 3×/week strength schedule</p>
          </div>
          <span class="tag">${phase.phase === "prelaunch" ? "PRE-LAUNCH" : `WEEK ${String(phase.challengeWeek).padStart(2, "0")}`}</span>
        </div>
        <div class="week-strip">${weekStripHtml}</div>
        <div class="schedule-legend">
          <span><i class="legend-strength"></i> Strength day</span>
          <span><i class="legend-recovery"></i> Recovery / optional</span>
          <span><span class="legend-logged-badge" aria-hidden="true">✓</span> Logged</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div>
            <h3>Challenge profile</h3>
            <p>${state.mode === "demo" ? "Local demo mode" : escapeHtml(state.group?.name || "Private group")}</p>
          </div>
          <span class="profile-initial">${escapeHtml(getInitial(profileName))}</span>
        </div>
        <div class="profile-summary">
          <div class="profile-avatar">${escapeHtml(getInitial(profileName))}</div>
          <div>
            <strong>${escapeHtml(profileName)}</strong>
            <small>${state.group?.role === "admin" ? "Group Admin" : "Participant"} · ${state.mode === "demo" ? "Demo data" : "Synced"}</small>
          </div>
        </div>
        <div class="kpi-mini-grid">
          <div><strong>${stats.consistency_pct}%</strong><small>Consistency</small></div>
          <div><strong>${stats.pushup_streak}d</strong><small>Streak</small></div>
          <div><strong>+${stats.improvement_pct}%</strong><small>Improved</small></div>
        </div>
        <button type="button" class="secondary-button full" data-nav="profile">Manage profile →</button>
      </section>
    </div>

    ${homeChatHtml}

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>365 DAYS. BETTER TOGETHER.</span>
    </footer>
  `;

  container.querySelector("#home-sync-now")?.addEventListener("click", handlers.syncNow);
  container.querySelector("#home-edit-targets")?.addEventListener("click", handlers.openTargetsModal);
  container.querySelector("#home-edit-targets-link")?.addEventListener("click", handlers.openTargetsModal);
  container.querySelector("#home-add-custom")?.addEventListener("click", () => handlers.openCustomExerciseModal(null));
  container.querySelector("#home-add-custom-link")?.addEventListener("click", () => handlers.openCustomExerciseModal(null));

  container.querySelectorAll("[data-sug-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.resolveSuggestion(btn.dataset.sugId, btn.dataset.sugDecision);
    });
  });
}
