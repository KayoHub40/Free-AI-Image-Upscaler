import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { QuoridorGame } from './game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = process.env.PORT || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath.includes('..')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const filePath = path.join(PUBLIC_DIR, urlPath);
  try {
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });

// ---- room / matchmaking state ----
const rooms = new Map(); // code -> room
const queue = []; // client refs waiting for quick match
const clientRooms = new Map(); // ws -> { room, role }
const clientNames = new Map(); // ws -> name

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function genCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  } while (rooms.has(code));
  return code;
}

function sanitizeName(name) {
  const s = String(name || '').trim().slice(0, 16);
  return s || 'Player';
}

function roomView(room) {
  const players = room.players.map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
    host: p.host,
    connected: p.ws !== null,
    ready: p.ready,
  }));
  return {
    code: room.code,
    mode: room.mode,
    status: room.status,
    players,
    game: room.game ? room.game.snapshot() : null,
    winner: room.winner || null,
    rematchVotes: room.players.filter((p) => room.rematchVotes.has(p.id)).map((p) => p.name),
  };
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(room, skip = null) {
  const view = roomView(room);
  for (const p of room.players) {
    if (p.ws && p.ws !== skip) send(p.ws, { type: 'room_update', room: view });
  }
}

function makeRoom(hostWs, { mode = 'classic', name, hostId }) {
  const code = genCode();
  const room = {
    code,
    mode, // 'classic' | 'blitz'
    status: 'lobby',
    players: [
      {
        id: hostId,
        name,
        role: 'A',
        host: true,
        ws: hostWs,
        ready: false,
      },
    ],
    game: null,
    rematchVotes: new Set(),
    created: Date.now(),
  };
  rooms.set(code, room);
  clientRooms.set(hostWs, { room, role: 'A' });
  clientNames.set(hostWs, name);
  return room;
}

function startGame(room) {
  if (room.players.length < 2 || room.status !== 'lobby') return;
  const size = room.mode === 'blitz' ? 7 : 9;
  room.game = new QuoridorGame({ size });
  room.status = 'playing';
  room.winner = null;
  room.rematchVotes.clear();
  for (const p of room.players) p.ready = false;
  broadcastRoom(room);
}

function handleMove(ws, room, role, move) {
  if (room.status !== 'playing' || !room.game) return;
  const player = room.players.find((p) => p.ws === ws);
  if (!player || player.role !== role) return;
  if (room.game.winner) return;

  const result = room.game.applyMove(role, move);
  if (!result.ok) {
    send(ws, { type: 'error', message: result.reason || 'Invalid move' });
    return;
  }
  if (result.win) {
    room.status = 'finished';
    room.winner = result.win;
  }
  broadcastRoom(room);
}

function handleRematch(ws, room, accept) {
  if (room.status !== 'finished' || !room.game) return;
  const player = room.players.find((p) => p.ws === ws);
  if (!player) return;
  if (accept) room.rematchVotes.add(player.id);
  else room.rematchVotes.delete(player.id);
  if (room.rematchVotes.size >= room.players.length) {
    // everyone wants a rematch
    room.status = 'lobby';
    startGame(room);
  } else {
    broadcastRoom(room);
  }
}

function closeRoom(room) {
  if (!room) return;
  rooms.delete(room.code);
  for (const p of room.players) {
    if (p.ws) clientRooms.delete(p.ws);
  }
  // notify remaining connected players
  for (const p of room.players) {
    if (p.ws) send(p.ws, { type: 'room_closed' });
  }
}

function removePlayer(ws) {
  const entry = clientRooms.get(ws);
  clientRooms.delete(ws);
  clientNames.delete(ws);
  // leave matchmaking queue
  const qi = queue.indexOf(ws);
  if (qi !== -1) queue.splice(qi, 1);

  if (!entry) return;
  const { room, role } = entry;
  const player = room.players.find((p) => p.ws === ws);
  if (!player) return;

  if (room.players.length <= 1) {
    closeRoom(room);
    return;
  }

  // game in progress -> opponent wins by forfeit
  if (room.status === 'playing' && room.game) {
    room.game.winner = role === 'A' ? 'B' : 'A';
    room.game.winReason = 'forfeit';
    room.status = 'finished';
    room.players = room.players.filter((p) => p.ws !== ws);
    broadcastRoom(room);
    for (const p of room.players) {
      if (p.ws) send(p.ws, { type: 'game_over', reason: 'opponent left', winner: room.game.winner });
    }
    return;
  }

  // lobby or finished -> just remove
  room.players = room.players.filter((p) => p.ws !== ws);
  if (room.players.length) {
    const newHost = room.players[0];
    newHost.host = true;
    if (room.status === 'finished') {
      // game finished and someone left -> close room
      closeRoom(room);
      return;
    }
  }
  broadcastRoom(room);
  if (room.players.length <= 1 && room.status === 'playing') closeRoom(room);
}

