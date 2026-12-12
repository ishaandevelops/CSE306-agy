const state = {
  clientId: localStorage.getItem("cse306_client_id") || "c-" + Math.random().toString(36).slice(2, 10),
  deviceId: localStorage.getItem("cse306_device_id") || "",
  token: localStorage.getItem("cse306_auth_token") || "",
  user: null,
  playerName: localStorage.getItem("cse306_player_name") || "Guest-" + Math.floor(100 + Math.random() * 899),
  masteredTopics: JSON.parse(localStorage.getItem("cse306_mastered") || "{}"),
  completedLabs: JSON.parse(localStorage.getItem("cse306_labs_done") || "{}"),
  sfxEnabled: localStorage.getItem("cse306_sfx") !== "off",
  memesEnabled: localStorage.getItem("cse306_memes") === "on",
  showInLiveFeed: localStorage.getItem("cse306_live_feed") !== "off",
  theme: document.documentElement.getAttribute("data-theme") || "light",
  syllabus: null,
  chapters: [],
  formulas: [],
  memes: [],
  memeIdx: 0,
  leaderboard: [],
  events: [],
  presence: { onlineCount: 1, users: [] },
  stats: {},
  openBattles: [],
  flashSet: null,
  flashIdx: 0,
  sessionStreak: 0,
  quiz: null,
  timerInterval: null,
  battle: null,
  battleIdx: 0,
  battleAnswers: {},
  battleQStartedAt: 0,
  battleTimerInterval: null,
  tbOffset: 0,
  tbLimit: 25,
  tbTotal: 0,
  fcItems: [],
  fcIndex: 0,
  missions: [],
  activeMissionId: null,
  missionProgress: {},
  authMode: "login",
  termsAccepted: localStorage.getItem("cse306_terms") === "yes",
  chatMessages: [],
  chatRoom: "all",
  myChatIds: new Set(JSON.parse(localStorage.getItem("cse306_my_chat_ids") || "[]")),
};
localStorage.setItem("cse306_client_id", state.clientId);
localStorage.setItem("cse306_player_name", state.playerName);

const API_BASE = String(window.NETLAB_API_BASE || "").replace(/\/+$/, "");

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

// ==================== FUNNY SOUND EFFECTS ENGINE ====================
let audioCtx = null;
function playTone(kind) {
  if (!state.sfxEnabled || !state.memesEnabled) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;

    const note = (freq, start, dur, type = "sine", vol = 0.09) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(vol, now + start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur);
    };

    if (kind === "ok") {
      // Crisp coin ding-ding
      note(659.25, 0, 0.1, "sine", 0.09);
      note(987.77, 0.08, 0.22, "sine", 0.1);
    } else if (kind === "streak") {
      // Rising combo arpeggio
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(f, i * 0.07, 0.18, "triangle", 0.1));
    } else if (kind === "bad") {
      // Funny cartoon descending wah-wah-waaah
      note(311.13, 0, 0.18, "sawtooth", 0.06);
      note(293.66, 0.18, 0.18, "sawtooth", 0.06);
      note(277.18, 0.36, 0.18, "sawtooth", 0.06);
      note(246.94, 0.54, 0.42, "sawtooth", 0.06);
    } else if (kind === "win") {
      // Victory fanfare
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => note(f, i * 0.09, 0.26, "triangle", 0.11));
    } else if (kind === "versus") {
      // Match found gong
      note(220, 0, 0.2, "triangle", 0.11);
      note(440, 0.06, 0.3, "sine", 0.1);
    } else if (kind === "pop") {
      note(480, 0, 0.07, "sine", 0.06);
    }
  } catch {
    // ignore audio block
  }
}

function launchConfetti() {
  if (!state.memesEnabled) return;
  const colors = ["#4f46e5", "#f97316", "#16a34a", "#eab308", "#ec4899"];
  for (let i = 0; i < 28; i++) {
    const el = document.createElement("div");
    el.className = "confetti-piece";
    el.style.left = `${Math.random() * 100}vw`;
    el.style.background = colors[i % colors.length];
    el.style.animationDelay = `${Math.random() * 0.35}s`;
    el.style.width = `${6 + Math.random() * 7}px`;
    el.style.height = `${6 + Math.random() * 7}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2300);
  }
}

function getQuestionTopicTag(q) {
  const hay = `${q?.topic || ""} ${q?.prompt || ""}`.toLowerCase();
  if (/\bdns\b|nslookup|domain name|resource record/.test(hay)) return "dns";
  if (/teardown|\bfin\b|close|disconnect|firewall/.test(hay)) return "teardown";
  if (/congestion|slow start|cwnd|ssthresh|nyquist|shannon|delay|latency|throughput/.test(hay)) return "delay";
  if (/broadcast|collision|flooding|csma|aloha|3-dup|storm/.test(hay)) return "broadcast";
  if (/\bnat\b|vlsm|dhcp|pat\b/.test(hay)) return "nat";
  if (/\bosi\b|layer|encapsulation|tcp\/ip model|pdu/.test(hay)) return "osi";
  if (/subnet|cidr|classful|ipv4|ipv6|mask|fragment|routing|rip\b|ospf|dijkstra/.test(hay)) return "subnet";
  if (/\btcp\b|\budp\b|handshake|ack\b|port\b/.test(hay)) return "tcp";
  return null;
}

const CONTEXT_INLINE_MEMES = {
  dns: [
    { url: "/assets/memes/midwit-dns.png", title: "Midwit bell curve: 'BGP flap' vs 'Did you flush DNS?'" },
    { url: "/assets/memes/always-dns.png", title: "\"Net nahi chal raha\" -> It's ALWAYS DNS." },
  ],
  teardown: [
    { url: "/assets/memes/tu-jaa.jpg", title: "When client sends FIN-ACK: \"Tu jaa re!\"" },
  ],
  delay: [
    { url: "/assets/memes/dheere-dheere.jpg", title: "Congestion window = 1 MSS: \"Dheere dheere chalao bhai\"" },
    { url: "/assets/memes/bhai-kya-kar.webp", title: "940ms hostel Wi-Fi ping at deadline: \"Bhai kya kar raha hai tu?!\"" },
    { url: "/assets/memes/rollsafe-wireshark.png", title: "Packet loss doesn't exist if you never open Wireshark." },
  ],
  broadcast: [
    { url: "/assets/memes/band-kar.jpg", title: "Switch flooding broadcast frame everywhere: \"Band kar bhai!\"" },
    { url: "/assets/memes/buzz-vlans.png", title: "40 PCs on a Hub: Broadcast domains everywhere!" },
    { url: "/assets/memes/netmeme-1.jpg", title: "What's the bet the campus switch loop took down the block?" },
  ],
  nat: [
    { url: "/assets/memes/mast-plan.jpg", title: "1 public IP serving 200 hostel devices via NAT: \"Mast plan hai!\"" },
    { url: "/assets/memes/stonks-ipv4.png", title: "Stuffing an entire hostel behind 1 public IP via NAT: Stonks." },
    { url: "/assets/memes/lakhon-barbaad.jpg", title: "25 din me /24 ko VLSM se stretch karne ki scheme!" },
  ],
  osi: [
    { url: "/assets/memes/spiderman-osi.png", title: "OSI Session vs Presentation vs Application layer pointing at each other" },
    { url: "/assets/memes/sab-moh-maya.webp", title: "Memorized all 7 OSI layers cleanly and exam asks fragmentation: Sab moh maya hai." },
    { url: "/assets/memes/mc-stan-latent.webp", title: "Entering viva knowing HTTP = 80 and HTTPS = 443 cleanly." },
  ],
  subnet: [
    { url: "/assets/memes/anakin-subnet.png", title: "2^h hosts in /26... you remembered to subtract 2 right?!" },
    { url: "/assets/memes/mordor-subnet.png", title: "One does not simply compute /21 wildcard mask in 10 seconds." },
    { url: "/assets/memes/fine-exam.png", title: "Calculating 2^h - 2 usable hosts 2 mins before exam ends: This is fine." },
    { url: "/assets/memes/patrick-cable.png", title: "Put all subnets behind one router? Classic NAT move." },
  ],
  tcp: [
    { url: "/assets/memes/woman-cat-udp.png", title: "TCP yelling for Segment 47 ACK vs UDP already sleeping." },
    { url: "/assets/memes/two-buttons-tcp.png", title: "TCP asking for every ACK vs UDP just sending it (Jaisi jiski soch!)" },
    { url: "/assets/memes/jaisi-soch.jpg", title: "TCP retransmits 3 times. UDP sends and forgets. Jaisi jiski soch!" },
  ],
};

const WIN_MEMES = [
  "/assets/memes/ye-badhiya.jpg",
  "/assets/memes/paisa-hi-paisa.jpg",
  "/assets/memes/system-hil.jpg",
  "/assets/memes/chai-laugh.webp",
  "/assets/memes/mc-stan-latent.webp",
];
const WRONG_MEMES = [
  "/assets/memes/overacting.jpg",
  "/assets/memes/mujhe-kyu-toda.jpg",
  "/assets/memes/control-uday.jpg",
  "/assets/memes/binod.jpg",
  "/assets/memes/khatam-tata.jpg",
  "/assets/memes/bhai-kya-kar.webp",
  "/assets/memes/sab-moh-maya.webp",
  "/assets/memes/netmeme-2.png",
];

const OPT_KEYS = ["A", "B", "C", "D"];

const UNIT_FALLBACK_MEMES = {
  "unit-1": [
    { url: "/assets/memes/drake-cn.png", title: "300-Set LPU OSI & Topologies mood (Drake approves)" },
    { url: "/assets/memes/spiderman-osi.png", title: "OSI vs TCP/IP models arguing over layers" },
  ],
  "unit-2": [
    { url: "/assets/memes/dheere-dheere.jpg", title: "Physical & Error Control: Dheere dheere chalao bhai!" },
    { url: "/assets/memes/rollsafe-wireshark.png", title: "No frame errors if you skip CRC check" },
  ],
  "unit-3": [
    { url: "/assets/memes/mast-plan.jpg", title: "MAC, Switching & Subnetting: Mast plan hai!" },
    { url: "/assets/memes/anakin-subnet.png", title: "You subtracted 2 for Network & Broadcast right?" },
    { url: "/assets/memes/lakhon-barbaad.jpg", title: "VLSM 25 din me subnet conservation scheme!" },
  ],
  "unit-4": [
    { url: "/assets/memes/chai-laugh.webp", title: "OSPF converging calmly while RIP panics at 16 hops" },
    { url: "/assets/memes/chalo-rangeela.webp", title: "Routing loop dropping TTL = 0 packets cleanly" },
    { url: "/assets/memes/patrick-cable.png", title: "Putting everything behind one NAT gateway" },
  ],
  "unit-5": [
    { url: "/assets/memes/woman-cat-udp.png", title: "TCP crying for ACK vs UDP unbothered cat" },
    { url: "/assets/memes/two-buttons-tcp.png", title: "TCP SYN-ACK anxiety vs UDP send-it energy" },
  ],
  "unit-6": [
    { url: "/assets/memes/midwit-dns.png", title: "Is it BGP? MTU? No, just check DNS bro." },
    { url: "/assets/memes/always-dns.png", title: "Application Layer troubleshooting: Always DNS" },
  ],
  practicals: [
    { url: "/assets/memes/binod.jpg", title: "Cisco IOS config tested without 'write memory': Binod." },
    { url: "/assets/memes/netmeme-2.png", title: "When Windows resets your lab Ethernet adapter settings" },
  ],
};

function renderMemeSideCard(memeObj) {
  if (!state.memesEnabled || !memeObj) return "";
  return `<aside class="question-meme-card">
    <div class="question-meme-head">
      <span>😂 CN Meme Mood</span>
      <button type="button" class="btn-text inline-meme-hide-btn" style="padding:2px 6px;font-size:0.74rem">Hide</button>
    </div>
    <img src="${escHtml(memeObj.url)}" alt="Topic meme" class="question-meme-img" onerror="this.onerror=null;this.src='/assets/memes/midwit-dns.png'" />
    <div class="question-meme-caption">${escHtml(memeObj.title)}</div>
  </aside>`;
}

function getInlineQuestionMeme(q) {
  if (!state.memesEnabled) return null;
  if (q && q.meme && q.meme.url) return q.meme;
  const hash = String(q?.id || q?.topic || "cn")
    .split("")
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const tag = getQuestionTopicTag(q);
  if (tag && CONTEXT_INLINE_MEMES[tag]) {
    const arr = CONTEXT_INLINE_MEMES[tag];
    return arr[hash % arr.length];
  }
  const unitList = UNIT_FALLBACK_MEMES[q?.unit] || CONTEXT_INLINE_MEMES.osi;
  return unitList[hash % unitList.length];
}

function pickReactionMeme(isCorrect, qOrUnit) {
  const keyStr = typeof qOrUnit === "string" ? qOrUnit : String(qOrUnit?.id || qOrUnit?.topic || "cn");
  const hash = keyStr.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  if (isCorrect) return WIN_MEMES[hash % WIN_MEMES.length];
  const tag = typeof qOrUnit === "string" ? null : getQuestionTopicTag(qOrUnit);
  const unit = typeof qOrUnit === "string" ? qOrUnit : qOrUnit?.unit;
  if (tag === "subnet" || unit === "unit-3" || unit === "unit-4") {
    return hash % 2 === 0 ? "/assets/memes/khatam-tata.jpg" : "/assets/memes/mujhe-kyu-toda.jpg";
  }
  if (tag === "tcp" || unit === "unit-5") {
    return hash % 2 === 0 ? "/assets/memes/jaisi-soch.jpg" : "/assets/memes/dheere-dheere.jpg";
  }
  return WRONG_MEMES[hash % WRONG_MEMES.length];
}

function fnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

function getStoredIdbDeviceId() {
  return new Promise((resolve) => {
    try {
      if (!window.indexedDB) return resolve("");
      const req = indexedDB.open("cse306_lab_meta", 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
      };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction("kv", "readonly");
          const getReq = tx.objectStore("kv").get("deviceId");
          getReq.onsuccess = () => resolve(String(getReq.result || ""));
          getReq.onerror = () => resolve("");
        } catch {
          resolve("");
        }
      };
      req.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

function saveIdbDeviceId(id) {
  try {
    if (!window.indexedDB || !id) return;
    const req = indexedDB.open("cse306_lab_meta", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
    };
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put(id, "deviceId");
      } catch {
        // ignore
      }
    };
  } catch {
    // ignore
  }
}

async function computeHardwareFingerprint() {
  const parts = [];
  try {
    parts.push(navigator.platform || "");
    parts.push(String(navigator.hardwareConcurrency || ""));
    parts.push(String(navigator.deviceMemory || ""));
    parts.push(String(navigator.maxTouchPoints || 0));
    parts.push(`${screen.width}x${screen.height}x${screen.colorDepth}@${window.devicePixelRatio || 1}`);
    parts.push(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
    parts.push(navigator.language || "");
  } catch {
    // ignore
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 44;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.textBaseline = "top";
      ctx.font = "14px 'Arial', sans-serif";
      ctx.fillStyle = "#f60";
      ctx.fillRect(8, 8, 90, 22);
      ctx.fillStyle = "#069";
      ctx.fillText("CSE306-NetLab-HW-94", 12, 12);
      parts.push(canvas.toDataURL().slice(-96));
    }
  } catch {
    // ignore
  }

  try {
    const glCanvas = document.createElement("canvas");
    const gl = glCanvas.getContext("webgl") || glCanvas.getContext("experimental-webgl");
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        parts.push(String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || ""));
        parts.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ""));
      } else {
        parts.push(String(gl.getParameter(gl.VENDOR) || ""));
        parts.push(String(gl.getParameter(gl.RENDERER) || ""));
      }
    }
  } catch {
    // ignore
  }

  const rawSignal = parts.join("|");
  let hex = "";
  try {
    if (window.crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawSignal));
      hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 16);
    }
  } catch {
    hex = "";
  }
  if (!hex) hex = fnv1aHex(rawSignal);
  return `fp-${hex}`;
}

async function ensureDeviceFingerprint() {
  const hwId = await computeHardwareFingerprint();
  const idbId = await getStoredIdbDeviceId();
  const existing = state.deviceId || idbId || hwId;
  // Prefer deterministic hardware signature when available so clearing storage does not reset identity
  const finalId = hwId && hwId.length >= 10 ? hwId : existing;
  state.deviceId = finalId;
  localStorage.setItem("cse306_device_id", finalId);
  saveIdbDeviceId(finalId);
  return finalId;
}

async function api(url, opts = {}) {
  const fullUrl = url.startsWith("http") ? url : `${API_BASE}${url}`;
  if (!state.deviceId) {
    await ensureDeviceFingerprint();
  }
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (state.deviceId) headers["X-Device-Id"] = state.deviceId;
  const res = await fetch(fullUrl, { ...opts, headers });
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    const err = new Error(res.ok ? "Invalid server response." : `Server temporarily busy (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = res.status;
    err.data = data;
    if (data && typeof data === "object") {
      if (typeof data.strikesUsed === "number") err.strikesUsed = data.strikesUsed;
      if (typeof data.maxStrikes === "number") err.maxStrikes = data.maxStrikes;
      if (typeof data.chancesRemaining === "number") err.chancesRemaining = data.chancesRemaining;
      if (typeof data.autoBanned === "boolean") err.autoBanned = data.autoBanned;
      if (typeof data.autoBanSlurs === "boolean") err.autoBanSlurs = data.autoBanSlurs;
      if (data.chatQuota) err.chatQuota = data.chatQuota;
    }
    throw err;
  }
  return data;
}

// ==================== THEME, NAVIGATION & AUTH ====================
const THEME_LABELS = {
  light: "Light",
  dark: "Dark",
  dracula: "Dracula",
  "tokyo-night": "Tokyo Night",
  nord: "Nord",
  catppuccin: "Catppuccin",
  gruvbox: "Gruvbox",
  "solarized-light": "Solarized",
};
const themeBtn = document.getElementById("theme-toggle");
const themeMenu = document.getElementById("theme-menu");
const themeLabelEl = document.getElementById("theme-current-label");

function applyTheme(t) {
  const valid = THEME_LABELS[t] ? t : "light";
  state.theme = valid;
  document.documentElement.setAttribute("data-theme", valid);
  localStorage.setItem("cse306_theme", valid);
  if (themeLabelEl) themeLabelEl.textContent = THEME_LABELS[valid];
  document.querySelectorAll(".theme-opt").forEach((opt) => {
    opt.classList.toggle("active", opt.dataset.themeId === valid);
  });
}
applyTheme(state.theme);

themeBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  const isHidden = themeMenu.classList.toggle("hidden");
  themeBtn.setAttribute("aria-expanded", String(!isHidden));
});
document.querySelectorAll(".theme-opt").forEach((opt) => {
  opt.addEventListener("click", () => {
    playTone("pop");
    applyTheme(opt.dataset.themeId);
    themeMenu?.classList.add("hidden");
    themeBtn?.setAttribute("aria-expanded", "false");
  });
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("#theme-picker-wrap")) {
    themeMenu?.classList.add("hidden");
    themeBtn?.setAttribute("aria-expanded", "false");
  }
});

