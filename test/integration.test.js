import WebSocket from 'ws';

const URL = 'ws://localhost:3000/ws';
let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) passed++;
  else {
    failed++;
    console.error('FAIL:', msg);
  }
}

function client(name) {
  const ws = new WebSocket(URL);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    // room_update carries cumulative state; only the latest matters -> coalesce
    if (m.type === 'room_update') {
      const wIdx = waiters.findIndex((w) => w.type === 'room_update');
      if (wIdx !== -1) {
        const w = waiters.splice(wIdx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(m);
        return;
      }
      const i2 = inbox.findIndex((x) => x.type === 'room_update');
      if (i2 !== -1) inbox.splice(i2, 1);
      inbox.push(m);
      return;
    }
    const idx = waiters.findIndex((w) => w.type === m.type);
    if (idx !== -1) {
      const w = waiters.splice(idx, 1)[0];
      clearTimeout(w.timer);
      w.resolve(m);
    } else {
      inbox.push(m);
    }
  });
  return {
    ws,
    inbox,
    open: () => new Promise((res) => ws.on('open', res)),
    send: (o) => ws.send(JSON.stringify(o)),
    drain: (type) => {
      const found = [];
      const kept = [];
      for (const m of inbox) (m.type === type ? found : kept).push(m);
      inbox.length = 0;
      inbox.push(...kept);
      return found;
    },
    wait: (type, timeout = 3000) =>
      new Promise((resolve, reject) => {
        const idx = inbox.findIndex((m) => m.type === type);
        if (idx !== -1) {
          const m = inbox.splice(idx, 1)[0];
          resolve(m);
          return;
        }
        const w = {
          type,
          resolve,
          timer: setTimeout(() => reject(new Error('timeout waiting ' + type)), timeout),
        };
        waiters.push(w);
      }),
    close: () => ws.close(),
  };
}

const A = client('Alice');
const B = client('Bob');

