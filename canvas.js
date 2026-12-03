"use strict";

/* =========================================================
   Snake — Canvas version
   - Logic "ticks" mein chalta hai (grid pe ek step), lekin drawing
     har frame (60fps) hoti hai aur do ticks ke beech interpolate hoti hai.
     Isi wajah se snake jump karne ki jagah smooth glide karta hai.
   - Coordinates: { x: column, y: row }
   ========================================================= */

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $("game");
const ctx = canvas.getContext("2d");
const stage = $("stage");
const ui = {
    score: $("score"),
    best: $("best"),
    overlay: $("overlay"),
    ovTitle: $("ovTitle"),
    ovText: $("ovText"),
    ovStats: $("ovStats"),
    ovBtn: $("ovBtn"),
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

// ---------- Grid / size ----------
let COLS = 20, ROWS = 14, CELL = 30, DPR = 1;
const bgCanvas = document.createElement("canvas"); // background ek baar banake cache

// ---------- Game state ----------
let state = "start"; // start | play | pause | over
let snake = [], prevSnake = [];
let dir = DIRS.right, queue = [];
let frozen = false;          // revive/rewind ke baad: player direction choose kare tab tak ruka rahe
let food = null, golden = null;
let pendingGrow = 0, bulges = [];
let score = 0, best = loadNum("snake.best");
let history = [];
let powers = {};
let slowUntil = -1;          // slow-mo is score tak chalega
let shrinkMoves = 0, shrinkRestore = 0;
let particles = [], floaters = [];
let shake = 0, flash = 0, deadAt = 0;
let lastTick = 0, lastFrame = performance.now(), pausedProgress = 0;
let muted = loadNum("snake.muted") === 1;

// ---------- Small helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const same = (a, b) => a.x === b.x && a.y === b.y;
const clone = (arr) => arr.map((s) => ({ x: s.x, y: s.y }));
const px = (cell) => (cell + 0.5) * CELL; // cell index -> pixel center
const isOpposite = (a, b) => a.x === -b.x && a.y === -b.y;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const hash = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

function loadNum(key) {
    try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}
function saveNum(key, v) {
    try { localStorage.setItem(key, String(v)); } catch { /* private mode etc. */ }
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
    nope: () => tone(140, 0.12, { type: "square", vol: 0.04 }),
};
const sfx = (name) => SFX[name] && SFX[name]();
function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* ignore */ }
}

/* =========================================================
   Layout: grid size + canvas size (devicePixelRatio ke saath sharp)
   ========================================================= */
function stageSize() {
    const r = stage.getBoundingClientRect();
    return { w: Math.max(200, r.width), h: Math.max(200, r.height) };
}

function computeGrid() {
    const { w, h } = stageSize();
    const target = w < 600 ? 24 : 30;
    COLS = clamp(Math.floor(w / target), 12, 32);
    ROWS = clamp(Math.floor(h / target), 10, 22);
    fitCanvas();
}