const sfxBtn = document.getElementById("sfx-toggle");
sfxBtn.textContent = state.sfxEnabled ? "🔊" : "🔇";
sfxBtn.addEventListener("click", () => {
  state.sfxEnabled = !state.sfxEnabled;
  localStorage.setItem("cse306_sfx", state.sfxEnabled ? "on" : "off");
  sfxBtn.textContent = state.sfxEnabled ? "🔊" : "🔇";
  if (state.sfxEnabled) playTone("pop");
});

function syncMemesUi() {
  const uiMode = state.memesEnabled ? "meme" : "study";
  document.documentElement.setAttribute("data-ui-mode", uiMode);
  const studyBtn = document.getElementById("mode-btn-study");
  const memeBtn = document.getElementById("mode-btn-meme");
  if (studyBtn) studyBtn.classList.toggle("active", !state.memesEnabled);
  if (memeBtn) memeBtn.classList.toggle("active", state.memesEnabled);
  if (state.quiz) renderActiveQuestion();
  if (state.flashSet) renderFlashQuestion();
  if (state.battle) renderBattleStage();
}

let uiModeSwitchTimer = null;
function setUiMode(mode) {
  const wantMeme = mode === "meme";
  if (state.memesEnabled === wantMeme) return;
  state.memesEnabled = wantMeme;
  localStorage.setItem("cse306_memes", state.memesEnabled ? "on" : "off");
  playTone("pop");
  const wrap = document.querySelector(".page-wrap");
  if (!wrap) {
    syncMemesUi();
    return;
  }
  if (uiModeSwitchTimer) clearTimeout(uiModeSwitchTimer);
  wrap.classList.add("ui-switching");
  uiModeSwitchTimer = setTimeout(() => {
    syncMemesUi();
    requestAnimationFrame(() => wrap.classList.remove("ui-switching"));
    uiModeSwitchTimer = null;
  }, 115);
}

document.getElementById("mode-btn-study")?.addEventListener("click", () => setUiMode("study"));
document.getElementById("mode-btn-meme")?.addEventListener("click", () => setUiMode("meme"));
document.getElementById("callout-enable-meme")?.addEventListener("click", () => setUiMode("meme"));
document.getElementById("home-meme-hide-btn")?.addEventListener("click", () => setUiMode("study"));
syncMemesUi();

function revealInView() {
  document.querySelectorAll("[data-reveal]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.95) el.classList.add("revealed");
  });
}

function initScrollEffects() {
  const topbar = document.getElementById("site-topbar");
  const onScroll = () => {
    if (topbar) topbar.classList.toggle("scrolled", window.scrollY > 10);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const targets = document.querySelectorAll("[data-reveal]");
  if (!targets.length || typeof IntersectionObserver === "undefined") {
    targets.forEach((t) => t.classList.add("revealed"));
    return;
  }
  document.documentElement.classList.add("reveal-ready");
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("revealed");
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.01, rootMargin: "0px 0px 90px 0px" }
  );
  targets.forEach((t) => io.observe(t));
  revealInView();
}

function switchTab(tabId) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  const activeTab = document.getElementById(`tab-${tabId}`);
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p === activeTab));
  if (activeTab) {
    activeTab.querySelectorAll("[data-reveal]").forEach((el) => el.classList.add("revealed"));
  }
  if (window.scrollY > 40) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  requestAnimationFrame(revealInView);
  sendPresence(`In ${tabId}`);
}

document.querySelectorAll(".nav-btn, .dock-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!btn.dataset.tab) return;
    playTone("pop");
    switchTab(btn.dataset.tab);
    if (btn.dataset.tab === "leaderboard") switchLbSubtab("board");
  });
});
document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    playTone("pop");
    switchTab(btn.dataset.jumpTab);
  });
});

function getTierInfo(elo = 1000) {
  if (elo >= 1600) return { level: 5, name: "Champion", badge: "👑", min: 1600, next: 2000 };
  if (elo >= 1400) return { level: 4, name: "Expert", badge: "💎", min: 1400, next: 1600 };
  if (elo >= 1200) return { level: 3, name: "Pro", badge: "⚡", min: 1200, next: 1400 };
  if (elo >= 1050) return { level: 2, name: "Contender", badge: "🛡️", min: 1050, next: 1200 };
  return { level: 1, name: "Rookie", badge: "🌱", min: 800, next: 1050 };
}

function saveCachedProfile(prof) {
  if (!prof || !prof.name) return;
  try {
    localStorage.setItem("cse306_cached_player", JSON.stringify(prof));
  } catch {
    // ignore storage quota errors
  }
}

function getCachedProfile() {
  try {
    const raw = localStorage.getItem("cse306_cached_player");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getActiveProfile() {
  if (state.user) return state.user;
  const fromBoard = state.leaderboard.find((p) => p.name.toLowerCase() === state.playerName.toLowerCase());
  if (fromBoard && !fromBoard.scoresHidden) {
    saveCachedProfile(fromBoard);
    return fromBoard;
  }
  const cached = getCachedProfile();
  if (cached && cached.name && cached.name.toLowerCase() === state.playerName.toLowerCase()) {
    return cached;
  }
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

const AVATAR_PRESETS = {
  "preset:router": "🌐",
  "preset:bolt": "⚡",
  "preset:shield": "🛡️",
  "preset:penguin": "🐧",
  "preset:terminal": "💻",
  "preset:rocket": "🚀",
};

function renderAvatarContent(avatarUrl, displayName = "G") {
  const s = String(avatarUrl || "").trim();
  if (s && AVATAR_PRESETS[s]) return AVATAR_PRESETS[s];
  if (s && (s.startsWith("data:image/") || s.startsWith("/assets/"))) {
    return `<img src="${escHtml(s)}" alt="${escHtml(displayName)}" />`;
  }
  return escHtml(String(displayName || "G").charAt(0).toUpperCase());
}

function renderPlayerHeaderAndProfile() {
  const prof = getActiveProfile();
  const tier = prof.tier || getTierInfo(prof.elo || 1000);
  const name = prof.name || state.playerName;
  const elo = prof.elo || 1000;
  const tMeta = getTierInfo(elo);

  document.getElementById("player-name-display").textContent = name;
  const avatarEl = document.getElementById("player-avatar");
  const nextAvatar = renderAvatarContent(state.user?.avatarUrl || prof.avatarUrl, name);
  if (avatarEl && avatarEl.innerHTML !== nextAvatar) avatarEl.innerHTML = nextAvatar;
  document.getElementById("player-score-display").textContent = `${elo} Rating • ${prof.totalScore || 0} pts`;
  document.getElementById("auth-open-btn").textContent = state.user ? "Profile" : "Sign In";
  document.getElementById("header-logout-btn")?.classList.toggle("hidden", !state.user);
  syncLiveFeedUi();

  const nameTxt = state.user ? name : `${name} (Guest)`;
  const nextTxt = `Next rank: ${tMeta.next}`;
  document.getElementById("dash-name").textContent = nameTxt;
  document.getElementById("dash-next-tier").textContent = nextTxt;
  const dnMeme = document.getElementById("dash-name-meme");
  const ntMeme = document.getElementById("dash-next-tier-meme");
  if (dnMeme) dnMeme.textContent = nameTxt;
  if (ntMeme) ntMeme.textContent = nextTxt;
  document.getElementById("dash-tier").textContent = `${tier.badge} ${tier.name}`;
  document.getElementById("dash-elo-label").textContent = String(elo);
  document.getElementById("dash-points").textContent = prof.totalScore || 0;
  document.getElementById("dash-acc").textContent = `${prof.accuracy || 0}%`;
  document.getElementById("dash-record").textContent = `${prof.wins || 0}-${prof.losses || 0}`;

  const cta = document.getElementById("dash-auth-cta");
  cta.textContent = state.user ? "My Profile" : "Save Progress";
  if (state.user) saveCachedProfile(state.user);

  renderUnitBars();
}

// Auth Modal
const authModal = document.getElementById("auth-modal");
const authError = document.getElementById("auth-error");

function openAuthModal() {
  authError.classList.add("hidden");
  document.getElementById("auth-logged-in-actions").classList.toggle("hidden", !state.user);
  authModal.classList.remove("hidden");
  document.getElementById("auth-username").focus();
}
function performSignOut() {
  state.token = "";
  state.user = null;
  state.playerName = "Guest-" + Math.floor(100 + Math.random() * 899);
  localStorage.removeItem("cse306_auth_token");
  localStorage.removeItem("cse306_cached_player");
  localStorage.setItem("cse306_player_name", state.playerName);
  authModal.classList.add("hidden");
  document.getElementById("profile-modal")?.classList.add("hidden");
  renderPlayerHeaderAndProfile();
  renderChatMessages();
  sendPresence("Browsing as Guest");
  if (typeof loadFriendsSidebar === "function") loadFriendsSidebar();
  playTone("pop");
}

document.getElementById("auth-open-btn").addEventListener("click", () => {
  if (state.user) return openProfileModal(state.user.name, "overview");
  openAuthModal();
});
document.getElementById("player-chip-open")?.addEventListener("click", () => {
  const target = state.user ? state.user.name : state.playerName;
  if (target) return openProfileModal(target, "overview");
  openAuthModal();
});
document.getElementById("dash-auth-cta").addEventListener("click", () => {
  if (state.user) return openProfileModal(state.user.name, "overview");
  openAuthModal();
});
document.getElementById("header-logout-btn")?.addEventListener("click", performSignOut);
document.getElementById("auth-cancel-btn").addEventListener("click", () => authModal.classList.add("hidden"));

document.querySelectorAll(".modal-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.authMode = tab.dataset.authTab;
    document.querySelectorAll(".modal-tab").forEach((t) => t.classList.toggle("active", t === tab));
    document.getElementById("auth-submit-btn").textContent = state.authMode === "login" ? "Sign In" : "Create Account";
    document.getElementById("auth-terms-row")?.classList.toggle("hidden", state.authMode !== "register");
    authError.classList.add("hidden");
  });
});

document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  authError.classList.add("hidden");
  const username = document.getElementById("auth-username").value.trim();
  const password = document.getElementById("auth-password").value;
  const acceptedTerms = Boolean(document.getElementById("auth-terms-check")?.checked);
  if (state.authMode === "register" && !acceptedTerms) {
    authError.textContent = "Please agree to the Terms & Community Guidelines before creating an account.";
    authError.classList.remove("hidden");
    return;
  }
  try {
    const endpoint = state.authMode === "login" ? "/api/auth/login" : "/api/auth/register";
    const data = await api(endpoint, {
      method: "POST",
      body: JSON.stringify({
        username,
        password,
        deviceId: state.deviceId,
        acceptedTerms: state.authMode === "register" ? acceptedTerms : true,
      }),
    });
    state.token = data.token;
    state.user = data.user;
    state.playerName = data.user.name;
    state.showInLiveFeed = data.user.showInLiveFeed !== false;
    localStorage.setItem("cse306_show_live_feed", state.showInLiveFeed ? "1" : "0");
    syncLiveFeedUi();
    if (data.user.acceptedTermsAt || acceptedTerms) {
      state.termsAccepted = true;
      localStorage.setItem("cse306_terms", "yes");
      syncTermsUi();
    }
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

document.getElementById("auth-logout-btn").addEventListener("click", performSignOut);

async function restoreSession() {
  if (!state.token) return;
  try {
    const data = await api("/api/auth/me");
    state.user = data.user;
    state.playerName = data.user.name;
    state.showInLiveFeed = data.user.showInLiveFeed !== false;
    localStorage.setItem("cse306_show_live_feed", state.showInLiveFeed ? "1" : "0");
    syncLiveFeedUi();
    saveCachedProfile(data.user);
    if (data.user.acceptedTermsAt) {
      state.termsAccepted = true;
      localStorage.setItem("cse306_terms", "yes");
      syncTermsUi();
    }
    localStorage.setItem("cse306_player_name", data.user.name);
    if (data.user.masteredTopics) {
      state.masteredTopics = { ...state.masteredTopics, ...data.user.masteredTopics };
      localStorage.setItem("cse306_mastered", JSON.stringify(state.masteredTopics));
    }
    if (data.user.completedLabs) {
      state.completedLabs = { ...state.completedLabs, ...data.user.completedLabs };
      localStorage.setItem("cse306_labs_done", JSON.stringify(state.completedLabs));
    }
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) {
      state.token = "";
      localStorage.removeItem("cse306_auth_token");
    } else {
      // Preserve locally cached profile & mastered topics if server is waking/redeploying
      const cached = getCachedProfile();
      if (cached && cached.name) {
        state.user = cached;
        state.playerName = cached.name;
      }
    }
  }
}

