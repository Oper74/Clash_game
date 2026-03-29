(() => {
  const socket = io();
  const {
    escapeHtml,
    optionLetter,
    formatCountdown,
    renderScoreboard,
    notificationTime
  } = window.ClashCommon;

  const ui = {
    errorBanner: document.getElementById("errorBanner"),
    joinCode: document.getElementById("joinCode"),
    roundsInput: document.getElementById("roundsInput"),
    questionInput: document.getElementById("questionInput"),
    loadSampleBtn: document.getElementById("loadSampleBtn"),
    saveConfigBtn: document.getElementById("saveConfigBtn"),
    startGameBtn: document.getElementById("startGameBtn"),
    generateCodeBtn: document.getElementById("generateCodeBtn"),
    resetLobbyBtn: document.getElementById("resetLobbyBtn"),
    configStatus: document.getElementById("configStatus"),
    gameMeta: document.getElementById("gameMeta"),
    scoreboardWrap: document.getElementById("scoreboardWrap"),
    turnSummary: document.getElementById("turnSummary"),
    questionDetails: document.getElementById("questionDetails"),
    eventFeed: document.getElementById("eventFeed"),
    adjustTeamSelect: document.getElementById("adjustTeamSelect"),
    adjustDeltaInput: document.getElementById("adjustDeltaInput"),
    applyAdjustBtn: document.getElementById("applyAdjustBtn")
  };

  let latestState = null;

  function showError(message) {
    ui.errorBanner.textContent = message;
    ui.errorBanner.classList.remove("hidden");

    window.clearTimeout(showError.timeoutId);
    showError.timeoutId = window.setTimeout(() => {
      ui.errorBanner.classList.add("hidden");
    }, 3400);
  }

  function showConfigStatus(message) {
    ui.configStatus.textContent = message;
  }

  function parseQuestionJson() {
    try {
      const parsed = JSON.parse(ui.questionInput.value);
      if (!Array.isArray(parsed)) {
        throw new Error("Question payload must be a JSON array.");
      }
      return { ok: true, questions: parsed };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  function renderMeta(state) {
    const phaseLabel = state.phase.replaceAll("_", " ").toUpperCase();

    const pills = [
      `<span class="pill">Phase: ${escapeHtml(phaseLabel)}</span>`,
      `<span class="pill">Round: ${state.currentRound || 0} / ${state.roundsTotal}</span>`,
      `<span class="pill">Questions: ${state.questionCount}</span>`,
      `<span class="pill">Active Team: ${state.activeTeamId ? escapeHtml(state.activeTeamId) : "-"}</span>`
    ];

    ui.gameMeta.innerHTML = pills.join("");
  }

  function renderTurnSummary(state) {
    if (!state.turn) {
      if (state.phase === "lobby") {
        ui.turnSummary.innerHTML = "Waiting in lobby.";
      } else if (state.phase === "ended") {
        ui.turnSummary.innerHTML = "Game ended. Review final scores or return to lobby.";
      } else {
        ui.turnSummary.innerHTML = "Waiting for next turn...";
      }
      return;
    }

    const turn = state.turn;
    const teamName = escapeHtml(turn.teamId);

    if (turn.phase === "pre-question") {
      const stealText = turn.waitingForBlueStealDecision
        ? "Blue must use or skip Steal before reveal."
        : "Waiting for pre-question abilities or reveal.";

      ui.turnSummary.innerHTML = `<strong>${teamName}</strong> pre-question phase.<br>${escapeHtml(stealText)}`;
      return;
    }

    if (turn.phase === "question") {
      ui.turnSummary.innerHTML = `<strong>${teamName}</strong> is answering.<br>Timer: ${formatCountdown(
        turn.answerDeadlineAt
      )}${turn.focusWarnings ? `<br>Focus warnings: ${turn.focusWarnings}/2` : ""}`;
      return;
    }

    if (turn.phase === "result") {
      const deltas = Object.entries(turn.resultSummary?.scoreDeltas || {})
        .map(([id, value]) => `${escapeHtml(id)} ${value >= 0 ? "+" : ""}${value}`)
        .join(" | ");

      ui.turnSummary.innerHTML = `<strong>Result:</strong> ${escapeHtml(
        turn.resultSummary?.message || "No result message."
      )}${deltas ? `<br>${deltas}` : ""}`;
    }
  }

  function renderQuestionBlock(state) {
    const turn = state.turn;

    if (!turn) {
      ui.questionDetails.innerHTML = "";
      return;
    }

    if (turn.phase === "pre-question") {
      if (!turn.pendingQuestion) {
        ui.questionDetails.innerHTML = "Pending question will appear here.";
        return;
      }

      const question = turn.pendingQuestion;
      const optionHtml = question.options
        .map((option, index) => {
          const isCorrect = index === question.correctOptionIndex;
          return `<div class="option-item ${isCorrect ? "correct" : ""}"><strong>${optionLetter(index)}.</strong> ${escapeHtml(
            option
          )}</div>`;
        })
        .join("");

      ui.questionDetails.innerHTML = `
        <div><strong>Pending:</strong> ${escapeHtml(question.text)}</div>
        <div class="tiny-note">${escapeHtml(question.difficultyLabel)} | ${question.basePoints} pts</div>
        <div class="option-list">${optionHtml}</div>
        <div class="tiny-note">Hint: ${escapeHtml(question.hint || "(none)")}</div>
      `;
      return;
    }

    const question = turn.question;
    if (!question) {
      ui.questionDetails.innerHTML = "No question details.";
      return;
    }

    const selected = turn.selectedOptionIndex;
    const correct = question.correctOptionIndex;

    const optionHtml = question.options
      .map((option, index) => {
        const classes = ["option-item"];
        if (index === correct) {
          classes.push("correct");
        }
        if (index === selected) {
          classes.push("selected");
        }

        return `<div class="${classes.join(" ")}"><strong>${optionLetter(index)}.</strong> ${escapeHtml(
          option
        )}</div>`;
      })
      .join("");

    const hintHtml = turn.hintText
      ? `<div class="tiny-note">Public hint: ${escapeHtml(turn.hintText)}</div>`
      : "";

    ui.questionDetails.innerHTML = `
      <div><strong>Question:</strong> ${escapeHtml(question.text)}</div>
      <div class="tiny-note">${escapeHtml(question.difficultyLabel)} | ${question.basePoints} pts</div>
      <div class="option-list">${optionHtml}</div>
      ${hintHtml}
    `;
  }

  function renderEventFeed(state) {
    const items = [...(state.notifications || [])].slice(-20).reverse();

    if (items.length === 0) {
      ui.eventFeed.innerHTML = "<li>No events yet.</li>";
      return;
    }

    ui.eventFeed.innerHTML = items
      .map(
        (item) =>
          `<li><strong>${escapeHtml(notificationTime(item.timestamp))}</strong><br>${escapeHtml(item.message)}</li>`
      )
      .join("");
  }

  function renderAdjustTeamSelect(teams) {
    const selectedValue = ui.adjustTeamSelect.value;

    ui.adjustTeamSelect.innerHTML = teams
      .map((team) => `<option value="${team.id}">${escapeHtml(team.name)}</option>`)
      .join("");

    if (teams.some((team) => team.id === selectedValue)) {
      ui.adjustTeamSelect.value = selectedValue;
    }
  }

  function renderState(state) {
    latestState = state;

    ui.joinCode.textContent = state.joinCode;
    renderMeta(state);
    ui.scoreboardWrap.innerHTML = renderScoreboard(state.teams);
    renderTurnSummary(state);
    renderQuestionBlock(state);
    renderEventFeed(state);
    renderAdjustTeamSelect(state.teams);

    if (state.phase === "lobby") {
      showConfigStatus(state.startGameError || "Ready to start once all teams are online.");
      ui.startGameBtn.disabled = !state.canStartGame;
    } else {
      showConfigStatus("Game running. Config locked until lobby.");
      ui.startGameBtn.disabled = true;
    }
  }

  async function loadSampleQuestions() {
    try {
      const response = await fetch("/data/sample-questions.json", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Sample file not found.");
      }

      const sampleQuestions = await response.json();
      ui.questionInput.value = JSON.stringify(sampleQuestions, null, 2);
      showConfigStatus(`Loaded ${sampleQuestions.length} sample questions.`);
    } catch (error) {
      showError(`Could not load sample: ${error.message}`);
    }
  }

  ui.loadSampleBtn.addEventListener("click", () => {
    loadSampleQuestions();
  });

  ui.saveConfigBtn.addEventListener("click", () => {
    const parsed = parseQuestionJson();
    if (!parsed.ok) {
      showError(parsed.error);
      return;
    }

    socket.emit("host:setConfig", {
      rounds: Number(ui.roundsInput.value),
      questions: parsed.questions
    });
  });

  ui.generateCodeBtn.addEventListener("click", () => {
    socket.emit("host:generateJoinCode");
  });

  ui.startGameBtn.addEventListener("click", () => {
    socket.emit("host:startGame");
  });

  ui.resetLobbyBtn.addEventListener("click", () => {
    socket.emit("host:resetToLobby");
  });

  ui.applyAdjustBtn.addEventListener("click", () => {
    socket.emit("host:adjustScore", {
      teamId: ui.adjustTeamSelect.value,
      delta: Number(ui.adjustDeltaInput.value)
    });
  });

  socket.on("connect", () => {
    socket.emit("host:register");
  });

  socket.on("state:host", (state) => {
    renderState(state);
  });

  socket.on("action:error", (payload) => {
    showError(payload?.message || "Action failed.");
  });

  loadSampleQuestions();
})();
