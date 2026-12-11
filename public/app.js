const state = {
  clientId: localStorage.getItem("cse306_client_id") || "c-" + Math.random().toString(36).slice(2, 10),
  token: localStorage.getItem("cse306_auth_token") || "",
  user: null, // authenticated user profile from /api/auth/me or login/register
  playerName: localStorage.getItem("cse306_player_name") || "Guest-" + Math.floor(100 + Math.random() * 899),
  masteredTopics: JSON.parse(localStorage.getItem("cse306_mastered") || "{}"),
  completedLabs: JSON.parse(localStorage.getItem("cse306_labs_done") || "{}"),
  sfxEnabled: localStorage.getItem("cse306_sfx") !== "off",
  syllabus: null,
  chapters: [],
  formulas: [],
  leaderboard: [],
  events: [],
  presence: { onlineCount: 1, users: [] },
  stats: {},
  openBattles: [],
  // Flash question widget
  flashSet: null,
  flashIdx: 0,
  // Active Practice Quiz
  quiz: null,
  timerInterval: null,
  // Active Battle
  battle: null,
  battleIdx: 0,
  battleAnswers: {},
  battleQStartedAt: 0,
  battleTimerInterval: null,
  // Textbook browser
  tbOffset: 0,
  tbLimit: 25,
  tbTotal: 0,
  // Flashcards
  fcItems: [],
  fcIndex: 0,
  // Lab missions
  missions: [],
  activeMissionId: null,
  missionProgress: {},
  authMode: "login",
};
localStorage.setItem("cse306_client_id", state.clientId);
localStorage.setItem("cse306_player_name", state.playerName);

const API_BASE = String(window.NETLAB_API_BASE || "").replace(/\/+$/, "");

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function relTime(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 10) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

// Subtle Web Audio API SFX
let audioCtx = null;
function playTone(kind) {
  if (!state.sfxEnabled) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    const now = audioCtx.currentTime;
    if (kind === "ok") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (kind === "bad") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(150, now + 0.18);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  } catch {
    // ignore audio block
  }
}

