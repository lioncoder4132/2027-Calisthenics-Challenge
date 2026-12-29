// Profile, Progression Settings, Account Controls & Admin Invite Code Management.

import { DEFAULT_STRENGTH_DAYS, EXERCISE_LIST, WEEKDAYS } from "../domain/constants.js";
import { MAX_CUSTOM_EXERCISES, normalizeCustomExercise } from "../domain/exercises.js";
import { getTargetByKey } from "../state.js";
import { escapeHtml, toast } from "./components.js";

export function renderProfileView(state, handlers) {
  const container = document.getElementById("page-profile");
  if (!container) return;

  const profile = state.profile || {
    display_name: "Participant",
    strength_days: [...DEFAULT_STRENGTH_DAYS],
    deload_enabled: true,
    weeks_to_progress: 2
  };
  const strengthDays = [...(profile.strength_days || DEFAULT_STRENGTH_DAYS)];
  const isAdmin = state.group?.role === "admin";

  const targetRowsHtml = EXERCISE_LIST.map((ex) => {
    const t = getTargetByKey(ex.key);
    const cur = t ? (ex.isDaily ? `${t.current_value} reps/day` : `${t.current_sets}×${t.current_value} ${ex.key === "plank" ? "sec" : "reps"}`) : `${ex.defaultTarget}`;
    const start = t ? `${t.starting_value}` : `${ex.defaultTarget}`;
    const streak = t?.consecutive_success_weeks || 0;
    return `
      <div class="target-row">
        <div>
          <span>${ex.label}</span>
          <small style="display:block;color:var(--muted)">Baseline: ${start} · Cap: ${t?.max_cap ?? ex.defaultCap} · Streak: ${streak} wk</small>
        </div>
        <strong>${cur}</strong>
      </div>`;
  }).join("");

  const allCustom = state.customExercises || [];
  const activeCustom = allCustom.filter((c) => !c.is_archived);
  const archivedCustom = allCustom.filter((c) => c.is_archived);

  const customExercisesHtml = `
    <section class="panel" style="margin-top:16px">
      <div class="panel-heading">
        <div>
          <h3>Custom exercises</h3>
          <p>${activeCustom.length} of ${MAX_CUSTOM_EXERCISES} active · Visible to your group, isolated from Leaderboard scores</p>
        </div>
        <button type="button" class="primary-button btn-sm" id="prof-add-custom" ${activeCustom.length >= MAX_CUSTOM_EXERCISES ? "disabled" : ""}>+ Add exercise</button>
      </div>

      ${
        activeCustom.length
          ? `<div class="custom-manage-list">
              ${activeCustom
                .map((row) => {
                  const ex = normalizeCustomExercise(row);
                  const t = getTargetByKey(ex.key);
                  const cur = t
                    ? `${t.current_sets}×${t.current_value} ${ex.unitShort}`
                    : `${ex.defaultSets}×${ex.defaultTarget} ${ex.unitShort}`;
                  return `
                    <div class="custom-manage-row">
                      <div class="custom-manage-left">
                        <span class="exercise-icon custom">${escapeHtml(ex.icon)}</span>
                        <div style="min-width:0">
                          <strong>${escapeHtml(ex.label)}</strong>
                          <small>${escapeHtml(ex.frequency)} · Target: ${escapeHtml(cur)} · Cap: ${t?.max_cap ?? ex.defaultCap}</small>
                        </div>
                      </div>
                      <div class="custom-manage-actions">
                        <button type="button" class="secondary-button btn-sm" data-edit-custom="${escapeHtml(row.id)}">Edit</button>
                        <button type="button" class="danger-button btn-sm" data-archive-custom="${escapeHtml(row.id)}">Archive</button>
                      </div>
                    </div>`;
                })
                .join("")}
            </div>`
          : `<div class="empty-state" style="padding:18px 12px"><strong>No custom exercises yet</strong>Add personal moves like L-sit holds, dead hangs, or pistol squats.</div>`
      }

      ${
        archivedCustom.length
          ? `
        <div class="custom-archived-wrap">
          <div class="pill-label" style="margin-top:14px">Archived (${archivedCustom.length})</div>
          <div class="custom-manage-list">
            ${archivedCustom
              .map((row) => {
                const ex = normalizeCustomExercise(row);
                return `
                  <div class="custom-manage-row archived">
                    <div class="custom-manage-left">
                      <span class="exercise-icon custom" style="opacity:0.55">${escapeHtml(ex.icon)}</span>
                      <div style="min-width:0">
                        <strong>${escapeHtml(ex.label)}</strong>
                        <small>${escapeHtml(ex.unitType)} · Archived (past logs kept)</small>
                      </div>
                    </div>
                    <button type="button" class="secondary-button btn-sm" data-restore-custom="${escapeHtml(row.id)}">Restore</button>
                  </div>`;
              })
              .join("")}
          </div>
        </div>`
          : ""
      }
    </section>`;

  const adminPanelHtml = isAdmin
    ? `
      <section class="panel admin-panel">
        <div class="panel-heading">
          <div>
            <h3>Admin · Invite codes</h3>
            <p>Generate, copy, or revoke reusable invite codes for the private group</p>
          </div>
          <span class="tag ok">ADMIN</span>
        </div>

        <form id="create-invite-form" class="inline-form">
          <input class="text-input" id="new-invite-code" placeholder="CODE (e.g. CREW-2027)" required style="text-transform:uppercase">
          <input class="text-input" id="new-invite-label" placeholder="Label (optional)">
          <input class="text-input" id="new-invite-max" type="number" min="1" placeholder="Max uses">
          <button type="submit" class="primary-button">Create</button>
        </form>

        <div class="invite-list">
          ${(state.inviteCodes || [])
            .map(
              (c) => `
            <div class="invite-row">
              <div>
                <div class="invite-code-mono">${escapeHtml(c.code)}</div>
                <small style="color:var(--muted)">
                  ${c.label ? `${escapeHtml(c.label)} · ` : ""}${c.uses_count} used${c.max_uses ? ` / ${c.max_uses}` : " (reusable)"}
                </small>
              </div>
              <div style="display:flex;gap:8px;align-items:center">
                <span class="tag ${c.is_active ? "ok" : "danger"}">${c.is_active ? "ACTIVE" : "REVOKED"}</span>
                <button type="button" class="secondary-button btn-sm" data-copy-code="${escapeHtml(c.code)}">Copy</button>
                <button type="button" class="secondary-button btn-sm" data-toggle-code="${escapeHtml(c.id)}" data-toggle-active="${c.is_active ? "false" : "true"}">${c.is_active ? "Revoke" : "Activate"}</button>
              </div>
            </div>`
            )
            .join("") || `<div class="field-help">No invite codes yet.</div>`}
        </div>
      </section>`
    : "";

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <div class="eyebrow">YOUR ACCOUNT</div>
        <h1>Participant <em>profile.</em></h1>
        <p class="subheading">Manage your schedule, targets, progression preferences, and group access.</p>
      </div>
    </div>

    <div class="profile-layout">
      <section class="panel">
        <div class="panel-heading">
          <div><h3>Profile &amp; schedule</h3><p>${state.mode === "demo" ? "Stored locally in this browser" : escapeHtml(profile.email || "Synced with Supabase")}</p></div>
          <span class="tag ${state.mode === "demo" ? "practice" : "ok"}">${state.mode === "demo" ? "DEMO" : "SYNCED"}</span>
        </div>

        <label class="field-label" for="prof-display-name">Display name</label>
        <input id="prof-display-name" class="text-input" maxlength="32" value="${escapeHtml(profile.display_name)}" placeholder="Your name">

        <label class="field-label">3 preferred strength days (<span id="prof-days-count">${strengthDays.length}</span>/3)</label>
        <div class="day-picker" id="prof-day-picker">
          ${WEEKDAYS.map(
            (d) => `<button type="button" class="day-pick-btn ${strengthDays.includes(d.iso) ? "active" : ""}" data-prof-iso="${d.iso}">${d.short}</button>`
          ).join("")}
        </div>
        <div class="field-help">You can still flex-swap and log strength sessions on any day of the week.</div>

        <button type="button" class="primary-button" id="save-profile-btn">Save profile →</button>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div><h3>Targets &amp; progression</h3><p>Safe, individualized progression settings</p></div>
        </div>

        <div class="target-list">${targetRowsHtml}</div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
          <button type="button" class="secondary-button" id="prof-edit-targets">Edit targets</button>
          <button type="button" class="secondary-button" id="prof-run-wizard">Run setup wizard</button>
        </div>

        <div class="toggle-row">
          <div>
            <strong>Optional 4th-week deload</strong>
            <small>Scales targets to ~75% every 4th challenge week</small>
          </div>
          <input type="checkbox" id="pref-deload" ${profile.deload_enabled !== false ? "checked" : ""}>
        </div>

        <div class="toggle-row">
          <div>
            <strong>Weeks before suggesting increase</strong>
            <small>Consecutive successful weeks per exercise</small>
          </div>
          <select id="pref-weeks" class="select-input" style="width:92px;padding:7px 10px">
            ${[1, 2, 3, 4].map((w) => `<option value="${w}" ${Number(profile.weeks_to_progress || 2) === w ? "selected" : ""}>${w} wk</option>`).join("")}
          </select>
        </div>
      </section>
    </div>

    ${customExercisesHtml}
    ${adminPanelHtml}

    <section class="panel" style="margin-top:16px">
      <div class="panel-heading">
        <div><h3>Notifications</h3><p>Control daily workout reminders and group chat alerts</p></div>
        <span class="tag ${state.pushEnv?.isSubscribed ? "ok" : ""}">${state.mode === "demo" ? "DEMO" : state.pushEnv?.isSubscribed ? "PUSH ON" : "PUSH OFF"}</span>
      </div>

      <div class="toggle-row">
        <div>
          <strong>Daily challenge reminder</strong>
          <small>Sends a gentle nudge if you haven't logged today yet</small>
        </div>
        <input type="checkbox" id="pref-daily-reminder" ${profile.daily_reminder_enabled ? "checked" : ""}>
      </div>

      ${
        profile.daily_reminder_enabled
          ? `
        <div class="toggle-row">
          <div>
            <strong>Reminder time</strong>
            <small>Local time: ${escapeHtml(profile.timezone || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC") || "UTC")}</small>
          </div>
          <select id="pref-daily-reminder-time" class="select-input" style="width:136px;padding:7px 10px">
            ${Array.from({ length: 36 }, (_, i) => {
              const totalMin = 5 * 60 + i * 30;
              const h24 = Math.floor(totalMin / 60);
              const m = totalMin % 60;
              const val = `${String(h24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
              const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
              const ampm = h24 >= 12 ? "PM" : "AM";
              const label = `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
              const selected = (profile.daily_reminder_time || "18:00") === val ? "selected" : "";
              return `<option value="${val}" ${selected}>${label}</option>`;
            }).join("")}
          </select>
        </div>
        ${
          state.mode === "supabase" && !state.pushEnv?.isSubscribed
            ? `<div class="field-help" style="margin:6px 0 8px;color:var(--amber)">Enable device push notifications below to receive your daily reminder.</div>`
            : ""
        }`
          : ""
      }

      <div class="toggle-row">
        <div>
          <strong>Chat alert preference</strong>
          <small>Reactions and automatic milestone posts stay silent</small>
        </div>
        <select id="pref-chat-push-mode" class="select-input" style="width:190px;padding:7px 10px">
          <option value="mentions" ${(profile.chat_push_mode || "mentions") === "mentions" ? "selected" : ""}>Replies &amp; @mentions</option>
          <option value="all" ${profile.chat_push_mode === "all" ? "selected" : ""}>All messages</option>
          <option value="off" ${profile.chat_push_mode === "off" ? "selected" : ""}>Off</option>
        </select>
      </div>

      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px">
        ${
          state.mode === "demo"
            ? `<small style="color:var(--muted)">Device Web Push turns on when connected to live Supabase sync.</small>`
            : state.pushEnv?.isIosNeedsInstall && !state.pushEnv?.supported
              ? `<small style="color:var(--muted)">On iPhone/iPad: tap <strong>Share → Add to Home Screen</strong>, then open the installed app to enable notifications.</small>`
              : !state.pushEnv?.supported
                ? `<small style="color:var(--muted)">Web Push is not supported in this browser. Unread badges and in-app toasts remain active.</small>`
                : `
                  <button type="button" class="${state.pushEnv?.isSubscribed ? "secondary-button" : "primary-button"} btn-sm" id="prof-toggle-push">
                    ${state.pushEnv?.isSubscribed ? "Disable device push notifications" : "Enable device push notifications"}
                  </button>
                  ${state.pushEnv?.isSubscribed ? `<button type="button" class="secondary-button btn-sm" id="prof-test-push">Send test</button>` : ""}`
        }
      </div>
    </section>

    <section class="panel" style="margin-top:16px">
      <div class="panel-heading">
        <div><h3>Account &amp; tools</h3><p>${state.mode === "demo" ? "Test progression prompts or reset demo storage" : "Session and password controls"}</p></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        ${
          state.mode === "demo"
            ? `
          <button type="button" class="secondary-button" id="demo-sim-prog">Preview progression prompt</button>
          <button type="button" class="danger-button" id="demo-reset-btn">Reset demo data</button>`
            : `
          <button type="button" class="secondary-button" id="acct-reset-pw">Send password reset email</button>
          <button type="button" class="danger-button" id="acct-signout">Sign out</button>`
        }
      </div>
    </section>

    <footer>
      <span>2027 CALISTHENICS CHALLENGE</span>
      <span>YOUR PACE. YOUR PROGRESS.</span>
    </footer>
  `;

  let pickedDays = [...strengthDays];
  container.querySelectorAll("[data-prof-iso]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const iso = Number(btn.dataset.profIso);
      if (pickedDays.includes(iso)) {
        pickedDays = pickedDays.filter((x) => x !== iso);
      } else if (pickedDays.length < 3) {
        pickedDays = [...pickedDays, iso].sort((a, b) => a - b);
      } else {
        toast("Pick exactly 3 strength days (deselect one first).", "error");
        return;
      }
      container.querySelectorAll("[data-prof-iso]").forEach((el) => {
        el.classList.toggle("active", pickedDays.includes(Number(el.dataset.profIso)));
      });
      container.querySelector("#prof-days-count").textContent = String(pickedDays.length);
    });
  });

  container.querySelector("#save-profile-btn")?.addEventListener("click", () => {
    const name = container.querySelector("#prof-display-name").value.trim();
    if (!name) {
      toast("Please enter a display name.", "error");
      return;
    }
    if (pickedDays.length !== 3) {
      toast("Please select exactly 3 strength days.", "error");
      return;
    }
    handlers.saveProfile({ display_name: name.slice(0, 32), strength_days: pickedDays });
  });

  container.querySelector("#prof-edit-targets")?.addEventListener("click", handlers.openTargetsModal);
  container.querySelector("#prof-run-wizard")?.addEventListener("click", handlers.openOnboardingWizard);
  container.querySelector("#prof-add-custom")?.addEventListener("click", () => handlers.openCustomExerciseModal(null));

  container.querySelectorAll("[data-edit-custom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = (state.customExercises || []).find((c) => c.id === btn.dataset.editCustom);
      if (found) handlers.openCustomExerciseModal(found);
    });
  });

  container.querySelectorAll("[data-archive-custom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.archiveCustomExercise(btn.dataset.archiveCustom, true);
    });
  });

  container.querySelectorAll("[data-restore-custom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.archiveCustomExercise(btn.dataset.restoreCustom, false);
    });
  });

  container.querySelector("#pref-deload")?.addEventListener("change", (e) => {
    handlers.saveProfile({ deload_enabled: e.target.checked });
  });

  container.querySelector("#pref-weeks")?.addEventListener("change", (e) => {
    handlers.saveProfile({ weeks_to_progress: Number(e.target.value) });
  });

  container.querySelector("#pref-daily-reminder")?.addEventListener("change", (e) => {
    handlers.updateDailyReminder({ daily_reminder_enabled: e.target.checked });
  });

  container.querySelector("#pref-daily-reminder-time")?.addEventListener("change", (e) => {
    handlers.updateDailyReminder({ daily_reminder_time: e.target.value });
  });

  container.querySelector("#pref-chat-push-mode")?.addEventListener("change", (e) => {
    handlers.updateChatPushMode(e.target.value);
  });

  container.querySelector("#prof-toggle-push")?.addEventListener("click", () => {
    if (state.pushEnv?.isSubscribed) handlers.disablePush();
    else handlers.enablePush();
  });

  container.querySelector("#prof-test-push")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await handlers.sendTestReminder();
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector("#demo-sim-prog")?.addEventListener("click", handlers.simulateProgression);
  container.querySelector("#demo-reset-btn")?.addEventListener("click", handlers.resetDemoData);
  container.querySelector("#acct-signout")?.addEventListener("click", handlers.signOut);
  container.querySelector("#acct-reset-pw")?.addEventListener("click", handlers.sendPasswordReset);

  container.querySelector("#create-invite-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = container.querySelector("#new-invite-code").value.trim().toUpperCase();
    const label = container.querySelector("#new-invite-label").value.trim();
    const maxRaw = container.querySelector("#new-invite-max").value;
    await handlers.createInviteCode({
      code,
      label,
      max_uses: maxRaw ? Number(maxRaw) : null
    });
  });

  container.querySelectorAll("[data-copy-code]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copyCode);
        toast(`Copied ${btn.dataset.copyCode}`);
      } catch {
        toast(`Code: ${btn.dataset.copyCode}`);
      }
    });
  });

  container.querySelectorAll("[data-toggle-code]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.toggleInviteCode(btn.dataset.toggleCode, btn.dataset.toggleActive === "true");
    });
  });
}
