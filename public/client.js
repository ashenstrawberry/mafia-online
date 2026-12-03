// 마피아 온라인 — 폰 화면

const ROLES = {
  mafia:   { name: "마피아", desc: "밤마다 함께 한 명을 고르세요. 시민 수와 같아지면 승리!" },
  doctor:  { name: "의사",   desc: "밤마다 한 명을 살릴 수 있어요. 자기 자신도 가능." },
  police:  { name: "경찰",   desc: "밤마다 한 명이 마피아인지 확인할 수 있어요." },
  couple:  { name: "커플",   desc: "시민 편. 연인이 누군지 알고, 밤에 둘이서 몰래 대화할 수 있어요. 마피아가 한 명을 노리면 다른 한 명이 대신 죽어요." },
  citizen: { name: "시민",   desc: "토론과 투표로 마피아를 모두 찾아내세요." },
};

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const KEY = "mafia-session";

let session = null;  // { code, pid }
let view = null;     // 서버가 보내 준 내 화면 정보
let events = null;
let showRole = false;

// ---------- 저장 (탭마다 따로, 없으면 이 기기 공통) ----------
function saveSession(s) {
  try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}
function loadSession(storage) {
  try { return JSON.parse(storage.getItem(KEY)); } catch { return null; }
}
function clearSession() {
  try { sessionStorage.removeItem(KEY); } catch {}
  try { localStorage.removeItem(KEY); } catch {}
}

// ---------- 유틸 ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 3000);
}
async function post(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "요청에 실패했어요.");
  return data;
}
async function act(type, extra = {}) {
  try { await post("/api/action", { ...session, type, ...extra }); }
  catch (e) { toast(e.message); }
}
const nameOf = id => view.players.find(p => p.id === id)?.name ?? "";

// ---------- 연결 ----------
function connect(s) {
  session = s;
  saveSession(s);
  if (events) events.close();
  app.innerHTML = `<p class="center muted">연결 중…</p>`;
  events = new EventSource(`/api/events?code=${encodeURIComponent(s.code)}&pid=${encodeURIComponent(s.pid)}`);
  events.onmessage = e => { view = JSON.parse(e.data); render(); };
  events.onerror = () => {
    if (events.readyState === EventSource.CLOSED) {
      // 방이 없어졌거나 내보내졌을 때
      events = null; view = null; session = null;
      clearSession();
      renderHome("방과의 연결이 끊겼어요.");
    }
  };
}

// ---------- 첫 화면 ----------
function renderHome(notice = "") {
  chatBox.hidden = true;
  lastChatKey = "";
  const params = new URLSearchParams(location.search);
  const presetCode = (params.get("room") || "").toUpperCase();
  const prev = loadSession(localStorage);
  app.innerHTML = `
    ${notice ? `<div class="banner">${esc(notice)}</div>` : ""}
    <div class="field">
      <label for="name">내 이름</label>
      <input id="name" type="text" maxlength="12" placeholder="예: 철수" autocomplete="off">
    </div>
    <div class="field">
      <label for="code">방 코드</label>
      <input id="code" class="code" type="text" maxlength="4" placeholder="ABCD" value="${esc(presetCode)}" autocomplete="off">
    </div>
    <button class="primary" id="join">방 들어가기</button>
    <div class="divider">또는</div>
    <button class="secondary" id="create">새 방 만들기 (방장)</button>
    ${prev ? `<p class="center"><button class="link" id="rejoin">이전 방(${esc(prev.code)})으로 돌아가기</button></p>` : ""}
  `;
  const nameEl = document.getElementById("name");
  const codeEl = document.getElementById("code");
  nameEl.focus();

  document.getElementById("join").onclick = async () => {
    try { connect(await post("/api/join", { name: nameEl.value, code: codeEl.value })); }
    catch (e) { toast(e.message); }
  };
  document.getElementById("create").onclick = async () => {
    try { connect(await post("/api/create", { name: nameEl.value })); }
    catch (e) { toast(e.message); }
  };
  nameEl.onkeydown = codeEl.onkeydown = e => { if (e.key === "Enter") document.getElementById("join").click(); };
  const rejoin = document.getElementById("rejoin");
  if (rejoin) rejoin.onclick = () => connect(prev);
}

// ---------- 공통 조각 ----------
function roleBadge() {
  const r = view.me.role;
  if (!r) return "";
  if (!showRole) {
    return `<div class="my-role hidden-role" id="role">🙈 내 역할 <span>눌러서 보기</span></div>`;
  }
  const extra = r === "mafia" || r === "couple"
    ? view.players.filter(p => p.role === r && p.id !== view.me.id).map(p => p.name)
    : [];
  const label = r === "couple" ? "💕 연인" : "동료";
  return `<div class="my-role role-${r} hidden-role" id="role">
      ${ROLES[r].name}${view.me.alive ? "" : " (사망)"}
      <span>${extra.length ? `${label}: ${extra.map(esc).join(", ")}` : "눌러서 가리기"}</span>
    </div>
    <p class="small muted" style="margin-top:-8px">${ROLES[r].desc}</p>`;
}