function fitCanvas() {
    const { w, h } = stageSize();
    CELL = Math.max(12, Math.floor(Math.min(w / COLS, h / ROWS)));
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
function resetGame() {
    computeGrid();
    const cx = Math.floor(COLS / 3), cy = Math.floor(ROWS / 2);
    snake = [0, 1, 2, 3].map((i) => ({ x: cx - i, y: cy }));
    prevSnake = clone(snake);
    dir = DIRS.right;
    queue = [];
    frozen = false;
    pendingGrow = 0;
    bulges = [];
    score = 0;
    history = [];
    powers = { rewind: 0, revive: 0, slow: 0, shrink: 0 };
    slowUntil = -1;
    shrinkMoves = 0;
    golden = null;
    food = null;
    particles = [];
    floaters = [];
    shake = 0;
    flash = 0;
    food = spawnAt();
    hideHint();
    updateHUD();
}

// Random khaali cell: snake pe nahi, food pe nahi, head ke bilkul paas nahi
function freeCell() {
    const taken = new Set(snake.map((s) => s.x + "," + s.y));
    if (food) taken.add(food.x + "," + food.y);
    if (golden) taken.add(golden.x + "," + golden.y);
    const h = snake[0];
    const cells = [];
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            if (!taken.has(x + "," + y) && Math.abs(x - h.x) + Math.abs(y - h.y) > 2) cells.push({ x, y });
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

// Speed = ticks per second
function speed() {
    const base = Math.min(6.5 + score * 0.12, 15);
    return slowUntil > 0 ? base * 0.55 : base;
}

/* =========================================================
   Tick: grid pe ek step (pure logic, koi drawing nahi)
   ========================================================= */
function tick(now) {
    prevSnake = clone(snake);
    if (frozen) return;
    if (queue.length) dir = queue.shift();

    const head = snake[0];
    const next = { x: head.x + dir.x, y: head.y + dir.y };
    const eatFood = food && same(next, food);
    const eatGold = golden && same(next, golden);
    const grows = eatFood || eatGold || pendingGrow > 0;

    // Agar tail aage badhegi to uski current cell khaali ho jayegi, isliye usse collision nahi
    const body = grows ? snake : snake.slice(0, -1);
    const hitWall = next.x < 0 || next.y < 0 || next.x >= COLS || next.y >= ROWS;
    if (hitWall || body.some((s) => same(s, next))) return crash(now);

    history.push({ snake: clone(snake), dir });
    if (history.length > 40) history.shift();

    snake.unshift(next);
    if (!grows) snake.pop();
    else if (!eatFood && !eatGold) pendingGrow--;

    bulges = bulges.map((b) => b + 1).filter((b) => b < snake.length);

    if (eatFood) {
        eat(food, 1);
        food = spawnAt();
    }
    if (eatGold) {
        const g = golden;
        golden = null;
        eat(g, 3);
    }

    if (shrinkMoves > 0 && --shrinkMoves === 0) {
        pendingGrow += Math.max(0, shrinkRestore - snake.length);
        floatText(px(snake[0].x), px(snake[0].y) - CELL, "Size back!", POWER_COLOR.shrink);
        updateHUD();
    }
    if (slowUntil > 0 && score >= slowUntil) {
        slowUntil = -1;
        floatText(px(snake[0].x), px(snake[0].y) - CELL, "Speed back!", POWER_COLOR.slow);
        updateHUD();
    }
}

function eat(f, points) {
    const before = score;
    score += points;
    const x = px(f.x), y = px(f.y);
    const gold = points > 1;
    burst(x, y, gold ? ["#fde047", "#facc15", "#fff7c2", "#fb923c"] : ["#f87171", "#ef4444", "#fecaca", "#4ade80"], gold ? 36 : 18);
    floatText(x, y - CELL * 0.4, "+" + points, gold ? "#fde047" : "#ffffff", gold ? 1.3 : 1);
    bulges.push(0);
    shake = Math.max(shake, gold ? 6 : 2.5);
    sfx(gold ? "golden" : "eat");
    buzz(gold ? [20, 40, 20] : 15);

    // Kabhi kabhi golden apple: 3 points, thodi der ke liye hi
    if (!gold && !golden && Math.random() < 0.18) {
        golden = spawnAt();
        if (golden) golden.ttl = GOLDEN_TTL;
    }

    grantPowers(before, score);
    updateHUD(true);
}

// Har 10 points pe power: 10 rewind, 20 revive, 30 slow, 40 shrink, 50 rewind...
function grantPowers(from, to) {
    for (let m = Math.floor(from / 10) + 1; m <= Math.floor(to / 10); m++) {
        const p = POWERS[(m - 1) % POWERS.length];
        powers[p]++;
        floatText((COLS * CELL) / 2, (ROWS * CELL) / 2, `${POWER_LABEL[p]} unlocked!`, POWER_COLOR[p], 1.6, 1.6);
        sfx("power");
        const btn = ui.powerBtns.find((b) => b.dataset.power === p);
        if (btn) {
            btn.classList.remove("gain");
            void btn.offsetWidth; // animation restart trick
            btn.classList.add("gain");
        }
    }
}

function crash(now) {
    const h = snake[0];
    if (powers.revive > 0) {
        // Revive: wahin ruk jao, player nayi direction choose kare
        powers.revive--;
        frozen = true;
        queue = [];
        shake = 6;
        burst(px(h.x), px(h.y), ["#67e8f9", "#a5f3fc", "#ffffff"], 30, 200);
        floatText(px(h.x), px(h.y) - CELL, "REVIVED!", "#67e8f9", 1.3);
        sfx("revive");
        buzz([30, 30, 30]);
        showHint("Revived! Nayi direction chuno");
        updateHUD();
        return;
    }
    state = "over";
    deadAt = now;
    shake = 14;
    flash = 1;
    burst(px(h.x), px(h.y), ["#f87171", "#ef4444", "#fca5a5", "#ffffff"], 40, 260);
    sfx("die");
    buzz(200);
    const newBest = score > best;
    if (newBest) {
        best = score;
        saveNum("snake.best", best);
    }
    updateHUD();
    setTimeout(() => { if (state === "over") showOverlay("over", newBest); }, 750);
}

/* =========================================================
   Power-ups
   ========================================================= */
function usePower(name) {
    if (state !== "play") return;
    if (name === "revive") {
        const h = snake[0];
        floatText(px(h.x), px(h.y) - CELL, powers.revive ? "Crash pe auto use hoga" : "20 points pe milega", POWER_COLOR.revive, 0.8);
        return;
    }
    if (!powers[name]) return sfx("nope");

    const h = snake[0];
    if (name === "rewind") {
        if (history.length < 4) return sfx("nope");
        burst(px(h.x), px(h.y), ["#c4b5fd", "#a78bfa", "#ffffff"], 24);
        const st = history[history.length - 4];
        history.length -= 4;
        snake = clone(st.snake);
        prevSnake = clone(snake);
        dir = st.dir;
        queue = [];
        bulges = [];
        frozen = true;
        showHint("Rewind! Direction chuno");
        sfx("rewind");
    } else if (name === "slow") {
        slowUntil = (slowUntil > 0 ? slowUntil : score) + 10;
        sfx("slow");
    } else if (name === "shrink") {
        if (shrinkMoves > 0 || snake.length <= 4) return sfx("nope");
        shrinkRestore = snake.length + pendingGrow;
        pendingGrow = 0;
        snake.slice(3).forEach((s, i) => {
            if (i % 2 === 0) burst(px(s.x), px(s.y), ["#facc15", "#4ade80"], 4, 90);
        });
        snake = snake.slice(0, 3);
        prevSnake = prevSnake.slice(0, 3);
        bulges = bulges.filter((b) => b < 3);
        shrinkMoves = 5;
        sfx("shrink");
    }
    powers[name]--;
    const hh = snake[0];
    floatText(px(hh.x), px(hh.y) - CELL, POWER_LABEL[name] + "!", POWER_COLOR[name], 1.2);
    buzz(25);
    updateHUD();
}

/* =========================================================
   Input: keyboard, swipe, buttons
   ========================================================= */
function input(d) {
    ensureAudio();
    if (state === "start" || state === "over") {
        if (!tryStart()) return;
        if (!isOpposite(d, dir)) dir = d;
        return;
    }
    if (state === "pause") togglePause();

    if (frozen) {
        // Gardan (neck) ki taraf mat jaane do, baaki koi bhi direction chalegi
        const n = snake[1];
        if (n && snake[0].x + d.x === n.x && snake[0].y + d.y === n.y) return;
        dir = d;
        queue = [];
        frozen = false;
        hideHint();
        lastTick = performance.now() - 1000 / speed(); // turant chalna shuru
        return;
    }

    // Input queue: jaldi-jaldi do keys dabao to dono turn honge, aur ulta mud ke khud ko nahi kaatega
    const last = queue.length ? queue[queue.length - 1] : dir;
    if (same(d, last) || isOpposite(d, last)) return;
    if (queue.length < 3) queue.push(d);
}

function togglePause() {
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

const KEYMAP = {
    ArrowUp: "up", w: "up", W: "up",
    ArrowDown: "down", s: "down", S: "down",
    ArrowLeft: "left", a: "left", A: "left",
    ArrowRight: "right", d: "right", D: "right",
};

window.addEventListener("keydown", (e) => {
    if (KEYMAP[e.key]) {
        e.preventDefault();
        input(DIRS[KEYMAP[e.key]]);
    } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (e.repeat) return;
        if (state === "pause" || (state === "play" && e.key === " ")) togglePause();
        else if (state === "start" || state === "over") tryStart();
    } else if (e.key === "p" || e.key === "P" || e.key === "Escape") {
        togglePause();
    } else if (/^[1-4]$/.test(e.key)) {
        usePower(POWERS[Number(e.key) - 1]);
    } else if (e.key === "m" || e.key === "M") {
        toggleMute();
    }
});

// Swipe: touchmove pe hi direction le lo (touchend ka wait nahi) — zyada responsive lagta hai
let touchStart = null;
stage.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    touchStart = { x: t.clientX, y: t.clientY };
}, { passive: true });

