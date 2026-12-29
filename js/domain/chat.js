// Pure chat domain helpers: mentions, link parsing, unread counts, tombstones,
// reaction grouping, formatting, share payloads, and client-side image compression.

export const QUICK_REACTIONS = ["🔥", "💪", "👏", "😂", "🙌", "❤️"];

export const EXTENDED_REACTIONS = [
  "🔥", "💪", "👏", "😂", "🙌", "❤️",
  "🎉", "🏆", "⚡", "💯", "👀", "🤯",
  "🫡", "😤", "🏋️", "🤸", "🫶", "👍"
];

export const MAX_CHAT_BODY_LENGTH = 2000;
export const MAX_CHAT_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB server bucket limit

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Splits plain message text into safe segments: plain text, http(s) links, and @mentions.
 * Caller is responsible for HTML-escaping `seg.value` and `seg.href`.
 */
export function parseMessageSegments(text) {
  const input = String(text ?? "");
  if (!input) return [];

  const tokenRegex = /(https?:\/\/[^\s<>"']+)|(^|[\s(\[{])(@[A-Za-z0-9_][A-Za-z0-9_.-]{0,31})/g;
  const segments = [];
  let lastIndex = 0;

  const pushText = (value) => {
    if (!value) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.type === "text") {
      prev.value += value;
    } else {
      segments.push({ type: "text", value });
    }
  };

  for (const match of input.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;

    if (match[1]) {
      if (idx > lastIndex) {
        pushText(input.slice(lastIndex, idx));
      }
      let rawUrl = match[1];
      let trailing = "";
      while (/[.,!?;:)\]]$/.test(rawUrl)) {
        trailing = rawUrl.slice(-1) + trailing;
        rawUrl = rawUrl.slice(0, -1);
      }
      if (isValidHttpUrl(rawUrl)) {
        segments.push({ type: "link", value: rawUrl, href: rawUrl });
      } else {
        pushText(rawUrl);
      }
      pushText(trailing);
      lastIndex = idx + match[1].length;
    } else if (match[3]) {
      const prefix = match[2] || "";
      let mention = match[3];
      let trailing = "";
      while (/[.,!?;:)\]]$/.test(mention)) {
        trailing = mention.slice(-1) + trailing;
        mention = mention.slice(0, -1);
      }
      if (idx + prefix.length > lastIndex) {
        pushText(input.slice(lastIndex, idx + prefix.length));
      }
      if (mention.length > 1) {
        segments.push({ type: "mention", value: mention });
      } else {
        pushText(mention);
      }
      pushText(trailing);
      lastIndex = idx + prefix.length + match[3].length;
    }
  }

  if (lastIndex < input.length) {
    pushText(input.slice(lastIndex));
  }
  return segments;
}

/**
 * Extracts unique user_ids for @display_name mentions in text.
 * Matches longest names first so multi-word display names resolve accurately.
 */
export function extractMentionedUserIds(text, members) {
  const input = String(text ?? "");
  if (!input || !Array.isArray(members) || members.length === 0) return [];

  const sorted = [...members]
    .filter((m) => m?.user_id && m?.display_name && String(m.display_name).trim().length > 0)
    .sort((a, b) => b.display_name.length - a.display_name.length);

  const found = new Set();
  for (const m of sorted) {
    const pattern = new RegExp(`(?:^|[\\s(\\[{])@${escapeRegex(m.display_name.trim())}(?=$|[\\s.,!?;:)\\]}])`, "i");
    if (pattern.test(input)) {
      found.add(m.user_id);
    }
  }
  return [...found];
}

/**
 * Counts unread non-deleted, non-self, non-milestone messages since lastReadAt.
 */
