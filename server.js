const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const express = require("express");
const { Server } = require("socket.io");

const { TEAM_IDS } = require("./src/constants");
const { GameEngine } = require("./src/gameEngine");

const PORT = Number(process.env.PORT) || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const engine = new GameEngine();

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/data", express.static(path.join(__dirname, "data")));

app.get("/health", (_req, res) => {
  res.json({ ok: true, phase: engine.phase });
});

function loadSampleQuestions() {
  const samplePath = path.join(__dirname, "data", "sample-questions.json");

  if (!fs.existsSync(samplePath)) {
    return;
  }

  try {
    const sampleRaw = fs.readFileSync(samplePath, "utf8");
    const sampleQuestions = JSON.parse(sampleRaw);
    const result = engine.setGameConfig({ rounds: 3, questions: sampleQuestions });

    if (!result.ok) {
      console.warn("Sample question load failed:", result.error);
    }
  } catch (error) {
    console.warn("Sample question load failed:", error.message);
  }
}

function emitAllStates() {
  if (engine.hostSocketId) {
    io.to(engine.hostSocketId).emit("state:host", engine.getHostState());
  }

  for (const teamId of TEAM_IDS) {
    const teamSocketId = engine.teams[teamId].socketId;

    if (teamSocketId) {
      io.to(teamSocketId).emit("state:team", engine.getTeamState(teamId));
    }
  }
}

function emitActionError(socket, message) {
  socket.emit("action:error", { message });
}

function hostAction(socket, actionFn) {
  if (socket.data.role !== "host") {
    emitActionError(socket, "Host action rejected: register as host first.");
    return;
  }

  const result = actionFn();
  if (!result.ok) {
    emitActionError(socket, result.error || "Action failed.");
  }

  emitAllStates();
}

function teamAction(socket, actionFn) {
  if (socket.data.role !== "team" || !socket.data.teamId) {
    emitActionError(socket, "Team action rejected: join a team first.");
    return;
  }

  const result = actionFn(socket.data.teamId);
  if (!result.ok) {
    emitActionError(socket, result.error || "Action failed.");
  }

  emitAllStates();
}

io.on("connection", (socket) => {
  socket.on("host:register", () => {
    engine.setHostSocket(socket.id);
    socket.data.role = "host";
    emitAllStates();
  });

  socket.on("host:generateJoinCode", () => {
    hostAction(socket, () => engine.regenerateJoinCode());
  });

  socket.on("host:setConfig", (payload) => {
    hostAction(socket, () =>
      engine.setGameConfig({
        rounds: payload?.rounds,
        questions: payload?.questions
      })
    );
  });

  socket.on("host:startGame", () => {
    hostAction(socket, () => engine.startGame());
  });

  socket.on("host:adjustScore", (payload) => {
    hostAction(socket, () => engine.applyManualScoreAdjustment(payload?.teamId, payload?.delta));
  });

  socket.on("host:resetToLobby", () => {
    hostAction(socket, () => engine.resetToLobby());
  });

  socket.on("team:join", (payload) => {
    const result = engine.joinTeam({
      socketId: socket.id,
      joinCode: payload?.joinCode,
      teamId: payload?.teamId,
      deviceName: payload?.deviceName
    });

    if (!result.ok) {
      emitActionError(socket, result.error || "Join failed.");
      return;
    }

    socket.data.role = "team";
    socket.data.teamId = result.teamId;

    if (result.replacedSocketId) {
      const oldSocket = io.sockets.sockets.get(result.replacedSocketId);
      if (oldSocket) {
        emitActionError(oldSocket, "This team was joined from another device.");
        oldSocket.disconnect(true);
      }
    }

    socket.emit("team:joined", { teamId: result.teamId });
    emitAllStates();
  });

  socket.on("team:revealQuestion", () => {
    teamAction(socket, (teamId) => engine.revealQuestion(teamId));
  });

  socket.on("team:declareRedDouble", () => {
    teamAction(socket, (teamId) => engine.declareRedDouble(teamId));
  });

  socket.on("team:declareGreenSwap", () => {
    teamAction(socket, (teamId) => engine.declareGreenSwap(teamId));
  });

  socket.on("team:activateGreenShield", () => {
    teamAction(socket, (teamId) => engine.activateGreenShield(teamId));
  });

  socket.on("team:skipBlueSteal", () => {
    teamAction(socket, (teamId) => engine.skipBlueSteal(teamId));
  });

  socket.on("team:useBlueSteal", (payload) => {
    teamAction(socket, (teamId) => engine.useBlueSteal(teamId, payload?.wrongAnswerId));
  });

  socket.on("team:requestYellowHint", () => {
    teamAction(socket, (teamId) => engine.requestYellowHint(teamId));
  });

  socket.on("team:submitAnswer", (payload) => {
    teamAction(socket, (teamId) => engine.submitAnswer(teamId, payload?.optionIndex));
  });

  socket.on("team:focusLost", () => {
    teamAction(socket, (teamId) => engine.handleFocusLost(teamId));
  });

  socket.on("team:focusRestored", () => {
    teamAction(socket, (teamId) => engine.handleFocusRestored(teamId));
  });

  socket.on("disconnect", () => {
    engine.removeSocket(socket.id);
    emitAllStates();
  });

  emitAllStates();
});

loadSampleQuestions();

// Lightweight heartbeat so timer/auto-advance changes are reflected without extra wiring.
setInterval(() => {
  emitAllStates();
}, 1000);

server.listen(PORT, () => {
  console.log(`CLASH server running on http://localhost:${PORT}`);
});