async function syncProgressToServer() {
  if (!state.token) return;
  try {
    await api("/api/profile/sync", {
      method: "POST",
      body: JSON.stringify({ masteredTopics: state.masteredTopics, completedLabs: state.completedLabs }),
    });
  } catch {
    // ignore
  }
}

// ==================== SSE LIVE STREAM ====================
async function sendPresence(activity = "Studying CSE306") {
  try {
    await api("/api/presence", {
      method: "POST",
      body: JSON.stringify({ clientId: state.clientId, deviceId: state.deviceId, playerName: state.playerName, activity }),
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
    state.chatMessages = data.chat || [];
    renderChatMessages();
    renderAllLiveViews();
  });

  es.addEventListener("chat", (e) => {
    const msg = JSON.parse(e.data);
    if (!state.chatMessages.some((m) => m.id === msg.id)) {
      state.chatMessages.push(msg);
      if (state.chatMessages.length > 120) state.chatMessages.shift();
      renderChatMessages();
    }
  });

  es.addEventListener("chat_delete", (e) => {
    const { id } = JSON.parse(e.data);
    state.chatMessages = state.chatMessages.filter((m) => m.id !== id);
    renderChatMessages();
  });

  es.addEventListener("leaderboard", (e) => {
    const data = JSON.parse(e.data);
    if (data.leaderboard) state.leaderboard = data.leaderboard;
    if (data.stats) state.stats = data.stats;
    if (Array.isArray(data.events)) {
      state.events = data.events;
    } else if (data.event) {
      state.events = [data.event, ...state.events].slice(0, 30);
    }
    if (state.user) {
      const updatedMe = state.leaderboard.find((p) => p.name.toLowerCase() === state.user.name.toLowerCase());
      if (updatedMe) {
        if (!updatedMe.scoresHidden) {
          state.user = { ...state.user, ...updatedMe };
        } else {
          state.user = { ...state.user, rank: updatedMe.rank, scoresHidden: true };
        }
      }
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
      const prevStatus = state.battle.status;
      state.battle = data.battle;
      if (prevStatus === "waiting" && data.battle.status === "active") {
        playTone("versus");
      }
      renderBattleStage();
    }
  });
}

let lastPresenceSig = "";
let lastTickerSig = "";
let lastLbSig = "";
let lastStatsSig = "";
let lastFeedSig = "";
let lastUnitBarsSig = "";
let lastBattlesSig = "";

function syncLiveFeedUi() {
  const feedChk = document.getElementById("live-feed-privacy-toggle");
  if (feedChk) feedChk.checked = state.showInLiveFeed !== false;
  const setChk = document.getElementById("set-show-live-feed");
  if (setChk && document.activeElement !== setChk) setChk.checked = state.showInLiveFeed !== false;
}

document.getElementById("live-feed-privacy-toggle")?.addEventListener("change", async (e) => {
  const checked = Boolean(e.target.checked);
  state.showInLiveFeed = checked;
  localStorage.setItem("cse306_live_feed", checked ? "on" : "off");
  syncLiveFeedUi();
  if (state.token && state.user) {
    try {
      const res = await api("/api/profile/settings", {
        method: "POST",
        body: JSON.stringify({ showInLiveFeed: checked }),
      });
      state.user = res.user;
    } catch {
      // ignore if offline
    }
  }
});

function renderPresence() {
  const countEl = document.getElementById("online-count");
  const nextCount = `${state.presence.onlineCount || 1} online`;
  if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount;
  const box = document.getElementById("presence-users");
  if (!box) return;
  const users = state.presence.users || [];
  const sig = JSON.stringify(users.map((u) => [u.name, u.activity]));
  if (sig === lastPresenceSig) return;
  lastPresenceSig = sig;
  const prevScroll = box.scrollTop;
  box.innerHTML = users.length
    ? users
        .map(
          (u) => `<button type="button" class="presence-tag" style="cursor:pointer;font:inherit" data-view-profile="${escHtml(u.name)}">● ${escHtml(u.name)} — ${escHtml(u.activity)}</button>`
        )
        .join("")
    : `<span class="muted">You are connected live.</span>`;
  box.scrollTop = prevScroll;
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
  if (!el) return;
  if (!state.events.length) {
    if (lastTickerSig !== "empty") {
      lastTickerSig = "empty";
      el.textContent = "Class scoreboard ready — finish a practice set or 1v1 match to appear here!";
    }
    return;
  }
  const latest = state.events[0];
  const sig = `${latest.id}:${latest.summary}`;
  if (sig === lastTickerSig) return;
  lastTickerSig = sig;
  el.innerHTML = `<strong>${escHtml(latest.playerName)}</strong> ${escHtml(latest.summary)} <span class="muted">(${relTime(latest.createdAt)})</span>`;
}

function renderLeaderboard() {
  const lbSig = JSON.stringify(state.leaderboard) + "|" + state.playerName;
  if (lbSig !== lastLbSig) {
    lastLbSig = lbSig;
    const podium = document.getElementById("dash-podium");
    const top3 = state.leaderboard.slice(0, 3);
    const ordered = [top3[1], top3[0], top3[2]];
    const medals = ["🥈", "🥇", "🥉"];
    const classes = ["p2", "p1", "p3"];
    podium.innerHTML = top3.length
      ? ordered
          .map((p, idx) =>
            p
              ? `<div class="podium-slot ${classes[idx]}" style="cursor:pointer" data-view-profile="${escHtml(p.name)}">
                  <div class="podium-medal">${medals[idx]}</div>
                  <div class="podium-name">${escHtml(p.name)}</div>
                  <div class="podium-elo">${p.scoresHidden ? "🔒 Private" : `${p.elo || 1000} Rating`}</div>
                </div>`
              : `<div class="podium-slot ${classes[idx]}"><div class="podium-medal">${medals[idx]}</div><div class="podium-name muted">—</div></div>`
          )
          .join("")
      : `<div class="muted" style="grid-column:1/4">No scores yet — play a round!</div>`;

    const mini = document.getElementById("mini-leaderboard");
    mini.innerHTML = state.leaderboard
      .slice(0, 5)
      .map((p) => {
        const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
        return `<div class="mini-row ${isMe ? "me" : ""}" style="cursor:pointer" data-view-profile="${escHtml(p.name)}">
          <span><strong>#${p.rank}</strong> ${p.tier?.badge || "🌱"} ${escHtml(p.name)}</span>
          <span>${p.scoresHidden ? `<small class="muted">🔒 Hidden</small>` : `<strong>${p.elo || 1000}</strong> <small class="muted">(${p.totalScore} pts)</small>`}</span>
        </div>`;
      })
      .join("");

    const tbody = document.getElementById("full-leaderboard-body");
    tbody.innerHTML = state.leaderboard.length
      ? state.leaderboard
          .map((p) => {
            const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
            const tier = p.tier || getTierInfo(p.elo || 1000);
            return `<tr class="${isMe ? "me" : ""}">
              <td>#${p.rank}</td>
              <td>
                <button type="button" class="profile-link-btn" data-view-profile="${escHtml(p.name)}">
                  <span class="avatar-sm" style="width:24px;height:24px;font-size:0.72rem">${renderAvatarContent(p.avatarUrl, p.name)}</span>
                  <span>${escHtml(p.name)}</span>
                </button>
                ${p.isRegistered ? "✓" : ""} ${isMe ? '<span class="q-tag">You</span>' : `<button type="button" class="chat-del-btn report-user-trigger" data-report-target="${escHtml(p.name)}" data-report-source="leaderboard" title="Report ${escHtml(p.name)}">🚩</button>`}
              </td>
              <td>${p.scoresHidden ? "🔒 Private" : `${tier.badge} ${tier.name} (<strong>${p.elo || 1000}</strong>)`}</td>
              <td>${p.scoresHidden ? `<span class="muted">Hidden</span>` : `<strong>${p.totalScore}</strong>`}</td>
              <td>${p.scoresHidden ? "—" : `${p.wins || 0}W / ${p.losses || 0}L`}</td>
              <td>${p.scoresHidden ? "—" : `${p.accuracy}%`}</td>
              <td>${p.scoresHidden ? "—" : `🔥 ${p.bestStreak}`}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="muted">No scores recorded yet.</td></tr>`;
  }

  const s = state.stats || {};
  const statsSig = JSON.stringify([s.registeredUsers || 0, s.totalSolved || 0, s.activeBattles || 0]);
  if (statsSig !== lastStatsSig) {
    lastStatsSig = statsSig;
    document.getElementById("global-stats-row").innerHTML = `
      <span class="stat-badge">Accounts: <strong>${s.registeredUsers || 0}</strong></span>
      <span class="stat-badge">Solved: <strong>${s.totalSolved || 0}</strong></span>
      <span class="stat-badge">Live Battles: <strong>${s.activeBattles || 0}</strong></span>
    `;
  }

  const feedEl = document.getElementById("live-feed-list");
  const feedSig = JSON.stringify(state.events.map((ev) => ev.id));
  if (feedEl && feedSig !== lastFeedSig) {
    lastFeedSig = feedSig;
    const prevScroll = feedEl.scrollTop;
    feedEl.innerHTML = state.events.length
      ? state.events
          .map(
            (ev) => `<div class="feed-item ${ev.eventType === "set_completed" || ev.eventType === "battle_finished" || ev.eventType === "lab_completed" ? "set" : ""}">
            <strong>${escHtml(ev.playerName)}</strong> ${escHtml(ev.summary)}
            <div class="muted" style="font-size:0.74rem">${relTime(ev.createdAt)}</div>
          </div>`
          )
          .join("")
      : `<p class="muted" style="margin:6px 0">No finished practice sets or 1v1 matches yet.</p>`;
    feedEl.scrollTop = prevScroll;
  }
}

function renderUnitBars() {
  const barsEl = document.getElementById("unit-bars-list");
  if (!barsEl) return;
  const prof = getActiveProfile();
  const unitScores = prof.unitScores || {};
  const unitSig = JSON.stringify(unitScores);
  if (unitSig === lastUnitBarsSig) return;
  lastUnitBarsSig = unitSig;
  const units = [
    { id: "unit-1", label: "Unit I: Models & Topologies" },
    { id: "unit-2", label: "Unit II: Physical & Error Control" },
    { id: "unit-3", label: "Unit III: MAC, ALOHA & Subnetting" },
    { id: "unit-4", label: "Unit IV: Routing, IPv4/v6 & NAT" },
    { id: "unit-5", label: "Unit V: TCP/UDP & Congestion" },
    { id: "unit-6", label: "Unit VI: DNS, Mail, FTP & Wi-Fi" },
  ];
  barsEl.innerHTML = units
    .map((u) => {
      const us = unitScores[u.id] || { solved: 0, attempted: 0 };
      const pct = us.attempted > 0 ? Math.round((us.solved / us.attempted) * 100) : 0;
      return `<div class="unit-bar-row">
        <div class="unit-bar-label"><span>${u.label}</span><span class="muted">${us.solved} solved (${pct}%)</span></div>
        <div class="progress-track" style="height:7px;margin:0"><div class="progress-fill ${pct >= 70 ? "green" : ""}" style="width:${Math.max(4, pct)}%"></div></div>
      </div>`;
    })
    .join("");
}

// ==================== MEME BREAK & SOUNDBOARD ====================
async function loadMemes() {
  try {
    const data = await api("/api/memes");
    state.memes = data.memes || [];
    state.memeIdx = 0;
    renderCurrentMeme();
    syncMemesUi();
  } catch {
    state.memes = [
      { title: "\"Lab PC me net kyun nahi chal raha?\" — It's ALWAYS DNS.", url: "/assets/memes/always-dns.png", subreddit: "Networking Classics", ups: 1380 },
    ];
    renderCurrentMeme();
    syncMemesUi();
  }
}

let memeFilter = "all";

function getFilteredMemes() {
  if (!state.memes.length) return [];
  if (memeFilter === "all") return state.memes;
  const filtered = state.memes.filter((m) => m.kind === memeFilter);
  return filtered.length ? filtered : state.memes;
}

function renderCurrentMeme() {
  const pool = getFilteredMemes();
  if (!pool.length) return;
  const idx = ((state.memeIdx % pool.length) + pool.length) % pool.length;
  const m = pool[idx];
  const img = document.getElementById("home-meme-img");
  const cap = document.getElementById("home-meme-caption");
  const cnt = document.getElementById("meme-deck-counter");
  if (img) {
    img.onerror = () => {
      img.onerror = null;
      img.src = "/assets/memes/always-dns.png";
    };
    img.src = m.url;
  }
  if (cap) {
    cap.innerHTML = `${escHtml(m.title)} <div class="meme-meta">${escHtml(m.subreddit || "CN Memes")} • ▲ ${m.ups || 0}</div>`;
  }
  if (cnt) cnt.textContent = `${idx + 1} / ${pool.length}`;

  // Update Hero Meme Spotlight too
  const heroPool = state.memes.length ? state.memes : pool;
  const hm = heroPool[(idx + 3) % heroPool.length] || m;
  const hImg = document.getElementById("hero-meme-img");
  const hCap = document.getElementById("hero-meme-caption");
  const hTag = document.getElementById("hero-meme-tag");
  if (hImg) {
    hImg.onerror = () => {
      hImg.onerror = null;
      hImg.src = "/assets/memes/midwit-dns.png";
    };
    hImg.src = hm.url;
  }
  if (hCap) hCap.textContent = hm.title;
  if (hTag) hTag.textContent = `😂 ${hm.subreddit || "CN Memes"}`;
}

document.querySelectorAll(".meme-filter-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    playTone("pop");
    memeFilter = pill.dataset.memeFilter || "all";
    document.querySelectorAll(".meme-filter-pill").forEach((b) => b.classList.toggle("active", b === pill));
    state.memeIdx = 0;
    renderCurrentMeme();
  });
});

document.getElementById("next-meme-btn").addEventListener("click", () => {
  playTone("pop");
  state.memeIdx += 1;
  renderCurrentMeme();
});
document.getElementById("prev-meme-btn")?.addEventListener("click", () => {
  playTone("pop");
  state.memeIdx -= 1;
  renderCurrentMeme();
});
document.getElementById("hero-meme-next")?.addEventListener("click", () => {
  playTone("pop");
  state.memeIdx += 1;
  renderCurrentMeme();
});

document.querySelectorAll(".sfx-pill").forEach((btn) => {
  btn.addEventListener("click", () => playTone(btn.dataset.sfx));
});