try {
  await A.open();
  await B.open();

  // 1. create room by A
  A.send({ type: 'create_room', name: 'Alice', mode: 'classic' });
  const joinedA = await A.wait('joined');
  assert(joinedA.role === 'A', 'A is host role A');
  const code = joinedA.code;
  assert(code && code.length === 4, 'room code generated');

  // 2. join room by B
  B.send({ type: 'join_room', code, name: 'Bob' });
  const joinedB = await B.wait('joined');
  assert(joinedB.role === 'B', 'B joins as role B');
  await A.wait('room_update');
  assert(true, 'A got room_update after B joined');

  // 3. A starts game
  A.drain('room_update');
  B.drain('room_update');
  A.send({ type: 'start_game' });
  await A.wait('room_update');
  const updB = await B.wait('room_update');
  assert(updB.room.status === 'playing', 'game started for B');
  assert(updB.room.game.board === 9, 'classic board is 9x9');
  assert(updB.room.game.turn === 'A', 'A moves first');

  // 4. A makes a legal move
  A.drain('room_update');
  B.drain('room_update');
  A.send({ type: 'make_move', move: { type: 'move', r: 7, c: 4 } });
  const upd2 = await B.wait('room_update');
  assert(upd2.room.game.players.A.r === 7 && upd2.room.game.players.A.c === 4, 'A pawn moved to 7,4');
  assert(upd2.room.game.turn === 'B', 'turn switched to B');

  // 5. B tries an illegal move
  B.drain('error');
  B.send({ type: 'make_move', move: { type: 'move', r: 8, c: 4 } });
  const err = await B.wait('error');
  assert(err.message === 'illegal move', 'illegal move rejected with error');

  // 6. B places a wall
  A.drain('room_update');
  B.drain('room_update');
  B.send({ type: 'make_move', move: { type: 'wall', wallType: 'h', r: 0, c: 4 } });
  const upd3 = await A.wait('room_update');
  assert(upd3.room.game.hWalls.includes('0,4'), 'B placed a horizontal wall');
  assert(upd3.room.game.walls.B === 9, 'B wall count decremented');
  assert(upd3.room.game.turn === 'A', 'turn back to A after wall');

  // 6b. invalid wall (adjacent to existing)
  B.drain('error');
  A.drain('room_update');
  A.send({ type: 'make_move', move: { type: 'wall', wallType: 'h', r: 0, c: 6 } });
  await B.wait('room_update'); // A's wall is valid
  B.drain('room_update');
  B.send({ type: 'make_move', move: { type: 'wall', wallType: 'h', r: 0, c: 5 } });
  const werr = await B.wait('error');
  assert(werr.message === 'invalid wall', 'adjacent wall rejected');

  // 7. A tries a move out of turn (it is B's turn now)
  A.drain('error');
  A.send({ type: 'make_move', move: { type: 'move', r: 6, c: 4 } });
  const err2 = await A.wait('error');
  assert(err2.message === 'not your turn', 'out of turn move rejected');

  // 8. chat
  A.send({ type: 'chat', text: 'good luck!' });
  const chat = await B.wait('chat');
  assert(chat.text === 'good luck!' && chat.from === 'Alice', 'chat delivered');

  // 9. leave: B closes -> A gets game_over (forfeit) since game in progress
  B.ws.close();
  const over = await A.wait('game_over');
  assert(over.winner === 'A', 'A wins by forfeit when B leaves');
  A.close();

  // ---------- quick match ----------
  const C = client('Carol');
  const D = client('Dave');
  await C.open();
  await D.open();
  C.send({ type: 'quick_match', name: 'Carol', mode: 'blitz' });
  await C.wait('matchmaking');
  assert(true, 'C is searching');
  D.send({ type: 'quick_match', name: 'Dave', mode: 'blitz' });
  const jC = await C.wait('joined');
  const jD = await D.wait('joined');
  assert(jC.role === 'A' && jD.role === 'B', 'quick match roles assigned');
  const qmUpdate = await C.wait('room_update');
  assert(qmUpdate.room.status === 'playing', 'quick match started for C');
  assert(qmUpdate.room.game.board === 7, 'blitz board is 7x7');

  // play a couple of moves in the blitz game
  C.drain('room_update');
  D.drain('room_update');
  C.send({ type: 'make_move', move: { type: 'move', r: 5, c: 3 } });
  const updc = await D.wait('room_update');
  assert(updc.room.game.players.A.r === 5, 'C moved in blitz game');
  D.send({ type: 'make_move', move: { type: 'move', r: 1, c: 3 } });
  await C.wait('room_update');
  assert(true, 'D moved in blitz game');
  C.close();
  D.close();

  // ---------- full game to completion ----------
  const E = client('Eve');
  const F = client('Frank');
  await E.open();
  await F.open();
  E.send({ type: 'create_room', name: 'Eve', mode: 'classic' });
  const jE = await E.wait('joined');
  F.send({ type: 'join_room', code: jE.code, name: 'Frank' });
  await F.wait('joined');
  E.drain('room_update');
  F.drain('room_update');
  E.send({ type: 'start_game' });
  await E.wait('room_update');

  // scripted full game: E up column 4, F wanders on the right to avoid its own goal
  const aPath = [[7,4],[6,4],[5,4],[4,4],[3,4],[2,4],[1,4],[0,4]];
  const bMoves = [[0,5],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[6,8]];
  let evesTurn = true;
  let aIdx = 0;
  let bIdx = 0;
  let finished = false;
  let winner = null;
  let rounds = 0;
  while (!finished && rounds++ < 30) {
    E.drain('room_update');
    F.drain('room_update');
    if (evesTurn) {
      const [r, c] = aPath[aIdx++];
      E.send({ type: 'make_move', move: { type: 'move', r, c } });
    } else {
      const [r, c] = bMoves[bIdx++];
      F.send({ type: 'make_move', move: { type: 'move', r, c } });
    }
    const m = await E.wait('room_update', 2000);
    if (m.room && m.room.game && m.room.game.winner) {
      finished = true;
      winner = m.room.game.winner;
    }
    evesTurn = !evesTurn;
  }
  assert(finished && winner === 'A', 'Eve wins the full game (winner=' + winner + ')');

  // rematch flow
  E.drain('room_update');
  F.drain('room_update');
  E.send({ type: 'rematch', accept: true });
  F.send({ type: 'rematch', accept: true });
  let rem = null;
  for (let i = 0; i < 5 && !(rem && rem.room.status === 'playing'); i++) {
    rem = await E.wait('room_update');
  }
  assert(rem.room.status === 'playing', 'rematch starts a new game');
  assert(rem.room.game.moveCount === 0, 'rematch resets the board');
  E.close();
  F.close();

  console.log(`\n${passed} passed, ${failed} failed`);
} catch (e) {
  console.error('TEST ERROR:', e.message);
  failed++;
  console.log(`\n${passed} passed, ${failed} failed`);
} finally {
  A.ws.close();
  B.ws.close();
  process.exit(failed ? 1 : 0);
}
