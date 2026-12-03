// 마피아 온라인 — 각자 폰으로 접속하는 버전
// 외부 패키지 없이 Node 기본 모듈만 사용합니다.  실행: node server.js
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, "public");
const ROLE_NAMES = { mafia: "마피아", doctor: "의사", police: "경찰", couple: "커플", citizen: "시민" };
const rooms = new Map();
const STARTED_AT = Date.now();

// ---------- 유틸 ----------
const newId = () => crypto.randomBytes(12).toString("hex");
function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let c;
  do {
    c = Array.from({ length: 4 }, () => letters[crypto.randomInt(letters.length)]).join("");
  } while (rooms.has(c));
  return c;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const recommendedMafia = n => (n <= 5 ? 1 : n <= 8 ? 2 : 3);
const cleanName = s => String(s || "").trim().replace(/\s+/g, " ").slice(0, 12);

// 호스팅 서버(Render 등)에서는 내부 IP를 보여줄 필요가 없음
const HOSTED = Boolean(process.env.RENDER);

function lanUrls() {
  const out = [];
  if (HOSTED) return out;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal) out.push(`http://${a.address}:${PORT}`);
    }
  }
  return out;
}

// ---------- 게임 로직 ----------
const find = (room, pid) => room.players.find(p => p.id === pid);
const alivePlayers = room => room.players.filter(p => p.alive);
const hasAliveRole = (room, role) => room.players.some(p => p.alive && p.role === role);

function emptyNight() {
  return { mafiaPicks: {}, lastMafiaPick: null, save: null, check: null };
}

// ---------- 채팅 ----------
// 채널: all(전체) · mafia(마피아끼리) · dead(죽은 사람끼리)
const CHAT_LIMIT = 100;

// 지금 이 사람이 말하면 어느 채널로 가는지 (null = 지금은 말할 수 없음)
function chatChannel(room, p) {
  if (room.phase === "lobby" || room.phase === "end") return "all";
  if (!p.alive) return "dead";
  if (room.phase === "day") return "all";
  if (p.role === "mafia") return "mafia";   // 밤에는 마피아끼리 몰래 대화
  if (p.role === "couple") return "couple"; // 커플도 둘이서만 대화
  return null;
}

function canRead(room, p, msg) {
  if (msg.channel === "all" || room.phase === "lobby" || room.phase === "end") return true;
  if (msg.channel === "mafia") return p.role === "mafia" || !p.alive;
  if (msg.channel === "couple") return p.role === "couple" || !p.alive;
  if (msg.channel === "dead") return !p.alive;
  return false;
}

function pushChat(room, msg) {
  room.chat.push({ id: ++room.chatSeq, time: Date.now(), ...msg });
  if (room.chat.length > CHAT_LIMIT) room.chat.splice(0, room.chat.length - CHAT_LIMIT);
}
const systemSay = (room, text) => pushChat(room, { system: true, channel: "all", text });

function winner(room) {
  const a = alivePlayers(room);
  const mafia = a.filter(p => p.role === "mafia").length;
  if (mafia === 0) return "citizen";
  if (mafia >= a.length - mafia) return "mafia";
  return null;
}

function startGame(room) {
  const n = room.players.length;
  const s = room.settings;
  const mafia = s.mafia || recommendedMafia(n);
  if (n < 4) throw new Error("최소 4명이 있어야 시작할 수 있어요.");
  if (mafia * 2 >= n) throw new Error("마피아가 너무 많아요. 전체 인원의 절반보다 적어야 해요.");
  const roles = [...Array(mafia).fill("mafia"), ...(s.doctor ? ["doctor"] : []), ...(s.police ? ["police"] : []), ...(s.couple ? ["couple", "couple"] : [])];
  if (roles.length > n) throw new Error("역할 수가 인원보다 많아요.");
  while (roles.length < n) roles.push("citizen");
  shuffle(roles);
  room.players.forEach((p, i) => { p.role = roles[i]; p.alive = true; p.policeLog = []; });
  room.day = 1;
  room.log = [];
  room.winner = null;
  room.votes = {};
  room.night = emptyNight();
  room.message = "게임이 시작됐어요. 자기 역할을 확인하세요.";
  room.phase = "night";
  room.chat = []; // 지난 게임의 마피아 대화가 새 게임에 남지 않도록
  systemSay(room, "🎮 새 게임 시작! 1번째 밤이에요. 밤에는 마피아끼리만 대화할 수 있어요.");
}

function nightDone(room) {
  const n = room.night;
  const mafiaOk = alivePlayers(room).filter(p => p.role === "mafia").every(p => n.mafiaPicks[p.id]);
  const doctorOk = !room.settings.doctor || !hasAliveRole(room, "doctor") || n.save;
  const policeOk = !room.settings.police || !hasAliveRole(room, "police") || n.check;
  return mafiaOk && doctorOk && policeOk;
}

