# Supabase Setup Guide (Phase 2B & Phase 3)

This app stays in local **Demo Mode** until you paste your Supabase credentials into `js/config.js`. Once connected, accounts, private invite-only group membership, workouts, progression, and leaderboards all sync securely via Postgres + Row Level Security (RLS).

## 1. Create Your Supabase Project

1. Sign in at <https://supabase.com> and click **New project**.
2. Pick a region close to your group and save a strong database password in a password manager.
3. Wait for the project to finish provisioning (~1–2 minutes).

## 2. Run the 4 SQL Migrations (in Order)

Open **SQL Editor → New query** in your Supabase Dashboard and run each file in full:

1. `supabase/migrations/001_schema.sql` — tables, constraints, indexes, triggers
2. `supabase/migrations/002_rls.sql` — private helper schema + strict RLS on every table
3. `supabase/migrations/003_functions.sql` — invite RPCs, admin RPCs, privacy-safe leaderboard RPCs
4. `supabase/migrations/004_seed_2027_group.sql` — creates the 2027 group + initial invite code `CALI-2027-START`

> Tip: With the Supabase plugin installed in Antigravity, you can also run these migrations and verify advisors directly via MCP once connected.

## 3. Configure Authentication URLs

In Supabase Dashboard → **Authentication → URL Configuration**:

- **Site URL**: `https://lioncoder4132.github.io/2027-Calisthenics-Challenge/`
- **Redirect URLs** (add both):
  - `https://lioncoder4132.github.io/2027-Calisthenics-Challenge/`
  - `http://localhost:8000/`

*(Optional for easier friend onboarding)* Under **Authentication → Providers → Email**:
- Decide whether **Confirm email** stays ON (recommended for production) or OFF during quick friend testing.
  - When ON, friends click the email link to confirm, then sign in and enter the invite code to join the group.

## 4. Connect the Frontend (`js/config.js`)

In Supabase Dashboard → **Project Settings → API Keys**:

1. Copy your **Project URL** (`https://<ref>.supabase.co`).
2. Copy your **Publishable key** (`sb_publishable_...`) — or legacy **anon** key.
   - **NEVER** copy or commit a `service_role` / `sb_secret_...` key!
3. Paste them into `js/config.js`:

```js
export const SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_YOUR_KEY";
```

4. Commit and push to `main` so GitHub Pages updates.

## 5. Claim Admin & Rotate the Starter Invite Code

1. Open your live GitHub Pages site.
2. Click **Join with code**, enter `CALI-2027-START`, your display name, email, and password.
3. Because you are the **first member** of the group, Postgres automatically assigns you `role = 'admin'`.
4. Complete the 2-step onboarding wizard (3 strength days + starting targets).
5. Go to **Profile → Admin · Invite codes**:
   - Create a new private invite code (e.g. your crew's real code) and optionally set a max uses limit.
   - Click **Revoke** on `CALI-2027-START`.

## 6. Two-Account Security Verification

1. Create a second test account in an incognito window using your new invite code.
2. Confirm an **invalid code** is rejected during sign-up.
3. Log a workout with a private note on Account A.
4. Confirm Account B appears on **Leaderboard** with aggregated stats, and cannot see Account A's private workout notes or raw logs.
5. Delete the test account in **Authentication → Users** before January 1, 2027.
