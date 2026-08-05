# Blockade Arena

Race your pawn across the board while walling off your opponent — a Quoridor-style real-time multiplayer game built with a plain Node.js + `ws` WebSocket server and a zero-dependency browser client.

Inspired by [wrongway.app](https://wrongway.app) and [barricade.gg](https://barricade.gg). Wall rules follow wrongway.app: same-orientation walls sharing an edge are banned, perpendicular crossing is banned, and every wall must leave both players a path to their goal.

## Features

- **Quick match** — random 1v1 matchmaking against any online player.
- **Private rooms** — create a room and share the 4-letter invite code, or open a link that auto-joins.
- **Two modes**
  - Classic: 9×9 board, 10 walls each.
  - Blitz: 7×7 board, 5 walls each.
- **Wall rules** — legal wall placement is validated server-side (adjacency, crossing, path preservation) and mirrored client-side for instant ghost-preview feedback.
- **Jumps** — hop over an adjacent pawn; diagonal hops when blocked against a wall.
- **Chat** — live chat with your opponent, in lobbies and during games.
- **Rematch** — vote to run it back; both players agree and a fresh game starts.
- **Forfeit on leave** — quitting mid-game awards the win to your opponent.

## Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open http://localhost:3000 (default port; override with `PORT`).

## How to play

1. Enter a display name.
2. Click **Quick match** to be paired instantly, or **Create room** / **Join room** to play with friends.
3. Your turn: use the **Move** tool to step to a highlighted cell (you can jump over the opponent's pawn), or the **Wall** tool to drop a barricade.
4. Reach the far row to win.

### Rules

- Player **A** starts at the top and races to the bottom; Player **B** does the reverse.
- Each player has a limited number of walls (Classic: 10, Blitz: 5).
- Walls sit on the grid lines between cells. You cannot place a wall that:
  - touches another wall of the same orientation edge-to-edge, or
  - crosses a perpendicular wall, or
  - would leave either player with no path to their goal.
- A pawn can jump over an adjacent pawn. If a wall blocks the far side, the jump moves diagonally instead.

## Architecture

```
server/
  game.js      Authoritative Quoridor engine (moves, walls, BFS path check, win detection)
  index.js     HTTP static server + WebSocket server (rooms, matchmaking, chat, rematch)
public/
  index.html   Single-page UI (home / lobby / game screens)
  style.css    Dark theme, responsive layout
  engine.js    Client-side rule mirror (BlockadeEngine) for hints and wall ghost validation
  app.js       Browser client: WebSocket protocol, SVG board, interactions, chat
test/
  game.test.js        54 unit tests for the game engine
  integration.test.js End-to-end protocol tests (26 cases)
```

The server is authoritative: every move is validated on the server and applied only through a broadcast snapshot (`room_update`), so a cheating client cannot diverge from real game state. The client-side engine is used purely for instant UX feedback.

## WebSocket protocol

Client → server: `hello`, `create_room`, `join_room`, `quick_match`, `cancel_match`, `start_game`, `set_ready`, `make_move`, `rematch`, `chat`, `leave_room`.

Server → client: `hello`, `joined`, `room_update`, `room_closed`, `game_over`, `chat`, `matchmaking`, `error`.

## Tests

```bash
node test/game.test.js           # 54 unit tests
node test/integration.test.js    # 26 end-to-end protocol tests
```

## License

MIT
