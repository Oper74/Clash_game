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
    joinSection: document.getElementById("joinSection"),
    joinForm: document.getElementById("joinForm"),
    joinCodeInput: document.getElementById("joinCodeInput"),
    teamSelect: document.getElementById("teamSelect"),
    deviceNameInput: document.getElementById("deviceNameInput"),
    gameSection: document.getElementById("gameSection"),
    statusCard: document.getElementById("statusCard"),
    timerStrip: document.getElementById("timerStrip"),
    scoreboardWrap: document.getElementById("scoreboardWrap"),
    questionPanel: document.getElementById("questionPanel"),
    actionPanel: document.getElementById("actionPanel"),
    eventFeed: document.getElementById("eventFeed")
  };

  let latestState = null;
  let joinedTeamId = null;
  let focusLostReported = false;

  function showError(message) {
    ui.errorBanner.textContent = message;
    ui.errorBanner.classList.remove("hidden");

    window.clearTimeout(showError.timeoutId);
    showError.timeoutId = window.setTimeout(() => {
      ui.errorBanner.classList.add("hidden");
    }, 3400);
  }

  function shouldMonitorFocus() {
    return (
      latestState &&
      latestState.phase === "in_game" &&
      latestState.turn &&
      latestState.turn.phase === "question" &&
      latestState.turn.isActive
    );
  }

  function reportFocusLost() {
    if (!shouldMonitorFocus() || focusLostReported) {
      return;
    }

    focusLostReported = true;
    socket.emit("team:focusLost");
  }

  function reportFocusRestored() {
    if (!focusLostReported) {
      return;
    }

    focusLostReported = false;
    socket.emit("team:focusRestored");
  }

  function renderStatus(state) {
    const myTeamName = state.myTeam ? state.myTeam.name : "Unknown";

    if (state.phase === "lobby") {
      ui.statusCard.innerHTML = `Joined as <strong>${escapeHtml(
        myTeamName
      )}</strong>. Waiting for host to start the game.`;
      return;
    }

    if (state.phase === "ended") {
      ui.statusCard.innerHTML = "Game ended. Check final standings.";
      return;
    }

    if (!state.turn) {
      ui.statusCard.innerHTML = "Preparing next turn...";
      return;
    }

    if (state.turn.isActive) {
      const phaseText = state.turn.phase.replaceAll("-", " ").replaceAll("_", " ");
      ui.statusCard.innerHTML = `Your team is active.<br>Turn phase: <strong>${escapeHtml(phaseText)}</strong>.`;
    } else {
      ui.statusCard.innerHTML = `Waiting for <strong>${escapeHtml(state.turn.teamId)}</strong> to finish.`;
    }
  }

  function renderTimer(state) {
    if (state.turn && state.turn.phase === "question" && state.turn.answerDeadlineAt) {
      ui.timerStrip.textContent = `Time left: ${formatCountdown(state.turn.answerDeadlineAt)}`;
    } else {
      ui.timerStrip.textContent = "";
    }
  }

  function renderQuestionPanel(state) {
    if (!state.turn) {
      ui.questionPanel.innerHTML = "No active turn.";
      return;
    }

    const turn = state.turn;

    if (turn.phase === "pre-question") {
      if (turn.isActive) {
        ui.questionPanel.innerHTML = "Use any pre-question ability, then reveal your question.";
      } else {
        ui.questionPanel.innerHTML = "Another team is preparing their turn.";
      }
      return;
    }

    if (turn.phase === "question") {
      if (!turn.isActive || !turn.question) {
        const hint = turn.hintText ? `<div class="tiny-note">Public hint: ${escapeHtml(turn.hintText)}</div>` : "";
        ui.questionPanel.innerHTML = `Another team is answering right now.${hint}`;
        return;
      }

      const question = turn.question;
      const options = question.options
        .map(
          (option, index) =>
            `<div class="option-item"><strong>${optionLetter(index)}.</strong> ${escapeHtml(option)}</div>`
        )
        .join("");

      const hint = turn.hintText ? `<div class="tiny-note">Public hint: ${escapeHtml(turn.hintText)}</div>` : "";

      ui.questionPanel.innerHTML = `
        <div><strong>${escapeHtml(question.text)}</strong></div>
        <div class="tiny-note">${escapeHtml(question.difficultyLabel)} | ${question.basePoints} pts</div>
        <div class="option-list">${options}</div>
        ${hint}
      `;
      return;
    }

    if (turn.phase === "result") {
      if (!turn.question) {
        ui.questionPanel.innerHTML = `${escapeHtml(turn.resultSummary?.message || "Turn complete.")}`;
        return;
      }

      const question = turn.question;
      const selected = turn.resultSummary?.selectedOptionIndex;
      const correct = turn.resultSummary?.correctOptionIndex;

      const options = question.options
        .map((option, index) => {
          const classes = ["option-item"];
          if (index === selected) {
            classes.push("selected");
          }
          if (index === correct) {
            classes.push("correct");
          }

          return `<div class="${classes.join(" ")}"><strong>${optionLetter(index)}.</strong> ${escapeHtml(
            option
          )}</div>`;
        })
        .join("");

      const hint = turn.hintText ? `<div class="tiny-note">Public hint: ${escapeHtml(turn.hintText)}</div>` : "";

      ui.questionPanel.innerHTML = `
        <div><strong>Turn Result:</strong> ${escapeHtml(turn.resultSummary?.message || "")}</div>
        <div class="tiny-note">${escapeHtml(question.difficultyLabel)} | ${question.basePoints} pts</div>
        <div class="option-list">${options}</div>
        ${hint}
      `;
      return;
    }

    ui.questionPanel.innerHTML = "";
  }

  function renderActionPanel(state) {
    if (!state.turn) {
      ui.actionPanel.innerHTML = "";
      return;
    }

    const turn = state.turn;
    const cards = [];

    if (state.canActivateGreenShield) {
      cards.push(`
        <div class="action-card">
          <h4>Green Shield</h4>
          <button class="btn btn-outline" data-action="activate-green-shield" type="button">Activate Shield</button>
        </div>
      `);
    }

    if (turn.phase === "pre-question" && turn.isActive) {
      if (turn.canUseRedDouble) {
        cards.push(`
          <div class="action-card">
            <h4>Red Double Down</h4>
            <button class="btn btn-outline" data-action="declare-red-double" type="button">Declare Double Down</button>
          </div>
        `);
      }

      if (turn.canUseGreenSwap) {
        cards.push(`
          <div class="action-card">
            <h4>Green Swap</h4>
            <button class="btn btn-outline" data-action="declare-green-swap" type="button">Swap Question</button>
          </div>
        `);
      }

      if (turn.canUseBlueSteal) {
        const stealOptions = (turn.stealableQuestions || [])
          .map(
            (item) =>
              `<option value="${escapeHtml(item.id)}">From ${escapeHtml(item.fromTeamName)} | ${item.basePoints} pts | ${escapeHtml(
                item.text
              )}</option>`
          )
          .join("");

        cards.push(`
          <div class="action-card">
            <h4>Blue Steal</h4>
            <label class="field-block" for="stealTargetSelect">
              <span class="field-label">Pick a missed question</span>
              <select id="stealTargetSelect">${stealOptions}</select>
            </label>
            <div class="button-row">
              <button class="btn btn-outline" data-action="use-blue-steal" type="button">Use Steal</button>
              <button class="btn btn-soft" data-action="skip-blue-steal" type="button">Skip Steal</button>
            </div>
          </div>
        `);
      }

      if (turn.canReveal) {
        cards.push(`
          <div class="action-card">
            <h4>Reveal Question</h4>
            <button class="btn btn-primary" data-action="reveal-question" type="button">Reveal & Start Timer</button>
          </div>
        `);
      }
    }

    if (turn.phase === "question" && turn.isActive) {
      if (turn.canUseYellowHint) {
        cards.push(`
          <div class="action-card">
            <h4>Yellow Hint</h4>
            <button class="btn btn-outline" data-action="request-yellow-hint" type="button">Use Public Hint</button>
          </div>
        `);
      }

      if (turn.question) {
        const answerButtons = turn.question.options
          .map(
            (_option, index) =>
              `<button class="btn btn-primary answer-btn" data-action="submit-answer" data-index="${index}" type="button">Submit ${optionLetter(
                index
              )}</button>`
          )
          .join("");

        cards.push(`
          <div class="action-card">
            <h4>Submit Answer</h4>
            <div class="answer-grid">${answerButtons}</div>
          </div>
        `);
      }
    }

    if (cards.length === 0) {
      cards.push(`<div class="action-card">No actions available right now.</div>`);
    }

    ui.actionPanel.innerHTML = cards.join("");
  }

  function renderEvents(state) {
    const items = [...(state.notifications || [])].slice(-18).reverse();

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

  function renderState(state) {
    latestState = state;

    ui.joinSection.classList.add("hidden");
    ui.gameSection.classList.remove("hidden");

    renderStatus(state);
    renderTimer(state);
    ui.scoreboardWrap.innerHTML = renderScoreboard(state.teams);
    renderQuestionPanel(state);
    renderActionPanel(state);
    renderEvents(state);

    if (!shouldMonitorFocus()) {
      reportFocusRestored();
    }
  }

  ui.joinForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const joinCode = ui.joinCodeInput.value.trim();
    const teamId = ui.teamSelect.value;
    const deviceName = ui.deviceNameInput.value.trim();

    if (!joinCode || joinCode.length < 6) {
      showError("Please enter a valid 6-digit join code.");
      return;
    }

    joinedTeamId = teamId;

    socket.emit("team:join", {
      joinCode,
      teamId,
      deviceName
    });
  });

  ui.actionPanel.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) {
      return;
    }

    const action = button.dataset.action;

    if (action === "activate-green-shield") {
      socket.emit("team:activateGreenShield");
      return;
    }

    if (action === "declare-red-double") {
      socket.emit("team:declareRedDouble");
      return;
    }

    if (action === "declare-green-swap") {
      socket.emit("team:declareGreenSwap");
      return;
    }

    if (action === "skip-blue-steal") {
      socket.emit("team:skipBlueSteal");
      return;
    }

    if (action === "use-blue-steal") {
      const select = document.getElementById("stealTargetSelect");
      if (!select?.value) {
        showError("Choose a steal target first.");
        return;
      }

      socket.emit("team:useBlueSteal", { wrongAnswerId: select.value });
      return;
    }

    if (action === "reveal-question") {
      socket.emit("team:revealQuestion");
      return;
    }

    if (action === "request-yellow-hint") {
      socket.emit("team:requestYellowHint");
      return;
    }

    if (action === "submit-answer") {
      const index = Number(button.dataset.index);
      socket.emit("team:submitAnswer", { optionIndex: index });
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!shouldMonitorFocus()) {
      return;
    }

    if (document.visibilityState === "hidden") {
      reportFocusLost();
    } else {
      reportFocusRestored();
    }
  });

  window.addEventListener("blur", () => {
    if (shouldMonitorFocus()) {
      reportFocusLost();
    }
  });

  window.addEventListener("focus", () => {
    if (shouldMonitorFocus()) {
      reportFocusRestored();
    }
  });

  socket.on("team:joined", (payload) => {
    joinedTeamId = payload?.teamId || joinedTeamId;
  });

  socket.on("state:team", (state) => {
    if (!joinedTeamId) {
      joinedTeamId = state.myTeamId;
    }

    renderState(state);
  });

  socket.on("action:error", (payload) => {
    showError(payload?.message || "Action failed.");
  });

  setInterval(() => {
    if (latestState) {
      renderTimer(latestState);
    }
  }, 250);
})();