export function computeUnreadCount(messages, lastReadAt, currentUserId) {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  const readMs = lastReadAt ? Date.parse(lastReadAt) : 0;

  let count = 0;
  for (const m of messages) {
    if (!m || m.deleted_at) continue;
    if (m.user_id === currentUserId) continue;
    if (m.message_type === "system_milestone") continue;
    const msgMs = Date.parse(m.created_at || "") || 0;
    if (!lastReadAt || msgMs > readMs) {
      count += 1;
    }
  }
  return count;
}

/**
 * Keeps all non-deleted messages, plus deleted messages that are referenced as
 * a reply target by at least one non-deleted message (flagged `_isTombstone: true`).
 */
export function filterVisibleMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return [];

  const referencedIds = new Set();
  for (const m of messages) {
    if (m && !m.deleted_at && m.reply_to_id) {
      referencedIds.add(m.reply_to_id);
    }
  }

  return messages
    .filter((m) => m && (!m.deleted_at || referencedIds.has(m.id)))
    .map((m) => (m.deleted_at ? { ...m, _isTombstone: true } : m));
}

/**
 * Groups reaction rows for a single message by emoji.
 */
export function groupReactionsByEmoji(reactions, currentUserId, memberNameMap = new Map()) {
  if (!Array.isArray(reactions) || reactions.length === 0) return [];

  const map = new Map();
  for (const r of reactions) {
    if (!r?.emoji) continue;
    if (!map.has(r.emoji)) {
      map.set(r.emoji, { emoji: r.emoji, count: 0, reactedByMe: false, names: [] });
    }
    const bucket = map.get(r.emoji);
    bucket.count += 1;
    if (r.user_id === currentUserId) bucket.reactedByMe = true;
    const name = memberNameMap instanceof Map
      ? memberNameMap.get(r.user_id)
      : memberNameMap?.[r.user_id];
    bucket.names.push(r.user_id === currentUserId ? "You" : name || "Member");
  }

  return [...map.values()];
}

/**
 * Builds detailed reaction sheet payload for a message (iMessage-style tabs + sorted entries).
 */
export function buildReactionDetails(reactions, currentUserId, memberNameMap = new Map()) {
  if (!Array.isArray(reactions) || reactions.length === 0) {
    return {
      totalCount: 0,
      tabs: [{ key: "all", label: "All", emoji: null, count: 0 }],
      entries: []
    };
  }

  const grouped = groupReactionsByEmoji(reactions, currentUserId, memberNameMap);
  const valid = reactions.filter((r) => r?.emoji);
  const totalCount = valid.length;

  const tabs = [
    { key: "all", label: "All", emoji: null, count: totalCount },
    ...grouped.map((g) => ({
      key: g.emoji,
      label: g.emoji,
      emoji: g.emoji,
      count: g.count,
      reactedByMe: g.reactedByMe
    }))
  ];

  const entries = valid
    .map((r) => {
      const isMe = r.user_id === currentUserId;
      const rawName = memberNameMap instanceof Map
        ? memberNameMap.get(r.user_id)
        : memberNameMap?.[r.user_id];
      return {
        user_id: r.user_id,
        name: isMe ? rawName || "You" : rawName || "Member",
        isMe,
        emoji: r.emoji,
        created_at: r.created_at || null
      };
    })
    .sort((a, b) => {
      if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
      const aMs = a.created_at ? Date.parse(a.created_at) || 0 : 0;
      const bMs = b.created_at ? Date.parse(b.created_at) || 0 : 0;
      if (bMs !== aMs) return bMs - aMs;
      return a.name.localeCompare(b.name);
    });

  return { totalCount, tabs, entries };
}