// ==================== HERO & QUICK LAUNCH ====================
document.getElementById("hero-start-practice").addEventListener("click", () => {
  playTone("pop");
  document.getElementById("gen-difficulty").value = "easy";
  switchTab("generator");
});
document.getElementById("hero-start-battle").addEventListener("click", () => {
  playTone("pop");
  const diffEl = document.getElementById("bat-difficulty");
  if (diffEl) diffEl.value = "easy";
  switchTab("battles");
});
document.getElementById("hero-start-formula")?.addEventListener("click", () => {
  playTone("pop");
  document.getElementById("gen-mode").value = "formula";
  document.getElementById("gen-difficulty").value = "easy";
  switchTab("generator");
  startGeneratedSet(false);
});
document.querySelectorAll(".unit-launch-tile").forEach((btn) => {
  btn.addEventListener("click", () => {
    const unit = btn.dataset.quickUnit;
    playTone("pop");
    document.querySelectorAll("#gen-units input[type=checkbox]").forEach((cb) => {
      cb.checked = cb.value === unit;
    });
    document.getElementById("gen-mode").value = unit === "practicals" ? "cli" : "lpu-exam";
    document.getElementById("gen-difficulty").value = "easy";
    document.getElementById("gen-count").value = "10";
    switchTab("generator");
    startGeneratedSet(false);
  });
});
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
  const diffEl = document.getElementById("bat-difficulty");
  if (diffEl) diffEl.value = "easy";
  switchTab("battles");
  runRankedMatchmake();
});

// Quick Warm-Up Widget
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
    box.textContent = "Could not load warm-up question.";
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
  const warmUpMeme = getInlineQuestionMeme(q);
  box.innerHTML = `
    <div class="q-meta">
      <div class="q-meta-tags">
        <span class="q-tag">${escHtml(q.unit.toUpperCase())}</span>
        <span class="q-tag">${escHtml(q.topic)}</span>
      </div>
      <button type="button" class="report-q-btn flash-report-btn">🚩 Report</button>
    </div>
    <p style="margin:0 0 10px;font-weight:600;font-size:0.98rem">${escHtml(q.prompt)}</p>
    <div class="options-grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">
      ${(q.options || [])
        .map((opt, idx) => `<button class="option-btn flash-opt" data-opt="${escHtml(opt)}"><span class="opt-key">${OPT_KEYS[idx] || idx + 1}</span><span>${escHtml(opt)}</span></button>`)
        .join("")}
    </div>
    ${warmUpMeme ? `<div style="margin-top:12px">${renderMemeSideCard(warmUpMeme)}</div>` : ""}
    <div id="dash-flash-fb" class="hidden"></div>
  `;
  box.querySelector(".flash-report-btn")?.addEventListener("click", () => openFeedbackModal(q));
  box.querySelector(".inline-meme-hide-btn")?.addEventListener("click", () => {
    state.memesEnabled = false;
    localStorage.setItem("cse306_memes", "off");
    syncMemesUi();
  });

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
        if (res.correct) {
          state.sessionStreak += 1;
          playTone(state.sessionStreak >= 3 ? "streak" : "ok");
          if (state.sessionStreak >= 3) launchConfetti();
        } else {
          state.sessionStreak = 0;
          playTone("bad");
        }
        btn.classList.add(res.correct ? "correct" : "wrong");
        const fb = document.getElementById("dash-flash-fb");
        fb.className = `feedback-box ${res.correct ? "ok" : "bad"}`;
        fb.innerHTML = `
          <div class="reaction-row">
            ${state.memesEnabled ? `<img src="${pickReactionMeme(res.correct, q)}" alt="Reaction meme" class="reaction-meme" />` : ""}
            <div style="flex:1">
              <strong>${res.correct ? (state.memesEnabled ? `Nice! +${res.pointsAwarded} pts` : `Correct (+${res.pointsAwarded} pts)`) : (state.memesEnabled ? `Oof! Answer: ${escHtml(res.correctAnswer)}` : `Incorrect — Answer: ${escHtml(res.correctAnswer)}`)}</strong>
              <p style="margin:6px 0 0">${escHtml(res.explanation)}</p>
            </div>
          </div>`;
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

