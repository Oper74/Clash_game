const crypto = require("node:crypto");
const {
  TEAM_IDS,
  TEAM_META,
  TURN_TIME_SECONDS,
  FOCUS_GRACE_SECONDS,
  DIFFICULTY_META
} = require("./constants");
const { getSpeedMultiplier, pointsForCorrectAnswer } = require("./scoring");

function shuffleArray(items) {
  const output = [...items];

  for (let i = output.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [output[i], output[j]] = [output[j], output[i]];
  }

  return output;
}

function parseDifficultyTier(rawDifficulty) {
  if (typeof rawDifficulty === "number" && DIFFICULTY_META[rawDifficulty]) {
    return rawDifficulty;
  }

  if (typeof rawDifficulty === "string") {
    const trimmed = rawDifficulty.trim();
    const numeric = Number(trimmed);

    if (DIFFICULTY_META[numeric]) {
      return numeric;
    }

    const normalized = trimmed.toLowerCase();
    const lookup = {
      "super easy": 1,
      easy: 2,
      medium: 3,
      hard: 4,
      "super hard": 5
    };

    if (lookup[normalized]) {
      return lookup[normalized];
    }
  }

  return null;
}

function parseCorrectOption(rawCorrectOption) {
  if (typeof rawCorrectOption === "number" && rawCorrectOption >= 0 && rawCorrectOption <= 3) {
    return rawCorrectOption;
  }

  if (typeof rawCorrectOption === "string") {
    const normalized = rawCorrectOption.trim().toUpperCase();

    if (["A", "B", "C", "D"].includes(normalized)) {
      return normalized.charCodeAt(0) - "A".charCodeAt(0);
    }

    const numeric = Number(normalized);
    if (numeric >= 0 && numeric <= 3) {
      return numeric;
    }
  }

  return null;
}

function normalizeQuestions(rawQuestions) {
  if (!Array.isArray(rawQuestions)) {
    return { ok: false, error: "Questions must be a JSON array." };
  }

  const normalizedQuestions = [];
  const usedIds = new Set();

  for (let i = 0; i < rawQuestions.length; i += 1) {
    const rawQuestion = rawQuestions[i];

    if (!rawQuestion || typeof rawQuestion !== "object") {
      return {
        ok: false,
        error: `Question #${i + 1} must be an object.`
      };
    }

    const rawId = typeof rawQuestion.id === "string" ? rawQuestion.id.trim() : "";
    const id = rawId || `q-${i + 1}`;

    if (usedIds.has(id)) {
      return {
        ok: false,
        error: `Duplicate question id found: ${id}`
      };
    }
    usedIds.add(id);

    const text = typeof rawQuestion.text === "string" ? rawQuestion.text.trim() : "";
    if (!text) {
      return {
        ok: false,
        error: `Question #${i + 1} must include text.`
      };
    }

    if (!Array.isArray(rawQuestion.options) || rawQuestion.options.length !== 4) {
      return {
        ok: false,
        error: `Question #${i + 1} must include exactly 4 options.`
      };
    }

    const options = rawQuestion.options.map((option) => String(option).trim());
    if (options.some((option) => option.length === 0)) {
      return {
        ok: false,
        error: `Question #${i + 1} has an empty option.`
      };
    }

    const correctOptionIndex = parseCorrectOption(
      rawQuestion.correctOptionIndex ?? rawQuestion.correctOption
    );

    if (correctOptionIndex === null) {
      return {
        ok: false,
        error: `Question #${i + 1} must include correctOptionIndex (0-3) or correctOption (A-D).`
      };
    }

    const tier = parseDifficultyTier(rawQuestion.difficulty ?? rawQuestion.tier ?? 3);
    if (!tier) {
      return {
        ok: false,
        error: `Question #${i + 1} has an invalid difficulty. Use 1-5.`
      };
    }

    const difficultyMeta = DIFFICULTY_META[tier];
    normalizedQuestions.push({
      id,
      text,
      options,
      correctOptionIndex,
      difficultyTier: tier,
      difficultyLabel: difficultyMeta.label,
      basePoints: difficultyMeta.basePoints,
      hint: typeof rawQuestion.hint === "string" ? rawQuestion.hint.trim() : ""
    });
  }

  return { ok: true, questions: normalizedQuestions };
}

class GameEngine {
  constructor() {
    this.resetAll();
  }

