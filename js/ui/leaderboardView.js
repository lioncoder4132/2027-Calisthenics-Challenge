// Leaderboard, Group Statistics, Milestones, Achievements & Member Progress Modal.

import { ACHIEVEMENT_DEFS } from "../domain/constants.js";
import { formatDuration, formatShortDate } from "../domain/dates.js";
import { getExerciseMeta, normalizeCustomExercise } from "../domain/exercises.js";
import { evaluateMilestones } from "../domain/stats.js";
import { escapeHtml, formatNumber } from "./components.js";

export function renderMemberProgressModal(memberRow, progressData, { loading = false, error = null } = {}) {
  const titleEl = document.getElementById("member-progress-title");
  const subtitleEl = document.getElementById("member-progress-subtitle");
  const bodyEl = document.getElementById("member-progress-body");
  if (!titleEl || !bodyEl) return;

  const displayName = progressData?.profile?.display_name || memberRow?.display_name || "Member";
  titleEl.textContent = displayName;
  if (subtitleEl) {
    const customCount = (progressData?.custom_exercises || []).filter((c) => !c.is_archived).length;
    subtitleEl.textContent = loading
      ? "Loading progress and recent sets..."
      : error
        ? "Could not load member details."
        : `Core 4${customCount > 0 ? ` + ${customCount} custom` : ""} · Private notes & feel stay hidden.`;
  }

  if (loading) {
    bodyEl.innerHTML = `<div class="skeleton-card" style="padding:14px 0"><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line" style="width:70%"></div></div>`;
    return;
  }

  if (error) {
    bodyEl.innerHTML = `<div class="empty-state"><strong>Unavailable</strong>${escapeHtml(error)}</div>`;
    return;
  }

  const coreTargets = progressData?.core_targets || [];
  const customExercises = progressData?.custom_exercises || [];
  const recentLogs = progressData?.recent_logs || [];

  const kpiHtml = memberRow
    ? `
      <div class="mp-kpi-grid">
        <div class="mp-kpi"><span>Consistency</span><strong>${Number(memberRow.consistency_pct || 0).toFixed(1)}%</strong></div>
        <div class="mp-kpi"><span>Improvement</span><strong>+${Number(memberRow.improvement_pct || 0).toFixed(1)}%</strong></div>
        <div class="mp-kpi"><span>Push-up streak</span><strong>${memberRow.pushup_streak || 0}d</strong></div>
        <div class="mp-kpi"><span>Strength wks</span><strong>${memberRow.strength_week_streak || 0}</strong></div>
      </div>`
    : "";

  const coreHtml = coreTargets.length
    ? coreTargets
        .map((t) => {
          const ex = getExerciseMeta(t.exercise_key);
          const targetLabel = ex.isDaily
            ? `${t.current_value} ${ex.unitShort}/day`
            : `${t.current_sets}×${t.current_value} ${ex.unitShort}`;
          const totalLabel = ex.unitType === "seconds"
            ? formatDuration(t.total_volume)
            : `${formatNumber(t.total_volume)} reps`;
          const pbLabel = t.personal_best > 0 ? `${t.personal_best} ${ex.unitShort}` : "—";
          return `
            <div class="mp-ex-card">
              <div class="mp-ex-top">
                <span class="exercise-icon ${escapeHtml(ex.style)}">${escapeHtml(ex.icon)}</span>
                <div style="min-width:0">
                  <strong>${escapeHtml(ex.label)}</strong>
                  <small>Target: ${escapeHtml(targetLabel)}</small>
                </div>
              </div>
              <div class="mp-ex-stats">
                <span>PR <b>${escapeHtml(pbLabel)}</b></span>
                <span>Total <b>${escapeHtml(totalLabel)}</b></span>
              </div>
            </div>`;
        })
        .join("")
    : `<div class="field-help">No core targets configured yet.</div>`;

  const customHtml = customExercises.length
    ? `
      <div class="mp-section">
        <div class="mp-section-head">
          <h4>Custom exercises</h4>
          <span class="tag custom">${customExercises.length}</span>
        </div>
        <div class="mp-ex-grid">
          ${customExercises
            .map((ce) => {
              const ex = normalizeCustomExercise(ce);
              const targetLabel = ce.current_value
                ? `${ce.current_sets || 1}×${ce.current_value} ${ex.unitShort}`
                : "—";
              const totalLabel = ex.unitType === "seconds"
                ? formatDuration(ce.total_volume)
                : `${formatNumber(ce.total_volume)} reps`;
              const pbLabel = ce.personal_best > 0 ? `${ce.personal_best} ${ex.unitShort}` : "—";
              return `
                <div class="mp-ex-card custom ${ce.is_archived ? "archived" : ""}">
                  <div class="mp-ex-top">
                    <span class="exercise-icon custom">${escapeHtml(ex.icon)}</span>
                    <div style="min-width:0">
                      <strong>${escapeHtml(ex.label)}</strong>
                      <small>${escapeHtml(ex.frequency)}${ce.is_archived ? " · Archived" : ""} · Target: ${escapeHtml(targetLabel)}</small>
                    </div>
                  </div>
                  <div class="mp-ex-stats">
                    <span>PR <b>${escapeHtml(pbLabel)}</b></span>
                    <span>Total <b>${escapeHtml(totalLabel)}</b></span>
                  </div>
                </div>`;
            })
            .join("")}
        </div>
      </div>`
    : "";

  const recentHtml = recentLogs.length
    ? recentLogs
        .map((l) => {
          const ex = getExerciseMeta(l.exercise_key, customExercises);
          const sets = Array.isArray(l.set_values) ? l.set_values : [];
          const setsText =
            l.status === "rest"
              ? "Recovery rest day"
              : sets.length > 0
                ? `${sets.join(" / ")} ${ex.unitShort}`
                : `${l.total_volume} ${ex.unitShort}`;
          const statusCls = l.status === "completed" ? "ok" : l.status === "reduced" ? "warn" : "practice";
          return `
            <div class="mp-log-row">
              <div class="mp-log-left">
                <span class="exercise-icon ${escapeHtml(ex.style)}">${escapeHtml(ex.icon)}</span>
                <div style="min-width:0">
                  <strong>
                    ${escapeHtml(ex.label)}
                    ${ex.isCustom ? `<span class="tag custom mp-mini-tag">CUSTOM</span>` : ""}
                  </strong>
                  <small>${escapeHtml(formatShortDate(l.log_date))} · ${escapeHtml(setsText)}</small>
                </div>
              </div>
              <div class="mp-log-tags">
                ${l.is_practice ? `<span class="tag practice">PRACTICE</span>` : ""}
                ${l.is_deload ? `<span class="tag deload">DELOAD</span>` : ""}
                <span class="tag ${statusCls}">${escapeHtml(l.status.toUpperCase())}</span>
              </div>
            </div>`;
        })
        .join("")
    : `<div class="empty-state" style="padding:16px 12px"><strong>No recent sets logged</strong>Logged workouts appear here once recorded.</div>`;

  bodyEl.innerHTML = `
    ${kpiHtml}
    <div class="mp-section">
      <div class="mp-section-head">
        <h4>Core 4 exercises</h4>
        <span class="tag ok">LEADERBOARD</span>
      </div>
      <div class="mp-ex-grid">${coreHtml}</div>
    </div>
    ${customHtml}
    <div class="mp-section">
      <div class="mp-section-head">
        <h4>Recent sets</h4>
        <small style="color:var(--muted)">Latest ${recentLogs.length}</small>
      </div>
      <div class="mp-logs-list">${recentHtml}</div>
    </div>
  `;
}