document.getElementById("dash-flash-next").addEventListener("click", () => {
  playTone("pop");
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
  const batSig = JSON.stringify(state.openBattles) + "|" + myKey;
  if (batSig === lastBattlesSig) return;
  lastBattlesSig = batSig;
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
                ${b.targetTier?.badge || "🌱"} ~${b.targetElo} Rating • ${b.participants.length}/${b.maxPlayers} • ${b.status.toUpperCase()}
              </div>
            </div>
            <div class="lobby-actions">
              ${
                isMember
                  ? `<button class="btn-chip reenter-lobby-btn" data-room="${escHtml(b.roomCode)}">Open</button>`
                  : `<button class="btn-chip join-lobby-btn" data-room="${escHtml(b.roomCode)}">Join</button>`
              }
              ${
                canCancel
                  ? `<button class="btn-danger cancel-lobby-btn" style="padding:5px 10px;min-height:auto;font-size:0.75rem" data-room="${escHtml(b.roomCode)}">${isHost ? "Cancel" : "Leave"}</button>`
                  : ""
              }
            </div>
          </div>`;
        })
        .join("")
    : `<p class="muted">No open rooms right now. Click Find 1v1 Match or Create Room!</p>`;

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
    playTone("pop");
    if (state.battle && state.battle.roomCode === roomCode) {
      state.battle = res.battle || null;
      if (!state.battle) document.getElementById("battle-stage").classList.add("hidden");
      else renderBattleStage();
    }
  } catch (err) {
    alert(err.message);
  }
}

async function runRankedMatchmake() {
  try {
    const mode = document.getElementById("bat-mode").value;
    const difficulty = document.getElementById("bat-difficulty")?.value || "easy";
    const count = Number(document.getElementById("bat-count").value);
    const res = await api("/api/battles/matchmake", {
      method: "POST",
      body: JSON.stringify({ playerName: state.playerName, mode, difficulty, count }),
    });
    if (res.battle.status === "active") playTone("versus");
    else playTone("pop");
    enterBattleRoom(res.battle);
    sendPresence(`In 1v1 Room ${res.battle.roomCode}`);
  } catch (err) {
    alert(err.message);
  }
}

document.getElementById("bat-matchmake-btn").addEventListener("click", runRankedMatchmake);

document.getElementById("bat-create-btn").addEventListener("click", async () => {
  try {
    const mode = document.getElementById("bat-mode").value;
    const difficulty = document.getElementById("bat-difficulty")?.value || "easy";
    const count = Number(document.getElementById("bat-count").value);
    const maxPlayers = Number(document.getElementById("bat-max-players").value);
    const res = await api("/api/battles/create", {
      method: "POST",
      body: JSON.stringify({ playerName: state.playerName, mode, difficulty, count, maxPlayers, isRanked: true }),
    });
    playTone("pop");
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
    playTone("versus");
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
    playTone("versus");
    state.battle = res.battle;
    state.battleQStartedAt = Date.now();
    renderBattleStage();
  } catch (err) {
    alert(err.message);
  }
});

document.getElementById("bat-cancel-btn").addEventListener("click", async () => {
  if (!state.battle) return;
  await cancelBattleRoom(state.battle.roomCode);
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

let lastClashSig = "";
let lastBattleQSig = "";

function renderBattleStage() {
  const b = state.battle;
  if (!b) return;
  document.getElementById("bat-room-badge").textContent = `Room: ${b.roomCode}`;
  document.getElementById("bat-status-tag").textContent = b.status.toUpperCase();

  const myKey = state.playerName.trim().toLowerCase();
  const isHost = b.hostKey === myKey;
  const isMember = b.participants.some((p) => p.nameKey === myKey);
  document.getElementById("bat-start-btn").classList.toggle("hidden", !(b.status === "waiting" && isHost && b.participants.length >= 2));
  const cancelBtn = document.getElementById("bat-cancel-btn");
  cancelBtn.classList.toggle("hidden", !(b.status === "waiting" && isMember));
  cancelBtn.textContent = isHost ? "Cancel Room" : "Leave Room";
  document.getElementById("bat-finish-btn").classList.toggle("hidden", b.status !== "active");

  const totalQ = b.totalQuestions || (b.questions ? b.questions.length : 8);
  const clashHtml = b.participants
    .map((p) => {
      const isMe = p.nameKey === myKey;
      const prog = Math.round((p.answeredCount / Math.max(1, totalQ)) * 100);
      return `<div class="clash-player-card ${isMe ? "me" : ""}">
        <div class="clash-player-top">
          <strong>${p.tier?.badge || "🌱"} ${escHtml(p.name)} ${isMe ? "(You)" : ""}</strong>
          <span style="font-family:var(--mono);color:var(--primary);font-weight:700">${p.score} pts</span>
        </div>
        <div class="progress-track" style="height:7px;margin:0 0 4px">
          <div class="progress-fill ${isMe ? "" : "green"}" style="width:${prog}%"></div>
        </div>
        <div class="muted" style="font-size:0.75rem">${p.answeredCount}/${totalQ} answered • ${p.correctCount} correct • Rating ${p.eloAfter ?? p.eloBefore}</div>
      </div>`;
    })
    .join("");
  if (clashHtml !== lastClashSig) {
    lastClashSig = clashHtml;
    document.getElementById("clash-bars").innerHTML = clashHtml;
  }

  const qArea = document.getElementById("bat-question-area");
  const resArea = document.getElementById("bat-results-area");

  if (b.status === "waiting") {
    resArea.classList.add("hidden");
    const waitSig = `waiting:${b.roomCode}:${b.participants.length}:${totalQ}`;
    if (waitSig === lastBattleQSig) return;
    lastBattleQSig = waitSig;
    qArea.innerHTML = `
      <div style="text-align:center;padding:18px">
        <h3>Waiting for another player to join room <code>${escHtml(b.roomCode)}</code>...</h3>
        <p class="muted">Match Level: ${b.targetTier?.badge || "🌱"} ~${b.targetElo} Rating • Difficulty: ${escHtml((b.params?.difficulty || "easy").toUpperCase())} • Mode: ${escHtml(b.params?.mode || "lpu-exam")} • ${totalQ} Questions</p>
        <p class="muted">Share room code <strong>${escHtml(b.roomCode)}</strong> — the 1v1 starts automatically when the 2nd player joins.</p>
      </div>
    `;
    return;
  }

  if (b.status === "finished") {
    const finSig = `finished:${b.roomCode}:${b.winnerKey || ""}:${b.participants.map((p) => `${p.nameKey}:${p.score}`).join(",")}`;
    if (finSig === lastBattleQSig) return;
    lastBattleQSig = finSig;
    qArea.innerHTML = "";
    resArea.classList.remove("hidden");
    const winner = b.participants[0];
    const iWon = winner && winner.nameKey === myKey;
    if (iWon) {
      playTone("win");
      launchConfetti();
    }
    resArea.innerHTML = `
      <div class="feedback-box ${iWon ? "ok" : "bad"}">
        <div class="reaction-row">
          ${state.memesEnabled ? `<img src="${iWon ? "/assets/memes/paisa-hi-paisa.jpg" : "/assets/memes/control-uday.jpg"}" alt="Result meme" class="reaction-meme" />` : ""}
          <div style="flex:1">
            <h3 style="margin:0 0 6px">🏆 Match Complete! Winner: ${escHtml(winner?.name || "—")} (${winner?.score || 0} pts)</h3>
            ${b.participants
              .map((p, idx) => {
                const delta = p.eloAfter != null ? p.eloAfter - p.eloBefore : 0;
                const deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
                return `<div class="mini-row" style="margin-top:6px">
                  <span><strong>#${idx + 1}</strong> ${escHtml(p.name)} (${p.correctCount}/${totalQ} correct)</span>
                  <span><strong>${p.score} pts</strong> • Rating ${p.eloBefore} → <strong>${p.eloAfter ?? p.eloBefore}</strong> (${deltaStr})</span>
                </div>`;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;
    return;
  }

  resArea.classList.add("hidden");
  const qs = b.questions || [];
  if (state.battleIdx >= qs.length) {
    const doneSig = `done:${b.roomCode}:${qs.length}`;
    if (doneSig === lastBattleQSig) return;
    lastBattleQSig = doneSig;
    qArea.innerHTML = `<div style="text-align:center;padding:18px">
      <h3>You finished all ${qs.length} questions!</h3>
      <p class="muted">Waiting for your opponent to finish, or click "End &amp; Score Match" if someone left.</p>
    </div>`;
    return;
  }

  const q = qs[state.battleIdx];
  const answeredObj = state.battleAnswers[q.id];
  const activeSig = `active:${b.roomCode}:${state.battleIdx}:${q.id}:${answeredObj ? "ans" : "open"}:${state.memesEnabled}`;
  if (activeSig === lastBattleQSig) return;
  lastBattleQSig = activeSig;
  const batMeme = getInlineQuestionMeme(q);
  qArea.innerHTML = `
    <div class="quiz-stage-split ${batMeme ? "" : "no-meme"}">
      <div>
        <div class="q-meta">
          <div class="q-meta-tags">
            <span class="q-tag">Q ${state.battleIdx + 1} / ${qs.length}</span>
            <span class="q-tag">${escHtml(q.unit.toUpperCase())}</span>
            <span class="q-tag">${escHtml(q.topic)}</span>
          </div>
          <button type="button" class="report-q-btn bat-report-btn">🚩 Report</button>
        </div>
        <p class="q-prompt">${escHtml(q.prompt)}</p>
        ${
          q.options
            ? `<div class="options-grid">
                ${q.options
                  .map((opt, idx) => {
                    let cls = "option-btn bat-opt";
                    if (answeredObj) {
                      if (opt === answeredObj.correctAnswer) cls += " correct";
                      else if (opt === answeredObj.userAnswer && !answeredObj.correct) cls += " wrong";
                    }
                    return `<button class="${cls}" data-opt="${escHtml(opt)}" ${answeredObj ? "disabled" : ""}><span class="opt-key">${OPT_KEYS[idx] || idx + 1}</span><span>${escHtml(opt)}</span></button>`;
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
                <div class="reaction-row">
                  ${state.memesEnabled ? `<img src="${pickReactionMeme(answeredObj.correct, q)}" alt="Reaction meme" class="reaction-meme" />` : ""}
                  <div style="flex:1">
                    <strong>${answeredObj.correct ? `✅ +${answeredObj.pointsEarned} battle pts!` : `❌ Answer: ${escHtml(answeredObj.correctAnswer)}`}</strong>
                    <p style="margin:6px 0 0">${escHtml(answeredObj.explanation)}</p>
                    <button class="btn-primary" id="bat-next-q" style="margin-top:10px">Next Question →</button>
                  </div>
                </div>
              </div>`
            : ""
        }
      </div>
      ${renderMemeSideCard(batMeme)}
    </div>
  `;
  qArea.querySelector(".bat-report-btn")?.addEventListener("click", () => openFeedbackModal(q));
  qArea.querySelector(".inline-meme-hide-btn")?.addEventListener("click", () => {
    state.memesEnabled = false;
    localStorage.setItem("cse306_memes", "off");
    syncMemesUi();
  });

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

// ==================== PRACTICE & QUESTION SET GENERATOR ====================
function getSelectedGenUnits() {
  return Array.from(document.querySelectorAll("#gen-units input:checked")).map((i) => i.value);
}

document.getElementById("toggle-formula-sheet-btn").addEventListener("click", () => {
  playTone("pop");
  const card = document.getElementById("formula-sheet-card");
  card.classList.toggle("hidden");
  if (!card.classList.contains("hidden") && window.innerWidth <= 980) {
    card.scrollIntoView({ behavior: "smooth", block: "start" });
  }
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

  try {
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
    document.getElementById("active-seed-badge").textContent = `Code: ${data.seed}`;
    sendPresence(`Practicing ${mode} (${data.seed})`);

    state.timerInterval = setInterval(() => {
      if (!state.quiz || state.quiz.submitted) return;
      document.getElementById("quiz-timer").textContent = fmtTime(Date.now() - state.quiz.startedAt);
    }, 1000);

    renderActiveQuestion();
    document.getElementById("quiz-arena").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    alert(err.message);
  }
}

document.getElementById("generate-btn").addEventListener("click", () => startGeneratedSet(false));
document.getElementById("load-seed-btn").addEventListener("click", () => {
  const seed = document.getElementById("gen-seed").value.trim();
  if (!seed) return alert("Enter a Quiz Code (e.g. CN-4F8A12).");
  startGeneratedSet(true);
});

document.getElementById("copy-seed-btn").addEventListener("click", () => {
  if (!state.quiz) return;
  navigator.clipboard?.writeText(state.quiz.seed);
  document.getElementById("copy-seed-btn").textContent = "Copied!";
  setTimeout(() => (document.getElementById("copy-seed-btn").textContent = "Copy"), 1500);
});

function renderActiveQuestion() {
  const quiz = state.quiz;
  if (!quiz) return;
  const q = quiz.questions[quiz.idx];
  const total = quiz.questions.length;

  document.getElementById("quiz-progress-text").textContent = `Question ${quiz.idx + 1} of ${total}`;
  document.getElementById("quiz-progress-bar").style.width = `${((quiz.idx + 1) / total) * 100}%`;
  document.getElementById("quiz-session-score").textContent = `${quiz.sessionScore} pts`;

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
        .map((opt, idx) => {
          let cls = "option-btn";
          if (userAns === opt) cls += " selected";
          if (fb) {
            if (opt === fb.correctAnswer) cls += " correct";
            else if (userAns === opt && !fb.correct) cls += " wrong";
          }
          return `<button type="button" class="${cls}" data-opt="${escHtml(opt)}" ${fb || quiz.submitted ? "disabled" : ""}><span class="opt-key">${OPT_KEYS[idx] || idx + 1}</span><span>${escHtml(opt)}</span></button>`;
        })
        .join("")}
    </div>`;
  } else {
    answerUi = `<div class="inline-group">
      <input type="text" id="q-text-input" class="input" value="${escHtml(userAns)}" placeholder="Type exact answer${q.inputUnit ? ` (${q.inputUnit})` : ""}..." ${fb || quiz.submitted ? "disabled" : ""} />
    </div>`;
  }

  const inlineMeme = getInlineQuestionMeme(q);
  const hintHtml = quiz.showHint[q.id] && q.hint ? `<div class="hint-box">💡 <strong>Hint:</strong> ${escHtml(q.hint)}</div>` : "";
  const fbHtml = fb
    ? `<div class="feedback-box ${fb.correct ? "ok" : "bad"}">
        <div class="reaction-row">
          ${state.memesEnabled ? `<img src="${pickReactionMeme(fb.correct, q)}" alt="Reaction meme" class="reaction-meme" />` : ""}
          <div style="flex:1">
            <strong>${fb.correct ? `✅ Correct! (+${fb.pointsAwarded} pts)` : `❌ Answer: ${escHtml(fb.correctAnswer)}`}</strong>
            <p style="margin:6px 0 0">${escHtml(fb.explanation)}</p>
          </div>
        </div>
      </div>`
    : "";

  const qCard = document.getElementById("quiz-question-card");
  qCard.innerHTML = `
    <div class="quiz-stage-split ${inlineMeme ? "" : "no-meme"}">
      <div>
        <div class="q-meta">
          <div class="q-meta-tags">
            <span class="q-tag">${escHtml((q.category || "mixed").toUpperCase())}</span>
            <span class="q-tag">${escHtml(q.unit.toUpperCase())}</span>
            <span class="q-tag">${escHtml(q.topic)}</span>
            <span class="q-tag">${escHtml(q.difficulty)} • ${q.points} pts</span>
          </div>
          <button type="button" class="report-q-btn quiz-report-btn">🚩 Report Question</button>
        </div>
        <p class="q-prompt">${escHtml(q.prompt)}</p>
        ${answerUi}
        ${hintHtml}
        ${fbHtml}
      </div>
      ${renderMemeSideCard(inlineMeme)}
    </div>
  `;

  qCard.querySelector(".quiz-report-btn")?.addEventListener("click", () => openFeedbackModal(q));
  qCard.querySelector(".inline-meme-hide-btn")?.addEventListener("click", () => {
    state.memesEnabled = false;
    localStorage.setItem("cse306_memes", "off");
    syncMemesUi();
  });
  qCard.querySelectorAll(".option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      quiz.answers[q.id] = btn.dataset.opt;
      qCard.querySelectorAll(".option-btn").forEach((b) => b.classList.toggle("selected", b === btn));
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
  playTone("pop");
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
    if (res.correct) {
      state.sessionStreak += 1;
      playTone(state.sessionStreak >= 3 ? "streak" : "ok");
      if (state.sessionStreak >= 3) launchConfetti();
    } else {
      state.sessionStreak = 0;
      playTone("bad");
    }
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
        showInLiveFeed: state.showInLiveFeed,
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
    if (pct >= 70) {
      playTone("win");
      launchConfetti();
    } else {
      playTone("bad");
    }
    const sumEl = document.getElementById("quiz-summary");
    sumEl.classList.remove("hidden");
    sumEl.innerHTML = `<div class="feedback-box ${pct >= 60 ? "ok" : "bad"}" style="margin-top:16px">
      <div class="reaction-row">
        ${state.memesEnabled ? `<img src="${pct >= 70 ? "/assets/memes/ye-badhiya.jpg" : pct >= 40 ? "/assets/memes/yeh-bhi-theek.jpg" : "/assets/memes/khatam-tata.jpg"}" alt="Quiz summary meme" class="reaction-meme" />` : ""}
        <div style="flex:1">
          <h3 style="margin:0 0 6px">Set ${escHtml(res.seed)} Done — ${res.correctCount}/${res.totalCount} (${pct}%)</h3>
          <p style="margin:0">Score: <strong>${res.score}/${res.maxScore}</strong> + Bonus <strong>+${res.completionBonus} pts</strong> • Time: ${fmtTime(res.elapsedMs)}</p>
        </div>
      </div>
    </div>`;
  } catch (err) {
    alert(err.message);
  }
});

// ==================== SYLLABUS, BOOK & FLASHCARDS ====================
document.querySelectorAll("#tab-syllabus .subtab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    playTone("pop");
    document.querySelectorAll("#tab-syllabus .subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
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
        (sec) => `<h4 style="margin:10px 0 4px;color:var(--primary)">${escHtml(sec.name)}</h4>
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

    return `<div class="panel-card">
      <div class="panel-head">
        <div>
          <h3>${escHtml(u.number)}: ${escHtml(u.title)}</h3>
          <span class="q-tag">${escHtml(u.co.join(", "))} • Chapters ${u.chapters.join(", ")}</span>
        </div>
        <button class="btn-outline practice-unit-btn" data-practice-unit="${escHtml(u.id)}">Practice</button>
      </div>
      ${sectionsHtml}
      ${summariesHtml}
    </div>`;
  });

  const labsHtml = state.syllabus.practicals
    .map(
      (lab) => `<div style="margin-bottom:10px">
      <strong style="color:var(--primary)">${escHtml(lab.title)}</strong>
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

  unitCards.push(`<div class="panel-card">
    <div class="panel-head">
      <div><h3>Practicals &amp; Packet Tracer</h3><span class="q-tag">CLI, Routing, Servers &amp; IPv6</span></div>
      <button class="btn-outline" id="open-cli-lab-btn">CLI Lab</button>
    </div>
    ${labsHtml}
  </div>`);

  container.innerHTML = unitCards.join("");
  document.getElementById("syllabus-progress-label").textContent = `${masteredCount} / ${totalTopics} topics checked`;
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

document.getElementById("flashcard-box").addEventListener("click", () => {
  playTone("pop");
  document.getElementById("fc-def").classList.toggle("hidden");
});
document.getElementById("fc-flip").addEventListener("click", () => {
  playTone("pop");
  document.getElementById("fc-def").classList.toggle("hidden");
});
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
          return `<code style="color:${hit ? "var(--green)" : "var(--muted)"};margin-right:8px">${hit ? "✓" : "○"} ${escHtml(c)}</code>`;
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
  outEl.textContent += `\nRouter> ${cmd}\n`;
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
        body: JSON.stringify({ missionId: active.id, playerName: state.playerName, showInLiveFeed: state.showInLiveFeed }),
      });
      syncProgressToServer();
      playTone("win");
      launchConfetti();
      outEl.textContent += `\n🎉 MISSION COMPLETE! +${active.points} pts added to Leaderboard.\n`;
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

// ==================== FEEDBACK & QUESTION ISSUE REPORTER ====================
let activeFeedbackQuestion = null;

function countWords(text) {
  const clean = String(text || "").trim();
  return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

function updateWordCharCounter(inputId, counterId, maxWords, maxChars) {
  const inp = document.getElementById(inputId);
  const el = document.getElementById(counterId);
  if (!inp || !el) return;
  const val = String(inp.value || "");
  const wc = countWords(val);
  el.textContent = `${wc} / ${maxWords} words (${val.length}/${maxChars} chars)`;
  el.style.color = wc > maxWords || val.length > maxChars ? "var(--red)" : "";
}

document.getElementById("feedback-message")?.addEventListener("input", () => {
  updateWordCharCounter("feedback-message", "feedback-counter", 100, 600);
});
document.getElementById("rep-details")?.addEventListener("input", () => {
  updateWordCharCounter("rep-details", "rep-counter", 80, 400);
});

function openFeedbackModal(questionObj = null) {
  playTone("pop");
  activeFeedbackQuestion = questionObj || null;
  const ctxEl = document.getElementById("feedback-q-context");
  const catEl = document.getElementById("feedback-category");
  const statusEl = document.getElementById("feedback-status");
  if (statusEl) {
    statusEl.className = "hidden";
    statusEl.textContent = "";
  }
  if (questionObj) {
    catEl.value = "question-error";
    ctxEl.classList.remove("hidden");
    ctxEl.innerHTML = `<strong>Attached Question (${escHtml(questionObj.topic || questionObj.unit || "")}):</strong><br/>${escHtml(String(questionObj.prompt || "").slice(0, 180))}`;
  } else {
    ctxEl.classList.add("hidden");
    ctxEl.innerHTML = "";
  }
  updateWordCharCounter("feedback-message", "feedback-counter", 100, 600);
  document.getElementById("feedback-modal").classList.remove("hidden");
}

function closeFeedbackModal() {
  document.getElementById("feedback-modal").classList.add("hidden");
}

document.getElementById("feedback-open-btn")?.addEventListener("click", () => openFeedbackModal(null));
document.getElementById("footer-feedback-btn")?.addEventListener("click", () => openFeedbackModal(null));
document.getElementById("feedback-close-btn")?.addEventListener("click", closeFeedbackModal);
document.getElementById("feedback-cancel-btn")?.addEventListener("click", closeFeedbackModal);

document.getElementById("feedback-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const statusEl = document.getElementById("feedback-status");
  const category = document.getElementById("feedback-category").value;
  const message = document.getElementById("feedback-message").value.trim();
  const wc = countWords(message);
  if (wc > 100) {
    statusEl.className = "auth-error";
    statusEl.textContent = `Please keep your report within 100 words (currently ${wc} words).`;
    return;
  }
  try {
    await api("/api/feedback", {
      method: "POST",
      body: JSON.stringify({
        playerName: state.playerName,
        category,
        questionId: activeFeedbackQuestion?.id || null,
        questionTopic: activeFeedbackQuestion?.topic || null,
        questionPrompt: activeFeedbackQuestion?.prompt || null,
        message,
      }),
    });
    playTone("ok");
    document.getElementById("feedback-message").value = "";
    updateWordCharCounter("feedback-message", "feedback-counter", 100, 600);
    statusEl.className = "feedback-box ok";
    statusEl.textContent = "Thanks! Sent privately to the administrator for review.";
  } catch (err) {
    playTone("bad");
    statusEl.className = "auth-error";
    statusEl.textContent = err.message;
  }
});

// ==================== CLASS CHAT LOUNGE & TERMS ====================
function switchLbSubtab(tab) {
  document.querySelectorAll(".lb-subtab-btn").forEach((b) => b.classList.toggle("active", b.dataset.lbtab === tab));
  document.getElementById("lb-pane-board")?.classList.toggle("hidden", tab !== "board");
  document.getElementById("lb-pane-chat")?.classList.toggle("hidden", tab !== "chat");
  document.getElementById("lb-pane-community")?.classList.toggle("hidden", tab !== "community");
  const lbActive = document.getElementById("tab-leaderboard")?.classList.contains("active");
  if (lbActive) {
    const lbNav = document.querySelector('.nav-btn[data-tab="leaderboard"]');
    const chatNav = document.getElementById("nav-chat-btn");
    if (lbNav) lbNav.classList.toggle("active", tab !== "chat");
    if (chatNav) chatNav.classList.toggle("active", tab === "chat");
  }
  if (tab === "chat") loadChatMessages();
  if (tab === "community") {
    loadStudentDirectory();
    loadFriendsSidebar();
  }
}

document.querySelectorAll(".lb-subtab-btn").forEach((b) => {
  b.addEventListener("click", () => {
    playTone("pop");
    switchLbSubtab(b.dataset.lbtab);
  });
});

document.getElementById("nav-chat-btn")?.addEventListener("click", () => {
  playTone("pop");
  switchTab("leaderboard");
  switchLbSubtab("chat");
});

function syncTermsUi() {
  const gate = document.getElementById("chat-terms-gate");
  const inp = document.getElementById("chat-input");
  const btn = document.getElementById("chat-send-btn");
  const slashBtn = document.getElementById("chat-slash-btn");
  if (gate) gate.classList.toggle("hidden", state.termsAccepted);
  if (inp) inp.disabled = !state.termsAccepted;
  if (btn) btn.disabled = !state.termsAccepted;
  if (slashBtn) slashBtn.disabled = !state.termsAccepted;
}

function updateChatStrikeBanner(strikeStatus) {
  const banner = document.getElementById("chat-strike-banner");
  if (!banner) return;
  if (!strikeStatus || !strikeStatus.strikesUsed) {
    banner.classList.add("hidden");
    banner.classList.remove("critical");
    banner.textContent = "";
    return;
  }
  const used = Number(strikeStatus.strikesUsed || 0);
  const max = Number(strikeStatus.maxStrikes || 3);
  const left = Number(strikeStatus.chancesRemaining ?? Math.max(0, max - used));
  const autoOn = strikeStatus.autoBanSlurs !== false;
  banner.classList.remove("hidden");
  banner.classList.toggle("critical", autoOn && left <= 1);
  if (autoOn && left <= 0) {
    banner.textContent = `🚫 Strike limit (${used}/${max}) reached — this device/IP is blocked from chat.`;
  } else if (autoOn) {
    banner.textContent = `⚠️ Chat Warning (${used}/${max} strikes used): ${left} ${left === 1 ? "chance" : "chances"} remaining in 30m before automatic ban.`;
  } else {
    banner.textContent = `⚠️ Warning #${used} logged for abusive language. Repeated violations risk an admin ban.`;
  }
}

function openTermsModal() {
  document.getElementById("terms-modal")?.classList.remove("hidden");
}
function closeTermsModal() {
  document.getElementById("terms-modal")?.classList.add("hidden");
}

document.getElementById("open-terms-btn")?.addEventListener("click", openTermsModal);
document.getElementById("footer-terms-btn")?.addEventListener("click", openTermsModal);
document.getElementById("chat-view-terms-btn")?.addEventListener("click", openTermsModal);
document.getElementById("chat-accept-terms-btn")?.addEventListener("click", openTermsModal);
document.getElementById("auth-read-terms-link")?.addEventListener("click", openTermsModal);
document.getElementById("terms-close-btn")?.addEventListener("click", closeTermsModal);
document.getElementById("terms-dismiss-btn")?.addEventListener("click", closeTermsModal);

document.getElementById("terms-agree-btn")?.addEventListener("click", async () => {
  state.termsAccepted = true;
  localStorage.setItem("cse306_terms", "yes");
  const chk = document.getElementById("auth-terms-check");
  if (chk) chk.checked = true;
  syncTermsUi();
  closeTermsModal();
  playTone("ok");
  try {
    await api("/api/chat/accept-terms", { method: "POST", body: JSON.stringify({}) });
  } catch {
    // ignore guest local acceptance
  }
});

function updateChatQuotaUi(chatQuota) {
  const pill = document.getElementById("chat-quota-pill");
  if (!pill || !chatQuota || !chatQuota.limits) return;
  const rem1m = Number(chatQuota.remaining1m ?? chatQuota.limits.per1m);
  const rem30m = Number(chatQuota.remaining30m ?? chatQuota.limits.per30m);
  const lim1m = Number(chatQuota.limits.per1m || 10);
  const lim30m = Number(chatQuota.limits.per30m || 50);
  const warnColor = rem1m <= 2 || rem30m <= 5 ? "var(--amber)" : "var(--muted)";
  pill.innerHTML = `<span style="color:${warnColor}">Guardrail quota: <strong>${rem1m}/${lim1m}</strong> left this min • <strong>${rem30m}/${lim30m}</strong> left (30m)</span><span>Type <code>/help</code> or click <code>/</code></span>`;
}

async function loadChatMessages() {
  try {
    const data = await api(`/api/chat?room=${encodeURIComponent(state.chatRoom)}&limit=60&playerName=${encodeURIComponent(state.playerName || "")}`);
    state.chatMessages = data.messages || [];
    updateChatStrikeBanner(data.strikeStatus);
    updateChatQuotaUi(data.chatQuota);
    renderChatMessages();
  } catch {
    // ignore
  }
}

function saveMyChatId(id) {
  state.myChatIds.add(Number(id));
  const arr = [...state.myChatIds].slice(-120);
  state.myChatIds = new Set(arr);
  localStorage.setItem("cse306_my_chat_ids", JSON.stringify(arr));
}

function canDeleteChatMessage(m) {
  if (m.isRegistered) {
    return Boolean(state.user && m.senderKey === state.user.name.toLowerCase());
  }
  return state.myChatIds.has(Number(m.id));
}

function renderChatMessages() {
  const box = document.getElementById("chat-messages-box");
  if (!box) return;
  const list = state.chatRoom === "all"
    ? state.chatMessages
    : state.chatMessages.filter((m) => m.room === state.chatRoom);
  const myKey = state.playerName.trim().toLowerCase();
  box.innerHTML = list.length
    ? list
        .map((m) => {
          if (m.isLocalNotice) {
            return `<div class="chat-msg system-notice">
              <div class="chat-msg-head">
                <strong>${escHtml(m.senderName || "System")}</strong>
                <span class="muted">${relTime(m.createdAt)}</span>
              </div>
              <div style="white-space:pre-line">${escHtml(m.message)}</div>
            </div>`;
          }
          const isMe = m.senderKey === myKey;
          const showDelete = canDeleteChatMessage(m);
          return `<div class="chat-msg ${isMe ? "me" : ""}">
            <div class="chat-msg-head">
              <span><button type="button" class="profile-link-btn" data-view-profile="${escHtml(m.senderName)}">${escHtml(m.senderName)}</button> ${m.isRegistered ? "✅" : ""} <span class="q-tag">${escHtml(m.room || "general")}</span></span>
              <span class="chat-msg-meta">
                <span class="muted">${relTime(m.createdAt)}</span>
                ${showDelete ? `<button type="button" class="chat-del-btn" data-chat-id="${m.id}" title="Delete your message">Delete</button>` : ""}
                ${!isMe ? `<button type="button" class="chat-del-btn report-user-trigger" data-report-target="${escHtml(m.senderName)}" data-report-source="chat" data-report-snippet="${escHtml(m.message)}" data-report-chatid="${m.id}" title="Report user">🚩 Report</button>` : ""}
              </span>
            </div>
            <div>${escHtml(m.message)}</div>
          </div>`;
        })
        .join("")
    : `<p class="muted" style="margin:auto">No messages in this room yet. Say hi or type / for commands!</p>`;

  box.querySelectorAll(".chat-del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msgId = Number(btn.dataset.chatId);
      const errEl = document.getElementById("chat-error");
      if (errEl) errEl.classList.add("hidden");
      try {
        await api("/api/chat/delete", {
          method: "POST",
          body: JSON.stringify({
            id: msgId,
            playerName: state.playerName,
            clientId: state.clientId,
          }),
        });
        state.chatMessages = state.chatMessages.filter((x) => Number(x.id) !== msgId);
        renderChatMessages();
        playTone("pop");
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.classList.remove("hidden");
        }
        playTone("bad");
      }
    });
  });
  box.scrollTop = box.scrollHeight;
}

document.querySelectorAll("#chat-room-pills .meme-filter-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    playTone("pop");
    state.chatRoom = pill.dataset.chatRoom || "all";
    document.querySelectorAll("#chat-room-pills .meme-filter-pill").forEach((b) => b.classList.toggle("active", b === pill));
    if (state.chatRoom !== "all") {
      document.getElementById("chat-send-room").value = state.chatRoom;
    }
    loadChatMessages();
  });
});

