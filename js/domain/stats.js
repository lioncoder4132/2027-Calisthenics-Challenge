// Fair, recovery-friendly statistics & group summary calculators.
// Matches the SQL logic in supabase/migrations/003_functions.sql.

import {
  CHALLENGE_END,
  CHALLENGE_START,
  EXERCISE_KEYS,
  GROUP_MILESTONES,
  MAX_REST_DAYS_PER_WEEK,
  STRENGTH_EXERCISE_KEYS,
  STRENGTH_SESSIONS_PER_WEEK
} from "./constants.js";
import { addDays, diffDays, getIsoWeekKey, getWeekBounds } from "./dates.js";

function round1(val) {
  return Math.round(val * 10) / 10;
}

/**
 * Filters to official 2027 logs (excludes pre-launch practice logs).
 */
export function filterOfficialLogs(logs, asOfDate = CHALLENGE_END) {
  const cap = asOfDate > CHALLENGE_END ? CHALLENGE_END : asOfDate;
  return (logs || []).filter(
    (log) =>
      !log.is_practice &&
      log.log_date >= CHALLENGE_START &&
      log.log_date <= cap
  );
}

/**
 * Computes individual consistency %, verified improvement %, streaks, volume & PRs.
 */
export function computeUserStats({ targets, logs, joinedDate = CHALLENGE_START, asOfDate }) {
  const effectiveAsOf = asOfDate > CHALLENGE_END ? CHALLENGE_END : asOfDate;
  const effectiveStart = joinedDate && joinedDate > CHALLENGE_START ? joinedDate : CHALLENGE_START;
  const official = filterOfficialLogs(logs, effectiveAsOf);

  // Total volume & completed strength sessions
  let total_pushups = 0;
  let total_pullups = 0;
  let total_dips = 0;
  let total_plank_seconds = 0;
  const strengthDates = new Set();
  const activeDates = new Set();

  const personalBests = {};
  const exerciseTotals = {};
  for (const key of EXERCISE_KEYS) {
    personalBests[key] = 0;
    exerciseTotals[key] = 0;
  }

  for (const log of official) {
    const isCounted = log.status === "completed" || log.status === "reduced";
    if (isCounted) {
      const vol = Number(log.total_volume) || 0;
      const isCore = EXERCISE_KEYS.includes(log.exercise_key);
      if (isCore) {
        activeDates.add(log.log_date);
      }
      if (log.exercise_key === "pushups") total_pushups += vol;
      if (log.exercise_key === "pullups") total_pullups += vol;
      if (log.exercise_key === "dips") total_dips += vol;
      if (log.exercise_key === "plank") total_plank_seconds += vol;
      if (STRENGTH_EXERCISE_KEYS.includes(log.exercise_key)) {
        strengthDates.add(log.log_date);
      }

      exerciseTotals[log.exercise_key] = (exerciseTotals[log.exercise_key] || 0) + vol;

      const maxSet = Array.isArray(log.set_values) && log.set_values.length > 0
        ? Math.max(...log.set_values.map((n) => Number(n) || 0))
        : vol;
      if (maxSet > (personalBests[log.exercise_key] || 0)) {
        personalBests[log.exercise_key] = maxSet;
      }
    }
  }

  // Verified improvement %: compare highest *completed* target_value_at_log vs starting_value
  // Strictly isolated to core 4 exercises so custom exercises never skew official standings.
  const targetList = (targets || []).filter((t) => EXERCISE_KEYS.includes(t.exercise_key));
  let improvementSum = 0;
  let improvementCount = 0;
  const verifiedMaxByExercise = {};

  for (const target of targetList) {
    const startVal = Number(target.starting_value) || 0;
    if (startVal <= 0) continue;
    let bestCompletedTarget = startVal;
    for (const log of official) {
      if (log.exercise_key === target.exercise_key && log.status === "completed") {
        const loggedTarget = Number(log.target_value_at_log) || 0;
        if (loggedTarget > bestCompletedTarget) {
          bestCompletedTarget = loggedTarget;
        }
      }
    }
    verifiedMaxByExercise[target.exercise_key] = bestCompletedTarget;
    improvementSum += ((bestCompletedTarget - startVal) / startVal) * 100;
    improvementCount += 1;
  }

  const improvement_pct = improvementCount > 0 ? round1(improvementSum / improvementCount) : 0;

  // Before challenge start (or before joinedDate), elapsed consistency/streaks are 0
  if (effectiveAsOf < effectiveStart) {
    return {
      elapsed_days: 0,
      active_days: activeDates.size,
      consistency_pct: 0,
      improvement_pct,
      verified_max_by_exercise: verifiedMaxByExercise,
      pushup_streak: 0,
      best_pushup_streak: 0,
      strength_week_streak: 0,
      best_strength_week_streak: 0,
      has_full_week: false,
      total_pushups,
      total_pullups,
      total_dips,
      total_plank_seconds,
      completed_strength_sessions: strengthDates.size,
      personal_bests: personalBests,
      exercise_totals: exerciseTotals
    };
  }

  const elapsed_days = diffDays(effectiveStart, effectiveAsOf) + 1;
  const plannedPushups = elapsed_days;

  // Count planned strength slots: 3 per full week, pro-rated by elapsed days in partial week
  const weekDayCounts = new Map();
  for (let d = effectiveStart; d <= effectiveAsOf; d = addDays(d, 1)) {
    const wk = getIsoWeekKey(d);
    weekDayCounts.set(wk, (weekDayCounts.get(wk) || 0) + 1);
  }
  let plannedStrength = 0;
  for (const cnt of weekDayCounts.values()) {
    plannedStrength += Math.min(STRENGTH_SESSIONS_PER_WEEK, cnt);
  }

  // Push-up logs map & earned credit (rest capped at 2 per ISO week)
  const pushupByDate = new Map();
  const pushupLogsSorted = official
    .filter((l) => l.exercise_key === "pushups")
    .sort((a, b) => a.log_date.localeCompare(b.log_date));
  const restUsedByWeek = new Map();
  const pushupCompletedByWeek = new Map();
  let earnedPushups = 0;

  for (const log of pushupLogsSorted) {
    if (log.log_date < effectiveStart) continue;
    pushupByDate.set(log.log_date, log);
    const wk = getIsoWeekKey(log.log_date);
    if (log.status === "completed") {
      earnedPushups += 1.0;
      pushupCompletedByWeek.set(wk, (pushupCompletedByWeek.get(wk) || 0) + 1);
    } else if (log.status === "reduced") {
      earnedPushups += 0.85;
    } else if (log.status === "rest") {
      const used = restUsedByWeek.get(wk) || 0;
      if (used < MAX_REST_DAYS_PER_WEEK) {
        earnedPushups += 1.0;
      }
      restUsedByWeek.set(wk, used + 1);
    }
  }

  // Strength day credit (best status per day, capped at 3 per ISO week)
  const strengthDayCredit = new Map();
  for (const log of official) {
    if (log.log_date < effectiveStart) continue;
    if (!STRENGTH_EXERCISE_KEYS.includes(log.exercise_key)) continue;
    let c = 0;
    if (log.status === "completed") c = 1.0;
    else if (log.status === "reduced") c = 0.85;
    const prev = strengthDayCredit.get(log.log_date) || 0;
    if (c > prev) strengthDayCredit.set(log.log_date, c);
  }

  const strengthCreditByWeek = new Map();
  const strengthSessionsByWeek = new Map();
  for (const [dateStr, credit] of strengthDayCredit.entries()) {
    if (credit <= 0) continue;
    const wk = getIsoWeekKey(dateStr);
    strengthCreditByWeek.set(wk, (strengthCreditByWeek.get(wk) || 0) + credit);
    strengthSessionsByWeek.set(wk, (strengthSessionsByWeek.get(wk) || 0) + 1);
  }

  let earnedStrength = 0;
  for (const wkCredit of strengthCreditByWeek.values()) {
    earnedStrength += Math.min(STRENGTH_SESSIONS_PER_WEEK, wkCredit);
  }

  const totalPlanned = plannedPushups + plannedStrength;
  const consistency_pct = totalPlanned > 0
    ? round1(Math.min(100, ((earnedPushups + earnedStrength) / totalPlanned) * 100))
    : 0;

  // Check if user ever achieved a full week (>=5 completed push-up days AND >=3 strength sessions)
  let has_full_week = false;
  for (const [wk, pushCount] of pushupCompletedByWeek.entries()) {
    if (pushCount >= 5 && (strengthSessionsByWeek.get(wk) || 0) >= STRENGTH_SESSIONS_PER_WEEK) {
      has_full_week = true;
      break;
    }
  }

  // Daily push-up streak (chronologically 1st & 2nd rest days per ISO week preserve streak; 3rd+ breaks it)
  const restOrderByDate = new Map();
  const chronoRestByWeek = new Map();
  for (const log of pushupLogsSorted) {
    if (log.log_date < effectiveStart || log.status !== "rest") continue;
    const wk = getIsoWeekKey(log.log_date);
    const ord = (chronoRestByWeek.get(wk) || 0) + 1;
    chronoRestByWeek.set(wk, ord);
    restOrderByDate.set(log.log_date, ord);
  }

  const todayPushup = pushupByDate.get(effectiveAsOf);
  const checkStart = (!todayPushup && effectiveAsOf > effectiveStart)
    ? addDays(effectiveAsOf, -1)
    : effectiveAsOf;

  let pushup_streak = 0;
  for (let d = checkStart; d >= effectiveStart; d = addDays(d, -1)) {
    const entry = pushupByDate.get(d);
    if (!entry || entry.status === "skipped") break;
    if (entry.status === "rest" && (restOrderByDate.get(d) || 0) > MAX_REST_DAYS_PER_WEEK) {
      break;
    }
    pushup_streak += 1;
  }

  let best_pushup_streak = 0;
  let runningPushupStreak = 0;
  for (let d = effectiveStart; d <= effectiveAsOf; d = addDays(d, 1)) {
    const entry = pushupByDate.get(d);
    if (!entry || entry.status === "skipped" || (entry.status === "rest" && (restOrderByDate.get(d) || 0) > MAX_REST_DAYS_PER_WEEK)) {
      runningPushupStreak = 0;
    } else {
      runningPushupStreak += 1;
      if (runningPushupStreak > best_pushup_streak) {
        best_pushup_streak = runningPushupStreak;
      }
    }
  }

  // Strength week streak (>=3 sessions in week)
  let strength_week_streak = 0;
  const currentWk = getWeekBounds(effectiveAsOf);
  if ((strengthSessionsByWeek.get(currentWk.weekKey) || 0) >= STRENGTH_SESSIONS_PER_WEEK) {
    strength_week_streak = 1;
  }
  const startWkMonday = getWeekBounds(effectiveStart).start;
  for (let wkMon = addDays(currentWk.start, -7); wkMon >= startWkMonday; wkMon = addDays(wkMon, -7)) {
    const wkKey = getIsoWeekKey(wkMon);
    if ((strengthSessionsByWeek.get(wkKey) || 0) < STRENGTH_SESSIONS_PER_WEEK) break;
    strength_week_streak += 1;
  }

  let best_strength_week_streak = 0;
  let runningStrengthStreak = 0;
  for (let wkMon = startWkMonday; wkMon <= currentWk.start; wkMon = addDays(wkMon, 7)) {
    const wkKey = getIsoWeekKey(wkMon);
    if ((strengthSessionsByWeek.get(wkKey) || 0) >= STRENGTH_SESSIONS_PER_WEEK) {
      runningStrengthStreak += 1;
      if (runningStrengthStreak > best_strength_week_streak) {
        best_strength_week_streak = runningStrengthStreak;
      }
    } else {
      runningStrengthStreak = 0;
    }
  }

  return {
    elapsed_days,
    active_days: activeDates.size,
    consistency_pct,
    improvement_pct,
    verified_max_by_exercise: verifiedMaxByExercise,
    pushup_streak,
    best_pushup_streak,
    strength_week_streak,
    best_strength_week_streak,
    has_full_week,
    total_pushups,
    total_pullups,
    total_dips,
    total_plank_seconds,
    completed_strength_sessions: strengthDates.size,
    personal_bests: personalBests,
    exercise_totals: exerciseTotals
  };
}

/**
 * Evaluates milestone progress against group summary totals.
 */
export function evaluateMilestones(groupSummary) {
  return GROUP_MILESTONES.map((m) => {
    const current = Number(groupSummary?.[m.metric]) || 0;
    const pct = Math.min(100, Math.round((current / m.target) * 100));
    return {
      ...m,
      current,
      pct,
      reached: current >= m.target
    };
  });
}
