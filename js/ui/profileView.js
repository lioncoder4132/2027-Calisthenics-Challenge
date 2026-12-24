// Profile, Progression Settings, Account Controls & Admin Invite Code Management.

import { DEFAULT_STRENGTH_DAYS, EXERCISE_LIST, WEEKDAYS } from "../domain/constants.js";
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

    ${adminPanelHtml}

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

  container.querySelector("#pref-deload")?.addEventListener("change", (e) => {
    handlers.saveProfile({ deload_enabled: e.target.checked });
  });

  container.querySelector("#pref-weeks")?.addEventListener("change", (e) => {
    handlers.saveProfile({ weeks_to_progress: Number(e.target.value) });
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
