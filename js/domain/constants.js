// Canonical constants for the 2027 Calisthenics Challenge.
// Pure ES module (no DOM or network dependencies).

export const CHALLENGE_START = "2027-01-01";
export const CHALLENGE_END = "2027-12-31";
export const CHALLENGE_TOTAL_DAYS = 365;
export const DEFAULT_GROUP_SLUG = "2027-calisthenics";
export const MAX_BACKFILL_DAYS = 7;
export const MAX_REST_DAYS_PER_WEEK = 2;
export const STRENGTH_SESSIONS_PER_WEEK = 3;
export const DELOAD_INTERVAL_WEEKS = 4;
export const DELOAD_FACTOR = 0.75;
export const DEFAULT_STRENGTH_DAYS = [1, 3, 5]; // Mon, Wed, Fri

export const EXERCISE_KEYS = ["pushups", "pullups", "dips", "plank"];
export const STRENGTH_EXERCISE_KEYS = ["pullups", "dips", "plank"];

export const EXERCISES = {
  pushups: {
    key: "pushups",
    label: "Push-ups",
    shortLabel: "Push-ups",
    unit: "reps",
    valueLabel: "reps / day",
    frequency: "DAILY",
    isDaily: true,
    note: "Daily total — split across the day however you like",
    defaultTarget: 5,
    defaultSets: 1,
    minSets: 1,
    maxSets: 1,
    minValue: 1,
    defaultCap: 50,
    maxInput: 200,
    stepFor(value) {
      return value >= 20 ? 2 : 1;
    },
    icon: "↗",
    style: "push"
  },
  pullups: {
    key: "pullups",
    label: "Pull-ups",
    shortLabel: "Pull-ups",
    unit: "reps / set",
    valueLabel: "reps per set",
    frequency: "3× / WEEK",
    isDaily: false,
    note: "Strength session target",
    defaultTarget: 2,
    defaultSets: 3,
    minSets: 1,
    maxSets: 5,
    minValue: 1,
    defaultCap: 15,
    maxInput: 60,
    stepFor() {
      return 1;
    },
    icon: "↑",
    style: "pull"
  },
  dips: {
    key: "dips",
    label: "Parallel-bar dips",
    shortLabel: "Dips",
    unit: "reps / set",
    valueLabel: "reps per set",
    frequency: "3× / WEEK",
    isDaily: false,
    note: "Strength session target",
    defaultTarget: 3,
    defaultSets: 3,
    minSets: 1,
    maxSets: 5,
    minValue: 1,
    defaultCap: 20,
    maxInput: 80,
    stepFor() {
      return 1;
    },
    icon: "⌁",
    style: "dips"
  },
  plank: {
    key: "plank",
    label: "Plank",
    shortLabel: "Plank",
    unit: "sec / set",
    valueLabel: "seconds per set",
    frequency: "3× / WEEK",
    isDaily: false,
    note: "Strength session target",
    defaultTarget: 30,
    defaultSets: 3,
    minSets: 1,
    maxSets: 5,
    minValue: 10,
    defaultCap: 120,
    maxInput: 600,
    stepFor() {
      return 5;
    },
    icon: "◷",
    style: "plank"
  }
};

export const EXERCISE_LIST = EXERCISE_KEYS.map((key) => EXERCISES[key]);

export const WEEKDAYS = [
  { iso: 1, short: "MON", full: "Monday" },
  { iso: 2, short: "TUE", full: "Tuesday" },
  { iso: 3, short: "WED", full: "Wednesday" },
  { iso: 4, short: "THU", full: "Thursday" },
  { iso: 5, short: "FRI", full: "Friday" },
  { iso: 6, short: "SAT", full: "Saturday" },
  { iso: 7, short: "SUN", full: "Sunday" }
];

export const GROUP_MILESTONES = [
  { key: "pushups_1k", metric: "total_pushups", target: 1000, label: "1,000 Group Push-ups" },
  { key: "pushups_5k", metric: "total_pushups", target: 5000, label: "5,000 Group Push-ups" },
  { key: "pushups_25k", metric: "total_pushups", target: 25000, label: "25,000 Group Push-ups" },
  { key: "pushups_100k", metric: "total_pushups", target: 100000, label: "100,000 Group Push-ups" },
  { key: "sessions_50", metric: "completed_strength_sessions", target: 50, label: "50 Strength Sessions" },
  { key: "sessions_200", metric: "completed_strength_sessions", target: 200, label: "200 Strength Sessions" },
  { key: "sessions_500", metric: "completed_strength_sessions", target: 500, label: "500 Strength Sessions" },
  { key: "plank_10h", metric: "total_plank_seconds", target: 36000, label: "10 Hours of Plank" },
  { key: "plank_50h", metric: "total_plank_seconds", target: 180000, label: "50 Hours of Plank" }
];

export const ACHIEVEMENT_DEFS = [
  {
    key: "first_workout",
    title: "First Step",
    description: "Logged your first official 2027 workout.",
    icon: "✦"
  },
  {
    key: "first_full_week",
    title: "Full Week",
    description: "Completed ≥5 push-up days and 3 strength sessions in one week.",
    icon: "▦"
  },
  {
    key: "streak_7",
    title: "Week Warrior",
    description: "Reached a 7-day push-up streak (≤2 rest days/week allowed).",
    icon: "7d"
  },
  {
    key: "streak_14",
    title: "Two-Week Groove",
    description: "Reached a 14-day push-up streak.",
    icon: "14d"
  },
  {
    key: "strength_10",
    title: "Ten Strong",
    description: "Completed 10 official strength sessions.",
    icon: "10×"
  },
  {
    key: "first_month",
    title: "30 Days Strong",
    description: "Logged official activity on 30 different days in 2027.",
    icon: "◷"
  },
  {
    key: "personal_best",
    title: "Level Up",
    description: "Completed a verified workout above your starting baseline.",
    icon: "↗"
  },
  {
    key: "consistent_month",
    title: "Steady Rhythm",
    description: "Maintained ≥80% consistency after at least 28 elapsed days.",
    icon: "◈"
  },
  {
    key: "strength_streak_4",
    title: "Monthly Iron",
    description: "Completed 4 consecutive weeks with 3+ strength sessions.",
    icon: "4w"
  },
  {
    key: "strength_25",
    title: "Quarter-Century Iron",
    description: "Completed 25 official strength sessions.",
    icon: "25×"
  },
  {
    key: "improvement_25",
    title: "Rising Tide",
    description: "Reached +25% average verified improvement across core exercises.",
    icon: "+25%"
  },
  {
    key: "active_60",
    title: "Two Months In",
    description: "Showed up on 60 official days in 2027.",
    icon: "60"
  },
  {
    key: "strength_50",
    title: "Fifty Sessions",
    description: "Completed 50 official strength sessions.",
    icon: "50×"
  },
  {
    key: "century_club",
    title: "Century Club",
    description: "Showed up on 100 official days in 2027.",
    icon: "100"
  },
  {
    key: "improvement_50",
    title: "Breakthrough",
    description: "Reached +50% average verified improvement across core exercises.",
    icon: "+50%"
  },
  {
    key: "halfway_hero",
    title: "Halfway Hero",
    description: "Showed up on 180 official days in 2027.",
    icon: "180"
  },
  {
    key: "group_milestone",
    title: "Better Together",
    description: "Your group unlocked its first shared milestone.",
    icon: "♜"
  }
];
