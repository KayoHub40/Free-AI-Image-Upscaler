(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';

  // ---------- board geometry ----------
  const CELL = 60;
  const GAP = 14;
  const STEP = CELL + GAP;
  const PAD = 6;
  const WW = 11;

  // ---------- app state ----------
  const state = {
    name: localStorage.getItem('ba_name') || '',
    ws: null,
    connected: false,
    screen: 'home',
    role: null, // 'A' | 'B'
    room: null, // latest room view
    game: null, // latest game snapshot
    engine: null,
    tool: 'move',
    searching: false,
    flipped: false,
  };

  // ---------- helpers ----------
  function setScreen(name) {
    state.screen = name;
    document.querySelectorAll('.screen').forEach((el) => el.classList.remove('active'));
    $('screen-' + name).classList.add('active');
  }

  function setConn(ok) {
    state.connected = ok;
    $('conn-dot').className = 'conn-dot ' + (ok ? 'ok' : ok === false ? 'bad' : '');
    $('conn-label').textContent = ok ? 'online' : ok === false ? 'offline' : 'connecting…';
  }

  function showHint(el, text, kind) {
    el.textContent = text;
    el.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function myTurn() {
    return state.game && !state.game.winner && state.game.turn === state.role;
  }

  function myColor() {
    return state.role === 'A' ? 'var(--red)' : 'var(--blue)';
  }
  function oppColor() {
    return state.role === 'A' ? 'var(--blue)' : 'var(--red)';
  }

  // ---------- websocket ----------
  function send(msg) {
    if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(msg));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = proto + '://' + location.host + '/ws';
    const ws = new WebSocket(url);
    state.ws = ws;

    ws.onopen = () => {
      setConn(true);
      send({ type: 'hello', name: state.name });
    };
    ws.onclose = () => {
      setConn(false);
      if (state.screen !== 'home') {
        setScreen('home');
        showHint($('home-hint'), 'Connection lost. Please reload.', 'error');
      }
    };
    ws.onerror = () => setConn(false);
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleMessage(msg);
    };
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'hello':
        state.name = msg.name;
        break;

      case 'joined': {
        state.role = msg.role;
        state.room = msg.room;
        if (msg.room.status === 'playing') {
          enterGame(msg.room);
        } else {
          renderLobby(msg.room);
        }
        if (state.searching) {
          state.searching = false;
          renderHomeButtons();
        }
        break;
      }

      case 'room_update':
        state.room = msg.room;
        if (msg.room.status === 'playing') {
          enterGame(msg.room);
        } else if (msg.room.status === 'finished' && state.screen === 'game') {
          applyGameState(msg.room);
        } else if (state.screen === 'lobby') {
          renderLobby(msg.room);
        }
        break;

      case 'room_closed':
        showHint($('home-hint'), 'The room was closed.', 'error');
        setScreen('home');
        resetSession();
        renderHomeButtons();
        break;

      case 'game_over':
        showHint($('home-hint'), msg.reason || 'Game over.', 'ok');
        break;

      case 'chat':
        appendChat(msg.from, msg.text, msg.from === state.name);
        break;

      case 'matchmaking':
        state.searching = msg.searching;
        renderHomeButtons();
        break;

      case 'error':
        if (state.screen === 'home') showHint($('home-hint'), msg.message, 'error');
        else if (state.screen === 'lobby') showHint($('lobby-hint'), msg.message, 'error');
        break;

      default:
        break;
    }
  }

  function resetSession() {
    state.role = null;
    state.room = null;
    state.game = null;
    state.engine = null;
    state.searching = false;
  }

  // ---------- home ----------
  function getName() {
    const v = $('input-name').value.trim();
    if (v) {
      state.name = v;
      localStorage.setItem('ba_name', v);
      send({ type: 'hello', name: v });
    }
    return state.name || 'Player';
  }

  function getMode() {
    return document.querySelector('input[name="mode"]:checked').value;
  }

  function renderHomeButtons() {
    const btn = $('btn-quick');
    if (state.searching) {
      btn.innerHTML = '<span class="btn-icon">⏳</span> Searching… (cancel)';
      btn.classList.add('searching');
    } else {
      btn.innerHTML = '<span class="btn-icon">⚔</span> Quick Match';
      btn.classList.remove('searching');
    }
  }

  function goHome() {
    setScreen('home');
    resetSession();
    renderHomeButtons();
  }

  $('btn-quick').addEventListener('click', () => {
    if (state.searching) {
      send({ type: 'cancel_match' });
      state.searching = false;
      renderHomeButtons();
      showHint($('home-hint'), '');
      return;
    }
    const name = getName();
    if (!name) {
      showHint($('home-hint'), 'Enter a name first.', 'error');
      return;
    }
    if (!state.connected) {
      showHint($('home-hint'), 'Not connected yet.', 'error');
      return;
    }
    state.searching = true;
    renderHomeButtons();
    showHint($('home-hint'), 'Searching for an opponent…');
    send({ type: 'quick_match', name, mode: getMode() });
  });

  $('btn-create').addEventListener('click', () => {
    const name = getName();
    if (!state.connected) {
      showHint($('home-hint'), 'Not connected yet.', 'error');
      return;
    }
    send({ type: 'create_room', name, mode: getMode() });
  });

  $('btn-join').addEventListener('click', () => {
    const code = $('input-code').value.trim().toUpperCase();
    const name = getName();
    if (!code) {
      showHint($('home-hint'), 'Enter a room code.', 'error');
      return;
    }
    if (!state.connected) {
      showHint($('home-hint'), 'Not connected yet.', 'error');
      return;
    }
    send({ type: 'join_room', code, name });
  });

  $('input-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join').click();
  });
  $('input-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-quick').click();
  });

  // ---------- lobby ----------
  function renderLobby(room) {
    setScreen('lobby');
    state.room = room;
    $('lobby-code').textContent = room.code;
    $('lobby-mode').textContent = room.mode === 'blitz' ? 'Blitz 7×7' : 'Classic 9×9';
    $('lobby-status').textContent = room.status === 'playing' ? 'in game' : 'waiting for players';

    const list = $('player-list');
    list.innerHTML = '';
    const roles = ['A', 'B'];
    for (const r of roles) {
      const p = room.players.find((x) => x.role === r);
      const li = document.createElement('li');
      li.className = 'player-item';
      const color = r === 'A' ? 'var(--red)' : 'var(--blue)';
      li.innerHTML =
        '<span class="player-avatar" style="background:' + color + '">' + (r === 'A' ? 'A' : 'B') + '</span>' +
        '<span class="p-name">' + escapeHtml(p ? p.name : 'Waiting…') + '</span>' +
        '<span class="p-role">' + (p ? 'Player ' + r : '') + '</span>' +
        (p ? (p.host ? '<span class="pill host">host</span>' : '') +
          (p.connected ? (p.ready ? '<span class="pill ok" style="background:rgba(34,197,94,0.15);color:#4ade80">ready</span>' : '') : '<span class="pill offline">left</span>')
          : '<span class="pill wait">empty</span>');
      list.appendChild(li);
    }

    const me = room.players.find((p) => p.id && p.name === state.name);
    const host = room.players.find((p) => p.host);
    const isHost = host && host.name === state.name;
    $('btn-start').disabled = !isHost || room.players.length < 2;
    $('btn-start').textContent = isHost ? 'Start Game' : 'Waiting for host…';

    showHint($('lobby-hint'), isHost ? 'Invite a friend with the code above.' : 'Share your code with a friend.');
  }

  $('btn-copy-code').addEventListener('click', () => {
    const code = $('lobby-code').textContent;
    const link = location.origin + location.pathname + '?room=' + code;
    const text = 'Join my Blockade Arena game! Room code: ' + code + ' — ' + link;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(
        () => showHint($('lobby-hint'), 'Invite link copied!', 'ok'),
        () => showHint($('lobby-hint'), code, 'ok')
      );
    } else {
      showHint($('lobby-hint'), code, 'ok');
    }
  });

  $('btn-start').addEventListener('click', () => send({ type: 'start_game' }));

  $('btn-leave').addEventListener('click', () => {
    send({ type: 'leave_room' });
    goHome();
  });

  // ---------- game ----------
  function enterGame(room) {
    setScreen('game');
    state.room = room;
    applyGameState(room);
    $('btn-newgame').textContent = 'Leave';
  }

  function applyGameState(room) {
    const game = room.game;
    state.game = game;
    state.engine = new window.BlockadeEngine(game);
    renderChips();
    renderBoard();
    if (game.winner) {
      showWinner(game.winner);
    } else {
      hideWinner();
      renderTurnBanner();
    }
  }

  function renderChips() {
    const players = state.room.players || [];
    const nameOf = (role) => {
      const p = players.find((x) => x.role === role);
      return p ? p.name : role;
    };
    const wallsOf = (role) => (state.game ? state.game.walls[role] : 0);

    const chipA = $('chip-A');
    const chipB = $('chip-B');
    chipA.className = 'player-chip pA' + (state.role === 'A' ? ' mine' : '') +
      (state.game && state.game.turn === 'A' ? ' live' : '');
    chipB.className = 'player-chip pB' + (state.role === 'B' ? ' mine' : '') +
      (state.game && state.game.turn === 'B' ? ' live' : '');
    chipA.innerHTML = '<span class="avatar-dot"></span><div><div class="pc-name">' + escapeHtml(nameOf('A')) +
      (state.role === 'A' ? ' (you)' : '') + '</div><div class="pc-info">' + wallsOf('A') + ' walls</div></div>';
    chipB.innerHTML = '<div style="text-align:right"><div class="pc-name">' + escapeHtml(nameOf('B')) +
      (state.role === 'B' ? ' (you)' : '') + '</div><div class="pc-info">' + wallsOf('B') + ' walls</div></div><span class="avatar-dot"></span>';

    $('walls-A').textContent = wallsOf('A');
    $('walls-B').textContent = wallsOf('B');

    const goalTop = state.role === 'A' ? 'A → reach TOP' : 'B → reach TOP';
    const goalBottom = state.role === 'A' ? 'B → reach BOTTOM' : 'A → reach BOTTOM';
    $('goal-top').textContent = goalTop;
    $('goal-bottom').textContent = goalBottom;
    $('goal-top').style.color = state.role === 'A' ? 'var(--red)' : 'var(--blue)';
    $('goal-bottom').style.color = state.role === 'A' ? 'var(--blue)' : 'var(--red)';
  }

  function renderTurnBanner() {
    const g = state.game;
    if (!g) return;
    const b = $('turn-banner');
    if (g.winner) {
      b.textContent = '';
      b.style.display = 'none';
      return;
    }
    b.style.display = 'block';
    if (g.turn === state.role) {
      b.innerHTML = '<span class="me">Your turn</span> — place a wall or move your pawn';
    } else {
      b.innerHTML = '<span class="opp">' + escapeHtml(oppName()) + '</span> is thinking…';
    }
  }

  function oppName() {
    const p = state.room.players.find((x) => x.role === (state.role === 'A' ? 'B' : 'A'));
    return p ? p.name : 'Opponent';
  }

  function showWinner(winner) {
    const you = winner === state.role;
    $('winner-emoji').textContent = you ? '🏆' : '😞';
    $('winner-text').textContent = you ? 'You win!' : escapeHtml(oppName()) + ' wins';
    $('winner-reason').textContent = state.game.winReason === 'forfeit' ? 'Opponent forfeited.' : 'Reached the goal line first.';
    $('winner-overlay').classList.add('show');
    $('turn-banner').style.display = 'none';
    renderRematchButton();
  }

  function renderRematchButton() {
    const votes = (state.room && state.room.rematchVotes) || [];
    const meVoted = votes.includes(state.name);
    const btn = $('btn-rematch');
    if (votes.length === 0) {
      btn.textContent = 'Rematch';
      btn.disabled = false;
    } else if (votes.length >= (state.room.players || []).length) {
      btn.textContent = 'Starting…';
      btn.disabled = true;
    } else if (meVoted) {
      btn.textContent = 'Waiting for opponent…';
      btn.disabled = true;
    } else {
      btn.textContent = 'Rematch (' + votes.length + '/2)';
      btn.disabled = false;
    }
  }

  function hideWinner() {
    $('winner-overlay').classList.remove('show');
  }

  $('btn-rematch').addEventListener('click', () => send({ type: 'rematch', accept: true }));
  $('btn-newgame').addEventListener('click', () => {
    send({ type: 'leave_room' });
    goHome();
  });
  $('btn-leave-game').addEventListener('click', () => {
    send({ type: 'leave_room' });
    goHome();
  });

  // ---------- board rendering ----------
  let boardSvg = null;
  let boardGroup = null;
  let currentGhost = null;

  function boardSize() {
    const n = state.game ? state.game.board : 9;
    return { n, size: 2 * PAD + (n - 1) * STEP + CELL };
  }

  function cellPos(r, c) {
    return { x: PAD + c * STEP, y: PAD + r * STEP };
  }

  function renderBoard() {
    const { n, size } = boardSize();
    const frame = $('board-frame');
    frame.innerHTML = '';

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.style.display = 'block';

    const defs = document.createElementNS(NS, 'defs');
    defs.innerHTML =
      '<linearGradient id="gradA" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="#ff8a80"/><stop offset="100%" stop-color="#c62828"/></linearGradient>' +
      '<linearGradient id="gradB" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="#82b1ff"/><stop offset="100%" stop-color="#1565c0"/></linearGradient>' +
      '<linearGradient id="gradWall" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#d9bc7f"/><stop offset="100%" stop-color="#8a6a3a"/></linearGradient>';
    svg.appendChild(defs);

    const g = document.createElementNS(NS, 'g');
    svg.appendChild(g);
    boardGroup = g;
    boardSvg = svg;

    // background cells
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const p = cellPos(r, c);
        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', p.x);
        rect.setAttribute('y', p.y);
        rect.setAttribute('width', CELL);
        rect.setAttribute('height', CELL);
        rect.setAttribute('rx', 3);
        rect.setAttribute('class', 'bg-cell' + ((r + c) % 2 ? ' alt' : ''));
        rect.setAttribute('data-r', r);
        rect.setAttribute('data-c', c);
        g.appendChild(rect);
      }
    }

    // goal zones
    const goalTop = document.createElementNS(NS, 'rect');
    goalTop.setAttribute('x', PAD);
    goalTop.setAttribute('y', PAD);
    goalTop.setAttribute('width', (n - 1) * STEP + CELL);
    goalTop.setAttribute('height', CELL);
    goalTop.setAttribute('rx', 4);
    goalTop.setAttribute('fill', state.role === 'A' ? 'rgba(239,68,68,0.10)' : 'rgba(59,130,246,0.10)');
    goalTop.setAttribute('pointer-events', 'none');
    g.appendChild(goalTop);

    const goalBottom = document.createElementNS(NS, 'rect');
    goalBottom.setAttribute('x', PAD);
    goalBottom.setAttribute('y', PAD + (n - 1) * STEP);
    goalBottom.setAttribute('width', (n - 1) * STEP + CELL);
    goalBottom.setAttribute('height', CELL);
    goalBottom.setAttribute('rx', 4);
    goalBottom.setAttribute('fill', state.role === 'A' ? 'rgba(59,130,246,0.10)' : 'rgba(239,68,68,0.10)');
    goalBottom.setAttribute('pointer-events', 'none');
    g.appendChild(goalBottom);

    // walls
    for (const key of state.game.hWalls) {
      const [r, c] = key.split(',').map(Number);
      g.appendChild(makeWallRect('h', r, c, 'wall'));
    }
    for (const key of state.game.vWalls) {
      const [r, c] = key.split(',').map(Number);
      g.appendChild(makeWallRect('v', r, c, 'wall'));
    }

    // pawns
    for (const role of ['A', 'B']) {
      const pos = state.game.players[role];
      const p = cellPos(pos.r, pos.c);
      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', p.x + CELL / 2);
      circle.setAttribute('cy', p.y + CELL / 2);
      circle.setAttribute('r', CELL * 0.32);
      circle.setAttribute('class', 'pawn ' + role + (role === state.role ? ' mine' : ' opp'));
      circle.setAttribute('data-role', role);
      g.appendChild(circle);
    }

    // legal move hints
    if (state.engine && myTurn()) {
      const moves = state.engine.getMoves(state.role);
      for (const m of moves) {
        const p = cellPos(m.r, m.c);
        const dot = document.createElementNS(NS, 'circle');
        dot.setAttribute('cx', p.x + CELL / 2);
        dot.setAttribute('cy', p.y + CELL / 2);
        dot.setAttribute('r', 7);
        dot.setAttribute('class', 'move-dot');
        dot.setAttribute('data-r', m.r);
        dot.setAttribute('data-c', m.c);
        g.appendChild(dot);
      }
    }

    frame.appendChild(svg);
    applyFlip();
    setupBoardInteraction();
  }

  function makeWallRect(type, r, c, cls) {
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('class', cls);
    if (type === 'h') {
      rect.setAttribute('x', PAD + c * STEP);
      rect.setAttribute('y', PAD + r * STEP + CELL + GAP / 2 - WW / 2);
      rect.setAttribute('width', 2 * STEP);
      rect.setAttribute('height', WW);
    } else {
      rect.setAttribute('x', PAD + c * STEP + CELL + GAP / 2 - WW / 2);
      rect.setAttribute('y', PAD + r * STEP);
      rect.setAttribute('width', WW);
      rect.setAttribute('height', 2 * STEP);
    }
    return rect;
  }

  function applyFlip() {
    if (!boardGroup) return;
    const { size } = boardSize();
    const flip = state.role === 'B' ? !state.flipped : state.flipped;
    if (flip) {
      boardGroup.setAttribute('transform', 'rotate(180 ' + size / 2 + ' ' + size / 2 + ')');
    } else {
      boardGroup.setAttribute('transform', '');
    }
  }

  $('btn-flip').addEventListener('click', () => {
    state.flipped = !state.flipped;
    applyFlip();
  });

  // ---------- board interaction ----------
  function svgPoint(evt) {
    const svg = boardSvg;
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const target = boardGroup || svg;
    return pt.matrixTransform(target.getScreenCTM().inverse());
  }

  function setupBoardInteraction() {
    boardSvg.addEventListener('mousemove', onBoardMove);
    boardSvg.addEventListener('click', onBoardClick);
    boardSvg.addEventListener('mouseleave', clearGhost);
  }

  function wallFromPoint(pt) {
    const n = state.game.board;
    let best = null;
    let bestDist = Infinity;
    // horizontal corridors
    for (let r = 0; r < n - 1; r++) {
      const cy = PAD + r * STEP + CELL + GAP / 2;
      for (let c = 0; c < n - 1; c++) {
        const cx = PAD + c * STEP + STEP;
        const x0 = PAD + c * STEP;
        const x1 = x0 + 2 * STEP;
        const dx = pt.x < x0 ? x0 - pt.x : pt.x > x1 ? pt.x - x1 : 0;
        const dy = Math.abs(pt.y - cy);
        const dist = dx + dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = { type: 'h', r, c };
        }
      }
    }
    // vertical corridors
    for (let c = 0; c < n - 1; c++) {
      const cx = PAD + c * STEP + CELL + GAP / 2;
      for (let r = 0; r < n - 1; r++) {
        const cy = PAD + r * STEP + STEP;
        const y0 = PAD + r * STEP;
        const y1 = y0 + 2 * STEP;
        const dy = pt.y < y0 ? y0 - pt.y : pt.y > y1 ? pt.y - y1 : 0;
        const dx = Math.abs(pt.x - cx);
        const dist = dx + dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = { type: 'v', r, c };
        }
      }
    }
    return best;
  }

  function onBoardMove(evt) {
    if (!myTurn()) {
      clearGhost();
      return;
    }
    const pt = svgPoint(evt);
    if (state.tool === 'wall') {
      const slot = wallFromPoint(pt);
      if (!slot) {
        clearGhost();
        return;
      }
      renderGhost(slot);
    } else {
      clearGhost();
    }
  }

  function renderGhost(slot) {
    if (currentGhost && currentGhost.type === slot.type && currentGhost.r === slot.r && currentGhost.c === slot.c) return;
    clearGhost();
    const valid = state.engine.canPlaceWall(slot.type, slot.r, slot.c);
    const rect = makeWallRect(slot.type, slot.r, slot.c, 'wall-ghost' + (valid ? '' : ' invalid'));
    rect.setAttribute('data-ghost', '1');
    rect.setAttribute('pointer-events', 'none');
    boardGroup.appendChild(rect);
    currentGhost = { type: slot.type, r: slot.r, c: slot.c, valid, el: rect };
  }

  function clearGhost() {
    if (currentGhost) {
      if (currentGhost.el && currentGhost.el.parentNode) currentGhost.el.parentNode.removeChild(currentGhost.el);
      currentGhost = null;
    }
  }

  function onBoardClick(evt) {
    if (!myTurn()) return;
    const pt = svgPoint(evt);
    if (state.tool === 'wall') {
      const slot = wallFromPoint(pt);
      if (!slot) return;
      if (!state.engine.canPlaceWall(slot.type, slot.r, slot.c)) return;
      send({
        type: 'make_move',
        move: { type: 'wall', wallType: slot.type, r: slot.r, c: slot.c },
      });
      return;
    }
    // move tool: find clicked cell
    const n = state.game.board;
    const c = Math.floor((pt.x - PAD) / STEP);
    const r = Math.floor((pt.y - PAD) / STEP);
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    const moves = state.engine.getMoves(state.role);
    if (moves.some((m) => m.r === r && m.c === c)) {
      send({ type: 'make_move', move: { type: 'move', r, c } });
    }
  }

  // ---------- tools ----------
  function setTool(tool) {
    state.tool = tool;
    $('tool-move').classList.toggle('active', tool === 'move');
    $('tool-wall').classList.toggle('active', tool === 'wall');
    clearGhost();
  }

  $('tool-move').addEventListener('click', () => setTool('move'));
  $('tool-wall').addEventListener('click', () => setTool('wall'));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'm' && state.screen === 'game') setTool('move');
    if (e.key === 'w' && state.screen === 'game') setTool('wall');
  });

  // ---------- chat ----------
  function appendChat(from, text, mine) {
    const log = $('chat-log');
    const div = document.createElement('div');
    div.className = 'chat-msg' + (mine ? ' mine' : ' opp');
    const who = mine ? 'you' : from;
    div.innerHTML = '<span class="who">' + escapeHtml(who) + ':</span> ' + escapeHtml(text);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function sendChat() {
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;
    send({ type: 'chat', text });
    input.value = '';
  }

  $('chat-send').addEventListener('click', sendChat);
  $('chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat();
  });

  // ---------- misc ----------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  // join via ?room=CODE
  function maybeJoinFromUrl() {
    const params = new URLSearchParams(location.search);
    const code = params.get('room');
    if (code && state.connected) {
      $('input-code').value = code;
      setTimeout(() => $('btn-join').click(), 600);
    }
  }

  // ---------- init ----------
  function init() {
    if (state.name) $('input-name').value = state.name;
    setConn(null);
    renderHomeButtons();
    connect();
    // keep home screen while connecting
    $('btn-create').disabled = true;
    $('btn-join').disabled = true;
    $('btn-quick').disabled = true;
    const checkConn = setInterval(() => {
      if (state.connected) {
        $('btn-create').disabled = false;
        $('btn-join').disabled = false;
        $('btn-quick').disabled = false;
        clearInterval(checkConn);
        maybeJoinFromUrl();
      }
    }, 250);
    setTimeout(() => {
      if (!state.connected) {
        $('btn-create').disabled = false;
        $('btn-join').disabled = false;
        $('btn-quick').disabled = false;
      }
    }, 8000);
  }

  init();
})();
