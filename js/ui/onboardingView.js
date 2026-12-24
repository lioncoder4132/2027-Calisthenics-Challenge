// First-run onboarding wizard (display name, 3 strength days, baseline targets & sets).

import { DEFAULT_STRENGTH_DAYS, EXERCISE_LIST, WEEKDAYS } from "../domain/constants.js";
import { escapeHtml, toast } from "./components.js";

let wizardOpen = false;
let step = 1;
let draft = null;

export function openOnboardingWizard(state) {
  wizardOpen = true;
  step = 1;
  const targets = {};
  for (const ex of EXERCISE_LIST) {
    const existing = state.targets.find((t) => t.exercise_key === ex.key);
    targets[ex.key] = {
      value: existing?.current_value ?? ex.defaultTarget,
      sets: existing?.current_sets ?? ex.defaultSets
    };
  }
  draft = {
    displayName: state.profile?.display_name || "",
    strengthDays: [...(state.profile?.strength_days || DEFAULT_STRENGTH_DAYS)].sort((a, b) => a - b),
    targets
  };
}

export function renderOnboardingScreen(repo, state, { onComplete }) {
  const container = document.getElementById("onboarding-screen");
  if (!container) return;

  const autoShow =
    state.profile &&
    !state.profile.onboarding_completed &&
    state.mode === "supabase" &&
    !state.needsInviteJoin &&
    !state.isRecoveryMode;

  if (!wizardOpen && !autoShow) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  if (!draft) openOnboardingWizard(state);
  container.classList.remove("hidden");

  if (step === 1) {
    container.innerHTML = `
      <div class="onboarding-card">
        <div class="step-indicator"><span class="step-dot active"></span><span class="step-dot"></span></div>
        <div class="eyebrow">WELCOME · STEP 1 OF 2</div>
        <h2 style="font:800 26px Manrope,sans-serif;margin:6px 0">Set up your <em>schedule.</em></h2>
        <p class="subheading" style="margin-bottom:18px">Pick your display name and the 3 strength days that fit your week best. You can change or flex-swap days anytime.</p>

        <label class="field-label" for="ob-name">Display name</label>
        <input id="ob-name" class="text-input" maxlength="32" value="${escapeHtml(draft.displayName)}" placeholder="Your name">

        <label class="field-label">Choose 3 strength days (selected: <span id="ob-days-count">${draft.strengthDays.length}</span>/3)</label>
        <div class="day-picker" id="ob-day-picker">
          ${WEEKDAYS.map(
            (d) => `<button type="button" class="day-pick-btn ${draft.strengthDays.includes(d.iso) ? "active" : ""}" data-iso="${d.iso}">${d.short}</button>`
          ).join("")}
        </div>
        <div class="field-help">Push-ups are daily with up to 2 guilt-free recovery days per week.</div>

        <div class="modal-actions">
          ${wizardOpen && state.profile?.onboarding_completed ? `<button type="button" class="secondary-button" id="ob-cancel">Cancel</button>` : ""}
          <button type="button" class="primary-button" id="ob-next">Next: Starting targets →</button>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-iso]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.displayName = container.querySelector("#ob-name").value;
        const iso = Number(btn.dataset.iso);
        if (draft.strengthDays.includes(iso)) {
          draft.strengthDays = draft.strengthDays.filter((x) => x !== iso);
        } else if (draft.strengthDays.length < 3) {
          draft.strengthDays = [...draft.strengthDays, iso].sort((a, b) => a - b);
        } else {
          toast("Select exactly 3 strength days (tap one off first).", "error");
          return;
        }
        renderOnboardingScreen(repo, state, { onComplete });
      });
    });

    const cancelBtn = container.querySelector("#ob-cancel");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        wizardOpen = false;
        draft = null;
        renderOnboardingScreen(repo, state, { onComplete });
      });
    }

    container.querySelector("#ob-next").addEventListener("click", () => {
      draft.displayName = container.querySelector("#ob-name").value.trim();
      if (!draft.displayName) {
        toast("Please enter a display name.", "error");
        return;
      }
      if (draft.strengthDays.length !== 3) {
        toast("Please choose exactly 3 strength days.", "error");
        return;
      }
      step = 2;
      renderOnboardingScreen(repo, state, { onComplete });
    });
  } else {
    container.innerHTML = `
      <div class="onboarding-card">
        <div class="step-indicator"><span class="step-dot active"></span><span class="step-dot active"></span></div>
        <div class="eyebrow">PERSONAL BASELINE · STEP 2 OF 2</div>
        <h2 style="font:800 26px Manrope,sans-serif;margin:6px 0">Your starting targets</h2>
        <p class="subheading" style="margin-bottom:16px">Choose comfortable targets you can complete with clean form — leave reps in reserve. Improvement is measured against your own baseline.</p>

        <form id="ob-targets-form">
          <div class="modal-fields">
            ${EXERCISE_LIST.map((ex) => {
              const cur = draft.targets[ex.key];
              return `
                <div class="target-edit-group">
                  <strong style="font-size:14px">${ex.label}</strong>
                  <label>
                    <span>Target (${ex.valueLabel})</span>
                    <input type="number" id="ob-val-${ex.key}" min="${ex.minValue}" max="${ex.maxInput}" value="${cur.value}" required>
                  </label>
                  ${
                    ex.isDaily
                      ? `<div class="field-help" style="margin:8px 0 0">Split across the day however you like.</div>`
                      : `
                    <label>
                      <span>Sets per session</span>
                      <select id="ob-sets-${ex.key}">
                        ${[1, 2, 3, 4, 5].map((s) => `<option value="${s}" ${cur.sets === s ? "selected" : ""}>${s} ${s === 1 ? "set" : "sets"}</option>`).join("")}
                      </select>
                    </label>`
                  }
                </div>`;
            }).join("")}
          </div>

          <div class="modal-actions">
            <button type="button" class="secondary-button" id="ob-back">← Back</button>
            <button type="submit" class="primary-button">Finish setup →</button>
          </div>
        </form>
      </div>
    `;

    container.querySelector("#ob-back").addEventListener("click", () => {
      step = 1;
      renderOnboardingScreen(repo, state, { onComplete });
    });

    container.querySelector("#ob-targets-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector("button[type=submit]");
      submitBtn.disabled = true;
      try {
        const targetUpdates = EXERCISE_LIST.map((ex) => {
          const val = Math.max(ex.minValue, Math.round(Number(container.querySelector(`#ob-val-${ex.key}`).value) || ex.defaultTarget));
          const sets = ex.isDaily
            ? 1
            : Math.max(1, Math.min(5, Number(container.querySelector(`#ob-sets-${ex.key}`).value) || ex.defaultSets));
          return {
            exercise_key: ex.key,
            starting_value: val,
            starting_sets: sets,
            current_value: val,
            current_sets: sets,
            max_cap: ex.defaultCap,
            consecutive_success_weeks: 0
          };
        });

        await repo.updateProfile({
          display_name: draft.displayName.slice(0, 32),
          strength_days: [...draft.strengthDays].sort((a, b) => a - b),
          onboarding_completed: true
        });
        await repo.saveTargetsBatch(targetUpdates, {
          reason: "initial",
          effectiveDate: state.todayStr
        });

        wizardOpen = false;
        draft = null;
        toast("Setup complete! You're ready for 2027.");
        await onComplete();
      } catch (err) {
        toast(err.message || "Could not save setup.", "error");
        submitBtn.disabled = false;
      }
    });
  }
}