export function renderLeaderboardView(state, handlers) {
  const container = document.getElementById("page-leaderboard");
  if (!container) return;

  const tab = state.leaderboardTab || "consistency";
  const rows = [...(state.leaderboard || [])];
  const myId = state.profile?.id;

  // Count active custom exercises per member for subtle row badge
  const customCountByUser = new Map();
  for (const ce of state.groupCustomExercises || []) {
    if (!ce?.user_id || ce.is_archived) continue;
    customCountByUser.set(ce.user_id, (customCountByUser.get(ce.user_id) || 0) + 1);
  }

  const sortMap = {
    consistency: (a, b) => (Number(b.consistency_pct) || 0) - (Number(a.consistency_pct) || 0),
    improvement: (a, b) => (Number(b.improvement_pct) || 0) - (Number(a.improvement_pct) || 0),
    streaks: (a, b) => (Number(b.pushup_streak) || 0) - (Number(a.pushup_streak) || 0),
    volume: (a, b) => (Number(b.total_pushups) || 0) - (Number(a.total_pushups) || 0)
  };
  rows.sort(sortMap[tab] || sortMap.consistency);

  const tabLabels = {
    consistency: "Consistency %",
    improvement: "Improvement %",
    streaks: "Streaks",
    volume: "Total Volume"
  };

  const rowsHtml = rows.length
    ? rows
        .map((r, idx) => {
          const isMe = r.user_id === myId;
          const customCount = customCountByUser.get(r.user_id) || 0;
          let score = `${Number(r.consistency_pct || 0).toFixed(1)}%`;
          let scoreSub = "planned completed";
          if (tab === "improvement") {
            score = `+${Number(r.improvement_pct || 0).toFixed(1)}%`;
            scoreSub = "verified vs baseline";
          } else if (tab === "streaks") {
            score = `${r.pushup_streak || 0}d`;
            scoreSub = `${r.strength_week_streak || 0} wk strength`;
          } else if (tab === "volume") {
            score = formatNumber(r.total_pushups || 0);
            scoreSub = "push-ups";
          }

          return `
            <button type="button" class="rank-row clickable ${isMe ? "me" : ""} ${idx < 3 ? "top" : ""}" data-view-member="${escapeHtml(r.user_id)}" aria-label="View ${escapeHtml(r.display_name)}'s progress and recent sets">
              <div class="rank-pos">${idx + 1}</div>
              <div class="rank-name">
                <strong>
                  ${escapeHtml(r.display_name)}
                  ${isMe ? `<span class="tag ok">YOU</span>` : ""}
                  ${r.is_demo_peer ? `<span class="tag practice">DEMO</span>` : ""}
                </strong>
                <small>${r.completed_strength_sessions || 0} strength sessions · ${r.badges_count || 0} badges${customCount > 0 ? ` · ${customCount} custom` : ""}</small>
              </div>
              <div class="rank-right">
                <div class="rank-score">${score}<small>${scoreSub}</small></div>
                <span class="rank-chevron" aria-hidden="true">›</span>
              </div>
            </button>`;
        })
        .join("")
    : `<div class="empty-state"><strong>No group members yet</strong>Invite friends from Profile → Admin Group Controls.</div>`;

  const gs = state.groupSummary || {
    member_count: 1,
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

  const milestones = evaluateMilestones(gs);
  const milestoneHtml = milestones
    .slice(0, 5)
    .map(
      (m) => `
      <div class="milestone-item">
        <div class="milestone-top">
          <strong>${escapeHtml(m.label)}</strong>
          <span style="color:${m.reached ? "#80d6a8" : "var(--muted)"}">${m.reached ? "Reached!" : `${m.pct}%`}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${m.pct}%"></div></div>
      </div>`
    )
    .join("");

  const unlockedSet = new Set((state.achievements || []).map((a) => a.achievement_key));
  const badgesHtml = ACHIEVEMENT_DEFS.map((b) => {
    const unlocked = unlockedSet.has(b.key);
    return `
      <article class="badge-card ${unlocked ? "unlocked" : ""}">
        <div class="badge-icon">${b.icon}</div>
        <strong>${escapeHtml(b.title)} ${unlocked ? "✓" : ""}</strong>
        <small>${escapeHtml(b.description)}</small>
        ${unlocked ? `<button type="button" class="secondary-button btn-sm badge-share-btn" data-share-ach="${escapeHtml(b.key)}">Share</button>` : ""}
      </article>`;
  }).join("");

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <div class="eyebrow">THE GROUP</div>
        <h1>Group <em>leaderboards.</em></h1>
        <p class="subheading">Friendly competition built around core 4 consistency and improvement — tap any member to view their custom exercises &amp; recent sets.</p>
      </div>
    </div>

    ${
      state.mode === "demo"
        ? `<div class="banner info"><div><strong>Previewing with sample demo peers</strong><span>Alex, Maya, Jordan, and Sam are sample peers so you can test the leaderboard and member progress views before connecting Supabase.</span></div><span class="tag practice">DEMO</span></div>`
        : ""
    }

    <div class="tab-bar" role="tablist" aria-label="Leaderboard categories">
      ${Object.entries(tabLabels)
        .map(
          ([key, label]) =>
            `<button type="button" class="tab-btn ${tab === key ? "active" : ""}" data-lb-tab="${key}">${label}</button>`
        )
        .join("")}
    </div>

    <div class="bottom-grid" style="margin-top:0">
      <section class="panel">
        <div class="panel-heading">
          <div><h3>${tabLabels[tab]}</h3><p>${gs.member_count} participants · Tap any member to inspect progress &amp; recent sets</p></div>
        </div>
        <div class="rank-table">${rowsHtml}</div>
        <div class="field-help" style="margin-top:12px;margin-bottom:0">
          Leaderboard scores reflect the 4 core exercises only. Custom exercises stay personal and appear inside each member's progress view. Private notes stay hidden.
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div><h3>Group totals &amp; milestones</h3><p>Combined 2027 core effort</p></div>
        </div>
        <div class="kpi-mini-grid" style="border-top:0;padding-top:0">
          <div><strong>${formatNumber(gs.total_pushups)}</strong><small>Push-ups</small></div>
          <div><strong>${formatNumber(gs.total_pullups)}</strong><small>Pull-ups</small></div>
          <div><strong>${formatNumber(gs.total_dips)}</strong><small>Dips</small></div>
        </div>
        <div class="kpi-mini-grid" style="border-top:0;padding-top:0;grid-template-columns:1fr 1fr">
          <div><strong>${formatDuration(gs.total_plank_seconds)}</strong><small>Total plank time</small></div>
          <div><strong>${formatNumber(gs.completed_strength_sessions)}</strong><small>Strength sessions</small></div>
        </div>
        <div class="field-help" style="margin-top:0">
          Last 7d: ${formatNumber(gs.last_7d_pushups)} push-ups · ${gs.last_7d_sessions} sessions &nbsp;|&nbsp;
          Last 30d: ${formatNumber(gs.last_30d_pushups)} push-ups · ${gs.last_30d_sessions} sessions
        </div>
        <div class="milestone-list">${milestoneHtml}</div>
      </section>
    </div>

    <section class="panel" style="margin-top:18px">
      <div class="panel-heading">
        <div><h3>Achievements</h3><p>${unlockedSet.size} of ${ACHIEVEMENT_DEFS.length} unlocked</p></div>
      </div>
      <div class="badge-grid">${badgesHtml}</div>
    </section>

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>BETTER TOGETHER.</span>
    </footer>
  `;

  container.querySelectorAll("[data-lb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.setLeaderboardTab(btn.dataset.lbTab));
  });

  container.querySelectorAll("[data-view-member]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.openMemberProgress(btn.dataset.viewMember));
  });

  container.querySelectorAll("[data-share-ach]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const def = ACHIEVEMENT_DEFS.find((d) => d.key === btn.dataset.shareAch);
      if (!def) return;
      btn.disabled = true;
      try {
        await handlers.shareAchievementToChat(def);
      } finally {
        btn.disabled = false;
      }
    });
  });
}
