"use strict";

/* =========================================================
   Snake — Canvas version (Solo + Local multiplayer 2-4)
   - Logic "ticks" mein chalta hai (grid pe ek step), lekin drawing
     har frame (60fps) hoti hai aur do ticks ke beech interpolate hoti hai.
     Isi wajah se snake jump karne ki jagah smooth glide karta hai.
   - Coordinates: { x: column, y: row }
   - Har player ek object hai (players[]). Solo = sirf ek player.
   ========================================================= */

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $("game");
const ctx = canvas.getContext("2d");
const stage = $("stage");
const ui = {
    app: document.querySelector(".app"),
    score: $("score"),
    best: $("best"),
    board: $("board"),
    overlay: $("overlay"),
    ovTitle: $("ovTitle"),
    ovText: $("ovText"),
    ovStats: $("ovStats"),
    ovBtn: $("ovBtn"),
    ovBtn2: $("ovBtn2"),
    lobby: $("lobby"),
    lobbyPlayers: $("lobbyPlayers"),
    modeBtns: [...document.querySelectorAll(".mode")],
    keysDesk: $("keysDesk"),
    keysTouch: $("keysTouch"),
    hint: $("hint"),
    pauseUse: $("pauseUse"),
    muteUse: $("muteUse"),
    powerBtns: [...document.querySelectorAll(".power")],
};

// ---------- Constants ----------
const TAU = Math.PI * 2;
const DIRS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
};
const POWERS = ["rewind", "revive", "slow", "shrink"];
const POWER_LABEL = { rewind: "Rewind", revive: "Revive", slow: "Slow-mo", shrink: "Shrink" };
const POWER_COLOR = { rewind: "#c4b5fd", revive: "#f87171", slow: "#7dd3fc", shrink: "#facc15" };
const GOLDEN_TTL = 7; // seconds
const MAX_PLAYERS = 4;
const FADE_MS = 900;  // multiplayer mein mara hua snake itni der mein gayab

// Snake colors: h/s/l = body ka base color
const COLORS = [
    { id: "green", name: "Green", h: 142, s: 62, l: 40 },
    { id: "blue", name: "Blue", h: 215, s: 78, l: 52 },
    { id: "red", name: "Red", h: 2, s: 74, l: 50 },
    { id: "yellow", name: "Yellow", h: 46, s: 92, l: 50 },
    { id: "purple", name: "Purple", h: 272, s: 62, l: 58 },
    { id: "orange", name: "Orange", h: 24, s: 92, l: 52 },
    { id: "pink", name: "Pink", h: 325, s: 72, l: 60 },
    { id: "cyan", name: "Cyan", h: 186, s: 78, l: 42 },
];
const colorById = (id) => COLORS.find((c) => c.id === id) || COLORS[0];
const hsl = (c, l = c.l, a = 1) => `hsla(${c.h},${c.s}%,${l}%,${a})`;

// Har player ke keys (e.code, taaki keyboard layout / caps lock se fark na pade)
const CONTROLS = [
    { label: "W A S D", keys: { KeyW: "up", KeyA: "left", KeyS: "down", KeyD: "right" } },
    { label: "Arrows", keys: { ArrowUp: "up", ArrowLeft: "left", ArrowDown: "down", ArrowRight: "right" } },
    { label: "I J K L", keys: { KeyI: "up", KeyJ: "left", KeyK: "down", KeyL: "right" } },
    { label: "T F G H", keys: { KeyT: "up", KeyF: "left", KeyG: "down", KeyH: "right" } },
];
const SOLO_KEYS = { ...CONTROLS[0].keys, ...CONTROLS[1].keys };
const isTouch = window.matchMedia("(hover: none)").matches;

// ---------- Grid / size ----------
let COLS = 20, ROWS = 14, CELL = 30, DPR = 1;
const bgCanvas = document.createElement("canvas"); // background ek baar banake cache

// ---------- Game state ----------
let state = "start"; // start | play | pause | over
let players = [];
let mp = false;              // multiplayer round hai?
let foods = [], golden = null;
let best = loadNum("snake.best");
let wins = [0, 0, 0, 0];     // is session mein kisne kitne round jeete
let result = null;           // multiplayer round ka nateeja
let particles = [], floaters = [];
let shake = 0, flash = 0, deadAt = 0;
let lastTick = 0, lastFrame = performance.now(), pausedProgress = 0;
let muted = loadNum("snake.muted") === 1;
// Online (net.js bharta hai): role = null | "host" | "client", me = is device ka player index
const net = {
    role: null, me: 0, roster: null, step: 150, panel: false, events: [],
    afterTick() {}, sendDir() {},
};
let setup;                   // lobby choices: kitne players, naam, color (loadSetup se, neeche)

// ---------- Small helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const same = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;
const clone = (arr) => arr.map((s) => ({ x: s.x, y: s.y }));
const key = (c) => c.x + "," + c.y;
const px = (cell) => (cell + 0.5) * CELL; // cell index -> pixel center
const isOpposite = (a, b) => a.x === -b.x && a.y === -b.y;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const hash = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };
const escapeHTML = (s) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function loadNum(k) {
    try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; }
}
function saveNum(k, v) {
    try { localStorage.setItem(k, String(v)); } catch { /* private mode etc. */ }
}

const DEFAULT_COLORS = ["green", "blue", "red", "yellow"];
function loadSetup() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem("snake.setup")); } catch { /* ignore */ }
    const out = { count: 1, players: [] };
    if (s && Number.isInteger(s.count)) out.count = clamp(s.count, 1, MAX_PLAYERS);
    const used = new Set();
    for (let i = 0; i < MAX_PLAYERS; i++) {
        const src = (s && Array.isArray(s.players) && s.players[i]) || {};
        const name = typeof src.name === "string" && src.name.trim() ? src.name.trim().slice(0, 10) : `P${i + 1}`;
        let color = COLORS.some((c) => c.id === src.color) ? src.color : DEFAULT_COLORS[i];
        if (used.has(color)) color = COLORS.find((c) => !used.has(c.id)).id; // do players ka same color nahi
        used.add(color);
        out.players.push({ name, color });
    }
    return out;
}
setup = loadSetup();

function saveSetup() {
    try { localStorage.setItem("snake.setup", JSON.stringify(setup)); } catch { /* ignore */ }
}

/* =========================================================
   Sound (Web Audio — koi file nahi chahiye)
   ========================================================= */
let actx = null;
function ensureAudio() {
    if (!actx) {
        try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    }
    if (actx.state === "suspended") actx.resume();
}
function tone(freq, dur, { type = "square", to = null, vol = 0.07, delay = 0 } = {}) {
    if (muted || !actx) return;
    const t0 = actx.currentTime + delay;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(actx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
}
const SFX = {
    start: () => [392, 523, 659].forEach((f, i) => tone(f, 0.1, { type: "triangle", delay: i * 0.07 })),
    eat: () => tone(520, 0.09, { to: 880, vol: 0.05 }),
    golden: () => [660, 880, 1100, 1320].forEach((f, i) => tone(f, 0.1, { type: "triangle", delay: i * 0.05 })),
    power: () => [440, 554, 659, 880].forEach((f, i) => tone(f, 0.18, { type: "sine", vol: 0.08, delay: i * 0.06 })),
    rewind: () => tone(900, 0.3, { type: "triangle", to: 220 }),
    revive: () => tone(260, 0.4, { type: "sine", to: 900, vol: 0.1 }),
    shrink: () => tone(700, 0.25, { type: "square", to: 1400, vol: 0.04 }),
    slow: () => tone(600, 0.5, { type: "sine", to: 200, vol: 0.09 }),
    die: () => tone(320, 0.6, { type: "sawtooth", to: 45, vol: 0.09 }),
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, { type: "triangle", vol: 0.08, delay: i * 0.1 })),
    nope: () => tone(140, 0.12, { type: "square", vol: 0.04 }),
};
const sfx = (name) => SFX[name] && SFX[name]();
function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* ignore */ }
}