let isSendingChat = false;
let slashSelectedIndex = 0;

const CHAT_SLASH_COMMANDS = [
  { cmd: "/report", insert: "/report ", usage: "/report <username> [reason]", desc: "Report a student or guest right from chat" },
  { cmd: "/profile", insert: "/profile ", usage: "/profile <username>", desc: "Open a student's public profile & stats" },
  { cmd: "/chances", insert: "/chances", usage: "/chances", desc: "Check your remaining chat warnings before ban" },
  { cmd: "/shrug", insert: "/shrug ", usage: "/shrug [text]", desc: "Send message with ¯\\_(ツ)_/¯" },
  { cmd: "/gg", insert: "/gg ", usage: "/gg [text]", desc: "Send a GG WP challenge note" },
  { cmd: "/clear", insert: "/clear", usage: "/clear", desc: "Clear your local chat window" },
  { cmd: "/help", insert: "/help", usage: "/help", desc: "Show all slash commands" },
];

function pushLocalChatNotice(title, message) {
  state.chatMessages.push({
    id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    isLocalNotice: true,
    senderName: title,
    room: state.chatRoom === "all" ? "general" : state.chatRoom,
    message,
    createdAt: Date.now(),
  });
  renderChatMessages();
}

function getRecentChatUsernames() {
  const seen = new Map();
  const meLower = state.playerName.trim().toLowerCase();
  const addUser = (name, source) => {
    const clean = String(name || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (key === meLower || seen.has(key)) return;
    seen.set(key, { name: clean, source });
  };
  for (let i = state.chatMessages.length - 1; i >= 0; i--) {
    const m = state.chatMessages[i];
    if (!m.isLocalNotice) addUser(m.senderName, "recent chat");
  }
  (state.presence || []).forEach((u) => addUser(u.name, "online now"));
  (state.leaderboard || []).slice(0, 20).forEach((p) => addUser(p.name, "leaderboard"));
  return [...seen.values()];
}

function getSlashSuggestions(rawValue) {
  const val = String(rawValue || "");
  if (!val.startsWith("/")) return [];
  const lower = val.toLowerCase();
  const spaceIdx = val.indexOf(" ");
  if (spaceIdx === -1) {
    return CHAT_SLASH_COMMANDS.filter((c) => c.cmd.startsWith(lower)).map((c) => ({
      label: c.usage,
      desc: c.desc,
      insert: c.insert,
      executeNow: !c.insert.endsWith(" ") && lower === c.cmd,
    }));
  }
  const verb = val.slice(0, spaceIdx).toLowerCase();
  const rest = val.slice(spaceIdx + 1);
  if ((verb === "/report" || verb === "/profile") && !rest.includes(" ")) {
    const prefix = rest.replace(/^@/, "").toLowerCase();
    return getRecentChatUsernames()
      .filter((u) => !prefix || u.name.toLowerCase().includes(prefix))
      .slice(0, 8)
      .map((u) => ({
        label: `${verb} ${u.name}`,
        desc: `${u.source} — tap to select`,
        insert: `${verb} ${u.name}${verb === "/report" ? " " : ""}`,
        executeNow: false,
      }));
  }
  return [];
}

function hideSlashMenu() {
  const menu = document.getElementById("chat-slash-menu");
  if (menu) menu.classList.add("hidden");
  slashSelectedIndex = 0;
}

function renderSlashMenu(rawValue) {
  const menu = document.getElementById("chat-slash-menu");
  const inp = document.getElementById("chat-input");
  if (!menu || !inp) return;
  const items = getSlashSuggestions(rawValue);
  if (!items.length) {
    hideSlashMenu();
    return;
  }
  if (slashSelectedIndex >= items.length) slashSelectedIndex = 0;
  menu.classList.remove("hidden");
  menu.innerHTML = items
    .map(
      (item, idx) => `<button type="button" class="chat-slash-item ${idx === slashSelectedIndex ? "active" : ""}" data-slash-idx="${idx}" data-insert="${escHtml(item.insert)}">
        <span class="chat-slash-cmd">${escHtml(item.label)}</span>
        <span class="chat-slash-desc">${escHtml(item.desc)}</span>
      </button>`
    )
    .join("");
  menu.querySelectorAll(".chat-slash-item").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      inp.value = btn.dataset.insert || "/";
      inp.focus();
      const idx = Number(btn.dataset.slashIdx || 0);
      if (items[idx]?.executeNow) {
        hideSlashMenu();
        document.getElementById("chat-form")?.requestSubmit();
      } else {
        renderSlashMenu(inp.value);
      }
    });
  });
}

function inferReportCategory(text) {
  const s = String(text || "").toLowerCase();
  if (/slur|abuse|bad|bc|mc|swear|harass|toxic/.test(s)) return "slurs-harassment";
  if (/spam|flood|repeat/.test(s)) return "spam-flood";
  if (/evad|alt|ban/.test(s)) return "ban-evasion";
  if (/bot|cheat|script|hack/.test(s)) return "cheating-bot";
  if (/name|username/.test(s)) return "inappropriate-name";
  return "other";
}

function findLatestChatFrom(username) {
  const key = String(username || "").trim().toLowerCase();
  for (let i = state.chatMessages.length - 1; i >= 0; i--) {
    const m = state.chatMessages[i];
    if (!m.isLocalNotice && String(m.senderKey || m.senderName || "").toLowerCase() === key) {
      return m;
    }
  }
  return null;
}

async function handleChatSlashCommand(rawText) {
  const trimmed = rawText.trim();
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = trimmed.slice(parts[0].length).trim();

  if (cmd === "/help") {
    pushLocalChatNotice(
      "Chat Commands",
      CHAT_SLASH_COMMANDS.map((c) => `${c.usage} — ${c.desc}`).join("\n")
    );
    return { handled: true };
  }

  if (cmd === "/clear") {
    state.chatMessages = [];
    pushLocalChatNotice("Local Chat Cleared", "Cleared your current view (server chat history remains intact).");
    return { handled: true };
  }

  if (cmd === "/chances") {
    const data = await api(`/api/chat?room=general&limit=1&playerName=${encodeURIComponent(state.playerName || "")}`);
    updateChatStrikeBanner(data.strikeStatus);
    updateChatQuotaUi(data.chatQuota);
    const st = data.strikeStatus || { strikesUsed: 0, maxStrikes: 3, chancesRemaining: 3, autoBanSlurs: true };
    const q = data.chatQuota;
    const quotaLine = q
      ? `\nMessage quota left: ${q.remaining1m}/${q.limits.per1m} (this min) • ${q.remaining30m}/${q.limits.per30m} (next 30m).`
      : "";
    pushLocalChatNotice(
      "Moderation Status",
      (st.autoBanSlurs
        ? `Strikes used in last 30m: ${st.strikesUsed}/${st.maxStrikes}. You have ${st.chancesRemaining} ${st.chancesRemaining === 1 ? "chance" : "chances"} left before automatic ban.`
        : `Strikes logged in last 30m: ${st.strikesUsed}. Keep chat respectful!`) + quotaLine
    );
    return { handled: true };
  }

  if (cmd === "/profile") {
    const target = (parts[1] || "").replace(/^@/, "").trim();
    if (!target) {
      pushLocalChatNotice("Usage", "Type /profile <username> to view a student profile.");
      return { handled: true };
    }
    openProfileModal(target, "overview");
    return { handled: true };
  }

  if (cmd === "/report") {
    const targetName = (parts[1] || "").replace(/^@/, "").trim();
    const reasonText = parts.slice(2).join(" ").trim();
    const lastMsg = targetName ? findLatestChatFrom(targetName) : null;
    if (!targetName) {
      openReportUserModal({ source: "chat" });
      return { handled: true };
    }
    if (!reasonText) {
      openReportUserModal({
        targetName,
        source: "chat",
        evidenceSnippet: lastMsg ? lastMsg.message : "",
        chatMessageId: lastMsg ? Number(lastMsg.id) : null,
      });
      return { handled: true };
    }
    await api("/api/report-user", {
      method: "POST",
      body: JSON.stringify({
        reporterName: state.playerName,
        targetName,
        reason: inferReportCategory(reasonText),
        details: reasonText,
        source: "chat",
        evidenceSnippet: lastMsg ? lastMsg.message : "",
        chatMessageId: lastMsg ? Number(lastMsg.id) : null,
      }),
    });
    playTone("ok");
    pushLocalChatNotice("Report Submitted", `🚩 Reported "${targetName}" (${reasonText}). Admins have been alerted immediately.`);
    return { handled: true };
  }

  if (cmd === "/shrug") {
    return { handled: false, rewriteMessage: rest ? `${rest} ¯\\_(ツ)_/¯` : "¯\\_(ツ)_/¯" };
  }

  if (cmd === "/gg") {
    return { handled: false, rewriteMessage: rest ? `GG WP! ${rest}` : "GG WP! Anyone up for a CSE306 1v1?" };
  }

  throw new Error(`Unknown command "${cmd}". Type /help or click "/" to see available commands.`);
}

