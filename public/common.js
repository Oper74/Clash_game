(() => {
  const TEAM_DISPLAY = {
    red: { name: "Red", color: "#d62828" },
    blue: { name: "Blue", color: "#1d4ed8" },
    yellow: { name: "Yellow", color: "#f59e0b" },
    green: { name: "Green", color: "#16a34a" }
  };

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function optionLetter(index) {
    return ["A", "B", "C", "D"][index] || "?";
  }

  function formatCountdown(deadlineMs) {
    if (!deadlineMs) {
      return "--";
    }

    const remainingMs = Math.max(0, deadlineMs - Date.now());
    const seconds = Math.ceil(remainingMs / 1000);
    return `${seconds}s`;
  }

  function sortTeamsByScore(teams) {
    return [...(teams || [])].sort((a, b) => b.score - a.score);
  }

  function renderScoreboard(teams) {
    const rows = sortTeamsByScore(teams)
      .map(
        (team, index) =>
          `<tr>
            <td>${index + 1}</td>
            <td>
              <span class="team-dot" style="background:${team.color}"></span>
              ${escapeHtml(team.name)}
            </td>
            <td>${team.score}</td>
            <td>${team.connected ? "Online" : "Offline"}</td>
          </tr>`
      )
      .join("");

    return `<table class="score-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Team</th>
          <th>Score</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  function notificationTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  window.ClashCommon = {
    TEAM_DISPLAY,
    escapeHtml,
    optionLetter,
    formatCountdown,
    renderScoreboard,
    notificationTime
  };
})();