/* =========================================================
   Layout: grid size + canvas size (devicePixelRatio ke saath sharp)
   Jitne zyada players, utne chhote cells -> board wahi, jagah zyada
   ========================================================= */
function stageSize() {
    const r = stage.getBoundingClientRect();
    return { w: Math.max(200, r.width), h: Math.max(200, r.height) };
}

function computeGrid(n) {
    const { w, h } = stageSize();
    const small = w < 600;
    const target = n === 1 ? (small ? 24 : 30) : n === 2 ? (small ? 20 : 26) : (small ? 17 : 22);
    COLS = clamp(Math.floor(w / target), 12, n === 1 ? 32 : 44);
    ROWS = clamp(Math.floor(h / target), 10, n === 1 ? 22 : 40);
    fitCanvas();
}

function fitCanvas() {
    const { w, h } = stageSize();
    CELL = Math.max(8, Math.floor(Math.min(w / COLS, h / ROWS)));
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const W = COLS * CELL, H = ROWS * CELL;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    buildBackground(W, H);
}

// Checkerboard grass + speckles + vignette — ek baar draw karke cache
function buildBackground(W, H) {
    bgCanvas.width = W * DPR;
    bgCanvas.height = H * DPR;
    const b = bgCanvas.getContext("2d");
    b.setTransform(DPR, 0, 0, DPR, 0, 0);
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            b.fillStyle = (x + y) % 2 ? "#1c4a2c" : "#215434";
            b.fillRect(x * CELL, y * CELL, CELL, CELL);
            for (let k = 0; k < 4; k++) {
                const seed = x * 31 + y * 97 + k * 7;
                b.fillStyle = hash(seed + 3) > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.06)";
                b.beginPath();
                b.arc(x * CELL + hash(seed) * CELL, y * CELL + hash(seed + 1) * CELL, 1 + hash(seed + 2) * CELL * 0.06, 0, TAU);
                b.fill();
            }
        }
    }
    const v = b.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,0,0,0.5)");
    b.fillStyle = v;
    b.fillRect(0, 0, W, H);
}

/* =========================================================
   Game setup
   ========================================================= */
function makePlayer(i, cfg, body, d) {
    return {
        i,
        name: cfg.name,
        color: colorById(cfg.color),
        ctrl: CONTROLS[i],
        snake: body,
        prev: clone(body),
        dir: d,
        queue: [],
        frozen: false,          // revive/rewind ke baad: player direction choose kare tab tak ruka rahe
        pendingGrow: 0,
        bulges: [],
        score: 0,
        alive: true,
        diedAt: 0,
        powers: { rewind: 0, revive: 0, slow: 0, shrink: 0 },
        history: [],
        slowUntil: -1,          // slow-mo is score tak chalega (sirf solo)
        shrinkMoves: 0,
        shrinkRestore: 0,
        next: null,             // is tick mein head kahan jayega
    };
}

// Starting positions: solo beech mein, multiplayer mein chaaron taraf se (ek dusre se door)
function spawnLayout(n) {
    const line = (x, y, d) => [0, 1, 2, 3].map((k) => ({ x: x - d.x * k, y: y - d.y * k }));
    if (n === 1) return [[line(Math.floor(COLS / 3), Math.floor(ROWS / 2), DIRS.right), DIRS.right]];
    const r = Math.max(2, Math.floor(ROWS / 4)), c = Math.max(5, Math.floor(COLS / 4));
    return [
        [line(4, r, DIRS.right), DIRS.right],                          // P1: upar-left
        [line(COLS - 5, ROWS - 1 - r, DIRS.left), DIRS.left],          // P2: neeche-right
        [line(COLS - 1 - c, 4, DIRS.down), DIRS.down],                 // P3: upar-right
        [line(c, ROWS - 5, DIRS.up), DIRS.up],                         // P4: neeche-left
    ].slice(0, n);
}

function resetGame() {
    const cfgs = net.role ? net.roster : setup.players.slice(0, setup.count);
    mp = cfgs.length > 1;
    ui.app.classList.toggle("mp", mp); // HUD badalta hai, isliye grid se pehle
    if (net.role) {
        // Online: sabke device pe ek hi grid chahiye, isliye fixed square board
        COLS = ROWS = cfgs.length <= 2 ? 24 : 28;
        fitCanvas();
    } else computeGrid(cfgs.length);
    players = spawnLayout(cfgs.length).map(([body, d], i) => makePlayer(i, cfgs[i], body, d));
    foods = [];
    golden = null;
    particles = [];
    floaters = [];
    shake = 0;
    flash = 0;
    result = null;
    refillFood();
    hideHint();
    renderScoreboard();
    updateHUD();
}

// Har player ke liye ek apple board pe
function refillFood() {
    foods = foods.filter((f) => !f.eaten);
    while (foods.length < players.length) {
        const f = spawnAt();
        if (!f) break;
        foods.push(f);
    }
}

// Random khaali cell: kisi snake pe nahi, food pe nahi, kisi head ke bilkul paas nahi
function freeCell() {
    const taken = new Set();
    for (const p of players) for (const s of p.snake) taken.add(key(s));
    for (const f of foods) taken.add(key(f));
    if (golden) taken.add(key(golden));
    const heads = players.filter((p) => p.alive).map((p) => p.snake[0]);
    const cells = [];
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            if (taken.has(x + "," + y)) continue;
            if (heads.some((h) => Math.abs(x - h.x) + Math.abs(y - h.y) <= 2)) continue;
            cells.push({ x, y });
        }
    }
    return cells.length ? pick(cells) : null;
}

function spawnAt() {
    const c = freeCell();
    return c ? { ...c, born: performance.now() } : null;
}

function startGame() {
    resetGame();
    state = "play";
    hideOverlay();
    lastTick = performance.now();
    sfx("start");
}

function tryStart() {
    ensureAudio();
    if (state === "over" && performance.now() - deadAt < 600) return false; // galti se turant restart na ho
    startGame();
    return true;
}

function goMenu() {
    state = "start";
    resetGame();
    showOverlay("start");
}

// Speed = ticks per second
function speed() {
    if (!mp) {
        const p = players[0];
        const base = Math.min(6.5 + p.score * 0.12, 15);
        return p.slowUntil > 0 ? base * 0.55 : base;
    }
    const top = Math.max(...players.map((p) => p.score));
    return Math.min(6.5 + top * 0.08, 12);
}

/* =========================================================
   Tick: grid pe ek step (pure logic, koi drawing nahi)
   Sab snakes ek saath chalte hain, phir collisions check hote hain.
   ========================================================= */