function playerList({ showRoles = false, kick = false } = {}) {
  return `<ul class="players">${view.players.map(p => `
    <li class="${p.alive ? "" : "dead"}">
      <span class="pname">${p.alive ? "" : "💀 "}${esc(p.name)}${p.isHost ? " 👑" : ""}${p.id === view.me.id ? " (나)" : ""}
        ${p.connected ? "" : `<span class="offline">· 연결 끊김</span>`}</span>
      <span>
        ${showRoles && p.role ? `<strong class="role-${p.role}">${ROLES[p.role].name}</strong>` : ""}
        ${kick && p.id !== view.me.id ? `<button data-kick="${esc(p.id)}">내보내기</button>` : ""}
      </span>
    </li>`).join("")}</ul>`;
}

function messageBanner() {
  return view.message ? `<div class="banner">${esc(view.message)}</div>` : "";
}

function logBlock() {
  const police = view.policeLog.length
    ? `<div class="log"><strong>🔍 내 조사 기록</strong><ul>${view.policeLog
        .map(l => `<li>${l.day}번째 밤: ${esc(l.name)} → ${l.isMafia ? '<strong style="color:var(--mafia)">마피아</strong>' : "마피아 아님"}</li>`)
        .join("")}</ul></div>`
    : "";
  const log = view.log.length
    ? `<div class="log"><strong>진행 기록</strong><ol>${view.log.map(l => `<li>${esc(l)}</li>`).join("")}</ol></div>`
    : "";
  return police + log;
}

function choiceButtons(candidates, selectedId, attr, extra = "") {
  return `<div class="choices">${candidates
    .map(p => `<button data-${attr}="${esc(p.id)}" class="${selectedId === p.id ? "selected" : ""}">${esc(p.name)}</button>`)
    .join("")}${extra}</div>`;
}

// ---------- 화면별 ----------
function shareUrl() {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const base = local && view.lanUrls.length ? view.lanUrls[0] : location.origin;
  return `${base}/?room=${view.code}`;
}

// 지금 인원과 설정이면 역할이 어떻게 나뉘는지 미리 보여 줌
function roleSummary(n, s) {
  const mafia = s.mafia || s.recommendedMafia;
  const parts = [["마피아", mafia], ["의사", s.doctor ? 1 : 0], ["경찰", s.police ? 1 : 0], ["커플", s.couple ? 2 : 0]];
  const special = parts.reduce((a, [, k]) => a + k, 0);
  const citizens = n - special;
  const text = parts.filter(([, k]) => k).map(([name, k]) => `${name} ${k}`).concat(`시민 ${Math.max(citizens, 0)}`).join(" · ");
  let warn = "";
  if (n < 4) warn = "최소 4명이 필요해요.";
  else if (citizens < 0) warn = `역할이 인원보다 ${-citizens}명 많아요. 역할을 줄이거나 사람을 더 모아 주세요.`;
  else if (mafia * 2 >= n) warn = "마피아가 너무 많아요. 전체 인원의 절반보다 적어야 해요.";
  return `<p class="small center ${warn ? "" : "muted"}" style="margin-top:12px">
    ${n}명 기준: ${text}${warn ? `<br><span style="color:var(--mafia)">${warn}</span>` : ""}</p>`;
}

function renderLobby() {
  const s = view.settings;
  const host = view.me.isHost;
  const n = view.players.length;
  app.innerHTML = `
    <p class="center muted small">방 코드</p>
    <div class="room-code">${esc(view.code)}</div>
    <p class="share">다른 폰에서 접속: <code>${esc(shareUrl())}</code></p>

    <h3>참가자 ${n}명 ${n < 4 ? "(최소 4명)" : ""}</h3>
    ${playerList({ kick: host })}

    <h3>역할 설정</h3>
    <div class="settings">
      <label for="mafia">마피아 수</label>
      <select id="mafia" ${host ? "" : "disabled"}>
        <option value="0" ${s.mafia === 0 ? "selected" : ""}>자동 (${s.recommendedMafia}명)</option>
        ${[1, 2, 3, 4, 5].map(k => `<option value="${k}" ${s.mafia === k ? "selected" : ""}>${k}명</option>`).join("")}
      </select>
      <label for="doctor">의사 포함</label>
      <input id="doctor" type="checkbox" ${s.doctor ? "checked" : ""} ${host ? "" : "disabled"}>
      <label for="police">경찰 포함</label>
      <input id="police" type="checkbox" ${s.police ? "checked" : ""} ${host ? "" : "disabled"}>
      <label for="couple">커플 포함 (2명)</label>
      <input id="couple" type="checkbox" ${s.couple ? "checked" : ""} ${host ? "" : "disabled"}>
    </div>
    ${roleSummary(n, s)}

    ${host
      ? `<button class="primary" id="start" ${n < 4 ? "disabled" : ""}>게임 시작</button>`
      : `<div class="banner">방장이 게임을 시작하길 기다리는 중…</div>`}
    <button class="secondary" id="leave">방 나가기</button>
  `;
  if (host) {
    document.getElementById("mafia").onchange = e => act("settings", { mafia: Number(e.target.value) });
    document.getElementById("doctor").onchange = e => act("settings", { doctor: e.target.checked });
    document.getElementById("police").onchange = e => act("settings", { police: e.target.checked });
    document.getElementById("couple").onchange = e => act("settings", { couple: e.target.checked });
    document.getElementById("start").onclick = () => act("start");
    app.querySelectorAll("[data-kick]").forEach(b => (b.onclick = () => act("kick", { target: b.dataset.kick })));
  }
  document.getElementById("leave").onclick = async () => {
    await act("leave");
  };
}

