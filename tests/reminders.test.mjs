import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateDailyReminder,
  getLocalClockParts,
  isReminderDue,
  parseTimeToMinutes
} from "../supabase/functions/chat-push/reminders.ts";

describe("daily reminder helpers", () => {
  it("computes local date, minutes, and ISO weekday across timezones with UTC fallback", () => {
    // 2027-01-04 is Monday in UTC (2027-01-04T23:30:00Z = 18:30 EST Mon; 08:30 JST Tue)
    const utcNow = new Date("2027-01-04T23:30:00Z");

    const est = getLocalClockParts(utcNow, "America/New_York");
    assert.equal(est.localDate, "2027-01-04");
    assert.equal(est.localMinutes, 18 * 60 + 30);
    assert.equal(est.isoWeekday, 1);

    const jst = getLocalClockParts(utcNow, "Asia/Tokyo");
    assert.equal(jst.localDate, "2027-01-05");
    assert.equal(jst.localMinutes, 8 * 60 + 30);
    assert.equal(jst.isoWeekday, 2);

    const fallback = getLocalClockParts(utcNow, "Not/A_Real_Zone");
    assert.equal(fallback.timeZone, "UTC");
    assert.equal(fallback.localDate, "2027-01-04");
  });

  it("parses HH:MM strings safely", () => {
    assert.equal(parseTimeToMinutes("06:30"), 390);
    assert.equal(parseTimeToMinutes("18:00"), 1080);
    assert.equal(parseTimeToMinutes("invalid"), 1080);
  });

  it("respects the due window and prevents duplicate sends on the same local date", () => {
    const now = new Date("2027-01-04T23:15:00Z"); // 18:15 in America/New_York

    assert.equal(
      isReminderDue({ nowDate: now, timeZone: "America/New_York", reminderTime: "18:00", lastSentDate: null }).due,
      true
    );
    assert.equal(
      isReminderDue({ nowDate: now, timeZone: "America/New_York", reminderTime: "18:30", lastSentDate: null }).due,
      false
    );
    assert.equal(
      isReminderDue({ nowDate: now, timeZone: "America/New_York", reminderTime: "17:00", lastSentDate: null }).due,
      false
    );
    assert.equal(
      isReminderDue({ nowDate: now, timeZone: "America/New_York", reminderTime: "18:00", lastSentDate: "2027-01-04" }).due,
      false
    );
    assert.equal(
      isReminderDue({ nowDate: now, timeZone: "America/New_York", reminderTime: "18:00", lastSentDate: "2027-01-03" }).due,
      true
    );
  });

  it("smart-skips when today's planned workouts are logged and tailors message copy", () => {
    const profile = { strength_days: [1, 3, 5] }; // Mon, Wed, Fri

    // Pre-launch warm-up
    const pre = evaluateDailyReminder({ profile, todayLogs: [], localDate: "2026-12-28", isoWeekday: 1 });
    assert.match(pre.title, /Warm-Up/i);
    assert.equal(pre.url, "./#workout");

    // Strength day (Mon): neither logged
    const strNone = evaluateDailyReminder({ profile, todayLogs: [], localDate: "2027-01-04", isoWeekday: 1 });
    assert.match(strNone.title, /Strength day \+ push-ups/i);

    // Strength day (Mon): push-ups logged, strength left
    const strLeft = evaluateDailyReminder({
      profile,
      todayLogs: [{ exercise_key: "pushups", status: "completed" }],
      localDate: "2027-01-04",
      isoWeekday: 1
    });
    assert.match(strLeft.title, /Strength session left/i);

    // Strength day (Mon): both logged -> null (skip)
    const strDone = evaluateDailyReminder({
      profile,
      todayLogs: [
        { exercise_key: "pushups", status: "completed" },
        { exercise_key: "pullups", status: "completed" }
      ],
      localDate: "2027-01-04",
      isoWeekday: 1
    });
    assert.equal(strDone, null);

    // Recovery day (Tue): not logged -> push-ups reminder
    const recNone = evaluateDailyReminder({ profile, todayLogs: [], localDate: "2027-01-05", isoWeekday: 2 });
    assert.match(recNone.title, /Daily push-ups reminder/i);

    // Recovery day (Tue): rest day logged -> null (skip)
    const recRest = evaluateDailyReminder({
      profile,
      todayLogs: [{ exercise_key: "pushups", status: "rest" }],
      localDate: "2027-01-05",
      isoWeekday: 2
    });
    assert.equal(recRest, null);
  });
});