function tick(now) {
    const alive = players.filter((p) => p.alive);

    // 1) har snake ka agla head
    for (const p of alive) {
        p.prev = clone(p.snake);
        p.next = null;
        if (p.frozen) continue;
        if (p.queue.length) p.dir = p.queue.shift();
        const h = p.snake[0];
        p.next = { x: h.x + p.dir.x, y: h.y + p.dir.y };
        p.food = foods.find((f) => same(f, p.next)) || null;
        p.gold = same(golden, p.next);
        p.grows = !!p.food || p.gold || p.pendingGrow > 0;
    }

    // 2) move ke baad kaunsi cells bhari hongi (jo tail aage badhegi wo cell khaali)
    const occupied = new Set();
    for (const p of alive) {
        const body = p.next && !p.grows ? p.snake.slice(0, -1) : p.snake;
        for (const s of body) occupied.add(key(s));
    }

    // 3) kaun crash hua: deewar, kisi bhi snake ki body, ya do heads ek hi cell pe
    const movers = alive.filter((p) => p.next);
    const crashed = movers.filter((p) => {
        const n = p.next;
        if (n.x < 0 || n.y < 0 || n.x >= COLS || n.y >= ROWS) return true;
        if (occupied.has(key(n))) return true;
        return movers.some((q) => q !== p && same(q.next, n));
    });

    for (const p of movers) {
        if (crashed.includes(p)) crash(p, now);
        else advance(p);
    }
    refillFood();

    if (mp && state === "play") {
        const left = players.filter((p) => p.alive);
        if (left.length <= 1) endMatch(now, left[0] || null);
    }
    if (net.role === "host") net.afterTick();
}

function advance(p) {
    p.history.push({ snake: clone(p.snake), dir: p.dir });
    if (p.history.length > 40) p.history.shift();

    p.snake.unshift(p.next);
    if (!p.grows) p.snake.pop();
    else if (!p.food && !p.gold) p.pendingGrow--;

    p.bulges = p.bulges.map((b) => b + 1).filter((b) => b < p.snake.length);

    if (p.food) {
        p.food.eaten = true;
        eat(p, p.food, 1);
    }
    if (p.gold) {
        const g = golden;
        golden = null;
        eat(p, g, 3);
    }

    const h = p.snake[0];
    if (p.shrinkMoves > 0 && --p.shrinkMoves === 0) {
        p.pendingGrow += Math.max(0, p.shrinkRestore - p.snake.length);
        floatText(px(h.x), px(h.y) - CELL, "Size back!", POWER_COLOR.shrink);
        updateHUD();
    }
    if (p.slowUntil > 0 && p.score >= p.slowUntil) {
        p.slowUntil = -1;
        floatText(px(h.x), px(h.y) - CELL, "Speed back!", POWER_COLOR.slow);
        updateHUD();
    }
}

function eat(p, f, points) {
    const before = p.score;
    p.score += points;
    const gold = points > 1;
    p.bulges.push(0);
    fx({ k: "eat", i: p.i, x: f.x, y: f.y, pts: points });

    // Kabhi kabhi golden apple: 3 points, thodi der ke liye hi
    if (!gold && !golden && Math.random() < 0.18) {
        golden = spawnAt();
        if (golden) golden.ttl = GOLDEN_TTL;
    }

    grantPowers(p, before, p.score);
    updateHUD(p);
}

// Solo: har 10 points pe power (10 rewind, 20 revive, 30 slow, 40 shrink, 50 rewind...)
// Multiplayer: har 10 points pe ek Revive (crash pe apne aap use hota hai)
function grantPowers(p, from, to) {
    for (let m = Math.floor(from / 10) + 1; m <= Math.floor(to / 10); m++) {
        if (mp) {
            p.powers.revive++;
            fx({ k: "pw", i: p.i });
            continue;
        }
        sfx("power");
        const pw = POWERS[(m - 1) % POWERS.length];
        p.powers[pw]++;
        floatText((COLS * CELL) / 2, (ROWS * CELL) / 2, `${POWER_LABEL[pw]} unlocked!`, POWER_COLOR[pw], 1.6, 1.6);
        const btn = ui.powerBtns.find((b) => b.dataset.power === pw);
        if (btn) {
            btn.classList.remove("gain");
            void btn.offsetWidth; // animation restart trick
            btn.classList.add("gain");
        }
    }
}

function crash(p, now) {
    const h = p.snake[0];
    if (p.powers.revive > 0) {
        // Revive: wahin ruk jao, player nayi direction choose kare
        p.powers.revive--;
        p.frozen = true;
        p.queue = [];
        fx({ k: "rev", i: p.i, x: h.x, y: h.y });
        if (!mp) showHint("Revived! Nayi direction chuno");
        updateHUD();
        return;
    }

    p.alive = false;
    p.diedAt = now;
    p.frozen = false;
    fx({ k: "die", i: p.i, x: h.x, y: h.y });

    if (mp) {
        updateHUD();
        return;
    }

    // Solo: game over
    state = "over";
    deadAt = now;
    shake = 14;
    flash = 1;
    const newBest = p.score > best;
    if (newBest) {
        best = p.score;
        saveNum("snake.best", best);
    }
    updateHUD();
    setTimeout(() => { if (state === "over") showOverlay("over", newBest); }, 750);
}

// Multiplayer round khatam: jo akela bacha wo jeeta.
// Agar aakhri sab ek saath mare, to unme se zyada score wala jeeta (barabar = draw).
function endMatch(now, survivor) {
    let winner = survivor;
    if (!winner) {
        const last = players.filter((p) => p.diedAt === now);
        const top = Math.max(...last.map((p) => p.score));
        const tops = last.filter((p) => p.score === top);
        winner = tops.length === 1 ? tops[0] : null;
    }
    if (winner) wins[winner.i]++;
    fx({ k: "end", w: winner ? winner.i : -1, wins: wins.slice() });
}

/* =========================================================
   Events: logic ek event banata hai, effects (sound, particles, text) yahan.
   Online host yahi events clients ko bhejta hai, taaki sabko same effects dikhein.
   ========================================================= */
function fx(ev) {
    playEvent(ev);
    if (net.role === "host") net.events.push(ev);
}