function resolveNight(room) {
  const { lastMafiaPick: kill, save } = room.night;
  const target = kill && find(room, kill);
  // 커플: 한 명이 노려지면 살아 있는 연인이 대신 죽는다
  const partner = target && target.role === "couple"
    ? room.players.find(p => p.role === "couple" && p !== target && p.alive)
    : null;
  const victim = partner || target;
  if (!victim || !victim.alive) {
    room.message = `${room.day}번째 밤은 조용히 지나갔어요. 아무도 죽지 않았습니다.`;
  } else if (victim.id === save || target.id === save) {
    // 의사가 노려진 사람이나 대신 죽을 연인 중 한 명이라도 지켰으면 공격은 막힘
    room.message = `의사가 누군가를 살렸습니다! ${room.day}번째 밤엔 아무도 죽지 않았어요.`;
    room.log.push(`${room.day}번째 밤: 의사가 공격을 막아냄`);
  } else if (partner) {
    victim.alive = false;
    room.message = `💕 ${partner.name}님이 연인 ${target.name}님을 대신해 마피아에게 당했습니다.`;
    room.log.push(`${room.day}번째 밤: ${partner.name}님이 연인을 지키고 사망`);
  } else {
    victim.alive = false;
    room.message = `${victim.name}님이 마피아에게 당했습니다.`;
    room.log.push(`${room.day}번째 밤: ${victim.name}님 사망`);
  }
  room.votes = {};
  systemSay(room, `☀️ ${room.message}`);
  if (!finishIfOver(room)) {
    room.phase = "day";
    systemSay(room, `${room.day}번째 낮이에요. 자유롭게 토론하고 투표하세요.`);
  }
}

function resolveVote(room) {
  const tally = {};
  let skips = 0;
  for (const p of alivePlayers(room)) {
    const v = room.votes[p.id];
    if (!v || v === "skip") skips++;
    else tally[v] = (tally[v] || 0) + 1;
  }
  const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const summary = sorted.map(([id, c]) => `${find(room, id).name} ${c}표`).concat(skips ? [`기권 ${skips}표`] : []).join(", ");
  const top = sorted[0];
  const tie = sorted[1] && sorted[1][1] === top[1];
  if (top && !tie && top[1] > skips) {
    const p = find(room, top[0]);
    p.alive = false;
    room.message = `투표 결과(${summary}) — ${p.name}님이 처형되었습니다.`;
    room.log.push(`${room.day}번째 낮: ${p.name}님 처형`);
  } else {
    room.message = `투표 결과(${summary || "모두 기권"}) — 아무도 처형되지 않았습니다.`;
    room.log.push(`${room.day}번째 낮: 처형 없음`);
  }
  systemSay(room, `⚖️ ${room.message}`);
  if (!finishIfOver(room)) {
    room.day++;
    room.night = emptyNight();
    room.phase = "night";
    systemSay(room, `🌙 ${room.day}번째 밤이에요. 전체 채팅은 아침까지 닫혀요.`);
  }
}

function finishIfOver(room) {
  const w = winner(room);
  if (!w) return false;
  room.winner = w;
  room.phase = "end";
  systemSay(room, w === "mafia" ? "🔪 마피아 승리! 이제 모든 대화가 공개돼요." : "🎉 시민 승리! 이제 모든 대화가 공개돼요.");
  return true;
}

// 각 플레이어에게 보여줄 정보만 골라서 만든다 (다른 사람 역할이 새지 않도록)
function viewFor(room, pid) {
  const me = find(room, pid);
  const spectator = !me.alive && room.phase !== "lobby";
  const canSee = p =>
    room.phase === "end" || p.id === pid || spectator || (me.role === "mafia" && p.role === "mafia") ||
    (me.role === "couple" && p.role === "couple");
  const v = {
    code: room.code,
    phase: room.phase,
    day: room.day,
    message: room.message,
    log: room.log,
    winner: room.winner,
    settings: { ...room.settings, recommendedMafia: recommendedMafia(Math.max(room.players.length, 4)) },
    me: { id: me.id, name: me.name, role: me.role, alive: me.alive, isHost: room.hostId === me.id },
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      connected: p.connected,
      isHost: room.hostId === p.id,
      role: canSee(p) ? p.role : null,
    })),
    policeLog: me.role === "police" ? me.policeLog : [],
    lanUrls: lanUrls(),
    chatChannel: chatChannel(room, me),
    chat: room.chat
      .filter(m => canRead(room, me, m))
      .map(m => ({ id: m.id, system: !!m.system, channel: m.channel, name: m.name || "", text: m.text, mine: m.by === me.id })),
  };
  if (room.phase === "night" && me.alive) {
    const n = room.night;
    if (me.role === "mafia") {
      v.myPick = n.mafiaPicks[me.id] || null;
      v.mafiaPicks = Object.entries(n.mafiaPicks).map(([m, t]) => ({ by: find(room, m).name, target: find(room, t).name }));
    } else if (me.role === "doctor") v.myPick = n.save;
    else if (me.role === "police") v.myPick = n.check;
  }
  if (room.phase === "day") {
    v.myVote = room.votes[me.id] || null;
    v.voted = Object.keys(room.votes).filter(id => find(room, id)?.alive).length;
    v.aliveCount = alivePlayers(room).length;
  }
  return v;
}

