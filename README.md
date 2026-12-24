# 2027 Calisthenics Challenge (v1.0)

A private, invite-only, mobile-first web app for a year-long calisthenics challenge (**January 1 – December 31, 2027**). Built with zero-build vanilla HTML, CSS, and modular ES Modules for direct hosting on GitHub Pages, with an optional Supabase backend (PostgreSQL + Auth + Row Level Security).

## What's Included in v1.0 + Offline PWA (Phases 1–8)

- **Pre-Launch Countdown & Active Day Counter** (`Dec 2026` warm-up with practice logs excluded from 2027 standings → `Day 001/365` through `365/365` → archive).
- **Accounts & Private Group (Supabase Mode)** — Email/password auth, password recovery, atomic server-side invite code validation, and Admin invite code management.
- **Full Demo Mode Fallback** — Runs immediately in any browser with `localStorage` persistence and sample leaderboard peers until you paste your Supabase credentials into `js/config.js`.
- **Workout Logging** — Daily push-ups (total reps) and 3×/week strength sessions (pull-ups, parallel-bar dips, plank) with configurable `1–5` sets, customizable 3 strength days + flex-swap, 7-day backfill/edit, effort feel (`easy`, `comfortable`, `hard`, `pain`), and private notes.
- **Decoupled Progression Engine** — Suggest-and-confirm prompts after 2 consecutive successful weeks per exercise (`Accept`, `Maintain`, `Ease back`), sensible caps, pain protection, immutable `target_history`, and optional 4th-week deloads (~75% targets).
- **Fair Leaderboards, Group Milestones & Achievements** — Consistency % and Verified Improvement % as primary tabs, Streaks (with up to 2 recovery days/week preserving streaks), Total Volume, group milestones, and 7 unlockable badges.
- **Inline SVG Charts & Full Offline PWA (Phase 8)** — Last-30-day activity chart, per-exercise progression line chart, `manifest.json` + icon for Add-to-Home-Screen, Service Worker (`sw.js`) app-shell caching, offline workout logging queue with deduplication, automatic reconnect sync, and multi-device last-write-wins conflict handling.

## Run Locally

No build step or package install is required.

```bash
python -m http.server 8000
```

Open `http://localhost:8000` in your browser.

## Run Automated Unit Tests

All pure domain logic (`dates`, `progression`, `stats`, `achievements`) is covered by Node's built-in test runner:

```bash
node --test tests/*.test.mjs
```

## Project Structure

```text
2027-Calisthenics-Challenge/
├── index.html                  # App shell, 5-tab nav, modals
├── styles.css                  # Accessible dark-emerald responsive theme
├── manifest.json               # Basic Add-to-Home-Screen PWA manifest
├── icons/icon.svg              # App icon
├── js/
│   ├── config.js               # Supabase URL & publishable key slots
│   ├── app.js                  # Bootstrap, router & event wiring
│   ├── state.js                # Reactive app state
│   ├── domain/                 # Pure Node-testable challenge rules
│   ├── data/                   # Repository facade + Demo & Supabase adapters
│   └── ui/                     # Views (Auth, Onboarding, Home, Workout, Progress, Leaderboard, Profile)
├── supabase/migrations/        # Idempotent schema, strict RLS, RPCs & 2027 seed
├── docs/                       # GitHub Pages & Supabase setup guides
└── tests/                      # Unit tests (node --test)
```

## Deployment & Backend Setup

1. Publish frontend: [docs/GITHUB_PAGES_SETUP.md](docs/GITHUB_PAGES_SETUP.md)
2. Connect Supabase backend: [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)

## Roadmap After Phase 8

- **Phase 9**: Multi-participant beta test & January 1, 2027 launch.
