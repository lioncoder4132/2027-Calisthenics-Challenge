// Pure daily challenge reminder evaluation helpers.
// Zero Deno-specific APIs — runs identically in Supabase Edge Runtime and Node.js 20+.

const WEEKDAY_TO_ISO = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7
};

/**
 * Safely returns local date ("YYYY-MM-DD"), minutes since midnight, and ISO weekday (1=Mon..7=Sun)
 * for a given IANA timezone. Falls back to "UTC" if timeZone is invalid.
 */
export function getLocalClockParts(nowDate, timeZone = "UTC") {
  const date = nowDate instanceof Date ? nowDate : new Date(nowDate);
  let safeTz = String(timeZone || "UTC").trim() || "UTC";

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23"
    });
  } catch {
    safeTz = "UTC";
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23"
    });
  }

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }

  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute) || 0;
  const localDate = `${parts.year}-${parts.month}-${parts.day}`;
  const isoWeekday = WEEKDAY_TO_ISO[parts.weekday] || 1;

  return {
    timeZone: safeTz,
    localDate,
    localMinutes: hour * 60 + minute,
    isoWeekday
  };
}

/**
 * Parses "HH:MM" into minutes since midnight (0..1439).
 */
export function parseTimeToMinutes(hhmm) {
  const match = String(hhmm || "18:00").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 18 * 60;
  const h = Math.max(0, Math.min(23, Number(match[1])));
  const m = Math.max(0, Math.min(59, Number(match[2])));
  return h * 60 + m;
}

/**
 * Checks whether a user's daily reminder is due right now (within [target, target + windowMinutes)).
 * Prevents duplicate sends on the same local date via lastSentDate.
 */
export function isReminderDue({
  nowDate,
  timeZone = "UTC",
  reminderTime = "18:00",
  lastSentDate = null,
  windowMinutes = 60
}) {
  const clock = getLocalClockParts(nowDate, timeZone);
  if (lastSentDate && String(lastSentDate).slice(0, 10) === clock.localDate) {
    return { due: false, ...clock };
  }
  const target = parseTimeToMinutes(reminderTime);
  const due = clock.localMinutes >= target && clock.localMinutes < target + windowMinutes;
  return { due, ...clock };
}

/**
 * Builds the tailored Web Push payload for a member's daily reminder,
 * or returns null if today's planned challenge work is already logged.
 */
export function evaluateDailyReminder({ profile, todayLogs = [], localDate, isoWeekday }) {
  const strengthDays = Array.isArray(profile?.strength_days) ? profile.strength_days : [1, 3, 5];
  const isStrengthDay = strengthDays.includes(isoWeekday);

  const pushupsLogged = todayLogs.some(
    (l) =>
      l.exercise_key === "pushups" &&
      (l.status === "completed" || l.status === "reduced" || l.status === "rest")
  );
  const strengthLogged = todayLogs.some(
    (l) =>
      (l.exercise_key === "pullups" || l.exercise_key === "dips" || l.exercise_key === "plank") &&
      (l.status === "completed" || l.status === "reduced")
  );

  // Smart skip: do not nag if today's planned items are already logged
  if (!isStrengthDay && pushupsLogged) return null;
  if (isStrengthDay && pushupsLogged && strengthLogged) return null;

  if (localDate < "2027-01-01") {
    return {
      title: "2027 Warm-Up Reminder 💪",
      body: "Try a quick practice log today to dial in your starting targets.",
      url: "./#workout",
      tag: `daily-reminder-${localDate}`
    };
  }

  if (isStrengthDay && !pushupsLogged && !strengthLogged) {
    return {
      title: "Strength day + push-ups 💪",
      body: "Time for your daily push-ups and strength session — show up and log it!",
      url: "./#workout",
      tag: `daily-reminder-${localDate}`
    };
  }

  if (isStrengthDay && pushupsLogged && !strengthLogged) {
    return {
      title: "Strength session left today 💪",
      body: "Push-ups are logged — finish strong with pull-ups, dips, and plank!",
      url: "./#workout",
      tag: `daily-reminder-${localDate}`
    };
  }

  return {
    title: "Daily push-ups reminder 🔥",
    body: "Keep your streak alive — knock out today's push-ups (or log a rest day).",
    url: "./#workout",
    tag: `daily-reminder-${localDate}`
  };
}
