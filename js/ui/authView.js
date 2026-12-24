// Auth, Invite-Code Registration & Password Recovery UI.

import { escapeHtml, toast } from "./components.js";

let activeTab = "signin"; // 'signin' | 'signup' | 'forgot' | 'recovery' | 'invite_only'
let feedback = { type: "", message: "" };
let invitePreview = null;

export function setAuthMode(mode) {
  activeTab = mode;
  feedback = { type: "", message: "" };
}

export function renderAuthScreen(repo, state, { onAuthenticated }) {
  const container = document.getElementById("auth-screen");
  if (!container) return;

  const shouldShow =
    state.isRecoveryMode ||
    (state.mode === "supabase" && (!state.sessionUser || state.needsInviteJoin));

  if (!shouldShow) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  if (state.isRecoveryMode) activeTab = "recovery";
  else if (state.needsInviteJoin && state.sessionUser) activeTab = "invite_only";

  container.classList.remove("hidden");

  const feedbackHtml = feedback.message
    ? `<div class="${feedback.type === "error" ? "auth-error" : "auth-ok"}">${escapeHtml(feedback.message)}</div>`
    : "";

  let bodyHtml = "";

  if (activeTab === "recovery") {
    bodyHtml = `
      <h2 style="font:800 22px Manrope,sans-serif;margin-bottom:6px">Reset your password</h2>
      <p class="subheading" style="margin-bottom:16px">Choose a new password for your challenge account.</p>
      ${feedbackHtml}
      <form id="auth-recovery-form">
        <label class="field-label" for="recovery-password">New password</label>
        <input id="recovery-password" class="text-input" type="password" minlength="6" required placeholder="At least 6 characters">
        <div style="margin-top:16px">
          <button type="submit" class="primary-button full">Update password →</button>
        </div>
      </form>
    `;
  } else if (activeTab === "invite_only") {
    bodyHtml = `
      <h2 style="font:800 22px Manrope,sans-serif;margin-bottom:6px">Join the private group</h2>
      <p class="subheading" style="margin-bottom:16px">Enter your invite code to unlock the 2027 Calisthenics Challenge.</p>
      ${feedbackHtml}
      <form id="auth-join-form">
        <label class="field-label" for="join-name">Display name</label>
        <input id="join-name" class="text-input" maxlength="32" required placeholder="How friends see you">
        <label class="field-label" for="join-code">Invite code</label>
        <input id="join-code" class="text-input" required placeholder="e.g. CALI-2027-START" style="text-transform:uppercase">
        <div style="margin-top:16px;display:grid;gap:8px">
          <button type="submit" class="primary-button full">Join group →</button>
          <button type="button" class="secondary-button full" id="auth-signout-btn">Sign out</button>
        </div>
      </form>
    `;
  } else if (activeTab === "forgot") {
    bodyHtml = `
      <h2 style="font:800 22px Manrope,sans-serif;margin-bottom:6px">Account recovery</h2>
      <p class="subheading" style="margin-bottom:16px">We'll email you a secure link to reset your password.</p>
      ${feedbackHtml}
      <form id="auth-forgot-form">
        <label class="field-label" for="forgot-email">Email address</label>
        <input id="forgot-email" class="text-input" type="email" required placeholder="you@example.com">
        <div style="margin-top:16px;display:grid;gap:8px">
          <button type="submit" class="primary-button full">Send reset link →</button>
          <button type="button" class="text-button" data-auth-tab="signin">← Back to sign in</button>
        </div>
      </form>
    `;
  } else {
    bodyHtml = `
      <div class="auth-tabs" role="tablist">
        <button type="button" class="auth-tab ${activeTab === "signin" ? "active" : ""}" data-auth-tab="signin">Sign in</button>
        <button type="button" class="auth-tab ${activeTab === "signup" ? "active" : ""}" data-auth-tab="signup">Join with code</button>
      </div>
      ${feedbackHtml}
      ${
        activeTab === "signin"
          ? `
        <form id="auth-signin-form">
          <label class="field-label" for="signin-email">Email</label>
          <input id="signin-email" class="text-input" type="email" autocomplete="email" required placeholder="you@example.com">
          <label class="field-label" for="signin-password">Password</label>
          <input id="signin-password" class="text-input" type="password" autocomplete="current-password" required placeholder="••••••••">
          <div style="margin-top:16px;display:grid;gap:10px">
            <button type="submit" class="primary-button full">Sign in →</button>
            <button type="button" class="text-button" data-auth-tab="forgot">Forgot password?</button>
          </div>
        </form>
      `
          : `
        <form id="auth-signup-form">
          <label class="field-label" for="signup-invite">Invite code</label>
          <div style="display:flex;gap:8px">
            <input id="signup-invite" class="text-input" required placeholder="e.g. CALI-2027-START" style="text-transform:uppercase">
            <button type="button" class="secondary-button btn-sm" id="check-invite-btn">Verify</button>
          </div>
          ${invitePreview ? `<div class="field-help" style="color:${invitePreview.valid ? "#80d6a8" : "#f08a8a"}">${escapeHtml(invitePreview.text)}</div>` : `<div class="field-help">Ask your group admin for the private 2027 invite code.</div>`}
          <label class="field-label" for="signup-name">Display name</label>
          <input id="signup-name" class="text-input" maxlength="32" required placeholder="Your first name or nickname">
          <label class="field-label" for="signup-email">Email</label>
          <input id="signup-email" class="text-input" type="email" autocomplete="email" required placeholder="you@example.com">
          <label class="field-label" for="signup-password">Password</label>
          <input id="signup-password" class="text-input" type="password" autocomplete="new-password" minlength="6" required placeholder="At least 6 characters">
          <div style="margin-top:16px">
            <button type="submit" class="primary-button full">Create account &amp; join →</button>
          </div>
        </form>
      `
      }
    `;
  }

  container.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand">
        <span class="brand-mark">27</span>
        <div class="brand-copy">
          <strong>2027</strong>
          <small>CALISTHENICS CHALLENGE</small>
        </div>
      </div>
      ${bodyHtml}
    </div>
  `;

  container.querySelectorAll("[data-auth-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.authTab;
      feedback = { type: "", message: "" };
      invitePreview = null;
      renderAuthScreen(repo, state, { onAuthenticated });
    });
  });

  const signOutBtn = container.querySelector("#auth-signout-btn");
  if (signOutBtn) {
    signOutBtn.addEventListener("click", async () => {
      await repo.signOut();
      await onAuthenticated();
    });
  }

  const checkBtn = container.querySelector("#check-invite-btn");
  if (checkBtn) {
    checkBtn.addEventListener("click", async () => {
      const code = container.querySelector("#signup-invite").value.trim();
      if (!code) return;
      checkBtn.disabled = true;
      try {
        const res = await repo.checkInviteCode(code);
        invitePreview = res.valid
          ? { valid: true, text: `Valid invite for "${res.group_name}".` }
          : { valid: false, text: "Invalid, expired, or inactive invite code." };
      } catch (err) {
        invitePreview = { valid: false, text: err.message || "Could not verify code." };
      }
      renderAuthScreen(repo, state, { onAuthenticated });
    });
  }

  const signInForm = container.querySelector("#auth-signin-form");
  if (signInForm) {
    signInForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = container.querySelector("#signin-email").value.trim();
      const password = container.querySelector("#signin-password").value;
      const btn = signInForm.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await repo.signIn(email, password);
        feedback = { type: "", message: "" };
        await onAuthenticated();
      } catch (err) {
        feedback = { type: "error", message: err.message || "Sign in failed." };
        renderAuthScreen(repo, state, { onAuthenticated });
      }
    });
  }

  const signUpForm = container.querySelector("#auth-signup-form");
  if (signUpForm) {
    signUpForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const inviteCode = container.querySelector("#signup-invite").value.trim();
      const displayName = container.querySelector("#signup-name").value.trim();
      const email = container.querySelector("#signup-email").value.trim();
      const password = container.querySelector("#signup-password").value;
      const btn = signUpForm.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        const res = await repo.signUpWithInvite({ email, password, displayName, inviteCode });
        if (res.needsEmailConfirmation) {
          activeTab = "signin";
          feedback = {
            type: "ok",
            message: "Account created! Check your email to confirm, then sign in and enter your invite code."
          };
          renderAuthScreen(repo, state, { onAuthenticated });
          return;
        }
        toast("Welcome to the 2027 Challenge!");
        await onAuthenticated();
      } catch (err) {
        feedback = { type: "error", message: err.message || "Could not create account." };
        renderAuthScreen(repo, state, { onAuthenticated });
      }
    });
  }

  const forgotForm = container.querySelector("#auth-forgot-form");
  if (forgotForm) {
    forgotForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = container.querySelector("#forgot-email").value.trim();
      try {
        await repo.sendPasswordReset(email);
        feedback = { type: "ok", message: "Password reset link sent. Check your inbox." };
      } catch (err) {
        feedback = { type: "error", message: err.message || "Could not send reset email." };
      }
      renderAuthScreen(repo, state, { onAuthenticated });
    });
  }

  const joinForm = container.querySelector("#auth-join-form");
  if (joinForm) {
    joinForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const displayName = container.querySelector("#join-name").value.trim();
      const code = container.querySelector("#join-code").value.trim();
      try {
        await repo.joinGroupWithInvite(code, displayName);
        toast("Joined the private group!");
        await onAuthenticated();
      } catch (err) {
        feedback = { type: "error", message: err.message || "Could not join group." };
        renderAuthScreen(repo, state, { onAuthenticated });
      }
    });
  }

  const recoveryForm = container.querySelector("#auth-recovery-form");
  if (recoveryForm) {
    recoveryForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = container.querySelector("#recovery-password").value;
      try {
        await repo.updatePassword(password);
        toast("Password updated!");
        window.history.replaceState(null, "", window.location.pathname + "#home");
        await onAuthenticated({ clearRecovery: true });
      } catch (err) {
        feedback = { type: "error", message: err.message || "Could not update password." };
        renderAuthScreen(repo, state, { onAuthenticated });
      }
    });
  }
}