function playEvent(ev, now = performance.now()) {
    const p = players[ev.i];
    const mine = !net.role || ev.i === net.me;   // vibration sirf apne snake pe
    if (ev.k === "eat" && p) {
        const x = px(ev.x), y = px(ev.y), gold = ev.pts > 1;
        burst(x, y, gold ? ["#fde047", "#facc15", "#fff7c2", "#fb923c"] : ["#f87171", "#ef4444", "#fecaca", hsl(p.color, p.color.l + 15)], gold ? 36 : 18);
        floatText(x, y - CELL * 0.4, "+" + ev.pts, gold ? "#fde047" : mp ? hsl(p.color, 75) : "#ffffff", gold ? 1.3 : 1);
        shake = Math.max(shake, gold ? 6 : 2.5);
        sfx(gold ? "golden" : "eat");
        if (mine) buzz(gold ? [20, 40, 20] : 15);
    } else if (ev.k === "pw" && p && p.snake.length) {
        const h = p.snake[0];
        sfx("power");
        floatText(px(h.x), px(h.y) - CELL, "Revive +1", POWER_COLOR.revive, 1.1, 1.2);
    } else if (ev.k === "rev" && p) {
        shake = Math.max(shake, 6);
        burst(px(ev.x), px(ev.y), ["#67e8f9", "#a5f3fc", "#ffffff"], 30, 200);
        floatText(px(ev.x), px(ev.y) - CELL, mp ? `${p.name} REVIVED!` : "REVIVED!", "#67e8f9", 1.3);
        sfx("revive");
        if (mine) buzz([30, 30, 30]);
    } else if (ev.k === "die" && p) {
        burst(px(ev.x), px(ev.y), ["#f87171", "#ef4444", "#fca5a5", "#ffffff", hsl(p.color, 70)], 40, 260);
        sfx("die");
        if (mine) buzz(200);
        if (mp) {
            shake = Math.max(shake, 9);
            floatText(px(ev.x), px(ev.y) - CELL, ev.left ? `${p.name} chala gaya` : `${p.name} OUT!`, hsl(p.color, 72), 1.2, 1.2);
        }
    } else if (ev.k === "gx") {
        burst(px(ev.x), px(ev.y), ["#a3a3a3", "#d4d4d4"], 10, 80);
    } else if (ev.k === "end") {
        const winner = ev.w >= 0 ? players[ev.w] : null;
        wins = ev.wins.slice();
        result = { winner };
        state = "over";
        deadAt = now;
        setTimeout(() => sfx("win"), 450);
        if (winner && winner.alive && winner.snake.length) {
            const h = winner.snake[0];
            floatText(px(h.x), px(h.y) - CELL, "WINNER!", "#fde047", 1.5, 1.4);
        }
        setTimeout(() => { if (state === "over") showOverlay("over"); }, 1300);
    }
}

/* =========================================================
   Power-ups (sirf solo mein button / keys se)
   ========================================================= */
function usePower(name) {
    if (state !== "play" || mp) return;
    const p = players[0];
    if (name === "revive") {
        const h = p.snake[0];
        floatText(px(h.x), px(h.y) - CELL, p.powers.revive ? "Crash pe auto use hoga" : "20 points pe milega", POWER_COLOR.revive, 0.8);
        return;
    }
    if (!p.powers[name]) return sfx("nope");

    const h = p.snake[0];
    if (name === "rewind") {
        if (p.history.length < 4) return sfx("nope");
        burst(px(h.x), px(h.y), ["#c4b5fd", "#a78bfa", "#ffffff"], 24);
        const st = p.history[p.history.length - 4];
        p.history.length -= 4;
        p.snake = clone(st.snake);
        p.prev = clone(p.snake);
        p.dir = st.dir;
        p.queue = [];
        p.bulges = [];
        p.frozen = true;
        showHint("Rewind! Direction chuno");
        sfx("rewind");
    } else if (name === "slow") {
        p.slowUntil = (p.slowUntil > 0 ? p.slowUntil : p.score) + 10;
        sfx("slow");
    } else if (name === "shrink") {
        if (p.shrinkMoves > 0 || p.snake.length <= 4) return sfx("nope");
        p.shrinkRestore = p.snake.length + p.pendingGrow;
        p.pendingGrow = 0;
        p.snake.slice(3).forEach((s, i) => {
            if (i % 2 === 0) burst(px(s.x), px(s.y), ["#facc15", hsl(p.color, 60)], 4, 90);
        });
        p.snake = p.snake.slice(0, 3);
        p.prev = p.prev.slice(0, 3);
        p.bulges = p.bulges.filter((b) => b < 3);
        p.shrinkMoves = 5;
        sfx("shrink");
    }
    p.powers[name]--;
    const hh = p.snake[0];
    floatText(px(hh.x), px(hh.y) - CELL, POWER_LABEL[name] + "!", POWER_COLOR[name], 1.2);
    buzz(25);
    updateHUD();
}

/* =========================================================
   Input: keyboard, swipe, buttons
   ========================================================= */
function input(d, idx = 0) {
    ensureAudio();
    if (net.role === "client") {
        if (state === "play") net.sendDir(d);
        return;
    }
    if (state !== "play" && state !== "pause") return;
    if (state === "pause") togglePause();
    const p = players[idx];
    if (!p || !p.alive) return;

    if (p.frozen) {
        // Gardan (neck) ki taraf mat jaane do, baaki koi bhi direction chalegi
        const n = p.snake[1];
        if (n && p.snake[0].x + d.x === n.x && p.snake[0].y + d.y === n.y) return;
        p.dir = d;
        p.queue = [];
        p.frozen = false;
        if (!mp) {
            hideHint();
            lastTick = performance.now() - 1000 / speed(); // turant chalna shuru
        }
        return;
    }

    // Input queue: jaldi-jaldi do keys dabao to dono turn honge, aur ulta mud ke khud ko nahi kaatega
    const last = p.queue.length ? p.queue[p.queue.length - 1] : p.dir;
    if (same(d, last) || isOpposite(d, last)) return;
    if (p.queue.length < 3) p.queue.push(d);
}

function togglePause() {
    if (net.role) return; // online game kisi ek ke liye ruk nahi sakta
    const now = performance.now();
    if (state === "play") {
        state = "pause";
        pausedProgress = now - lastTick;
        showOverlay("pause");
    } else if (state === "pause") {
        state = "play";
        lastTick = now - pausedProgress;
        hideOverlay();
    }
    ui.pauseUse.setAttribute("href", state === "pause" ? "#i-play" : "#i-pause");
}

function toggleMute() {
    muted = !muted;
    saveNum("snake.muted", muted ? 1 : 0);
    ui.muteUse.setAttribute("href", muted ? "#i-mute" : "#i-sound");
    ensureAudio();
}

window.addEventListener("keydown", (e) => {
    // Naam type karte waqt game ke keys kaam na karein
    if (e.target instanceof HTMLInputElement) {
        if (e.key === "Enter") e.target.blur();
        return;
    }

    let dirName = null, idx = 0;
    if (!mp || net.role) {
        dirName = SOLO_KEYS[e.code]; // solo / online: is device pe ek hi player, WASD ya arrows
        idx = net.role ? net.me : 0;
    } else {
        const p = players.find((pl) => pl.ctrl.keys[e.code]);
        if (p) { dirName = p.ctrl.keys[e.code]; idx = p.i; }
    }

    if (dirName) {
        e.preventDefault();
        if (state === "start" || state === "over") {
            // Solo mein arrow dabate hi game shuru; multiplayer / online mein Enter / button se
            if (!mp && !net.role && !net.panel && tryStart() && !isOpposite(DIRS[dirName], players[0].dir)) players[0].dir = DIRS[dirName];
            return;
        }
        input(DIRS[dirName], idx);
    } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (e.repeat) return;
        if (state === "pause" || (state === "play" && e.key === " ")) togglePause();
        else if (state === "start" || state === "over") primaryAction();
    } else if (e.key === "Escape" && net.role) {
        askLeave();
    } else if (e.key === "p" || e.key === "P" || e.key === "Escape") {
        togglePause();
    } else if (!mp && /^[1-4]$/.test(e.key)) {
        usePower(POWERS[Number(e.key) - 1]);
    } else if (e.key === "m" || e.key === "M") {
        toggleMute();
    }
});