function renderNight() {
  const me = view.me;
  const alive = view.players.filter(p => p.alive);
  let body = "";

  if (!me.alive) {
    body = `<div class="banner">당신은 죽었어요. 관전 중입니다.<br><span class="muted small">모든 역할이 보여요. 말하지 마세요!</span></div>
      ${playerList({ showRoles: true })}`;
  } else if (me.role === "mafia") {
    const targets = alive.filter(p => p.role !== "mafia");
    const picks = view.mafiaPicks.length
      ? `<p class="small muted">동료 선택: ${view.mafiaPicks.map(m => `${esc(m.by)} → ${esc(m.target)}`).join(", ")}</p>`
      : "";
    body = `<p>제거할 사람을 고르세요. 동료와 의견이 다르면 <strong>마지막으로 고른 사람</strong>이 대상이 돼요.</p>
      ${choiceButtons(targets, view.myPick, "night")}${picks}`;
  } else if (me.role === "doctor") {
    body = `<p>오늘 밤 살릴 사람을 고르세요.</p>${choiceButtons(alive, view.myPick, "night")}`;
  } else if (me.role === "police") {
    if (view.myPick) {
      const last = view.policeLog[view.policeLog.length - 1];
      body = `<div class="banner big"><strong>${esc(last.name)}</strong>님은 ${last.isMafia ? '<strong style="color:var(--mafia)">마피아입니다!</strong>' : "마피아가 아닙니다."}</div>`;
    } else {
      body = `<p>조사할 사람을 고르세요. 한 번 고르면 바꿀 수 없어요.</p>${choiceButtons(alive.filter(p => p.id !== me.id), null, "night")}`;
    }
  } else if (me.role === "couple") {
    body = `<div class="banner">💕 밤이에요. 아래 채팅으로 연인과 둘이서만 대화할 수 있어요.</div>`;
  } else {
    body = `<div class="banner">밤이에요. 화면을 가리고 아침을 기다리세요. 😴</div>`;
  }

  app.innerHTML = `
    ${roleBadge()}
    <h2>🌙 ${view.day}번째 밤</h2>
    ${messageBanner()}
    ${body}
    ${me.alive && view.myPick && me.role !== "police" ? `<p class="progress">선택 완료 · 다른 사람을 기다리는 중 (바꿀 수 있어요)</p>` : ""}
    ${me.isHost ? `<button class="link" id="endNight">방장: 기다리지 않고 아침으로 넘기기</button>` : ""}
    ${logBlock()}`;

  app.querySelectorAll("[data-night]").forEach(b => (b.onclick = () => act("night", { target: b.dataset.night })));
  const end = document.getElementById("endNight");
  if (end) end.onclick = () => confirm("아직 행동하지 않은 사람이 있어도 아침으로 넘길까요?") && act("endNight");
}

function renderDay() {
  const me = view.me;
  const alive = view.players.filter(p => p.alive);
  let body;
  if (!me.alive) {
    body = `<div class="banner">관전 중입니다. 투표할 수 없어요.</div>${playerList({ showRoles: true })}`;
  } else {
    body = `<p>토론한 뒤 처형할 사람에게 투표하세요. 모두 투표하면 바로 결과가 나와요.</p>
      ${choiceButtons(alive, view.myVote, "vote",
        `<button data-vote="skip" class="${view.myVote === "skip" ? "selected" : ""}">기권</button>`)}
      ${playerList()}`;
  }
  app.innerHTML = `
    ${roleBadge()}
    <h2>☀️ ${view.day}번째 낮</h2>
    ${messageBanner()}
    ${body}
    <p class="progress">투표 ${view.voted} / ${view.aliveCount}</p>
    ${me.isHost ? `<button class="link" id="endVote">방장: 지금 투표 마감하기</button>` : ""}
    ${logBlock()}`;
  app.querySelectorAll("[data-vote]").forEach(b => (b.onclick = () => act("vote", { target: b.dataset.vote })));
  const end = document.getElementById("endVote");
  if (end) end.onclick = () => confirm("아직 투표하지 않은 사람은 기권으로 처리돼요. 마감할까요?") && act("endVote");
}

