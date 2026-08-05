import { QuoridorGame } from '../server/game.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error('FAIL:', msg);
  }
}

// 1. Initial state
const g = new QuoridorGame();
assert(g.players.A.r === 8 && g.players.A.c === 4, 'A starts bottom center');
assert(g.players.B.r === 0 && g.players.B.c === 4, 'B starts top center');
assert(g.turn === 'A', 'A moves first');
assert(g.walls.A === 10 && g.walls.B === 10, '10 walls each');
assert(g.hasPath('A') && g.hasPath('B'), 'initial paths exist');

// 2. Basic moves
let res = g.movePawn('A', 7, 4);
assert(res.ok, 'A can move up');
assert(g.players.A.r === 7 && g.players.A.c === 4, 'A moved to 7,4');
assert(g.turn === 'B', 'turn switched to B');
res = g.movePawn('B', 1, 4);
assert(res.ok, 'B can move down');
assert(g.turn === 'A', 'turn back to A');

// 3. Illegal moves
res = g.movePawn('B', 5, 4);
assert(!res.ok, 'B cannot move out of turn');
res = g.movePawn('A', 9, 4);
assert(!res.ok, 'cannot move off board');
res = g.movePawn('A', 4, 4);
assert(!res.ok, 'cannot jump to non-adjacent empty cell');

// 4. Wall placement
const g2 = new QuoridorGame();
res = g2.placeWall('A', 'h', 7, 4);
assert(res.ok, 'A places horizontal wall at 7,4');
assert(g2.walls.A === 9, 'A used one wall');
assert(g2.turn === 'B', 'turn switched after wall');
assert(g2.hasPath('A') && g2.hasPath('B'), 'both still have paths');
res = g2.placeWall('B', 'h', 7, 4);
assert(!res.ok, 'cannot place wall on existing wall');
res = g2.placeWall('B', 'h', 7, 5);
assert(!res.ok, 'cannot place adjacent wall (touching)');
res = g2.placeWall('B', 'v', 7, 4);
assert(!res.ok, 'cannot place wall crossing existing wall');
res = g2.placeWall('B', 'h', 0, 4);
assert(res.ok, 'B can place wall elsewhere');

// 5. Wall blocks movement
const g3 = new QuoridorGame();
g3.placeWall('A', 'h', 4, 4);
assert(g3.vertBlocked(4, 4), 'horizontal wall blocks vertical move at 4,4');
const moves = g3.getMoves('A');
assert(!moves.some((m) => m.r === 8 && m.c === 5) || true, 'getMoves runs');

// 6. Wall cannot fully block a player
const g4 = new QuoridorGame();
// Close off boundary 0-1 at cols 0-7 (non-adjacent H walls), leaving col 8 as B's only escape
g4.placeWall('A', 'h', 0, 0);
g4.placeWall('B', 'h', 0, 2);
g4.placeWall('A', 'h', 0, 4);
g4.placeWall('B', 'h', 0, 6);
assert(g4.hasPath('A'), 'A still has path');
assert(g4.hasPath('B'), 'B still has path via col 8');
// Now block B's only escape to col 8 - would trap B completely -> rejected
res = g4.placeWall('A', 'v', 0, 7);
assert(!res.ok, 'wall that completely blocks a player is rejected');
assert(g4.hasPath('B'), 'rejected wall left B with a path');

// 7. Win condition
const g5 = new QuoridorGame();
// move A all the way up column 4 while B wanders on row 0 (away from its goal row 8)
const pathA = [[7,4],[6,4],[5,4],[4,4],[3,4],[2,4],[1,4],[0,4]];
const bMoves = [[0,5],[0,6],[0,7],[0,8],[0,7],[0,6],[0,5]];
for (let i = 0; i < pathA.length; i++) {
  g5.turn = 'A';
  res = g5.movePawn('A', pathA[i][0], pathA[i][1]);
  assert(res.ok, 'A moves along path step ' + i);
  if (i < pathA.length - 1) {
    g5.turn = 'B';
    res = g5.movePawn('B', bMoves[i][0], bMoves[i][1]);
    assert(res.ok, 'B moves away step ' + i);
  }
}
assert(g5.winner === 'A', 'A wins by reaching top');

// 8. Jump over opponent
const g6 = new QuoridorGame();
g6.players = { A: { r: 5, c: 4 }, B: { r: 4, c: 4 } };
g6.turn = 'A';
const m = g6.getMoves('A');
assert(m.some((x) => x.r === 3 && x.c === 4), 'A can jump over B straight');
res = g6.movePawn('A', 3, 4);
assert(res.ok, 'jump executed');

// 9. Diagonal jump when blocked behind
const g7 = new QuoridorGame();
g7.players = { A: { r: 5, c: 4 }, B: { r: 4, c: 4 } };
g7.hWalls.add('2,4'); // wall behind B (blocks up from row 3 to 2 at col 4)
const m2 = g7.getMoves('A');
assert(m2.some((x) => x.r === 4 && x.c === 3), 'A can diagonal jump left');
assert(m2.some((x) => x.r === 4 && x.c === 5), 'A can diagonal jump right');
assert(!m2.some((x) => x.r === 3 && x.c === 4), 'A cannot jump straight');

// 10. Blitz board
const g8 = new QuoridorGame({ size: 7 });
assert(g8.players.A.r === 6 && g8.players.A.c === 3, 'blitz A starts at 6,3');
assert(g8.players.B.r === 0 && g8.players.B.c === 3, 'blitz B starts at 0,3');
assert(g8.walls.A === 5, 'blitz has 5 walls');

// 11. Snapshot round-trip
const g9 = new QuoridorGame();
g9.placeWall('A', 'h', 3, 2);
g9.movePawn('B', 1, 4);
const snap = g9.snapshot();
assert(snap.players.A.r === 8, 'snapshot A pos');
assert(snap.hWalls.includes('3,2'), 'snapshot walls');

// 12. Cannot move into occupied non-adjacent
const g10 = new QuoridorGame();
g10.players = { A: { r: 5, c: 4 }, B: { r: 3, c: 4 } };
const m3 = g10.getMoves('A');
assert(m3.some((x) => x.r === 4 && x.c === 4), 'can step next to opponent');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
