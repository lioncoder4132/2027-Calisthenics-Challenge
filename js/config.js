// 2027 Calisthenics Challenge — Runtime Configuration
//
// Leave SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY blank to run in full local Demo Mode.
// Once your Supabase project is ready (see docs/SUPABASE_SETUP.md), paste your:
//   - Project URL (e.g. "https://xyzcompany.supabase.co")
//   - Publishable key (preferred, starts with "sb_publishable_...") or legacy anon key
//
// SECURITY NOTE:
// Publishable / anon keys are designed to be public in browser apps when Row Level Security (RLS)
// is enabled on all tables (supabase/migrations/002_rls.sql).
// NEVER paste a service_role key or secret key ("sb_secret_...") into this file!

export const SUPABASE_URL = "https://erxdhndfapzprvlmprtx.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_hMu9WknsIi5sP0fXoYfj3Q_zw4U9PPA";

export {
  CHALLENGE_END,
  CHALLENGE_START,
  DEFAULT_GROUP_SLUG
} from "./domain/constants.js";

export function isSupabaseConfigured() {
  return Boolean(
    typeof SUPABASE_URL === "string" &&
    SUPABASE_URL.trim().startsWith("https://") &&
    typeof SUPABASE_PUBLISHABLE_KEY === "string" &&
    SUPABASE_PUBLISHABLE_KEY.trim().length > 20
  );
}