  resetAll() {
    this.phase = "lobby";
    this.joinCode = this.createJoinCode();
    this.hostSocketId = null;

    this.roundsTotal = 3;
    this.currentRound = 0;
    this.turnOrder = [];
    this.turnIndex = 0;

    this.questions = [];
    this.questionById = new Map();
    this.questionHistoryByTeam = this.createQuestionHistory();
    this.wrongAnswerLog = [];

    this.currentTurn = null;
    this.turnAdvanceTimeoutId = null;
    this.notifications = [];

    this.teams = this.createTeamsState();
  }

  createJoinCode() {
    return String(crypto.randomInt(100000, 1000000));
  }

  createTeamsState() {
    const teams = {};

    for (const teamId of TEAM_IDS) {
      teams[teamId] = {
        id: teamId,
        name: TEAM_META[teamId].name,
        color: TEAM_META[teamId].color,
        emoji: TEAM_META[teamId].emoji,
        connected: false,
        socketId: null,
        deviceName: "",
        score: 0,
        abilities: {
          doubleDownUsed: false,
          stealUsed: false,
          hintsLeft: 3,
          swapUsed: false,
          shieldArmed: false,
          shieldUsed: false
        }
      };
    }

    return teams;
  }

  createQuestionHistory() {
    const history = {};

    for (const teamId of TEAM_IDS) {
      history[teamId] = new Set();
    }

    return history;
  }

  setHostSocket(socketId) {
    this.hostSocketId = socketId;
    return { ok: true };
  }

  removeSocket(socketId) {
    if (this.hostSocketId === socketId) {
      this.hostSocketId = null;
    }

    for (const teamId of TEAM_IDS) {
      if (this.teams[teamId].socketId === socketId) {
        this.teams[teamId].socketId = null;
        this.teams[teamId].connected = false;
      }
    }
  }

  regenerateJoinCode() {
    if (this.phase !== "lobby") {
      return { ok: false, error: "Join code can only be changed in the lobby." };
    }

    this.joinCode = this.createJoinCode();
    return { ok: true, joinCode: this.joinCode };
  }

  setGameConfig({ rounds, questions }) {
    if (this.phase !== "lobby") {
      return { ok: false, error: "Game config can only be changed in the lobby." };
    }

    const parsedRounds = Number(rounds);
    if (!Number.isInteger(parsedRounds) || parsedRounds < 1 || parsedRounds > 25) {
      return { ok: false, error: "Rounds must be an integer between 1 and 25." };
    }

    const normalized = normalizeQuestions(questions);
    if (!normalized.ok) {
      return normalized;
    }

    if (normalized.questions.length < 4) {
      return {
        ok: false,
        error: "Add at least 4 questions to run a game."
      };
    }

    this.roundsTotal = parsedRounds;
    this.questions = normalized.questions;
    this.questionById = new Map(normalized.questions.map((question) => [question.id, question]));

    return {
      ok: true,
      questionCount: this.questions.length,
      roundsTotal: this.roundsTotal
    };
  }

  joinTeam({ socketId, joinCode, teamId, deviceName }) {
    if (joinCode !== this.joinCode) {
      return { ok: false, error: "Invalid join code." };
    }

    if (!TEAM_IDS.includes(teamId)) {
      return { ok: false, error: "Invalid team id." };
    }

    const team = this.teams[teamId];
    const replacedSocketId = team.socketId && team.socketId !== socketId ? team.socketId : null;

    team.socketId = socketId;
    team.connected = true;
    team.deviceName = typeof deviceName === "string" ? deviceName.trim() : "";

    this.addNotification(
      `${team.name} connected${team.deviceName ? ` (${team.deviceName})` : ""}.`,
      "connection"
    );

    return {
      ok: true,
      replacedSocketId,
      teamId
    };
  }

  canStartGame() {
    if (this.phase !== "lobby") {
      return { ok: false, error: "Game is already running." };
    }

    if (this.questions.length === 0) {
      return { ok: false, error: "No questions loaded." };
    }

    const disconnectedTeams = TEAM_IDS.filter((teamId) => !this.teams[teamId].connected);
    if (disconnectedTeams.length > 0) {
      return {
        ok: false,
        error: `Waiting for teams: ${disconnectedTeams.join(", ")}`
      };
    }

    return { ok: true };
  }

