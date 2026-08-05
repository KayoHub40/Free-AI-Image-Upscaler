// Client-side mirror of the Quoridor rules for instant UX feedback.
// The server remains authoritative.
(function () {
  const DIRS = [
    { dr: -1, dc: 0 },
    { dr: 1, dc: 0 },
    { dr: 0, dc: -1 },
    { dr: 0, dc: 1 },
  ];
  const key = (r, c) => r + ',' + c;
  const other = (p) => (p === 'A' ? 'B' : 'A');

  class Engine {
    constructor(snap) {
      this.board = snap.board || 9;
      this.players = { A: { ...snap.players.A }, B: { ...snap.players.B } };
      this.walls = { A: snap.walls.A, B: snap.walls.B };
      this.vWalls = new Set(snap.vWalls);
      this.hWalls = new Set(snap.hWalls);
      this.turn = snap.turn;
      this.winner = snap.winner || null;
      this.winReason = snap.winReason || null;
    }

    goalRow(p) {
      return p === 'A' ? 0 : this.board - 1;
    }
    inBounds(r, c) {
      return r >= 0 && r < this.board && c >= 0 && c < this.board;
    }
    occupied(r, c) {
      return (this.players.A.r === r && this.players.A.c === c) ||
        (this.players.B.r === r && this.players.B.c === c);
    }
    pawnAt(r, c) {
      if (this.players.A.r === r && this.players.A.c === c) return 'A';
      if (this.players.B.r === r && this.players.B.c === c) return 'B';
      return null;
    }
    vertBlocked(r1, c) {
      return this.hWalls.has(key(r1, c)) || this.hWalls.has(key(r1, c - 1));
    }
    horizBlocked(r, c1) {
      return this.vWalls.has(key(r, c1)) || this.vWalls.has(key(r - 1, c1));
    }

    getMoves(p) {
      if (this.winner) return [];
      const pos = this.players[p];
      const opp = other(p);
      const moves = [];
      for (const d of DIRS) {
        const nr = pos.r + d.dr;
        const nc = pos.c + d.dc;
        if (!this.inBounds(nr, nc)) continue;
        if (d.dr !== 0) {
          const fromRow = d.dr > 0 ? pos.r : nr;
          if (this.vertBlocked(fromRow, pos.c)) continue;
        } else {
          const fromCol = d.dc > 0 ? pos.c : nc;
          if (this.horizBlocked(pos.r, fromCol)) continue;
        }
        if (this.pawnAt(nr, nc) === opp) {
          const jr = nr + d.dr;
          const jc = nc + d.dc;
          let straightBlocked = false;
          if (this.inBounds(jr, jc)) {
            if (d.dr !== 0) {
              const fromRow = d.dr > 0 ? jr : jr - 1;
              if (this.vertBlocked(fromRow, jc)) straightBlocked = true;
            } else {
              const fromCol = d.dc > 0 ? jc : jc - 1;
              if (this.horizBlocked(jr, fromCol)) straightBlocked = true;
            }
            if (!straightBlocked && !this.occupied(jr, jc)) {
              moves.push({ r: jr, c: jc });
              continue;
            }
          }
          for (const dd of DIRS) {
            if (dd.dr === d.dr && dd.dc === d.dc) continue;
            if (dd.dr === -d.dr && dd.dc === -d.dc) continue;
            const nr2 = nr + dd.dr;
            const nc2 = nc + dd.dc;
            if (!this.inBounds(nr2, nc2)) continue;
            if (this.occupied(nr2, nc2)) continue;
            moves.push({ r: nr2, c: nc2 });
          }
        } else if (!this.occupied(nr, nc)) {
          moves.push({ r: nr, c: nc });
        }
      }
      return moves;
    }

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

    canPlaceWall(type, r, c) {
      if (this.winner || r < 0 || r >= this.board - 1 || c < 0 || c >= this.board - 1) return false;
      if (type === 'h') {
        if (this.hWalls.has(key(r, c))) return false;
        if (this.hWalls.has(key(r, c - 1)) || this.hWalls.has(key(r, c + 1))) return false;
        if (this.vWalls.has(key(r, c))) return false;
      } else {
        if (this.vWalls.has(key(r, c))) return false;
        if (this.vWalls.has(key(r - 1, c)) || this.vWalls.has(key(r + 1, c))) return false;
        if (this.hWalls.has(key(r, c))) return false;
      }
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
  }

  window.BlockadeEngine = Engine;
})();
