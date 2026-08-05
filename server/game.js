const DEFAULT_SIZE = 9;
const WALLS_FOR_SIZE = { 9: 10, 7: 5 };

const DIRS = [
  { dr: -1, dc: 0, name: 'up' },
  { dr: 1, dc: 0, name: 'down' },
  { dr: 0, dc: -1, name: 'left' },
  { dr: 0, dc: 1, name: 'right' },
];

function key(r, c) {
  return r + ',' + c;
}

function other(p) {
  return p === 'A' ? 'B' : 'A';
}

export class QuoridorGame {
  constructor({ size = DEFAULT_SIZE, seedPos = null, numWalls = null } = {}) {
    this.board = size;
    const wallsPer = numWalls || WALLS_FOR_SIZE[size] || 10;
    const mid = Math.floor(size / 2);
    // seedPos: optional {A:{r,c}, B:{r,c}}
    this.players = {
      A: seedPos && seedPos.A ? { ...seedPos.A } : { r: size - 1, c: mid },
      B: seedPos && seedPos.B ? { ...seedPos.B } : { r: 0, c: mid },
    };
    this.walls = { A: wallsPer, B: wallsPer };
    this.vWalls = new Set();
    this.hWalls = new Set();
    this.turn = 'A';
    this.winner = null;
    this.winReason = null;
    this.lastMove = null;
    this.moveCount = 0;
  }

  goalRow(p) {
    return p === 'A' ? 0 : this.board - 1;
  }

  wallBlocksVert(r, c) {
    // horizontal wall at (r,c): blocks vertical movement between row r and r+1 at cols c and c+1
    return this.hWalls.has(key(r, c));
  }

  wallBlocksHoriz(r, c) {
    // vertical wall at (r,c): blocks horizontal movement between col c and c+1 at rows r and r+1
    return this.vWalls.has(key(r, c));
  }

  // is vertical movement between (r1,c)->(r2,c) blocked? r1 < r2 (r2 = r1+1)
  vertBlocked(r1, c) {
    return this.wallBlocksVert(r1, c) || this.wallBlocksVert(r1, c - 1);
  }

  // is horizontal movement between (r,c1)->(r,c2) blocked? c1 < c2
  horizBlocked(r, c1) {
    return this.wallBlocksHoriz(r, c1) || this.wallBlocksHoriz(r - 1, c1);
  }

  occupied(r, c) {
    return (
      (this.players.A.r === r && this.players.A.c === c) ||
      (this.players.B.r === r && this.players.B.c === c)
    );
  }

  pawnAt(r, c) {
    if (this.players.A.r === r && this.players.A.c === c) return 'A';
    if (this.players.B.r === r && this.players.B.c === c) return 'B';
    return null;
  }

  inBounds(r, c) {
    return r >= 0 && r < this.board && c >= 0 && c < this.board;
  }

  getMoves(p) {
    if (this.winner) return [];
    const pos = this.players[p];
    const opp = other(p);
    const oppPos = this.players[opp];
    const moves = [];

    for (const d of DIRS) {
      const nr = pos.r + d.dr;
      const nc = pos.c + d.dc;
      if (!this.inBounds(nr, nc)) continue;

      // wall blocking this direction?
      if (d.dr !== 0) {
        const fromRow = d.dr > 0 ? pos.r : nr;
        if (this.vertBlocked(fromRow, pos.c)) continue;
      } else {
        const fromCol = d.dc > 0 ? pos.c : nc;
        if (this.horizBlocked(pos.r, fromCol)) continue;
      }

      if (this.pawnAt(nr, nc) === opp) {
        // try jump straight over
        const jr = nr + d.dr;
        const jc = nc + d.dc;
        let straightBlocked = false;
        if (this.inBounds(jr, jc)) {
          // is the cell behind the landing spot blocked by a wall?
          if (d.dr !== 0) {
            const fromRow = d.dr > 0 ? jr : jr - 1;
            if (this.vertBlocked(fromRow, jc)) straightBlocked = true;
          } else {
            const fromCol = d.dc > 0 ? jc : jc - 1;
            if (this.horizBlocked(jr, fromCol)) straightBlocked = true;
          }
          if (!straightBlocked && !this.occupied(jr, jc)) {
            moves.push({ r: jr, c: jc, type: 'jump' });
            continue;
          }
        }
        // straight jump blocked (wall behind or board edge) -> diagonal jumps
        for (const dd of DIRS) {
          if (dd.dr === d.dr && dd.dc === d.dc) continue;
          if (dd.dr === -d.dr && dd.dc === -d.dc) continue;
          const nr2 = nr + dd.dr;
          const nc2 = nc + dd.dc;
          if (!this.inBounds(nr2, nc2)) continue;
          if (this.occupied(nr2, nc2)) continue;
          moves.push({ r: nr2, c: nc2, type: 'jumpDiag' });
        }
      } else if (!this.occupied(nr, nc)) {
        moves.push({ r: nr, c: nc, type: 'step' });
      }
    }

    return moves;
  }

