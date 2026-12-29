// Group Chat view: native challenge feed, inline replies, reactions, @mentions,
// compressed photo uploads, workout/achievement share cards, pinned banner, and push popover.

import {
  buildReactionDetails,
  compressChatImage,
  EXTENDED_REACTIONS,
  extractMentionedUserIds,
  filterVisibleMessages,
  formatChatDayLabel,
  formatChatTime,
  formatRelativeTime,
  getMessagePreviewText,
  groupReactionsByEmoji,
  MAX_CHAT_BODY_LENGTH,
  parseMessageSegments,
  QUICK_REACTIONS
} from "../domain/chat.js";
import { getInitial } from "../state.js";
import { escapeHtml, openModal, toast } from "./components.js";

const ICONS = {
  bell: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  bellOff: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  reply: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
  pin: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
  photo: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`,
  users: `<svg class="chat-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
};

// Module-level ephemeral UI state (preserved cleanly across Realtime re-renders)
const ui = {
  draftText: "",
  replyToId: null,
  editingId: null,
  pendingAttachment: null, // { blob, mimeType, ext, dataUrl }
  sending: false,
  reactionPickerFor: null,
  reactionPickerExpanded: false,
  reactionDetailsMsgId: null,
  reactionDetailsTab: "all",
  showAllPinned: false,
  showPushPopover: false,
  mentionQuery: null,
  mentionStart: -1,
  mentionActiveIdx: 0,
  highlightedId: null,
  shouldScrollToBottom: true,
  hasRenderedOnce: false,
  signedUrlCache: new Map(), // path -> url string
  pendingUrlFetches: new Set()
};

function getMemberMaps(state) {
  const nameMap = new Map();
  const roleMap = new Map();
  for (const m of state.chatMembers || []) {
    nameMap.set(m.user_id, m.display_name || "Member");
    roleMap.set(m.user_id, m.role || "member");
  }
  if (state.profile?.id && !nameMap.has(state.profile.id)) {
    nameMap.set(state.profile.id, state.profile.display_name || "You");
    roleMap.set(state.profile.id, state.group?.role || "member");
  }
  const streakMap = new Map();
  for (const r of state.leaderboard || []) {
    streakMap.set(r.user_id, Number(r.pushup_streak) || 0);
  }
  return { nameMap, roleMap, streakMap };
}

function renderBodyHtml(text) {
  const segments = parseMessageSegments(text);
  return segments
    .map((seg) => {
      if (seg.type === "link") {
        const safeHref = escapeHtml(seg.href);
        const safeVal = escapeHtml(seg.value);
        return `<a class="chat-link" href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeVal}</a>`;
      }
      if (seg.type === "mention") {
        return `<span class="chat-mention">${escapeHtml(seg.value)}</span>`;
      }
      return escapeHtml(seg.value).replace(/\n/g, "<br>");
    })
    .join("");
}

function getDateKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function findMessageById(state, id) {
  if (!id) return null;
  return (
    (state.chatMessages || []).find((m) => m.id === id) ||
    (state.chatReplyTargets || []).find((m) => m.id === id) ||
    (state.chatPinned || []).find((m) => m.id === id) ||
    null
  );
}

function openPhotoLightbox(url) {
  const img = document.getElementById("lightbox-image");
  if (!img || !url) return;
  img.src = url;
  openModal("lightbox-modal", ".lightbox-close");
}

function renderShareCardHtml(msg) {
  const meta = msg.metadata || {};
  if (msg.message_type === "workout_share") {
    const sets = Array.isArray(meta.set_values) ? meta.set_values : [];
    const setsLabel = sets.length > 1 ? sets.join(" / ") : meta.total_volume != null ? `${meta.total_volume}` : "";
    const statusCls = meta.status === "reduced" ? "warn" : meta.status === "rest" ? "practice" : "ok";
    const statusTxt =
      meta.status === "rest"
        ? "REST DAY"
        : meta.status === "reduced"
          ? "REDUCED"
          : meta.is_practice
            ? "PRACTICE"
            : "COMPLETED";
    return `
      <div class="chat-share-card workout">
        <span class="exercise-icon ${escapeHtml(meta.style || "push")}">${escapeHtml(meta.icon || "↑")}</span>
        <div class="chat-share-copy">
          <strong>${escapeHtml(meta.exercise_label || "Workout")}</strong>
          <small>${setsLabel ? `${escapeHtml(setsLabel)} ${escapeHtml(meta.unit || "reps")} · ` : ""}${escapeHtml(meta.log_date || "")}</small>
        </div>
        <span class="tag ${statusCls}">${statusTxt}</span>
      </div>`;
  }
  if (msg.message_type === "achievement_share") {
    return `
      <div class="chat-share-card achievement">
        <span class="chat-share-badge-icon">${escapeHtml(meta.icon || "🏆")}</span>
        <div class="chat-share-copy">
          <strong>${escapeHtml(meta.title || "Achievement unlocked")}</strong>
          <small>${escapeHtml(meta.description || "")}</small>
        </div>
        <span class="tag ok">BADGE</span>
      </div>`;
  }
  return "";
}