// Touch zones: multiplayer mein board baant diya jata hai, har player apne hisse mein swipe kare
function zoneRects() {
    const W = COLS * CELL, H = ROWS * CELL, n = players.length;
    if (n <= 1) return [[0, 0, W, H]];
    if (n === 2) {
        return W >= H
            ? [[0, 0, W / 2, H], [W / 2, 0, W / 2, H]]
            : [[0, 0, W, H / 2], [0, H / 2, W, H / 2]];
    }
    // P1 upar-left, P2 neeche-right, P3 upar-right, P4 neeche-left (spawn ke hisaab se)
    return [[0, 0, W / 2, H / 2], [W / 2, H / 2, W / 2, H / 2], [W / 2, 0, W / 2, H / 2], [0, H / 2, W / 2, H / 2]].slice(0, n);
}

function zoneOf(clientX, clientY) {
    if (!mp || net.role) return net.role ? net.me : 0; // online: poora board apna
    const r = canvas.getBoundingClientRect();
    const x = clientX - r.left, y = clientY - r.top;
    const zones = zoneRects();
    const i = zones.findIndex(([zx, zy, zw, zh]) => x >= zx && x < zx + zw && y >= zy && y < zy + zh);
    return i; // board ke bahar = -1
}

// Swipe: touchmove pe hi direction le lo (touchend ka wait nahi). Multi-touch: har ungli alag track.
const touches = new Map();
stage.addEventListener("touchstart", (e) => {
    if (e.target.closest(".overlay")) return; // lobby pe scroll / tap normal chale
    for (const t of e.changedTouches) {
        const idx = zoneOf(t.clientX, t.clientY);
        if (idx >= 0) touches.set(t.identifier, { x: t.clientX, y: t.clientY, idx });
    }
}, { passive: true });

stage.addEventListener("touchmove", (e) => {
    let used = false;
    for (const t of e.changedTouches) {
        const s = touches.get(t.identifier);
        if (!s) continue;
        used = true;
        const dx = t.clientX - s.x, dy = t.clientY - s.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) continue;
        if (Math.abs(dx) > Math.abs(dy)) input(dx > 0 ? DIRS.right : DIRS.left, s.idx);
        else input(dy > 0 ? DIRS.down : DIRS.up, s.idx);
        s.x = t.clientX; // ek hi touch mein multiple swipes
        s.y = t.clientY;
    }
    if (used) e.preventDefault();
}, { passive: false });

const endTouch = (e) => { for (const t of e.changedTouches) touches.delete(t.identifier); };
stage.addEventListener("touchend", endTouch);
stage.addEventListener("touchcancel", endTouch);

// Overlay ka main button / Enter: resume, play, ya (online host) agla round
function primaryAction() {
    if (state === "pause") return togglePause();
    if (net.role === "host") {
        if (state === "over") Net.startRound();
        return;
    }
    if (net.role === "client" || net.panel) return;
    tryStart();
}

ui.ovBtn.addEventListener("click", primaryAction);
ui.ovBtn2.addEventListener("click", () => (net.role ? Net.exit(true) : goMenu()));
// Online mein pause nahi hota, isliye button "game chhodo" poochta hai
function askLeave() {
    if (state === "play" && !window.confirm("Online game chhod ke bahar jaana hai?")) return;
    Net.exit(true);
}

$("pauseBtn").addEventListener("click", () => {
    if (net.role) askLeave();
    else if (state === "play" || state === "pause") togglePause();
});
$("muteBtn").addEventListener("click", toggleMute);
ui.powerBtns.forEach((b) => b.addEventListener("click", () => usePower(b.dataset.power)));

document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === "play") togglePause();
});
window.addEventListener("resize", () => fitCanvas());

/* =========================================================
   Lobby: mode (Solo / 2P / 3P / 4P), naam aur snake color
   ========================================================= */
function renderLobby() {
    ui.modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(
        b.dataset.count === "online" ? net.panel : !net.panel && Number(b.dataset.count) === setup.count)));
    // Online mein is device pe sirf apna (P1) naam/color
    const active = setup.players.slice(0, net.panel ? 1 : setup.count);
    ui.lobbyPlayers.innerHTML = active.map((cfg, i) => {
        const c = colorById(cfg.color);
        const takenBy = new Set(active.filter((_, j) => j !== i).map((o) => o.color));
        const swatches = COLORS.map((col) => {
            const on = col.id === cfg.color;
            const taken = takenBy.has(col.id);
            return `<button type="button" class="sw${on ? " on" : ""}" style="--sc:${hsl(col, col.l + 6)}"
                data-player="${i}" data-color="${col.id}" aria-label="${col.name}" aria-pressed="${on}"
                ${taken ? "disabled title=\"Dusre player ne le liya\"" : `title="${col.name}"`}></button>`;
        }).join("");
        return `<div class="lp" style="--pc:${hsl(c, c.l + 6)}">
            <div class="lp-top">
                <span class="lp-dot"></span>
                <input class="lp-name" data-player="${i}" maxlength="10" value="${escapeHTML(cfg.name)}" aria-label="Player ${i + 1} ka naam" spellcheck="false" autocomplete="off">
                ${active.length > 1 && !isTouch ? `<kbd class="lp-keys">${CONTROLS[i].label}</kbd>` : ""}
            </div>
            <div class="swatches">${swatches}</div>
        </div>`;
    }).join("");
}

function applySetup() {
    saveSetup();
    renderLobby();
    if (state === "start") {
        resetGame();    // peeche board pe preview: kitne snakes, kaunse color
        setOverlayText("start");
    }
}

ui.modeBtns.forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.count === "online") {
        if (!net.panel) Net.open();
        return;
    }
    const wasOnline = net.panel;
    if (wasOnline) Net.exit(false);
    const n = Number(b.dataset.count);
    if (n === setup.count && !wasOnline) return;
    setup.count = n;
    wins = [0, 0, 0, 0];
    ensureAudio();
    tone(500 + n * 80, 0.07, { type: "triangle", vol: 0.05 });
    applySetup();
}));

ui.lobbyPlayers.addEventListener("click", (e) => {
    const sw = e.target.closest(".sw");
    if (!sw || sw.disabled) return;
    setup.players[Number(sw.dataset.player)].color = sw.dataset.color;
    ensureAudio();
    tone(660, 0.06, { type: "triangle", vol: 0.05 });
    applySetup();
});

ui.lobbyPlayers.addEventListener("input", (e) => {
    const inp = e.target.closest(".lp-name");
    if (!inp) return;
    const i = Number(inp.dataset.player);
    setup.players[i].name = inp.value.trim().slice(0, 10) || `P${i + 1}`;
    if (players[i]) players[i].name = setup.players[i].name;
    saveSetup();
    renderScoreboard();
    updateHUD();
});

/* =========================================================
   UI helpers (HTML/SVG side)
   ========================================================= */
// Multiplayer HUD: har player ki chip (color, naam, score, revives)
function renderScoreboard() {
    if (!mp) { ui.board.innerHTML = ""; return; }
    ui.board.innerHTML = players.map((p) => `
        <div class="chip${net.role && p.i === net.me ? " me" : ""}" data-i="${p.i}" style="--pc:${hsl(p.color, p.color.l + 6)}">
            <i></i><span class="cn">${escapeHTML(p.name)}</span><b>00</b>
            <em title="Revives"><svg><use href="#i-heart" /></svg><span>0</span></em>
        </div>`).join("");
}

