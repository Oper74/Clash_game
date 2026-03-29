# CLASH

Team-based competitive quiz game for classroom play.

## What is included

- Realtime server with Socket.IO
- Host dashboard for setup, control, scoreboard, and manual score adjustments
- Team client for joining, answering, and ability usage
- Built-in anti-cheat focus monitoring during active turns only
- Sample question pool in `data/sample-questions.json`

## Tech stack

- Node.js
- Express
- Socket.IO
- Vanilla HTML/CSS/JS

## Quick start

1. Install dependencies:

```bash
npm install
```

2. Start the server:

```bash
npm start
```

3. Open in browser:

- Home: http://localhost:3000
- Host: http://localhost:3000/host.html
- Team: http://localhost:3000/team.html

## Question format

Questions are loaded as a JSON array. Each item should look like:

```json
{
  "id": "q-1",
  "text": "What is 2 + 2?",
  "options": ["3", "4", "5", "6"],
  "correctOption": "B",
  "difficulty": 2,
  "hint": "Two pairs make four."
}
```

Supported `correctOption` values:

- `"A"` / `"B"` / `"C"` / `"D"`
- `0` / `1` / `2` / `3`

Supported `difficulty` values:

- `1` = Super Easy (1 pt)
- `2` = Easy (2 pts)
- `3` = Medium (3 pts)
- `4` = Hard (4 pts)
- `5` = Super Hard (5 pts)

## Rules implemented

- 4 teams: Red, Blue, Yellow, Green
- Randomized turn order each round
- 30-second timer with speed multiplier:
  - 0-6s: x1.25
  - 0-15s: x1.10
  - 15-30s: x1.00
  - Expired: x0
- Question assignment is randomized per team and avoids repeats per team where possible
- Abilities:
  - Red: Double Down (once, pre-question)
  - Blue: Steal (once, start of Blue turn, not in Round 1)
  - Yellow: Hint bank (3 total, public hint)
  - Green: Swap (once, pre-question) + Shield (once, blocks Blue steal)
- Anti-cheat focus check for active team only:
  - 3s grace on focus loss
  - Warning after first violation
  - On second violation in same turn: lose current question base points and turn ends

## Project structure

- `server.js`: Express + Socket.IO wiring
- `src/gameEngine.js`: Main game state and rules engine
- `src/scoring.js`: Scoring helpers
- `src/constants.js`: Team and gameplay constants
- `public/`: Frontend pages and scripts
- `data/sample-questions.json`: Starter question pool

## Extending the game

The easiest place to add functionality is the server-side engine:

- Add new ability state in `createTeamsState` in `src/gameEngine.js`
- Add new ability action method in `src/gameEngine.js`
- Expose that action in `server.js` socket handlers
- Add matching button/control in `public/team.js`

Keeping all rule logic in one server class makes behavior consistent and scalable.