document.getElementById("chat-slash-btn")?.addEventListener("click", () => {
  const inp = document.getElementById("chat-input");
  const menu = document.getElementById("chat-slash-menu");
  if (!inp) return;
  if (menu && !menu.classList.contains("hidden")) {
    hideSlashMenu();
    inp.focus();
    return;
  }
  if (!inp.value.startsWith("/")) inp.value = "/";
  inp.focus();
  renderSlashMenu(inp.value);
});

document.getElementById("chat-input")?.addEventListener("input", (e) => {
  slashSelectedIndex = 0;
  renderSlashMenu(e.target.value);
});

document.getElementById("chat-input")?.addEventListener("blur", () => {
  setTimeout(hideSlashMenu, 160);
});

document.getElementById("chat-input")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.repeat) {
    e.preventDefault();
    return;
  }
  const menu = document.getElementById("chat-slash-menu");
  const inp = e.target;
  const menuOpen = menu && !menu.classList.contains("hidden");
  if (!menuOpen) return;
  const items = getSlashSuggestions(inp.value);
  if (!items.length) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    slashSelectedIndex = (slashSelectedIndex + 1) % items.length;
    renderSlashMenu(inp.value);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    slashSelectedIndex = (slashSelectedIndex - 1 + items.length) % items.length;
    renderSlashMenu(inp.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    hideSlashMenu();
  } else if (e.key === "Tab" || (e.key === "Enter" && !items[slashSelectedIndex]?.executeNow && inp.value.trim().indexOf(" ") === -1)) {
    e.preventDefault();
    const chosen = items[slashSelectedIndex];
    if (chosen) {
      inp.value = chosen.insert;
      renderSlashMenu(inp.value);
    }
  } else if (e.key === "Enter" && inp.value.trim().startsWith("/") && items[slashSelectedIndex] && !items[slashSelectedIndex].executeNow && inp.value.trim().split(/\s+/).length === 2 && inp.value.trim().indexOf(" ") > 0 && inp.value.slice(-1) !== " ") {
    // When completing a username for "/report al", Tab/Enter completes the selected username
    e.preventDefault();
    inp.value = items[slashSelectedIndex].insert;
    renderSlashMenu(inp.value);
  }
});

document.getElementById("chat-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSendingChat) return;
  const errEl = document.getElementById("chat-error");
  errEl.classList.add("hidden");
  if (!state.termsAccepted) return openTermsModal();
  const inp = document.getElementById("chat-input");
  const sendBtn = document.getElementById("chat-send-btn");
  const room = document.getElementById("chat-send-room").value || "general";
  let msgText = inp.value.trim();
  if (!msgText) return;
  hideSlashMenu();

  isSendingChat = true;
  if (sendBtn) sendBtn.disabled = true;
  // Clear input immediately so rapid Enter presses cannot re-submit the same draft
  inp.value = "";
  try {
    if (msgText.startsWith("/")) {
      const cmdRes = await handleChatSlashCommand(msgText);
      if (cmdRes.handled) {
        return;
      }
      if (cmdRes.rewriteMessage) {
        msgText = cmdRes.rewriteMessage;
      }
    }
    const res = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        playerName: state.playerName,
        clientId: state.clientId,
        room,
        message: msgText,
        acceptedTerms: state.termsAccepted,
      }),
    });
    if (res.strikeStatus) updateChatStrikeBanner(res.strikeStatus);
    if (res.chatQuota) updateChatQuotaUi(res.chatQuota);
    if (res.message) {
      saveMyChatId(res.message.id);
      if (!state.chatMessages.some((m) => m.id === res.message.id)) {
        state.chatMessages.push(res.message);
      }
      renderChatMessages();
    }
    playTone("pop");
  } catch (err) {
    if (err.chatQuota) updateChatQuotaUi(err.chatQuota);
    if (typeof err.strikesUsed === "number") {
      updateChatStrikeBanner({
        strikesUsed: err.strikesUsed,
        maxStrikes: err.maxStrikes,
        chancesRemaining: err.chancesRemaining,
        autoBanSlurs: err.autoBanSlurs,
      });
    }
    if (!inp.value.trim()) inp.value = msgText;
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
    playTone("bad");
  } finally {
    isSendingChat = false;
    if (sendBtn) sendBtn.disabled = false;
  }
});

// ==================== GITHUB / LEETCODE PUBLIC PROFILES, SETTINGS & FRIENDS ====================
let activeViewedProfile = null;
let draftAvatarUrl = null;

function switchProfileTab(tabName) {
  document.getElementById("prof-tab-overview-btn")?.classList.toggle("active", tabName === "overview");
  document.getElementById("prof-tab-settings-btn")?.classList.toggle("active", tabName === "settings");
  document.getElementById("prof-pane-overview")?.classList.toggle("hidden", tabName !== "overview");
  document.getElementById("prof-pane-settings")?.classList.toggle("hidden", tabName !== "settings");
}

document.getElementById("prof-tab-overview-btn")?.addEventListener("click", () => switchProfileTab("overview"));
document.getElementById("prof-tab-settings-btn")?.addEventListener("click", () => switchProfileTab("settings"));
document.getElementById("profile-close-btn")?.addEventListener("click", () => {
  document.getElementById("profile-modal")?.classList.add("hidden");
});
document.getElementById("settings-logout-btn")?.addEventListener("click", performSignOut);

function syncSettingsPreview() {
  const prevEl = document.getElementById("set-avatar-preview");
  if (prevEl) prevEl.innerHTML = renderAvatarContent(draftAvatarUrl, state.user?.name || state.playerName);
  document.querySelectorAll(".preset-av-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.preset === draftAvatarUrl);
  });
}

function populateSettingsForm(prof) {
  draftAvatarUrl = prof.avatarUrl || null;
  document.getElementById("set-section").value = prof.section || "";
  document.getElementById("set-bio").value = prof.bio || "";
  document.getElementById("set-github").value = prof.githubUrl || "";
  document.getElementById("set-linkedin").value = prof.linkedinUrl || "";
  document.getElementById("set-show-scores").checked = prof.showScoresPublic !== false;
  document.getElementById("set-show-activity").checked = prof.showActivityPublic !== false;
  const feedEl = document.getElementById("set-show-live-feed");
  if (feedEl) feedEl.checked = prof.showInLiveFeed !== false;
  document.getElementById("set-allow-friends").checked = prof.allowFriendRequests !== false;
  const st = document.getElementById("set-status-msg");
  if (st) st.className = "hidden";
  syncSettingsPreview();
}

document.querySelectorAll(".preset-av-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    draftAvatarUrl = btn.dataset.preset;
    syncSettingsPreview();
  });
});

document.getElementById("set-avatar-clear")?.addEventListener("click", () => {
  draftAvatarUrl = null;
  const fileInp = document.getElementById("set-avatar-file");
  if (fileInp) fileInp.value = "";
  syncSettingsPreview();
});

document.getElementById("set-avatar-file")?.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const size = 160;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minDim = Math.min(img.width, img.height);
      const sx = Math.max(0, (img.width - minDim) / 2);
      const sy = Math.max(0, (img.height - minDim) / 2);
      ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
      draftAvatarUrl = canvas.toDataURL("image/jpeg", 0.82);
      syncSettingsPreview();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

document.getElementById("profile-settings-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const st = document.getElementById("set-status-msg");
  try {
    const res = await api("/api/profile/settings", {
      method: "POST",
      body: JSON.stringify({
        avatarUrl: draftAvatarUrl,
        section: document.getElementById("set-section").value.trim(),
        bio: document.getElementById("set-bio").value.trim(),
        githubUrl: document.getElementById("set-github").value.trim(),
        linkedinUrl: document.getElementById("set-linkedin").value.trim(),
        showScoresPublic: document.getElementById("set-show-scores").checked,
        showActivityPublic: document.getElementById("set-show-activity").checked,
        showInLiveFeed: document.getElementById("set-show-live-feed")?.checked !== false,
        allowFriendRequests: document.getElementById("set-allow-friends").checked,
      }),
    });
    state.user = res.user;
    state.showInLiveFeed = res.user.showInLiveFeed !== false;
    localStorage.setItem("cse306_live_feed", state.showInLiveFeed ? "on" : "off");
    syncLiveFeedUi();
    renderPlayerHeaderAndProfile();
    if (st) {
      st.className = "feedback-box ok";
      st.textContent = "✓ Profile & privacy settings saved!";
    }
    playTone("ok");
    if (activeViewedProfile && res.user) {
      activeViewedProfile = { ...activeViewedProfile, ...res.user };
      document.getElementById("prof-avatar-box").innerHTML = renderAvatarContent(res.user.avatarUrl, res.user.name);
      document.getElementById("prof-bio-text").textContent = res.user.bio || "Add a short bio & GitHub/LinkedIn in Profile Settings.";
    }
  } catch (err) {
    if (st) {
      st.className = "auth-error";
      st.textContent = err.message;
    }
    playTone("bad");
  }
});

async function friendAction(endpoint, targetUsername) {
  try {
    await api(endpoint, { method: "POST", body: JSON.stringify({ targetUsername }) });
    playTone("ok");
    if (activeViewedProfile) await openProfileModal(activeViewedProfile.name, "overview");
    loadFriendsSidebar();
  } catch (err) {
    alert(err.message);
  }
}

async function openProfileModal(username, initialTab = "overview") {
  const modal = document.getElementById("profile-modal");
  if (!modal || !username) return;
  modal.classList.remove("hidden");
  switchProfileTab("overview");
  document.getElementById("prof-display-name").textContent = "Loading...";
  document.getElementById("prof-meta-pills").innerHTML = "";
  document.getElementById("prof-bio-text").textContent = "";
  document.getElementById("prof-social-links").innerHTML = "";
  document.getElementById("prof-action-area").innerHTML = "";
  document.getElementById("prof-friends-list").innerHTML = "";
  document.getElementById("prof-stats-section").innerHTML = "";
  document.getElementById("prof-heatmap-grid").innerHTML = "";
  document.getElementById("prof-unit-bars").innerHTML = "";
  document.getElementById("prof-recent-events").innerHTML = "";

  try {
    const data = await api(`/api/profile/${encodeURIComponent(username)}`);
    const p = data.profile;
    activeViewedProfile = p;

    document.getElementById("prof-tab-settings-btn")?.classList.toggle("hidden", !p.isOwner || !p.isRegistered);
    if (p.isOwner && p.isRegistered) populateSettingsForm(p);
    if (p.isOwner && initialTab === "settings") switchProfileTab("settings");

    document.getElementById("prof-avatar-box").innerHTML = renderAvatarContent(p.avatarUrl, p.name);
    document.getElementById("prof-display-name").textContent = p.name;

    const pills = [];
    if (p.isRegistered) pills.push(`<span class="tag-pill green">✓ Verified Student</span>`);
    else pills.push(`<span class="q-tag">Guest Session</span>`);
    if (p.section) pills.push(`<span class="tag-pill blue">${escHtml(p.section)}</span>`);
    if (p.stats && p.stats.tier) pills.push(`<span class="tag-pill">${p.stats.tier.badge} ${escHtml(p.stats.tier.name)}</span>`);
    if (p.scoresHidden) pills.push(`<span class="q-tag">🔒 Scores Private</span>`);
    document.getElementById("prof-meta-pills").innerHTML = pills.join("");

    document.getElementById("prof-bio-text").textContent = p.bio || (p.isOwner ? "Add a short bio & GitHub/LinkedIn in Profile Settings." : "No bio added yet.");

    const socials = [];
    if (p.githubUrl) socials.push(`<a class="social-pill" href="${escHtml(p.githubUrl)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>`);
    if (p.linkedinUrl) socials.push(`<a class="social-pill" href="${escHtml(p.linkedinUrl)}" target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>`);
    document.getElementById("prof-social-links").innerHTML = socials.join("");

    // Actions (edit/signout if owner, friend request controls if viewer)
    const actEl = document.getElementById("prof-action-area");
    if (p.isOwner && p.isRegistered) {
      actEl.innerHTML = `
        <button type="button" class="btn-primary full-width" id="prof-open-edit-btn">⚙️ Edit Profile &amp; Privacy</button>
        <button type="button" class="btn-outline full-width" id="prof-modal-logout-btn" style="color:var(--red);border-color:var(--red)">Sign Out</button>
      `;
      document.getElementById("prof-open-edit-btn")?.addEventListener("click", () => switchProfileTab("settings"));
      document.getElementById("prof-modal-logout-btn")?.addEventListener("click", performSignOut);
    } else if (!p.isRegistered) {
      actEl.innerHTML = `<span class="muted" style="font-size:0.78rem">Guest profiles cannot be added as friends.</span>`;
    } else if (!state.user) {
      actEl.innerHTML = `<button type="button" class="btn-outline full-width" id="prof-signin-friend-btn">Sign in to Add Friend</button>`;
      document.getElementById("prof-signin-friend-btn")?.addEventListener("click", () => {
        modal.classList.add("hidden");
        openAuthModal();
      });
    } else if (p.friendshipStatus === "friends") {
      actEl.innerHTML = `<button type="button" class="btn-outline full-width" id="prof-rm-friend-btn">✓ Friends (Click to Unfriend)</button>`;
      document.getElementById("prof-rm-friend-btn")?.addEventListener("click", () => friendAction("/api/friends/remove", p.name));
    } else if (p.friendshipStatus === "outgoing_pending") {
      actEl.innerHTML = `<button type="button" class="btn-outline full-width" id="prof-cancel-friend-btn">⏳ Request Sent (Cancel)</button>`;
      document.getElementById("prof-cancel-friend-btn")?.addEventListener("click", () => friendAction("/api/friends/remove", p.name));
    } else if (p.friendshipStatus === "incoming_pending") {
      actEl.innerHTML = `
        <button type="button" class="btn-primary full-width" id="prof-accept-friend-btn">✓ Accept Friend Request</button>
        <button type="button" class="btn-outline full-width" id="prof-decline-friend-btn">Decline</button>
      `;
      document.getElementById("prof-accept-friend-btn")?.addEventListener("click", () => friendAction("/api/friends/respond", p.name));
      document.getElementById("prof-decline-friend-btn")?.addEventListener("click", async () => {
        await api("/api/friends/respond", { method: "POST", body: JSON.stringify({ targetUsername: p.name, action: "decline" }) });
        openProfileModal(p.name, "overview");
      });
    } else if (!p.allowFriendRequests) {
      actEl.innerHTML = `<span class="muted" style="font-size:0.78rem">Friend requests turned off by user.</span>`;
    } else {
      actEl.innerHTML = `<button type="button" class="btn-primary full-width" id="prof-add-friend-btn">+ Add Friend</button>`;
      document.getElementById("prof-add-friend-btn")?.addEventListener("click", () => friendAction("/api/friends/request", p.name));
    }
    if (!p.isOwner) {
      actEl.insertAdjacentHTML(
        "beforeend",
        `<button type="button" class="btn-outline full-width report-user-trigger" style="margin-top:8px;color:var(--red);border-color:var(--red)" data-report-target="${escHtml(p.name)}" data-report-source="profile">🚩 Report User</button>`
      );
    }

    // Friends chips
    document.getElementById("prof-friends-count").textContent = p.friendsCount || 0;
    document.getElementById("prof-friends-list").innerHTML = (p.friends || []).length
      ? p.friends
          .map(
            (f) => `<button type="button" class="friend-chip-btn" data-view-profile="${escHtml(f.name)}">
              <span class="avatar-sm" style="width:20px;height:20px;font-size:0.68rem">${renderAvatarContent(f.avatarUrl, f.name)}</span>
              <span>${escHtml(f.name)}</span>
            </button>`
          )
          .join("")
      : `<span class="muted" style="font-size:0.78rem">No friends listed yet.</span>`;

    // Right column KPIs
    const statsEl = document.getElementById("prof-stats-section");
    if (p.scoresHidden || !p.stats) {
      statsEl.innerHTML = `<div class="profile-card-box"><strong>🔒 Public Stats Hidden</strong><p class="muted" style="margin:4px 0 0;font-size:0.84rem">${escHtml(p.name)} chose to keep their rating, score, and practice accuracy private.</p></div>`;
    } else {
      const s = p.stats;
      statsEl.innerHTML = `<div class="profile-kpi-row">
        <div class="profile-kpi"><span>Rating (ELO)</span><strong>${s.elo}</strong></div>
        <div class="profile-kpi"><span>Total Score</span><strong>${s.totalScore}</strong></div>
        <div class="profile-kpi"><span>Solved / Acc</span><strong>${s.questionsSolved} (${s.accuracy}%)</strong></div>
        <div class="profile-kpi"><span>1v1 W-L / Streak</span><strong>${s.wins}-${s.losses} • 🔥${s.bestStreak}</strong></div>
      </div>`;
    }

    // Heatmap
    const hmEl = document.getElementById("prof-heatmap-grid");
    if (p.activityHidden || !(p.heatmap || []).length) {
      hmEl.innerHTML = `<span class="muted" style="grid-column:1 / -1;font-size:0.82rem">Activity heatmap is hidden or no activity yet.</span>`;
    } else {
      hmEl.innerHTML = p.heatmap
        .map((c) => {
          const lv = c.count === 0 ? "" : c.count <= 2 ? "lv1" : c.count <= 5 ? "lv2" : "lv3";
          return `<div class="hm-cell ${lv}" title="${c.date}: ${c.count} actions"></div>`;
        })
        .join("");
    }

    // Unit bars
    const unitBarsEl = document.getElementById("prof-unit-bars");
    if (p.scoresHidden || !p.stats) {
      unitBarsEl.innerHTML = `<span class="muted" style="font-size:0.82rem">Hidden by privacy settings.</span>`;
    } else {
      const unitNames = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"];
      const us = p.stats.unitScores || {};
      unitBarsEl.innerHTML = unitNames
        .map((uid) => {
          const u = us[uid] || { solved: 0, attempted: 0 };
          const pct = u.attempted > 0 ? Math.round((u.solved / u.attempted) * 100) : 0;
          return `<div class="unit-bar-row">
            <div class="unit-bar-label"><span>${uid.toUpperCase()}</span><span>${u.solved}/${u.attempted} (${pct}%)</span></div>
            <div class="progress-track" style="height:7px;margin:0"><div class="progress-fill ${pct >= 70 ? "green" : ""}" style="width:${Math.max(3, pct)}%"></div></div>
          </div>`;
        })
        .join("");
    }

    // Recent events
    const evEl = document.getElementById("prof-recent-events");
    if (p.activityHidden) {
      evEl.innerHTML = `<span class="muted" style="font-size:0.82rem">Recent activity is private.</span>`;
    } else if (!(p.recentEvents || []).length) {
      evEl.innerHTML = `<span class="muted" style="font-size:0.82rem">No recent quiz solves or battles yet.</span>`;
    } else {
      evEl.innerHTML = p.recentEvents
        .map((ev) => `<div class="feed-item">${escHtml(ev.summary)} <span class="muted">(${relTime(ev.createdAt)})</span></div>`)
        .join("");
    }
  } catch (err) {
    document.getElementById("prof-display-name").textContent = username;
    document.getElementById("prof-stats-section").innerHTML = `<div class="auth-error">${escHtml(err.message)}</div>`;
  }
}

