// Browser Web Push subscription manager (Desktop, Android, and iOS 16.4+ PWA).

function base64UrlToUint8Array(base64Url) {
  const clean = String(base64Url || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function arrayBufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function serializeSubscription(sub) {
  const p256dh = sub.getKey ? arrayBufferToBase64Url(sub.getKey("p256dh")) : "";
  const auth = sub.getKey ? arrayBufferToBase64Url(sub.getKey("auth")) : "";
  return {
    endpoint: sub.endpoint,
    p256dh,
    auth,
    user_agent: (typeof navigator !== "undefined" ? navigator.userAgent : "").slice(0, 256)
  };
}

export async function getPushEnvironment() {
  if (typeof window === "undefined") {
    return { supported: false, permission: "denied", isIosNeedsInstall: false, isSubscribed: false, endpoint: null };
  }

  const ua = navigator.userAgent || "";
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    navigator.standalone === true;

  const hasApis = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!hasApis) {
    return {
      supported: false,
      permission: "default",
      isIosNeedsInstall: isIos && !isStandalone,
      isSubscribed: false,
      endpoint: null
    };
  }

  let existing = null;
  try {
    const reg = await navigator.serviceWorker.ready;
    existing = await reg.pushManager.getSubscription();
  } catch {
    existing = null;
  }

  return {
    supported: true,
    permission: Notification.permission,
    isIosNeedsInstall: isIos && !isStandalone,
    isSubscribed: Boolean(existing),
    endpoint: existing?.endpoint || null
  };
}

export async function enableWebPush(repo) {
  if (!repo || repo.mode !== "supabase") {
    throw new Error("Push notifications are available in live synced mode.");
  }

  const env = await getPushEnvironment();
  if (!env.supported) {
    if (env.isIosNeedsInstall) {
      throw new Error("On iPhone/iPad, tap Share → Add to Home Screen first to enable notifications.");
    }
    throw new Error("This browser does not support Web Push notifications.");
  }

  let permission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }
  if (permission !== "granted") {
    throw new Error("Notification permission was denied. You can re-enable it in browser settings.");
  }

  const publicKey = await repo.getPushVapidPublicKey();
  if (!publicKey) {
    throw new Error("Push notification key is not ready yet. Please try again.");
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(publicKey)
    });
  }

  const serialized = serializeSubscription(sub);
  await repo.savePushSubscription(serialized);
  return { subscribed: true, endpoint: serialized.endpoint };
}

export async function disableWebPush(repo) {
  const env = await getPushEnvironment();
  if (!env.supported) return { subscribed: false };

  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    if (repo && repo.mode === "supabase") {
      await repo.deletePushSubscription(endpoint).catch(() => {});
    }
  }
  return { subscribed: false };
}

export async function syncExistingPushSubscription(repo) {
  if (!repo || repo.mode !== "supabase") return;
  try {
    const env = await getPushEnvironment();
    if (!env.supported || env.permission !== "granted" || !env.isSubscribed) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await repo.savePushSubscription(serializeSubscription(sub));
  } catch {
    // Silent best-effort refresh
  }
}
