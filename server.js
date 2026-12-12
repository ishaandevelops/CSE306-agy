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
const cloudBackup = require("./lib/cloudBackup");
let db = null;
let battles = null;
let auth = null;
const rateLimit = require("./lib/rateLimit");
const { checkCleanText } = require("./lib/moderation");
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

function getAdminPayload(req, url = null) {
  const tok = getAuthPayload(req);
  if (tok && tok.role === "admin") return tok;
  if (url) {
    const qTok = url.searchParams.get("token");
    if (qTok) {
      const verified = auth.verifyToken(qTok.trim());
      if (verified && verified.role === "admin") return verified;
    }
  }
  return null;
}

function getRequestDeviceId(req, body = null) {
  const raw = req.headers["x-device-id"] || (body && body.deviceId) || "";
  return String(raw || "").trim().slice(0, 64);
}

function resolveActingPlayer(req, bodyPlayerName, { requireAuth = false, featureName = "this feature", deviceId = "" } = {}) {
  const ip = rateLimit.getClientIp(req);
  const dev = deviceId || getRequestDeviceId(req);
  const userAgent = String(req.headers["user-agent"] || "").slice(0, 180);
  const ban = db.isDeviceOrIpBanned({ deviceId: dev, ip });
  if (ban.banned) {
    return {
      ok: false,
      statusCode: 403,
      error: `Access blocked: this ${ban.type === "device" ? "device" : "network"} has been banned by an administrator (${ban.reason}).`,
    };
  }
  const tok = getAuthPayload(req);
  if (tok && tok.username) {
    if (db.isUserBanned(tok.username)) {
      return { ok: false, statusCode: 403, error: "This account has been suspended by an administrator." };
    }
    db.updatePlayerTelemetry(tok.username, { ip, deviceId: dev, userAgent });
    return { ok: true, name: tok.username, authenticated: true, deviceId: dev };
  }
  if (requireAuth) {
    return {
      ok: false,
      statusCode: 403,
      error: `Sign in required: guest access to ${featureName} is currently disabled by the administrator. Please sign in or create an account.`,
    };
  }
  const candidate = String(bodyPlayerName || "Anonymous").trim().slice(0, 28) || "Anonymous";
  const nameCheck = checkCleanText(candidate, { kind: "username" });
  if (!nameCheck.ok) {
    return { ok: false, statusCode: 400, error: nameCheck.reason };
  }
  if (db.isRegisteredUser(candidate)) {
    return {
      ok: false,
      statusCode: 401,
      error: `Account "${candidate}" is password-protected. Please sign in to save scores under this username.`,
    };
  }
  db.updatePlayerTelemetry(candidate, { ip, deviceId: dev, userAgent });
  return { ok: true, name: candidate, authenticated: false, deviceId: dev };
}

// Admin config is initialized inside boot() after cloudBackup restore

// Real-time SSE clients and live presence map
const sseClients = new Set();
const adminSseClients = new Set();
const activePresence = new Map(); // clientId -> { name, activity, ip, userAgent, isRegistered, lastSeen }

function prunePresence() {
  const cutoff = Date.now() - 45000;
  for (const [id, info] of activePresence.entries()) {
    if (info.lastSeen < cutoff) activePresence.delete(id);
  }
}

function getPresenceSnapshot() {
  prunePresence();
  const count = Math.max(activePresence.size, sseClients.size);
  db.updatePeakOnline(count);
  return {
    onlineCount: count,
    users: Array.from(activePresence.values())
      .slice(0, 20)
      .map((u) => ({ name: u.name, activity: u.activity, lastSeen: u.lastSeen })),
  };
}