stage.addEventListener("touchmove", (e) => {
    if (!touchStart) return;
    e.preventDefault();
    const t = e.touches[0];
    const dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) input(dx > 0 ? DIRS.right : DIRS.left);
    else input(dy > 0 ? DIRS.down : DIRS.up);
    touchStart = { x: t.clientX, y: t.clientY }; // ek hi touch mein multiple swipes
}, { passive: false });

stage.addEventListener("touchend", () => { touchStart = null; });

ui.ovBtn.addEventListener("click", () => {
    if (state === "pause") togglePause();
    else tryStart();
});
$("pauseBtn").addEventListener("click", () => {
    if (state === "play" || state === "pause") togglePause();
});
$("muteBtn").addEventListener("click", toggleMute);
ui.powerBtns.forEach((b) => b.addEventListener("click", () => usePower(b.dataset.power)));

document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === "play") togglePause();
});
window.addEventListener("resize", () => fitCanvas());

/* =========================================================
   UI helpers (HTML/SVG side)
   ========================================================= */
function updateHUD(bump) {
    ui.score.textContent = String(score).padStart(2, "0");
    ui.best.textContent = String(best).padStart(2, "0");
    if (bump) {
        ui.score.classList.remove("bump");
        void ui.score.offsetWidth;
        ui.score.classList.add("bump");
    }
    ui.powerBtns.forEach((b) => {
        const p = b.dataset.power;
        const n = powers[p] || 0;
        b.querySelector(".count").textContent = n;
        b.classList.toggle("empty", n === 0);
        const active = (p === "slow" && slowUntil > 0) || (p === "shrink" && shrinkMoves > 0);
        b.classList.toggle("active", active);
    });
}