  startGame() {
    const startCheck = this.canStartGame();
    if (!startCheck.ok) {
      return startCheck;
    }

    this.clearAllTimers();

    this.phase = "in_game";
    this.currentRound = 1;
    this.turnOrder = [];
    this.turnIndex = 0;
    this.questionHistoryByTeam = this.createQuestionHistory();
    this.wrongAnswerLog = [];
    this.currentTurn = null;
    this.notifications = [];

    for (const teamId of TEAM_IDS) {
      this.teams[teamId].score = 0;
      this.teams[teamId].abilities = {
        doubleDownUsed: false,
        stealUsed: false,
        hintsLeft: 3,
        swapUsed: false,
        shieldArmed: false,
        shieldUsed: false
      };
    }

    this.addNotification("Game started.", "system");
    this.startRound();

    return { ok: true };
  }

  resetToLobby() {
    const hostSocketId = this.hostSocketId;
    const joinCode = this.joinCode;
    const roundsTotal = this.roundsTotal;
    const questions = [...this.questions];

    const teamConnections = TEAM_IDS.map((teamId) => ({
      teamId,
      socketId: this.teams[teamId].socketId,
      connected: this.teams[teamId].connected,
      deviceName: this.teams[teamId].deviceName
    }));

    this.clearAllTimers();
    this.resetAll();

    this.hostSocketId = hostSocketId;
    this.joinCode = joinCode;
    this.roundsTotal = roundsTotal;
    this.questions = questions;
    this.questionById = new Map(questions.map((question) => [question.id, question]));

    for (const connection of teamConnections) {
      this.teams[connection.teamId].socketId = connection.socketId;
      this.teams[connection.teamId].connected = connection.connected;
      this.teams[connection.teamId].deviceName = connection.deviceName;
    }

    this.addNotification("Returned to lobby.", "system");
    return { ok: true };
  }

  startRound() {
    if (this.currentRound > this.roundsTotal) {
      this.endGame();
      return;
    }

    this.turnOrder = shuffleArray(TEAM_IDS);
    this.turnIndex = 0;

    this.addNotification(`Round ${this.currentRound} started.`, "round");
    this.startTurn();
  }

  startTurn() {
    const teamId = this.turnOrder[this.turnIndex];
    const pendingQuestion = this.drawQuestionForTeam(teamId, []);

    if (!pendingQuestion) {
      this.endGame();
      return;
    }

    const waitingForBlueStealDecision =
      teamId === "blue" &&
      !this.teams.blue.abilities.stealUsed &&
      this.currentRound > 1 &&
      this.getStealableQuestions().length > 0;

    this.currentTurn = {
      id: crypto.randomUUID(),
      teamId,
      phase: "pre-question",
      pendingQuestionId: pendingQuestion.id,
      displayedQuestion: null,
      allowReveal: !waitingForBlueStealDecision,
      waitingForBlueStealDecision,
      isSteal: false,
      stealMeta: null,
      redDoubleActive: false,
      greenSwapDeclared: false,
      hintRequested: false,
      hintText: "",
      answerStartedAt: null,
      answerDeadlineAt: null,
      selectedOptionIndex: null,
      focusWarnings: 0,
      focusLost: false,
      focusGraceTimeoutId: null,
      turnTimeoutId: null,
      resultSummary: null
    };

    this.addNotification(`${TEAM_META[teamId].name} turn started.`, "turn", teamId);
  }

  drawQuestionForTeam(teamId, excludedQuestionIds) {
    const unseenQuestions = this.questions.filter(
      (question) =>
        !this.questionHistoryByTeam[teamId].has(question.id) &&
        !excludedQuestionIds.includes(question.id)
    );

    const candidatePool =
      unseenQuestions.length > 0
        ? unseenQuestions
        : this.questions.filter((question) => !excludedQuestionIds.includes(question.id));

    if (candidatePool.length === 0) {
      return null;
    }

    return candidatePool[crypto.randomInt(0, candidatePool.length)];
  }

  buildDisplayedQuestion(questionId) {
    const source = this.questionById.get(questionId);

    if (!source) {
      return null;
    }

    const indexOrder = shuffleArray([0, 1, 2, 3]);

    return {
      id: source.id,
      text: source.text,
      options: indexOrder.map((index) => source.options[index]),
      correctOptionIndex: indexOrder.indexOf(source.correctOptionIndex),
      difficultyTier: source.difficultyTier,
      difficultyLabel: source.difficultyLabel,
      basePoints: source.basePoints,
      hint: source.hint
    };
  }

  getStealableQuestions() {
    return this.wrongAnswerLog
      .filter((entry) => entry.teamId !== "blue")
      .map((entry) => {
        const question = this.questionById.get(entry.questionId);

        return {
          id: entry.id,
          fromTeamId: entry.teamId,
          fromTeamName: TEAM_META[entry.teamId].name,
          questionId: entry.questionId,
          basePoints: entry.basePoints,
          text: question ? question.text : "Unknown question"
        };
      });
  }