function renderReactionsHtml(msgId, msgReactions, myId, nameMap) {
  const grouped = groupReactionsByEmoji(msgReactions, myId, nameMap);
  const pickerOpen = ui.reactionPickerFor === msgId;
  const emojis = ui.reactionPickerExpanded ? EXTENDED_REACTIONS : QUICK_REACTIONS;

  const pillsHtml = grouped
    .map((g) => {
      const tip = escapeHtml(g.names.join(", "));
      return `
        <button type="button"
          class="reaction-pill ${g.reactedByMe ? "active" : ""}"
          data-rx-msg="${escapeHtml(msgId)}"
          data-rx-emoji="${escapeHtml(g.emoji)}"
          data-rx-active="${g.reactedByMe ? "true" : "false"}"
          title="${tip}">
          <span>${escapeHtml(g.emoji)}</span>
          <b>${g.count}</b>
        </button>`;
    })
    .join("");

  const pickerHtml = pickerOpen
    ? `
      <div class="reaction-picker ${ui.reactionPickerExpanded ? "expanded" : ""}" role="dialog" aria-label="Choose reaction">
        ${emojis
          .map((em) => {
            const already = grouped.some((g) => g.emoji === em && g.reactedByMe);
            return `<button type="button" class="reaction-choice ${already ? "active" : ""}" data-rx-msg="${escapeHtml(msgId)}" data-rx-emoji="${escapeHtml(em)}" data-rx-active="${already ? "true" : "false"}">${escapeHtml(em)}</button>`;
          })
          .join("")}
        <button type="button" class="reaction-expand" data-rx-expand="${escapeHtml(msgId)}" aria-label="${ui.reactionPickerExpanded ? "Show fewer emojis" : "Show more emojis"}">${ui.reactionPickerExpanded ? "−" : "⋯"}</button>
      </div>`
    : "";

  const totalReactions = (msgReactions || []).filter((r) => r?.emoji).length;
  const whoBtnHtml = totalReactions > 0
    ? `<button type="button" class="reaction-who-btn" data-rx-details-msg="${escapeHtml(msgId)}" aria-label="See who reacted (${totalReactions} total)" title="See who reacted">${ICONS.users}<span>${totalReactions}</span></button>`
    : "";

  return `
    <div class="chat-reactions">
      ${pillsHtml}
      ${whoBtnHtml}
      <button type="button" class="reaction-add-btn" data-rx-toggle="${escapeHtml(msgId)}" aria-label="Add reaction">+</button>
      ${pickerHtml}
    </div>`;
}

function renderReactionDetailsModal(state, handlers) {
  const modal = document.getElementById("reaction-details-modal");
  const subtitleEl = document.getElementById("reaction-details-subtitle");
  const tabsEl = document.getElementById("reaction-details-tabs");
  const listEl = document.getElementById("reaction-details-list");
  if (!modal || !tabsEl || !listEl || !ui.reactionDetailsMsgId) return;

  const { nameMap } = getMemberMaps(state);
  const myId = state.profile?.id;
  const msg = findMessageById(state, ui.reactionDetailsMsgId);
  const msgReactions = (state.chatReactions || []).filter((r) => r.message_id === ui.reactionDetailsMsgId);
  const details = buildReactionDetails(msgReactions, myId, nameMap);

  if (subtitleEl) {
    const preview = msg ? getMessagePreviewText(msg) : "";
    subtitleEl.textContent = preview ? `"${preview.slice(0, 80)}${preview.length > 80 ? "…" : ""}"` : "";
  }

  // Fallback to "all" if the selected emoji tab no longer has any reactions
  if (
    ui.reactionDetailsTab !== "all" &&
    !details.tabs.some((t) => t.key === ui.reactionDetailsTab)
  ) {
    ui.reactionDetailsTab = "all";
  }

  tabsEl.innerHTML = details.tabs
    .map(
      (t) => `
      <button type="button"
        role="tab"
        aria-selected="${ui.reactionDetailsTab === t.key ? "true" : "false"}"
        class="rx-tab-btn ${ui.reactionDetailsTab === t.key ? "active" : ""}"
        data-rx-tab="${escapeHtml(t.key)}">
        <span>${escapeHtml(t.label)}</span>
        <b>${t.count}</b>
      </button>`
    )
    .join("");

  const filtered =
    ui.reactionDetailsTab === "all"
      ? details.entries
      : details.entries.filter((e) => e.emoji === ui.reactionDetailsTab);

  listEl.innerHTML = filtered.length
    ? filtered
        .map(
          (entry) => `
        <div class="rx-detail-row ${entry.isMe ? "me" : ""}">
          <span class="chat-avatar sm">${escapeHtml(getInitial(entry.name))}</span>
          <div class="rx-detail-copy">
            <strong>
              ${escapeHtml(entry.name)}
              ${entry.isMe ? `<span class="tag ok rx-you-tag">YOU</span>` : ""}
            </strong>
            ${entry.created_at ? `<time>${escapeHtml(formatRelativeTime(entry.created_at))}</time>` : ""}
          </div>
          <span class="rx-detail-emoji" aria-hidden="true">${escapeHtml(entry.emoji)}</span>
          ${
            entry.isMe
              ? `<button type="button" class="chat-mini-link rx-remove-btn" data-rx-remove-emoji="${escapeHtml(entry.emoji)}">Remove</button>`
              : ""
          }
        </div>`
        )
        .join("")
    : `<div class="empty-state" style="padding:20px 12px"><strong>No reactions yet</strong>Tap + on the message to add one.</div>`;

  tabsEl.querySelectorAll("[data-rx-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.reactionDetailsTab = btn.dataset.rxTab;
      renderReactionDetailsModal(state, handlers);
    });
  });

  listEl.querySelectorAll("[data-rx-remove-emoji]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const emoji = btn.dataset.rxRemoveEmoji;
      btn.disabled = true;
      await handlers.toggleChatReaction(ui.reactionDetailsMsgId, emoji, true);
      if (modal.classList.contains("open")) {
        renderReactionDetailsModal(state, handlers);
      }
    });
  });
}

