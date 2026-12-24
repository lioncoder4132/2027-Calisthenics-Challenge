// Unified repository facade — automatically picks Supabase when configured,
// otherwise falls back seamlessly to local Demo Mode.

import { isSupabaseConfigured } from "../config.js";
import { createDemoAdapter } from "./demoAdapter.js";
import { getLastUserId } from "./offlineQueue.js";
import { createOfflineWrapper } from "./offlineWrapper.js";
import { createSupabaseAdapter } from "./supabaseAdapter.js";

let adapterPromise = null;

async function buildLiveRepository() {
  try {
    const raw = await createSupabaseAdapter();
    return createOfflineWrapper(raw, { createAdapterFn: createSupabaseAdapter });
  } catch (err) {
    if (getLastUserId()) {
      console.warn("Supabase ESM unreachable offline — booting from cached snapshot:", err);
      return createOfflineWrapper(null, { createAdapterFn: createSupabaseAdapter });
    }
    throw err;
  }
}

export async function getRepository() {
  if (!adapterPromise) {
    adapterPromise = isSupabaseConfigured()
      ? buildLiveRepository()
      : Promise.resolve(createDemoAdapter());
  }
  return adapterPromise;
}

export function getConfiguredMode() {
  return isSupabaseConfigured() ? "supabase" : "demo";
}