function showOverlay(kind, newBest) {
    ui.overlay.dataset.kind = kind;
    ui.overlay.classList.remove("hidden");
    if (kind === "start") {
        ui.ovTitle.textContent = "Snake";
        ui.ovText.textContent = "Apples khao, lambe bano. Har 10 points pe ek power unlock hoti hai. Golden apple = 3 points!";
        ui.ovStats.innerHTML = best ? `<div><span>Best</span><b>${best}</b></div>` : "";
        ui.ovBtn.textContent = "Play";
    } else if (kind === "pause") {
        ui.ovTitle.textContent = "Paused";
        ui.ovText.textContent = "Saans le lo. Ready ho to continue karo.";
        ui.ovStats.innerHTML = "";
        ui.ovBtn.textContent = "Resume";
    } else {
        ui.ovTitle.textContent = "Game Over";
        ui.ovText.textContent = newBest ? "Naya high score! 🎉" : "Ek baar aur?";
        ui.ovStats.innerHTML = `<div><span>Score</span><b>${score}</b></div><div><span>Best</span><b>${best}</b></div>`;
        ui.ovBtn.textContent = "Play again";
    }
    setTimeout(() => ui.ovBtn.focus({ preventScroll: true }), 50);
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
    if (state === "play") {
        const step = 1000 / speed();
        if (now - lastTick >= step) {
            // lag aaye to catch-up ki jagah reset (warna snake teleport karega)
            lastTick = now - lastTick < step * 2 ? lastTick + step : now;
            tick(now);
        }
        t = frozen ? 1 : clamp((now - lastTick) / (1000 / speed()), 0, 1);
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

    if (state === "play" && golden) {
        golden.ttl -= dt;
        if (golden.ttl <= 0) {
            burst(px(golden.x), px(golden.y), ["#a3a3a3", "#d4d4d4"], 10, 80);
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
    if (food) drawApple(food, now, false);
    if (golden) drawApple(golden, now, true);
    drawSnake(t, now);
    drawParticles();
    drawFloaters();

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (slowUntil > 0) {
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
function spine(t) {
    const n = snake.length;
    const h0 = prevSnake[0] || snake[0];
    const tp = prevSnake[n - 1] || snake[n - 1];
    const P = [{ x: lerp(h0.x, snake[0].x, t), y: lerp(h0.y, snake[0].y, t) }];
    for (let i = 1; i < n; i++) P.push(snake[i]);
    P.push({ x: lerp(tp.x, snake[n - 1].x, t), y: lerp(tp.y, snake[n - 1].y, t) });
    return P.map((p) => ({ x: px(p.x), y: px(p.y) }));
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

function drawSnake(t, now) {
    if (!snake.length) return;
    const { pts, total } = sampleSpine(spine(t), CELL * 0.2);
    const dead = state === "over";
    const hue = slowUntil > 0 ? 190 : 142;
    const sat = dead ? 8 : 62;
    const R = CELL * 0.42;
    const len = Math.max(total, CELL);

    // har point ka radius: tail patli, aur khaaye hue apple ka "bulge" body mein travel karta hai
    for (const p of pts) {
        const q = p.d / len;
        p.f = p.d / CELL;
        p.r = R * (1 - 0.55 * Math.pow(q, 1.8));
        for (const b of bulges) p.r *= 1 + 0.42 * Math.exp(-((p.f - (b + t)) ** 2) / 0.3);
    }

    const unionPath = (dx, dy, extra) => {
        ctx.beginPath();
        for (const p of pts) {
            const r = p.r + extra;
            ctx.moveTo(p.x + dx + r, p.y + dy);
            ctx.arc(p.x + dx, p.y + dy, r, 0, TAU);
        }
    };

    // 1) shadow
    unionPath(CELL * 0.08, CELL * 0.16, 0);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fill();

    // 2) outline (revive/rewind ke baad cyan glow)
    ctx.save();
    if (frozen && state === "play") {
        ctx.shadowColor = "rgba(103,232,249,0.95)";
        ctx.shadowBlur = 12 + 6 * Math.sin(now / 150);
    }
    unionPath(0, 0, 1.6);
    ctx.fillStyle = `hsl(${hue},${sat}%,13%)`;
    ctx.fill();
    ctx.restore();

    // 3) body — tail se head ki taraf, stripes ke saath
    for (let i = pts.length - 1; i >= 0; i--) {
        const p = pts[i];
        const l = 40 + 7 * Math.cos(p.f * Math.PI);
        ctx.fillStyle = `hsl(${hue},${sat}%,${l}%)`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, TAU);
        ctx.fill();
    }

    // 4) scale pattern (peeth pe chhote dark spots)
    ctx.fillStyle = `hsla(${hue},${sat}%,18%,0.35)`;
    for (let i = 3; i < pts.length; i += 3) {
        const p = pts[i];
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 0.28, 0, TAU);
        ctx.fill();
    }

    // 5) glossy highlight
    ctx.beginPath();
    for (const p of pts) {
        const x = p.x - p.r * 0.22, y = p.y - p.r * 0.3, r = p.r * 0.42;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
    }
    ctx.fillStyle = "rgba(255,255,255,0.13)";
    ctx.fill();

    drawHead(pts, R, hue, sat, dead, now);
}

function drawHead(pts, R, hue, sat, dead, now) {
    const hp = pts[0];
    const ref = pts[Math.min(3, pts.length - 1)];
    const a = Math.hypot(hp.x - ref.x, hp.y - ref.y) > 1
        ? Math.atan2(hp.y - ref.y, hp.x - ref.x) // corners pe head smoothly ghoomta hai
        : Math.atan2(dir.y, dir.x);
    const hr = R * 1.08;

    ctx.save();
    ctx.translate(hp.x, hp.y);
    ctx.rotate(a);

    // tongue flick (head ke neeche draw, taaki muh se nikalti dikhe)
    const phase = (now % 2300) / 280;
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
    g.addColorStop(0, `hsl(${hue},${sat}%,60%)`);
    g.addColorStop(0.6, `hsl(${hue},${sat}%,42%)`);
    g.addColorStop(1, `hsl(${hue},${sat}%,28%)`);
    ellipse(hr * 0.15, 0, hr * 1.05, hr * 0.9);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `hsl(${hue},${sat}%,13%)`;
    ctx.stroke();

    // nostrils
    ctx.fillStyle = `hsl(${hue},${sat}%,13%)`;
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(hr * 0.95, s * hr * 0.18, hr * 0.06, 0, TAU);
        ctx.fill();
    }

    // eyes — pupils food ki taraf dekhti hain
    const ex = hr * 0.3, ey = hr * 0.48, er = hr * 0.3;
    let lx = 0, ly = 0;
    const target = golden || food;
    if (target && !dead) {
        const vx = px(target.x) - hp.x, vy = px(target.y) - hp.y;
        const cos = Math.cos(a), sin = Math.sin(a);
        lx = vx * cos + vy * sin;
        ly = -vx * sin + vy * cos;
        const m = Math.hypot(lx, ly) || 1;
        lx = (lx / m) * er * 0.35;
        ly = (ly / m) * er * 0.35;
    }
    const blink = !dead && now % 3800 < 120;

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
        const size = Math.round(CELL * 0.6 * f.size * pop);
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