function updateHUD(bumped) {
    if (mp) {
        for (const p of players) {
            const chip = ui.board.querySelector(`.chip[data-i="${p.i}"]`);
            if (!chip) continue;
            const b = chip.querySelector("b");
            b.textContent = String(p.score).padStart(2, "0");
            chip.querySelector("em span").textContent = p.powers.revive;
            chip.classList.toggle("has-revive", p.powers.revive > 0);
            chip.classList.toggle("out", !p.alive);
            if (bumped === p) {
                b.classList.remove("bump");
                void b.offsetWidth;
                b.classList.add("bump");
            }
        }
        return;
    }
    const p = players[0];
    ui.score.textContent = String(p.score).padStart(2, "0");
    ui.best.textContent = String(best).padStart(2, "0");
    if (bumped) {
        ui.score.classList.remove("bump");
        void ui.score.offsetWidth;
        ui.score.classList.add("bump");
    }
    ui.powerBtns.forEach((b) => {
        const pw = b.dataset.power;
        const n = p.powers[pw] || 0;
        b.querySelector(".count").textContent = n;
        b.classList.toggle("empty", n === 0);
        const active = (pw === "slow" && p.slowUntil > 0) || (pw === "shrink" && p.shrinkMoves > 0);
        b.classList.toggle("active", active);
    });
}

function setOverlayText(kind) {
    if (kind !== "start") return;
    ui.ovText.textContent = mp
        ? "Sab ek hi board pe! Kisi ki body se takraye to out. Jo aakhir tak bacha, wo jeeta. Har 10 points pe ek Revive."
        : "Apples khao, lambe bano. Har 10 points pe ek power unlock hoti hai. Golden apple = 3 points!";
    ui.ovStats.innerHTML = !mp && best ? `<div><span>Best</span><b>${best}</b></div>` : "";
    ui.keysDesk.textContent = mp
        ? "Har player apne keys se · Enter start · Space pause · M sound"
        : "Arrows / WASD · Space pause · 1 3 4 powers · M sound";
    ui.keysTouch.textContent = mp
        ? "Board pe apne naam wale hisse mein swipe karo"
        : "Board pe swipe karo · Power use karne ke liye icon tap karo";
}

function showOverlay(kind, newBest) {
    ui.overlay.dataset.kind = kind;
    ui.overlay.classList.remove("hidden");
    ui.ovTitle.style.color = "";
    ui.lobby.hidden = kind !== "start";
    ui.ovBtn.hidden = false;
    ui.ovBtn2.hidden = kind === "start";
    if (kind === "start") {
        renderLobby();
        ui.ovTitle.textContent = "Snake";
        setOverlayText("start");
        ui.ovBtn.textContent = "Play";
    } else if (kind === "pause") {
        ui.ovTitle.textContent = "Paused";
        ui.ovText.textContent = "Saans le lo. Ready ho to continue karo.";
        ui.ovStats.innerHTML = "";
        ui.ovBtn.textContent = "Resume";
        ui.ovBtn2.textContent = net.role ? "Leave" : "Menu";
    } else if (mp) {
        const w = result && result.winner;
        ui.ovTitle.textContent = w ? `${w.name} jeeta! 🏆` : "Draw!";
        if (w) ui.ovTitle.style.color = hsl(w.color, Math.max(60, w.color.l + 15));
        ui.ovText.textContent = net.role === "client"
            ? "Host agla round shuru karega..."
            : w ? "Ek round aur?" : "Sab ek saath out! Ek round aur?";
        ui.ovStats.innerHTML = [...players]
            .sort((a, b) => wins[b.i] - wins[a.i] || b.score - a.score)
            .map((p) => `<div class="ps" style="--pc:${hsl(p.color, p.color.l + 6)}">
                <span>${escapeHTML(p.name)}</span><b>${p.score}</b><small>${wins[p.i]} win${wins[p.i] === 1 ? "" : "s"}</small></div>`)
            .join("");
        ui.ovBtn.textContent = "Play again";
        ui.ovBtn.hidden = net.role === "client"; // agla round sirf host shuru karta hai
        ui.ovBtn2.textContent = net.role ? "Leave" : "Menu";
    } else {
        const p = players[0];
        ui.ovTitle.textContent = "Game Over";
        ui.ovText.textContent = newBest ? "Naya high score! 🎉" : "Ek baar aur?";
        ui.ovStats.innerHTML = `<div><span>Score</span><b>${p.score}</b></div><div><span>Best</span><b>${best}</b></div>`;
        ui.ovBtn.textContent = "Play again";
        ui.ovBtn2.textContent = "Menu";
    }
    if (!isTouch) setTimeout(() => ui.ovBtn.focus({ preventScroll: true }), 50);
}

function hideOverlay() {
    ui.overlay.classList.add("hidden");
    ui.ovBtn.blur();
}

function showHint(text) {
    ui.hint.textContent = text;
    ui.hint.classList.remove("hidden");
}
function hideHint() {
    ui.hint.classList.add("hidden");
}

/* =========================================================
   Effects: particles + floating text
   ========================================================= */
function burst(x, y, colors, count, power = 160) {
    const scale = CELL / 30;
    for (let i = 0; i < count; i++) {
        const a = Math.random() * TAU;
        const sp = power * rand(0.3, 1.2) * scale;
        const life = rand(0.4, 0.9);
        particles.push({
            x, y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 40 * scale,
            life, max: life,
            color: pick(colors),
            size: rand(1.5, 4) * scale,
        });
    }
}

function floatText(x, y, text, color, size = 1, life = 0.9) {
    floaters.push({ x, y, text, color, size, life, max: life });
}

/* =========================================================
   Main loop
   ========================================================= */
function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;

    let t = 1;
    if (state === "play" && net.role === "client") {
        t = clamp((now - lastTick) / net.step, 0, 1);
    } else if (state === "play") {
        const step = 1000 / speed();
        if (now - lastTick >= step) {
            // lag aaye to catch-up ki jagah reset (warna snake teleport karega)
            lastTick = now - lastTick < step * 2 ? lastTick + step : now;
            tick(now);
        }
        t = clamp((now - lastTick) / (1000 / speed()), 0, 1);
    } else if (state === "pause") {
        t = clamp(pausedProgress / (1000 / speed()), 0, 1);
    }

    update(dt);
    draw(t, now);
}

function update(dt) {
    for (const p of particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 260 * (CELL / 30) * dt; // gravity
        p.vx *= 0.97;
        p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);

    for (const f of floaters) {
        f.y -= 34 * dt * (CELL / 30);
        f.life -= dt;
    }
    floaters = floaters.filter((f) => f.life > 0);

    shake *= Math.exp(-dt * 9);
    flash = Math.max(0, flash - dt * 1.8);

    if (state === "play" && golden && net.role !== "client") {
        golden.ttl -= dt;
        if (golden.ttl <= 0) {
            fx({ k: "gx", x: golden.x, y: golden.y });
            golden = null;
        }
    }
}

/* =========================================================
   Drawing
   ========================================================= */