function openReactionDetails(msgId, initialTab, state, handlers) {
  ui.reactionDetailsMsgId = msgId;
  ui.reactionDetailsTab = initialTab || "all";
  renderReactionDetailsModal(state, handlers);
  openModal("reaction-details-modal");
}

function hydrateAttachments(container, state, handlers) {
  container.querySelectorAll("[data-attach-path]").forEach((imgEl) => {
    const path = imgEl.dataset.attachPath;
    if (!path) return;
    if (ui.signedUrlCache.has(path)) {
      const url = ui.signedUrlCache.get(path);
      if (url && imgEl.src !== url) {
        imgEl.src = url;
        imgEl.closest(".chat-photo-wrap")?.classList.remove("loading");
      }
      return;
    }
    if (ui.pendingUrlFetches.has(path)) return;
    ui.pendingUrlFetches.add(path);
    handlers
      .resolveChatAttachmentUrl(path)
      .then((url) => {
        ui.pendingUrlFetches.delete(path);
        if (url) {
          ui.signedUrlCache.set(path, url);
          const liveImg = container.querySelector(`[data-attach-path="${CSS.escape(path)}"]`);
          if (liveImg) {
            liveImg.src = url;
            liveImg.closest(".chat-photo-wrap")?.classList.remove("loading");
          }
        } else {
          const wrap = container.querySelector(`[data-attach-path="${CSS.escape(path)}"]`)?.closest(".chat-photo-wrap");
          if (wrap) {
            wrap.classList.remove("loading");
            wrap.innerHTML = `<span class="chat-photo-fallback">Photo unavailable offline</span>`;
          }
        }
      })
      .catch(() => {
        ui.pendingUrlFetches.delete(path);
      });
  });
}

function getFilteredMentionMembers(state) {
  if (ui.mentionQuery === null) return [];
  const q = ui.mentionQuery.toLowerCase();
  return (state.chatMembers || [])
    .filter((m) => m.user_id !== state.profile?.id && (!q || m.display_name.toLowerCase().includes(q)))
    .slice(0, 6);
}

function updateMentionStateFromInput(textarea, state) {
  const pos = textarea.selectionStart ?? textarea.value.length;
  const before = textarea.value.slice(0, pos);
  const match = before.match(/(?:^|[\s(\[{])@([A-Za-z0-9_.-]{0,24})$/);
  if (match) {
    ui.mentionQuery = match[1];
    ui.mentionStart = pos - match[1].length - 1;
    ui.mentionActiveIdx = 0;
  } else {
    ui.mentionQuery = null;
    ui.mentionStart = -1;
  }
  renderMentionDropdown(document.getElementById("page-chat"), state);
}

function renderMentionDropdown(container, state) {
  const menu = container?.querySelector("#chat-mention-menu");
  if (!menu) return;
  const matches = getFilteredMentionMembers(state);
  if (matches.length === 0) {
    menu.classList.add("hidden");
    menu.innerHTML = "";
    return;
  }
  menu.classList.remove("hidden");
  menu.innerHTML = matches
    .map(
      (m, idx) => `
      <button type="button" class="mention-option ${idx === ui.mentionActiveIdx ? "active" : ""}" data-mention-name="${escapeHtml(m.display_name)}">
        <span class="chat-avatar sm">${escapeHtml(getInitial(m.display_name))}</span>
        <strong>${escapeHtml(m.display_name)}</strong>
        ${m.role === "admin" ? `<span class="tag ok">ADMIN</span>` : ""}
      </button>`
    )
    .join("");

  menu.querySelectorAll("[data-mention-name]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      applyMention(btn.dataset.mentionName, container, state);
    });
  });
}

function applyMention(displayName, container, state) {
  const textarea = container?.querySelector("#chat-input");
  if (!textarea || ui.mentionStart < 0) return;
  const pos = textarea.selectionStart ?? textarea.value.length;
  const prefix = textarea.value.slice(0, ui.mentionStart);
  const suffix = textarea.value.slice(pos);
  const inserted = `@${displayName} `;
  textarea.value = `${prefix}${inserted}${suffix}`;
  ui.draftText = textarea.value;
  ui.mentionQuery = null;
  ui.mentionStart = -1;
  const nextPos = prefix.length + inserted.length;
  textarea.focus();
  textarea.setSelectionRange(nextPos, nextPos);
  autoResizeTextarea(textarea);
  renderMentionDropdown(container, state);
}