  isActiveTeam(teamId) {
    return this.currentTurn && this.currentTurn.teamId === teamId;
  }

  revealQuestion(teamId) {
    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "pre-question") {
      return { ok: false, error: "Question cannot be revealed right now." };
    }

    if (this.currentTurn.waitingForBlueStealDecision) {
      return { ok: false, error: "Blue must use or skip Steal first." };
    }

    if (!this.currentTurn.allowReveal) {
      return { ok: false, error: "Reveal is not available right now." };
    }

    const displayedQuestion = this.buildDisplayedQuestion(this.currentTurn.pendingQuestionId);
    if (!displayedQuestion) {
      return { ok: false, error: "Could not load question." };
    }

    this.currentTurn.phase = "question";
    this.currentTurn.displayedQuestion = displayedQuestion;
    this.currentTurn.answerStartedAt = Date.now();
    this.currentTurn.answerDeadlineAt = Date.now() + TURN_TIME_SECONDS * 1000;

    this.currentTurn.turnTimeoutId = setTimeout(() => {
      this.handleAnswerTimeout();
    }, TURN_TIME_SECONDS * 1000);

    this.addNotification(`${TEAM_META[teamId].name} question revealed.`, "turn", teamId);

    return { ok: true };
  }

  declareRedDouble(teamId) {
    if (teamId !== "red") {
      return { ok: false, error: "Only Red can use Double Down." };
    }

    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "pre-question") {
      return { ok: false, error: "Double Down must be declared before reveal." };
    }

    if (this.teams.red.abilities.doubleDownUsed) {
      return { ok: false, error: "Red has already used Double Down." };
    }

    this.teams.red.abilities.doubleDownUsed = true;
    this.currentTurn.redDoubleActive = true;

    this.addNotification("Red declared Double Down.", "ability", "red");
    return { ok: true };
  }

  declareGreenSwap(teamId) {
    if (teamId !== "green") {
      return { ok: false, error: "Only Green can use Swap." };
    }

    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "pre-question") {
      return { ok: false, error: "Swap must be declared before reveal." };
    }

    if (this.teams.green.abilities.swapUsed) {
      return { ok: false, error: "Green has already used Swap." };
    }

    this.teams.green.abilities.swapUsed = true;
    this.currentTurn.greenSwapDeclared = true;

    const oldQuestionId = this.currentTurn.pendingQuestionId;
    const replacement = this.drawQuestionForTeam("green", [oldQuestionId]);

    if (replacement) {
      this.currentTurn.pendingQuestionId = replacement.id;
    }

    this.addNotification("Green used Swap before reveal.", "ability", "green");
    return { ok: true };
  }

  activateGreenShield(teamId) {
    if (teamId !== "green") {
      return { ok: false, error: "Only Green can activate Shield." };
    }

    if (this.phase !== "in_game") {
      return { ok: false, error: "Shield can only be activated during a game." };
    }

    if (this.teams.green.abilities.shieldUsed) {
      return { ok: false, error: "Green has already used Shield." };
    }

    if (this.teams.green.abilities.shieldArmed) {
      return { ok: false, error: "Shield is already armed." };
    }

    this.teams.green.abilities.shieldArmed = true;
    this.addNotification("Green armed Shield.", "ability", "green");

    return { ok: true };
  }

  skipBlueSteal(teamId) {
    if (teamId !== "blue") {
      return { ok: false, error: "Only Blue can skip Steal." };
    }

    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "pre-question" || !this.currentTurn.waitingForBlueStealDecision) {
      return { ok: false, error: "Steal decision is not active." };
    }

    this.currentTurn.waitingForBlueStealDecision = false;
    this.currentTurn.allowReveal = true;

    this.addNotification("Blue skipped Steal.", "ability", "blue");
    return { ok: true };
  }

  useBlueSteal(teamId, wrongAnswerId) {
    if (teamId !== "blue") {
      return { ok: false, error: "Only Blue can use Steal." };
    }

    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "pre-question" || !this.currentTurn.waitingForBlueStealDecision) {
      return { ok: false, error: "Steal is not available right now." };
    }

    if (this.teams.blue.abilities.stealUsed) {
      return { ok: false, error: "Blue has already used Steal." };
    }

    const targetEntry = this.wrongAnswerLog.find((entry) => entry.id === wrongAnswerId);
    if (!targetEntry || targetEntry.teamId === "blue") {
      return { ok: false, error: "Selected steal target is not available." };
    }

    this.teams.blue.abilities.stealUsed = true;
    this.currentTurn.waitingForBlueStealDecision = false;

    if (
      targetEntry.teamId === "green" &&
      this.teams.green.abilities.shieldArmed &&
      !this.teams.green.abilities.shieldUsed
    ) {
      this.teams.green.abilities.shieldArmed = false;
      this.teams.green.abilities.shieldUsed = true;

      this.currentTurn.isSteal = true;
      this.currentTurn.stealMeta = {
        blocked: true,
        targetTeamId: "green",
        questionId: targetEntry.questionId,
        basePoints: targetEntry.basePoints
      };
      this.currentTurn.phase = "result";
      this.currentTurn.resultSummary = {
        message: "Green Shield blocked Blue's Steal. Blue ability is spent.",
        scoreDeltas: {},
        correct: false,
        timedOut: false,
        antiCheatForfeit: false,
        speedMultiplier: 0,
        selectedOptionIndex: null,
        correctOptionIndex: null
      };

      this.addNotification("Blue Steal was blocked by Green Shield.", "ability");
      this.scheduleAdvanceTurn();

      return { ok: true, blocked: true };
    }

    this.currentTurn.isSteal = true;
    this.currentTurn.stealMeta = {
      blocked: false,
      targetTeamId: targetEntry.teamId,
      questionId: targetEntry.questionId,
      basePoints: targetEntry.basePoints
    };
    this.currentTurn.pendingQuestionId = targetEntry.questionId;
    this.currentTurn.allowReveal = true;

    this.addNotification(
      `Blue is stealing from ${TEAM_META[targetEntry.teamId].name}.`,
      "ability",
      "blue"
    );

    return this.revealQuestion("blue");
  }

  requestYellowHint(teamId) {
    if (teamId !== "yellow") {
      return { ok: false, error: "Only Yellow can request hints." };
    }

    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "question") {
      return { ok: false, error: "Hints can only be requested during the question timer." };
    }

    if (this.currentTurn.hintRequested) {
      return { ok: false, error: "Hint already used for this question." };
    }

    if (this.teams.yellow.abilities.hintsLeft <= 0) {
      return { ok: false, error: "No hints left." };
    }

    this.teams.yellow.abilities.hintsLeft -= 1;
    this.currentTurn.hintRequested = true;
    this.currentTurn.hintText = this.currentTurn.displayedQuestion.hint || "No hint available.";

    this.addNotification("Yellow used a public hint.", "ability", "yellow");

    return { ok: true, hint: this.currentTurn.hintText };
  }

  submitAnswer(teamId, optionIndex) {
    if (!this.isActiveTeam(teamId)) {
      return { ok: false, error: "It is not your turn." };
    }

    if (this.currentTurn.phase !== "question") {
      return { ok: false, error: "No active question to answer." };
    }

    const parsedIndex = Number(optionIndex);
    if (!Number.isInteger(parsedIndex) || parsedIndex < 0 || parsedIndex > 3) {
      return { ok: false, error: "Answer must be option 0 to 3." };
    }

    return this.resolveTurn({
      selectedOptionIndex: parsedIndex,
      timedOut: false,
      antiCheatForfeit: false
    });
  }

  handleAnswerTimeout() {
    if (!this.currentTurn || this.currentTurn.phase !== "question") {
      return;
    }

    this.resolveTurn({
      selectedOptionIndex: null,
      timedOut: true,
      antiCheatForfeit: false
    });
  }

  resolveTurn({ selectedOptionIndex, timedOut, antiCheatForfeit }) {
    if (!this.currentTurn || this.currentTurn.phase !== "question") {
      return { ok: false, error: "No question is currently being resolved." };
    }

    this.clearCurrentQuestionTimers();

    const turn = this.currentTurn;
    const teamId = turn.teamId;
    const question = turn.displayedQuestion;

    turn.phase = "result";
    turn.selectedOptionIndex = selectedOptionIndex;

    const scoreDeltas = {};
    let message = "";
    let speedMultiplier = 0;
    let elapsedMs = 0;

    const isCorrect =
      !timedOut &&
      !antiCheatForfeit &&
      selectedOptionIndex === question.correctOptionIndex;

    if (antiCheatForfeit) {
      const penalty = question.basePoints;
      this.teams[teamId].score -= penalty;
      scoreDeltas[teamId] = -penalty;
      message = `${TEAM_META[teamId].name} forfeited for anti-cheat violation.`;
      this.markQuestionSeen(teamId, question.id);
    } else if (turn.isSteal) {
      const basePoints = turn.stealMeta.basePoints;

      if (isCorrect) {
        const blueGain = basePoints * 2;
        const targetLoss = basePoints;

        this.teams.blue.score += blueGain;
        this.teams[turn.stealMeta.targetTeamId].score -= targetLoss;

        scoreDeltas.blue = blueGain;
        scoreDeltas[turn.stealMeta.targetTeamId] = -targetLoss;

        message = `Blue Steal succeeded for +${blueGain}. ${TEAM_META[turn.stealMeta.targetTeamId].name} lost ${targetLoss}.`;
      } else {
        const blueLoss = basePoints * 2;
        this.teams.blue.score -= blueLoss;
        scoreDeltas.blue = -blueLoss;

        message = timedOut
          ? "Blue Steal failed: time expired."
          : "Blue Steal failed: incorrect answer.";
      }

      this.markQuestionSeen("blue", question.id);
    } else {
      const basePoints = question.basePoints;

      if (isCorrect) {
        elapsedMs = Date.now() - turn.answerStartedAt;
        const abilityMultiplier = turn.redDoubleActive ? 2 : 1;
        speedMultiplier = getSpeedMultiplier(elapsedMs);

        const gainedPoints = pointsForCorrectAnswer({
          basePoints,
          elapsedMs,
          abilityMultiplier
        });

        this.teams[teamId].score += gainedPoints;
        scoreDeltas[teamId] = gainedPoints;

        message = `${TEAM_META[teamId].name} answered correctly for +${gainedPoints}.`;
      } else {
        if (turn.redDoubleActive) {
          const redLoss = basePoints * 2;
          this.teams.red.score -= redLoss;
          scoreDeltas.red = -redLoss;

          message = timedOut
            ? "Red timed out while Double Down was active."
            : "Red missed while Double Down was active.";
        } else {
          message = timedOut ? "Time expired. No points awarded." : "Incorrect answer. No points awarded.";
        }

        this.logWrongAnswer({
          teamId,
          questionId: question.id,
          basePoints
        });
      }

      this.markQuestionSeen(teamId, question.id);
    }

    turn.resultSummary = {
      message,
      scoreDeltas,
      correct: isCorrect,
      timedOut,
      antiCheatForfeit,
      speedMultiplier,
      selectedOptionIndex,
      correctOptionIndex: question.correctOptionIndex
    };

    this.addNotification(message, "result", teamId);
    this.scheduleAdvanceTurn();

    return { ok: true, resultSummary: turn.resultSummary };
  }

  handleFocusLost(teamId) {
    if (!this.isActiveTeam(teamId) || this.currentTurn.phase !== "question") {
      return { ok: true };
    }

    if (this.currentTurn.focusLost) {
      return { ok: true };
    }

    this.currentTurn.focusLost = true;

    if (this.currentTurn.focusGraceTimeoutId) {
      return { ok: true };
    }

    const turnId = this.currentTurn.id;
    this.currentTurn.focusGraceTimeoutId = setTimeout(() => {
      if (!this.currentTurn || this.currentTurn.id !== turnId) {
        return;
      }

      if (this.currentTurn.phase !== "question" || !this.currentTurn.focusLost) {
        return;
      }

      this.currentTurn.focusGraceTimeoutId = null;
      this.currentTurn.focusWarnings += 1;

      this.addNotification(
        `${TEAM_META[teamId].name} focus warning ${this.currentTurn.focusWarnings}/2.`,
        "anti_cheat",
        teamId
      );

      if (this.currentTurn.focusWarnings >= 2) {
        this.resolveTurn({
          selectedOptionIndex: null,
          timedOut: false,
          antiCheatForfeit: true
        });
      }
    }, FOCUS_GRACE_SECONDS * 1000);

    return { ok: true };
  }

  handleFocusRestored(teamId) {
    if (!this.isActiveTeam(teamId) || this.currentTurn.phase !== "question") {
      return { ok: true };
    }

    this.currentTurn.focusLost = false;

    if (this.currentTurn.focusGraceTimeoutId) {
      clearTimeout(this.currentTurn.focusGraceTimeoutId);
      this.currentTurn.focusGraceTimeoutId = null;
    }

    return { ok: true };
  }

  applyManualScoreAdjustment(teamId, delta) {
    if (!TEAM_IDS.includes(teamId)) {
      return { ok: false, error: "Invalid team id for score adjustment." };
    }

    const parsedDelta = Number(delta);
    if (!Number.isFinite(parsedDelta)) {
      return { ok: false, error: "Score adjustment must be a number." };
    }

    this.teams[teamId].score += parsedDelta;

    this.addNotification(
      `Host adjusted ${TEAM_META[teamId].name} score by ${parsedDelta > 0 ? "+" : ""}${parsedDelta}.`,
      "admin"
    );

    return { ok: true };
  }

  scheduleAdvanceTurn() {
    if (this.turnAdvanceTimeoutId) {
      clearTimeout(this.turnAdvanceTimeoutId);
    }

    this.turnAdvanceTimeoutId = setTimeout(() => {
      this.turnAdvanceTimeoutId = null;
      this.advanceTurn();
    }, 3500);
  }

  advanceTurn() {
    if (this.phase !== "in_game") {
      return;
    }

    if (this.turnIndex >= this.turnOrder.length - 1) {
      this.currentRound += 1;

      if (this.currentRound > this.roundsTotal) {
        this.endGame();
        return;
      }

      this.startRound();
      return;
    }

    this.turnIndex += 1;
    this.startTurn();
  }

  endGame() {
    this.clearAllTimers();
    this.phase = "ended";
    this.currentTurn = null;

    const sortedTeams = this.getSortedScoreboard();
    if (sortedTeams.length > 0) {
      const winner = sortedTeams[0];
      this.addNotification(`Game over. Winner: ${winner.name}.`, "system");
    } else {
      this.addNotification("Game over.", "system");
    }
  }

  markQuestionSeen(teamId, questionId) {
    this.questionHistoryByTeam[teamId].add(questionId);
  }

  logWrongAnswer({ teamId, questionId, basePoints }) {
    this.wrongAnswerLog.push({
      id: crypto.randomUUID(),
      teamId,
      questionId,
      basePoints,
      timestamp: Date.now()
    });
  }

  addNotification(message, type = "info", teamId = null) {
    this.notifications.push({
      id: crypto.randomUUID(),
      type,
      teamId,
      message,
      timestamp: Date.now()
    });

    if (this.notifications.length > 60) {
      this.notifications = this.notifications.slice(-60);
    }
  }

  clearCurrentQuestionTimers() {
    if (!this.currentTurn) {
      return;
    }

    if (this.currentTurn.turnTimeoutId) {
      clearTimeout(this.currentTurn.turnTimeoutId);
      this.currentTurn.turnTimeoutId = null;
    }

    if (this.currentTurn.focusGraceTimeoutId) {
      clearTimeout(this.currentTurn.focusGraceTimeoutId);
      this.currentTurn.focusGraceTimeoutId = null;
    }

    this.currentTurn.focusLost = false;
  }

  clearAllTimers() {
    this.clearCurrentQuestionTimers();

    if (this.turnAdvanceTimeoutId) {
      clearTimeout(this.turnAdvanceTimeoutId);
      this.turnAdvanceTimeoutId = null;
    }
  }

  getSortedScoreboard() {
    return this.getTeamsPublicState().sort((a, b) => b.score - a.score);
  }

  getTeamsPublicState() {
    return TEAM_IDS.map((teamId) => {
      const team = this.teams[teamId];

      return {
        id: team.id,
        name: team.name,
        color: team.color,
        emoji: team.emoji,
        connected: team.connected,
        deviceName: team.deviceName,
        score: team.score,
        abilities: { ...team.abilities }
      };
    });
  }

  toPublicQuestion(question, includeCorrectOption) {
    if (!question) {
      return null;
    }

    if (includeCorrectOption) {
      return { ...question };
    }

    const { correctOptionIndex, ...withoutCorrectAnswer } = question;
    return withoutCorrectAnswer;
  }

  getHostTurnState() {
    if (!this.currentTurn) {
      return null;
    }

    const turn = this.currentTurn;
    const state = {
      teamId: turn.teamId,
      phase: turn.phase,
      waitingForBlueStealDecision: turn.waitingForBlueStealDecision,
      redDoubleActive: turn.redDoubleActive,
      greenSwapDeclared: turn.greenSwapDeclared,
      isSteal: turn.isSteal,
      hintText: turn.hintText,
      answerDeadlineAt: turn.answerDeadlineAt,
      focusWarnings: turn.focusWarnings,
      resultSummary: turn.resultSummary,
      stealableQuestions:
        turn.phase === "pre-question" && turn.waitingForBlueStealDecision
          ? this.getStealableQuestions()
          : []
    };

    if (turn.phase === "pre-question") {
      const pendingSource = this.questionById.get(turn.pendingQuestionId);
      if (pendingSource) {
        state.pendingQuestion = {
          id: pendingSource.id,
          text: pendingSource.text,
          options: [...pendingSource.options],
          correctOptionIndex: pendingSource.correctOptionIndex,
          difficultyLabel: pendingSource.difficultyLabel,
          basePoints: pendingSource.basePoints,
          hint: pendingSource.hint
        };
      }
    }

    if (turn.phase === "question" || turn.phase === "result") {
      state.question = this.toPublicQuestion(turn.displayedQuestion, true);
      state.selectedOptionIndex = turn.selectedOptionIndex;
    }

    return state;
  }

  getTeamTurnState(teamId) {
    if (!this.currentTurn) {
      return null;
    }

    const turn = this.currentTurn;
    const isActive = turn.teamId === teamId;

    const state = {
      teamId: turn.teamId,
      phase: turn.phase,
      isActive,
      waitingForBlueStealDecision: turn.waitingForBlueStealDecision,
      hintText: turn.hintText,
      answerDeadlineAt: turn.answerDeadlineAt,
      focusWarnings: turn.focusWarnings,
      resultSummary: turn.resultSummary,
      selectedOptionIndex: turn.selectedOptionIndex,
      canReveal: isActive && turn.phase === "pre-question" && turn.allowReveal && !turn.waitingForBlueStealDecision,
      canUseRedDouble:
        isActive && teamId === "red" && turn.phase === "pre-question" && !this.teams.red.abilities.doubleDownUsed,
      canUseGreenSwap:
        isActive &&
        teamId === "green" &&
        turn.phase === "pre-question" &&
        !this.teams.green.abilities.swapUsed,
      canUseBlueSteal:
        isActive &&
        teamId === "blue" &&
        turn.phase === "pre-question" &&
        turn.waitingForBlueStealDecision &&
        !this.teams.blue.abilities.stealUsed,
      canSkipBlueSteal:
        isActive && teamId === "blue" && turn.phase === "pre-question" && turn.waitingForBlueStealDecision,
      canUseYellowHint:
        isActive &&
        teamId === "yellow" &&
        turn.phase === "question" &&
        !turn.hintRequested &&
        this.teams.yellow.abilities.hintsLeft > 0,
      stealableQuestions:
        isActive &&
        teamId === "blue" &&
        turn.phase === "pre-question" &&
        turn.waitingForBlueStealDecision
          ? this.getStealableQuestions()
          : []
    };

    if (turn.phase === "question") {
      state.question = isActive ? this.toPublicQuestion(turn.displayedQuestion, false) : null;
    } else if (turn.phase === "result") {
      state.question = this.toPublicQuestion(turn.displayedQuestion, true);
    } else {
      state.question = null;
    }

    return state;
  }

  getHostState() {
    const startCheck = this.canStartGame();

    return {
      role: "host",
      phase: this.phase,
      joinCode: this.joinCode,
      roundsTotal: this.roundsTotal,
      currentRound: this.currentRound,
      questionCount: this.questions.length,
      canStartGame: startCheck.ok,
      startGameError: startCheck.ok ? "" : startCheck.error,
      turnOrder: [...this.turnOrder],
      activeTeamId: this.currentTurn ? this.currentTurn.teamId : null,
      teams: this.getTeamsPublicState(),
      turn: this.getHostTurnState(),
      notifications: this.notifications.slice(-30)
    };
  }

  getTeamState(teamId) {
    if (!TEAM_IDS.includes(teamId)) {
      return null;
    }

    const teams = this.getTeamsPublicState();

    return {
      role: "team",
      phase: this.phase,
      joinCode: this.joinCode,
      roundsTotal: this.roundsTotal,
      currentRound: this.currentRound,
      myTeamId: teamId,
      myTeam: teams.find((team) => team.id === teamId) || null,
      activeTeamId: this.currentTurn ? this.currentTurn.teamId : null,
      teams,
      turn: this.getTeamTurnState(teamId),
      canActivateGreenShield:
        teamId === "green" &&
        this.phase === "in_game" &&
        !this.teams.green.abilities.shieldArmed &&
        !this.teams.green.abilities.shieldUsed,
      notifications: this.notifications.slice(-20)
    };
  }
}

module.exports = {
  GameEngine,
  normalizeQuestions
};