function handleQuickMatch(ws, name, mode) {
  // find a waiting opponent
  const idx = queue.findIndex((c) => c.readyState === 1 && !clientRooms.has(c));
  const waiting = idx !== -1 ? queue.splice(idx, 1)[0] : null;

  const hostId = 'p' + Math.random().toString(36).slice(2, 8);
  if (!waiting) {
    queue.push(ws);
    send(ws, { type: 'matchmaking', searching: true });
    return;
  }
  const name2 = clientNames.get(waiting) || 'Player';
  const room = makeRoom(waiting, { mode, name: name2, hostId: hostId + 'a' });
  // add the second player
  room.players.push({
    id: hostId + 'b',
    name,
    role: 'B',
    host: false,
    ws,
    ready: true,
  });
  clientRooms.set(ws, { room, role: 'B' });
  clientNames.set(ws, name);
  // both ready -> start immediately
  send(waiting, { type: 'joined', code: room.code, role: 'A', room: roomView(room) });
  send(ws, { type: 'joined', code: room.code, role: 'B', room: roomView(room) });
  startGame(room);
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'hello': {
        const name = sanitizeName(msg.name);
        clientNames.set(ws, name);
        send(ws, { type: 'hello', name });
        break;
      }

      case 'create_room': {
        if (clientRooms.has(ws)) {
          send(ws, { type: 'error', message: 'Already in a room' });
          break;
        }
        const name = sanitizeName(msg.name || clientNames.get(ws));
        const mode = msg.mode === 'blitz' ? 'blitz' : 'classic';
        const room = makeRoom(ws, { mode, name, hostId: 'p' + Math.random().toString(36).slice(2, 8) });
        send(ws, { type: 'joined', code: room.code, role: 'A', room: roomView(room) });
        break;
      }

      case 'join_room': {
        if (clientRooms.has(ws)) {
          send(ws, { type: 'error', message: 'Already in a room' });
          break;
        }
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          send(ws, { type: 'error', message: 'Room not found' });
          break;
        }
        if (room.status !== 'lobby') {
          send(ws, { type: 'error', message: 'Game already in progress' });
          break;
        }
        if (room.players.length >= 2) {
          send(ws, { type: 'error', message: 'Room is full' });
          break;
        }
        const name = sanitizeName(msg.name || clientNames.get(ws));
        room.players.push({
          id: 'p' + Math.random().toString(36).slice(2, 8),
          name,
          role: 'B',
          host: false,
          ws,
          ready: true,
        });
        clientRooms.set(ws, { room, role: 'B' });
        clientNames.set(ws, name);
        send(ws, { type: 'joined', code: room.code, role: 'B', room: roomView(room) });
        broadcastRoom(room, ws);
        break;
      }

      case 'quick_match': {
        if (clientRooms.has(ws)) {
          send(ws, { type: 'error', message: 'Already in a room' });
          break;
        }
        const name = sanitizeName(msg.name || clientNames.get(ws));
        const mode = msg.mode === 'blitz' ? 'blitz' : 'classic';
        handleQuickMatch(ws, name, mode);
        break;
      }

      case 'cancel_match': {
        const qi = queue.indexOf(ws);
        if (qi !== -1) queue.splice(qi, 1);
        send(ws, { type: 'matchmaking', searching: false });
        break;
      }

      case 'start_game': {
        const entry = clientRooms.get(ws);
        if (!entry) break;
        const player = entry.room.players.find((p) => p.ws === ws);
        if (player && player.host) startGame(entry.room);
        break;
      }

      case 'set_ready': {
        const entry = clientRooms.get(ws);
        if (!entry) break;
        const player = entry.room.players.find((p) => p.ws === ws);
        if (player && entry.room.status === 'lobby') {
          player.ready = !!msg.ready;
          broadcastRoom(entry.room);
        }
        break;
      }

      case 'make_move': {
        const entry = clientRooms.get(ws);
        if (!entry) break;
        handleMove(ws, entry.room, entry.role, msg.move);
        break;
      }

      case 'rematch': {
        const entry = clientRooms.get(ws);
        if (!entry) break;
        handleRematch(ws, entry.room, !!msg.accept);
        break;
      }

      case 'chat': {
        const entry = clientRooms.get(ws);
        if (!entry) break;
        const text = String(msg.text || '').trim().slice(0, 200);
        if (!text) break;
        const player = entry.room.players.find((p) => p.ws === ws);
        const name = player ? player.name : 'Player';
        for (const p of entry.room.players) {
          send(p.ws, { type: 'chat', from: name, text, ts: Date.now() });
        }
        break;
      }

      case 'leave_room': {
        removePlayer(ws);
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    ws.isAlive = false;
    removePlayer(ws);
  });

  ws.on('error', () => {
    removePlayer(ws);
  });
});

// heartbeat to clean up dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

// cleanup stale rooms
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (now - room.created > 6 * 60 * 60 * 1000) closeRoom(room);
  }
}, 60 * 60 * 1000);

server.listen(PORT, () => {
  console.log(`Blockade Arena server listening on http://localhost:${PORT}`);
});
