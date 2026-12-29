// Central reactive in-memory state for the 2027 Calisthenics Challenge.

import { toLocalDateString } from "./domain/dates.js";

const listeners = new Set();

export const state = {
  mode: "demo",
  isOnline: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
  pendingSyncCount: 0,
  isSyncing: false,
  loading: true,
  error: null,
  todayStr: toLocalDateString(),
  selectedDate: toLocalDateString(),
  flexStrengthForDate: {}, // { 'YYYY-MM-DD': true }
  activePage: "home",
  leaderboardTab: "consistency",
  progressChartExercise: "pushups",
  historyFilter: "all", // 'all' | 'official' | 'practice' | exercise_key

  sessionUser: null,
  isRecoveryMode: false,
  needsInviteJoin: false,

  group: null,
  profile: null,
  targets: [],
  targetHistory: [],
  logs: [],
  suggestions: [],
  customExercises: [],
  groupCustomExercises: [],
  leaderboard: [],
  groupSummary: null,
  achievements: [],
  inviteCodes: [],
  userStats: null,

  // Group Chat & Web Push
  chatMembers: [],
  chatMessages: [],
  chatReplyTargets: [],
  chatReactions: [],
  chatPinned: [],
  chatHasMore: false,
  chatLoadingOlder: false,
  chatReadAt: null,
  unreadChatCount: 0,
  pushEnv: {
    supported: false,
    permission: "default",
    isIosNeedsInstall: false,
    isSubscribed: false,
    endpoint: null
  }
};

export function setState(patch) {
  Object.assign(state, patch);
  for (const fn of listeners) fn(state);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getTargetByKey(key) {
  return state.targets.find((t) => t.exercise_key === key) || null;
}

export function getLogForDateAndExercise(dateStr, exerciseKey) {
  return (
    state.logs.find(
      (l) => l.log_date === dateStr && l.exercise_key === exerciseKey
    ) || null
  );
}

export function getInitial(name) {
  const trimmed = String(name || "?").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "?";
}
