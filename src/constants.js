const TEAM_IDS = ["red", "blue", "yellow", "green"];

const TEAM_META = {
  red: { id: "red", name: "Red", emoji: "🔴", color: "#d62828" },
  blue: { id: "blue", name: "Blue", emoji: "🔵", color: "#1d4ed8" },
  yellow: { id: "yellow", name: "Yellow", emoji: "🟡", color: "#f59e0b" },
  green: { id: "green", name: "Green", emoji: "🟢", color: "#16a34a" }
};

const TURN_TIME_SECONDS = 30;
const FOCUS_GRACE_SECONDS = 3;

const SPEED_MULTIPLIERS = [
  { maxSeconds: 6, multiplier: 1.25 },
  { maxSeconds: 15, multiplier: 1.1 },
  { maxSeconds: 30, multiplier: 1 }
];

const DIFFICULTY_META = {
  1: { tier: 1, label: "Super Easy", basePoints: 1, stars: "⭐" },
  2: { tier: 2, label: "Easy", basePoints: 2, stars: "⭐⭐" },
  3: { tier: 3, label: "Medium", basePoints: 3, stars: "⭐⭐⭐" },
  4: { tier: 4, label: "Hard", basePoints: 4, stars: "⭐⭐⭐⭐" },
  5: { tier: 5, label: "Super Hard", basePoints: 5, stars: "⭐⭐⭐⭐⭐" }
};

module.exports = {
  TEAM_IDS,
  TEAM_META,
  TURN_TIME_SECONDS,
  FOCUS_GRACE_SECONDS,
  SPEED_MULTIPLIERS,
  DIFFICULTY_META
};
