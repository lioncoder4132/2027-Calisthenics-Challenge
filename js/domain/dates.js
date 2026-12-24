// Local-timezone-safe date helpers for the 2027 Calisthenics Challenge.
// Never uses toISOString().slice(0, 10) for local dates to prevent UTC shift bugs.

import {
  CHALLENGE_END,
  CHALLENGE_START,
  CHALLENGE_TOTAL_DAYS,
  DELOAD_INTERVAL_WEEKS,
  MAX_BACKFILL_DAYS
} from "./constants.js";

const DAY_MS = 86400000;
const MONTH_NAMES = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"
];
const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];
const WEEKDAY_NAMES = [
  "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"
];
const WEEKDAY_SHORT = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

function pad2(num) {
  return String(num).padStart(2, "0");
}

export function toLocalDateString(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseLocalDate(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function toUtcNoonMs(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function addDays(dateStr, delta) {
  const dt = new Date(toUtcNoonMs(dateStr) + delta * DAY_MS);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function diffDays(startStr, endStr) {
  return Math.round((toUtcNoonMs(endStr) - toUtcNoonMs(startStr)) / DAY_MS);
}

/** ISO weekday: 1 = Monday ... 7 = Sunday */
export function getIsoWeekday(dateStr) {
  const day = new Date(toUtcNoonMs(dateStr)).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Returns ISO week key like '2027-W01' */
export function getIsoWeekKey(dateStr) {
  const dt = new Date(toUtcNoonMs(dateStr));
  const isoDay = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - isoDay);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1, 12, 0, 0, 0));
  const weekNo = Math.ceil(((dt - yearStart) / DAY_MS + 1) / 7);
  return `${dt.getUTCFullYear()}-W${pad2(weekNo)}`;
}

/** Returns Monday..Sunday bounds and all 7 YYYY-MM-DD strings for the date's week */
export function getWeekBounds(dateStr) {
  const isoDay = getIsoWeekday(dateStr);
  const start = addDays(dateStr, -(isoDay - 1));
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return {
    start,
    end: dates[6],
    dates,
    weekKey: getIsoWeekKey(dateStr)
  };
}

/** Challenge week number (1..53) during 2027, 0 before launch */
export function getChallengeWeek(dateStr) {
  if (dateStr < CHALLENGE_START) return 0;
  const effective = dateStr > CHALLENGE_END ? CHALLENGE_END : dateStr;
  return Math.floor(diffDays(CHALLENGE_START, effective) / 7) + 1;
}

export function getChallengePhase(dateStr) {
  if (dateStr < CHALLENGE_START) {
    return {
      phase: "prelaunch",
      dayNumber: 0,
      totalDays: CHALLENGE_TOTAL_DAYS,
      daysUntilStart: diffDays(dateStr, CHALLENGE_START),
      challengeWeek: 0
    };
  }
  if (dateStr > CHALLENGE_END) {
    return {
      phase: "archive",
      dayNumber: CHALLENGE_TOTAL_DAYS,
      totalDays: CHALLENGE_TOTAL_DAYS,
      daysUntilStart: 0,
      challengeWeek: getChallengeWeek(CHALLENGE_END)
    };
  }
  return {
    phase: "active",
    dayNumber: diffDays(CHALLENGE_START, dateStr) + 1,
    totalDays: CHALLENGE_TOTAL_DAYS,
    daysUntilStart: 0,
    challengeWeek: getChallengeWeek(dateStr)
  };
}

export function isPracticeDate(dateStr) {
  return dateStr < CHALLENGE_START;
}

export function isDeloadWeek(challengeWeek, deloadEnabled = true) {
  return Boolean(
    deloadEnabled &&
    Number.isInteger(challengeWeek) &&
    challengeWeek > 0 &&
    challengeWeek % DELOAD_INTERVAL_WEEKS === 0
  );
}

export function formatFullDate(dateStr) {
  const dt = new Date(toUtcNoonMs(dateStr));
  return `${WEEKDAY_NAMES[dt.getUTCDay()]}, ${MONTH_NAMES[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`;
}

export function formatShortDate(dateStr) {
  const dt = new Date(toUtcNoonMs(dateStr));
  return `${MONTH_SHORT[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

export function formatDayShort(dateStr) {
  const dt = new Date(toUtcNoonMs(dateStr));
  return WEEKDAY_SHORT[dt.getUTCDay()];
}

export function getBackfillDates(todayStr, maxDays = MAX_BACKFILL_DAYS) {
  const count = Math.max(1, maxDays);
  const dates = [];
  for (let i = count - 1; i >= 0; i--) {
    dates.push(addDays(todayStr, -i));
  }
  return dates;
}

export function isDateEditable(dateStr, todayStr, maxDays = MAX_BACKFILL_DAYS) {
  const delta = diffDays(dateStr, todayStr);
  return delta >= 0 && delta < maxDays;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}
