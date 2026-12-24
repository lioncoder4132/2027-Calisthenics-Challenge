# 2027 Calisthenics Challenge — Phase 1

A mobile-first dashboard and participant-profile prototype for a private, year-long calisthenics challenge.

## Included in Phase 1

- Responsive dashboard layout
- Four individual exercise targets
- Editable participant display name
- Local browser persistence using `localStorage`
- Profile page
- Navigation placeholders for leaderboard and progress
- Mobile bottom navigation

## Run locally

No build step is required.

1. Extract the ZIP.
2. Open `index.html` in a browser.

For a local development server, you can use VS Code Live Server or run:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Demo behavior and limitations

This is a frontend prototype. Profile details and targets are saved only in the current browser using `localStorage`.

The following are intentionally not implemented yet:

- Real invite-code redemption
- Secure individual accounts and authentication
- Shared participant data
- Workout logging and synchronization
- Automatic progression calculations
- Leaderboard calculations
- Admin permissions

Those require the backend and application logic planned for later phases. Do not use this demo's local profile storage as a secure account system.

## Project structure

```text
2027-calisthenics-challenge/
├── index.html
├── styles.css
├── app.js
└── README.md
```

## Next phase

Connect Supabase Auth and Postgres, add invite-only group membership, and replace the local demo profile with authenticated participant data. Configure Row Level Security before allowing real participant data.