function autoResizeTextarea(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(132, Math.max(40, el.scrollHeight))}px`;
}

export function highlightChatMessage(messageId) {
  const target = document.getElementById(`chat-msg-${messageId}`);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  ui.highlightedId = messageId;
  target.classList.remove("chat-highlight");
  void target.offsetWidth;
  target.classList.add("chat-highlight");
  setTimeout(() => {
    target.classList.remove("chat-highlight");
    if (ui.highlightedId === messageId) ui.highlightedId = null;
  }, 1800);
}

export function scrollChatToBottom(smooth = false) {
  const feed = document.getElementById("chat-feed");
  if (!feed) return;
  ui.shouldScrollToBottom = true;
  if (smooth) {
    feed.scrollTo({ top: feed.scrollHeight, behavior: "smooth" });
  } else {
    feed.scrollTop = feed.scrollHeight;
  }
}

export function renderChatView(state, handlers, { forceScrollBottom = false, preserveDomDraft = true } = {}) {
  const container = document.getElementById("page-chat");
  if (!container) return;

  // Capture current scroll & composer focus before replacing DOM
  const existingFeed = container.querySelector("#chat-feed");
  let wasNearBottom = true;
  let prevDistFromBottom = 0;
  if (existingFeed) {
    prevDistFromBottom = existingFeed.scrollHeight - existingFeed.scrollTop - existingFeed.clientHeight;
    wasNearBottom = prevDistFromBottom < 84;
  }
  const existingInput = container.querySelector("#chat-input");
  const hadInputFocus = document.activeElement === existingInput;
  const selStart = existingInput?.selectionStart ?? null;
  const selEnd = existingInput?.selectionEnd ?? null;
  if (preserveDomDraft && existingInput && !ui.sending) {
    ui.draftText = existingInput.value;
  }

  const { nameMap, roleMap, streakMap } = getMemberMaps(state);
  const myId = state.profile?.id;
  const isAdmin = state.group?.role === "admin";
  const isOfflineLive = state.mode === "supabase" && !state.isOnline;
  const pushMode = state.profile?.chat_push_mode || "mentions";
  const pushEnv = state.pushEnv || { supported: false, permission: "default", isIosNeedsInstall: false, isSubscribed: false };

  const visibleMessages = filterVisibleMessages(state.chatMessages || []);
  const reactionsByMsg = new Map();
  for (const rx of state.chatReactions || []) {
    if (!reactionsByMsg.has(rx.message_id)) reactionsByMsg.set(rx.message_id, []);
    reactionsByMsg.get(rx.message_id).push(rx);
  }

  const pinnedList = (state.chatPinned || []).filter((m) => m.is_pinned && !m.deleted_at);
  const pinnedShown = ui.showAllPinned ? pinnedList : pinnedList.slice(0, 1);
  const pinnedHtml = pinnedList.length
    ? `
      <div class="chat-pinned-bar">
        <div class="chat-pinned-items">
          ${pinnedShown
            .map((pm) => {
              const pName = nameMap.get(pm.user_id) || "Member";
              return `
                <div class="chat-pinned-row">
                  <button type="button" class="chat-pinned-jump" data-jump-msg="${escapeHtml(pm.id)}">
                    <span class="pin-glyph">${ICONS.pin}</span>
                    <strong>${escapeHtml(pName)}:</strong>
                    <span>${escapeHtml(getMessagePreviewText(pm))}</span>
                  </button>
                  ${isAdmin ? `<button type="button" class="chat-mini-link" data-pin-msg="${escapeHtml(pm.id)}" data-pin-next="false">Unpin</button>` : ""}
                </div>`;
            })
            .join("")}
        </div>
        ${
          pinnedList.length > 1
            ? `<button type="button" class="chat-mini-link" id="toggle-all-pinned">${ui.showAllPinned ? "Show less" : `+${pinnedList.length - 1} more`}</button>`
            : ""
        }
      </div>`
    : "";

  let lastDayKey = "";
  const feedItemsHtml = visibleMessages.length
    ? visibleMessages
        .map((msg) => {
          const dayKey = getDateKey(msg.created_at);
          const dayDivider =
            dayKey && dayKey !== lastDayKey
              ? `<div class="chat-day-divider"><span>${escapeHtml(formatChatDayLabel(msg.created_at, state.todayStr))}</span></div>`
              : "";
          lastDayKey = dayKey;

          const msgReactions = reactionsByMsg.get(msg.id) || [];

          if (msg.message_type === "system_milestone" && !msg._isTombstone) {
            const meta = msg.metadata || {};
            return `
              ${dayDivider}
              <div class="chat-milestone-row" id="chat-msg-${escapeHtml(msg.id)}">
                <div class="chat-milestone-pill">
                  <span>${escapeHtml(meta.icon || "🎉")}</span>
                  <span>${escapeHtml(msg.body || meta.title || "Milestone reached!")}</span>
                  <time>${escapeHtml(formatChatTime(msg.created_at))}</time>
                </div>
                ${renderReactionsHtml(msg.id, msgReactions, myId, nameMap)}
              </div>`;
          }

          if (msg._isTombstone) {
            return `
              ${dayDivider}
              <article class="chat-msg tombstone" id="chat-msg-${escapeHtml(msg.id)}">
                <div class="chat-avatar ghost" aria-hidden="true">×</div>
                <div class="chat-msg-main">
                  <div class="chat-tombstone-text">This message was removed.</div>
                </div>
              </article>`;
          }

          const isMe = msg.user_id === myId;
          const authorName = nameMap.get(msg.user_id) || "Member";
          const authorRole = roleMap.get(msg.user_id) || "member";
          const authorStreak = streakMap.get(msg.user_id) || 0;
          const canEdit = isMe && msg.message_type === "text";
          const canDelete = isMe || isAdmin;

          let quoteHtml = "";
          if (msg.reply_to_id) {
            const target = findMessageById(state, msg.reply_to_id);
            const targetAuthor = target ? nameMap.get(target.user_id) || "Member" : "Original message";
            const targetPreview = target ? getMessagePreviewText(target) : "Message unavailable";
            quoteHtml = `
              <button type="button" class="chat-quote" data-jump-msg="${escapeHtml(msg.reply_to_id)}">
                <strong>${escapeHtml(targetAuthor)}</strong>
                <span>${escapeHtml(targetPreview)}</span>
              </button>`;
          }

          const photoHtml = msg.attachment_path
            ? `
              <div class="chat-photo-wrap ${ui.signedUrlCache.has(msg.attachment_path) ? "" : "loading"}">
                <img class="chat-photo" data-attach-path="${escapeHtml(msg.attachment_path)}" src="${escapeHtml(ui.signedUrlCache.get(msg.attachment_path) || "")}" alt="Shared photo" loading="lazy">
              </div>`
            : "";

          const shareCardHtml = renderShareCardHtml(msg);
          const bodyTextHtml =
            msg.body && msg.message_type !== "workout_share" && msg.message_type !== "achievement_share"
              ? `<div class="chat-body">${renderBodyHtml(msg.body)}</div>`
              : msg.body && (msg.message_type === "workout_share" || msg.message_type === "achievement_share")
                ? `<div class="chat-share-caption">${renderBodyHtml(msg.body)}</div>`
                : "";

          return `
            ${dayDivider}
            <article class="chat-msg ${isMe ? "me" : ""} ${msg.is_pinned ? "pinned" : ""}" id="chat-msg-${escapeHtml(msg.id)}">
              <div class="chat-avatar">${escapeHtml(getInitial(authorName))}</div>
              <div class="chat-msg-main">
                <div class="chat-msg-meta">
                  <strong>${escapeHtml(authorName)}</strong>
                  ${authorStreak > 0 ? `<span class="chat-streak-pill" title="${authorStreak}-day push-up streak">${authorStreak}d🔥</span>` : ""}
                  ${authorRole === "admin" ? `<span class="tag ok chat-role-pill">ADMIN</span>` : ""}
                  <time>${escapeHtml(formatChatTime(msg.created_at))}</time>
                  ${msg.edited_at ? `<span class="chat-edited">edited</span>` : ""}
                  ${msg.is_pinned ? `<span class="chat-pinned-tag">${ICONS.pin} pinned</span>` : ""}
                </div>

                <div class="chat-bubble">
                  ${quoteHtml}
                  ${shareCardHtml}
                  ${photoHtml}
                  ${bodyTextHtml}
                </div>

                <div class="chat-msg-footer">
                  ${renderReactionsHtml(msg.id, msgReactions, myId, nameMap)}
                  <div class="chat-actions" aria-label="Message actions">
                    <button type="button" class="chat-action-btn" data-reply-msg="${escapeHtml(msg.id)}" title="Reply">${ICONS.reply}<span>Reply</span></button>
                    ${canEdit ? `<button type="button" class="chat-action-btn" data-edit-msg="${escapeHtml(msg.id)}" title="Edit">Edit</button>` : ""}
                    ${isAdmin ? `<button type="button" class="chat-action-btn" data-pin-msg="${escapeHtml(msg.id)}" data-pin-next="${msg.is_pinned ? "false" : "true"}" title="${msg.is_pinned ? "Unpin" : "Pin"}">${msg.is_pinned ? "Unpin" : "Pin"}</button>` : ""}
                    ${canDelete ? `<button type="button" class="chat-action-btn danger" data-delete-msg="${escapeHtml(msg.id)}" title="Delete">Delete</button>` : ""}
                  </div>
                </div>
              </div>
            </article>`;
        })
        .join("")
    : `<div class="empty-state"><strong>No messages yet</strong>Say hi to the crew or share your first workout!</div>`;

  const replyTarget = ui.replyToId ? findMessageById(state, ui.replyToId) : null;
  const editTarget = ui.editingId ? findMessageById(state, ui.editingId) : null;
  const contextBarHtml = editTarget
    ? `
      <div class="chat-context-bar edit">
        <div><strong>Editing message</strong><span>${escapeHtml(getMessagePreviewText(editTarget))}</span></div>
        <button type="button" class="chat-mini-link" id="chat-cancel-context">Cancel</button>
      </div>`
    : replyTarget
      ? `
        <div class="chat-context-bar">
          <div><strong>Replying to ${escapeHtml(nameMap.get(replyTarget.user_id) || "Member")}</strong><span>${escapeHtml(getMessagePreviewText(replyTarget))}</span></div>
          <button type="button" class="chat-mini-link" id="chat-cancel-context">Cancel</button>
        </div>`
      : "";

  const attachmentBarHtml = ui.pendingAttachment
    ? `
      <div class="chat-attach-preview">
        <img src="${escapeHtml(ui.pendingAttachment.dataUrl)}" alt="Photo ready to send">
        <span>Photo attached (compressed)</span>
        <button type="button" class="chat-mini-link" id="chat-remove-attach">Remove</button>
      </div>`
    : "";

  const pushPopoverHtml = ui.showPushPopover
    ? `
      <div class="push-popover" role="dialog" aria-label="Notification settings">
        <div class="push-popover-head">
          <strong>Chat notifications</strong>
          <button type="button" class="chat-mini-link" id="close-push-popover">Close</button>
        </div>
        <div class="push-mode-pills">
          ${[
            ["mentions", "Replies & @mentions"],
            ["all", "All messages"],
            ["off", "Off"]
          ]
            .map(
              ([mode, label]) =>
                `<button type="button" class="choice-pill ${pushMode === mode ? "active" : ""}" data-push-mode="${mode}">${label}</button>`
            )
            .join("")}
        </div>
        ${
          state.mode === "demo"
            ? `<small class="push-hint">Web Push activates automatically once connected to live sync.</small>`
            : pushEnv.isIosNeedsInstall && !pushEnv.supported
              ? `<small class="push-hint">On iPhone/iPad: tap <strong>Share → Add to Home Screen</strong> to enable push alerts.</small>`
              : !pushEnv.supported
                ? `<small class="push-hint">This browser doesn't support Web Push. In-app badges &amp; toasts still work.</small>`
                : `
                  <button type="button" class="${pushEnv.isSubscribed ? "secondary-button" : "primary-button"} btn-sm full" id="chat-toggle-push-btn" style="margin-top:8px">
                    ${pushEnv.isSubscribed ? "Disable device push" : "Enable push notifications"}
                  </button>`
        }
        <small class="push-hint">Reactions and automatic milestone posts stay silent.</small>
      </div>`
    : "";

  container.innerHTML = `
    <div class="chat-header">
      <div class="chat-title-bar">
        <div class="chat-title-copy">
          <div class="eyebrow">THE GROUP</div>
          <h1>Group <em>chat.</em></h1>
        </div>
        <div class="chat-header-controls">
          <button type="button" class="secondary-button btn-sm chat-alerts-btn ${pushEnv.isSubscribed && pushMode !== "off" ? "alerts-on" : ""}" id="chat-push-bell" aria-expanded="${ui.showPushPopover ? "true" : "false"}">
            ${pushMode === "off" ? ICONS.bellOff : ICONS.bell}
            <span>${pushMode === "off" ? "Muted" : pushEnv.isSubscribed ? "Alerts on" : "Alerts"}</span>
          </button>
          ${pushPopoverHtml}
        </div>
      </div>
      <p class="subheading">${(state.chatMembers || []).length || 1} members · Wins, form checks, and daily encouragement.</p>
    </div>

    ${
      isOfflineLive
        ? `<div class="banner warn"><div><strong>Offline mode — viewing cached messages</strong><span>Reconnect to send messages, react, or upload photos.</span></div><span class="tag warn">OFFLINE</span></div>`
        : ""
    }

    <section class="panel chat-shell">
      ${pinnedHtml}

      <div class="chat-feed-wrap">
        <div class="chat-feed" id="chat-feed" role="log" aria-live="polite" aria-label="Group messages">
          ${
            state.chatHasMore
              ? `<div class="chat-load-more-wrap"><button type="button" class="secondary-button btn-sm" id="chat-load-older" ${state.chatLoadingOlder ? "disabled" : ""}>${state.chatLoadingOlder ? "Loading..." : "Load earlier messages"}</button></div>`
              : ""
          }
          ${feedItemsHtml}
        </div>
        <button type="button" class="chat-jump-latest hidden" id="chat-jump-latest">Latest ↓</button>
      </div>

      <div class="chat-composer">
        <div class="mention-menu hidden" id="chat-mention-menu" role="listbox"></div>
        ${contextBarHtml}
        ${attachmentBarHtml}
        <form id="chat-form" class="chat-form">
          <input type="file" id="chat-file-input" accept="image/*" hidden>
          <button type="button" class="chat-icon-btn" id="chat-attach-btn" title="Attach photo" aria-label="Attach photo" ${isOfflineLive || ui.editingId ? "disabled" : ""}>
            ${ICONS.photo}
          </button>
          <textarea
            id="chat-input"
            rows="1"
            maxlength="${MAX_CHAT_BODY_LENGTH}"
            placeholder="${isOfflineLive ? "Reconnect to send a message..." : ui.editingId ? "Edit your message..." : "Message the group (@ to mention)..."}"
            ${isOfflineLive ? "disabled" : ""}>${escapeHtml(ui.draftText)}</textarea>
          <button type="submit" class="primary-button chat-send-btn" ${isOfflineLive || ui.sending ? "disabled" : ""}>
            ${ui.sending ? "..." : ui.editingId ? "Save" : "Send"}
          </button>
        </form>
      </div>
    </section>
  `;

  // Restore scroll position cleanly
  const feed = container.querySelector("#chat-feed");
  const jumpBtn = container.querySelector("#chat-jump-latest");
  if (feed) {
    if (forceScrollBottom || !ui.hasRenderedOnce || wasNearBottom || ui.shouldScrollToBottom) {
      feed.scrollTop = feed.scrollHeight;
      ui.shouldScrollToBottom = false;
    } else {
      feed.scrollTop = Math.max(0, feed.scrollHeight - feed.clientHeight - prevDistFromBottom);
    }
    ui.hasRenderedOnce = true;

    const syncJumpBtn = () => {
      const dist = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
      jumpBtn?.classList.toggle("hidden", dist < 120);
    };
    syncJumpBtn();
    feed.addEventListener("scroll", syncJumpBtn, { passive: true });
  }

  jumpBtn?.addEventListener("click", () => scrollChatToBottom(true));

  // Hydrate photo URLs lazily
  hydrateAttachments(container, state, handlers);

  // Restore textarea size & cursor if focused before render
  const textarea = container.querySelector("#chat-input");
  if (textarea) {
    autoResizeTextarea(textarea);
    if (hadInputFocus && !textarea.disabled) {
      textarea.focus();
      if (preserveDomDraft && selStart != null && selEnd != null) {
        const len = textarea.value.length;
        textarea.setSelectionRange(Math.min(selStart, len), Math.min(selEnd, len));
      }
    }
  }

  // Render mention dropdown if active
  if (ui.mentionQuery !== null) {
    renderMentionDropdown(container, state);
  }

  // Header push popover events
  container.querySelector("#chat-push-bell")?.addEventListener("click", () => {
    ui.showPushPopover = !ui.showPushPopover;
    renderChatView(state, handlers);
  });
  container.querySelector("#close-push-popover")?.addEventListener("click", () => {
    ui.showPushPopover = false;
    renderChatView(state, handlers);
  });
  container.querySelectorAll("[data-push-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.updateChatPushMode(btn.dataset.pushMode);
    });
  });
  container.querySelector("#chat-toggle-push-btn")?.addEventListener("click", () => {
    if (pushEnv.isSubscribed) handlers.disablePush();
    else handlers.enablePush();
  });

  // Load older messages
  container.querySelector("#chat-load-older")?.addEventListener("click", handlers.loadOlderChatMessages);

  // Pinned toggle & jump
  container.querySelector("#toggle-all-pinned")?.addEventListener("click", () => {
    ui.showAllPinned = !ui.showAllPinned;
    renderChatView(state, handlers);
  });
  container.querySelectorAll("[data-jump-msg]").forEach((btn) => {
    btn.addEventListener("click", () => highlightChatMessage(btn.dataset.jumpMsg));
  });

  // Photo lightbox click
  container.querySelectorAll(".chat-photo").forEach((img) => {
    img.addEventListener("click", () => {
      if (img.src) openPhotoLightbox(img.src);
    });
  });

  // Reaction controls
  container.querySelectorAll("[data-rx-toggle]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.rxToggle;
      if (ui.reactionPickerFor === id) {
        ui.reactionPickerFor = null;
        ui.reactionPickerExpanded = false;
      } else {
        ui.reactionPickerFor = id;
        ui.reactionPickerExpanded = false;
      }
      renderChatView(state, handlers);
    });
  });

  container.querySelectorAll("[data-rx-expand]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      ui.reactionPickerExpanded = !ui.reactionPickerExpanded;
      renderChatView(state, handlers);
    });
  });

  container.querySelectorAll("[data-rx-msg]").forEach((btn) => {
    const msgId = btn.dataset.rxMsg;
    const emoji = btn.dataset.rxEmoji;
    const currentlyActive = btn.dataset.rxActive === "true";
    const isPill = btn.classList.contains("reaction-pill");

    let pressTimer = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;

    const clearPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };

    if (isPill) {
      btn.addEventListener("pointerdown", (e) => {
        if (e.button === 2) return;
        longPressFired = false;
        startX = e.clientX;
        startY = e.clientY;
        clearPress();
        pressTimer = setTimeout(() => {
          longPressFired = true;
          openReactionDetails(msgId, emoji, state, handlers);
        }, 420);
      });

      btn.addEventListener("pointermove", (e) => {
        if (!pressTimer) return;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
          clearPress();
        }
      });

      btn.addEventListener("pointerup", clearPress);
      btn.addEventListener("pointercancel", clearPress);
      btn.addEventListener("pointerleave", clearPress);

      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        clearPress();
        openReactionDetails(msgId, emoji, state, handlers);
      });
    }

    btn.addEventListener("click", async (e) => {
      if (longPressFired) {
        e.preventDefault();
        e.stopPropagation();
        longPressFired = false;
        return;
      }
      ui.reactionPickerFor = null;
      ui.reactionPickerExpanded = false;
      await handlers.toggleChatReaction(msgId, emoji, currentlyActive);
    });
  });

  container.querySelectorAll("[data-rx-details-msg]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openReactionDetails(btn.dataset.rxDetailsMsg, "all", state, handlers);
    });
  });

  // Live-sync open Reaction Details modal on Realtime updates
  if (
    ui.reactionDetailsMsgId &&
    document.getElementById("reaction-details-modal")?.classList.contains("open")
  ) {
    renderReactionDetailsModal(state, handlers);
  }

  // Message actions
  container.querySelectorAll("[data-reply-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.replyToId = btn.dataset.replyMsg;
      ui.editingId = null;
      renderChatView(state, handlers);
      container.querySelector("#chat-input")?.focus();
    });
  });

  container.querySelectorAll("[data-edit-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msg = findMessageById(state, btn.dataset.editMsg);
      if (!msg) return;
      ui.editingId = msg.id;
      ui.replyToId = null;
      ui.pendingAttachment = null;
      ui.draftText = msg.body || "";
      renderChatView(state, handlers, { preserveDomDraft: false });
      const inp = container.querySelector("#chat-input");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });
  });

  container.querySelectorAll("[data-pin-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handlers.togglePinChatMessage(btn.dataset.pinMsg, btn.dataset.pinNext === "true");
    });
  });

  container.querySelectorAll("[data-delete-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msg = findMessageById(state, btn.dataset.deleteMsg);
      handlers.deleteChatMessage(btn.dataset.deleteMsg, msg?.attachment_path || null);
    });
  });

  // Context bar cancel & remove attachment
  container.querySelector("#chat-cancel-context")?.addEventListener("click", () => {
    if (ui.editingId) ui.draftText = "";
    ui.editingId = null;
    ui.replyToId = null;
    renderChatView(state, handlers, { preserveDomDraft: false });
  });

  container.querySelector("#chat-remove-attach")?.addEventListener("click", () => {
    ui.pendingAttachment = null;
    renderChatView(state, handlers);
  });

  // Photo attachment picker + client-side compression
  const fileInput = container.querySelector("#chat-file-input");
  container.querySelector("#chat-attach-btn")?.addEventListener("click", () => {
    fileInput?.click();
  });
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const compressed = await compressChatImage(file);
      ui.pendingAttachment = compressed;
      renderChatView(state, handlers);
    } catch (err) {
      toast(err.message || "Could not attach photo.", "error");
    }
  });

  // Composer typing & mention autocomplete
  textarea?.addEventListener("input", () => {
    ui.draftText = textarea.value;
    autoResizeTextarea(textarea);
    updateMentionStateFromInput(textarea, state);
  });

  textarea?.addEventListener("keydown", (e) => {
    const matches = getFilteredMentionMembers(state);
    if (matches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        ui.mentionActiveIdx = (ui.mentionActiveIdx + 1) % matches.length;
        renderMentionDropdown(container, state);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        ui.mentionActiveIdx = (ui.mentionActiveIdx - 1 + matches.length) % matches.length;
        renderMentionDropdown(container, state);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMention(matches[ui.mentionActiveIdx].display_name, container, state);
        return;
      }
      if (e.key === "Escape") {
        ui.mentionQuery = null;
        renderMentionDropdown(container, state);
        return;
      }
    }

    // Desktop Enter sends, Shift+Enter inserts newline (touch/mobile keyboards use Send button)
    const isDesktop = typeof window !== "undefined" && window.matchMedia("(min-width: 761px)").matches;
    if (e.key === "Enter" && !e.shiftKey && isDesktop) {
      e.preventDefault();
      container.querySelector("#chat-form")?.requestSubmit();
    }
  });

  // Submit handler (send new or save edit)
  container.querySelector("#chat-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (ui.sending) return;
    const liveInput = container.querySelector("#chat-input");
    const text = (liveInput?.value ?? ui.draftText ?? "").trim();
    if (!text && !ui.pendingAttachment) return;

    const mentionedIds = extractMentionedUserIds(text, state.chatMembers);
    const wasDesktop =
      typeof window !== "undefined" && window.matchMedia("(min-width: 761px)").matches;
    const hadFocusOnSend = document.activeElement === liveInput;
    ui.draftText = liveInput?.value ?? ui.draftText;
    ui.sending = true;
    renderChatView(state, handlers, { preserveDomDraft: false });

    let succeeded = false;
    try {
      if (ui.editingId) {
        const editId = ui.editingId;
        const ok = await handlers.editChatMessage(editId, { body: text, mentioned_user_ids: mentionedIds });
        succeeded = ok !== false;
        if (succeeded) {
          ui.editingId = null;
          ui.draftText = "";
          const curInput = container.querySelector("#chat-input");
          if (curInput) curInput.value = "";
        }
      } else {
        const ok = await handlers.sendChatMessage({
          body: text || null,
          reply_to_id: ui.replyToId,
          mentioned_user_ids: mentionedIds,
          attachment_file: ui.pendingAttachment
        });
        succeeded = ok !== false;
        if (succeeded) {
          ui.replyToId = null;
          ui.pendingAttachment = null;
          ui.draftText = "";
          ui.shouldScrollToBottom = true;
          const curInput = container.querySelector("#chat-input");
          if (curInput) curInput.value = "";
        }
      }
    } finally {
      ui.sending = false;
      ui.mentionQuery = null;
      renderChatView(state, handlers, {
        forceScrollBottom: ui.shouldScrollToBottom,
        preserveDomDraft: false
      });
      if (succeeded && wasDesktop && hadFocusOnSend) {
        container.querySelector("#chat-input")?.focus();
      }
    }
  });
}
