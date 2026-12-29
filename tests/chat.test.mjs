import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAchievementSharePayload,
  buildReactionDetails,
  buildWorkoutSharePayload,
  computeUnreadCount,
  extractMentionedUserIds,
  filterVisibleMessages,
  groupReactionsByEmoji,
  parseMessageSegments
} from "../js/domain/chat.js";

describe("chat domain module", () => {
  it("parses plain text, http(s) links without trailing punctuation, and @mentions", () => {
    const segs = parseMessageSegments("Nice job @Alex! Check https://example.com/form, and say hi to @Maya.");
    assert.deepEqual(segs, [
      { type: "text", value: "Nice job " },
      { type: "mention", value: "@Alex" },
      { type: "text", value: "! Check " },
      { type: "link", value: "https://example.com/form", href: "https://example.com/form" },
      { type: "text", value: ", and say hi to " },
      { type: "mention", value: "@Maya" },
      { type: "text", value: "." }
    ]);
  });

  it("does not turn javascript: URLs into links", () => {
    const segs = parseMessageSegments("Try javascript:alert(1) or http://safe.test");
    assert.equal(segs.some((s) => s.type === "link" && s.href.startsWith("javascript:")), false);
    assert.equal(segs.some((s) => s.type === "link" && s.href === "http://safe.test"), true);
  });

  it("extracts mentioned user_ids case-insensitively and handles multi-word names", () => {
    const members = [
      { user_id: "u1", display_name: "Alex" },
      { user_id: "u2", display_name: "Alex Smith" },
      { user_id: "u3", display_name: "Maya" }
    ];
    const ids = extractMentionedUserIds("Shoutout to @alex smith and @MAYA! (@alex smith again)", members);
    assert.deepEqual(new Set(ids), new Set(["u1", "u2", "u3"]));
    assert.equal(ids.length, 3);
  });

  it("computes unread count excluding self, deleted, and system milestone posts", () => {
    const readAt = "2027-01-05T10:00:00.000Z";
    const msgs = [
      { id: "1", user_id: "u2", message_type: "text", created_at: "2027-01-05T09:00:00.000Z", deleted_at: null },
      { id: "2", user_id: "me", message_type: "text", created_at: "2027-01-05T11:00:00.000Z", deleted_at: null },
      { id: "3", user_id: "u2", message_type: "system_milestone", created_at: "2027-01-05T11:05:00.000Z", deleted_at: null },
      { id: "4", user_id: "u2", message_type: "text", created_at: "2027-01-05T11:10:00.000Z", deleted_at: "2027-01-05T11:11:00.000Z" },
      { id: "5", user_id: "u3", message_type: "text", created_at: "2027-01-05T11:15:00.000Z", deleted_at: null },
      { id: "6", user_id: "u2", message_type: "workout_share", created_at: "2027-01-05T11:20:00.000Z", deleted_at: null }
    ];
    assert.equal(computeUnreadCount(msgs, readAt, "me"), 2);
  });

  it("hides deleted messages unless referenced by a non-deleted reply (tombstone)", () => {
    const msgs = [
      { id: "a", deleted_at: "2027-01-05T10:00:00Z", reply_to_id: null },
      { id: "b", deleted_at: "2027-01-05T10:01:00Z", reply_to_id: null },
      { id: "c", deleted_at: null, reply_to_id: "a" }
    ];
    const visible = filterVisibleMessages(msgs);
    assert.equal(visible.length, 2);
    assert.equal(visible[0].id, "a");
    assert.equal(visible[0]._isTombstone, true);
    assert.equal(visible[1].id, "c");
    assert.equal(visible[1]._isTombstone, undefined);
  });

  it("groups reactions by emoji with counts, names, and reactedByMe", () => {
    const rx = [
      { message_id: "m1", user_id: "u1", emoji: "🔥" },
      { message_id: "m1", user_id: "me", emoji: "🔥" },
      { message_id: "m1", user_id: "u2", emoji: "💪" }
    ];
    const names = new Map([["u1", "Alex"], ["u2", "Maya"]]);
    const grouped = groupReactionsByEmoji(rx, "me", names);
    assert.deepEqual(grouped, [
      { emoji: "🔥", count: 2, reactedByMe: true, names: ["Alex", "You"] },
      { emoji: "💪", count: 1, reactedByMe: false, names: ["Maya"] }
    ]);
  });

  it("builds workout share payload WITHOUT ever leaking private log.note", () => {
    const log = {
      log_date: "2027-01-03",
      exercise_key: "pushups",
      status: "completed",
      set_values: [20],
      total_volume: 20,
      is_deload: false,
      is_practice: false,
      note: "SUPER SECRET PERSONAL NOTE shoulder felt tight"
    };
    const meta = { key: "pushups", label: "Push-ups", icon: "↑", style: "push" };
    const share = buildWorkoutSharePayload(log, meta);
    assert.equal(share.message_type, "workout_share");
    assert.equal(JSON.stringify(share).includes("SUPER SECRET"), false);
    assert.equal(share.metadata.total_volume, 20);
    assert.equal(share.metadata.note, undefined);
  });

  it("builds achievement share payload cleanly", () => {
    const share = buildAchievementSharePayload({
      key: "first_week",
      title: "First Week Strong",
      description: "7 days logged",
      icon: "🏅"
    });
    assert.equal(share.message_type, "achievement_share");
    assert.equal(share.metadata.title, "First Week Strong");
  });

  it("builds iMessage-style reaction details with tabs, counts, and self-first ordering", () => {
    const rx = [
      { message_id: "m1", user_id: "u1", emoji: "🔥", created_at: "2027-01-05T10:00:00Z" },
      { message_id: "m1", user_id: "u2", emoji: "💪", created_at: "2027-01-05T10:05:00Z" },
      { message_id: "m1", user_id: "me", emoji: "🔥", created_at: "2027-01-05T09:00:00Z" }
    ];
    const names = new Map([["u1", "Alex"], ["u2", "Maya"], ["me", "Benaiah"]]);
    const details = buildReactionDetails(rx, "me", names);

    assert.equal(details.totalCount, 3);
    assert.deepEqual(details.tabs, [
      { key: "all", label: "All", emoji: null, count: 3 },
      { key: "🔥", label: "🔥", emoji: "🔥", count: 2, reactedByMe: true },
      { key: "💪", label: "💪", emoji: "💪", count: 1, reactedByMe: false }
    ]);
    assert.equal(details.entries[0].isMe, true);
    assert.equal(details.entries[0].name, "Benaiah");
    assert.equal(details.entries[1].name, "Maya");
    assert.equal(details.entries[2].name, "Alex");
  });

  it("builds custom workout share payloads with sec/reps units and without leaking note", () => {
    const log = {
      log_date: "2027-01-04",
      exercise_key: "custom_dead_hang",
      status: "completed",
      set_values: [45, 45, 45],
      total_volume: 135,
      is_deload: false,
      is_practice: false,
      note: "PRIVATE GRIP NOTE"
    };
    const meta = {
      key: "custom_dead_hang",
      label: "Dead hang",
      unitType: "seconds",
      unitShort: "sec",
      icon: "◆",
      style: "custom",
      isCustom: true
    };
    const share = buildWorkoutSharePayload(log, meta);
    assert.equal(share.metadata.unit, "sec");
    assert.equal(share.metadata.is_custom, true);
    assert.equal(JSON.stringify(share).includes("PRIVATE GRIP NOTE"), false);
    assert.match(share.body, /135 sec/);
  });
});
