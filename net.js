"use strict";

/* =========================================================
   Online multiplayer (WiFi / internet) — PeerJS (WebRTC) se
   - Ek player "host" room banata hai (5 letter code), baaki code ya
     invite link se join karte hain. Max 4 players.
   - Host hi game chalata hai (tick, collisions, food). Clients sirf apni
     direction bhejte hain aur har tick host ka "snapshot" draw karte hain.
     Isse sabki screen pe bilkul same game dikhta hai.
   - PeerJS ka free server sirf pehli baar jodne (signaling) ke liye hai;
     uske baad data seedha devices ke beech jata hai (same WiFi pe local).
   canvas.js ke globals (players, net, fx, startGame, ...) yahan use hote hain.
   ========================================================= */
const Net = (() => {
    const PEER_SRC = "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js";
    const PREFIX = "snakeroom-v1-";
    const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 0/O, 1/I/L jaise confusing letters nahi
    const CODE_LEN = 5;
    const el = document.getElementById("online");

    let peer = null;        // is device ka PeerJS object
    let hostConn = null;    // client: host se connection
    let roster = [];        // host: [{ name, color, conn }] — index 0 = host khud
    let lobbyList = [];     // client: host se mili player list
    let code = "";          // room code
    let codeDraft = "";     // join box mein type kiya code
    let view = "choose";    // choose | busy | room
    let busyText = "";
    let msg = "";
    let joinTimer = 0;
    let greetPending = false;

    const me = () => ({ name: setup.players[0].name, color: setup.players[0].color });
    const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LEN);
    const inviteURL = () => `${location.origin}${location.pathname}?room=${code}`;
    const isLocalHost = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === "file:";

    function makeCode() {
        let c = "";
        for (let i = 0; i < CODE_LEN; i++) c += CODE_CHARS[(Math.random() * CODE_CHARS.length) | 0];
        return c;
    }

    // PeerJS library sirf tab load hoti hai jab koi Online mode khole
    let peerLoading = null;
    function loadPeer() {
        if (window.Peer) return Promise.resolve();
        if (!peerLoading) {
            peerLoading = new Promise((res, rej) => {
                const s = document.createElement("script");
                s.src = PEER_SRC;
                s.crossOrigin = "anonymous";
                s.onload = () => (window.Peer ? res() : rej(new Error("no Peer")));
                s.onerror = () => { peerLoading = null; rej(new Error("load failed")); };
                document.head.appendChild(s);
            });
        }
        return peerLoading;
    }

    function errText(err) {
        const t = err && err.type;
        if (t === "peer-unavailable") return "Room not found. Check the code, and make sure the host still has the game open.";
        if (t === "browser-incompatible") return "This browser doesn't support online mode (WebRTC).";
        if (t === "network" || t === "server-error" || t === "socket-error" || t === "socket-closed")
            return "Couldn't reach the server. Check your internet connection.";
        return `Connection error (${t || "unknown"})`;
    }

    /* ---------------- Panel UI (lobby ke andar) ---------------- */
    function listHTML(list, youIdx) {
        return `<ul class="on-list">${list.map((p, i) => {
            const c = colorById(p.color);
            const tags = [i === 0 ? "host" : "", i === youIdx ? "you" : ""].filter(Boolean).join(" · ");
            return `<li style="--pc:${hsl(c, c.l + 6)}"><i></i><span>${escapeHTML(p.name)}</span>${tags ? `<small>${tags}</small>` : ""}</li>`;
        }).join("")}${Array.from({ length: MAX_PLAYERS - list.length }, () => `<li class="empty"><i></i><span>empty</span></li>`).join("")}</ul>`;
    }

    function render() {
        if (!net.panel) return;
        const m = msg ? `<p class="on-msg">${escapeHTML(msg)}</p>` : "";
        if (view === "choose") {
            el.innerHTML = `
                <button type="button" class="btn on-wide" data-act="host">Create room</button>
                <div class="on-or"><span>or join a friend's room</span></div>
                <div class="on-join">
                    <input id="onCode" class="on-code" maxlength="${CODE_LEN}" placeholder="CODE" value="${escapeHTML(codeDraft)}"
                        autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code">
                    <button type="button" class="btn btn-ghost" data-act="join">Join</button>
                </div>
                ${m}
                <p class="on-note">Works on the same WiFi or from anywhere. Connecting needs internet.</p>`;
        } else if (view === "busy") {
            el.innerHTML = `<p class="on-wait"><span class="spin"></span>${escapeHTML(busyText)}</p>
                <button type="button" class="btn btn-ghost" data-act="cancel">Cancel</button>`;
        } else if (net.role === "host") {
            const n = roster.length;
            el.innerHTML = `
                <div class="on-room"><span>Room code</span><b>${code}</b></div>
                <button type="button" class="btn btn-ghost on-wide" data-act="share">Share invite link</button>
                ${isLocalHost() ? `<p class="on-note">The game is open on this computer (localhost), so the link won't open on other devices. Friends need to open the game's address and enter this code.</p>` : ""}
                ${m}
                ${listHTML(roster, 0)}
                <div class="ov-actions">
                    <button type="button" class="btn" data-act="start" ${n < 2 ? "disabled" : ""}>${n < 2 ? "Waiting for players..." : `Start (${n}/${MAX_PLAYERS})`}</button>
                    <button type="button" class="btn btn-ghost" data-act="leave">Close room</button>
                </div>`;
        } else {
            el.innerHTML = `
                <div class="on-room"><span>Room code</span><b>${code}</b></div>
                ${m}
                ${listHTML(lobbyList, net.me)}
                <p class="on-wait"><span class="spin"></span>Waiting for the host to start...</p>
                <button type="button" class="btn btn-ghost" data-act="leave">Leave</button>`;
        }
        ui.lobbyPlayers.hidden = view !== "choose"; // room mein jaane ke baad naam/color fixed
        ui.overlay.classList.toggle("ov-room", view !== "choose"); // room view: description chhupao, jagah bachao
    }

    function setView(v, text = "") {
        view = v;
        if (v === "busy") busyText = text;
        render();
    }

    function open(initialMsg = "") {
        net.panel = true;
        msg = initialMsg;
        view = net.role ? "room" : "choose";
        el.hidden = false;
        ui.overlay.classList.add("ov-online"); // compact layout (logo nahi), chhote phones pe fit
        ui.ovBtn.hidden = true;
        ui.keysDesk.hidden = true;
        ui.keysTouch.hidden = true;
        ui.ovTitle.textContent = "Online";
        ui.ovText.textContent = "Play with friends on separate phones or laptops. One player per device.";
        ui.ovStats.innerHTML = "";
        renderLobby();
        render();
    }

    function closePanel() {
        net.panel = false;
        ui.overlay.classList.remove("ov-online", "ov-room");
        el.hidden = true;
        el.innerHTML = "";
        ui.lobbyPlayers.hidden = false;
        ui.ovBtn.hidden = false;
        ui.keysDesk.hidden = false;
        ui.keysTouch.hidden = false;
    }

    // Room / connection band karo
    function cleanup() {
        clearTimeout(joinTimer);
        const p = peer;
        peer = null;
        hostConn = null;
        roster = [];
        lobbyList = [];
        net.role = null;
        net.roster = null;
        net.events = [];
        if (p) try { p.destroy(); } catch { /* ignore */ }
    }

    // Wapas lobby: stayOnline = Online panel khula rahe (choose view) ya normal lobby
    function exit(stayOnline, text = "") {
        cleanup();
        if (!stayOnline) closePanel();
        state = "start";
        resetGame();
        showOverlay("start");
        if (stayOnline) open(text);
    }

    const fail = (text) => exit(true, text);

    el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-act]");
        if (!b || b.disabled) return;
        ensureAudio();
        const act = b.dataset.act;
        if (act === "host") host();
        else if (act === "join") join();
        else if (act === "cancel") exit(true);
        else if (act === "leave") exit(true);
        else if (act === "start") startRound();
        else if (act === "share") share(b);
    });

    el.addEventListener("input", (e) => {
        if (e.target.id !== "onCode") return;
        const v = cleanCode(e.target.value);
        if (v !== e.target.value) e.target.value = v;
        codeDraft = v;
    });

    el.addEventListener("keydown", (e) => {
        if (e.target.id === "onCode" && e.key === "Enter") {
            e.preventDefault();
            join();
        }
    });

    async function share(btn) {
        const url = inviteURL();
        const text = `Come play Snake with me! Room code: ${code}`;
        // Phone pe share sheet (WhatsApp, Bluetooth, etc.), warna copy
        if (navigator.share && !isLocalHost()) {
            try { await navigator.share({ title: "Snake", text, url }); return; } catch { /* cancel → copy */ }
        }
        const ok = await copyText(isLocalHost() ? code : url);
        btn.textContent = ok ? (isLocalHost() ? "Code copied!" : "Link copied!") : url;
        setTimeout(() => { if (btn.isConnected) btn.textContent = "Share invite link"; }, 2000);
    }

    async function copyText(t) {
        try { await navigator.clipboard.writeText(t); return true; } catch { /* http pe clipboard API nahi */ }
        try {
            const ta = document.createElement("textarea");
            ta.value = t;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return ok;
        } catch { return false; }
    }

    /* ---------------- Host ---------------- */
    async function host() {
        msg = "";
        setView("busy", "Creating room...");
        try { await loadPeer(); } catch { return fail("Couldn't load the online library. Check your internet connection."); }
        if (view !== "busy") return; // beech mein cancel
        openRoom(0);
    }

    function openRoom(attempt) {
        code = makeCode();
        const p = new window.Peer(PREFIX + code, { debug: 0 });
        peer = p;
        p.on("open", () => {
            if (peer !== p) return;
            net.role = "host";
            net.me = 0;
            wins = [0, 0, 0, 0];
            roster = [{ ...me(), conn: null }];
            setView("room");
        });
        p.on("connection", (c) => { if (peer === p) onGuest(c); });
        p.on("error", (err) => {
            if (peer !== p) return;
            if (err.type === "unavailable-id" && attempt < 4) {
                peer = null;
                p.destroy();
                return openRoom(attempt + 1); // code kisi aur ka nikla, naya try
            }
            if (err.type === "peer-unavailable") return; // host ke liye ye fatal nahi
            if (net.role === "host" && (state === "play" || state === "over")) return; // game chal raha hai, chalne do
            fail(errText(err));
        });
        // Signaling server se connection gaya: chal rahe connections pe asar nahi, naye join ke liye reconnect
        p.on("disconnected", () => {
            if (peer === p) setTimeout(() => { if (peer === p && p.disconnected) try { p.reconnect(); } catch { /* ignore */ } }, 1500);
        });
    }

    function send(c, m) {
        if (c && c.open) try { c.send(m); } catch { /* ignore */ }
    }

    function deny(c, why) {
        send(c, { t: "deny", why });
        setTimeout(() => { try { c.close(); } catch { /* ignore */ } }, 400);
    }

    function sendLobby() {
        const players = roster.map((r) => ({ name: r.name, color: r.color }));
        roster.forEach((r, i) => send(r.conn, { t: "lobby", code, players, you: i }));
    }

    function onGuest(c) {
        c.on("data", (m) => {
            if (!m || typeof m !== "object") return;
            if (m.t === "hello") {
                if (roster.some((r) => r.conn === c)) return;
                if (state === "play" || state === "pause") return deny(c, "A game is in progress. Join after this round ends.");
                if (roster.length >= MAX_PLAYERS) return deny(c, `Room is full (${MAX_PLAYERS}/${MAX_PLAYERS}).`);
                const name = String(m.name || "").trim().slice(0, 10) || `P${roster.length + 1}`;
                // Color pehle se kisi ka hai to pehla khaali color
                const taken = (id) => roster.some((r) => r.color === id);
                const color = COLORS.some((x) => x.id === m.color) && !taken(m.color) ? m.color : COLORS.find((x) => !taken(x.id)).id;
                roster.push({ name, color, conn: c });
                tone(880, 0.08, { type: "triangle", vol: 0.05 });
                if (state === "over") {
                    showHint(`${name} joined!`);
                    setTimeout(hideHint, 2000);
                }
                render();
                sendLobby();
            } else if (m.t === "dir") {
                if (state !== "play" || c.idx == null || !DIRS[m.d]) return;
                input(DIRS[m.d], c.idx);
            }
        });
        const drop = () => dropGuest(c);
        c.on("close", drop);
        c.on("error", drop);
    }

    function dropGuest(c) {
        const i = roster.findIndex((r) => r.conn === c);
        if (i < 0 || net.role !== "host") return;
        const r = roster[i];
        roster.splice(i, 1);
        // Game ke beech gaya: uska snake out
        const p = c.idx != null ? players[c.idx] : null;
        if ((state === "play" || state === "pause") && p && p.alive) {
            const now = performance.now();
            p.alive = false;
            p.diedAt = now;
            p.frozen = false;
            const h = p.snake[0];
            fx({ k: "die", i: p.i, x: h.x, y: h.y, left: 1 });
            updateHUD();
            const left = players.filter((q) => q.alive);
            if (state === "play" && left.length <= 1) endMatch(now, left[0] || null);
            net.afterTick();
        } else if (state !== "play") {
            showHint(`${r.name} left`);
            setTimeout(hideHint, 2000);
        }
        render();
        sendLobby();
    }

    function startRound() {
        if (net.role !== "host") return;
        if (roster.length < 2) {
            // sab chale gaye: wapas room mein wait
            state = "start";
            resetGame();
            showOverlay("start");
            open("You need at least 2 players. Send your friends the code.");
            return;
        }
        roster.forEach((r, i) => { if (r.conn) r.conn.idx = i; });
        net.roster = roster.map((r) => ({ name: r.name, color: r.color }));
        net.events = [];
        startGame(); // resetGame net.roster se players banata hai
        roster.forEach((r, i) => send(r.conn, { t: "start", cols: COLS, rows: ROWS, roster: net.roster, you: i, step: Math.round(1000 / speed()) }));
        net.afterTick(); // pehla snapshot: shuruaati positions
        greet();
    }

    // Har tick ke baad: poori game state sab clients ko
    net.afterTick = () => {
        if (net.role !== "host") return;
        const flat = (arr) => arr.flatMap((c) => [c.x, c.y]);
        const snap = {
            t: "s",
            step: Math.round(1000 / speed()),
            p: players.map((p) => ({
                s: flat(p.snake),
                d: [p.dir.x, p.dir.y],
                a: p.alive ? 1 : 0,
                sc: p.score,
                rv: p.powers.revive,
                fz: p.frozen ? 1 : 0,
                b: p.bulges,
            })),
            f: foods.filter((f) => !f.eaten).map((f) => [f.x, f.y]),
            g: golden ? [golden.x, golden.y, Math.round(golden.ttl * 100) / 100] : 0,
            e: net.events,
        };
        net.events = [];
        for (const r of roster) send(r.conn, snap);
    };

    /* ---------------- Client ---------------- */
    async function join() {
        const c = cleanCode(codeDraft || (el.querySelector("#onCode") || {}).value);
        if (c.length !== CODE_LEN) {
            msg = `Enter the ${CODE_LEN}-letter room code.`;
            return render();
        }
        codeDraft = c;
        code = c;
        msg = "";
        setView("busy", `Joining room ${c}...`);
        try { await loadPeer(); } catch { return fail("Couldn't load the online library. Check your internet connection."); }
        if (view !== "busy") return;

        const p = new window.Peer({ debug: 0 });
        peer = p;
        p.on("open", () => {
            if (peer !== p) return;
            const conn = p.connect(PREFIX + c, { reliable: true, serialization: "json" });
            hostConn = conn;
            conn.on("open", () => send(conn, { t: "hello", ...me() }));
            conn.on("data", (m) => { if (hostConn === conn) onHostMsg(m); });
            const lost = () => {
                if (hostConn !== conn) return;
                fail(net.role === "client" ? "Lost connection to the host (or the host closed the room)." : "Couldn't connect to the room.");
            };
            conn.on("close", lost);
            conn.on("error", lost);
        });
        p.on("error", (err) => {
            if (peer !== p) return;
            if (net.role === "client" && err.type !== "peer-unavailable") return; // judne ke baad signaling ki dikkat se farq nahi
            fail(errText(err));
        });
        joinTimer = setTimeout(() => {
            if (peer === p && !net.role) fail("Couldn't connect to the room. Check the code and make sure both devices are online.");
        }, 15000);
    }

    function onHostMsg(m) {
        if (!m || typeof m !== "object") return;
        if (m.t === "lobby") {
            clearTimeout(joinTimer);
            const first = net.role !== "client";
            net.role = "client";
            net.me = m.you | 0;
            lobbyList = Array.isArray(m.players) ? m.players.slice(0, MAX_PLAYERS) : [];
            code = cleanCode(m.code) || code;
            if (state === "start") {
                if (first) msg = "";
                setView("room");
            }
        } else if (m.t === "deny") {
            fail(String(m.why || "The host declined."));
        } else if (m.t === "start") {
            startClient(m);
        } else if (m.t === "s") {
            if (state === "play" || state === "over") applySnapshot(m);
        }
    }

    function startClient(m) {
        const roster0 = Array.isArray(m.roster) ? m.roster.slice(0, MAX_PLAYERS) : [];
        net.me = m.you | 0;
        net.roster = roster0.map((r, i) => ({ name: String(r.name || `P${i + 1}`).slice(0, 10), color: r.color }));
        net.step = m.step || 150;
        mp = true;
        ui.app.classList.add("mp");
        COLS = clamp(m.cols | 0, 10, 60);
        ROWS = clamp(m.rows | 0, 10, 60);
        fitCanvas();
        players = net.roster.map((cfg, i) => makePlayer(i, cfg, [], DIRS.right));
        foods = [];
        golden = null;
        particles = [];
        floaters = [];
        shake = 0;
        flash = 0;
        result = null;
        renderScoreboard();
        updateHUD();
        hideHint();
        hideOverlay();
        state = "play";
        lastTick = performance.now();
        ensureAudio();
        sfx("start");
        greetPending = true;
    }

    // Host ka snapshot: positions set karo, purane ko "prev" rakho taaki smooth glide ho
    function applySnapshot(m) {
        const now = performance.now();
        const unflat = (a) => {
            const out = [];
            for (let k = 0; k + 1 < a.length; k += 2) out.push({ x: a[k], y: a[k + 1] });
            return out;
        };
        (m.p || []).forEach((q, i) => {
            const p = players[i];
            if (!p || !Array.isArray(q.s)) return;
            const body = unflat(q.s);
            p.prev = p.snake.length ? p.snake : clone(body);
            p.snake = body;
            if (Array.isArray(q.d)) p.dir = { x: q.d[0], y: q.d[1] };
            if (p.alive && !q.a) p.diedAt = now;
            p.alive = !!q.a;
            p.score = q.sc | 0;
            p.powers.revive = q.rv | 0;
            p.frozen = !!q.fz;
            p.bulges = Array.isArray(q.b) ? q.b : [];
        });
        foods = (m.f || []).map(([x, y]) => foods.find((o) => o.x === x && o.y === y) || { x, y, born: now });
        golden = m.g
            ? { x: m.g[0], y: m.g[1], ttl: m.g[2], born: golden && golden.x === m.g[0] && golden.y === m.g[1] ? golden.born : now }
            : null;
        if (m.step) net.step = m.step;
        lastTick = now;
        for (const ev of m.e || []) playEvent(ev, now);
        updateHUD();
        if (greetPending) {
            greetPending = false;
            greet();
        }
    }

    net.sendDir = (d) => {
        const name = Object.keys(DIRS).find((k) => DIRS[k] === d);
        if (name) send(hostConn, { t: "dir", d: name });
    };

    // Round shuru: apne snake ke upar "YOU" likha aata hai
    function greet() {
        const p = players[net.me];
        if (!p || !p.snake.length) return;
        const h = p.snake[0];
        floatText(px(h.x), px(h.y) - CELL, "YOU", hsl(p.color, 75), 1.2, 2);
    }

    // Invite link (?room=CODE) se aaye: seedha Online panel, code bhara hua
    const fromLink = cleanCode(new URLSearchParams(location.search).get("room"));
    if (fromLink.length === CODE_LEN) {
        codeDraft = fromLink;
        open("Pick your name and color, then tap Join.");
    }

    return { open, exit, startRound };
})();