function getAdminPresenceSnapshot() {
  prunePresence();
  return Array.from(activePresence.entries())
    .map(([clientId, u]) => ({ clientId, ...u }))
    .sort((a, b) => b.lastSeen - a.lastSeen);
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

function broadcastAdminAlert(payload) {
  const msg = `event: admin_alert\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of adminSseClients) {
    try {
      res.write(msg);
    } catch {
      adminSseClients.delete(res);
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

const LOCAL_MEMES = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "memes_catalog.json"), "utf8"));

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

function readBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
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
  if (reqPath === "/admin" || reqPath === "/admin/") rel = "/admin.html";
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

  if (req.method === "POST" && pathname !== "/api/presence") {
    res.on("finish", () => {
      if (db && res.statusCode < 400) {
        cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 2500);
      }
    });
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id",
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
        securitySettings: db.getSecuritySettings(),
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
        chat: db.getRecentChatMessages("all", 50),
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
      const earlyBan = db.isDeviceOrIpBanned({ deviceId: getRequestDeviceId(req), ip: clientIp });
      if (earlyBan.banned) {
        return sendJson(res, 403, { error: `Access blocked: this ${earlyBan.type === "device" ? "device" : "network"} has been banned by an administrator (${earlyBan.reason}).` });
      }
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
      try {
        const user = db.registerUser(body.username, body.password, {
          ip: clientIp,
          deviceId: getRequestDeviceId(req, body),
          userAgent: req.headers["user-agent"] || "",
          acceptedTerms: body.acceptedTerms !== false,
        });
        const token = auth.signToken({ username: user.name });
        return sendJson(res, 200, { token, user });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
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
      try {
        const user = db.loginUser(body.username, body.password, {
          ip: clientIp,
          deviceId: getRequestDeviceId(req, body),
          userAgent: req.headers["user-agent"] || "",
        });
        const token = auth.signToken({ username: user.name });
        return sendJson(res, 200, { token, user });
      } catch (err) {
        const code = err.statusCode || (err.message.includes("suspended") ? 403 : 401);
        return sendJson(res, code, { error: err.message });
      }
    }

    if (req.method === "GET" && pathname === "/api/auth/me") {
      const devId = getRequestDeviceId(req);
      const ban = db.isDeviceOrIpBanned({ deviceId: devId, ip: clientIp });
      if (ban.banned) {
        return sendJson(res, 403, { error: `Access blocked: ${ban.reason}`, banned: true });
      }
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Not authenticated" });
      if (db.isUserBanned(tok.username)) return sendJson(res, 403, { error: "Account suspended by administrator." });
      db.updatePlayerTelemetry(tok.username, { ip: clientIp, deviceId: devId, userAgent: req.headers["user-agent"] || "" });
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

    // -------- Public Profiles, Settings & Friends --------
    if (req.method === "GET" && pathname === "/api/profiles/search") {
      const q = url.searchParams.get("q") || "";
      const limit = Number(url.searchParams.get("limit") || 24);
      return sendJson(res, 200, { profiles: db.searchPublicProfiles(q, limit) });
    }

    if (req.method === "GET" && pathname.startsWith("/api/profile/")) {
      const targetName = decodeURIComponent(pathname.slice("/api/profile/".length));
      const tok = getAuthPayload(req);
      let profile = db.getPublicProfile(targetName, tok?.username || null);
      if (!profile) {
        const tgtKey = String(targetName || "").trim().toLowerCase();
        let liveUser = null;
        for (const u of activePresence.values()) {
          if (String(u.name || "").trim().toLowerCase() === tgtKey) {
            liveUser = u;
            break;
          }
        }
        if (liveUser) {
          profile = {
            name: liveUser.name,
            isRegistered: false,
            isOwner: false,
            avatarUrl: null,
            bio: liveUser.activity ? `Currently active: ${liveUser.activity}` : "Live guest student",
            section: "",
            githubUrl: "",
            linkedinUrl: "",
            joinedAt: liveUser.lastSeen,
            lastActiveAt: liveUser.lastSeen,
            showScoresPublic: true,
            showActivityPublic: true,
            showInLiveFeed: true,
            allowFriendRequests: false,
            scoresHidden: false,
            activityHidden: false,
            friendshipStatus: "none",
            friendsCount: 0,
            friends: [],
            stats: {
              elo: 1000,
              tier: { level: 1, name: "Rookie", badge: "🌱" },
              totalScore: 0,
              questionsSolved: 0,
              questionsAttempted: 0,
              accuracy: 0,
              currentStreak: 0,
              bestStreak: 0,
              setsCompleted: 0,
              wins: 0,
              losses: 0,
              draws: 0,
              unitScores: {},
              masteredCount: 0,
              labsCount: 0,
            },
            heatmap: [],
            recentEvents: [],
          };
        }
      }
      if (!profile) return sendJson(res, 404, { error: "Student profile not found." });
      return sendJson(res, 200, { profile });
    }

    if (req.method === "POST" && pathname === "/api/profile/settings") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in to update profile settings." });
      if (db.isUserBanned(tok.username)) return sendJson(res, 403, { error: "Account suspended by administrator." });
      const body = await readBody(req, 262144);
      try {
        const user = db.updateProfileSettings(tok.username, body);
        broadcastEvent("leaderboard", {
          leaderboard: db.getLeaderboard(30),
          events: db.getRecentEvents(25),
          stats: db.getGlobalStats(),
        });
        return sendJson(res, 200, { ok: true, user });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === "GET" && pathname === "/api/friends") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in to view friends." });
      return sendJson(res, 200, db.getUserFriendsData(tok.username));
    }

    if (req.method === "POST" && pathname === "/api/friends/request") {
      const fLim = rateLimit.checkRateLimit("friend_req", clientIp, 20, 60 * 1000);
      if (!fLim.allowed) return sendJson(res, 429, { error: "Too many friend requests. Wait a moment." });
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in to add friends." });
      if (db.isUserBanned(tok.username)) return sendJson(res, 403, { error: "Account suspended." });
      const body = await readBody(req);
      try {
        return sendJson(res, 200, db.sendFriendRequest(tok.username, body.targetUsername));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === "POST" && pathname === "/api/friends/respond") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in required." });
      const body = await readBody(req);
      try {
        return sendJson(res, 200, db.respondFriendRequest(tok.username, body.targetUsername, body.action));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === "POST" && pathname === "/api/friends/remove") {
      const tok = getAuthPayload(req);
      if (!tok || !tok.username) return sendJson(res, 401, { error: "Sign in required." });
      const body = await readBody(req);
      try {
        return sendJson(res, 200, db.removeFriend(tok.username, body.targetUsername));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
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

      const allowFeed = db.isLiveFeedAllowed(resolvedName, body.showInLiveFeed);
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
        isPublic: allowFeed ? 1 : 0,
      });

      broadcastEvent("leaderboard", {
        leaderboard: db.getLeaderboard(30),
        events: db.getRecentEvents(25),
        ...(allowFeed ? { event: update.event } : {}),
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
      const tok = getAuthPayload(req);
      const devId = getRequestDeviceId(req, body);
      const ban = db.isDeviceOrIpBanned({ deviceId: devId, ip: clientIp });
      if (ban.banned) {
        return sendJson(res, 403, {
          banned: true,
          error: `Access blocked: this ${ban.type === "device" ? "device" : "network"} has been banned (${ban.reason}).`,
        });
      }
      const clientId = String(body.clientId || "anon").slice(0, 64);
      const nameRaw = String(tok?.username || body.playerName || "Guest").trim().slice(0, 28) || "Guest";
      const nameClean = checkCleanText(nameRaw, { kind: "username" }).ok ? nameRaw : "Guest";
      if (nameClean === "Guest" && nameRaw !== "Guest") {
        db.raiseSuspiciousFlag({
          flagType: "slur_abuse",
          severity: "medium",
          subjectName: nameRaw,
          ip: clientIp,
          deviceId: devId,
          summary: `Presence used blocked/abusive guest name "${nameRaw}"`,
          details: "Replaced with Guest automatically.",
          dedupeKey: `slur:${devId || clientIp}`,
        });
      }
      const name = nameClean;
      const activity = String(body.activity || "Browsing CSE306 Syllabus").slice(0, 64);
      const ua = String(req.headers["user-agent"] || "").slice(0, 180);
      const wasPresent = activePresence.has(clientId);
      if (activePresence.size < 500 || wasPresent) {
        activePresence.set(clientId, {
          name,
          activity,
          ip: clientIp,
          deviceId: devId || "",
          userAgent: ua,
          isRegistered: Boolean(tok?.username || db.isRegisteredUser(name)),
          lastSeen: Date.now(),
        });
      }
      db.updatePlayerTelemetry(name, { ip: clientIp, deviceId: devId, userAgent: ua });
      if (!wasPresent) {
        db.checkDeviceIdentityAnomaly({ deviceId: devId, nameKey: name.toLowerCase(), displayName: name, ip: clientIp });
        cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 8000);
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
      const actor = resolveActingPlayer(req, body.playerName, { deviceId: getRequestDeviceId(req, body) });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
      const firstLabClaim = db.claimOnce(`lab:${mission.id}`, actor.name);
      if (!firstLabClaim) {
        return sendJson(res, 200, { ok: true, pointsAwarded: 0, alreadyClaimed: true, player: db.getPlayer(actor.name) });
      }
      const allowFeed = db.isLiveFeedAllowed(actor.name, body.showInLiveFeed);
      const update = db.recordAnswer({
        playerName: actor.name,
        points: mission.points,
        isCorrect: true,
        unitId: "practicals",
        elapsedMs: 0,
        eventType: "lab_completed",
        isPublic: allowFeed ? 1 : 0,
        summary: `completed CLI Lab: ${mission.title} (+${mission.points} pts)`,
      });
      broadcastEvent("leaderboard", {
        leaderboard: db.getLeaderboard(30),
        events: db.getRecentEvents(25),
        ...(allowFeed ? { event: update.event } : {}),
        stats: db.getGlobalStats(),
      });
      return sendJson(res, 200, { ok: true, pointsAwarded: mission.points, player: update.player });
    }

    // -------- Multiplayer & Ranked Battles --------
    if (req.method === "GET" && pathname === "/api/battles") {
      return sendJson(res, 200, { battles: battles.listOpenBattles(), securitySettings: db.getSecuritySettings() });
    }

    if (req.method === "POST" && pathname === "/api/battles/matchmake") {
      const bLim = rateLimit.checkRateLimit("battle", clientIp, 20, 60 * 1000);
      if (!bLim.allowed) return sendJson(res, 429, { error: "Too many battle actions. Wait a moment." });
      const body = await readBody(req);
      const sec = db.getSecuritySettings();
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthBattles,
        featureName: "1v1 Battles",
        deviceId: getRequestDeviceId(req, body),
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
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
      const sec = db.getSecuritySettings();
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthBattles,
        featureName: "1v1 Battles",
        deviceId: getRequestDeviceId(req, body),
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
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
      const sec = db.getSecuritySettings();
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthBattles,
        featureName: "1v1 Battles",
        deviceId: getRequestDeviceId(req, body),
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
      const battle = battles.joinBattle({ roomCode: body.roomCode, playerName: actor.name });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", { battle });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "POST" && pathname === "/api/battles/start") {
      const body = await readBody(req);
      const sec = db.getSecuritySettings();
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthBattles,
        featureName: "1v1 Battles",
        deviceId: getRequestDeviceId(req, body),
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
      const battle = battles.startBattle({ roomCode: body.roomCode, playerName: actor.name });
      broadcastEvent("battles", { battles: battles.listOpenBattles() });
      broadcastEvent("battle_update", { battle });
      return sendJson(res, 200, { battle });
    }

    if (req.method === "POST" && pathname === "/api/battles/cancel") {
      const body = await readBody(req);
      const actor = resolveActingPlayer(req, body.playerName, { deviceId: getRequestDeviceId(req, body) });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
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
      const sec = db.getSecuritySettings();
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthBattles,
        featureName: "1v1 Battles",
        deviceId: getRequestDeviceId(req, body),
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 401, { error: actor.error });
      const resAns = battles.submitBattleAnswer({
        roomCode: body.roomCode,
        playerName: actor.name,
        questionId: body.questionId,
        answer: body.answer,
        elapsedMs: body.elapsedMs || 5000,
      });
      broadcastEvent("battle_update", { battle: resAns.battle });
      if (resAns.finalized) {
        broadcastEvent("battles", { battles: battles.listOpenBattles() });
        broadcastEvent("leaderboard", {
          leaderboard: db.getLeaderboard(30),
          events: db.getRecentEvents(25),
          stats: db.getGlobalStats(),
        });
      }
      return sendJson(res, 200, resAns);
    }

    if (req.method === "POST" && pathname === "/api/battles/finish") {
      const fLim = rateLimit.checkRateLimit("battle", clientIp, 20, 60 * 1000);
      if (!fLim.allowed) return sendJson(res, 429, { error: "Too many battle actions. Wait a moment." });
      const body = await readBody(req);
      const battle = battles.finalizeBattle(body.roomCode);
      if (!battle) return sendJson(res, 404, { error: "Battle room not found" });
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
      const adminTok = getAdminPayload(req, url);
      if (!adminTok) {
        return sendJson(res, 401, { error: "Admin authentication required to view feedback reports." });
      }
      return sendJson(res, 200, { reports: db.getRecentFeedback(50) });
    }

    // -------- Community Chat & Terms --------
    if (req.method === "GET" && pathname === "/api/chat") {
      const room = url.searchParams.get("room") || "all";
      const limit = Number(url.searchParams.get("limit") || 60);
      const devId = getRequestDeviceId(req);
      const tok = getAuthPayload(req);
      const viewerName = tok?.username || url.searchParams.get("playerName") || "";
      return sendJson(res, 200, {
        messages: db.getRecentChatMessages(room, limit),
        securitySettings: db.getSecuritySettings(),
        strikeStatus: db.getSlurStrikeStatus({ deviceId: devId, ip: clientIp }),
        chatQuota: db.getChatRateQuotaStatus({ senderName: viewerName, deviceId: devId }),
      });
    }

    if (req.method === "POST" && pathname === "/api/chat/accept-terms") {
      const tok = getAuthPayload(req);
      if (tok && tok.username) {
        return sendJson(res, 200, { ok: true, ...db.acceptUserTerms(tok.username) });
      }
      return sendJson(res, 200, { ok: true, acceptedAt: Date.now() });
    }

    if (req.method === "POST" && pathname === "/api/chat") {
      const earlyBan = db.isDeviceOrIpBanned({ deviceId: getRequestDeviceId(req), ip: clientIp });
      if (earlyBan.banned) {
        return sendJson(res, 403, { error: `Access blocked: this ${earlyBan.type === "device" ? "device" : "network"} has been banned by an administrator (${earlyBan.reason}).` });
      }
      const cLim = rateLimit.checkRateLimit("chat", clientIp, 30, 30 * 1000);
      if (!cLim.allowed) {
        const earlyDev = getRequestDeviceId(req);
        db.raiseSuspiciousFlag({
          flagType: "rate_limit_flood",
          severity: "medium",
          subjectName: getAuthPayload(req)?.username || "Chat Flooder",
          ip: clientIp,
          deviceId: earlyDev,
          summary: `Chat IP flood threshold hit (${clientIp})`,
          details: `Exceeded 30 chat requests from IP in 30 seconds.`,
          dedupeKey: `flood:${earlyDev || clientIp}`,
        });
        return sendJson(res, 429, { error: `Network chat limit reached. Wait ${cLim.retryAfterSec}s.` });
      }
      const body = await readBody(req);
      const sec = db.getSecuritySettings();
      const devId = getRequestDeviceId(req, body);
      const actor = resolveActingPlayer(req, body.playerName, {
        requireAuth: sec.requireAuthChat,
        featureName: "Community Chat",
        deviceId: devId,
      });
      if (!actor.ok) return sendJson(res, actor.statusCode || 403, { error: actor.error });
      if (!body.acceptedTerms) {
        return sendJson(res, 400, { error: "Please accept the Community Terms & Conditions before posting in chat." });
      }
      if (actor.authenticated) {
        db.acceptUserTerms(actor.name);
      }
      try {
        const msg = db.postChatMessage({
          senderName: actor.name,
          isRegistered: actor.authenticated,
          room: body.room || "general",
          message: body.message,
          clientId: String(body.clientId || ""),
          ip: clientIp,
          deviceId: devId,
          userAgent: req.headers["user-agent"] || "",
        });
        broadcastEvent("chat", msg);
        return sendJson(res, 200, {
          ok: true,
          message: msg,
          strikeStatus: db.getSlurStrikeStatus({ deviceId: devId, ip: clientIp }),
          chatQuota: db.getChatRateQuotaStatus({ senderName: actor.name, deviceId: devId }),
        });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          error: err.message,
          strikesUsed: err.strikesUsed,
          maxStrikes: err.maxStrikes,
          chancesRemaining: err.chancesRemaining,
          autoBanned: err.autoBanned,
          autoBanSlurs: err.autoBanSlurs,
          retryAfterSec: err.retryAfterSec,
          chatQuota: err.chatQuota,
        });
      }
    }

    if (req.method === "POST" && pathname === "/api/chat/delete") {
      const body = await readBody(req);
      const devId = getRequestDeviceId(req, body);
      const ban = db.isDeviceOrIpBanned({ deviceId: devId, ip: clientIp });
      if (ban.banned) {
        return sendJson(res, 403, { error: `Access blocked: ${ban.reason}` });
      }
      const tok = getAuthPayload(req);
      if (tok?.username && db.isUserBanned(tok.username)) {
        return sendJson(res, 403, { error: "This account has been suspended by an administrator." });
      }
      try {
        const result = db.deleteOwnChatMessage({
          id: body.id,
          actingName: tok?.username || body.playerName || "",
          isAuthenticated: Boolean(tok && tok.username),
          clientId: String(body.clientId || ""),
          ip: clientIp,
          userAgent: req.headers["user-agent"] || "",
        });
        broadcastEvent("chat_delete", { id: Number(body.id) });
        return sendJson(res, 200, result);
      } catch (err) {
        const status = err.statusCode || 400;
        return sendJson(res, status, { error: err.message });
      }
    }

    if (req.method === "POST" && pathname === "/api/feedback") {
      const fLim = rateLimit.checkRateLimit("feedback", clientIp, 10, 60 * 60 * 1000);
      if (!fLim.allowed) return sendJson(res, 429, { error: "Too many reports submitted. Try again later." });
      const body = await readBody(req, 16384);
      const devId = getRequestDeviceId(req, body);
      const ban = db.isDeviceOrIpBanned({ deviceId: devId, ip: clientIp });
      if (ban.banned) {
        return sendJson(res, 403, { error: `Access blocked: ${ban.reason}` });
      }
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
        return sendJson(res, 200, { ok: true, reportId: report.id, status: report.status });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === "POST" && pathname === "/api/report-user") {
      const rLim = rateLimit.checkRateLimit("user_report", clientIp, 8, 60 * 60 * 1000);
      if (!rLim.allowed) {
        return sendJson(res, 429, { error: "Report limit reached (max 8/hour). Thank you for keeping CSE306 safe." });
      }
      const body = await readBody(req, 16384);
      const devId = getRequestDeviceId(req, body);
      const actor = resolveActingPlayer(req, body.reporterName || body.playerName || "Guest", { deviceId: devId });
      if (!actor.ok) return sendJson(res, actor.statusCode || 403, { error: actor.error });

      // Enrich target telemetry from live presence map if target is an active guest
      const tgtKey = String(body.targetName || "").trim().toLowerCase();
      let liveTargetIp = "";
      let liveTargetDev = "";
      if (tgtKey) {
        for (const p of activePresence.values()) {
          if (String(p.name || "").trim().toLowerCase() === tgtKey) {
            liveTargetIp = p.ip || "";
            liveTargetDev = p.deviceId || "";
            break;
          }
        }
      }

      try {
        const report = db.submitUserReport({
          reporterName: actor.name,
          reporterIsRegistered: actor.authenticated,
          reporterIp: clientIp,
          reporterDeviceId: devId,
          targetName: body.targetName,
          targetIp: liveTargetIp,
          targetDeviceId: liveTargetDev,
          source: body.source || "profile",
          reason: body.reason || "other",
          details: body.details || "",
          evidenceSnippet: body.evidenceSnippet || "",
          chatMessageId: body.chatMessageId || null,
        });
        return sendJson(res, 200, { ok: true, report });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // -------- Secure Admin Command APIs --------
    if (req.method === "POST" && pathname === "/api/admin/login") {
      const aLim = rateLimit.checkRateLimit("admin_login", clientIp, 15, 15 * 60 * 1000);
      if (!aLim.allowed) {
        return sendJson(
          res,
          429,
          { error: `Too many admin login attempts. Wait ${aLim.retryAfterSec}s.` },
          { "Retry-After": String(aLim.retryAfterSec) }
        );
      }
      const body = await readBody(req);
      const ua = String(req.headers["user-agent"] || "").slice(0, 180);
      const uname = String(body.username || "").trim();
      const ok = auth.verifyAdminCredentials(uname, body.password);
      if (!ok) {
        db.recordAuthEvent({
          nameKey: uname.toLowerCase() || "admin",
          displayName: uname || "admin",
          eventType: "admin_login_failed",
          ip: clientIp,
          userAgent: ua,
          details: "Invalid admin login attempt",
        });
        return sendJson(res, 401, { error: "Invalid admin username or password." });
      }
      const cfg = auth.getAdminConfig();
      const token = auth.signToken({ role: "admin", username: cfg.username }, 12 * 60 * 60 * 1000);
      db.recordAuthEvent({
        nameKey: cfg.username.toLowerCase(),
        displayName: cfg.username,
        eventType: "admin_login",
        ip: clientIp,
        userAgent: ua,
        details: "Admin session started",
      });
      return sendJson(res, 200, { token, admin: { username: cfg.username } });
    }

    if (pathname.startsWith("/api/admin/")) {
      const adminTok = getAdminPayload(req, url);
      if (!adminTok) {
        return sendJson(res, 401, { error: "Admin authentication required." });
      }
      const ua = String(req.headers["user-agent"] || "").slice(0, 180);

      if (req.method === "GET" && pathname === "/api/admin/stream") {
        req.setTimeout(0);
        res.setTimeout(0);
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
        });
        res.write(`event: init\ndata: ${JSON.stringify({ ok: true, admin: adminTok.username })}\n\n`);
        adminSseClients.add(res);
        req.on("close", () => adminSseClients.delete(res));
        return;
      }

      if (req.method === "GET" && pathname === "/api/admin/overview") {
        const livePresence = getAdminPresenceSnapshot();
        db.updatePeakOnline(livePresence.length);
        const analytics = db.adminGetAnalytics(livePresence.length);
        const attentionUsers = db
          .adminSearchUsers({ limit: 300 })
          .filter((u) => u.distinctIpCount > 1 || u.openFlagsCount > 0 || u.openReportsCount > 0 || u.isBanned)
          .sort((a, b) => (b.openFlagsCount * 10 + b.openReportsCount * 6 + b.distinctIpCount * 3) - (a.openFlagsCount * 10 + a.openReportsCount * 6 + a.distinctIpCount * 3))
          .slice(0, 15);
        return sendJson(res, 200, {
          admin: { username: adminTok.username },
          stats: db.getGlobalStats(),
          analytics,
          attentionUsers,
          livePresence,
          recentEvents: db.getRecentEvents(45),
          recentAuthLogs: db.adminGetAuthLogs(80),
          groupedAuthLogs: db.adminGetGroupedAuthTrails(80),
          feedback: db.getRecentFeedback(50),
          userReports: db.adminGetUserReports(100),
          suspiciousFlags: db.adminGetSuspiciousFlags(100),
          battles: battles.listOpenBattles(25),
          chatMessages: db.adminGetChatMessages(80),
          bans: db.listActiveBans(),
          securitySettings: db.getSecuritySettings(),
          backupStatus: cloudBackup.getBackupStatus(),
        });
      }

      if (req.method === "GET" && pathname === "/api/admin/feedback/export") {
        const format = (url.searchParams.get("format") || "csv").toLowerCase();
        const rows = db.getRecentFeedback(50);
        const csvCell = (val) => {
          let s = String(val ?? "");
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (format === "json") {
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="cse306-feedback-${new Date().toISOString().slice(0, 10)}.json"`,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
          });
          res.end(JSON.stringify({ exportedAt: Date.now(), reports: rows }, null, 2));
          return;
        }
        const headers = ["Id", "SubmittedBy", "Category", "QuestionId", "Topic", "Message", "Status", "CreatedAt"];
        const csvLines = rows.map((r) =>
          [r.id, r.playerName, r.category, r.questionId || "", r.questionTopic || "", r.message, r.status, new Date(r.createdAt).toISOString()]
            .map(csvCell)
            .join(",")
        );
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="cse306-feedback-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end([headers.map(csvCell).join(","), ...csvLines].join("\n"));
        return;
      }

      if (req.method === "POST" && pathname === "/api/admin/user-reports/status") {
        const body = await readBody(req);
        try {
          return sendJson(res, 200, db.adminUpdateUserReport(body.id, body.action, { admin: adminTok.username }));
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/suspicious-flags/status") {
        const body = await readBody(req);
        try {
          return sendJson(res, 200, db.adminUpdateSuspiciousFlag(body.id, body.action, { admin: adminTok.username }));
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/bans/device") {
        const body = await readBody(req);
        try {
          const doBan = body.banned !== false;
          const r = doBan
            ? db.banDevice(body.deviceId, {
                reason: body.reason || "Banned by administrator",
                targetName: body.targetName || "",
                bannedBy: adminTok.username,
                ip: body.ip || clientIp,
              })
            : db.unbanDevice(body.deviceId, { admin: adminTok.username, ip: clientIp });
          cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 500);
          return sendJson(res, 200, { ...r, bans: db.listActiveBans() });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/bans/ip") {
        const body = await readBody(req);
        try {
          const doBan = body.banned !== false;
          const r = doBan
            ? db.banIp(body.ip, {
                reason: body.reason || "Banned by administrator",
                targetName: body.targetName || "",
                bannedBy: adminTok.username,
              })
            : db.unbanIp(body.ip, { admin: adminTok.username });
          cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 500);
          return sendJson(res, 200, { ...r, bans: db.listActiveBans() });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/security-settings") {
        const body = await readBody(req);
        try {
          const settings = db.setSecuritySettings(
            {
              requireAuthChat: body.requireAuthChat,
              requireAuthBattles: body.requireAuthBattles,
              autoBanSlurs: body.autoBanSlurs,
            },
            { admin: adminTok.username, ip: clientIp, userAgent: ua }
          );
          cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 500);
          broadcastEvent("security_settings", settings);
          return sendJson(res, 200, { ok: true, securitySettings: settings });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && pathname === "/api/admin/backup/export") {
        const dump = db.exportFullDatabaseJson();
        return sendJson(res, 200, dump);
      }

      if (req.method === "POST" && pathname === "/api/admin/backup/restore") {
        const body = await readBody(req, 5 * 1024 * 1024);
        try {
          const r = db.importFullDatabaseJson(body.snapshot || body);
          db.recordAuthEvent({
            nameKey: adminTok.username.toLowerCase(),
            displayName: adminTok.username,
            eventType: "admin_backup_restored",
            ip: clientIp,
            userAgent: ua,
            details: `Restored ${r.restoredUsers} users, ${r.restoredPlayers} players, ${r.restoredChats} chats`,
          });
          cloudBackup.scheduleUpload(db.checkpointWal, db.getDbRowCounts, 500);
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/backup/sync") {
        const syncRes = await cloudBackup.uploadNow(db.checkpointWal, db.getDbRowCounts, { force: true });
        return sendJson(res, syncRes.ok ? 200 : 400, { ...syncRes, status: cloudBackup.getBackupStatus() });
      }

      if (req.method === "POST" && pathname === "/api/admin/chat/delete") {
        const body = await readBody(req);
        try {
          const mode = body.mode || (body.purge ? "purge" : "hide");
          const r = db.adminDeleteChatMessage(body.id, {
            mode,
            admin: adminTok.username,
            ip: clientIp,
            userAgent: ua,
          });
          if (r.mode === "restore" && r.message) {
            broadcastEvent("chat", r.message);
          } else {
            broadcastEvent("chat_delete", { id: Number(body.id) });
          }
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/users/mute-chat") {
        const body = await readBody(req);
        try {
          const r = db.adminSetChatMuted(body.nameKey, Boolean(body.muted), { admin: adminTok.username, ip: clientIp });
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && pathname === "/api/admin/users") {
        const q = url.searchParams.get("q") || "";
        const filter = url.searchParams.get("filter") || "all";
        const limit = Number(url.searchParams.get("limit") || 150);
        return sendJson(res, 200, { users: db.adminSearchUsers({ q, filter, limit }) });
      }

      if (req.method === "GET" && pathname === "/api/admin/users/export") {
        const q = url.searchParams.get("q") || "";
        const filter = url.searchParams.get("filter") || "all";
        const format = (url.searchParams.get("format") || "json").toLowerCase();
        const users = db.adminSearchUsers({ q, filter, limit: 300 });
        const csvCell = (val) => {
          let s = String(val ?? "");
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (format === "csv") {
          const headers = ["Username", "NameKey", "Type", "ELO", "Score", "Solved", "Attempted", "Accuracy%", "DistinctIPs", "SignupIP", "LastIP", "LastDeviceId", "OpenFlags", "Chats", "Status", "LastLogin", "LastActive"];
          const rows = users.map((u) =>
            [
              u.name,
              u.nameKey,
              u.isRegistered ? "Registered" : "Guest",
              u.elo,
              u.totalScore,
              u.questionsSolved,
              u.questionsAttempted,
              u.accuracy,
              u.distinctIpCount ?? 0,
              u.signupIp,
              u.lastIp,
              u.lastDeviceId,
              u.openFlagsCount ?? 0,
              u.chatCount ?? 0,
              u.isBanned ? "BANNED" : u.isDeviceBanned ? "DEV_BANNED" : "Active",
              u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : "",
              u.lastActiveAt ? new Date(u.lastActiveAt).toISOString() : "",
            ]
              .map(csvCell)
              .join(",")
          );
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="cse306-users-report-${new Date().toISOString().slice(0, 10)}.csv"`,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
          });
          res.end([headers.map(csvCell).join(","), ...rows].join("\n"));
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="cse306-users-report-${new Date().toISOString().slice(0, 10)}.json"`,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(JSON.stringify({ exportedAt: Date.now(), count: users.length, users }, null, 2));
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/admin/users/") && pathname.endsWith("/export")) {
        const targetKey = decodeURIComponent(pathname.slice("/api/admin/users/".length, -"/export".length));
        const dossier = db.adminGetUserDossier(targetKey);
        if (!dossier) return sendJson(res, 404, { error: "User not found" });
        const format = (url.searchParams.get("format") || "json").toLowerCase();
        const safeSlug = String(dossier.user?.nameKey || "user").replace(/[^a-z0-9_-]/gi, "_");
        const csvCell = (val) => {
          let s = String(val ?? "");
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (format === "csv") {
          const headers = ["TimestampISO", "Category", "EventKind", "Title", "Details", "IP", "DeviceId", "Severity"];
          const rows = (dossier.timeline || []).map((t) =>
            [
              t.at ? new Date(t.at).toISOString() : "",
              t.category,
              t.kind,
              t.title,
              t.details,
              t.ip || "",
              t.deviceId || "",
              t.severity || "",
            ]
              .map(csvCell)
              .join(",")
          );
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="cse306-dossier-${safeSlug}.csv"`,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
          });
          res.end([headers.map(csvCell).join(","), ...rows].join("\n"));
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="cse306-dossier-${safeSlug}.json"`,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(JSON.stringify(dossier, null, 2));
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/admin/users/")) {
        const targetKey = decodeURIComponent(pathname.slice("/api/admin/users/".length));
        const dossier = db.adminGetUserDossier(targetKey);
        if (!dossier) return sendJson(res, 404, { error: "User not found" });
        return sendJson(res, 200, dossier);
      }

      if (req.method === "POST" && pathname === "/api/admin/users/reset-password") {
        const body = await readBody(req);
        try {
          const r = db.adminResetPassword(body.nameKey, body.newPassword, {
            admin: adminTok.username,
            ip: clientIp,
            userAgent: ua,
          });
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/users/reset-stats") {
        const body = await readBody(req);
        try {
          const r = db.adminResetUserStats(body.nameKey, { admin: adminTok.username, ip: clientIp });
          broadcastEvent("leaderboard", { leaderboard: db.getLeaderboard(30), stats: db.getGlobalStats() });
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/users/ban") {
        const body = await readBody(req);
        try {
          const r = db.adminSetUserBanned(body.nameKey, Boolean(body.banned), { admin: adminTok.username, ip: clientIp });
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/users/delete") {
        const body = await readBody(req);
        try {
          const r = db.adminDeleteUser(body.nameKey, { admin: adminTok.username, ip: clientIp });
          broadcastEvent("leaderboard", { leaderboard: db.getLeaderboard(30), stats: db.getGlobalStats() });
          return sendJson(res, 200, r);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/feedback/status") {
        const body = await readBody(req);
        try {
          return sendJson(res, 200, db.adminUpdateFeedbackStatus(body.id, body.action));
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/admin/battles/close") {
        const body = await readBody(req);
        const code = String(body.roomCode || "").trim().toUpperCase();
        db.db.prepare("DELETE FROM battle_participants WHERE room_code = ?").run(code);
        db.db.prepare("DELETE FROM battles WHERE room_code = ?").run(code);
        broadcastEvent("battles", { battles: battles.listOpenBattles() });
        broadcastEvent("battle_update", { cancelled: true, roomCode: code });
        return sendJson(res, 200, { ok: true, closed: code });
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

async function boot() {
  await cloudBackup.restoreIfConfigured();
  auth = require("./lib/auth");
  auth.getAdminConfig();
  db = require("./lib/db");
  db.setAdminAlertListener(broadcastAdminAlert);
  battles = require("./lib/battles");

  setInterval(() => {
    if (cloudBackup.isCloudEnabled() && cloudBackup.isDirty()) {
      cloudBackup.uploadNow(db.checkpointWal, db.getDbRowCounts);
    }
  }, 45000);

  async function shutdownFlush() {
    try {
      await cloudBackup.uploadNow(db.checkpointWal, db.getDbRowCounts);
    } finally {
      process.exit(0);
    }
  }
  process.on("SIGTERM", shutdownFlush);
  process.on("SIGINT", shutdownFlush);

  server.listen(PORT, HOST, () => {
    console.log(`CSE306 Computer Networks Arena running at http://${HOST}:${PORT}`);
  });
}

boot();
}