function broadcast(room) {
  room.lastActive = Date.now();
  for (const c of room.clients) {
    if (find(room, c.pid)) c.res.write(`data: ${JSON.stringify(viewFor(room, c.pid))}\n\n`);
    else c.res.end(); // 나간 사람
  }
}

function handleAction(room, me, body) {
  const isHost = room.hostId === me.id;
  const target = body.target && find(room, body.target);
  switch (body.type) {
    case "settings": {
      if (!isHost || room.phase !== "lobby") throw new Error("방장만 바꿀 수 있어요.");
      if (typeof body.doctor === "boolean") room.settings.doctor = body.doctor;
      if (typeof body.police === "boolean") room.settings.police = body.police;
      if (typeof body.couple === "boolean") room.settings.couple = body.couple;
      if (body.mafia !== undefined) room.settings.mafia = Math.min(5, Math.max(0, Number(body.mafia) || 0));
      break;
    }
    case "start":
      if (!isHost || !["lobby", "end"].includes(room.phase)) throw new Error("방장만 시작할 수 있어요.");
      startGame(room);
      break;
    case "toLobby":
      if (!isHost || room.phase !== "end") throw new Error("지금은 할 수 없어요.");
      room.players.forEach(p => { p.role = null; p.alive = true; p.policeLog = []; });
      room.phase = "lobby";
      room.message = "";
      break;
    case "leave": {
      if (room.phase !== "lobby") throw new Error("게임 중에는 나갈 수 없어요.");
      room.players = room.players.filter(p => p !== me);
      if (room.hostId === me.id && room.players[0]) room.hostId = room.players[0].id;
      if (!room.players.length) rooms.delete(room.code);
      break;
    }
    case "kick": {
      if (!isHost || room.phase !== "lobby" || !target || target === me) throw new Error("내보낼 수 없어요.");
      room.players = room.players.filter(p => p !== target);
      break;
    }
    case "night": {
      if (room.phase !== "night" || !me.alive) throw new Error("지금은 행동할 수 없어요.");
      if (!target || !target.alive) throw new Error("살아 있는 사람을 골라 주세요.");
      const n = room.night;
      if (me.role === "mafia") {
        if (target.role === "mafia") throw new Error("같은 마피아는 고를 수 없어요.");
        n.mafiaPicks[me.id] = target.id;
        n.lastMafiaPick = target.id;
      } else if (me.role === "doctor") {
        n.save = target.id;
      } else if (me.role === "police") {
        if (n.check) throw new Error("오늘 밤은 이미 조사했어요.");
        if (target === me) throw new Error("자기 자신은 조사할 수 없어요.");
        n.check = target.id;
        me.policeLog.push({ day: room.day, name: target.name, isMafia: target.role === "mafia" });
      } else throw new Error("시민은 밤에 할 일이 없어요.");
      if (nightDone(room)) resolveNight(room);
      break;
    }
    case "endNight":
      if (!isHost || room.phase !== "night") throw new Error("방장만 할 수 있어요.");
      resolveNight(room);
      break;
    case "vote": {
      if (room.phase !== "day" || !me.alive) throw new Error("지금은 투표할 수 없어요.");
      if (body.target !== "skip" && (!target || !target.alive)) throw new Error("살아 있는 사람을 골라 주세요.");
      room.votes[me.id] = body.target === "skip" ? "skip" : target.id;
      if (alivePlayers(room).every(p => room.votes[p.id])) resolveVote(room);
      break;
    }
    case "chat": {
      const text = String(body.text || "").trim().slice(0, 200);
      if (!text) throw new Error("메시지를 입력해 주세요.");
      const channel = chatChannel(room, me);
      if (!channel) throw new Error("밤에는 말할 수 없어요. 아침까지 기다려 주세요.");
      const now = Date.now();
      if (now - (me.lastChatAt || 0) < 700) throw new Error("너무 빨라요. 잠시 후 다시 보내 주세요.");
      me.lastChatAt = now;
      pushChat(room, { by: me.id, name: me.name, channel, text });
      break;
    }
    case "endVote":
      if (!isHost || room.phase !== "day") throw new Error("방장만 할 수 있어요.");
      resolveVote(room);
      break;
    default:
      throw new Error("알 수 없는 요청이에요.");
  }
}