async function loadStudentDirectory() {
  const grid = document.getElementById("student-dir-grid");
  if (!grid) return;
  const q = document.getElementById("student-dir-search")?.value.trim() || "";
  try {
    const res = await api(`/api/profiles/search?q=${encodeURIComponent(q)}&limit=30`);
    const list = res.profiles || [];
    grid.innerHTML = list.length
      ? list
          .map(
            (u) => `<div class="dir-card" data-view-profile="${escHtml(u.name)}">
              <div class="dir-card-head">
                <span class="avatar-sm">${renderAvatarContent(u.avatarUrl, u.name)}</span>
                <div style="min-width:0">
                  <strong style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(u.name)}</strong>
                  <small class="muted">${u.section ? escHtml(u.section) : "CSE306 Student"}</small>
                </div>
              </div>
              <div class="muted" style="font-size:0.8rem">${escHtml((u.bio || "View profile, heatmap & stats").slice(0, 72))}</div>
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.78rem">
                <span>${u.tier?.badge || "🌱"} ${escHtml(u.tier?.name || "Rookie")}</span>
                <strong>${u.showScoresPublic ? `${u.elo} ELO` : "🔒 Hidden"}</strong>
              </div>
            </div>`
          )
          .join("")
      : `<p class="muted">No matching registered accounts yet.</p>`;
  } catch {
    grid.innerHTML = `<p class="muted">Could not load students directory.</p>`;
  }
}

async function loadFriendsSidebar() {
  const box = document.getElementById("friends-sidebar-box");
  const pill = document.getElementById("friends-count-pill");
  if (!box) return;
  if (!state.token || !state.user) {
    if (pill) pill.textContent = "0";
    box.innerHTML = `<p class="muted">Sign in to add friends, accept friend requests, and view classmates' profiles.</p>`;
    return;
  }
  try {
    const data = await api("/api/friends");
    const totalCount = (data.friends || []).length;
    const reqCount = (data.incomingRequests || []).length;
    if (pill) pill.textContent = reqCount ? `${totalCount} (+${reqCount})` : String(totalCount);

    let html = "";
    if (reqCount) {
      html += `<div class="field-label">Incoming Requests (${reqCount})</div>`;
      html += data.incomingRequests
        .map(
          (r) => `<div class="friend-req-row">
            <button type="button" class="profile-link-btn" data-view-profile="${escHtml(r.name)}">
              <span class="avatar-sm" style="width:24px;height:24px;font-size:0.72rem">${renderAvatarContent(r.avatarUrl, r.name)}</span>
              <span>${escHtml(r.name)}</span>
            </button>
            <div style="display:flex;gap:5px">
              <button type="button" class="btn-chip fr-resp-btn" data-user="${escHtml(r.name)}" data-act="accept">Accept</button>
              <button type="button" class="btn-chip btn-chip-danger fr-resp-btn" data-user="${escHtml(r.name)}" data-act="decline">✕</button>
            </div>
          </div>`
        )
        .join("");
    }
    html += `<div class="field-label" style="margin-top:8px">Friends (${totalCount})</div>`;
    html += totalCount
      ? data.friends
          .map(
            (f) => `<div class="friend-req-row" style="cursor:pointer" data-view-profile="${escHtml(f.name)}">
              <span style="display:inline-flex;align-items:center;gap:8px">
                <span class="avatar-sm" style="width:26px;height:26px;font-size:0.75rem">${renderAvatarContent(f.avatarUrl, f.name)}</span>
                <strong>${escHtml(f.name)}</strong>
              </span>
              <span class="muted" style="font-size:0.76rem">${f.elo ? `${f.elo} ELO` : "🔒"}</span>
            </div>`
          )
          .join("")
      : `<p class="muted" style="font-size:0.84rem">No friends yet. Click any student on Leaderboard or Search to add friends!</p>`;

    if ((data.outgoingRequests || []).length) {
      html += `<div class="field-label" style="margin-top:10px">Sent Requests (${data.outgoingRequests.length})</div>`;
      html += data.outgoingRequests
        .map((o) => `<div class="muted" style="font-size:0.8rem;margin-bottom:4px">⏳ Waiting on <strong>${escHtml(o.name)}</strong></div>`)
        .join("");
    }
    box.innerHTML = html;

    box.querySelectorAll(".fr-resp-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await api("/api/friends/respond", {
            method: "POST",
            body: JSON.stringify({ targetUsername: btn.dataset.user, action: btn.dataset.act }),
          });
          loadFriendsSidebar();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  } catch {
    box.innerHTML = `<p class="muted">Could not load friends right now.</p>`;
  }
}

document.getElementById("student-dir-search-btn")?.addEventListener("click", loadStudentDirectory);
document.getElementById("student-dir-search")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadStudentDirectory();
});

// Global top search bar typeahead + jump to Students & Friends
let gsTimer = null;
const gsInput = document.getElementById("global-student-search");
const gsDrop = document.getElementById("global-search-dropdown");

async function runGlobalSearch(q) {
  if (!gsDrop) return;
  try {
    const res = await api(`/api/profiles/search?q=${encodeURIComponent(q)}&limit=12`);
    const list = res.profiles || [];
    gsDrop.classList.remove("hidden");
    gsDrop.innerHTML = list.length
      ? list
          .map(
            (u) => `<button type="button" class="gs-item" data-view-profile="${escHtml(u.name)}">
              <span class="gs-item-left">
                <span class="avatar-sm" style="width:28px;height:28px;font-size:0.78rem">${renderAvatarContent(u.avatarUrl, u.name)}</span>
                <span>
                  <strong style="display:block;font-size:0.86rem">${escHtml(u.name)} ${u.isRegistered ? "✓" : ""}</strong>
                  <small class="muted">${u.section ? escHtml(u.section) : u.isRegistered ? "Registered Student" : "Guest Player"}</small>
                </span>
              </span>
              <span class="muted" style="font-size:0.78rem">${u.showScoresPublic ? `${u.tier?.badge || "🌱"} ${u.elo || 1000}` : "🔒 Private"}</span>
            </button>`
          )
          .join("")
      : `<div class="muted" style="padding:10px;font-size:0.84rem">No students matched "${escHtml(q)}". Ask them to create an account or play a quiz first!</div>`;
  } catch {
    gsDrop.classList.add("hidden");
  }
}

gsInput?.addEventListener("input", () => {
  clearTimeout(gsTimer);
  const q = gsInput.value.trim();
  if (!q) {
    gsDrop?.classList.add("hidden");
    return;
  }
  gsTimer = setTimeout(() => runGlobalSearch(q), 180);
});

gsInput?.addEventListener("focus", () => {
  const q = gsInput.value.trim();
  if (q || document.activeElement === gsInput) {
    runGlobalSearch(q);
  }
});

gsInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const first = gsDrop?.querySelector("[data-view-profile]");
    if (first) {
      openProfileModal(first.dataset.viewProfile, "overview");
      gsDrop.classList.add("hidden");
    } else {
      runGlobalSearch(gsInput.value.trim());
    }
  } else if (e.key === "Escape") {
    gsDrop?.classList.add("hidden");
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#global-search-wrap")) {
    gsDrop?.classList.add("hidden");
  }
});

document.getElementById("global-friends-btn")?.addEventListener("click", () => {
  playTone("pop");
  switchTab("leaderboard");
  switchLbSubtab("community");
});

document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-view-profile]");
  if (!trigger) return;
  const targetName = trigger.dataset.viewProfile;
  if (targetName) {
    gsDrop?.classList.add("hidden");
    playTone("pop");
    openProfileModal(targetName, "overview");
  }
});

// ==================== REPORT USER MODAL ====================
let reportDraftCtx = { source: "profile", evidenceSnippet: "", chatMessageId: null };

function openReportUserModal({ targetName = "", source = "profile", evidenceSnippet = "", chatMessageId = null } = {}) {
  playTone("pop");
  reportDraftCtx = { source, evidenceSnippet, chatMessageId };
  const modal = document.getElementById("report-user-modal");
  const targetInp = document.getElementById("rep-target-name");
  const snipBox = document.getElementById("rep-snippet-box");
  const detailsInp = document.getElementById("rep-details");
  const statusEl = document.getElementById("rep-status");
  if (targetInp) targetInp.value = targetName || "";
  if (detailsInp) detailsInp.value = "";
  updateWordCharCounter("rep-details", "rep-counter", 80, 400);
  if (statusEl) {
    statusEl.className = "hidden";
    statusEl.textContent = "";
  }
  if (snipBox) {
    if (evidenceSnippet) {
      snipBox.textContent = `Evidence: "${String(evidenceSnippet).slice(0, 180)}"`;
      snipBox.classList.remove("hidden");
    } else {
      snipBox.classList.add("hidden");
      snipBox.textContent = "";
    }
  }
  modal?.classList.remove("hidden");
}

function closeReportUserModal() {
  document.getElementById("report-user-modal")?.classList.add("hidden");
}

document.getElementById("report-user-close-btn")?.addEventListener("click", closeReportUserModal);
document.getElementById("report-user-cancel-btn")?.addEventListener("click", closeReportUserModal);
document.getElementById("chat-report-any-btn")?.addEventListener("click", () => {
  openReportUserModal({ source: "chat" });
});

document.addEventListener("click", (e) => {
  const repBtn = e.target.closest(".report-user-trigger");
  if (!repBtn) return;
  openReportUserModal({
    targetName: repBtn.dataset.reportTarget || "",
    source: repBtn.dataset.reportSource || "profile",
    evidenceSnippet: repBtn.dataset.reportSnippet || "",
    chatMessageId: repBtn.dataset.reportChatid ? Number(repBtn.dataset.reportChatid) : null,
  });
});

document.getElementById("report-user-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const statusEl = document.getElementById("rep-status");
  const targetName = document.getElementById("rep-target-name")?.value.trim() || "";
  const reason = document.getElementById("rep-reason")?.value || "other";
  const details = document.getElementById("rep-details")?.value.trim() || "";
  if (countWords(details) > 80) {
    if (statusEl) {
      statusEl.className = "auth-error";
      statusEl.textContent = "Please keep report details within 80 words.";
    }
    return;
  }
  try {
    await api("/api/report-user", {
      method: "POST",
      body: JSON.stringify({
        reporterName: state.playerName,
        targetName,
        reason,
        details,
        source: reportDraftCtx.source,
        evidenceSnippet: reportDraftCtx.evidenceSnippet,
        chatMessageId: reportDraftCtx.chatMessageId,
      }),
    });
    playTone("ok");
    const repDetEl = document.getElementById("rep-details");
    if (repDetEl) repDetEl.value = "";
    updateWordCharCounter("rep-details", "rep-counter", 80, 400);
    if (statusEl) {
      statusEl.className = "feedback-box ok";
      statusEl.textContent = `Reported "${targetName}". An administrator has been alerted immediately.`;
    }
    setTimeout(() => closeReportUserModal(), 1200);
  } catch (err) {
    playTone("bad");
    if (statusEl) {
      statusEl.className = "auth-error";
      statusEl.textContent = err.message;
    }
  }
});

// Close any open modal via backdrop click or Escape key
document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) backdrop.classList.add("hidden");
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
  }
});

// ==================== BOOT ====================
(async function init() {
  await ensureDeviceFingerprint();
  await restoreSession();
  syncTermsUi();
  connectSSE();
  sendPresence("On Home Hub");
  setInterval(() => sendPresence("Active in CSE306 Hub"), 25000);
  await Promise.all([
    loadSyllabus(),
    loadFormulas(),
    loadMemes(),
    loadTextbookQuestions(),
    loadFlashcards(),
    loadLabMissions(),
    loadFlashQuestion(),
    loadChatMessages(),
  ]);
  runCidrCalc();
  runCrcCalc();
  renderPlayerHeaderAndProfile();
  initScrollEffects();
})();
