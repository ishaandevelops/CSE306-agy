const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const PUBLIC_DIR = path.join(__dirname, "public");

if (process.env.VERCEL) {
  const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  module.exports = (req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(indexHtml);
  };
} else {
const db = require("./lib/db");
const auth = require("./lib/auth");
const battles = require("./lib/battles");
const rateLimit = require("./lib/rateLimit");
const {
  generateQuestionSet,
  sanitizeQuestionForClient,
  gradeAnswer,
} = require("./lib/questionEngine");
const { LAB_MISSIONS, evaluateCliCommand } = require("./lib/labSimulator");

const portArgIdx = process.argv.indexOf("--port");
const PORT = Number(
  (portArgIdx !== -1 && process.argv[portArgIdx + 1]) || process.env.PORT || 3000
);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.join(__dirname, "data");

// Load extracted syllabus, chapters, glossary, formulas, and textbook practice questions once at boot
const syllabusData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "syllabus.json"), "utf8"));
const chaptersData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "chapters.json"), "utf8"));
const glossaryData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "glossary.json"), "utf8"));
const formulasData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "formulas.json"), "utf8"));
const textbookQuestionsData = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, "textbook_questions.json"), "utf8")
);

function getAuthPayload(req) {
  const hdr = req.headers.authorization || "";
  if (!hdr.startsWith("Bearer ")) return null;
  return auth.verifyToken(hdr.slice(7).trim());
}

function resolveActingPlayer(req, bodyPlayerName) {
  const tok = getAuthPayload(req);
  if (tok && tok.username) return { ok: true, name: tok.username, authenticated: true };
  const candidate = String(bodyPlayerName || "Anonymous").trim().slice(0, 28) || "Anonymous";
  if (db.isRegisteredUser(candidate)) {
    return {
      ok: false,
      error: `Account "${candidate}" is password-protected. Please sign in to save scores under this username.`,
    };
  }
  return { ok: true, name: candidate, authenticated: false };
}

// Real-time SSE clients and live presence map
const sseClients = new Set();
const activePresence = new Map(); // clientId -> { name, activity, lastSeen }

function prunePresence() {
  const cutoff = Date.now() - 45000;
  for (const [id, info] of activePresence.entries()) {
    if (info.lastSeen < cutoff) activePresence.delete(id);
  }
}

function getPresenceSnapshot() {
  prunePresence();
  return {
    onlineCount: Math.max(activePresence.size, sseClients.size),
    users: Array.from(activePresence.values()).slice(0, 20),
  };
}