async function api(url, opts = {}) {
  const fullUrl = url.startsWith("http") ? url : `${API_BASE}${url}`;
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(fullUrl, { ...opts, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// ==================== NAVIGATION & AUTH ====================
function switchTab(tabId) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabId}`));
  window.scrollTo({ top: 0, behavior: "smooth" });
  sendPresence(`In ${tabId}`);
}

document.querySelectorAll(".nav-btn, .dock-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
});

const sfxBtn = document.getElementById("sfx-toggle");
sfxBtn.textContent = state.sfxEnabled ? "🔊" : "🔇";
sfxBtn.addEventListener("click", () => {
  state.sfxEnabled = !state.sfxEnabled;
  localStorage.setItem("cse306_sfx", state.sfxEnabled ? "on" : "off");
  sfxBtn.textContent = state.sfxEnabled ? "🔊" : "🔇";
});

function getTierInfo(elo = 1000) {
  if (elo >= 1600) return { level: 5, name: "Cyber Architect", badge: "👑", min: 1600, next: 2000 };
  if (elo >= 1400) return { level: 4, name: "Platinum BGP", badge: "💎", min: 1400, next: 1600 };
  if (elo >= 1200) return { level: 3, name: "Gold Router", badge: "⚡", min: 1200, next: 1400 };
  if (elo >= 1050) return { level: 2, name: "Silver Switch", badge: "🛡️", min: 1050, next: 1200 };
  return { level: 1, name: "Bronze Node", badge: "🔰", min: 800, next: 1050 };
}

function getActiveProfile() {
  if (state.user) return state.user;
  const fromBoard = state.leaderboard.find((p) => p.name.toLowerCase() === state.playerName.toLowerCase());
  return (
    fromBoard || {
      name: state.playerName,
      isRegistered: false,
      elo: 1000,
      tier: getTierInfo(1000),
      totalScore: 0,
      accuracy: 0,
      wins: 0,
      losses: 0,
      unitScores: {},
    }
  );
}

function renderPlayerHeaderAndProfile() {
  const prof = getActiveProfile();
  const tier = prof.tier || getTierInfo(prof.elo || 1000);
  const name = prof.name || state.playerName;
  const elo = prof.elo || 1000;

  document.getElementById("player-name-display").textContent = name;
  document.getElementById("player-avatar").textContent = name.charAt(0).toUpperCase();
  document.getElementById("player-score-display").textContent = `ELO ${elo} • ${prof.totalScore || 0} pts`;
  document.getElementById("auth-open-btn").textContent = state.user ? "Account" : "Sign In";

  // Dashboard Profile Bento
  document.getElementById("dash-avatar").textContent = name.charAt(0).toUpperCase();
  document.getElementById("dash-name").textContent = state.user ? name : `${name} (Guest)`;
  document.getElementById("dash-tier").textContent = `${tier.badge} Lvl ${tier.level} • ${tier.name}`;
  document.getElementById("dash-elo-label").textContent = `ELO Rating: ${elo}`;
  const tMeta = getTierInfo(elo);
  const pct = Math.max(8, Math.min(100, Math.round(((elo - tMeta.min) / (tMeta.next - tMeta.min)) * 100)));
  document.getElementById("dash-next-tier").textContent = `Next tier: ${tMeta.next}`;
  document.getElementById("dash-elo-bar").style.width = `${pct}%`;
  document.getElementById("dash-points").textContent = prof.totalScore || 0;
  document.getElementById("dash-acc").textContent = `${prof.accuracy || 0}%`;
  document.getElementById("dash-record").textContent = `${prof.wins || 0}W-${prof.losses || 0}L`;

  const cta = document.getElementById("dash-auth-cta");
  cta.textContent = state.user ? `Signed in as ${name} • Manage Account` : "Sign In / Register to Save Rank";

  renderUnitRadar();
}

// Auth Modal Logic
const authModal = document.getElementById("auth-modal");
const authError = document.getElementById("auth-error");

function openAuthModal() {
  authError.classList.add("hidden");
  document.getElementById("auth-logged-in-actions").classList.toggle("hidden", !state.user);
  authModal.classList.remove("hidden");
  document.getElementById("auth-username").focus();
}

document.getElementById("auth-open-btn").addEventListener("click", openAuthModal);
document.getElementById("dash-auth-cta").addEventListener("click", openAuthModal);
document.getElementById("auth-cancel-btn").addEventListener("click", () => authModal.classList.add("hidden"));

document.querySelectorAll(".modal-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.authMode = tab.dataset.authTab;
    document.querySelectorAll(".modal-tab").forEach((t) => t.classList.toggle("active", t === tab));
    document.getElementById("auth-submit-btn").textContent =
      state.authMode === "login" ? "Sign In" : "Create Account";
    authError.classList.add("hidden");
  });
});

document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  authError.classList.add("hidden");
  const username = document.getElementById("auth-username").value.trim();
  const password = document.getElementById("auth-password").value;
  try {
    const endpoint = state.authMode === "login" ? "/api/auth/login" : "/api/auth/register";
    const data = await api(endpoint, {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    state.token = data.token;
    state.user = data.user;
    state.playerName = data.user.name;
    localStorage.setItem("cse306_auth_token", data.token);
    localStorage.setItem("cse306_player_name", data.user.name);
    if (data.user.masteredTopics && Object.keys(data.user.masteredTopics).length) {
      state.masteredTopics = { ...state.masteredTopics, ...data.user.masteredTopics };
      localStorage.setItem("cse306_mastered", JSON.stringify(state.masteredTopics));
    }
    if (data.user.completedLabs && Object.keys(data.user.completedLabs).length) {
      state.completedLabs = { ...state.completedLabs, ...data.user.completedLabs };
      localStorage.setItem("cse306_labs_done", JSON.stringify(state.completedLabs));
    }
    authModal.classList.add("hidden");
    renderPlayerHeaderAndProfile();
    if (state.syllabus) renderSyllabusUnits();
    renderLabMissions();
    sendPresence(`Signed in as ${state.playerName}`);
    playTone("ok");
  } catch (err) {
    authError.textContent = err.message;
    authError.classList.remove("hidden");
    playTone("bad");
  }
});

document.getElementById("auth-logout-btn").addEventListener("click", () => {
  state.token = "";
  state.user = null;
  state.playerName = "Guest-" + Math.floor(100 + Math.random() * 899);
  localStorage.removeItem("cse306_auth_token");
  localStorage.setItem("cse306_player_name", state.playerName);
  authModal.classList.add("hidden");
  renderPlayerHeaderAndProfile();
  sendPresence("Browsing as Guest");
});

async function restoreSession() {
  if (!state.token) return;
  try {
    const data = await api("/api/auth/me");
    state.user = data.user;
    state.playerName = data.user.name;
    localStorage.setItem("cse306_player_name", data.user.name);
    if (data.user.masteredTopics) {
      state.masteredTopics = { ...state.masteredTopics, ...data.user.masteredTopics };
      localStorage.setItem("cse306_mastered", JSON.stringify(state.masteredTopics));
    }
    if (data.user.completedLabs) {
      state.completedLabs = { ...state.completedLabs, ...data.user.completedLabs };
      localStorage.setItem("cse306_labs_done", JSON.stringify(state.completedLabs));
    }
  } catch {
    state.token = "";
    localStorage.removeItem("cse306_auth_token");
  }
}

async function syncProgressToServer() {
  if (!state.token) return;
  try {
    await api("/api/profile/sync", {
      method: "POST",
      body: JSON.stringify({
        masteredTopics: state.masteredTopics,
        completedLabs: state.completedLabs,
      }),
    });
  } catch {
    // ignore background sync fail
  }
}

// ==================== REAL-TIME SSE & PRESENCE ====================
async function sendPresence(activity = "Practicing CSE306") {
  try {
    await api("/api/presence", {
      method: "POST",
      body: JSON.stringify({ clientId: state.clientId, playerName: state.playerName, activity }),
    });
  } catch {
    // ignore
  }
}

function connectSSE() {
  const dot = document.getElementById("sse-dot");
  const es = new EventSource(`${API_BASE}/api/stream`);
  es.onopen = () => dot.classList.remove("offline");
  es.onerror = () => dot.classList.add("offline");

  es.addEventListener("init", (e) => {
    const data = JSON.parse(e.data);
    state.leaderboard = data.leaderboard || [];
    state.events = data.events || [];
    state.presence = data.presence || { onlineCount: 1, users: [] };
    state.stats = data.stats || {};
    state.openBattles = data.battles || [];
    renderAllLiveViews();
  });

  es.addEventListener("leaderboard", (e) => {
    const data = JSON.parse(e.data);
    if (data.leaderboard) state.leaderboard = data.leaderboard;
    if (data.stats) state.stats = data.stats;
    if (data.event) state.events = [data.event, ...state.events].slice(0, 30);
    // Keep authenticated user profile fresh
    if (state.user) {
      const updatedMe = state.leaderboard.find((p) => p.name.toLowerCase() === state.user.name.toLowerCase());
      if (updatedMe) state.user = { ...state.user, ...updatedMe };
    }
    renderAllLiveViews();
  });

  es.addEventListener("presence", (e) => {
    state.presence = JSON.parse(e.data);
    renderPresence();
  });

  es.addEventListener("battles", (e) => {
    const data = JSON.parse(e.data);
    state.openBattles = data.battles || [];
    renderOpenBattles();
  });

  es.addEventListener("battle_update", (e) => {
    const data = JSON.parse(e.data);
    if (data.cancelled && state.battle && state.battle.roomCode === data.roomCode) {
      state.battle = null;
      document.getElementById("battle-stage").classList.add("hidden");
      return;
    }
    if (data.battle && state.battle && state.battle.roomCode === data.battle.roomCode) {
      state.battle = data.battle;
      renderBattleStage();
    }
  });
}

function renderPresence() {
  document.getElementById("online-count").textContent = `${state.presence.onlineCount || 1} online`;
  const box = document.getElementById("presence-users");
  if (!box) return;
  const users = state.presence.users || [];
  box.innerHTML = users.length
    ? users.map((u) => `<span class="presence-tag">🟢 ${escHtml(u.name)} — ${escHtml(u.activity)}</span>`).join("")
    : `<span class="muted">Connected live.</span>`;
}

function renderAllLiveViews() {
  renderPlayerHeaderAndProfile();
  renderPresence();
  renderLeaderboard();
  renderTicker();
  renderOpenBattles();
}

function renderTicker() {
  const el = document.getElementById("live-ticker");
  if (!state.events.length) {
    el.textContent = "Live arena ready — solve a question or challenge a friend in 1v1!";
    return;
  }
  const latest = state.events[0];
  el.innerHTML = `<strong>${escHtml(latest.playerName)}</strong> ${escHtml(latest.summary)} <span class="muted">(${relTime(latest.createdAt)})</span>`;
}

function renderLeaderboard() {
  // Top-3 Podium on Dashboard
  const podium = document.getElementById("dash-podium");
  const top3 = state.leaderboard.slice(0, 3);
  const ordered = [top3[1], top3[0], top3[2]]; // silver left, gold center, bronze right
  const medals = ["🥈", "🥇", "🥉"];
  const classes = ["p2", "p1", "p3"];
  podium.innerHTML = top3.length
    ? ordered
        .map((p, idx) =>
          p
            ? `<div class="podium-slot ${classes[idx]}">
                <div class="podium-medal">${medals[idx]}</div>
                <div class="podium-name">${escHtml(p.name)}</div>
                <div class="podium-elo">${p.elo || 1000} ELO</div>
              </div>`
            : `<div class="podium-slot ${classes[idx]}"><div class="podium-medal">${medals[idx]}</div><div class="podium-name muted">—</div></div>`
        )
        .join("")
    : `<div class="muted" style="grid-column:1/4">No contenders yet — play a round!</div>`;

  // Mini board (ranks 1-5)
  const mini = document.getElementById("mini-leaderboard");
  const top5 = state.leaderboard.slice(0, 5);
  mini.innerHTML = top5
    .map((p) => {
      const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
      return `<div class="mini-row ${isMe ? "me" : ""}">
        <span><strong>#${p.rank}</strong> ${p.tier?.badge || "🔰"} ${escHtml(p.name)}</span>
        <span><strong>${p.elo || 1000}</strong> <small class="muted">(${p.totalScore} pts)</small></span>
      </div>`;
    })
    .join("");

  // Full board
  const tbody = document.getElementById("full-leaderboard-body");
  tbody.innerHTML = state.leaderboard.length
    ? state.leaderboard
        .map((p) => {
          const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
          const tier = p.tier || getTierInfo(p.elo || 1000);
          return `<tr class="${isMe ? "me" : ""}">
            <td>#${p.rank}</td>
            <td><strong>${escHtml(p.name)}</strong> ${p.isRegistered ? "✓" : ""} ${isMe ? '<span class="q-tag">YOU</span>' : ""}</td>
            <td>${tier.badge} ${tier.name} (<strong>${p.elo || 1000}</strong>)</td>
            <td><strong>${p.totalScore}</strong></td>
            <td>${p.wins || 0}W / ${p.losses || 0}L</td>
            <td>${p.accuracy}%</td>
            <td>🔥 ${p.bestStreak}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="7" class="muted">No scores recorded yet.</td></tr>`;

  const s = state.stats || {};
  document.getElementById("global-stats-row").innerHTML = `
    <span class="stat-badge">Accounts: <strong>${s.registeredUsers || 0}</strong></span>
    <span class="stat-badge">Solved: <strong>${s.totalSolved || 0}</strong></span>
    <span class="stat-badge">Live Battles: <strong>${s.activeBattles || 0}</strong></span>
  `;

  document.getElementById("live-feed-list").innerHTML = state.events
    .map(
      (ev) => `<div class="feed-item ${ev.eventType === "set_completed" || ev.eventType === "battle_finished" ? "set" : ""}">
      <strong>${escHtml(ev.playerName)}</strong> ${escHtml(ev.summary)}
      <div class="muted" style="font-size:0.74rem">${relTime(ev.createdAt)}</div>
    </div>`
    )
    .join("");
}

// ==================== UNIT MASTERY RADAR CHART ====================
function renderUnitRadar() {
  const svg = document.getElementById("unit-radar-svg");
  const barsEl = document.getElementById("unit-bars-list");
  if (!svg || !barsEl) return;

  const prof = getActiveProfile();
  const unitScores = prof.unitScores || {};
  const units = [
    { id: "unit-1", label: "Unit I" },
    { id: "unit-2", label: "Unit II" },
    { id: "unit-3", label: "Unit III" },
    { id: "unit-4", label: "Unit IV" },
    { id: "unit-5", label: "Unit V" },
    { id: "unit-6", label: "Unit VI" },
  ];

  const vals = units.map((u) => {
    const us = unitScores[u.id] || { solved: 0, attempted: 0 };
    const acc = us.attempted > 0 ? us.solved / us.attempted : 0;
    const volumeBoost = Math.min(1, us.solved / 8);
    return Math.max(0.12, Math.min(1, acc * 0.65 + volumeBoost * 0.35));
  });

  const cx = 130, cy = 115, rMax = 78;
  const pt = (i, r) => {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };

  let gridHtml = "";
  [0.33, 0.66, 1].forEach((f) => {
    const poly = units.map((_, i) => pt(i, rMax * f).map((v) => v.toFixed(1)).join(",")).join(" ");
    gridHtml += `<polygon points="${poly}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>`;
  });
  units.forEach((u, i) => {
    const [x2, y2] = pt(i, rMax);
    const [lx, ly] = pt(i, rMax + 18);
    gridHtml += `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(255,255,255,0.1)"/>`;
    gridHtml += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" fill="#8fa1c4" font-size="11" font-weight="700">${u.label}</text>`;
  });

  const dataPoly = vals.map((v, i) => pt(i, rMax * v).map((n) => n.toFixed(1)).join(",")).join(" ");
  svg.innerHTML = `
    ${gridHtml}
    <polygon points="${dataPoly}" fill="rgba(0, 240, 255, 0.22)" stroke="#00f0ff" stroke-width="2"/>
    ${vals
      .map((v, i) => {
        const [px, py] = pt(i, rMax * v);
        return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4" fill="#a855f7" stroke="#fff" stroke-width="1.2"/>`;
      })
      .join("")}
  `;

  barsEl.innerHTML = units
    .map((u, idx) => {
      const us = unitScores[u.id] || { solved: 0, attempted: 0 };
      const pct = us.attempted > 0 ? Math.round((us.solved / us.attempted) * 100) : 0;
      return `<div class="unit-bar-row">
        <div class="unit-bar-label"><span>${u.label}</span><span class="muted">${us.solved} solved (${pct}%)</span></div>
        <div class="progress-track" style="height:6px;margin:0"><div class="progress-fill" style="width:${Math.max(4, Math.round(vals[idx] * 100))}%"></div></div>
      </div>`;
    })
    .join("");
}

// ==================== INTERACTIVE TOPOLOGY INSPECTOR ====================
const TOPO_INFO = {
  host: {
    title: "Host PC (TCP/IP Stack, Physical & Transport)",
    desc: "Covers Units I, II & V: OSI encapsulation, Nyquist/Shannon, Hamming/CRC, TCP 3-way handshake & congestion control.",
    unit: "unit-5",
  },
  switch: {
    title: "L2 Link-Layer Switch (MAC Sublayer & Framing)",
    desc: "Covers Units II & III: Ethernet IEEE 802.3 frames, MAC table forwarding, Pure/Slotted ALOHA & CSMA/CD.",
    unit: "unit-3",
  },
  router: {
    title: "L3 Core Router (IPv4/IPv6, Subnetting & Routing)",
    desc: "Covers Units III & IV: Classful/CIDR/VLSM subnetting, IPv4 fragmentation, NAT/PAT, Distance Vector & Dijkstra.",
    unit: "unit-4",
  },
  server: {
    title: "Application & Wireless Endpoint (DNS, Mail, FTP, Wi-Fi)",
    desc: "Covers Unit VI: DNS recursive/iterative queries, SMTP/POP3/IMAP4, FTP active/passive, 802.11a/b/g/n & Bluetooth.",
    unit: "unit-6",
  },
};
let activeTopoUnit = "unit-5";
document.querySelectorAll(".topo-node").forEach((node) => {
  node.addEventListener("click", () => {
    const key = node.dataset.topoNode;
    const info = TOPO_INFO[key];
    if (!info) return;
    document.querySelectorAll(".topo-node").forEach((n) => n.classList.toggle("active", n === node));
    document.getElementById("topo-title").textContent = info.title;
    document.getElementById("topo-desc").textContent = info.desc;
    activeTopoUnit = info.unit;
  });
});
document.getElementById("topo-practice-btn").addEventListener("click", () => {
  document.querySelectorAll("#gen-units input").forEach((cb) => (cb.checked = cb.value === activeTopoUnit));
  switchTab("generator");
  startGeneratedSet(false);
});

// ==================== DASHBOARD QUICK LAUNCH & FLASH QUESTION ====================
document.getElementById("ql-theory").addEventListener("click", () => {
  document.getElementById("gen-mode").value = "theory";
  switchTab("generator");
  startGeneratedSet(false);
});
document.getElementById("ql-formula").addEventListener("click", () => {
  document.getElementById("gen-mode").value = "formula";
  switchTab("generator");
  startGeneratedSet(false);
});
document.getElementById("ql-lpu").addEventListener("click", () => {
  document.getElementById("gen-mode").value = "lpu-exam";
  switchTab("generator");
  startGeneratedSet(false);
});
document.getElementById("ql-battle").addEventListener("click", () => {
  switchTab("battles");
  runRankedMatchmake();
});

async function loadFlashQuestion() {
  const box = document.getElementById("dash-flash-content");
  try {
    const data = await api("/api/sets/generate", {
      method: "POST",
      body: JSON.stringify({
        units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
        mode: "lpu-exam",
        difficulty: "easy",
        count: 5,
      }),
    });
    state.flashSet = data;
    state.flashIdx = 0;
    renderFlashQuestion();
  } catch {
    box.textContent = "Could not load flash question.";
  }
}

function renderFlashQuestion() {
  const box = document.getElementById("dash-flash-content");
  if (!state.flashSet || !state.flashSet.questions.length) return;
  const q = state.flashSet.questions[state.flashIdx % state.flashSet.questions.length];
  if (!q.options) {
    state.flashIdx++;
    if (state.flashIdx < state.flashSet.questions.length) return renderFlashQuestion();
  }
  box.innerHTML = `
    <div style="font-size:0.78rem;color:var(--muted);margin-bottom:4px">${escHtml(q.unit.toUpperCase())} • ${escHtml(q.topic)}</div>
    <p style="margin:0 0 10px;font-weight:600;font-size:0.95rem">${escHtml(q.prompt)}</p>
    <div class="options-grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">
      ${(q.options || [])
        .map((opt) => `<button class="option-btn flash-opt" data-opt="${escHtml(opt)}">${escHtml(opt)}</button>`)
        .join("")}
    </div>
    <div id="dash-flash-fb" class="hidden"></div>
  `;

  box.querySelectorAll(".flash-opt").forEach((btn) => {
    btn.addEventListener("click", async () => {
      box.querySelectorAll(".flash-opt").forEach((b) => (b.disabled = true));
      try {
        const res = await api("/api/sets/check-answer", {
          method: "POST",
          body: JSON.stringify({
            setId: state.flashSet.setId,
            seed: state.flashSet.seed,
            questionId: q.id,
            answer: btn.dataset.opt,
            playerName: state.playerName,
            elapsedMs: 5000,
            recordScore: true,
          }),
        });
        playTone(res.correct ? "ok" : "bad");
        btn.classList.add(res.correct ? "correct" : "wrong");
        const fb = document.getElementById("dash-flash-fb");
        fb.className = `feedback-box ${res.correct ? "ok" : "bad"}`;
        fb.innerHTML = `<strong>${res.correct ? `+${res.pointsAwarded} pts!` : `Answer: ${escHtml(res.correctAnswer)}`}</strong> — ${escHtml(res.explanation)}`;
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

document.getElementById("dash-flash-next").addEventListener("click", () => {
  if (state.flashSet && state.flashIdx + 1 < state.flashSet.questions.length) {
    state.flashIdx++;
    renderFlashQuestion();
  } else {
    loadFlashQuestion();
  }
});

// ==================== 1v1 & MULTIPLAYER BATTLES ====================
function renderOpenBattles() {
  const myKey = state.playerName.trim().toLowerCase();
  const html = state.openBattles.length
    ? state.openBattles
        .map((b) => {
          const isMember = b.participants.some((p) => p.nameKey === myKey);
          const isHost = b.hostKey === myKey;
          const canCancel = isMember && b.status === "waiting";
          return `<div class="lobby-item">
            <div>
              <strong>${escHtml(b.roomCode)}</strong>
              <span class="q-tag">${escHtml((b.params?.mode || "lpu").toUpperCase())}</span>
              <div class="muted" style="font-size:0.75rem">
                ${b.targetTier?.badge || "🔰"} ~${b.targetElo} ELO • ${b.participants.length}/${b.maxPlayers} • ${b.status.toUpperCase()}
              </div>
            </div>
            <div class="lobby-actions">
              ${
                isMember
                  ? `<button class="btn-neon-sm reenter-lobby-btn" data-room="${escHtml(b.roomCode)}">Open</button>`
                  : `<button class="btn-neon-sm join-lobby-btn" data-room="${escHtml(b.roomCode)}">Join</button>`
              }
              ${
                canCancel
                  ? `<button class="btn-danger-sm cancel-lobby-btn" data-room="${escHtml(b.roomCode)}">${isHost ? "Cancel" : "Leave"}</button>`
                  : ""
              }
            </div>
          </div>`;
        })
        .join("")
    : `<p class="muted">No open battles right now. Start a Ranked Quick Match or Create Room!</p>`;

  document.getElementById("dash-open-battles").innerHTML = html;
  document.getElementById("battle-lobbies-list").innerHTML = html;

  document.querySelectorAll(".join-lobby-btn").forEach((btn) => {
    btn.addEventListener("click", () => joinBattleByCode(btn.dataset.room));
  });
  document.querySelectorAll(".reenter-lobby-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const data = await api(`/api/battles/${encodeURIComponent(btn.dataset.room)}`);
      switchTab("battles");
      enterBattleRoom(data.battle);
    });
  });
  document.querySelectorAll(".cancel-lobby-btn").forEach((btn) => {
    btn.addEventListener("click", () => cancelBattleRoom(btn.dataset.room));
  });
}

async function cancelBattleRoom(roomCode) {
  try {
    const res = await api("/api/battles/cancel", {
      method: "POST",
      body: JSON.stringify({ roomCode, playerName: state.playerName }),
    });
    if (state.battle && state.battle.roomCode === roomCode) {
      state.battle = res.battle || null;
      if (!state.battle) {
        document.getElementById("battle-stage").classList.add("hidden");
      } else {
        renderBattleStage();
      }
    }
  } catch (err) {
    alert(err.message);
  }
}

async function runRankedMatchmake() {
  try {
    const mode = document.getElementById("bat-mode").value;
    const count = Number(document.getElementById("bat-count").value);
    const res = await api("/api/battles/matchmake", {
      method: "POST",
      body: JSON.stringify({ playerName: state.playerName, mode, count }),
    });
    enterBattleRoom(res.battle);
    sendPresence(`In Ranked Battle ${res.battle.roomCode}`);
  } catch (err) {
    alert(err.message);
  }
}

document.getElementById("bat-matchmake-btn").addEventListener("click", runRankedMatchmake);

document.getElementById("bat-create-btn").addEventListener("click", async () => {
  try {
    const mode = document.getElementById("bat-mode").value;
    const count = Number(document.getElementById("bat-count").value);
    const maxPlayers = Number(document.getElementById("bat-max-players").value);
    const res = await api("/api/battles/create", {
      method: "POST",
      body: JSON.stringify({ playerName: state.playerName, mode, count, maxPlayers, isRanked: true }),
    });
    enterBattleRoom(res.battle);
  } catch (err) {
    alert(err.message);
  }
});

async function joinBattleByCode(code) {
  try {
    const res = await api("/api/battles/join", {
      method: "POST",
      body: JSON.stringify({ roomCode: code, playerName: state.playerName }),
    });
    switchTab("battles");
    enterBattleRoom(res.battle);
  } catch (err) {
    alert(err.message);
  }
}

document.getElementById("bat-join-btn").addEventListener("click", () => {
  const code = document.getElementById("bat-join-code").value.trim();
  if (!code) return alert("Enter a Room Code (e.g. BAT-4A9F).");
  joinBattleByCode(code);
});

document.getElementById("bat-copy-code").addEventListener("click", () => {
  if (!state.battle) return;
  navigator.clipboard?.writeText(state.battle.roomCode);
  document.getElementById("bat-copy-code").textContent = "Copied!";
  setTimeout(() => (document.getElementById("bat-copy-code").textContent = "Copy Code"), 1500);
});

document.getElementById("bat-start-btn").addEventListener("click", async () => {
  if (!state.battle) return;
  try {
    const res = await api("/api/battles/start", {
      method: "POST",
      body: JSON.stringify({ roomCode: state.battle.roomCode, playerName: state.playerName }),
    });
    state.battle = res.battle;
    state.battleQStartedAt = Date.now();
    renderBattleStage();
  } catch (err) {
    alert(err.message);
  }
});

document.getElementById("bat-finish-btn").addEventListener("click", async () => {
  if (!state.battle) return;
  const res = await api("/api/battles/finish", {
    method: "POST",
    body: JSON.stringify({ roomCode: state.battle.roomCode }),
  });
  state.battle = res.battle;
  renderBattleStage();
});

document.getElementById("bat-cancel-btn").addEventListener("click", async () => {
  if (!state.battle) return;
  await cancelBattleRoom(state.battle.roomCode);
});

function enterBattleRoom(battle) {
  state.battle = battle;
  state.battleIdx = 0;
  state.battleAnswers = {};
  state.battleQStartedAt = Date.now();
  if (state.battleTimerInterval) clearInterval(state.battleTimerInterval);
  state.battleTimerInterval = setInterval(() => {
    if (!state.battle || state.battle.status !== "active" || !state.battle.startedAt) return;
    document.getElementById("bat-timer").textContent = fmtTime(Date.now() - state.battle.startedAt);
  }, 1000);
  document.getElementById("battle-stage").classList.remove("hidden");
  renderBattleStage();
  document.getElementById("battle-stage").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderBattleStage() {
  const b = state.battle;
  if (!b) return;
  document.getElementById("bat-room-badge").textContent = `ROOM: ${b.roomCode}`;
  document.getElementById("bat-status-tag").textContent = b.status.toUpperCase();

  const isHost = b.hostKey === state.playerName.trim().toLowerCase();
  const isMember = b.participants.some((p) => p.nameKey === state.playerName.trim().toLowerCase());
  document.getElementById("bat-start-btn").classList.toggle("hidden", !(b.status === "waiting" && isHost && b.participants.length >= 2));
  const cancelBtn = document.getElementById("bat-cancel-btn");
  cancelBtn.classList.toggle("hidden", !(b.status === "waiting" && isMember));
  cancelBtn.textContent = isHost ? "Cancel Room" : "Leave Room";
  document.getElementById("bat-finish-btn").classList.toggle("hidden", b.status !== "active");

  // Clash Bars
  const totalQ = b.totalQuestions || (b.questions ? b.questions.length : 8);
  document.getElementById("clash-bars").innerHTML = b.participants
    .map((p) => {
      const isMe = p.nameKey === state.playerName.trim().toLowerCase();
      const prog = Math.round((p.answeredCount / Math.max(1, totalQ)) * 100);
      return `<div class="clash-player-card ${isMe ? "me" : ""}">
        <div class="clash-player-top">
          <strong>${p.tier?.badge || "🔰"} ${escHtml(p.name)} ${isMe ? "(YOU)" : ""}</strong>
          <span style="font-family:var(--mono);color:var(--cyan)">${p.score} pts</span>
        </div>
        <div class="progress-track" style="height:7px;margin:0 0 4px">
          <div class="progress-fill ${isMe ? "" : "neon-lime"}" style="width:${prog}%"></div>
        </div>
        <div class="muted" style="font-size:0.75rem">${p.answeredCount}/${totalQ} answered • ${p.correctCount} correct • ELO ${p.eloAfter ?? p.eloBefore}</div>
      </div>`;
    })
    .join("");

  const qArea = document.getElementById("bat-question-area");
  const resArea = document.getElementById("bat-results-area");

  if (b.status === "waiting") {
    resArea.classList.add("hidden");
    qArea.innerHTML = `
      <div style="text-align:center;padding:20px">
        <h3>Waiting for Opponent to Join Room <code>${escHtml(b.roomCode)}</code>...</h3>
        <p class="muted">Target Match Level: ${b.targetTier?.badge || "🔰"} ~${b.targetElo} ELO • Track: ${escHtml(b.params?.mode || "lpu-exam")} • ${totalQ} Questions</p>
        <p class="muted">Share room code <strong>${escHtml(b.roomCode)}</strong> — battle auto-starts when the 2nd player joins a 1v1!</p>
      </div>
    `;
    return;
  }

  if (b.status === "finished") {
    qArea.innerHTML = "";
    resArea.classList.remove("hidden");
    const winner = b.participants[0];
    resArea.innerHTML = `
      <div class="feedback-box ok">
        <h3>🏆 Battle Complete! Winner: ${escHtml(winner?.name || "—")} (${winner?.score || 0} pts)</h3>
        <div style="margin-top:10px">
          ${b.participants
            .map((p, idx) => {
              const delta = p.eloAfter != null ? p.eloAfter - p.eloBefore : 0;
              const deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
              return `<div class="mini-row">
                <span><strong>#${idx + 1}</strong> ${escHtml(p.name)} (${p.correctCount}/${totalQ} correct)</span>
                <span><strong>${p.score} pts</strong> • ELO ${p.eloBefore} → <strong>${p.eloAfter ?? p.eloBefore}</strong> (${deltaStr})</span>
              </div>`;
            })
            .join("")}
        </div>
      </div>
    `;
    return;
  }

  resArea.classList.add("hidden");
  const qs = b.questions || [];
  if (state.battleIdx >= qs.length) {
    qArea.innerHTML = `<div style="text-align:center;padding:18px">
      <h3>You finished all ${qs.length} questions!</h3>
      <p class="muted">Waiting for other player(s) to complete, or click "End &amp; Score Match" if someone disconnected.</p>
    </div>`;
    return;
  }

  const q = qs[state.battleIdx];
  const answeredObj = state.battleAnswers[q.id];
  qArea.innerHTML = `
    <div class="q-meta">
      <span class="q-tag">Q ${state.battleIdx + 1} / ${qs.length}</span>
      <span class="q-tag">${escHtml(q.unit.toUpperCase())}</span>
      <span class="q-tag">${escHtml(q.topic)}</span>
    </div>
    <p class="q-prompt">${escHtml(q.prompt)}</p>
    ${
      q.options
        ? `<div class="options-grid">
            ${q.options
              .map((opt) => {
                let cls = "option-btn bat-opt";
                if (answeredObj) {
                  if (opt === answeredObj.correctAnswer) cls += " correct";
                  else if (opt === answeredObj.userAnswer && !answeredObj.correct) cls += " wrong";
                }
                return `<button class="${cls}" data-opt="${escHtml(opt)}" ${answeredObj ? "disabled" : ""}>${escHtml(opt)}</button>`;
              })
              .join("")}
          </div>`
        : `<div class="inline-group">
            <input type="text" id="bat-text-in" class="input" placeholder="Enter exact answer..." ${answeredObj ? "disabled" : ""} />
            <button class="btn-primary" id="bat-text-submit" ${answeredObj ? "disabled" : ""}>Lock In</button>
          </div>`
    }
    ${
      answeredObj
        ? `<div class="feedback-box ${answeredObj.correct ? "ok" : "bad"}">
            <strong>${answeredObj.correct ? `✅ +${answeredObj.pointsEarned} battle pts!` : `❌ Answer: ${escHtml(answeredObj.correctAnswer)}`}</strong>
            <p style="margin:6px 0 0">${escHtml(answeredObj.explanation)}</p>
            <button class="btn-primary" id="bat-next-q" style="margin-top:8px">Next Question →</button>
          </div>`
        : ""
    }
  `;

  async function lockBattleAnswer(ans) {
    const elapsedMs = Date.now() - state.battleQStartedAt;
    try {
      const res = await api("/api/battles/answer", {
        method: "POST",
        body: JSON.stringify({
          roomCode: b.roomCode,
          playerName: state.playerName,
          questionId: q.id,
          answer: ans,
          elapsedMs,
        }),
      });
      playTone(res.correct ? "ok" : "bad");
      state.battleAnswers[q.id] = { ...res, userAnswer: ans };
      state.battle = res.battle;
      renderBattleStage();
    } catch (err) {
      alert(err.message);
    }
  }

  qArea.querySelectorAll(".bat-opt").forEach((btn) => {
    btn.addEventListener("click", () => lockBattleAnswer(btn.dataset.opt));
  });
  const txtBtn = document.getElementById("bat-text-submit");
  if (txtBtn) {
    txtBtn.addEventListener("click", () => {
      const val = document.getElementById("bat-text-in").value.trim();
      if (val) lockBattleAnswer(val);
    });
  }
  const nextBtn = document.getElementById("bat-next-q");
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      state.battleIdx++;
      state.battleQStartedAt = Date.now();
      renderBattleStage();
    });
  }
}

// ==================== QUESTION SET GENERATOR & PRACTICE ARENA ====================
function getSelectedGenUnits() {
  return Array.from(document.querySelectorAll("#gen-units input:checked")).map((i) => i.value);
}

document.getElementById("toggle-formula-sheet-btn").addEventListener("click", () => {
  document.getElementById("formula-sheet-card").classList.toggle("hidden");
});

async function loadFormulas() {
  const data = await api("/api/formulas");
  state.formulas = data.formulas || [];
  document.getElementById("formula-sheet-list").innerHTML = state.formulas
    .map(
      (u) => `<div class="formula-unit-box">
      <h4>${escHtml(u.unitTitle)}</h4>
      ${u.formulas
        .map(
          (f) => `<div class="formula-row">
          <strong>${escHtml(f.name)}</strong>
          <code class="formula-expr">${escHtml(f.expr)}</code>
          <span class="muted" style="font-size:0.76rem">${escHtml(f.note)}</span>
        </div>`
        )
        .join("")}
    </div>`
    )
    .join("");
}

async function startGeneratedSet(loadExisting = false) {
  const units = getSelectedGenUnits();
  if (!units.length) return alert("Select at least one unit.");
  const count = Number(document.getElementById("gen-count").value);
  const difficulty = document.getElementById("gen-difficulty").value;
  const mode = document.getElementById("gen-mode").value;
  const evalMode = document.getElementById("gen-eval-mode").value;
  const seed = document.getElementById("gen-seed").value.trim() || null;

  const data = await api("/api/sets/generate", {
    method: "POST",
    body: JSON.stringify({ units, count, difficulty, mode, seed, loadExisting }),
  });

  if (state.timerInterval) clearInterval(state.timerInterval);
  state.quiz = {
    setId: data.setId,
    seed: data.seed,
    questions: data.questions,
    evalMode,
    idx: 0,
    answers: {},
    feedback: {},
    showHint: {},
    sessionScore: 0,
    startedAt: Date.now(),
    qStartedAt: Date.now(),
    submitted: false,
  };

  document.getElementById("quiz-arena").classList.remove("hidden");
  document.getElementById("quiz-summary").classList.add("hidden");
  document.getElementById("active-seed-badge").textContent = `SET: ${data.seed}`;
  sendPresence(`Practicing ${mode} (${data.seed})`);

  state.timerInterval = setInterval(() => {
    if (!state.quiz || state.quiz.submitted) return;
    document.getElementById("quiz-timer").textContent = fmtTime(Date.now() - state.quiz.startedAt);
  }, 1000);

  renderActiveQuestion();
  document.getElementById("quiz-arena").scrollIntoView({ behavior: "smooth", block: "start" });
}

document.getElementById("generate-btn").addEventListener("click", () => startGeneratedSet(false));
document.getElementById("load-seed-btn").addEventListener("click", () => {
  const seed = document.getElementById("gen-seed").value.trim();
  if (!seed) return alert("Enter a Set Code (e.g. CN-4F8A12).");
  startGeneratedSet(true);
});

document.getElementById("copy-seed-btn").addEventListener("click", () => {
  if (!state.quiz) return;
  navigator.clipboard?.writeText(state.quiz.seed);
  document.getElementById("copy-seed-btn").textContent = "Copied!";
  setTimeout(() => (document.getElementById("copy-seed-btn").textContent = "Copy Code"), 1500);
});

function renderActiveQuestion() {
  const quiz = state.quiz;
  if (!quiz) return;
  const q = quiz.questions[quiz.idx];
  const total = quiz.questions.length;

  document.getElementById("quiz-progress-text").textContent = `Question ${quiz.idx + 1} of ${total}`;
  document.getElementById("quiz-progress-bar").style.width = `${((quiz.idx + 1) / total) * 100}%`;
  document.getElementById("quiz-session-score").textContent = `Session: ${quiz.sessionScore} pts`;

  const fb = quiz.feedback[q.id];
  const userAns = quiz.answers[q.id] || "";
  const isExam = quiz.evalMode === "exam";

  document.getElementById("check-q-btn").classList.toggle("hidden", isExam || Boolean(fb) || quiz.submitted);
  document.getElementById("submit-exam-btn").classList.toggle("hidden", quiz.submitted);
  document.getElementById("prev-q-btn").disabled = quiz.idx === 0;
  document.getElementById("next-q-btn").disabled = quiz.idx === total - 1;

  let answerUi = "";
  if (q.options && q.options.length) {
    answerUi = `<div class="options-grid">
      ${q.options
        .map((opt) => {
          let cls = "option-btn";
          if (userAns === opt) cls += " selected";
          if (fb) {
            if (opt === fb.correctAnswer) cls += " correct";
            else if (userAns === opt && !fb.correct) cls += " wrong";
          }
          return `<button type="button" class="${cls}" data-opt="${escHtml(opt)}" ${fb || quiz.submitted ? "disabled" : ""}>${escHtml(opt)}</button>`;
        })
        .join("")}
    </div>`;
  } else {
    answerUi = `<div class="inline-group">
      <input type="text" id="q-text-input" class="input" value="${escHtml(userAns)}" placeholder="Type exact answer${q.inputUnit ? ` (${q.inputUnit})` : ""}..." ${fb || quiz.submitted ? "disabled" : ""} />
    </div>`;
  }

  const hintHtml = quiz.showHint[q.id] && q.hint ? `<div class="hint-box">💡 <strong>Hint:</strong> ${escHtml(q.hint)}</div>` : "";
  const fbHtml = fb
    ? `<div class="feedback-box ${fb.correct ? "ok" : "bad"}">
        <strong>${fb.correct ? `✅ Correct! (+${fb.pointsAwarded} pts)` : `❌ Incorrect — Answer: ${escHtml(fb.correctAnswer)}`}</strong>
        <p style="margin:6px 0 0">${escHtml(fb.explanation)}</p>
      </div>`
    : "";

  document.getElementById("quiz-question-card").innerHTML = `
    <div class="q-meta">
      <span class="q-tag">${escHtml((q.category || "mixed").toUpperCase())}</span>
      <span class="q-tag">${escHtml(q.unit.toUpperCase())}</span>
      <span class="q-tag">${escHtml(q.topic)}</span>
      <span class="q-tag">${escHtml(q.difficulty)} • ${q.points} pts</span>
    </div>
    <p class="q-prompt">${escHtml(q.prompt)}</p>
    ${answerUi}
    ${hintHtml}
    ${fbHtml}
  `;

  document.querySelectorAll(".option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      quiz.answers[q.id] = btn.dataset.opt;
      renderActiveQuestion();
    });
  });

  const txtIn = document.getElementById("q-text-input");
  if (txtIn) {
    txtIn.addEventListener("input", (e) => {
      quiz.answers[q.id] = e.target.value;
    });
    txtIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !isExam) checkCurrentQuestion();
    });
  }
}

document.getElementById("prev-q-btn").addEventListener("click", () => {
  if (state.quiz && state.quiz.idx > 0) {
    state.quiz.idx--;
    state.quiz.qStartedAt = Date.now();
    renderActiveQuestion();
  }
});
document.getElementById("next-q-btn").addEventListener("click", () => {
  if (state.quiz && state.quiz.idx < state.quiz.questions.length - 1) {
    state.quiz.idx++;
    state.quiz.qStartedAt = Date.now();
    renderActiveQuestion();
  }
});
document.getElementById("hint-btn").addEventListener("click", () => {
  if (!state.quiz) return;
  state.quiz.showHint[state.quiz.questions[state.quiz.idx].id] = true;
  renderActiveQuestion();
});

async function checkCurrentQuestion() {
  const quiz = state.quiz;
  if (!quiz) return;
  const q = quiz.questions[quiz.idx];
  const ans = quiz.answers[q.id];
  if (!ans || !String(ans).trim()) return alert("Select or type an answer first.");
  try {
    const res = await api("/api/sets/check-answer", {
      method: "POST",
      body: JSON.stringify({
        setId: quiz.setId,
        seed: quiz.seed,
        questionId: q.id,
        answer: ans,
        playerName: state.playerName,
        elapsedMs: Date.now() - quiz.qStartedAt,
        recordScore: true,
      }),
    });
    playTone(res.correct ? "ok" : "bad");
    quiz.feedback[q.id] = res;
    quiz.sessionScore += res.pointsAwarded || 0;
    renderActiveQuestion();
  } catch (err) {
    alert(err.message);
  }
}
document.getElementById("check-q-btn").addEventListener("click", checkCurrentQuestion);

document.getElementById("submit-exam-btn").addEventListener("click", async () => {
  const quiz = state.quiz;
  if (!quiz || quiz.submitted) return;
  const elapsedMs = Date.now() - quiz.startedAt;
  const alreadyChecked = quiz.evalMode === "instant" && Object.keys(quiz.feedback).length === quiz.questions.length;
  try {
    const res = await api("/api/sets/submit", {
      method: "POST",
      body: JSON.stringify({
        setId: quiz.setId,
        seed: quiz.seed,
        answers: quiz.answers,
        playerName: state.playerName,
        elapsedMs,
        alreadyCheckedPerQuestion: alreadyChecked,
      }),
    });
    quiz.submitted = true;
    if (state.timerInterval) clearInterval(state.timerInterval);
    for (const r of res.results) {
      quiz.feedback[r.id] = {
        correct: r.correct,
        correctAnswer: r.correctAnswer,
        explanation: r.explanation,
        pointsAwarded: r.pointsEarned,
      };
    }
    renderActiveQuestion();
    const pct = res.totalCount ? Math.round((res.correctCount / res.totalCount) * 100) : 0;
    playTone(pct >= 60 ? "ok" : "bad");
    const sumEl = document.getElementById("quiz-summary");
    sumEl.classList.remove("hidden");
    sumEl.innerHTML = `<div class="feedback-box ${pct >= 60 ? "ok" : "bad"}" style="margin-top:16px">
      <h3>Set ${escHtml(res.seed)} Completed — ${res.correctCount}/${res.totalCount} (${pct}%)</h3>
      <p>Score: <strong>${res.score}/${res.maxScore}</strong> + Completion Bonus <strong>+${res.completionBonus} pts</strong> • Time: ${fmtTime(res.elapsedMs)}</p>
    </div>`;
  } catch (err) {
    alert(err.message);
  }
});

// ==================== SYLLABUS, TEXTBOOK BANK & FLASHCARDS ====================
document.querySelectorAll(".subtab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.getElementById("subtab-syl-tracker").classList.toggle("hidden", btn.dataset.subtab !== "syl-tracker");
    document.getElementById("subtab-tb-questions").classList.toggle("hidden", btn.dataset.subtab !== "tb-questions");
    document.getElementById("subtab-tb-flashcards").classList.toggle("hidden", btn.dataset.subtab !== "tb-flashcards");
  });
});

async function loadSyllabus() {
  const data = await api("/api/syllabus");
  state.syllabus = data.syllabus;
  state.chapters = data.chapters;

  const chSel = document.getElementById("tb-chapter");
  data.chapters.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = String(c.chapter);
    opt.textContent = `Ch ${c.chapter}: ${c.title}`;
    chSel.appendChild(opt);
  });

  document.getElementById("co-pills").innerHTML = state.syllabus.courseOutcomes
    .map((co) => `<div class="co-item"><strong>${escHtml(co.id)}:</strong> ${escHtml(co.text)}</div>`)
    .join("");
  renderSyllabusUnits();
}

function renderSyllabusUnits() {
  const container = document.getElementById("units-container");
  let totalTopics = 0;
  let masteredCount = 0;

  const unitCards = state.syllabus.units.map((u) => {
    const chSummaries = state.chapters.filter((c) => u.chapters.includes(c.chapter));
    const sectionsHtml = u.sections
      .map(
        (sec) => `<h4 style="margin:10px 0 4px;color:var(--cyan)">${escHtml(sec.name)}</h4>
      ${sec.topics
        .map((topic, idx) => {
          const key = `${u.id}:${sec.name}:${idx}`;
          totalTopics++;
          const checked = Boolean(state.masteredTopics[key]);
          if (checked) masteredCount++;
          return `<label class="topic-check"><input type="checkbox" data-topic-key="${escHtml(key)}" ${checked ? "checked" : ""} /><span>${escHtml(topic)}</span></label>`;
        })
        .join("")}`
      )
      .join("");

    const summariesHtml = chSummaries
      .map(
        (c) => `<details class="summary-details">
        <summary>Forouzan Ch ${c.chapter}: ${escHtml(c.title)} — Summary</summary>
        ${c.summary.map((p) => `<p>${escHtml(p)}</p>`).join("")}
      </details>`
      )
      .join("");

    return `<div class="bento-card">
      <div class="card-header">
        <div>
          <h3>${escHtml(u.number)}: ${escHtml(u.title)}</h3>
          <span class="q-tag">${escHtml(u.co.join(", "))} • Chapters ${u.chapters.join(", ")}</span>
        </div>
        <button class="btn-secondary practice-unit-btn" data-practice-unit="${escHtml(u.id)}">Practice</button>
      </div>
      ${sectionsHtml}
      ${summariesHtml}
    </div>`;
  });

  const labsHtml = state.syllabus.practicals
    .map(
      (lab) => `<div style="margin-bottom:10px">
      <strong style="color:var(--cyan)">${escHtml(lab.title)}</strong>
      ${lab.topics
        .map((t, i) => {
          const key = `lab:${lab.id}:${i}`;
          totalTopics++;
          const checked = Boolean(state.masteredTopics[key]);
          if (checked) masteredCount++;
          return `<label class="topic-check"><input type="checkbox" data-topic-key="${escHtml(key)}" ${checked ? "checked" : ""} /><span>${escHtml(t)}</span></label>`;
        })
        .join("")}
    </div>`
    )
    .join("");

  unitCards.push(`<div class="bento-card">
    <div class="card-header">
      <div><h3>Practicals &amp; Packet Tracer Experiments</h3><span class="q-tag">CLI, Routing, Servers &amp; IPv6</span></div>
      <button class="btn-secondary" id="open-cli-lab-btn">CLI Lab</button>
    </div>
    ${labsHtml}
  </div>`);

  container.innerHTML = unitCards.join("");
  document.getElementById("syllabus-progress-label").textContent = `${masteredCount} / ${totalTopics} topics mastered`;
  document.getElementById("syllabus-progress-bar").style.width = `${totalTopics ? (masteredCount / totalTopics) * 100 : 0}%`;

  container.querySelectorAll("input[data-topic-key]").forEach((cb) => {
    cb.addEventListener("change", () => {
      state.masteredTopics[cb.dataset.topicKey] = cb.checked;
      localStorage.setItem("cse306_mastered", JSON.stringify(state.masteredTopics));
      renderSyllabusUnits();
      syncProgressToServer();
    });
  });

  container.querySelectorAll(".practice-unit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetUnit = btn.dataset.practiceUnit;
      document.querySelectorAll("#gen-units input").forEach((cb) => (cb.checked = cb.value === targetUnit));
      switchTab("generator");
      startGeneratedSet(false);
    });
  });
  const openCliBtn = document.getElementById("open-cli-lab-btn");
  if (openCliBtn) openCliBtn.addEventListener("click", () => switchTab("labs"));
}

async function loadTextbookQuestions() {
  const params = new URLSearchParams({
    unit: document.getElementById("tb-unit").value,
    chapter: document.getElementById("tb-chapter").value,
    kind: document.getElementById("tb-kind").value,
    q: document.getElementById("tb-search").value.trim(),
    offset: String(state.tbOffset),
    limit: String(state.tbLimit),
  });
  const data = await api(`/api/textbook-questions?${params.toString()}`);
  state.tbTotal = data.total;
  document.getElementById("tb-count-label").textContent = `Showing ${data.items.length} of ${data.total} Forouzan Practice Set items`;
  document.getElementById("tb-page-info").textContent = `Page ${Math.floor(state.tbOffset / state.tbLimit) + 1} of ${Math.max(1, Math.ceil(data.total / state.tbLimit))}`;
  document.getElementById("tb-list").innerHTML = data.items
    .map(
      (item) => `<div class="tb-item">
        <div class="tb-item-head">
          <strong>${escHtml(item.id)} (${item.kind === "problem" ? "Problem" : "Review Question"})</strong>
          <span>Chapter ${item.chapter} • ${escHtml(item.units.join(", ").toUpperCase())}</span>
        </div>
        <div>${escHtml(item.prompt)}</div>
        ${item.subparts && item.subparts.length ? `<ol style="margin:6px 0 0 18px;color:var(--muted)">${item.subparts.map((s) => `<li>${escHtml(s)}</li>`).join("")}</ol>` : ""}
      </div>`
    )
    .join("");
}

["tb-unit", "tb-chapter", "tb-kind"].forEach((id) => {
  document.getElementById(id).addEventListener("change", () => {
    state.tbOffset = 0;
    loadTextbookQuestions();
  });
});
document.getElementById("tb-search").addEventListener("input", () => {
  state.tbOffset = 0;
  loadTextbookQuestions();
});
document.getElementById("tb-prev").addEventListener("click", () => {
  if (state.tbOffset >= state.tbLimit) {
    state.tbOffset -= state.tbLimit;
    loadTextbookQuestions();
  }
});
document.getElementById("tb-next").addEventListener("click", () => {
  if (state.tbOffset + state.tbLimit < state.tbTotal) {
    state.tbOffset += state.tbLimit;
    loadTextbookQuestions();
  }
});

async function loadFlashcards() {
  const unit = document.getElementById("fc-unit").value;
  const q = document.getElementById("fc-search").value.trim();
  const data = await api(`/api/glossary?unit=${encodeURIComponent(unit)}&q=${encodeURIComponent(q)}&limit=200`);
  state.fcItems = data.items;
  state.fcIndex = 0;
  renderFlashcard(false);
}

function renderFlashcard(showDef = false) {
  const items = state.fcItems;
  if (!items.length) {
    document.getElementById("fc-meta").textContent = "0 terms";
    document.getElementById("fc-term").textContent = "No matching terms";
    document.getElementById("fc-def").classList.add("hidden");
    return;
  }
  const card = items[state.fcIndex];
  document.getElementById("fc-meta").textContent = `Term ${state.fcIndex + 1} of ${items.length}${card.chapter ? ` • Forouzan Ch ${card.chapter}` : ""}`;
  document.getElementById("fc-term").textContent = card.term;
  document.getElementById("fc-def").textContent = card.definition;
  document.getElementById("fc-def").classList.toggle("hidden", !showDef);
}

document.getElementById("flashcard-box").addEventListener("click", () => document.getElementById("fc-def").classList.toggle("hidden"));
document.getElementById("fc-flip").addEventListener("click", () => document.getElementById("fc-def").classList.toggle("hidden"));
document.getElementById("fc-prev").addEventListener("click", () => {
  if (!state.fcItems.length) return;
  state.fcIndex = (state.fcIndex - 1 + state.fcItems.length) % state.fcItems.length;
  renderFlashcard(false);
});
document.getElementById("fc-next").addEventListener("click", () => {
  if (!state.fcItems.length) return;
  state.fcIndex = (state.fcIndex + 1) % state.fcItems.length;
  renderFlashcard(false);
});
document.getElementById("fc-shuffle").addEventListener("click", () => {
  state.fcItems.sort(() => Math.random() - 0.5);
  state.fcIndex = 0;
  renderFlashcard(false);
});
document.getElementById("fc-unit").addEventListener("change", loadFlashcards);
document.getElementById("fc-search").addEventListener("input", loadFlashcards);

// ==================== CLI LAB & CALCULATORS ====================
async function loadLabMissions() {
  const data = await api("/api/lab/missions");
  state.missions = data.missions;
  if (state.missions.length && !state.activeMissionId) state.activeMissionId = state.missions[0].id;
  renderLabMissions();
}

function renderLabMissions() {
  const list = document.getElementById("lab-missions-list");
  if (!list) return;
  list.innerHTML = state.missions
    .map((m) => {
      const done = Boolean(state.completedLabs[m.id]);
      const active = m.id === state.activeMissionId;
      return `<button type="button" class="mission-chip ${active ? "active" : ""} ${done ? "done" : ""}" data-mid="${m.id}">
        ${done ? "✅ " : ""}${escHtml(m.title)} (${m.points} pts)
      </button>`;
    })
    .join("");

  list.querySelectorAll(".mission-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeMissionId = btn.dataset.mid;
      renderLabMissions();
    });
  });

  const active = state.missions.find((m) => m.id === state.activeMissionId);
  if (active) {
    const progress = state.missionProgress[active.id] || new Set();
    const matchedCount = active.requiredCommands.filter((rc) => progress.has(rc.toLowerCase())).length;
    document.getElementById("active-mission-brief").innerHTML = `
      <strong>Mission: ${escHtml(active.title)}</strong> (${matchedCount}/${active.requiredCommands.length} steps)
      <p style="margin:6px 0">${escHtml(active.prompt)}</p>
      <div class="muted">Checklist: ${active.requiredCommands
        .map((c) => {
          const hit = progress.has(c.toLowerCase());
          return `<code style="color:${hit ? "var(--lime)" : "var(--muted)"};margin-right:8px">${hit ? "✓" : "○"} ${escHtml(c)}</code>`;
        })
        .join("")}</div>
    `;
  }
}

document.getElementById("terminal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("terminal-input");
  const cmd = input.value.trim();
  if (!cmd) return;
  input.value = "";

  const outEl = document.getElementById("terminal-output");
  outEl.textContent += `\nLab> ${cmd}\n`;
  const res = await api("/api/lab/exec", { method: "POST", body: JSON.stringify({ command: cmd }) });
  outEl.textContent += `${res.output}\n`;
  outEl.scrollTop = outEl.scrollHeight;

  const active = state.missions.find((m) => m.id === state.activeMissionId);
  if (active) {
    if (!state.missionProgress[active.id]) state.missionProgress[active.id] = new Set();
    const lowCmd = cmd.toLowerCase();
    for (const req of active.requiredCommands) {
      if (lowCmd === req.toLowerCase() || (res.matchedToken && res.matchedToken.toLowerCase() === req.toLowerCase())) {
        state.missionProgress[active.id].add(req.toLowerCase());
      }
    }
    const allDone = active.requiredCommands.every((rc) => state.missionProgress[active.id].has(rc.toLowerCase()));
    if (allDone && !state.completedLabs[active.id]) {
      state.completedLabs[active.id] = true;
      localStorage.setItem("cse306_labs_done", JSON.stringify(state.completedLabs));
      await api("/api/lab/complete", {
        method: "POST",
        body: JSON.stringify({ missionId: active.id, playerName: state.playerName }),
      });
      syncProgressToServer();
      playTone("ok");
      outEl.textContent += `\n🎉 MISSION COMPLETE! +${active.points} pts added to Live Leaderboard.\n`;
      outEl.scrollTop = outEl.scrollHeight;
    }
    renderLabMissions();
  }
});

function runCidrCalc() {
  const raw = document.getElementById("calc-cidr-input").value.trim();
  const out = document.getElementById("calc-cidr-out");
  const m = raw.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
  if (!m) return (out.textContent = "Format: A.B.C.D/prefix (e.g. 192.168.45.77/26)");
  const octs = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const prefix = Number(m[5]);
  if (octs.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) return (out.textContent = "Invalid IPv4/prefix.");
  const ipInt = (((octs[0] << 24) >>> 0) + (octs[1] << 16) + (octs[2] << 8) + octs[3]) >>> 0;
  const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const netInt = (ipInt & maskInt) >>> 0;
  const bcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
  const toIp = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  const total = Math.pow(2, 32 - prefix);
  const usable = prefix >= 31 ? total : Math.max(0, total - 2);
  out.textContent = [
    `Network   : ${toIp(netInt)}/${prefix}`,
    `Mask      : ${toIp(maskInt)}`,
    `Wildcard  : ${toIp(~maskInt >>> 0)}`,
    `First Host: ${prefix >= 31 ? toIp(netInt) : toIp(netInt + 1)}`,
    `Last Host : ${prefix >= 31 ? toIp(bcastInt) : toIp(bcastInt - 1)}`,
    `Broadcast : ${toIp(bcastInt)}`,
    `Usable IPs: ${usable} (Total: ${total})`,
  ].join("\n");
}
document.getElementById("calc-cidr-btn").addEventListener("click", runCidrCalc);

function runCrcCalc() {
  const data = document.getElementById("calc-crc-data").value.trim();
  const gen = document.getElementById("calc-crc-gen").value.trim();
  const out = document.getElementById("calc-crc-out");
  if (!/^[01]+$/.test(data) || !/^[01]+$/.test(gen) || gen.length < 2) {
    return (out.textContent = "Enter binary strings (0 and 1), generator >= 2 bits.");
  }
  const r = gen.length - 1;
  const work = (data + "0".repeat(r)).split("").map(Number);
  const g = gen.split("").map(Number);
  for (let i = 0; i <= work.length - g.length; i++) {
    if (work[i] === 1) for (let j = 0; j < g.length; j++) work[i + j] ^= g[j];
  }
  const rem = work.slice(work.length - r).join("");
  out.textContent = [
    `Appended (${r} zeros): ${data}${"0".repeat(r)}`,
    `CRC Remainder    : ${rem}`,
    `Transmitted Frame: ${data}${rem}`,
  ].join("\n");
}
document.getElementById("calc-crc-btn").addEventListener("click", runCrcCalc);

// ==================== BOOT ====================
(async function init() {
  await restoreSession();
  connectSSE();
  sendPresence("In Arena Hub");
  setInterval(() => sendPresence("Active in CSE306 Arena"), 25000);
  await Promise.all([
    loadSyllabus(),
    loadFormulas(),
    loadTextbookQuestions(),
    loadFlashcards(),
    loadLabMissions(),
    loadFlashQuestion(),
  ]);
  runCidrCalc();
  runCrcCalc();
  renderPlayerHeaderAndProfile();
})();
