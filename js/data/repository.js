// Unified repository facade — automatically picks Supabase when configured,
// otherwise falls back seamlessly to local Demo Mode.

import { isSupabaseConfigured } from "../config.js";
import { createDemoAdapter } from "./demoAdapter.js";
import { createSupabaseAdapter } from "./supabaseAdapter.js";

let adapterPromise = null;

export async function getRepository() {
  if (!adapterPromise) {
    adapterPromise = isSupabaseConfigured()
      ? createSupabaseAdapter()
      : Promise.resolve(createDemoAdapter());
  }
  return adapterPromise;
}

export function getConfiguredMode() {
  return isSupabaseConfigured() ? "supabase" : "demo";
}
