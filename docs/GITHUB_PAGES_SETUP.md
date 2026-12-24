# GitHub Pages Setup Guide (Phase 2A)

Your repository is initialized locally on branch `main` with `origin` pointing to `https://github.com/lioncoder4132/2027-Calisthenics-Challenge.git`.

## 1. Check the Repository on GitHub

Open <https://github.com/lioncoder4132/2027-Calisthenics-Challenge>:

- If the repo is empty (no commits yet), proceed straight to step 2.
- If GitHub already has an initial commit (like an auto-created README), run `git pull origin main --allow-unrelated-histories` first and resolve any conflicts before pushing.
- On GitHub Free, **GitHub Pages requires a public repository**. Your code contains no private keys or participant data — only put your public Supabase **Project URL** and **publishable/anon key** in `js/config.js` once Row Level Security is enabled.

## 2. Push to GitHub

From `c:\Users\Benaiah\Documents\2027-Calisthenics-Challenge`:

```powershell
git push -u origin main
```

## 3. Enable GitHub Pages

1. Go to your repo on GitHub → **Settings** → **Pages**.
2. Under **Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main`
   - **Folder**: `/ (root)`
3. Click **Save**.
4. Wait ~1 minute and open:
   `https://lioncoder4132.github.io/2027-Calisthenics-Challenge/`

## 4. Test on Desktop & Phone

- Verify all 5 tabs (`Home`, `Workout`, `Progress`, `Leaderboard`, `Profile`) load without broken icons or paths.
- On **iPhone (Safari)**: Share → **Add to Home Screen**.
- On **Android (Chrome)**: Menu → **Install app** / **Add to Home screen**.
- Note: Until you fill in `js/config.js`, the live site automatically runs in **Demo Mode** so you can share a preview safely.