// ---------- HTTP ----------
function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => {
      data += chunk;
      if (data.length > 10_000) { reject(new Error("요청이 너무 커요.")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("잘못된 요청이에요.")); }
    });
  });
}
function send(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

function serveStatic(req, res, pathname) {
  const file = path.join(PUBLIC, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: "forbidden" });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: "not found" });
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (req.method === "POST" && p === "/api/create") {
      const body = await readJson(req);
      const name = cleanName(body.name);
      if (!name) throw new Error("이름을 입력해 주세요.");
      const code = newCode();
      const pid = newId();
      rooms.set(code, {
        code, hostId: pid, phase: "lobby", day: 0, message: "", log: [], winner: null,
        settings: { mafia: 0, doctor: true, police: true, couple: false },
        players: [{ id: pid, name, role: null, alive: true, connected: false, policeLog: [] }],
        night: emptyNight(), votes: {}, clients: new Set(), lastActive: Date.now(),
        chat: [], chatSeq: 0,
      });
      return send(res, 200, { code, pid });
    }

    if (req.method === "POST" && p === "/api/join") {
      const body = await readJson(req);
      const room = rooms.get(String(body.code || "").toUpperCase().trim());
      const name = cleanName(body.name);
      if (!room) throw new Error("그런 방이 없어요. 코드를 확인해 주세요.");
      if (!name) throw new Error("이름을 입력해 주세요.");
      if (room.phase !== "lobby") throw new Error("이미 게임이 시작된 방이에요.");
      if (room.players.length >= 15) throw new Error("방이 꽉 찼어요.");
      if (room.players.some(x => x.name === name)) throw new Error("같은 이름이 이미 있어요.");
      const pid = newId();
      room.players.push({ id: pid, name, role: null, alive: true, connected: false, policeLog: [] });
      broadcast(room);
      return send(res, 200, { code: room.code, pid });
    }

    if (req.method === "POST" && p === "/api/action") {
      const body = await readJson(req);
      const room = rooms.get(String(body.code || ""));
      const me = room && find(room, body.pid);
      if (!me) return send(res, 404, { error: "방 정보가 없어요." });
      handleAction(room, me, body);
      if (rooms.has(room.code)) broadcast(room);
      return send(res, 200, { ok: true });
    }

    if (req.method === "GET" && p === "/api/events") {
      const room = rooms.get(url.searchParams.get("code") || "");
      const me = room && find(room, url.searchParams.get("pid"));
      if (!me) return send(res, 404, { error: "방 정보가 없어요." });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      const client = { pid: me.id, res };
      room.clients.add(client);
      me.connected = true;
      broadcast(room);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => {
        clearInterval(ping);
        room.clients.delete(client);
        const still = [...room.clients].some(c => c.pid === me.id);
        if (!still) { me.connected = false; broadcast(room); }
      });
      return;
    }

    // 서버 상태 (방 코드나 이름 같은 개인 정보는 내보내지 않고 숫자만)
    if (req.method === "GET" && p === "/api/status") {
      const list = [...rooms.values()];
      const count = phase => list.filter(r => r.phase === phase).length;
      return send(res, 200, {
        ok: true,
        startedAt: new Date(STARTED_AT).toISOString(),
        uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000),
        rooms: list.length,
        roomsWaiting: count("lobby"),
        roomsPlaying: count("night") + count("day"),
        roomsFinished: count("end"),
        players: list.reduce((n, r) => n + r.players.length, 0),
        connected: list.reduce((n, r) => n + r.clients.size, 0),
        version: (process.env.RENDER_GIT_COMMIT || "local").slice(0, 7),
        node: process.version,
      });
    }

    if (req.method === "GET" && p === "/status") return serveStatic(req, res, "/status.html");
    if (req.method === "GET") return serveStatic(req, res, p);
    send(res, 405, { error: "method not allowed" });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});

// 30분 동안 아무도 없는 방은 정리
setInterval(() => {
  for (const [code, room] of rooms) {
    if (!room.clients.size && Date.now() - room.lastActive > 30 * 60_000) rooms.delete(code);
  }
}, 60_000);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`마피아 서버 실행 중: http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  같은 와이파이의 폰에서: ${u}`);
});