function renderEnd() {
  const host = view.me.isHost;
  app.innerHTML = `
    <h2 class="center">${view.winner === "mafia" ? "🔪 마피아 승리!" : "🎉 시민 승리!"}</h2>
    ${messageBanner()}
    ${playerList({ showRoles: true })}
    ${host
      ? `<button class="primary" id="again">같은 멤버로 다시 하기</button>
         <button class="secondary" id="lobby">대기실로 (사람 추가·설정 변경)</button>`
      : `<div class="banner">방장이 다음 게임을 준비하는 중…</div>`}
    ${logBlock()}`;
  if (host) {
    document.getElementById("again").onclick = () => act("start");
    document.getElementById("lobby").onclick = () => act("toLobby");
  }
}

// ---------- 채팅 ----------
// 채팅창은 게임 화면과 따로 그려서, 입력 중인 글자가 화면 갱신 때 지워지지 않게 한다
const chatBox = document.getElementById("chat");
const chatList = document.getElementById("chat-list");
const chatMode = document.getElementById("chat-mode");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
let lastChatKey = "";

const CHANNEL_INFO = {
  all:   { mode: "전체 대화",        placeholder: "모두에게 메시지 보내기" },
  mafia: { mode: "🔪 마피아끼리만",   placeholder: "마피아끼리 몰래 대화하기" },
  dead:  { mode: "👻 죽은 사람끼리만", placeholder: "관전자끼리 대화하기 (산 사람은 못 봐요)" },
  couple:{ mode: "💕 커플끼리만",      placeholder: "연인에게 몰래 메시지 보내기" },
};

function renderChat() {
  if (!view) { chatBox.hidden = true; return; }
  chatBox.hidden = false;

  const ch = view.chatChannel;
  chatMode.textContent = ch ? CHANNEL_INFO[ch].mode : "🌙 밤에는 조용히";
  chatInput.placeholder = ch ? CHANNEL_INFO[ch].placeholder : "밤에는 말할 수 없어요. 아침을 기다려 주세요.";
  chatInput.disabled = chatSend.disabled = !ch;

  // 메시지가 바뀌었을 때만 목록을 다시 그림
  const key = view.chat.map(m => m.id).join(",");
  if (key === lastChatKey) return;
  lastChatKey = key;

  const nearBottom = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 60;
  chatList.innerHTML = view.chat.length
    ? view.chat.map(m => {
        if (m.system) return `<li class="system">${esc(m.text)}</li>`;
        const tag = m.channel === "mafia" ? '<span class="tag mafia">마피아</span>'
                  : m.channel === "dead" ? '<span class="tag dead">관전</span>'
                  : m.channel === "couple" ? '<span class="tag couple">커플</span>' : "";
        return `<li class="${m.mine ? "mine" : ""} ch-${m.channel}">
          <div class="who">${tag}${m.mine ? "나" : esc(m.name)}</div>
          <div class="bubble">${esc(m.text)}</div>
        </li>`;
      }).join("")
    : `<li class="empty">아직 대화가 없어요. 먼저 인사해 보세요! 👋</li>`;
  if (nearBottom || view.chat[view.chat.length - 1]?.mine) chatList.scrollTop = chatList.scrollHeight;
}

document.getElementById("chat-form").onsubmit = async e => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !session) return;
  chatSend.disabled = true;
  try {
    await post("/api/action", { ...session, type: "chat", text });
    chatInput.value = "";
  } catch (err) {
    toast(err.message);
  }
  chatSend.disabled = !view?.chatChannel;
  chatInput.focus();
};

let lastPhaseKey = "";
function render() {
  renderChat();
  if (!view) return;
  // 게임이 새로 시작되면 역할 카드는 다시 가려 둔다
  const key = `${view.phase}-${view.day}`;
  if (key !== lastPhaseKey && view.phase === "night" && view.day === 1) showRole = false;
  lastPhaseKey = key;

  ({ lobby: renderLobby, night: renderNight, day: renderDay, end: renderEnd })[view.phase]();

  const role = document.getElementById("role");
  if (role) role.onclick = () => { showRole = !showRole; render(); };
}

// ---------- 시작 ----------
const current = loadSession(sessionStorage);
if (current) connect(current);
else renderHome();