  canMove(p, r, c) {
    return this.getMoves(p).some((m) => m.r === r && m.c === c);
  }

  // BFS: can player p reach any cell on their goal row?
  hasPath(p) {
    const goal = this.goalRow(p);
    const start = this.players[p];
    if (start.r === goal) return true;
    const visited = new Set([key(start.r, start.c)]);
    const queue = [[start.r, start.c]];
    while (queue.length) {
      const [r, c] = queue.shift();
      for (const d of DIRS) {
        const nr = r + d.dr;
        const nc = c + d.dc;
        if (!this.inBounds(nr, nc)) continue;
        if (d.dr !== 0) {
          const fromRow = d.dr > 0 ? r : nr;
          if (this.vertBlocked(fromRow, c)) continue;
        } else {
          const fromCol = d.dc > 0 ? c : nc;
          if (this.horizBlocked(r, fromCol)) continue;
        }
        if (this.occupied(nr, nc)) continue;
        const k = key(nr, nc);
        if (visited.has(k)) continue;
        if (nr === goal) return true;
        visited.add(k);
        queue.push([nr, nc]);
      }
    }
    return false;
  }

  canPlaceWall(p, type, r, c) {
    if (this.winner || this.turn !== p || this.walls[p] <= 0) return false;
    if (r < 0 || r >= this.board - 1 || c < 0 || c >= this.board - 1) return false;
    if (type === 'h') {
      if (this.hWalls.has(key(r, c))) return false;
      // same orientation may not share an edge
      if (
        this.hWalls.has(key(r, c - 1)) ||
        this.hWalls.has(key(r, c + 1))
      ) return false;
      // may not cross a perpendicular wall
      if (this.vWalls.has(key(r, c))) return false;
    } else {
      if (this.vWalls.has(key(r, c))) return false;
      // same orientation may not share an edge
      if (
        this.vWalls.has(key(r - 1, c)) ||
        this.vWalls.has(key(r + 1, c))
      ) return false;
      // may not cross a perpendicular wall
      if (this.hWalls.has(key(r, c))) return false;
    }

    // simulate placement and check paths
    const hSet = this.hWalls;
    const vSet = this.vWalls;
    if (type === 'h') hSet.add(key(r, c));
    else vSet.add(key(r, c));
    const okA = this.hasPath('A');
    const okB = this.hasPath('B');
    if (type === 'h') hSet.delete(key(r, c));
    else vSet.delete(key(r, c));

    return okA && okB;
  }

  placeWall(p, type, r, c) {
    if (this.winner || this.turn !== p) {
      return { ok: false, reason: 'not your turn' };
    }
    if (!this.canPlaceWall(p, type, r, c)) {
      return { ok: false, reason: 'invalid wall' };
    }
    if (type === 'h') this.hWalls.add(key(r, c));
    else this.vWalls.add(key(r, c));
    this.walls[p]--;
    this.lastMove = { type: 'wall', by: p, wallType: type, r, c };
    this.moveCount++;
    this.turn = other(p);
    return { ok: true };
  }

  movePawn(p, r, c) {
    if (this.winner || this.turn !== p) {
      return { ok: false, reason: 'not your turn' };
    }
    const moves = this.getMoves(p);
    const m = moves.find((x) => x.r === r && x.c === c);
    if (!m) {
      return { ok: false, reason: 'illegal move' };
    }
    this.players[p] = { r, c };
    this.lastMove = { type: 'move', by: p, r, c, moveType: m.type };
    this.moveCount++;

    if (r === this.goalRow(p)) {
      this.winner = p;
      this.winReason = 'reached-goal';
      return { ok: true, win: p };
    }

    this.turn = other(p);
    return { ok: true };
  }

  applyMove(p, move) {
    if (move.type === 'wall') {
      return this.placeWall(p, move.wallType, move.r, move.c);
    }
    return this.movePawn(p, move.r, move.c);
  }

  snapshot() {
    return {
      board: this.board,
      players: {
        A: { ...this.players.A },
        B: { ...this.players.B },
      },
      walls: { A: this.walls.A, B: this.walls.B },
      vWalls: [...this.vWalls],
      hWalls: [...this.hWalls],
      turn: this.turn,
      winner: this.winner,
      winReason: this.winReason,
      moveCount: this.moveCount,
      lastMove: this.lastMove,
    };
  }
}
