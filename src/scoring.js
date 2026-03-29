const { SPEED_MULTIPLIERS, TURN_TIME_SECONDS } = require("./constants");

function getSpeedMultiplier(elapsedMs) {
  const elapsedSeconds = elapsedMs / 1000;

  if (elapsedSeconds < 0 || elapsedSeconds > TURN_TIME_SECONDS) {
    return 0;
  }

  for (const speedWindow of SPEED_MULTIPLIERS) {
    if (elapsedSeconds <= speedWindow.maxSeconds) {
      return speedWindow.multiplier;
    }
  }

  return 0;
}

function pointsForCorrectAnswer({ basePoints, elapsedMs, abilityMultiplier = 1 }) {
  const speedMultiplier = getSpeedMultiplier(elapsedMs);
  return Math.round(basePoints * abilityMultiplier * speedMultiplier);
}

module.exports = {
  getSpeedMultiplier,
  pointsForCorrectAnswer
};