export function formatChatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatRelativeTime(iso, nowMs = Date.now()) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  const d = new Date(ms);
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function formatChatDayLabel(iso, todayStr) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const dateKey = `${y}-${m}-${day}`;

  if (todayStr && dateKey === todayStr) return "Today";
  if (todayStr) {
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const yest = new Date(ty, tm - 1, td - 1);
    const yKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`;
    if (dateKey === yKey) return "Yesterday";
  }
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function getMessagePreviewText(msg) {
  if (!msg || msg.deleted_at || msg._isTombstone) return "Message removed";
  const body = String(msg.body || "").trim().replace(/\s+/g, " ");
  if (body) return body;
  if (msg.attachment_path) return "Photo";
  if (msg.message_type === "workout_share") {
    const meta = msg.metadata || {};
    const vol = meta.total_volume != null ? ` (${meta.total_volume} ${meta.unit || "reps"})` : "";
    return `Shared ${meta.exercise_label || "workout"}${vol}`;
  }
  if (msg.message_type === "achievement_share") {
    const meta = msg.metadata || {};
    return `Shared badge: ${meta.title || "Achievement"}`;
  }
  if (msg.message_type === "system_milestone") {
    const meta = msg.metadata || {};
    return meta.title || "Milestone reached!";
  }
  return "";
}

/**
 * Builds a share payload for a saved workout log.
 * IMPORTANT: Never includes `log.note` because workout notes are strictly private.
 */
export function buildWorkoutSharePayload(log, exerciseMeta) {
  const unit =
    exerciseMeta?.unitShort ||
    (exerciseMeta?.unitType === "seconds" || exerciseMeta?.key === "plank" ? "sec" : "reps");
  const sets = Array.isArray(log.set_values) ? log.set_values.map((v) => Number(v) || 0) : [];
  const totalVolume = Number(log.total_volume) || sets.reduce((a, b) => a + b, 0);
  const label = exerciseMeta?.label || log.exercise_key;

  const statusText =
    log.status === "rest"
      ? "logged a recovery rest day"
      : log.status === "reduced"
        ? `logged ${totalVolume} ${unit} (reduced)`
        : `completed ${totalVolume} ${unit}`;

  return {
    message_type: "workout_share",
    body: `${label}: ${statusText}${log.is_practice ? " (practice)" : ""}`,
    metadata: {
      exercise_key: log.exercise_key,
      exercise_label: label,
      icon: exerciseMeta?.icon || "💪",
      style: exerciseMeta?.style || "push",
      log_date: log.log_date,
      status: log.status,
      set_values: sets,
      total_volume: totalVolume,
      unit,
      is_deload: Boolean(log.is_deload),
      is_practice: Boolean(log.is_practice),
      is_custom: Boolean(exerciseMeta?.isCustom)
    }
  };
}

/**
 * Builds a share payload for an unlocked achievement.
 */
export function buildAchievementSharePayload(def) {
  return {
    message_type: "achievement_share",
    body: `Unlocked "${def.title}"!`,
    metadata: {
      achievement_key: def.key,
      title: def.title,
      description: def.description,
      icon: def.icon || "🏆"
    }
  };
}

/**
 * Client-side image compression for chat photo uploads.
 * Resizes to fit within maxDimension and outputs WebP/JPEG under the 2MB bucket limit.
 */
export async function compressChatImage(file, { maxDimension = 1280, quality = 0.82 } = {}) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Please select an image file.");
  }

  // Keep small GIFs intact to preserve animation
  if (file.type === "image/gif" && file.size <= MAX_CHAT_IMAGE_BYTES) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    });
    return {
      blob: file,
      mimeType: "image/gif",
      ext: "gif",
      dataUrl
    };
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  if (typeof bitmap.close === "function") bitmap.close();

  const tryEncode = (mime, q) =>
    new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, q));

  let mimeType = "image/jpeg";
  let ext = "jpg";
  let blob = await tryEncode(mimeType, quality);

  if (blob && blob.size > MAX_CHAT_IMAGE_BYTES) {
    blob = await tryEncode(mimeType, 0.65);
  }
  if (!blob) {
    throw new Error("Could not compress image.");
  }
  if (blob.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error("Image is still larger than 2 MB after compression. Try a smaller photo.");
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not preview image."));
    reader.readAsDataURL(blob);
  });

  return { blob, mimeType, ext, width, height, dataUrl };
}
