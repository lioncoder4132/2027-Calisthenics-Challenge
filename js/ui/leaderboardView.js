// Leaderboard, Group Statistics, Milestones & Achievements view.

import { ACHIEVEMENT_DEFS } from "../domain/constants.js";
import { formatDuration } from "../domain/dates.js";
import { evaluateMilestones } from "../domain/stats.js";
import { escapeHtml, formatNumber } from "./components.js";

export function renderLeaderboardView(state, handlers) {
  const container = document.getElementById("page-leaderboard");
  if (!container) return;

  const tab = state.leaderboardTab || "consistency";
  const rows = [...(state.leaderboard || [])];
  const myId = state.profile?.id;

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
            <div class="rank-row ${isMe ? "me" : ""} ${idx < 3 ? "top" : ""}">
              <div class="rank-pos">${idx + 1}</div>
              <div class="rank-name">
                <strong>
                  ${escapeHtml(r.display_name)}
                  ${isMe ? `<span class="tag ok">YOU</span>` : ""}
                  ${r.is_demo_peer ? `<span class="tag practice">DEMO</span>` : ""}
                </strong>
                <small>${r.completed_strength_sessions || 0} strength sessions · ${r.badges_count || 0} badges</small>
              </div>
              <div class="rank-score">${score}<small>${scoreSub}</small></div>
            </div>`;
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
        <p class="subheading">Friendly competition built around consistency and personal improvement — not max volume alone.</p>
      </div>
    </div>

    ${
      state.mode === "demo"
        ? `<div class="banner info"><div><strong>Previewing with sample demo peers</strong><span>Alex, Maya, Jordan, and Sam are sample peers so you can test the leaderboard before connecting Supabase.</span></div><span class="tag practice">DEMO</span></div>`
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
          <div><h3>${tabLabels[tab]}</h3><p>${gs.member_count} participants · Private notes stay hidden</p></div>
        </div>
        <div class="rank-table">${rowsHtml}</div>
        <div class="field-help" style="margin-top:12px;margin-bottom:0">
          Recovery days (up to 2/week) preserve streaks, and Improvement % only credits targets actually completed in logged workouts.
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div><h3>Group totals &amp; milestones</h3><p>Combined 2027 effort</p></div>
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
