// 2027 Calisthenics Challenge — Service Worker (Phase 8: Offline PWA)
// Caches app shell files for fast & offline launches while keeping Supabase API/Auth live.

const CACHE_NAME = "calisthenics-2027-shell-v11";
const SUPABASE_ESM_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/+esm";

const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.json",
  "./icons/icon.svg",
  "./js/config.js",
  "./js/app.js",
  "./js/state.js",
  "./js/push.js",
  "./js/domain/constants.js",
  "./js/domain/exercises.js",
  "./js/domain/dates.js",
  "./js/domain/progression.js",
  "./js/domain/stats.js",
  "./js/domain/achievements.js",
  "./js/domain/chat.js",
  "./js/data/repository.js",
  "./js/data/demoAdapter.js",
  "./js/data/supabaseAdapter.js",
  "./js/data/offlineQueue.js",
  "./js/data/offlineWrapper.js",
  "./js/ui/components.js",
  "./js/ui/authView.js",
  "./js/ui/onboardingView.js",
  "./js/ui/homeView.js",
  "./js/ui/workoutView.js",
  "./js/ui/progressView.js",
  "./js/ui/leaderboardView.js",
  "./js/ui/chatView.js",
  "./js/ui/profileView.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL_ASSETS);
      // Best-effort pre-cache of pinned Supabase ESM client for offline boot
      try {
        const res = await fetch(SUPABASE_ESM_URL, { mode: "cors" });
        if (res.ok) await cache.put(SUPABASE_ESM_URL, res);
      } catch {
        // Non-fatal during install (e.g. offline install or blocked CDN)
      }
      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isCdnAsset(url) {
  return (
    url.hostname === "cdn.jsdelivr.net" ||
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com"
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept or cache Supabase API / Auth traffic
  if (url.hostname.endsWith(".supabase.co")) return;

  // CDN & font assets: Cache-First with Network Fallback & Cache Fill
  if (isCdnAsset(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && (fresh.ok || fresh.type === "opaque")) {
          await cache.put(req, fresh.clone());
        }
        return fresh;
      })
    );
    return;
  }

  // Same-origin app shell: Network-First with Cache Fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.status === 200) {
            await cache.put(req, fresh.clone());
          }
          return fresh;
        } catch {
          const cached = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
          if (cached) return cached;
          if (req.mode === "navigate") {
            return (await cache.match("./index.html")) || (await cache.match("./"));
          }
          return Response.error();
        }
      })
    );
  }
});

// ---------------------------------------------------------------------------
// Web Push Notifications (Group Chat)
// ---------------------------------------------------------------------------
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "New message in Group Chat" };
  }

  const title = payload.title || "2027 Challenge · Group Chat";
  const options = {
    body: payload.body || "You have a new message.",
    icon: "./icons/icon.svg",
    badge: "./icons/icon.svg",
    tag: payload.tag || "chat-group",
    renotify: true,
    data: {
      url: payload.url || "./#chat",
      messageId: payload.messageId || null
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "./#chat";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.focus();
          if ("navigate" in client) {
            client.navigate(targetUrl).catch(() => {});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