function draw(t, now) {
    const W = COLS * CELL, H = ROWS * CELL;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (shake > 0.2) ctx.translate(rand(-shake, shake) / 2, rand(-shake, shake) / 2);

    ctx.drawImage(bgCanvas, 0, 0, W, H);
    if (mp && isTouch && !net.role) drawZones();
    for (const f of foods) drawApple(f, now, false);
    if (golden) drawApple(golden, now, true);
    // pehle mare hue (neeche), phir zinda snakes
    for (const p of players) if (!p.alive) drawSnake(p, t, now);
    for (const p of players) if (p.alive) drawSnake(p, t, now);
    drawParticles();
    drawFloaters();

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (!mp && players[0] && players[0].slowUntil > 0) {
        const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
        g.addColorStop(0, "rgba(56,189,248,0)");
        g.addColorStop(1, "rgba(56,189,248,0.22)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
    }
    if (flash > 0) {
        ctx.fillStyle = `rgba(239,68,68,${flash * 0.35})`;
        ctx.fillRect(0, 0, W, H);
    }
}

// Touch multiplayer: board pe halki lines aur har zone mein player ka naam
function drawZones() {
    const zones = zoneRects();
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.setLineDash([CELL * 0.4, CELL * 0.4]);
    ctx.beginPath();
    for (const [x, y, w, h] of zones) ctx.rect(x, y, w, h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `800 ${Math.round(CELL * 0.75)}px ui-rounded, system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    zones.forEach(([x, y], i) => {
        const p = players[i];
        if (!p) return;
        ctx.fillStyle = hsl(p.color, p.color.l + 10, p.alive ? 0.35 : 0.12);
        ctx.fillText(p.name, x + CELL * 0.4, y + CELL * 0.3);
    });
    ctx.restore();
}

function ellipse(x, y, rx, ry, rot = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
}

const easeOutBack = (x) => 1 + 2.7 * Math.pow(x - 1, 3) + 1.7 * Math.pow(x - 1, 2);

function drawApple(f, now, gold) {
    const age = (now - f.born) / 1000;
    const pop = easeOutBack(Math.min(1, age * 3.5));
    const s = pop * (1 + 0.07 * Math.sin(now / 180));
    const x = px(f.x), y = px(f.y);
    const r = CELL * 0.3 * s;
    if (r <= 0) return;

    // glow
    const glow = ctx.createRadialGradient(x, y, 0, x, y, CELL * 0.95);
    glow.addColorStop(0, gold ? "rgba(253,224,71,0.5)" : "rgba(248,113,113,0.32)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(x - CELL, y - CELL, CELL * 2, CELL * 2);

    // zameen pe shadow
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ellipse(x + r * 0.1, y + r * 1.0, r * 0.85, r * 0.28);
    ctx.fill();

    // apple body (2 circles = apple shape)
    const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r * 1.2);
    if (gold) {
        g.addColorStop(0, "#fff7c2");
        g.addColorStop(0.45, "#facc15");
        g.addColorStop(1, "#a16207");
    } else {
        g.addColorStop(0, "#fca5a5");
        g.addColorStop(0.45, "#ef4444");
        g.addColorStop(1, "#7f1d1d");
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x - r * 0.28, y, r * 0.8, 0, TAU);
    ctx.arc(x + r * 0.28, y, r * 0.8, 0, TAU);
    ctx.fill();

    // stem + leaf
    ctx.strokeStyle = "#5b3a1a";
    ctx.lineWidth = Math.max(1.5, r * 0.16);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, y - r * 0.55);
    ctx.quadraticCurveTo(x + r * 0.05, y - r * 1.0, x + r * 0.25, y - r * 1.15);
    ctx.stroke();
    ctx.fillStyle = "#4ade80";
    ellipse(x + r * 0.5, y - r * 0.9, r * 0.36, r * 0.16, -0.5);
    ctx.fill();

    // shine
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ellipse(x - r * 0.4, y - r * 0.3, r * 0.15, r * 0.26, -0.5);
    ctx.fill();

    if (gold) {
        // kitna time bacha hai — ring
        const left = clamp(f.ttl / GOLDEN_TTL, 0, 1);
        ctx.strokeStyle = left < 0.3 && Math.sin(now / 60) > 0 ? "rgba(248,113,113,0.9)" : "rgba(253,224,71,0.85)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, CELL * 0.55, -Math.PI / 2, -Math.PI / 2 + TAU * left);
        ctx.stroke();
        // sparkles
        for (let i = 0; i < 3; i++) {
            const a = now / 500 + (i * TAU) / 3;
            const sx = x + Math.cos(a) * CELL * 0.48, sy = y + Math.sin(a) * CELL * 0.48;
            const sz = CELL * 0.06 * (1 + 0.5 * Math.sin(now / 120 + i));
            ctx.fillStyle = "#fffbe6";
            ctx.beginPath();
            ctx.moveTo(sx, sy - sz * 2);
            ctx.lineTo(sx + sz * 0.5, sy);
            ctx.lineTo(sx, sy + sz * 2);
            ctx.lineTo(sx - sz * 0.5, sy);
            ctx.closePath();
            ctx.fill();
        }
    }
}

/* ---------- Snake ---------- */

// Snake ki "spine": interpolated head -> body cells -> interpolated tail
function spine(p, t) {
    const { snake, prev } = p;
    const n = snake.length;
    const h0 = prev[0] || snake[0];
    const tp = prev[n - 1] || snake[n - 1];
    const P = [{ x: lerp(h0.x, snake[0].x, t), y: lerp(h0.y, snake[0].y, t) }];
    for (let i = 1; i < n; i++) P.push(snake[i]);
    P.push({ x: lerp(tp.x, snake[n - 1].x, t), y: lerp(tp.y, snake[n - 1].y, t) });
    return P.map((q) => ({ x: px(q.x), y: px(q.y) }));
}

// Spine ke along har `step` pixels pe ek point (d = head se distance)
function sampleSpine(P, step) {
    const out = [{ x: P[0].x, y: P[0].y, d: 0 }];
    let d = 0, carry = 0;
    for (let i = 0; i < P.length - 1; i++) {
        const a = P[i], b = P[i + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 1e-6) continue;
        let pos = step - carry;
        while (pos <= len) {
            out.push({ x: a.x + ((b.x - a.x) * pos) / len, y: a.y + ((b.y - a.y) * pos) / len, d: d + pos });
            pos += step;
        }
        carry = len - (pos - step);
        d += len;
    }
    const last = P[P.length - 1];
    if (d - out[out.length - 1].d > 0.5) out.push({ x: last.x, y: last.y, d });
    return { pts: out, total: d };
}

function drawSnake(p, t, now) {
    if (!p.snake.length) return;
    const dead = !p.alive;
    let alpha = 1;
    if (dead && mp) {
        alpha = 1 - (now - p.diedAt) / FADE_MS;
        if (alpha <= 0) return;
    }
    if (p.frozen) t = 1;

    const { pts, total } = sampleSpine(spine(p, t), CELL * 0.2);
    const c = dead ? { h: p.color.h, s: 8, l: p.color.l } : p.color;
    const dark = Math.max(8, c.l - 27);
    const R = CELL * 0.42;
    const len = Math.max(total, CELL);

    // har point ka radius: tail patli, aur khaaye hue apple ka "bulge" body mein travel karta hai
    for (const q of pts) {
        const k = q.d / len;
        q.f = q.d / CELL;
        q.r = R * (1 - 0.55 * Math.pow(k, 1.8));
        for (const b of p.bulges) q.r *= 1 + 0.42 * Math.exp(-((q.f - (b + t)) ** 2) / 0.3);
    }

    const unionPath = (dx, dy, extra) => {
        ctx.beginPath();
        for (const q of pts) {
            const r = q.r + extra;
            ctx.moveTo(q.x + dx + r, q.y + dy);
            ctx.arc(q.x + dx, q.y + dy, r, 0, TAU);
        }
    };

    ctx.save();
    ctx.globalAlpha = alpha;

    // 1) shadow
    unionPath(CELL * 0.08, CELL * 0.16, 0);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fill();

    // 2) outline (revive/rewind ke baad cyan glow)
    ctx.save();
    if (p.frozen && state === "play") {
        ctx.shadowColor = "rgba(103,232,249,0.95)";
        ctx.shadowBlur = 12 + 6 * Math.sin(now / 150);
    }
    unionPath(0, 0, 1.6);
    ctx.fillStyle = hsl(c, dark);
    ctx.fill();
    ctx.restore();

    // 3) body — tail se head ki taraf, stripes ke saath
    for (let i = pts.length - 1; i >= 0; i--) {
        const q = pts[i];
        ctx.fillStyle = hsl(c, c.l + 7 * Math.cos(q.f * Math.PI));
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r, 0, TAU);
        ctx.fill();
    }

    // 4) scale pattern (peeth pe chhote dark spots)
    ctx.fillStyle = hsl(c, Math.max(8, c.l - 22), 0.35);
    for (let i = 3; i < pts.length; i += 3) {
        const q = pts[i];
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r * 0.28, 0, TAU);
        ctx.fill();
    }

    // 5) glossy highlight
    ctx.beginPath();
    for (const q of pts) {
        const x = q.x - q.r * 0.22, y = q.y - q.r * 0.3, r = q.r * 0.42;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
    }
    ctx.fillStyle = "rgba(255,255,255,0.13)";
    ctx.fill();

    drawHead(p, pts, R, c, dark, dead, now);
    ctx.restore();
}

function drawHead(p, pts, R, c, dark, dead, now) {
    const hp = pts[0];
    const ref = pts[Math.min(3, pts.length - 1)];
    const a = Math.hypot(hp.x - ref.x, hp.y - ref.y) > 1
        ? Math.atan2(hp.y - ref.y, hp.x - ref.x) // corners pe head smoothly ghoomta hai
        : Math.atan2(p.dir.y, p.dir.x);
    const hr = R * 1.08;

    ctx.save();
    ctx.translate(hp.x, hp.y);
    ctx.rotate(a);

    // tongue flick (head ke neeche draw, taaki muh se nikalti dikhe). Har snake ka apna timing.
    const phase = ((now + p.i * 700) % 2300) / 280;
    if (!dead && phase < 1) {
        const e = Math.sin(phase * Math.PI);
        const L = hr * 0.8 + CELL * 0.42 * e;
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = Math.max(1.5, CELL * 0.055);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(hr * 0.7, 0);
        ctx.lineTo(L, 0);
        ctx.lineTo(L + CELL * 0.12 * e, -CELL * 0.09 * e);
        ctx.moveTo(L, 0);
        ctx.lineTo(L + CELL * 0.12 * e, CELL * 0.09 * e);
        ctx.stroke();
    }

    // head shape
    const g = ctx.createRadialGradient(hr * 0.1, -hr * 0.35, hr * 0.1, hr * 0.1, 0, hr * 1.25);
    g.addColorStop(0, hsl(c, Math.min(80, c.l + 20)));
    g.addColorStop(0.6, hsl(c, c.l + 2));
    g.addColorStop(1, hsl(c, Math.max(10, c.l - 12)));
    ellipse(hr * 0.15, 0, hr * 1.05, hr * 0.9);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = hsl(c, dark);
    ctx.stroke();

    // nostrils
    ctx.fillStyle = hsl(c, dark);
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(hr * 0.95, s * hr * 0.18, hr * 0.06, 0, TAU);
        ctx.fill();
    }

    // eyes — pupils sabse paas wale apple ki taraf dekhti hain
    const ex = hr * 0.3, ey = hr * 0.48, er = hr * 0.3;
    let lx = 0, ly = 0;
    const h = p.snake[0];
    const targets = golden ? [golden, ...foods] : foods;
    let target = null, bestD = Infinity;
    for (const f of targets) {
        const dd = Math.abs(f.x - h.x) + Math.abs(f.y - h.y);
        if (dd < bestD) { bestD = dd; target = f; }
    }
    if (target && !dead) {
        const vx = px(target.x) - hp.x, vy = px(target.y) - hp.y;
        const cos = Math.cos(a), sin = Math.sin(a);
        lx = vx * cos + vy * sin;
        ly = -vx * sin + vy * cos;
        const m = Math.hypot(lx, ly) || 1;
        lx = (lx / m) * er * 0.35;
        ly = (ly / m) * er * 0.35;
    }
    const blink = !dead && (now + p.i * 1300) % 3800 < 120;

    for (const s of [-1, 1]) {
        const x = ex, y = s * ey;
        if (dead) {
            ctx.strokeStyle = "#0f172a";
            ctx.lineWidth = Math.max(1.5, er * 0.35);
            ctx.lineCap = "round";
            const k = er * 0.6;
            ctx.beginPath();
            ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k);
            ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k);
            ctx.stroke();
        } else if (blink) {
            ctx.strokeStyle = "#0f172a";
            ctx.lineWidth = Math.max(1.5, er * 0.3);
            ctx.beginPath();
            ctx.moveTo(x, y - er * 0.8);
            ctx.lineTo(x, y + er * 0.8);
            ctx.stroke();
        } else {
            ctx.fillStyle = "#fff";
            ctx.beginPath();
            ctx.arc(x, y, er, 0, TAU);
            ctx.fill();
            ctx.fillStyle = "#0f172a";
            ellipse(x + lx, y + ly, er * 0.32, er * 0.68); // snake jaisi vertical slit pupil
            ctx.fill();
            ctx.fillStyle = "rgba(255,255,255,0.85)";
            ctx.beginPath();
            ctx.arc(x + lx - er * 0.25, y + ly - er * 0.25, er * 0.16, 0, TAU);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawParticles() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of particles) {
        const a = p.life / p.max;
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, TAU);
        ctx.fill();
    }
    ctx.restore();
}

function drawFloaters() {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const f of floaters) {
        const k = f.life / f.max;
        const pop = k > 0.85 ? 1 + (k - 0.85) * 3 : 1;
        const size = Math.round(Math.max(CELL, 22) * 0.6 * f.size * pop);
        ctx.globalAlpha = Math.min(1, k * 2.5);
        ctx.font = `800 ${size}px ui-rounded, system-ui, -apple-system, "Segoe UI", sans-serif`;
        ctx.lineWidth = Math.max(3, size * 0.18);
        ctx.strokeStyle = "rgba(0,0,0,0.6)";
        ctx.strokeText(f.text, f.x, f.y);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
}

/* =========================================================
   Boot
   ========================================================= */
ui.muteUse.setAttribute("href", muted ? "#i-mute" : "#i-sound");
resetGame();
showOverlay("start");
requestAnimationFrame(frame);