function broadcastEvent(eventName, payload) {
  const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

// Keep SSE connections alive & prune stale data periodically
setInterval(() => {
  broadcastEvent("presence", getPresenceSnapshot());
}, 15000).unref();

setInterval(() => {
  try {
    db.pruneOldData();
  } catch {
    // ignore cleanup errors
  }
}, 10 * 60 * 1000).unref();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

function inferMemeTags(text) {
  const t = String(text || "").toLowerCase();
  const tags = [];
  if (/\bdns\b|nslookup|domain|resolve/.test(t)) tags.push("dns");
  if (/subnet|cidr|vlsm|ip address|255\.255|\/24|\/27|ipv4|ipv6|nat\b/.test(t)) tags.push("subnet");
  if (/\btcp\b|\budp\b|handshake|ack|packet|congestion|port\b/.test(t)) tags.push("tcp");
  if (/bgp|ospf|rip\b|routing|vlan|switch|router|cisco|ssh|cli|mac\b/.test(t)) tags.push("routing");
  return tags.length ? tags : ["general"];
}

const LOCAL_MEMES = [
  {
    title: "Midwit bell curve: 'Maybe BGP flap or asymmetric MTU blackhole' vs 'Did you flush DNS?'",
    url: "/assets/memes/midwit-dns.png",
    subreddit: "Niche Networking",
    ups: 1840,
    source: "local",
    kind: "niche",
    tags: ["dns", "routing"],
  },
  {
    title: "Packet loss doesn't exist if you never open Wireshark (Roll Safe)",
    url: "/assets/memes/rollsafe-wireshark.png",
    subreddit: "Niche Networking",
    ups: 1710,
    source: "local",
    kind: "niche",
    tags: ["tcp", "delay"],
  },
  {
    title: "Calculating 2^h in /26: Wait, you subtracted 2 for network & broadcast right?",
    url: "/assets/memes/anakin-subnet.png",
    subreddit: "LPU Subnetting",
    ups: 1620,
    source: "local",
    kind: "niche",
    tags: ["subnet"],
  },
  {
    title: "TCP waiting politely for every ACK vs UDP yeeting packets and sleeping peacefully",
    url: "/assets/memes/woman-cat-udp.png",
    subreddit: "Transport Wars",
    ups: 1590,
    source: "local",
    kind: "niche",
    tags: ["tcp"],
  },
  {
    title: "Selling the last IPv4 /16 block for rent & stuffing 500 hostels behind 1 public IP via NAT: Stonks",
    url: "/assets/memes/stonks-ipv4.png",
    subreddit: "NAT & CIDR",
    ups: 1540,
    source: "local",
    kind: "niche",
    tags: ["subnet"],
  },
  {
    title: "Connecting 40 PCs to a Hub instead of Switch: Broadcast Domains EVERYWHERE",
    url: "/assets/memes/buzz-vlans.png",
    subreddit: "Data-Link Lab",
    ups: 1475,
    source: "local",
    kind: "niche",
    tags: ["broadcast"],
  },
  {
    title: "One does not simply compute /21 wildcard mask in 10 seconds during a 1v1 duel",
    url: "/assets/memes/mordor-subnet.png",
    subreddit: "Exam Pain",
    ups: 1510,
    source: "local",
    kind: "exam",
    tags: ["subnet"],
  },
  {
    title: "Patrick's genius plan: Take 50 classful subnets and throw them all behind double NAT",
    url: "/assets/memes/patrick-cable.png",
    subreddit: "Niche Networking",
    ups: 1430,
    source: "local",
    kind: "niche",
    tags: ["subnet", "routing"],
  },
  {
    title: "25 din mein /24 se /16 bana doon? NAT + VLSM trickery (Phir Hera Pheri)",
    url: "/assets/memes/lakhon-barbaad.jpg",
    subreddit: "Desi CN",
    ups: 1690,
    source: "local",
    kind: "desi",
    tags: ["subnet"],
  },
  {
    title: "Hostel Wi-Fi packet loss at 11:59 PM submission: 'Bhai kya kar raha hai tu?!'",
    url: "/assets/memes/bhai-kya-kar.webp",
    subreddit: "Desi CN",
    ups: 1640,
    source: "local",
    kind: "desi",
    tags: ["delay", "wrong"],
  },
  {
    title: "OSPF converging cleanly while you sip chai watching RIP drop hops after 15",
    url: "/assets/memes/chai-laugh.webp",
    subreddit: "Desi CN",
    ups: 1530,
    source: "local",
    kind: "desi",
    tags: ["routing", "win"],
  },
  {
    title: "Walking into CSE306 viva knowing only 'HTTP port 80, HTTPS port 443' (MC Stan entry)",
    url: "/assets/memes/mc-stan-latent.webp",
    subreddit: "Desi Exam",
    ups: 1610,
    source: "local",
    kind: "desi",
    tags: ["general", "win"],
  },
  {
    title: "After memorizing all 7 OSI layers for the 5th time and syllabus asks IPv4 fragmentation: 'Sab moh maya hai'",
    url: "/assets/memes/sab-moh-maya.webp",
    subreddit: "Desi Exam",
    ups: 1580,
    source: "local",
    kind: "exam",
    tags: ["osi", "wrong"],
  },
  {
    title: "Packet arriving on Fa0/0 without static route: 'Chalo rangeela ji ab drop hote hain'",
    url: "/assets/memes/chalo-rangeela.webp",
    subreddit: "Desi CN",
    ups: 1490,
    source: "local",
    kind: "desi",
    tags: ["routing"],
  },
  {
    title: "What's the bet the campus switch loop took down the whole block? (r/networkingmemes)",
    url: "/assets/memes/netmeme-1.jpg",
    subreddit: "r/networkingmemes",
    ups: 1410,
    source: "local",
    kind: "niche",
    tags: ["broadcast", "routing"],
  },
  {
    title: "When Windows updates resets your static lab NIC adapter settings right before demo",
    url: "/assets/memes/netmeme-2.png",
    subreddit: "r/networkingmemes",
    ups: 1465,
    source: "local",
    kind: "niche",
    tags: ["general"],
  },
  {
    title: "Teacher giving LPU CN 300-Set MCQs vs Surprise 9 AM Viva (Drake approves)",
    url: "/assets/memes/drake-cn.png",
    subreddit: "Desi Exam",
    ups: 1420,
    source: "local",
    kind: "exam",
    tags: ["general"],
  },
  {
    title: "\"Lab PC me net kyun nahi chal raha?\" — It's ALWAYS DNS.",
    url: "/assets/memes/always-dns.png",
    subreddit: "Niche Networking",
    ups: 1380,
    source: "local",
    kind: "niche",
    tags: ["dns"],
  },
  {
    title: "TCP cwnd reset to 1 MSS after timeout: \"Dheere dheere chalao bhai\"",
    url: "/assets/memes/dheere-dheere.jpg",
    subreddit: "Desi CN",
    ups: 1495,
    source: "local",
    kind: "desi",
    tags: ["tcp", "delay"],
  },
  {
    title: "192.168.1.255 broadcast storm hitting every port in block C: \"Band kar bhai band kar!\"",
    url: "/assets/memes/band-kar.jpg",
    subreddit: "Desi CN",
    ups: 1520,
    source: "local",
    kind: "desi",
    tags: ["broadcast", "subnet"],
  },
  {
    title: "32-bit IPv4 khatam hone wali thi, engineers ne NAT + CIDR nikaal liya: \"Mast plan hai!\"",
    url: "/assets/memes/mast-plan.jpg",
    subreddit: "Desi CN",
    ups: 1465,
    source: "local",
    kind: "desi",
    tags: ["subnet"],
  },
  {
    title: "OSI 7 Layers vs TCP/IP 4 Layers pointing at who actually handles Session & Presentation",
    url: "/assets/memes/spiderman-osi.png",
    subreddit: "Niche Networking",
    ups: 1395,
    source: "local",
    kind: "niche",
    tags: ["osi"],
  },
  {
    title: "Me writing /27 subnet masks on my admit card 4 minutes before CSE306 exam: \"This is fine.\"",
    url: "/assets/memes/fine-exam.png",
    subreddit: "Exam Pain",
    ups: 1440,
    source: "local",
    kind: "exam",
    tags: ["subnet"],
  },
  {
    title: "TCP asking SYN-ACK on every byte vs UDP just yeeting packets into the void",
    url: "/assets/memes/two-buttons-tcp.png",
    subreddit: "Niche Networking",
    ups: 1370,
    source: "local",
    kind: "niche",
    tags: ["tcp"],
  },
  {
    title: "Host: FIN -> Server: ACK+FIN. Stateful firewall after idle timeout: \"Tu jaa re!\"",
    url: "/assets/memes/tu-jaa.jpg",
    subreddit: "Desi CN",
    ups: 1310,
    source: "local",
    kind: "desi",
    tags: ["tcp"],
  },
  {
    title: "UDP doesn't retransmit lost frames. TCP panics after 3 Dup ACKs. Jaisi jiski soch!",
    url: "/assets/memes/jaisi-soch.jpg",
    subreddit: "Desi CN",
    ups: 1390,
    source: "local",
    kind: "desi",
    tags: ["tcp"],
  },
  {
    title: "100% score in CSE306 Sprint + +24 ELO points: \"Ye badhiya tha guru!\"",
    url: "/assets/memes/ye-badhiya.jpg",
    subreddit: "Desi CN",
    ups: 1650,
    source: "local",
    kind: "desi",
    tags: ["win"],
  },
  {
    title: "First 1v1 win streak on CSE306 Leaderboard: \"Paisa hi paisa hoga!\"",
    url: "/assets/memes/paisa-hi-paisa.jpg",
    subreddit: "Desi CN",
    ups: 1560,
    source: "local",
    kind: "desi",
    tags: ["win"],
  },
  {
    title: "When your OSPF route converges in 1ms with zero packet loss: \"System hil gaya!\"",
    url: "/assets/memes/system-hil.jpg",
    subreddit: "Desi CN",
    ups: 1450,
    source: "local",
    kind: "desi",
    tags: ["win", "routing"],
  },
  {
    title: "Clicking Option B without reading the NOT in the question: \"50 rupaye kaat overacting ke\"",
    url: "/assets/memes/overacting.jpg",
    subreddit: "Exam Pain",
    ups: 1420,
    source: "local",
    kind: "desi",
    tags: ["wrong"],
  },
  {
    title: "TTL reached 0 at hop 12 so router dropped the ICMP packet: \"Mujhe kyu toda?\"",
    url: "/assets/memes/mujhe-kyu-toda.jpg",
    subreddit: "Desi CN",
    ups: 1580,
    source: "local",
    kind: "desi",
    tags: ["wrong", "routing"],
  },
  {
    title: "Calming yourself down after losing a 1v1 by 1 question: \"Control Uday, Control!\"",
    url: "/assets/memes/control-uday.jpg",
    subreddit: "Desi CN",
    ups: 1410,
    source: "local",
    kind: "desi",
    tags: ["wrong"],
  },
  {
    title: "Unicast, Multicast, Anycast... meanwhile packet payload literally says: \"Binod\"",
    url: "/assets/memes/binod.jpg",
    subreddit: "Desi CN",
    ups: 1380,
    source: "local",
    kind: "desi",
    tags: ["wrong", "general"],
  },
  {
    title: "Forgetting '- 2' in 2^h - 2 usable hosts during 1v1: \"Khatam. Tata. Goodbye.\"",
    url: "/assets/memes/khatam-tata.jpg",
    subreddit: "Exam Pain",
    ups: 1530,
    source: "local",
    kind: "exam",
    tags: ["wrong", "subnet"],
  },
  {
    title: "Scored 55% in CSE306 Mock without opening Nyquist theorem: \"Yeh bhi theek hai\"",
    url: "/assets/memes/yeh-bhi-theek.jpg",
    subreddit: "Exam Pain",
    ups: 1340,
    source: "local",
    kind: "exam",
    tags: ["mid"],
  },
];

let memeCache = { items: [...LOCAL_MEMES], fetchedAt: 0 };

async function fetchRedditMemes() {
  const now = Date.now();
  if (now - memeCache.fetchedAt < 10 * 60 * 1000 && memeCache.items.length > LOCAL_MEMES.length) {
    return memeCache.items;
  }
  const subreddits = ["networkingmemes", "ProgrammerHumor"];
  const collected = [];
  for (const sub of subreddits) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const resp = await fetch(`https://meme-api.com/gimme/${sub}/8`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const json = await resp.json();
      for (const m of json.memes || []) {
        if (m.nsfw || m.spoiler) continue;
        if (typeof m.url !== "string" || !/^https:\/\/i\.(redd\.it|imgur\.com)\/.+\.(jpg|jpeg|png|gif|webp)$/i.test(m.url)) {
          continue;
        }
        const title = String(m.title || "").slice(0, 140);
        collected.push({
          title,
          url: m.url,
          subreddit: `r/${m.subreddit || sub}`,
          ups: Number(m.ups || 0),
          postLink: m.postLink || "",
          source: "reddit",
          tags: inferMemeTags(title),
        });
      }
    } catch {
      // Fallback gracefully to local memes if offline or API slow
    }
  }
  const merged = [...LOCAL_MEMES, ...collected];
  memeCache = { items: merged, fetchedAt: now };
  return merged;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 65536) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(reqPath, res) {
  let rel = reqPath === "/" ? "/index.html" : reqPath;
  const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    // Fallback to index.html for SPA routes
    const idxPath = path.join(PUBLIC_DIR, "index.html");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    fs.createReadStream(idxPath).pipe(res);
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    });
    res.end();
    return;
  }

  try {
    const clientIp = rateLimit.getClientIp(req);
    if (pathname.startsWith("/api/") && pathname !== "/api/stream") {
      const gl = rateLimit.checkRateLimit("global", clientIp, 150, 60 * 1000);
      if (!gl.allowed) {
        return sendJson(
          res,
          429,
          { error: `Rate limit exceeded. Try again in ${gl.retryAfterSec}s.` },
          { "Retry-After": String(gl.retryAfterSec) }
        );
      }
    }

    // -------- Health --------
    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        course: syllabusData.courseCode,
        stats: db.getGlobalStats(),
        presence: getPresenceSnapshot(),
      });
    }

    // -------- SSE Live Stream --------
    if (req.method === "GET" && pathname === "/api/stream") {
      const slot = rateLimit.acquireSseSlot(clientIp, 6, 500, sseClients.size);
      if (!slot.ok) {
        return sendJson(res, 429, { error: slot.reason });
      }
      req.setTimeout(0);
      res.setTimeout(0);
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      });
      res.write(`event: init\ndata: ${JSON.stringify({
        leaderboard: db.getLeaderboard(30),
        events: db.getRecentEvents(25),
        presence: getPresenceSnapshot(),
        stats: db.getGlobalStats(),
        battles: battles.listOpenBattles(),
      })}\n\n`);
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
        rateLimit.releaseSseSlot(clientIp);
      });
      return;
    }

    // -------- Auth & Profile --------
    if (req.method === "POST" && pathname === "/api/auth/register") {
      const regLimit = rateLimit.checkRateLimit("register", clientIp, 3, 60 * 60 * 1000);
      if (!regLimit.allowed) {
        return sendJson(
          res,
          429,
          { error: `Account creation limit reached (max 3/hour per network). Try again in ${Math.ceil(regLimit.retryAfterSec / 60)} min.` },
          { "Retry-After": String(regLimit.retryAfterSec) }
        );
      }
      const body = await readBody(req);
      const user = db.registerUser(body.username, body.password);
      const token = auth.signToken({ username: user.name });
      return sendJson(res, 200, { token, user });
    }

    if (req.method === "POST" && pathname === "/api/auth/login") {
      const loginLimit = rateLimit.checkRateLimit("login", clientIp, 12, 15 * 60 * 1000);
      if (!loginLimit.allowed) {
        return sendJson(
          res,
          429,
          { error: `Too many login attempts. Wait ${loginLimit.retryAfterSec}s.` },
          { "Retry-After": String(loginLimit.retryAfterSec) }
        );
      }
      const body = await readBody(req);
      const user = db.loginUser(body.username, body.password);
      const token = auth.signToken({ username: user.name });
      return sendJson(res, 200, { token, user });
    }

    if (req.method === "GET" && pathname === "/api/auth/me") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Not authenticated" });
      const user = db.getPlayer(tok.username);
      if (!user) return sendJson(res, 404, { error: "User not found" });
      return sendJson(res, 200, { user });
    }

    if (req.method === "POST" && pathname === "/api/profile/sync") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in to sync profile" });
      const body = await readBody(req);
      const user = db.syncUserProgress(tok.username, {
        masteredTopics: body.masteredTopics,
        completedLabs: body.completedLabs,
      });
      return sendJson(res, 200, { user });
    }

    // -------- Syllabus, Chapters & Formulas --------
    if (req.method === "GET" && pathname === "/api/syllabus") {
      return sendJson(res, 200, {
        syllabus: syllabusData,
        chapters: chaptersData,
      });
    }

    if (req.method === "GET" && pathname === "/api/formulas") {
      return sendJson(res, 200, { formulas: formulasData });
    }

    if (req.method === "GET" && pathname === "/api/memes") {
      const memes = await fetchRedditMemes();
      return sendJson(res, 200, { memes });
    }

    // -------- Glossary / Flashcards --------
    if (req.method === "GET" && pathname === "/api/glossary") {
      const unit = url.searchParams.get("unit");
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const limit = Math.min(200, Number(url.searchParams.get("limit") || 100));
      let items = glossaryData;
      if (unit && unit !== "all") {
        items = items.filter((g) => g.units.includes(unit));
      }
      if (q) {
        items = items.filter(
          (g) => g.term.toLowerCase().includes(q) || g.definition.toLowerCase().includes(q)
        );
      }
      return sendJson(res, 200, {
        total: items.length,
        items: items.slice(0, limit),
      });
    }

    // -------- Textbook Practice Set Questions & Problems (Forouzan 6e) --------
    if (req.method === "GET" && pathname === "/api/textbook-questions") {
      const unit = url.searchParams.get("unit");
      const chapter = url.searchParams.get("chapter");
      const kind = url.searchParams.get("kind");
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 40)));

      let items = textbookQuestionsData;
      if (unit && unit !== "all") {
        items = items.filter((item) => item.units.includes(unit));
      }
      if (chapter && chapter !== "all") {
        items = items.filter((item) => item.chapter === Number(chapter));
      }
      if (kind && kind !== "all") {
        items = items.filter((item) => item.kind === kind);
      }
      if (q) {
        items = items.filter(
          (item) =>
            item.prompt.toLowerCase().includes(q) ||
            item.id.toLowerCase().includes(q) ||
            item.subparts.some((s) => s.toLowerCase().includes(q))
        );
      }

      return sendJson(res, 200, {
        total: items.length,
        offset,
        limit,
        items: items.slice(offset, offset + limit),
      });
    }

    // -------- Generate a Question Set --------
    if (req.method === "POST" && pathname === "/api/sets/generate") {
      const gLim = rateLimit.checkRateLimit("generate", clientIp, 30, 60 * 1000);
      if (!gLim.allowed) return sendJson(res, 429, { error: "Slow down generating sets." });
      const body = await readBody(req);
      // If user asks to load an existing shared seed without overrides, check DB first
      if (body.loadExisting && body.seed) {
        const existing = db.getGeneratedSet(String(body.seed).trim().toUpperCase());
        if (existing) {
          return sendJson(res, 200, {
            setId: existing.setId,
            seed: existing.seed,
            params: existing.params,
            questions: existing.questions.map(sanitizeQuestionForClient),
            attempts: db.getRecentAttemptsForSeed(existing.seed),
          });
        }
      }

      const generated = generateQuestionSet({
        units: body.units,
        difficulty: body.difficulty || "mixed",
        count: body.count || 10,
        mode: body.mode || "mixed",
        seed: body.seed || null,
      });

      db.saveGeneratedSet(generated);

      return sendJson(res, 200, {
        setId: generated.setId,
        seed: generated.seed,
        params: generated.params,
        questions: generated.questions.map(sanitizeQuestionForClient),
        attempts: db.getRecentAttemptsForSeed(generated.seed),
      });
    }

    // -------- Fetch Existing Set by Seed/ID --------
    if (req.method === "GET" && pathname.startsWith("/api/sets/")) {
      const idOrSeed = decodeURIComponent(pathname.slice("/api/sets/".length));
      const existing = db.getGeneratedSet(idOrSeed);
      if (!existing) return sendJson(res, 404, { error: "Question set not found" });
      return sendJson(res, 200, {
        setId: existing.setId,
        seed: existing.seed,
        params: existing.params,
        questions: existing.questions.map(sanitizeQuestionForClient),
        attempts: db.getRecentAttemptsForSeed(existing.seed),
      });
    }

    // -------- Check Single Answer (Practice Mode + Live Score Update) --------
    if (req.method === "POST" && pathname === "/api/sets/check-answer") {
      const body = await readBody(req);
      const { setId, seed, questionId, answer, playerName, elapsedMs = 0, recordScore = true } = body;
      const setObj = db.getGeneratedSet(setId || seed);
      if (!setObj) return sendJson(res, 404, { error: "Question set not found" });

      const firstSetSubmit = db.claimOnce(`set:${setObj.setId}`, resolvedName);
      if (!firstSetSubmit) {
        return sendJson(res, 409, { error: "You have already submitted this Question Set." });
      }

      const question = setObj.questions.find((q) => q.id === questionId);
      if (!question) return sendJson(res, 404, { error: "Question not found in set" });

      const correct = gradeAnswer(question, answer);
      let pointsAwarded = 0;
      if (correct) {
        const speedBonus = elapsedMs > 0 && elapsedMs < 12000 ? 5 : 0;
        pointsAwarded = (question.points || 15) + speedBonus;
      }

      let liveUpdate = null;
      if (recordScore && playerName) {
        const actor = resolveActingPlayer(req, playerName);
        if (!actor.ok) return sendJson(res, 401, { error: actor.error });
        const freshClaim = db.claimOnce(`ans:${setObj.setId}:${questionId}`, actor.name);
        if (freshClaim) {
          liveUpdate = db.recordAnswer({
            playerName: actor.name,
            points: pointsAwarded,
            isCorrect: correct,
            unitId: question.unit,
            elapsedMs,
            summary: correct
              ? `solved ${question.topic} (+${pointsAwarded} pts)`
              : `missed ${question.topic}`,
          });
          broadcastEvent("leaderboard", {
            leaderboard: db.getLeaderboard(30),
            event: liveUpdate.event,
            stats: db.getGlobalStats(),
          });
        } else {
          pointsAwarded = 0;
        }
      }

      return sendJson(res, 200, {
        questionId,
        correct,
        correctAnswer: question.answer,
        explanation: question.explanation,
        pointsAwarded,
        player: liveUpdate ? liveUpdate.player : null,
      });
    }

    // -------- Submit Full Exam / Challenge Set --------
    if (req.method === "POST" && pathname === "/api/sets/submit") {
      const body = await readBody(req);
      const { setId, seed, answers = {}, playerName = "Anonymous", elapsedMs = 0 } = body;
      const actor = resolveActingPlayer(req, playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const resolvedName = actor.name;
      const setObj = db.getGeneratedSet(setId || seed);
      if (!setObj) return sendJson(res, 404, { error: "Question set not found" });

      const firstSetSubmit = db.claimOnce(`set:${setObj.setId}`, resolvedName);
      if (!firstSetSubmit) {
        return sendJson(res, 409, { error: "You have already submitted this Question Set." });
      }

      let totalScore = 0;
      let maxScore = 0;
      let correctCount = 0;
      const results = [];

      for (const q of setObj.questions) {
        const userAns = answers[q.id];
        const isCorrect = gradeAnswer(q, userAns);
        const pts = q.points || 15;
        maxScore += pts;
        if (isCorrect) {
          correctCount += 1;
          totalScore += pts;
        }
        // Record per-question stats if not already individually recorded
        if (!body.alreadyCheckedPerQuestion) {
          db.recordAnswer({
            playerName: resolvedName,
            points: isCorrect ? pts : 0,
            isCorrect,
            unitId: q.unit,
            elapsedMs: setObj.questions.length > 0 ? elapsedMs / setObj.questions.length : 0,
            summary: isCorrect ? `solved ${q.topic} (+${pts} pts)` : `missed ${q.topic}`,
          });
        }
        results.push({
          id: q.id,
          topic: q.topic,
          unit: q.unit,
          userAnswer: userAns || "",
          correctAnswer: q.answer,
          correct: isCorrect,
          pointsEarned: isCorrect ? pts : 0,
          explanation: q.explanation,
        });
      }

      const completionBonus = correctCount === setObj.questions.length && setObj.questions.length >= 5 ? 25 : 10;
      const update = db.recordSetCompletion({
        setId: setObj.setId,
        seed: setObj.seed,
        playerName: resolvedName,
        bonusPoints: completionBonus,
        score: totalScore,
        maxScore,
        correctCount,
        totalCount: setObj.questions.length,
        elapsedMs,
      });

      broadcastEvent("leaderboard", {
        leaderboard: db.getLeaderboard(30),
        event: update.event,
        stats: db.getGlobalStats(),
      });

      return sendJson(res, 200, {
        setId: setObj.setId,
        seed: setObj.seed,
        score: totalScore,
        maxScore,
        completionBonus,
        correctCount,
        totalCount: setObj.questions.length,
        elapsedMs,
        results,
        player: update.player,
        setLeaderboard: db.getRecentAttemptsForSeed(setObj.seed),
      });
    }

    // -------- Leaderboard & Presence --------
    if (req.method === "GET" && pathname === "/api/leaderboard") {
      return sendJson(res, 200, {
        leaderboard: db.getLeaderboard(50),
        events: db.getRecentEvents(30),
        stats: db.getGlobalStats(),
        presence: getPresenceSnapshot(),
      });
    }

    if (req.method === "POST" && pathname === "/api/presence") {
      const pLim = rateLimit.checkRateLimit("presence", clientIp, 45, 60 * 1000);
      if (!pLim.allowed) return sendJson(res, 429, { error: "Presence throttled." });
      const body = await readBody(req);
      const clientId = String(body.clientId || "anon").slice(0, 64);
      const name = String(body.playerName || "Guest").trim().slice(0, 28) || "Guest";
      const activity = String(body.activity || "Browsing CSE306 Syllabus").slice(0, 64);
      if (activePresence.size < 500 || activePresence.has(clientId)) {
        activePresence.set(clientId, { name, activity, lastSeen: Date.now() });
      }
      const snap = getPresenceSnapshot();
      broadcastEvent("presence", snap);
      return sendJson(res, 200, snap);
    }

    // -------- Practicals Lab Simulator --------
    if (req.method === "GET" && pathname === "/api/lab/missions") {
      return sendJson(res, 200, { missions: LAB_MISSIONS });
    }

    if (req.method === "POST" && pathname === "/api/lab/exec") {
      const body = await readBody(req);
      const result = evaluateCliCommand(body.command);
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && pathname === "/api/lab/complete") {
      const body = await readBody(req);
      const mission = LAB_MISSIONS.find((m) => m.id === body.missionId);
      if (!mission) return sendJson(res, 404, { error: "Mission not found" });
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const firstLabClaim = db.claimOnce(`lab:${mission.id}`, actor.name);
      if (!firstLabClaim) {
        return sendJson(res, 200, { ok: true, pointsAwarded: 0, alreadyClaimed: true, player: db.getPlayer(actor.name) });
      }
      const update = db.recordAnswer({
        playerName: actor.name,
        points: mission.points,
        isCorrect: true,
        unitId: "practicals",
        elapsedMs: 0,
        summary: `completed Lab: ${mission.title} (+${mission.points} pts)`,
      });
      broadcastEvent("leaderboard", {
        leaderboard: db.getLeaderboard(30),
        event: update.event,
        stats: db.getGlobalStats(),
      });
      return sendJson(res, 200, { ok: true, pointsAwarded: mission.points, player: update.player });
    }

    // -------- Multiplayer & Ranked Battles --------
    if (req.method === "GET" && pathname === "/api/battles") {
      return sendJson(res, 200, { battles: battles.listOpenBattles() });
    }

    if (req.method === "POST" && pathname === "/api/battles/matchmake") {
      const bLim = rateLimit.checkRateLimit("battle", clientIp, 20, 60 * 1000);
      if (!bLim.allowed) return sendJson(res, 429, { error: "Too many battle actions. Wait a moment." });
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const resMatch = battles.findOrCreateRankedMatch({
        playerName: actor.name,
        mode: body.mode || "lpu-exam",
        difficulty: body.difficulty || "easy",
        units: body.units,
        count: body.count || 8,
      });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", { battle: resMatch.battle });
      return sendJson(res, 200, resMatch);
    }

    if (req.method === "POST" && pathname === "/api/battles/create") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const battle = battles.createBattle({
        playerName: actor.name,
        units: body.units,
        mode: body.mode || "lpu-exam",
        difficulty: body.difficulty || "easy",
        count: body.count || 8,
        maxPlayers: body.maxPlayers || 4,
        isRanked: body.isRanked !== false,
      });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "POST" && pathname === "/api/battles/join") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const battle = battles.joinBattle({ roomCode: body.roomCode, playerName: actor.name });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", { battle });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "POST" && pathname === "/api/battles/start") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const battle = battles.startBattle({ roomCode: body.roomCode, playerName: actor.name });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", { battle });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "POST" && pathname === "/api/battles/cancel") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const resCancel = battles.cancelOrLeaveBattle({ roomCode: body.roomCode, playerName: actor.name });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", {
        cancelled: resCancel.cancelled,
        roomCode: resCancel.roomCode,
        battle: resCancel.battle,
      });
      return sendJson(res, 200, resCancel);
    }

    if (req.method === "POST" && pathname === "/api/battles/answer") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName);
      if (!actor.ok) return sendJson(res, 401, { error: actor.error });
      const resAns = battles.submitBattleAnswer({
        roomCode: body.roomCode,
        playerName: actor.name,
        questionId: body.questionId,
        answer: body.answer,
        elapsedMs: body.elapsedMs || 5000,
      });
      broadcastEvent("battle_update", { battle: resAns.battle });
      if (resAns.event) {
        broadcastEvent("leaderboard", {
          leaderboard: db.getLeaderboard(30),
          event: resAns.event,
          stats: db.getGlobalStats(),
        });
      }
      if (resAns.finalized) {
        broadcastEvent("battles", { battles: battles.listOpenBattles() });
      }
      return sendJson(res, 200, resAns);
    }

    if (req.method === "POST" && pathname === "/api/battles/finish") {
      const body = await readBody(req);
      const battle = battles.finalizeBattle(body.roomCode);
      broadcastEvent("battle_update", { battle });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("leaderboard", {
        leaderboard: db.getLeaderboard(30),
        events: db.getRecentEvents(25),
        stats: db.getGlobalStats(),
      });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "GET" && pathname.startsWith("/api/battles/")) {
      const code = decodeURIComponent(pathname.slice("/api/battles/".length));
      const battle = battles.getBattle(code);
      if (!battle) return sendJson(res, 404, { error: "Battle room not found" });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "GET" && pathname === "/api/feedback") {
      return sendJson(res, 200, { reports: db.getRecentFeedback(20) });
    }

    if (req.method === "POST" && pathname === "/api/feedback") {
      const fLim = rateLimit.checkRateLimit("feedback", clientIp, 10, 60 * 60 * 1000);
      if (!fLim.allowed) return sendJson(res, 429, { error: "Too many reports submitted. Try again later." });
      const body = await readBody(req);
      const tokenUser = getAuthPayload(req);
      try {
        const report = db.submitFeedback({
          playerName: tokenUser?.username || body.playerName || "Student",
          category: body.category,
          questionId: body.questionId,
          questionTopic: body.questionTopic,
          questionPrompt: body.questionPrompt,
          message: body.message,
        });
        return sendJson(res, 200, { ok: true, report });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // Static assets
    if (req.method === "GET") {
      return serveStatic(pathname, res);
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

server.requestTimeout = 20000;
server.headersTimeout = 10000;

server.listen(PORT, HOST, () => {
  console.log(`CSE306 Computer Networks Arena running at http://${HOST}:${PORT}`);
});
}
