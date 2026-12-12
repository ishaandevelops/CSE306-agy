const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword, verifyPassword, computeTier } = require("./auth");
const { checkCleanText } = require("./moderation");

const DATA_DIR = process.env.DB_DIR || path.join(__dirname, "..", "storage");
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, "cse306_arena.sqlite");

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS players (
    name_key TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    total_score INTEGER NOT NULL DEFAULT 0,
    questions_solved INTEGER NOT NULL DEFAULT 0,
    questions_attempted INTEGER NOT NULL DEFAULT 0,
    current_streak INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    sets_completed INTEGER NOT NULL DEFAULT 0,
    avg_time_ms INTEGER NOT NULL DEFAULT 0,
    unit_scores_json TEXT NOT NULL DEFAULT '{}',
    last_active_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    name_key TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    elo INTEGER NOT NULL DEFAULT 1000,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    mastered_json TEXT NOT NULL DEFAULT '{}',
    labs_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS score_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    points INTEGER NOT NULL,
    unit_id TEXT,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS generated_sets (
    set_id TEXT PRIMARY KEY,
    seed TEXT NOT NULL,
    params_json TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sets_seed ON generated_sets(seed);

  CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    set_id TEXT NOT NULL,
    seed TEXT NOT NULL,
    player_name TEXT NOT NULL,
    score INTEGER NOT NULL,
    max_score INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    total_count INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS battles (
    room_code TEXT PRIMARY KEY,
    host_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting',
    is_ranked INTEGER NOT NULL DEFAULT 1,
    target_elo INTEGER NOT NULL DEFAULT 1000,
    seed TEXT NOT NULL,
    params_json TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    max_players INTEGER NOT NULL DEFAULT 4,
    started_at INTEGER,
    ended_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS battle_participants (
    room_code TEXT NOT NULL,
    name_key TEXT NOT NULL,
    display_name TEXT NOT NULL,
    elo_before INTEGER NOT NULL DEFAULT 1000,
    elo_after INTEGER,
    score INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    answered_count INTEGER NOT NULL DEFAULT 0,
    answers_json TEXT NOT NULL DEFAULT '{}',
    finished_at INTEGER,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (room_code, name_key)
  );

  CREATE TABLE IF NOT EXISTS scored_claims (
    scope_key TEXT NOT NULL,
    name_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (scope_key, name_key)
  );

  CREATE TABLE IF NOT EXISTS feedback_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_name TEXT NOT NULL,
    category TEXT NOT NULL,
    question_id TEXT,
    question_topic TEXT,
    question_prompt TEXT,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name_key TEXT,
    display_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT,
    details TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_metrics (
    metric_key TEXT PRIMARY KEY,
    metric_value INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_key TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    is_registered INTEGER NOT NULL DEFAULT 0,
    room TEXT NOT NULL DEFAULT 'general',
    message TEXT NOT NULL,
    ip TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_players_score ON players(total_score DESC, best_streak DESC);
  CREATE INDEX IF NOT EXISTS idx_events_created ON score_events(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_battles_status ON battles(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback_reports(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_auth_logs_created ON auth_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_chat_room_created ON chat_messages(room, created_at DESC);

  CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    requested_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b)
  );

  CREATE TABLE IF NOT EXISTS banned_devices (
    device_id TEXT PRIMARY KEY,
    reason TEXT,
    target_name TEXT,
    banned_by TEXT,
    banned_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS banned_ips (
    ip TEXT PRIMARY KEY,
    reason TEXT,
    target_name TEXT,
    banned_by TEXT,
    banned_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_name TEXT NOT NULL,
    reporter_key TEXT NOT NULL,
    reporter_is_registered INTEGER NOT NULL DEFAULT 0,
    reporter_ip TEXT,
    reporter_device_id TEXT,
    target_name TEXT NOT NULL,
    target_key TEXT NOT NULL,
    target_is_registered INTEGER NOT NULL DEFAULT 0,
    target_ip TEXT,
    target_device_id TEXT,
    source TEXT NOT NULL DEFAULT 'profile',
    reason TEXT NOT NULL,
    details TEXT,
    evidence_snippet TEXT,
    chat_message_id INTEGER,
    status TEXT NOT NULL DEFAULT 'open',
    reviewed_by TEXT,
    reviewed_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS suspicious_flags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dedupe_key TEXT UNIQUE,
    severity TEXT NOT NULL DEFAULT 'medium',
    flag_type TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    subject_key TEXT,
    ip TEXT,
    device_id TEXT,
    summary TEXT NOT NULL,
    details TEXT,
    hit_count INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'open',
    reviewed_by TEXT,
    reviewed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_user_reports_status ON user_reports(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_suspicious_flags_status ON suspicious_flags(status, updated_at DESC);
`);

function addColumnIfMissing(table, col, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
  }
}

addColumnIfMissing("users", "signup_ip", "TEXT");
addColumnIfMissing("users", "last_ip", "TEXT");
addColumnIfMissing("users", "signup_device_id", "TEXT");
addColumnIfMissing("users", "last_device_id", "TEXT");
addColumnIfMissing("users", "user_agent", "TEXT");
addColumnIfMissing("users", "last_login_at", "INTEGER");
addColumnIfMissing("users", "is_banned", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("users", "accepted_terms_at", "INTEGER");
addColumnIfMissing("users", "is_chat_muted", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("users", "avatar_url", "TEXT");
addColumnIfMissing("users", "bio", "TEXT");
addColumnIfMissing("users", "section", "TEXT");
addColumnIfMissing("users", "github_url", "TEXT");
addColumnIfMissing("users", "linkedin_url", "TEXT");
addColumnIfMissing("users", "show_scores_public", "INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("users", "show_activity_public", "INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("users", "show_in_live_feed", "INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("users", "allow_friend_requests", "INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("score_events", "is_public", "INTEGER NOT NULL DEFAULT 1");
addColumnIfMissing("players", "last_ip", "TEXT");
addColumnIfMissing("players", "last_device_id", "TEXT");
addColumnIfMissing("players", "user_agent", "TEXT");
addColumnIfMissing("chat_messages", "is_deleted", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("chat_messages", "deleted_by", "TEXT");
addColumnIfMissing("chat_messages", "deleted_at", "INTEGER");
addColumnIfMissing("chat_messages", "sender_client_id", "TEXT");
addColumnIfMissing("chat_messages", "device_id", "TEXT");
addColumnIfMissing("auth_logs", "device_id", "TEXT");

function normalizeName(name) {
  const cleaned = String(name || "Anonymous").trim().slice(0, 28) || "Anonymous";
  return { key: cleaned.toLowerCase(), display: cleaned };
}

function formatPlayerRow(row, userRow = null) {
  let unitScores = {};
  try {
    unitScores = JSON.parse(row?.unit_scores_json || "{}");
  } catch {
    unitScores = {};
  }
  const solved = row?.questions_solved || 0;
  const attempted = row?.questions_attempted || 0;
  const accuracy = attempted > 0 ? Math.round((solved / attempted) * 100) : 0;
  const elo = userRow ? userRow.elo : 1000;
  const tier = computeTier(elo);
  let masteredTopics = {};
  let completedLabs = {};
  if (userRow) {
    try { masteredTopics = JSON.parse(userRow.mastered_json || "{}"); } catch {}
    try { completedLabs = JSON.parse(userRow.labs_json || "{}"); } catch {}
  }

  return {
    name: row?.display_name || userRow?.display_name || "Anonymous",
    isRegistered: Boolean(userRow),
    elo,
    tier,
    wins: userRow ? userRow.wins : 0,
    losses: userRow ? userRow.losses : 0,
    draws: userRow ? userRow.draws : 0,
    totalScore: row?.total_score || 0,
    questionsSolved: solved,
    questionsAttempted: attempted,
    accuracy,
    currentStreak: row?.current_streak || 0,
    bestStreak: row?.best_streak || 0,
    setsCompleted: row?.sets_completed || 0,
    avgTimeMs: row?.avg_time_ms || 0,
    unitScores,
    masteredTopics,
    completedLabs,
    acceptedTermsAt: userRow?.accepted_terms_at || null,
    isChatMuted: Boolean(userRow?.is_chat_muted),
    avatarUrl: userRow?.avatar_url || null,
    bio: userRow?.bio || "",
    section: userRow?.section || "",
    githubUrl: userRow?.github_url || "",
    linkedinUrl: userRow?.linkedin_url || "",
    showScoresPublic: userRow ? userRow.show_scores_public !== 0 : true,
    showActivityPublic: userRow ? userRow.show_activity_public !== 0 : true,
    showInLiveFeed: userRow ? userRow.show_in_live_feed !== 0 : true,
    allowFriendRequests: userRow ? userRow.allow_friend_requests !== 0 : true,
    joinedAt: userRow?.created_at || row?.last_active_at || Date.now(),
    lastActiveAt: row?.last_active_at || userRow?.created_at || Date.now(),
  };
}

function getPlayer(name) {
  const { key } = normalizeName(name);
  const row = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);
  const userRow = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!row && !userRow) return null;
  return formatPlayerRow(row, userRow);
}

function isRegisteredUser(name) {
  const { key } = normalizeName(name);
  return Boolean(db.prepare("SELECT 1 FROM users WHERE name_key = ?").get(key));
}

function normalizeDeviceId(deviceId) {
  const raw = String(deviceId || "").trim().slice(0, 64);
  if (!raw || !/^[a-zA-Z0-9_.-]{6,64}$/.test(raw)) return "";
  return raw;
}

function normalizeIp(ip) {
  return String(ip || "").trim().slice(0, 64);
}

function recordAuthEvent({ nameKey = null, displayName, eventType, ip = "", deviceId = "", userAgent = "", details = "" }) {
  const cleanDev = normalizeDeviceId(deviceId) || null;
  db.prepare(
    `INSERT INTO auth_logs (name_key, display_name, event_type, ip, device_id, user_agent, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nameKey,
    String(displayName || "System").slice(0, 48),
    String(eventType || "info").slice(0, 32),
    normalizeIp(ip) || null,
    cleanDev,
    String(userAgent || "").slice(0, 180) || null,
    String(details || "").slice(0, 240) || null,
    Date.now()
  );
}

function getSecuritySettings() {
  const rows = db
    .prepare("SELECT metric_key, metric_value FROM app_metrics WHERE metric_key IN ('cfg_require_auth_chat', 'cfg_require_auth_battles', 'cfg_auto_ban_slurs')")
    .all();
  const map = new Map(rows.map((r) => [r.metric_key, Number(r.metric_value || 0)]));
  return {
    requireAuthChat: Boolean(map.get("cfg_require_auth_chat")),
    requireAuthBattles: Boolean(map.get("cfg_require_auth_battles")),
    autoBanSlurs: map.has("cfg_auto_ban_slurs") ? Boolean(map.get("cfg_auto_ban_slurs")) : true,
  };
}

function setSecuritySettings({ requireAuthChat, requireAuthBattles, autoBanSlurs } = {}, adminMeta = {}) {
  const now = Date.now();
  const upsert = db.prepare(
    `INSERT INTO app_metrics (metric_key, metric_value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(metric_key) DO UPDATE SET metric_value = excluded.metric_value, updated_at = excluded.updated_at`
  );
  if (requireAuthChat !== undefined) upsert.run("cfg_require_auth_chat", requireAuthChat ? 1 : 0, now);
  if (requireAuthBattles !== undefined) upsert.run("cfg_require_auth_battles", requireAuthBattles ? 1 : 0, now);
  if (autoBanSlurs !== undefined) upsert.run("cfg_auto_ban_slurs", autoBanSlurs ? 1 : 0, now);
  const next = getSecuritySettings();
  recordAuthEvent({
    nameKey: null,
    displayName: adminMeta.admin || "admin",
    eventType: "security_settings",
    ip: adminMeta.ip || "",
    userAgent: adminMeta.userAgent || "",
    details: `ChatAuth=${next.requireAuthChat ? "ON" : "OFF"}, BattleAuth=${next.requireAuthBattles ? "ON" : "OFF"}, AutoBanSlurs=${next.autoBanSlurs ? "ON" : "OFF"}`,
  });
  return next;
}

function isDeviceOrIpBanned({ deviceId = "", ip = "" } = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  const cleanIp = normalizeIp(ip);
  if (cleanDev) {
    const dRow = db.prepare("SELECT device_id, reason FROM banned_devices WHERE device_id = ?").get(cleanDev);
    if (dRow) {
      return { banned: true, type: "device", value: dRow.device_id, reason: dRow.reason || "Device hardware fingerprint banned" };
    }
  }
  if (cleanIp && cleanIp !== "unknown") {
    const iRow = db.prepare("SELECT ip, reason FROM banned_ips WHERE ip = ?").get(cleanIp);
    if (iRow) {
      return { banned: true, type: "ip", value: iRow.ip, reason: iRow.reason || "IP address banned" };
    }
  }
  return { banned: false };
}

function banDevice(deviceId, { reason = "Banned by administrator", targetName = "", bannedBy = "admin", ip = "" } = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  if (!cleanDev) throw new Error("Invalid device fingerprint ID (expected e.g. fp-...).");
  const now = Date.now();
  const cleanReason = String(reason || "Banned by administrator").trim().slice(0, 180) || "Banned by administrator";
  const cleanTarget = String(targetName || "").trim().slice(0, 48) || null;
  const cleanBy = String(bannedBy || "admin").trim().slice(0, 32) || "admin";
  db.prepare(
    `INSERT INTO banned_devices (device_id, reason, target_name, banned_by, banned_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(device_id) DO UPDATE SET reason = excluded.reason, target_name = COALESCE(excluded.target_name, banned_devices.target_name), banned_by = excluded.banned_by, banned_at = excluded.banned_at`
  ).run(cleanDev, cleanReason, cleanTarget, cleanBy, now);
  recordAuthEvent({
    nameKey: cleanTarget ? normalizeName(cleanTarget).key : null,
    displayName: cleanTarget || cleanDev,
    eventType: "device_banned",
    ip: normalizeIp(ip),
    deviceId: cleanDev,
    details: `${cleanDev} banned by ${cleanBy}: ${cleanReason}`,
  });
  return { ok: true, deviceId: cleanDev, reason: cleanReason, targetName: cleanTarget, bannedBy: cleanBy, bannedAt: now };
}

function unbanDevice(deviceId, adminMeta = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  if (!cleanDev) throw new Error("Invalid device fingerprint ID.");
  const existing = db.prepare("SELECT target_name FROM banned_devices WHERE device_id = ?").get(cleanDev);
  db.prepare("DELETE FROM banned_devices WHERE device_id = ?").run(cleanDev);
  recordAuthEvent({
    nameKey: existing?.target_name ? normalizeName(existing.target_name).key : null,
    displayName: existing?.target_name || cleanDev,
    eventType: "device_unbanned",
    ip: adminMeta.ip || "",
    deviceId: cleanDev,
    details: `${cleanDev} unbanned by ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, deviceId: cleanDev };
}

function banIp(ip, { reason = "Banned by administrator", targetName = "", bannedBy = "admin" } = {}) {
  const cleanIp = normalizeIp(ip);
  if (!cleanIp || cleanIp === "unknown" || cleanIp === "—") {
    throw new Error("Invalid IP address.");
  }
  const now = Date.now();
  const cleanReason = String(reason || "Banned by administrator").trim().slice(0, 180) || "Banned by administrator";
  const cleanTarget = String(targetName || "").trim().slice(0, 48) || null;
  const cleanBy = String(bannedBy || "admin").trim().slice(0, 32) || "admin";
  db.prepare(
    `INSERT INTO banned_ips (ip, reason, target_name, banned_by, banned_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(ip) DO UPDATE SET reason = excluded.reason, target_name = COALESCE(excluded.target_name, banned_ips.target_name), banned_by = excluded.banned_by, banned_at = excluded.banned_at`
  ).run(cleanIp, cleanReason, cleanTarget, cleanBy, now);
  recordAuthEvent({
    nameKey: cleanTarget ? normalizeName(cleanTarget).key : null,
    displayName: cleanTarget || cleanIp,
    eventType: "ip_banned",
    ip: cleanIp,
    details: `IP ${cleanIp} banned by ${cleanBy}: ${cleanReason}`,
  });
  return { ok: true, ip: cleanIp, reason: cleanReason, targetName: cleanTarget, bannedBy: cleanBy, bannedAt: now };
}

function unbanIp(ip, adminMeta = {}) {
  const cleanIp = normalizeIp(ip);
  if (!cleanIp) throw new Error("Invalid IP address.");
  const existing = db.prepare("SELECT target_name FROM banned_ips WHERE ip = ?").get(cleanIp);
  db.prepare("DELETE FROM banned_ips WHERE ip = ?").run(cleanIp);
  recordAuthEvent({
    nameKey: existing?.target_name ? normalizeName(existing.target_name).key : null,
    displayName: existing?.target_name || cleanIp,
    eventType: "ip_unbanned",
    ip: adminMeta.ip || cleanIp,
    details: `IP ${cleanIp} unbanned by ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, ip: cleanIp };
}

function listActiveBans() {
  const devices = db
    .prepare("SELECT device_id AS deviceId, reason, target_name AS targetName, banned_by AS bannedBy, banned_at AS bannedAt FROM banned_devices ORDER BY banned_at DESC")
    .all();
  const ips = db
    .prepare("SELECT ip, reason, target_name AS targetName, banned_by AS bannedBy, banned_at AS bannedAt FROM banned_ips ORDER BY banned_at DESC")
    .all();
  return { devices, ips };
}

const MAX_SLUR_STRIKES = 3;

function getSlurStrikeStatus({ deviceId = "", ip = "" } = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  const cleanIp = normalizeIp(ip);
  const cutoff = Date.now() - 30 * 60 * 1000;
  let strikesUsed = 0;
  if (cleanDev) {
    strikesUsed =
      db
        .prepare("SELECT COUNT(*) AS c FROM auth_logs WHERE device_id = ? AND event_type IN ('chat_blocked', 'username_blocked') AND created_at > ?")
        .get(cleanDev, cutoff)?.c || 0;
  } else if (cleanIp && cleanIp !== "unknown") {
    strikesUsed =
      db
        .prepare("SELECT COUNT(*) AS c FROM auth_logs WHERE ip = ? AND event_type IN ('chat_blocked', 'username_blocked') AND created_at > ?")
        .get(cleanIp, cutoff)?.c || 0;
  }
  const autoBanSlurs = getSecuritySettings().autoBanSlurs;
  return {
    strikesUsed,
    maxStrikes: MAX_SLUR_STRIKES,
    chancesRemaining: Math.max(0, MAX_SLUR_STRIKES - strikesUsed),
    autoBanSlurs,
  };
}

function maybeAutoBanSlurOffender({ deviceId = "", ip = "", displayName = "" } = {}) {
  const status = getSlurStrikeStatus({ deviceId, ip });
  if (!status.autoBanSlurs) return { autoBanned: false, ...status };
  const cleanDev = normalizeDeviceId(deviceId);
  const cleanIp = normalizeIp(ip);
  if (cleanDev && status.strikesUsed >= status.maxStrikes) {
    banDevice(cleanDev, {
      reason: `Auto-banned after ${status.strikesUsed} slur/abuse attempts in 30m`,
      targetName: displayName,
      bannedBy: "auto-moderator",
      ip: cleanIp,
    });
    return { autoBanned: true, type: "device", value: cleanDev, ...status, chancesRemaining: 0 };
  }
  if (!cleanDev && cleanIp && cleanIp !== "unknown" && status.strikesUsed >= status.maxStrikes) {
    banIp(cleanIp, {
      reason: `Auto-banned after ${status.strikesUsed} slur/abuse attempts in 30m`,
      targetName: displayName,
      bannedBy: "auto-moderator",
    });
    return { autoBanned: true, type: "ip", value: cleanIp, ...status, chancesRemaining: 0 };
  }
  return { autoBanned: false, ...status };
}

function isLiveFeedAllowed(name, clientOptIn = true) {
  if (clientOptIn === false) return false;
  const { key } = normalizeName(name);
  const row = db.prepare("SELECT show_in_live_feed, show_scores_public FROM users WHERE name_key = ?").get(key);
  if (!row) return true;
  return row.show_in_live_feed !== 0 && row.show_scores_public !== 0;
}

function isUserBanned(name) {
  const { key } = normalizeName(name);
  const row = db.prepare("SELECT is_banned FROM users WHERE name_key = ?").get(key);
  return Boolean(row && row.is_banned);
}

function isChatMuted(name) {
  const { key } = normalizeName(name);
  const row = db.prepare("SELECT is_chat_muted FROM users WHERE name_key = ?").get(key);
  return Boolean(row && row.is_chat_muted);
}

function acceptUserTerms(name) {
  const { key } = normalizeName(name);
  const now = Date.now();
  db.prepare("UPDATE users SET accepted_terms_at = COALESCE(accepted_terms_at, ?) WHERE name_key = ?").run(now, key);
  return { acceptedAt: now };
}

function updatePlayerTelemetry(name, { ip = "", deviceId = "", userAgent = "" } = {}) {
  const { key } = normalizeName(name);
  const cleanIp = normalizeIp(ip);
  const cleanDev = normalizeDeviceId(deviceId);
  const cleanUa = String(userAgent || "").slice(0, 180);
  if (!cleanIp && !cleanDev && !cleanUa) return;
  db.prepare(
    `UPDATE players
     SET last_ip = COALESCE(NULLIF(?, ''), last_ip),
         last_device_id = COALESCE(NULLIF(?, ''), last_device_id),
         user_agent = COALESCE(NULLIF(?, ''), user_agent)
     WHERE name_key = ?`
  ).run(cleanIp, cleanDev, cleanUa, key);
  db.prepare(
    `UPDATE users
     SET last_ip = COALESCE(NULLIF(?, ''), last_ip),
         last_device_id = COALESCE(NULLIF(?, ''), last_device_id),
         user_agent = COALESCE(NULLIF(?, ''), user_agent)
     WHERE name_key = ?`
  ).run(cleanIp, cleanDev, cleanUa, key);
}

let onAdminAlertHook = null;
function setAdminAlertListener(fn) {
  onAdminAlertHook = typeof fn === "function" ? fn : null;
}
function emitAdminAlert(payload) {
  if (onAdminAlertHook) {
    try {
      onAdminAlertHook(payload);
    } catch {
      // ignore alert listener error
    }
  }
}

function raiseSuspiciousFlag({
  flagType,
  severity = "medium",
  subjectName = "Unknown",
  subjectKey = null,
  ip = "",
  deviceId = "",
  summary,
  details = "",
  dedupeKey = "",
} = {}) {
  const now = Date.now();
  const sev = ["high", "medium", "low"].includes(severity) ? severity : "medium";
  const cleanType = String(flagType || "anomaly").slice(0, 40);
  const cleanSubject = String(subjectName || "Unknown").slice(0, 48);
  const cleanSubKey = subjectKey ? String(subjectKey).slice(0, 48) : cleanSubject.toLowerCase();
  const cleanIp = normalizeIp(ip) || null;
  const cleanDev = normalizeDeviceId(deviceId) || null;
  const cleanSummary = String(summary || "Suspicious activity detected").slice(0, 180);
  const cleanDetails = String(details || "").trim().slice(0, 320) || null;
  const cleanDedupe = String(dedupeKey || "").trim().slice(0, 120) || null;

  let flagRow = null;
  if (cleanDedupe) {
    const existing = db.prepare("SELECT * FROM suspicious_flags WHERE dedupe_key = ?").get(cleanDedupe);
    if (existing) {
      const rank = { low: 1, medium: 2, high: 3 };
      const mergedSev = (rank[sev] || 2) >= (rank[existing.severity] || 2) ? sev : existing.severity;
      let mergedDetails = cleanDetails || existing.details || null;
      if (cleanDetails && existing.details && existing.status === "open") {
        const prevLines = String(existing.details)
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        // Normalize numbered prefixes like "[#1] " cleanly while preserving each distinct attempt
        const rawEntries = prevLines.map((line) => line.replace(/^\[#\d+\]\s*/, ""));
        if (!rawEntries.length || rawEntries[rawEntries.length - 1] !== cleanDetails) {
          rawEntries.push(cleanDetails);
        }
        const recentEntries = rawEntries.slice(-6);
        mergedDetails = recentEntries.map((entry, idx) => `[#${idx + 1}] ${entry}`).join("\n").slice(0, 750);
      } else if (cleanDetails) {
        mergedDetails = `[#1] ${cleanDetails}`.slice(0, 750);
      }
      db.prepare(
        `UPDATE suspicious_flags
         SET severity = ?,
             subject_name = ?,
             subject_key = COALESCE(?, subject_key),
             ip = COALESCE(?, ip),
             device_id = COALESCE(?, device_id),
             summary = ?,
             details = ?,
             hit_count = hit_count + 1,
             status = 'open',
             updated_at = ?
         WHERE id = ?`
      ).run(mergedSev, cleanSubject, cleanSubKey, cleanIp, cleanDev, cleanSummary, mergedDetails, now, existing.id);
      flagRow = db
        .prepare(
          `SELECT id, severity, flag_type AS flagType, subject_name AS subjectName, subject_key AS subjectKey,
                  ip, device_id AS deviceId, summary, details, hit_count AS hitCount, status,
                  reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_at AS createdAt, updated_at AS updatedAt
           FROM suspicious_flags WHERE id = ?`
        )
        .get(existing.id);
    }
  }

  if (!flagRow) {
    const info = db
      .prepare(
        `INSERT INTO suspicious_flags (dedupe_key, severity, flag_type, subject_name, subject_key, ip, device_id, summary, details, hit_count, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'open', ?, ?)`
      )
      .run(cleanDedupe, sev, cleanType, cleanSubject, cleanSubKey, cleanIp, cleanDev, cleanSummary, cleanDetails, now, now);
    flagRow = db
      .prepare(
        `SELECT id, severity, flag_type AS flagType, subject_name AS subjectName, subject_key AS subjectKey,
                ip, device_id AS deviceId, summary, details, hit_count AS hitCount, status,
                reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_at AS createdAt, updated_at AS updatedAt
         FROM suspicious_flags WHERE id = ?`
      )
      .get(info.lastInsertRowid);
  }

  emitAdminAlert({ kind: "suspicious_flag", flag: flagRow });
  return flagRow;
}

function checkDeviceIdentityAnomaly({ deviceId = "", nameKey = "", displayName = "", ip = "" } = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  if (!cleanDev) return;
  // 1. Check if this device belongs to any suspended account
  const bannedOwner = db
    .prepare("SELECT display_name, name_key FROM users WHERE is_banned = 1 AND (last_device_id = ? OR signup_device_id = ?) LIMIT 1")
    .get(cleanDev, cleanDev);
  if (bannedOwner && bannedOwner.name_key !== nameKey) {
    raiseSuspiciousFlag({
      flagType: "ban_evasion",
      severity: "high",
      subjectName: displayName || nameKey || cleanDev,
      subjectKey: nameKey,
      ip,
      deviceId: cleanDev,
      summary: `Possible ban evasion: "${displayName || nameKey}" shares device with suspended "${bannedOwner.display_name}"`,
      details: `Device ${cleanDev} was previously linked to banned user ${bannedOwner.display_name}.`,
      dedupeKey: `evasion_dev:${cleanDev}:${nameKey || "anon"}`,
    });
    return;
  }
  // 2. Check multi-account hopping on one device (3+ non-anonymous identities)
  const names = new Set();
  for (const r of db.prepare("SELECT name_key FROM users WHERE (last_device_id = ? OR signup_device_id = ?)").all(cleanDev, cleanDev)) {
    if (r.name_key && !r.name_key.startsWith("guest-") && r.name_key !== "anonymous") names.add(r.name_key);
  }
  for (const r of db.prepare("SELECT name_key FROM players WHERE last_device_id = ?").all(cleanDev)) {
    if (r.name_key && !r.name_key.startsWith("guest-") && r.name_key !== "anonymous") names.add(r.name_key);
  }
  if (nameKey && !nameKey.startsWith("guest-") && nameKey !== "anonymous") names.add(nameKey);
  if (names.size >= 3) {
    const sample = Array.from(names).slice(0, 5).join(", ");
    raiseSuspiciousFlag({
      flagType: "multi_account_device",
      severity: names.size >= 4 ? "high" : "medium",
      subjectName: displayName || nameKey || cleanDev,
      subjectKey: nameKey,
      ip,
      deviceId: cleanDev,
      summary: `${names.size} distinct identities active on device ${cleanDev}`,
      details: `Accounts/names seen on this device: ${sample}`,
      dedupeKey: `multi_acct:${cleanDev}`,
    });
  }
}

const fastSolveWindows = new Map();
function checkFastSolveAnomaly(nameKey, displayName, elapsedMs) {
  if (!elapsedMs || elapsedMs >= 1500) return;
  const now = Date.now();
  const prev = (fastSolveWindows.get(nameKey) || []).filter((t) => now - t < 5 * 60 * 1000);
  prev.push(now);
  fastSolveWindows.set(nameKey, prev);
  if (prev.length >= 5) {
    const p = db.prepare("SELECT last_ip, last_device_id FROM players WHERE name_key = ?").get(nameKey);
    raiseSuspiciousFlag({
      flagType: "bot_speed_solve",
      severity: prev.length >= 8 ? "high" : "medium",
      subjectName: displayName,
      subjectKey: nameKey,
      ip: p?.last_ip || "",
      deviceId: p?.last_device_id || "",
      summary: `Bot-like solve speed: ${prev.length} solves under 1.5s in 5m by "${displayName}"`,
      details: `Latest answer elapsedMs=${Math.round(elapsedMs)}ms.`,
      dedupeKey: `fast_solve:${nameKey}`,
    });
  }
}

const FEEDBACK_CATEGORIES = ["question-error", "difficulty", "bug", "suggestion"];
const FEEDBACK_MAX_WORDS = 100;
const FEEDBACK_MAX_CHARS = 600;
const REPORT_DETAILS_MAX_WORDS = 80;
const REPORT_DETAILS_MAX_CHARS = 400;

function sanitizeReportText(rawValue, { fieldName = "Message", minChars = 0, maxWords = 100, maxChars = 600 } = {}) {
  if (rawValue !== undefined && rawValue !== null && typeof rawValue !== "string") {
    throw new Error(`${fieldName} must be plain text.`);
  }
  const stripped = String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (minChars > 0 && stripped.length < minChars) {
    throw new Error(`Please enter at least ${minChars} characters describing the issue.`);
  }
  const wordCount = stripped ? stripped.split(/\s+/).filter(Boolean).length : 0;
  if (wordCount > maxWords) {
    throw new Error(`${fieldName} is too long (${wordCount} words). Maximum allowed is ${maxWords} words.`);
  }
  if (stripped.length > maxChars) {
    throw new Error(`${fieldName} exceeds the ${maxChars}-character limit.`);
  }
  return stripped;
}

function submitUserReport({
  reporterName = "Guest",
  reporterIsRegistered = false,
  reporterIp = "",
  reporterDeviceId = "",
  targetName,
  targetIp = "",
  targetDeviceId = "",
  source = "profile",
  reason = "other",
  details = "",
  evidenceSnippet = "",
  chatMessageId = null,
} = {}) {
  if (targetName !== undefined && targetName !== null && typeof targetName !== "string") {
    throw new Error("Invalid target username format.");
  }
  const repNorm = normalizeName(reporterName || "Guest");
  const tgtClean = String(targetName || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 28);
  if (!tgtClean || tgtClean.length < 2) {
    throw new Error("Please select or enter the user to report.");
  }
  const tgtNorm = normalizeName(tgtClean);
  if (tgtNorm.key === repNorm.key) {
    throw new Error("You cannot report yourself.");
  }

  const allowedReasons = ["slurs-harassment", "spam-flood", "ban-evasion", "cheating-bot", "inappropriate-name", "other"];
  if (reason !== undefined && reason !== null && typeof reason !== "string") {
    throw new Error("Invalid report reason.");
  }
  const cleanReason = allowedReasons.includes(reason) ? reason : "other";
  const cleanSource = ["chat", "profile", "leaderboard", "presence", "battle"].includes(source) ? source : "profile";
  const cleanDetails = sanitizeReportText(details || "", {
    fieldName: "Report details",
    minChars: 0,
    maxWords: REPORT_DETAILS_MAX_WORDS,
    maxChars: REPORT_DETAILS_MAX_CHARS,
  });
  let cleanEvidence = sanitizeReportText(evidenceSnippet || "", {
    fieldName: "Evidence snippet",
    minChars: 0,
    maxWords: 80,
    maxChars: 220,
  });

  let resolvedTargetIp = normalizeIp(targetIp);
  let resolvedTargetDev = normalizeDeviceId(targetDeviceId);
  let targetIsReg = isRegisteredUser(tgtNorm.display) ? 1 : 0;

  if (chatMessageId) {
    const cRow = db.prepare("SELECT sender_name, is_registered, ip, device_id, message FROM chat_messages WHERE id = ?").get(Number(chatMessageId));
    if (cRow) {
      if (!resolvedTargetIp && cRow.ip) resolvedTargetIp = normalizeIp(cRow.ip);
      if (!resolvedTargetDev && cRow.device_id) resolvedTargetDev = normalizeDeviceId(cRow.device_id);
      if (cRow.is_registered) targetIsReg = 1;
      if (!cleanEvidence && cRow.message) cleanEvidence = String(cRow.message).slice(0, 220);
    }
  }
  if (!resolvedTargetIp || !resolvedTargetDev) {
    const uRow = db.prepare("SELECT last_ip, last_device_id, signup_ip, signup_device_id FROM users WHERE name_key = ?").get(tgtNorm.key);
    const pRow = db.prepare("SELECT last_ip, last_device_id FROM players WHERE name_key = ?").get(tgtNorm.key);
    if (!resolvedTargetIp) resolvedTargetIp = normalizeIp(uRow?.last_ip || pRow?.last_ip || uRow?.signup_ip || "");
    if (!resolvedTargetDev) resolvedTargetDev = normalizeDeviceId(uRow?.last_device_id || pRow?.last_device_id || uRow?.signup_device_id || "");
  }

  const now = Date.now();
  const cleanRepIp = normalizeIp(reporterIp) || null;
  const cleanRepDev = normalizeDeviceId(reporterDeviceId) || null;
  const info = db
    .prepare(
      `INSERT INTO user_reports (
         reporter_name, reporter_key, reporter_is_registered, reporter_ip, reporter_device_id,
         target_name, target_key, target_is_registered, target_ip, target_device_id,
         source, reason, details, evidence_snippet, chat_message_id, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(
      repNorm.display,
      repNorm.key,
      reporterIsRegistered ? 1 : 0,
      cleanRepIp,
      cleanRepDev,
      tgtNorm.display,
      tgtNorm.key,
      targetIsReg,
      resolvedTargetIp || null,
      resolvedTargetDev || null,
      cleanSource,
      cleanReason,
      cleanDetails || null,
      cleanEvidence || null,
      chatMessageId ? Number(chatMessageId) : null,
      now
    );

  const report = db
    .prepare(
      `SELECT id, reporter_name AS reporterName, reporter_is_registered AS reporterIsRegistered,
              target_name AS targetName, target_key AS targetKey, target_is_registered AS targetIsRegistered,
              target_ip AS targetIp, target_device_id AS targetDeviceId,
              source, reason, details, evidence_snippet AS evidenceSnippet, chat_message_id AS chatMessageId,
              status, created_at AS createdAt
       FROM user_reports WHERE id = ?`
    )
    .get(info.lastInsertRowid);
  report.reporterIsRegistered = Boolean(report.reporterIsRegistered);
  report.targetIsRegistered = Boolean(report.targetIsRegistered);

  recordAuthEvent({
    nameKey: tgtNorm.key,
    displayName: tgtNorm.display,
    eventType: "user_reported",
    ip: resolvedTargetIp || cleanRepIp || "",
    deviceId: resolvedTargetDev || "",
    details: `Reported by ${repNorm.display} (${cleanReason})${cleanDetails ? `: ${cleanDetails.slice(0, 80)}` : ""}`,
  });

  emitAdminAlert({ kind: "user_report", report });

  // Auto-escalate if 2+ distinct reporters report the same user or device within 24h
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const distinctReporters =
    db
      .prepare("SELECT COUNT(DISTINCT COALESCE(NULLIF(reporter_device_id, ''), reporter_key)) AS c FROM user_reports WHERE target_key = ? AND created_at > ?")
      .get(tgtNorm.key, cutoff24h)?.c || 0;
  if (distinctReporters >= 2) {
    raiseSuspiciousFlag({
      flagType: "community_report_spike",
      severity: "high",
      subjectName: tgtNorm.display,
      subjectKey: tgtNorm.key,
      ip: resolvedTargetIp || "",
      deviceId: resolvedTargetDev || "",
      summary: `${distinctReporters} students reported "${tgtNorm.display}" within 24h`,
      details: `Latest reason: ${cleanReason}${cleanEvidence ? ` • Evidence: "${cleanEvidence.slice(0, 120)}"` : ""}`,
      dedupeKey: `report_spike:${resolvedTargetDev || tgtNorm.key}`,
    });
  }

  return report;
}

function adminGetUserReports(limit = 80) {
  return db
    .prepare(
      `SELECT id, reporter_name AS reporterName, reporter_is_registered AS reporterIsRegistered,
              reporter_ip AS reporterIp, reporter_device_id AS reporterDeviceId,
              target_name AS targetName, target_key AS targetKey, target_is_registered AS targetIsRegistered,
              target_ip AS targetIp, target_device_id AS targetDeviceId,
              source, reason, details, evidence_snippet AS evidenceSnippet, chat_message_id AS chatMessageId,
              status, reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_at AS createdAt
       FROM user_reports ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, id DESC LIMIT ?`
    )
    .all(Math.max(1, Math.min(200, Number(limit) || 80)))
    .map((r) => ({
      ...r,
      reporterIsRegistered: Boolean(r.reporterIsRegistered),
      targetIsRegistered: Boolean(r.targetIsRegistered),
    }));
}

function adminUpdateUserReport(id, action, adminMeta = {}) {
  const rowId = Number(id);
  if (!rowId) throw new Error("Invalid user report id.");
  if (action === "delete") {
    db.prepare("DELETE FROM user_reports WHERE id = ?").run(rowId);
    return { ok: true, deleted: rowId };
  }
  const status = ["resolved", "dismissed"].includes(action) ? action : "open";
  db.prepare("UPDATE user_reports SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?").run(
    status,
    adminMeta.admin || "admin",
    Date.now(),
    rowId
  );
  return { ok: true, id: rowId, status };
}

function adminGetSuspiciousFlags(limit = 80) {
  return db
    .prepare(
      `SELECT id, severity, flag_type AS flagType, subject_name AS subjectName, subject_key AS subjectKey,
              ip, device_id AS deviceId, summary, details, hit_count AS hitCount, status,
              reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_at AS createdAt, updated_at AS updatedAt
       FROM suspicious_flags
       ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END,
                CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                updated_at DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(200, Number(limit) || 80)));
}

function adminUpdateSuspiciousFlag(id, action, adminMeta = {}) {
  const rowId = Number(id);
  if (!rowId) throw new Error("Invalid flag id.");
  if (action === "delete") {
    db.prepare("DELETE FROM suspicious_flags WHERE id = ?").run(rowId);
    return { ok: true, deleted: rowId };
  }
  const status = ["reviewed", "dismissed"].includes(action) ? action : "open";
  db.prepare("UPDATE suspicious_flags SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?").run(
    status,
    adminMeta.admin || "admin",
    Date.now(),
    rowId
  );
  return { ok: true, id: rowId, status };
}

function registerUser(username, password, { ip = "", deviceId = "", userAgent = "", acceptedTerms = true } = {}) {
  const cleanIp = normalizeIp(ip) || null;
  const cleanDev = normalizeDeviceId(deviceId) || null;
  const cleanUa = String(userAgent || "").slice(0, 180) || null;
  const ban = isDeviceOrIpBanned({ deviceId: cleanDev || "", ip: cleanIp || "" });
  if (ban.banned) {
    recordAuthEvent({
      nameKey: String(username || "").trim().toLowerCase() || null,
      displayName: String(username || "Guest").trim().slice(0, 28) || "Guest",
      eventType: "register_blocked",
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      userAgent: cleanUa || "",
      details: `${ban.type} ban (${ban.value}): ${ban.reason}`,
    });
    raiseSuspiciousFlag({
      flagType: "ban_evasion",
      severity: "high",
      subjectName: String(username || "Guest").trim().slice(0, 28) || "Guest",
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      summary: `Banned ${ban.type} tried registering account "${String(username || "").slice(0, 24)}"`,
      details: `${ban.type} ban (${ban.value}): ${ban.reason}`,
      dedupeKey: `ban_evasion:${cleanDev || cleanIp || "unk"}`,
    });
    const err = new Error(`Access blocked: this ${ban.type === "device" ? "device" : "network"} has been banned by an administrator (${ban.reason}).`);
    err.statusCode = 403;
    throw err;
  }
  const clean = String(username || "").trim();
  if (clean.length < 2 || clean.length > 24 || !/^[a-zA-Z0-9_.\- ]+$/.test(clean)) {
    throw new Error("Username must be 2–24 characters (letters, numbers, _, -, .).");
  }
  const cleanCheck = checkCleanText(clean, { kind: "username" });
  if (!cleanCheck.ok) {
    recordAuthEvent({
      nameKey: clean.toLowerCase(),
      displayName: clean,
      eventType: "username_blocked",
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      userAgent: cleanUa || "",
      details: cleanCheck.reason,
    });
    raiseSuspiciousFlag({
      flagType: "slur_abuse",
      severity: "medium",
      subjectName: clean,
      subjectKey: clean.toLowerCase(),
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      summary: `Blocked abusive/slur username attempt: "${clean}"`,
      details: cleanCheck.reason,
      dedupeKey: `slur:${cleanDev || cleanIp || clean.toLowerCase()}`,
    });
    maybeAutoBanSlurOffender({ deviceId: cleanDev || "", ip: cleanIp || "", displayName: clean });
    throw new Error(cleanCheck.reason);
  }
  if (!acceptedTerms) {
    throw new Error("You must accept the Terms & Conditions to create an account.");
  }
  const pwStr = String(password || "");
  if (pwStr.length < 6 || pwStr.length > 128) {
    throw new Error("Password must be 6–128 characters.");
  }
  const { key, display } = normalizeName(clean);
  const existing = db.prepare("SELECT 1 FROM users WHERE name_key = ?").get(key);
  if (existing) {
    throw new Error("Username already exists. Please sign in instead.");
  }
  const now = Date.now();
  const pwHash = hashPassword(password);
  db.prepare(
    `INSERT INTO users (name_key, display_name, password_hash, elo, wins, losses, draws, mastered_json, labs_json, signup_ip, last_ip, signup_device_id, last_device_id, user_agent, last_login_at, is_banned, accepted_terms_at, is_chat_muted, created_at)
     VALUES (?, ?, ?, 1000, 0, 0, 0, '{}', '{}', ?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`
  ).run(key, display, pwHash, cleanIp, cleanIp, cleanDev, cleanDev, cleanUa, now, acceptedTerms ? now : null, now);

  const pExisting = db.prepare("SELECT 1 FROM players WHERE name_key = ?").get(key);
  if (!pExisting) {
    db.prepare(
      `INSERT INTO players (
        name_key, display_name, total_score, questions_solved, questions_attempted,
        current_streak, best_streak, sets_completed, avg_time_ms, unit_scores_json, last_ip, last_device_id, user_agent, last_active_at
      ) VALUES (?, ?, 0, 0, 0, 0, 0, 0, 0, '{}', ?, ?, ?, ?)`
    ).run(key, display, cleanIp, cleanDev, cleanUa, now);
  } else {
    updatePlayerTelemetry(display, { ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "" });
  }
  recordAuthEvent({ nameKey: key, displayName: display, eventType: "register", ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "", details: "Account created" });
  checkDeviceIdentityAnomaly({ deviceId: cleanDev || "", nameKey: key, displayName: display, ip: cleanIp || "" });
  return getPlayer(display);
}

function loginUser(username, password, { ip = "", deviceId = "", userAgent = "" } = {}) {
  const { key, display } = normalizeName(username);
  const cleanIp = normalizeIp(ip) || null;
  const cleanDev = normalizeDeviceId(deviceId) || null;
  const cleanUa = String(userAgent || "").slice(0, 180) || null;
  const ban = isDeviceOrIpBanned({ deviceId: cleanDev || "", ip: cleanIp || "" });
  if (ban.banned) {
    recordAuthEvent({
      nameKey: key,
      displayName: display,
      eventType: "login_blocked",
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      userAgent: cleanUa || "",
      details: `${ban.type} ban (${ban.value}): ${ban.reason}`,
    });
    raiseSuspiciousFlag({
      flagType: "ban_evasion",
      severity: "high",
      subjectName: display,
      subjectKey: key,
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      summary: `Banned ${ban.type} tried signing in as "${display}"`,
      details: `${ban.type} ban (${ban.value}): ${ban.reason}`,
      dedupeKey: `ban_evasion:${cleanDev || cleanIp || "unk"}`,
    });
    const err = new Error(`Access blocked: this ${ban.type === "device" ? "device" : "network"} has been banned by an administrator (${ban.reason}).`);
    err.statusCode = 403;
    throw err;
  }
  const userRow = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    recordAuthEvent({ nameKey: key, displayName: display, eventType: "login_failed", ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "", details: "Wrong credentials" });
    const cutoff15m = Date.now() - 15 * 60 * 1000;
    const failCount =
      db
        .prepare("SELECT COUNT(*) AS c FROM auth_logs WHERE event_type = 'login_failed' AND created_at > ? AND (name_key = ? OR ip = ?)")
        .get(cutoff15m, key, cleanIp || "__none__")?.c || 0;
    if (failCount >= 4) {
      raiseSuspiciousFlag({
        flagType: "brute_force_login",
        severity: "high",
        subjectName: display,
        subjectKey: key,
        ip: cleanIp || "",
        deviceId: cleanDev || "",
        summary: `${failCount} failed login attempts in 15m targeting "${display}"`,
        details: `Origin IP: ${cleanIp || "unknown"}, Device: ${cleanDev || "unknown"}`,
        dedupeKey: `bruteforce:${cleanDev || cleanIp || key}`,
      });
    }
    throw new Error("Invalid username or password.");
  }
  if (userRow.is_banned) {
    recordAuthEvent({ nameKey: key, displayName: userRow.display_name, eventType: "login_blocked", ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "", details: "Banned account" });
    raiseSuspiciousFlag({
      flagType: "ban_evasion",
      severity: "high",
      subjectName: userRow.display_name,
      subjectKey: key,
      ip: cleanIp || "",
      deviceId: cleanDev || "",
      summary: `Suspended user "${userRow.display_name}" attempted login`,
      details: `Device: ${cleanDev || "unknown"} • IP: ${cleanIp || "unknown"}`,
      dedupeKey: `suspended_login:${key}`,
    });
    throw new Error("This account has been suspended by an administrator.");
  }
  const now = Date.now();
  db.prepare(
    `UPDATE users
     SET last_login_at = ?,
         last_ip = COALESCE(?, last_ip),
         last_device_id = COALESCE(?, last_device_id),
         user_agent = COALESCE(?, user_agent)
     WHERE name_key = ?`
  ).run(now, cleanIp, cleanDev, cleanUa, key);
  updatePlayerTelemetry(userRow.display_name, { ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "" });
  recordAuthEvent({ nameKey: key, displayName: userRow.display_name, eventType: "login", ip: cleanIp || "", deviceId: cleanDev || "", userAgent: cleanUa || "", details: "Signed in" });
  checkDeviceIdentityAnomaly({ deviceId: cleanDev || "", nameKey: key, displayName: userRow.display_name, ip: cleanIp || "" });
  return getPlayer(userRow.display_name);
}

function syncUserProgress(username, { masteredTopics, completedLabs }) {
  const { key } = normalizeName(username);
  const userRow = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!userRow) return null;
  if (masteredTopics && typeof masteredTopics === "object") {
    db.prepare("UPDATE users SET mastered_json = ? WHERE name_key = ?").run(
      JSON.stringify(masteredTopics),
      key
    );
  }
  if (completedLabs && typeof completedLabs === "object") {
    db.prepare("UPDATE users SET labs_json = ? WHERE name_key = ?").run(
      JSON.stringify(completedLabs),
      key
    );
  }
  return getPlayer(userRow.display_name);
}

function recordAnswer({ playerName, points, isCorrect, unitId, elapsedMs = 0, summary, eventType = null, isPublic = 1 }) {
  const { key, display } = normalizeName(playerName);
  const now = Date.now();
  const existing = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);

  if (!existing) {
    const unitScores = unitId ? { [unitId]: { solved: isCorrect ? 1 : 0, attempted: 1, points: Math.max(0, points) } } : {};
    const streak = isCorrect ? 1 : 0;
    db.prepare(
      `INSERT INTO players (
        name_key, display_name, total_score, questions_solved, questions_attempted,
        current_streak, best_streak, sets_completed, avg_time_ms, unit_scores_json, last_active_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(
      key,
      display,
      Math.max(0, points),
      isCorrect ? 1 : 0,
      1,
      streak,
      streak,
      Math.max(0, Math.round(elapsedMs)),
      JSON.stringify(unitScores),
      now
    );
  } else {
    let unitScores = {};
    try {
      unitScores = JSON.parse(existing.unit_scores_json || "{}");
    } catch {
      unitScores = {};
    }
    if (unitId) {
      const u = unitScores[unitId] || { solved: 0, attempted: 0, points: 0 };
      u.attempted += 1;
      if (isCorrect) u.solved += 1;
      u.points += Math.max(0, points);
      unitScores[unitId] = u;
    }
    const newAttempted = existing.questions_attempted + 1;
    const newSolved = existing.questions_solved + (isCorrect ? 1 : 0);
    const newStreak = isCorrect ? existing.current_streak + 1 : 0;
    const newBest = Math.max(existing.best_streak, newStreak);
    const newAvgTime =
      elapsedMs > 0
        ? Math.round((existing.avg_time_ms * existing.questions_attempted + elapsedMs) / newAttempted)
        : existing.avg_time_ms;

    db.prepare(
      `UPDATE players SET
        display_name = ?,
        total_score = total_score + ?,
        questions_solved = ?,
        questions_attempted = ?,
        current_streak = ?,
        best_streak = ?,
        avg_time_ms = ?,
        unit_scores_json = ?,
        last_active_at = ?
      WHERE name_key = ?`
    ).run(
      display,
      Math.max(0, points),
      newSolved,
      newAttempted,
      newStreak,
      newBest,
      newAvgTime,
      JSON.stringify(unitScores),
      now,
      key
    );
  }

  const eventSummary =
    summary ||
    (isCorrect
      ? `answered a ${unitId || "CSE306"} question (+${points} pts)`
      : `attempted a ${unitId || "CSE306"} question`);

  const evType = eventType || (isCorrect ? "answer_correct" : "answer_wrong");
  const evInfo = db
    .prepare(
      `INSERT INTO score_events (player_name, event_type, points, unit_id, summary, is_public, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(display, evType, Math.max(0, points), unitId || null, eventSummary, isPublic ? 1 : 0, now);

  if (isCorrect) checkFastSolveAnomaly(key, display, elapsedMs);

  return {
    player: getPlayer(display),
    event: {
      id: Number(evInfo.lastInsertRowid),
      playerName: display,
      eventType: evType,
      points: Math.max(0, points),
      unitId: unitId || null,
      summary: eventSummary,
      isPublic: Boolean(isPublic),
      createdAt: now,
    },
  };
}

function recordSetCompletion({ setId, seed, playerName, bonusPoints, score, maxScore, correctCount, totalCount, elapsedMs, isPublic = 1 }) {
  const { key, display } = normalizeName(playerName);
  const now = Date.now();
  const existing = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);
  if (!existing) {
    db.prepare(
      `INSERT INTO players (
        name_key, display_name, total_score, questions_solved, questions_attempted,
        current_streak, best_streak, sets_completed, avg_time_ms, unit_scores_json, last_active_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, '{}', ?)`
    ).run(
      key,
      display,
      Math.max(0, bonusPoints + score),
      correctCount,
      totalCount,
      correctCount,
      correctCount,
      totalCount > 0 ? Math.round(elapsedMs / totalCount) : 0,
      now
    );
  } else {
    db.prepare(
      `UPDATE players SET
        display_name = ?,
        total_score = total_score + ?,
        sets_completed = sets_completed + 1,
        last_active_at = ?
      WHERE name_key = ?`
    ).run(display, Math.max(0, bonusPoints), now, key);
  }

  db.prepare(
    `INSERT INTO attempts (set_id, seed, player_name, score, max_score, correct_count, total_count, elapsed_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(setId, seed, display, score, maxScore, correctCount, totalCount, Math.round(elapsedMs), now);

  const pct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const summary = `completed Practice Set ${seed} — ${correctCount}/${totalCount} (${pct}%, ${score + Math.max(0, bonusPoints)} pts)`;
  const evInfo = db
    .prepare(
      `INSERT INTO score_events (player_name, event_type, points, unit_id, summary, is_public, created_at)
       VALUES (?, 'set_completed', ?, NULL, ?, ?, ?)`
    )
    .run(display, Math.max(0, bonusPoints), summary, isPublic ? 1 : 0, now);

  return {
    player: getPlayer(display),
    event: {
      id: Number(evInfo.lastInsertRowid),
      playerName: display,
      eventType: "set_completed",
      points: Math.max(0, bonusPoints),
      unitId: null,
      summary,
      isPublic: Boolean(isPublic),
      createdAt: now,
    },
  };
}

function getLeaderboard(limit = 50) {
  const rows = db
    .prepare(
      `SELECT p.*, u.elo AS u_elo, u.wins AS u_wins, u.losses AS u_losses, u.draws AS u_draws,
              u.display_name AS u_display, u.mastered_json AS u_mastered, u.labs_json AS u_labs,
              u.avatar_url AS u_avatar, u.bio AS u_bio, u.section AS u_section,
              u.show_scores_public AS u_show_scores, u.show_activity_public AS u_show_activity,
              u.allow_friend_requests AS u_allow_friends, u.created_at AS u_created
       FROM players p
       LEFT JOIN users u ON p.name_key = u.name_key
       WHERE COALESCE(u.is_banned, 0) = 0
       ORDER BY COALESCE(u.show_scores_public, 1) DESC, COALESCE(u.elo, 1000) DESC, p.total_score DESC, p.best_streak DESC
       LIMIT ?`
    )
    .all(limit);
  return rows.map((row, idx) => {
    const userRow = row.u_display
      ? {
          display_name: row.u_display,
          elo: row.u_elo,
          wins: row.u_wins,
          losses: row.u_losses,
          draws: row.u_draws,
          mastered_json: row.u_mastered,
          labs_json: row.u_labs,
          avatar_url: row.u_avatar,
          bio: row.u_bio,
          section: row.u_section,
          show_scores_public: row.u_show_scores,
          show_activity_public: row.u_show_activity,
          allow_friend_requests: row.u_allow_friends,
          created_at: row.u_created,
        }
      : null;
    const formatted = formatPlayerRow(row, userRow);
    const hideScores = userRow && userRow.show_scores_public === 0;
    if (hideScores) {
      return {
        rank: idx + 1,
        name: formatted.name,
        isRegistered: formatted.isRegistered,
        avatarUrl: formatted.avatarUrl,
        section: formatted.section,
        showScoresPublic: false,
        scoresHidden: true,
        elo: null,
        tier: { level: 0, name: "Private", badge: "🔒" },
        wins: null,
        losses: null,
        draws: null,
        totalScore: null,
        questionsSolved: null,
        questionsAttempted: null,
        accuracy: null,
        currentStreak: null,
        bestStreak: null,
        setsCompleted: null,
        unitScores: {},
      };
    }
    return {
      rank: idx + 1,
      ...formatted,
      scoresHidden: false,
    };
  });
}

function getRecentEvents(limit = 30) {
  const rows = db
    .prepare(
      `SELECT se.id, se.player_name, se.event_type, se.points, se.unit_id, se.summary, se.created_at
       FROM score_events se
       LEFT JOIN users u ON LOWER(se.player_name) = u.name_key
       WHERE COALESCE(se.is_public, 1) = 1
         AND se.event_type IN ('set_completed', 'battle_finished', 'lab_completed')
         AND COALESCE(u.is_banned, 0) = 0
         AND COALESCE(u.show_in_live_feed, 1) = 1
         AND COALESCE(u.show_scores_public, 1) = 1
       ORDER BY se.created_at DESC, se.id DESC
       LIMIT ?`
    )
    .all(limit);
  return rows.map((r) => ({
    id: r.id,
    playerName: r.player_name,
    eventType: r.event_type,
    points: r.points,
    unitId: r.unit_id,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}

function getRecentAttemptsForSeed(seed, limit = 15) {
  const rows = db
    .prepare(
      `SELECT player_name, score, max_score, correct_count, total_count, elapsed_ms, created_at
       FROM attempts WHERE seed = ?
       ORDER BY score DESC, elapsed_ms ASC
       LIMIT ?`
    )
    .all(seed, limit);
  return rows.map((r, i) => ({
    rank: i + 1,
    playerName: r.player_name,
    score: r.score,
    maxScore: r.max_score,
    correctCount: r.correct_count,
    totalCount: r.total_count,
    elapsedMs: r.elapsed_ms,
    createdAt: r.created_at,
  }));
}

function saveGeneratedSet({ setId, seed, params, questions }) {
  db.prepare(
    `INSERT OR REPLACE INTO generated_sets (set_id, seed, params_json, questions_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(setId, seed, JSON.stringify(params), JSON.stringify(questions), Date.now());
}

function getGeneratedSet(idOrSeed) {
  const row = db
    .prepare("SELECT * FROM generated_sets WHERE set_id = ? OR seed = ? ORDER BY created_at DESC LIMIT 1")
    .get(idOrSeed, idOrSeed);
  if (!row) return null;
  return {
    setId: row.set_id,
    seed: row.seed,
    params: JSON.parse(row.params_json),
    questions: JSON.parse(row.questions_json),
    createdAt: row.created_at,
  };
}

function getGlobalStats() {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS totalPlayers,
        COALESCE(SUM(questions_solved), 0) AS totalSolved,
        COALESCE(SUM(questions_attempted), 0) AS totalAttempted,
        COALESCE(SUM(sets_completed), 0) AS totalSetsCompleted
       FROM players`
    )
    .get();
  const registered = db.prepare("SELECT COUNT(*) AS c FROM users").get();
  const activeBattles = db
    .prepare("SELECT COUNT(*) AS c FROM battles WHERE status IN ('waiting', 'active')")
    .get();
  return {
    ...totals,
    registeredUsers: registered?.c || 0,
    activeBattles: activeBattles?.c || 0,
  };
}

function claimOnce(scopeKey, playerName) {
  const { key } = normalizeName(playerName);
  const res = db
    .prepare("INSERT OR IGNORE INTO scored_claims (scope_key, name_key, created_at) VALUES (?, ?, ?)")
    .run(String(scopeKey).slice(0, 120), key, Date.now());
  return res.changes > 0;
}

function submitFeedback({ playerName, category, questionId, questionTopic, questionPrompt, message }) {
  const { display } = normalizeName(typeof playerName === "string" ? playerName : "Anonymous");
  if (category !== undefined && category !== null && (typeof category !== "string" || !FEEDBACK_CATEGORIES.includes(category))) {
    throw new Error("Invalid feedback category.");
  }
  const cleanCat = category && FEEDBACK_CATEGORIES.includes(category) ? category : "suggestion";
  const cleanMsg = sanitizeReportText(message, {
    fieldName: "Feedback message",
    minChars: 5,
    maxWords: FEEDBACK_MAX_WORDS,
    maxChars: FEEDBACK_MAX_CHARS,
  });

  let cleanQuestionId = null;
  if (questionId !== undefined && questionId !== null && questionId !== "") {
    if (typeof questionId !== "string" || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(questionId)) {
      throw new Error("Invalid question identifier.");
    }
    cleanQuestionId = questionId;
  }
  const cleanQuestionTopic = questionTopic
    ? sanitizeReportText(String(questionTopic).slice(0, 120), { fieldName: "Question topic", minChars: 0, maxWords: 30, maxChars: 120 })
    : null;
  const cleanQuestionPrompt = questionPrompt
    ? sanitizeReportText(String(questionPrompt).slice(0, 240), { fieldName: "Question prompt", minChars: 0, maxWords: 60, maxChars: 240 })
    : null;

  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO feedback_reports (
        player_name, category, question_id, question_topic, question_prompt, message, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(display, cleanCat, cleanQuestionId, cleanQuestionTopic, cleanQuestionPrompt, cleanMsg, now);
  return {
    id: Number(info.lastInsertRowid),
    category: cleanCat,
    status: "open",
    createdAt: now,
  };
}

function getRecentFeedback(limit = 20) {
  return db
    .prepare(
      `SELECT id, player_name AS playerName, category, question_id AS questionId, question_topic AS questionTopic, message, status, created_at AS createdAt
       FROM feedback_reports
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(50, Number(limit) || 20)));
}

function updatePeakOnline(count) {
  const n = Number(count) || 0;
  const cur = db.prepare("SELECT metric_value, updated_at FROM app_metrics WHERE metric_key = 'peak_online'").get();
  if (!cur || n > cur.metric_value) {
    db.prepare(
      `INSERT INTO app_metrics (metric_key, metric_value, meta_json, updated_at)
       VALUES ('peak_online', ?, ?, ?)
       ON CONFLICT(metric_key) DO UPDATE SET metric_value = excluded.metric_value, meta_json = excluded.meta_json, updated_at = excluded.updated_at`
    ).run(n, JSON.stringify({ recordedAt: Date.now() }), Date.now());
  }
}

function adminSearchUsers({ q = "", filter = "all", limit = 150 } = {}) {
  const rows = db
    .prepare(
      `SELECT p.name_key, COALESCE(u.display_name, p.display_name) AS display_name,
              p.total_score, p.questions_solved, p.questions_attempted, p.current_streak, p.best_streak,
              p.sets_completed, p.avg_time_ms, p.unit_scores_json, p.last_active_at, p.last_ip AS p_ip, p.last_device_id AS p_dev, p.user_agent AS p_ua,
              u.elo, u.wins, u.losses, u.draws, u.signup_ip, u.last_ip AS u_ip, u.signup_device_id, u.last_device_id AS u_dev, u.user_agent AS u_ua,
              u.last_login_at, u.created_at AS u_created, u.is_banned, u.accepted_terms_at, u.is_chat_muted, u.password_hash
       FROM players p
       LEFT JOIN users u ON p.name_key = u.name_key
       UNION
       SELECT u.name_key, u.display_name AS display_name,
              0 AS total_score, 0 AS questions_solved, 0 AS questions_attempted, 0 AS current_streak, 0 AS best_streak,
              0 AS sets_completed, 0 AS avg_time_ms, '{}' AS unit_scores_json, u.created_at AS last_active_at, u.last_ip AS p_ip, u.last_device_id AS p_dev, u.user_agent AS p_ua,
              u.elo, u.wins, u.losses, u.draws, u.signup_ip, u.last_ip AS u_ip, u.signup_device_id, u.last_device_id AS u_dev, u.user_agent AS u_ua,
              u.last_login_at, u.created_at AS u_created, u.is_banned, u.accepted_terms_at, u.is_chat_muted, u.password_hash
       FROM users u
       WHERE u.name_key NOT IN (SELECT name_key FROM players)`
    )
    .all();

  const bannedDeviceSet = new Set(db.prepare("SELECT device_id FROM banned_devices").all().map((r) => r.device_id));
  const bannedIpSet = new Set(db.prepare("SELECT ip FROM banned_ips").all().map((r) => r.ip));

  // Bulk per-user telemetry aggregates for grouped admin overview (single pass, no N+1 queries)
  const ipCountMap = new Map();
  for (const row of db.prepare("SELECT COALESCE(NULLIF(name_key, ''), LOWER(display_name)) AS k, COUNT(DISTINCT NULLIF(ip, '')) AS c FROM auth_logs GROUP BY k").all()) {
    ipCountMap.set(row.k, Number(row.c || 0));
  }
  const chatCountMap = new Map();
  for (const row of db.prepare("SELECT sender_key AS k, COUNT(*) AS c FROM chat_messages GROUP BY sender_key").all()) {
    chatCountMap.set(row.k, Number(row.c || 0));
  }
  const flagCountMap = new Map();
  for (const row of db.prepare("SELECT subject_key AS k, COUNT(*) AS c FROM suspicious_flags WHERE status = 'open' AND subject_key IS NOT NULL GROUP BY subject_key").all()) {
    flagCountMap.set(row.k, Number(row.c || 0));
  }
  const repCountMap = new Map();
  for (const row of db.prepare("SELECT target_key AS k, COUNT(*) AS c FROM user_reports WHERE status = 'open' GROUP BY target_key").all()) {
    repCountMap.set(row.k, Number(row.c || 0));
  }

  const term = String(q || "").trim().toLowerCase();
  const mapped = rows
    .map((r) => {
      const solved = r.questions_solved || 0;
      const attempted = r.questions_attempted || 0;
      const isRegistered = Boolean(r.password_hash);
      const lastIp = r.u_ip || r.p_ip || r.signup_ip || "—";
      const lastDeviceId = r.u_dev || r.p_dev || r.signup_device_id || "—";
      const elo = r.elo ?? 1000;
      const logIpCount = ipCountMap.get(r.name_key) || 0;
      const knownIpCount = Math.max(logIpCount, lastIp !== "—" ? 1 : 0);
      return {
        nameKey: r.name_key,
        name: r.display_name,
        isRegistered,
        passwordSet: isRegistered,
        elo,
        tier: computeTier(elo),
        totalScore: r.total_score || 0,
        questionsSolved: solved,
        questionsAttempted: attempted,
        accuracy: attempted > 0 ? Math.round((solved / attempted) * 100) : 0,
        currentStreak: r.current_streak || 0,
        bestStreak: r.best_streak || 0,
        setsCompleted: r.sets_completed || 0,
        wins: r.wins || 0,
        losses: r.losses || 0,
        draws: r.draws || 0,
        signupIp: r.signup_ip || "—",
        lastIp,
        signupDeviceId: r.signup_device_id || "—",
        lastDeviceId,
        distinctIpCount: knownIpCount,
        chatCount: chatCountMap.get(r.name_key) || 0,
        openFlagsCount: flagCountMap.get(r.name_key) || 0,
        openReportsCount: repCountMap.get(r.name_key) || 0,
        isDeviceBanned: lastDeviceId !== "—" && bannedDeviceSet.has(lastDeviceId),
        isIpBanned: lastIp !== "—" && bannedIpSet.has(lastIp),
        userAgent: r.u_ua || r.p_ua || "—",
        createdAt: r.u_created || r.last_active_at || null,
        lastLoginAt: r.last_login_at || null,
        lastActiveAt: r.last_active_at || r.u_created || null,
        isBanned: Boolean(r.is_banned),
        isChatMuted: Boolean(r.is_chat_muted),
        acceptedTermsAt: r.accepted_terms_at || null,
      };
    })
    .filter((u) => {
      if (filter === "registered" && !u.isRegistered) return false;
      if (filter === "guests" && u.isRegistered) return false;
      if (filter === "multi_ip" && (u.distinctIpCount || 0) <= 1) return false;
      if (filter === "flagged" && !(u.openFlagsCount > 0 || u.openReportsCount > 0)) return false;
      if (filter === "banned" && !u.isBanned && !u.isDeviceBanned && !u.isIpBanned) return false;
      if (!term) return true;
      return (
        u.name.toLowerCase().includes(term) ||
        u.nameKey.includes(term) ||
        u.signupIp.toLowerCase().includes(term) ||
        u.lastIp.toLowerCase().includes(term) ||
        u.lastDeviceId.toLowerCase().includes(term) ||
        u.signupDeviceId.toLowerCase().includes(term)
      );
    })
    .sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0));

  return mapped.slice(0, Math.max(1, Math.min(300, Number(limit) || 150)));
}

function adminGetUserDossier(nameKey) {
  const { key } = normalizeName(nameKey);
  const p = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);
  const u = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  const authFallback = !p && !u
    ? db.prepare("SELECT display_name, event_type FROM auth_logs WHERE name_key = ? OR LOWER(display_name) = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(key, key)
    : null;
  if (!p && !u && (!authFallback || authFallback.event_type === "user_deleted")) return null;

  const summary = adminSearchUsers({ q: key, limit: 25 }).find((x) => x.nameKey === key) || {
    nameKey: key,
    name: authFallback?.display_name || key,
    isRegistered: false,
    passwordSet: false,
    elo: 1000,
    tier: computeTier(1000),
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
    signupIp: "—",
    lastIp: "—",
    signupDeviceId: "—",
    lastDeviceId: "—",
    userAgent: "—",
    createdAt: null,
    lastLoginAt: null,
    lastActiveAt: null,
    isBanned: false,
    isChatMuted: false,
    isDeviceBanned: false,
    isIpBanned: false,
  };
  const displayName = u?.display_name || p?.display_name || summary.name || key;
  let unitScores = {};
  let masteredTopics = {};
  let completedLabs = {};
  try { unitScores = JSON.parse(p?.unit_scores_json || "{}"); } catch {}
  try { masteredTopics = JSON.parse(u?.mastered_json || "{}"); } catch {}
  try { completedLabs = JSON.parse(u?.labs_json || "{}"); } catch {}

  const events = db
    .prepare("SELECT id, event_type AS eventType, points, unit_id AS unitId, summary, created_at AS createdAt FROM score_events WHERE LOWER(player_name) = ? ORDER BY created_at DESC, id DESC LIMIT 100")
    .all(key);
  const attempts = db
    .prepare("SELECT id, seed, score, max_score AS maxScore, correct_count AS correctCount, total_count AS totalCount, elapsed_ms AS elapsedMs, created_at AS createdAt FROM attempts WHERE LOWER(player_name) = ? ORDER BY created_at DESC LIMIT 50")
    .all(key);
  const authLogs = db
    .prepare("SELECT id, event_type AS eventType, ip, device_id AS deviceId, user_agent AS userAgent, details, created_at AS createdAt FROM auth_logs WHERE name_key = ? OR LOWER(display_name) = ? ORDER BY created_at DESC, id DESC LIMIT 150")
    .all(key, key);
  const battles = db
    .prepare(
      `SELECT bp.room_code AS roomCode, b.status, bp.score, bp.correct_count AS correctCount, bp.answered_count AS answeredCount, bp.elo_before AS eloBefore, bp.elo_after AS eloAfter, b.created_at AS createdAt
       FROM battle_participants bp
       JOIN battles b ON b.room_code = bp.room_code
       WHERE bp.name_key = ?
       ORDER BY b.created_at DESC LIMIT 30`
    )
    .all(key);
  const chatMessages = db
    .prepare(
      `SELECT id, room, message, ip, device_id AS deviceId, is_deleted AS isDeleted, deleted_by AS deletedBy, created_at AS createdAt
       FROM chat_messages
       WHERE sender_key = ?
       ORDER BY created_at DESC, id DESC LIMIT 100`
    )
    .all(key)
    .map((m) => ({ ...m, isDeleted: Boolean(m.isDeleted) }));
  const reportsAgainst = db
    .prepare(
      `SELECT id, reporter_name AS reporterName, reason, source, details, evidence_snippet AS evidenceSnippet, target_ip AS targetIp, target_device_id AS targetDeviceId, status, created_at AS createdAt
       FROM user_reports
       WHERE target_key = ?
       ORDER BY created_at DESC LIMIT 40`
    )
    .all(key);
  const reportsSubmitted = db
    .prepare(
      `SELECT id, target_name AS targetName, reason, source, status, created_at AS createdAt
       FROM user_reports
       WHERE reporter_key = ?
       ORDER BY created_at DESC LIMIT 30`
    )
    .all(key);
  const feedbackReports = db
    .prepare(
      `SELECT id, category, question_topic AS questionTopic, message, status, created_at AS createdAt
       FROM feedback_reports
       WHERE LOWER(player_name) = ?
       ORDER BY created_at DESC LIMIT 30`
    )
    .all(key);

  // Build IP & Device Fingerprint maps + detect IP changes & linked aliases
  const ipMap = new Map();
  const addIpHit = (ipVal, ts, source) => {
    const clean = normalizeIp(ipVal);
    if (!clean || clean === "unknown" || clean === "—") return;
    const cur = ipMap.get(clean) || { ip: clean, firstSeen: ts || null, lastSeen: ts || null, hits: 0, sources: new Set() };
    cur.hits += 1;
    if (ts) {
      cur.firstSeen = cur.firstSeen ? Math.min(cur.firstSeen, ts) : ts;
      cur.lastSeen = cur.lastSeen ? Math.max(cur.lastSeen, ts) : ts;
    }
    if (source) cur.sources.add(source);
    ipMap.set(clean, cur);
  };

  const devMap = new Map();
  const addDevHit = (devVal, ts, uaVal) => {
    const clean = normalizeDeviceId(devVal);
    if (!clean || clean === "—") return;
    const cur = devMap.get(clean) || { deviceId: clean, firstSeen: ts || null, lastSeen: ts || null, hits: 0, userAgents: new Set() };
    cur.hits += 1;
    if (ts) {
      cur.firstSeen = cur.firstSeen ? Math.min(cur.firstSeen, ts) : ts;
      cur.lastSeen = cur.lastSeen ? Math.max(cur.lastSeen, ts) : ts;
    }
    if (uaVal && uaVal !== "—") cur.userAgents.add(String(uaVal).slice(0, 120));
    devMap.set(clean, cur);
  };

  if (u?.signup_ip) addIpHit(u.signup_ip, u.created_at, "signup");
  if (u?.last_ip) addIpHit(u.last_ip, u.last_login_at || u.created_at, "account");
  if (p?.last_ip) addIpHit(p.last_ip, p.last_active_at, "practice");
  if (u?.signup_device_id) addDevHit(u.signup_device_id, u.created_at, u.user_agent);
  if (u?.last_device_id) addDevHit(u.last_device_id, u.last_login_at || u.created_at, u.user_agent);
  if (p?.last_device_id) addDevHit(p.last_device_id, p.last_active_at, p.user_agent);

  for (const l of authLogs) {
    addIpHit(l.ip, l.createdAt, l.eventType);
    addDevHit(l.deviceId, l.createdAt, l.userAgent);
  }
  for (const m of chatMessages) {
    addIpHit(m.ip, m.createdAt, "chat");
    addDevHit(m.deviceId, m.createdAt, null);
  }
  for (const r of reportsAgainst) {
    addIpHit(r.targetIp, r.createdAt, "report");
    addDevHit(r.targetDeviceId, r.createdAt, null);
  }

  const deviceIdsList = [...devMap.keys()];
  const suspiciousFlags = deviceIdsList.length
    ? db
        .prepare(
          `SELECT id, severity, flag_type AS flagType, subject_name AS subjectName, ip, device_id AS deviceId, summary, details, hit_count AS hitCount, status, created_at AS createdAt, updated_at AS updatedAt
           FROM suspicious_flags
           WHERE subject_key = ? OR device_id IN (${deviceIdsList.map(() => "?").join(",")})
           ORDER BY updated_at DESC LIMIT 50`
        )
        .all(key, ...deviceIdsList)
    : db
        .prepare(
          `SELECT id, severity, flag_type AS flagType, subject_name AS subjectName, ip, device_id AS deviceId, summary, details, hit_count AS hitCount, status, created_at AS createdAt, updated_at AS updatedAt
           FROM suspicious_flags WHERE subject_key = ? ORDER BY updated_at DESC LIMIT 50`
        )
        .all(key);

  for (const f of suspiciousFlags) {
    addIpHit(f.ip, f.updatedAt, f.flagType);
    addDevHit(f.deviceId, f.updatedAt, null);
  }

  const ipHistory = [...ipMap.values()]
    .map((x) => ({ ip: x.ip, firstSeen: x.firstSeen, lastSeen: x.lastSeen, hits: x.hits, sources: [...x.sources] }))
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  const deviceHistory = [...devMap.values()]
    .map((x) => ({ deviceId: x.deviceId, firstSeen: x.firstSeen, lastSeen: x.lastSeen, hits: x.hits, userAgents: [...x.userAgents] }))
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

  // Chronological IP transition detection across auth logs & chat messages
  const ipObservations = [
    ...authLogs.map((l) => ({ ip: normalizeIp(l.ip), at: l.createdAt, source: l.eventType, deviceId: l.deviceId || "" })),
    ...chatMessages.map((m) => ({ ip: normalizeIp(m.ip), at: m.createdAt, source: `chat:${m.room}`, deviceId: m.deviceId || "" })),
  ]
    .filter((o) => o.ip && o.ip !== "unknown" && o.at)
    .sort((a, b) => a.at - b.at);

  const ipChanges = [];
  let prevObsIp = null;
  for (const obs of ipObservations) {
    if (prevObsIp && obs.ip !== prevObsIp) {
      ipChanges.push({
        fromIp: prevObsIp,
        toIp: obs.ip,
        at: obs.at,
        source: obs.source,
        deviceId: obs.deviceId || null,
      });
    }
    prevObsIp = obs.ip;
  }
  ipChanges.reverse();

  // Linked accounts/aliases sharing any of this user's device fingerprint IDs
  const linkedMap = new Map();
  if (deviceIdsList.length) {
    const placeholders = deviceIdsList.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT name_key AS nameKey, display_name AS name, COALESCE(last_device_id, signup_device_id) AS deviceId, COALESCE(last_login_at, created_at) AS lastSeen FROM users WHERE (last_device_id IN (${placeholders}) OR signup_device_id IN (${placeholders})) AND name_key != ?`)
      .all(...deviceIdsList, ...deviceIdsList, key)) {
      linkedMap.set(r.nameKey, { nameKey: r.nameKey, name: r.name, isRegistered: true, deviceId: r.deviceId, lastSeen: r.lastSeen });
    }
    for (const r of db
      .prepare(`SELECT name_key AS nameKey, display_name AS name, last_device_id AS deviceId, last_active_at AS lastSeen FROM players WHERE last_device_id IN (${placeholders}) AND name_key != ?`)
      .all(...deviceIdsList, key)) {
      if (!linkedMap.has(r.nameKey)) {
        linkedMap.set(r.nameKey, { nameKey: r.nameKey, name: r.name, isRegistered: false, deviceId: r.deviceId, lastSeen: r.lastSeen });
      }
    }
    for (const r of db
      .prepare(`SELECT COALESCE(NULLIF(name_key, ''), LOWER(display_name)) AS nameKey, display_name AS name, device_id AS deviceId, MAX(created_at) AS lastSeen FROM auth_logs WHERE device_id IN (${placeholders}) GROUP BY nameKey`)
      .all(...deviceIdsList)) {
      if (r.nameKey && r.nameKey !== key && !linkedMap.has(r.nameKey)) {
        linkedMap.set(r.nameKey, { nameKey: r.nameKey, name: r.name, isRegistered: false, deviceId: r.deviceId, lastSeen: r.lastSeen });
      }
    }
  }
  const linkedAccounts = [...linkedMap.values()].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

  // Build unified chronological trail for complete forensic/admin audit
  const timeline = [];
  for (const chg of ipChanges) {
    timeline.push({
      at: chg.at,
      category: "auth",
      kind: "ip_change",
      title: `IP Changed: ${chg.fromIp} → ${chg.toIp}`,
      details: `Detected during ${chg.source}`,
      ip: chg.toIp,
      deviceId: chg.deviceId,
      severity: "warn",
    });
  }
  for (const l of authLogs) {
    timeline.push({
      at: l.createdAt,
      category: l.eventType.includes("blocked") ? "moderation" : "auth",
      kind: l.eventType,
      title: l.eventType.replace(/_/g, " "),
      details: l.details || l.userAgent || "",
      ip: l.ip || "",
      deviceId: l.deviceId || "",
      severity: l.eventType.includes("fail") || l.eventType.includes("ban") || l.eventType.includes("blocked") ? "bad" : "blue",
    });
  }
  for (const ev of events) {
    timeline.push({
      at: ev.createdAt,
      category: "quiz",
      kind: ev.eventType,
      title: ev.summary || ev.eventType,
      details: `${ev.points >= 0 ? `+${ev.points}` : ev.points} pts${ev.unitId ? ` • ${ev.unitId}` : ""}`,
      ip: "",
      deviceId: "",
      severity: "ok",
    });
  }
  for (const b of battles) {
    timeline.push({
      at: b.createdAt,
      category: "quiz",
      kind: "battle",
      title: `1v1 Match ${b.roomCode} (${b.status})`,
      details: `Score ${b.score} • ${b.correctCount}/${b.answeredCount} correct • ELO ${b.eloBefore} → ${b.eloAfter ?? b.eloBefore}`,
      ip: "",
      deviceId: "",
      severity: "blue",
    });
  }
  for (const m of chatMessages) {
    timeline.push({
      at: m.createdAt,
      category: "chat",
      kind: m.isDeleted ? "chat_deleted" : "chat",
      title: `Chat [${m.room}]${m.isDeleted ? ` (Hidden by ${m.deletedBy || "user"})` : ""}`,
      details: m.message,
      ip: m.ip || "",
      deviceId: m.deviceId || "",
      severity: m.isDeleted ? "warn" : "neutral",
    });
  }
  for (const f of suspiciousFlags) {
    timeline.push({
      at: f.updatedAt || f.createdAt,
      category: "moderation",
      kind: f.flagType,
      title: `Auto-Flag [${f.severity.toUpperCase()}]: ${f.summary}`,
      details: f.details || "",
      ip: f.ip || "",
      deviceId: f.deviceId || "",
      severity: f.severity === "high" ? "bad" : "warn",
    });
  }
  for (const r of reportsAgainst) {
    timeline.push({
      at: r.createdAt,
      category: "moderation",
      kind: "user_report",
      title: `Reported by ${r.reporterName} (${r.reason})`,
      details: r.details || r.evidenceSnippet || "",
      ip: r.targetIp || "",
      deviceId: r.targetDeviceId || "",
      severity: "bad",
    });
  }
  for (const fb of feedbackReports) {
    timeline.push({
      at: fb.createdAt,
      category: "feedback",
      kind: fb.category,
      title: `Submitted Feedback (${fb.category})`,
      details: fb.message,
      ip: "",
      deviceId: "",
      severity: "blue",
    });
  }
  timeline.sort((a, b) => (b.at || 0) - (a.at || 0));

  return {
    exportedAt: Date.now(),
    user: {
      ...summary,
      name: displayName,
      unitScores,
      masteredCount: Object.values(masteredTopics).filter(Boolean).length,
      labsCount: Object.values(completedLabs).filter(Boolean).length,
    },
    summaryMetrics: {
      totalTimelineEvents: timeline.length,
      distinctIps: ipHistory.length,
      ipChangesCount: ipChanges.length,
      distinctDevices: deviceHistory.length,
      linkedAccountsCount: linkedAccounts.length,
      chatsCount: chatMessages.length,
      flagsCount: suspiciousFlags.length,
      reportsAgainstCount: reportsAgainst.length,
      reportsSubmittedCount: reportsSubmitted.length,
    },
    ipHistory,
    ipChanges,
    deviceHistory,
    linkedAccounts,
    timeline: timeline.slice(0, 300),
    events,
    attempts,
    authLogs,
    battles,
    chatMessages,
    suspiciousFlags,
    reportsAgainst,
    reportsSubmitted,
    feedbackReports,
  };
}

function adminResetPassword(nameKey, newPassword, adminMeta = {}) {
  const pw = String(newPassword || "");
  if (pw.length < 6 || pw.length > 128) throw new Error("New password must be 6–128 characters.");
  const { key } = normalizeName(nameKey);
  const u = db.prepare("SELECT display_name FROM users WHERE name_key = ?").get(key);
  if (!u) throw new Error("Registered account not found (guests do not have a password).");
  db.prepare("UPDATE users SET password_hash = ? WHERE name_key = ?").run(hashPassword(pw), key);
  recordAuthEvent({
    nameKey: key,
    displayName: u.display_name,
    eventType: "password_reset",
    ip: adminMeta.ip || "",
    userAgent: adminMeta.userAgent || "",
    details: `Password reset by admin ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, nameKey: key, name: u.display_name };
}

function adminResetUserStats(nameKey, adminMeta = {}) {
  const { key, display } = normalizeName(nameKey);
  const u = db.prepare("SELECT display_name FROM users WHERE name_key = ?").get(key);
  const p = db.prepare("SELECT display_name FROM players WHERE name_key = ?").get(key);
  if (!u && !p) throw new Error("User not found.");
  const targetDisplay = u?.display_name || p?.display_name || display;
  db.prepare(
    `UPDATE players SET total_score = 0, questions_solved = 0, questions_attempted = 0, current_streak = 0, best_streak = 0, sets_completed = 0, avg_time_ms = 0, unit_scores_json = '{}' WHERE name_key = ?`
  ).run(key);
  db.prepare("UPDATE users SET elo = 1000, wins = 0, losses = 0, draws = 0, mastered_json = '{}', labs_json = '{}' WHERE name_key = ?").run(key);
  db.prepare("DELETE FROM scored_claims WHERE name_key = ?").run(key);
  db.prepare("DELETE FROM attempts WHERE LOWER(player_name) = ?").run(key);
  db.prepare("DELETE FROM score_events WHERE LOWER(player_name) = ?").run(key);
  recordAuthEvent({
    nameKey: key,
    displayName: targetDisplay,
    eventType: "stats_reset",
    ip: adminMeta.ip || "",
    details: `Stats & ELO reset by admin ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, nameKey: key };
}

function adminSetUserBanned(nameKey, banned, adminMeta = {}) {
  const { key } = normalizeName(nameKey);
  const u = db.prepare("SELECT display_name FROM users WHERE name_key = ?").get(key);
  if (!u) throw new Error("Only registered accounts can be banned/unbanned.");
  db.prepare("UPDATE users SET is_banned = ? WHERE name_key = ?").run(banned ? 1 : 0, key);
  recordAuthEvent({
    nameKey: key,
    displayName: u.display_name,
    eventType: banned ? "user_banned" : "user_unbanned",
    ip: adminMeta.ip || "",
    details: `${banned ? "Suspended" : "Restored"} by admin ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, nameKey: key, isBanned: Boolean(banned) };
}

function adminDeleteUser(nameKey, adminMeta = {}) {
  const { key, display } = normalizeName(nameKey);
  const u = db.prepare("SELECT display_name FROM users WHERE name_key = ?").get(key);
  const p = db.prepare("SELECT display_name FROM players WHERE name_key = ?").get(key);
  if (!u && !p) throw new Error("User not found.");
  const targetName = u?.display_name || p?.display_name || display;
  db.prepare("DELETE FROM battle_participants WHERE name_key = ?").run(key);
  db.prepare("DELETE FROM scored_claims WHERE name_key = ?").run(key);
  db.prepare("DELETE FROM attempts WHERE LOWER(player_name) = ?").run(key);
  db.prepare("DELETE FROM score_events WHERE LOWER(player_name) = ?").run(key);
  db.prepare("DELETE FROM friendships WHERE user_a = ? OR user_b = ?").run(key, key);
  db.prepare("DELETE FROM users WHERE name_key = ?").run(key);
  db.prepare("DELETE FROM players WHERE name_key = ?").run(key);
  recordAuthEvent({
    nameKey: key,
    displayName: targetName,
    eventType: "user_deleted",
    ip: adminMeta.ip || "",
    details: `Account permanently deleted by admin ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, deleted: targetName };
}

function adminGetAuthLogs(limit = 80) {
  return db
    .prepare(
      `SELECT id, name_key AS nameKey, display_name AS displayName, event_type AS eventType, ip, device_id AS deviceId, user_agent AS userAgent, details, created_at AS createdAt
       FROM auth_logs
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(200, Number(limit) || 80)));
}

function adminGetGroupedAuthTrails(limitUsers = 80) {
  const rows = db
    .prepare(
      `SELECT id, COALESCE(NULLIF(name_key, ''), LOWER(display_name)) AS groupKey, display_name AS displayName, event_type AS eventType, ip, device_id AS deviceId, user_agent AS userAgent, details, created_at AS createdAt
       FROM auth_logs
       ORDER BY created_at DESC, id DESC
       LIMIT 600`
    )
    .all();

  const grouped = new Map();
  for (const r of rows) {
    const gKey = r.groupKey || "unknown";
    if (!grouped.has(gKey)) {
      grouped.set(gKey, {
        nameKey: gKey,
        displayName: r.displayName || gKey,
        totalEvents: 0,
        ipSet: new Set(),
        deviceSet: new Set(),
        ipAsc: [],
        latestEvent: r.eventType,
        latestIp: r.ip || "—",
        latestDeviceId: r.deviceId || "—",
        lastAt: r.createdAt,
        firstAt: r.createdAt,
        events: [],
      });
    }
    const g = grouped.get(gKey);
    g.totalEvents += 1;
    g.firstAt = Math.min(g.firstAt, r.createdAt || g.firstAt);
    if (r.ip && r.ip !== "unknown") {
      g.ipSet.add(r.ip);
      g.ipAsc.push({ ip: r.ip, at: r.createdAt });
    }
    if (r.deviceId) g.deviceSet.add(r.deviceId);
    if (g.events.length < 10) {
      g.events.push({
        id: r.id,
        eventType: r.eventType,
        ip: r.ip || "—",
        deviceId: r.deviceId || "—",
        details: r.details || "",
        createdAt: r.createdAt,
      });
    }
  }

  return [...grouped.values()]
    .map((g) => {
      const asc = g.ipAsc.slice().sort((a, b) => a.at - b.at);
      let ipChangesCount = 0;
      let prev = null;
      for (const item of asc) {
        if (prev && item.ip !== prev) ipChangesCount += 1;
        prev = item.ip;
      }
      return {
        nameKey: g.nameKey,
        displayName: g.displayName,
        totalEvents: g.totalEvents,
        distinctIps: [...g.ipSet],
        ipChangesCount,
        deviceIds: [...g.deviceSet],
        latestEvent: g.latestEvent,
        latestIp: g.latestIp,
        latestDeviceId: g.latestDeviceId,
        firstAt: g.firstAt,
        lastAt: g.lastAt,
        events: g.events,
      };
    })
    .slice(0, Math.max(1, Math.min(150, Number(limitUsers) || 80)));
}

function adminUpdateFeedbackStatus(id, action) {
  const rowId = Number(id);
  if (!rowId) throw new Error("Invalid report id.");
  if (action === "delete") {
    db.prepare("DELETE FROM feedback_reports WHERE id = ?").run(rowId);
    return { ok: true, deleted: rowId };
  }
  const status = action === "resolved" ? "resolved" : "open";
  db.prepare("UPDATE feedback_reports SET status = ? WHERE id = ?").run(status, rowId);
  return { ok: true, id: rowId, status };
}

function adminGetAnalytics(onlineNow = 0) {
  const peakRow = db.prepare("SELECT metric_value, updated_at FROM app_metrics WHERE metric_key = 'peak_online'").get();
  const peakOnline = Math.max(onlineNow, peakRow?.metric_value || 0);
  const peakOnlineAt = peakRow?.updated_at || Date.now();

  // Hourly histogram in server/local timezone (last 7 days of activity across score_events, auth_logs, attempts)
  const cutoff7d = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${String(h).padStart(2, "0")}:00`, events: 0, logins: 0, users: new Set() }));

  const evRows = db.prepare("SELECT player_name, created_at FROM score_events WHERE created_at > ?").all(cutoff7d);
  for (const r of evRows) {
    const h = new Date(r.created_at).getHours();
    hourly[h].events += 1;
    hourly[h].users.add(String(r.player_name).toLowerCase());
  }
  const logRows = db.prepare("SELECT display_name, event_type, created_at FROM auth_logs WHERE created_at > ?").all(cutoff7d);
  for (const r of logRows) {
    const h = new Date(r.created_at).getHours();
    if (r.event_type === "login" || r.event_type === "register") hourly[h].logins += 1;
    hourly[h].users.add(String(r.display_name).toLowerCase());
  }

  const hourlySummary = hourly.map((b) => ({
    hour: b.hour,
    label: b.label,
    events: b.events,
    logins: b.logins,
    uniqueUsers: b.users.size,
    totalActivity: b.events + b.logins,
  }));

  const sortedHours = [...hourlySummary].sort((a, b) => b.totalActivity - a.totalActivity);
  const peakHour = sortedHours[0] && sortedHours[0].totalActivity > 0 ? sortedHours[0] : null;

  // Per-unit aggregate performance
  const unitLabels = {
    "unit-1": "Unit I: Models & OSI",
    "unit-2": "Unit II: Physical & Error Control",
    "unit-3": "Unit III: MAC, ALOHA & Subnetting",
    "unit-4": "Unit IV: Routing, IPv4/v6 & NAT",
    "unit-5": "Unit V: TCP/UDP & Congestion",
    "unit-6": "Unit VI: DNS, HTTP, Mail & Wi-Fi",
    practicals: "Practicals: Cisco IOS CLI",
  };
  const unitTotals = {};
  for (const uid of Object.keys(unitLabels)) {
    unitTotals[uid] = { unit: uid, label: unitLabels[uid], solved: 0, attempted: 0 };
  }
  const pRows = db.prepare("SELECT unit_scores_json FROM players").all();
  for (const pr of pRows) {
    try {
      const us = JSON.parse(pr.unit_scores_json || "{}");
      for (const [uid, val] of Object.entries(us)) {
        if (!unitTotals[uid]) unitTotals[uid] = { unit: uid, label: uid, solved: 0, attempted: 0 };
        unitTotals[uid].solved += val.solved || 0;
        unitTotals[uid].attempted += val.attempted || 0;
      }
    } catch {}
  }
  const unitAnalytics = Object.values(unitTotals).map((u) => ({
    ...u,
    accuracy: u.attempted > 0 ? Math.round((u.solved / u.attempted) * 100) : null,
  }));

  // Feedback breakdown & counts
  const openFeedback = db.prepare("SELECT COUNT(*) AS c FROM feedback_reports WHERE status = 'open'").get()?.c || 0;
  const totalFeedback = db.prepare("SELECT COUNT(*) AS c FROM feedback_reports").get()?.c || 0;
  const fbCats = db.prepare("SELECT category, COUNT(*) AS count FROM feedback_reports GROUP BY category").all();
  const topFlaggedTopics = db
    .prepare("SELECT question_topic AS topic, COUNT(*) AS count FROM feedback_reports WHERE question_topic IS NOT NULL GROUP BY question_topic ORDER BY count DESC LIMIT 5")
    .all();

  const playerCount = db.prepare("SELECT COUNT(*) AS c FROM players").get()?.c || 0;
  const regCount = db.prepare("SELECT COUNT(*) AS c FROM users").get()?.c || 0;
  const bannedCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE is_banned = 1").get()?.c || 0;
  const failedLogins24h = db
    .prepare("SELECT COUNT(*) AS c FROM auth_logs WHERE event_type IN ('login_failed', 'admin_login_failed') AND created_at > ?")
    .get(Date.now() - 24 * 60 * 60 * 1000)?.c || 0;

  // Smart actionable recommendations based on live DB + traffic signals
  const recommendations = [];
  if (peakHour) {
    recommendations.push({
      severity: "info",
      title: `Peak Activity Hour: ${peakHour.label}`,
      detail: `${peakHour.totalActivity} events across ${peakHour.uniqueUsers} active learner(s) occurred around ${peakHour.label}. Schedule maintenance or Render restarts outside this window.`,
    });
  } else {
    recommendations.push({
      severity: "info",
      title: "Peak Hour Tracking Active",
      detail: "Traffic histogram records hourly activity over a rolling 7-day window as students solve sets and log in.",
    });
  }

  const weakUnits = unitAnalytics.filter((u) => u.attempted >= 5 && u.accuracy !== null && u.accuracy < 60).sort((a, b) => a.accuracy - b.accuracy);
  if (weakUnits.length) {
    const w = weakUnits[0];
    recommendations.push({
      severity: "warn",
      title: `Weakest Syllabus Topic: ${w.label} (${w.accuracy}%)`,
      detail: `Students solved ${w.solved}/${w.attempted} questions here. Consider adding simpler step-by-step hints or promoting the Easy 300-Set drill for this unit.`,
    });
  }

  if (openFeedback > 0) {
    const topicHint = topFlaggedTopics[0] ? ` Most reported topic: "${topFlaggedTopics[0].topic}" (${topFlaggedTopics[0].count}x).` : "";
    recommendations.push({
      severity: "warn",
      title: `${openFeedback} Open Student Feedback Report(s)`,
      detail: `Review flagged questions or bugs in the Feedback tab and mark them resolved.${topicHint}`,
    });
  }

  if (playerCount >= 3 && regCount / Math.max(1, playerCount) < 0.4) {
    const guestPct = Math.round(((playerCount - regCount) / playerCount) * 100);
    recommendations.push({
      severity: "tip",
      title: `${guestPct}% of Learners Are Playing as Guests`,
      detail: "Many students haven't created accounts yet, so their 1v1 ELO and syllabus progress stay browser-local.",
    });
  }

  const openUserReports = db.prepare("SELECT COUNT(*) AS c FROM user_reports WHERE status = 'open'").get()?.c || 0;
  const openFlags = db.prepare("SELECT COUNT(*) AS c FROM suspicious_flags WHERE status = 'open'").get()?.c || 0;
  const highFlags = db.prepare("SELECT COUNT(*) AS c FROM suspicious_flags WHERE status = 'open' AND severity = 'high'").get()?.c || 0;

  if (highFlags > 0 || openUserReports > 0) {
    recommendations.unshift({
      severity: "alert",
      title: `${openUserReports} Open User Report(s) • ${openFlags} Security Flag(s)`,
      detail: `Review reported troublemakers and auto-detected suspicious activity (${highFlags} high severity) in the Reports & Flags tab.`,
    });
  }

  if (failedLogins24h >= 5) {
    recommendations.push({
      severity: "alert",
      title: `${failedLogins24h} Failed Login Attempts in 24h`,
      detail: "Check the Auth & IP Audit Logs tab to inspect repeated failed attempts or help locked-out students reset their password.",
    });
  }

  if (recommendations.length < 2) {
    recommendations.push({
      severity: "ok",
      title: "System Healthy & Balanced",
      detail: `All ${regCount} registered accounts and ${playerCount} tracked profiles look healthy with zero security spikes.`,
    });
  }

  return {
    peakOnline,
    peakOnlineAt,
    bannedCount,
    openFeedback,
    totalFeedback,
    openUserReports,
    openFlags,
    highFlags,
    failedLogins24h,
    feedbackByCategory: fbCats,
    topFlaggedTopics,
    hourlySummary,
    peakHour,
    unitAnalytics,
    recommendations,
  };
}

const CHAT_LIMITS = {
  per10s: 4,
  per1m: 10,
  per30m: 50,
};

function getChatRateQuotaStatus({ senderName = "", deviceId = "" } = {}) {
  const cleanDev = normalizeDeviceId(deviceId);
  const { key } = normalizeName(senderName || "Student");
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT created_at FROM chat_messages
       WHERE (sender_key = ? OR (? != '' AND device_id = ?)) AND created_at > ?
       ORDER BY created_at ASC`
    )
    .all(key, cleanDev, cleanDev, now - 30 * 60 * 1000);

  let used10s = 0;
  let used1m = 0;
  for (const r of rows) {
    if (r.created_at > now - 10 * 1000) used10s++;
    if (r.created_at > now - 60 * 1000) used1m++;
  }
  const used30m = rows.length;
  return {
    limits: { ...CHAT_LIMITS },
    used10s,
    used1m,
    used30m,
    remaining10s: Math.max(0, CHAT_LIMITS.per10s - used10s),
    remaining1m: Math.max(0, CHAT_LIMITS.per1m - used1m),
    remaining30m: Math.max(0, CHAT_LIMITS.per30m - used30m),
  };
}

function postChatMessage({ senderName, isRegistered = false, room = "general", message, clientId = "", ip = "", deviceId = "", userAgent = "" }) {
  const cleanIp = normalizeIp(ip);
  const cleanDev = normalizeDeviceId(deviceId);
  const ban = isDeviceOrIpBanned({ deviceId: cleanDev, ip: cleanIp });
  if (ban.banned) {
    raiseSuspiciousFlag({
      flagType: "ban_evasion",
      severity: "high",
      subjectName: String(senderName || "Guest").slice(0, 28),
      ip: cleanIp,
      deviceId: cleanDev,
      summary: `Banned ${ban.type} tried posting chat as "${String(senderName || "Guest").slice(0, 28)}"`,
      details: `${ban.type} ban (${ban.value}): ${ban.reason}`,
      dedupeKey: `ban_evasion:${cleanDev || cleanIp || "unk"}`,
    });
    const err = new Error(`Access blocked: this ${ban.type === "device" ? "device" : "network"} has been banned by an administrator (${ban.reason}).`);
    err.statusCode = 403;
    throw err;
  }
  const cleanNameCheck = checkCleanText(senderName, { kind: "username" });
  if (!cleanNameCheck.ok) {
    throw new Error(cleanNameCheck.reason);
  }
  const { key, display } = normalizeName(senderName);
  if (isUserBanned(display)) {
    throw new Error("Your account is suspended.");
  }
  if (isChatMuted(display)) {
    throw new Error("You have been muted from chat by an administrator.");
  }
  const text = String(message || "").replace(/\s+/g, " ").trim().slice(0, 280);
  if (!text) throw new Error("Enter a message to send.");
  const msgCheck = checkCleanText(text, { kind: "message" });
  if (!msgCheck.ok) {
    recordAuthEvent({
      nameKey: key,
      displayName: display,
      eventType: "chat_blocked",
      ip: cleanIp,
      deviceId: cleanDev,
      userAgent: String(userAgent || "").slice(0, 180),
      details: text.slice(0, 120),
    });
    raiseSuspiciousFlag({
      flagType: "slur_abuse",
      severity: "medium",
      subjectName: display,
      subjectKey: key,
      ip: cleanIp,
      deviceId: cleanDev,
      summary: `Blocked abusive/slur chat from "${display}"`,
      details: text.slice(0, 160),
      dedupeKey: `slur:${cleanDev || key}`,
    });
    const auto = maybeAutoBanSlurOffender({ deviceId: cleanDev, ip: cleanIp, displayName: display });
    const chancesWord = auto.chancesRemaining === 1 ? "chance" : "chances";
    let errText;
    if (auto.autoBanned) {
      errText = `${msgCheck.reason} Strike ${auto.strikesUsed}/${auto.maxStrikes} reached — your ${auto.type} has been automatically banned due to repeated abuse attempts.`;
    } else if (auto.autoBanSlurs) {
      errText = `Warning (${auto.strikesUsed}/${auto.maxStrikes}): ${msgCheck.reason} You have ${auto.chancesRemaining} more ${chancesWord} in the next 30m before you are banned.`;
    } else {
      errText = `Warning (#${auto.strikesUsed}): ${msgCheck.reason} Repeated abusive messages may result in an admin ban.`;
    }
    const err = new Error(errText);
    err.statusCode = auto.autoBanned ? 403 : 400;
    err.strikesUsed = auto.strikesUsed;
    err.maxStrikes = auto.maxStrikes;
    err.chancesRemaining = auto.chancesRemaining;
    err.autoBanned = auto.autoBanned;
    err.autoBanSlurs = auto.autoBanSlurs;
    throw err;
  }
  const allowedRooms = ["general", "doubts", "1v1"];
  const cleanRoom = allowedRooms.includes(room) ? room : "general";
  const now = Date.now();

  // Deduplicate rapid accidental Enter-key double/multi submits within 2 seconds per sender/device
  const rapidDup = db
    .prepare(
      `SELECT id FROM chat_messages
       WHERE sender_key = ? AND COALESCE(device_id, '') = ? AND LOWER(message) = LOWER(?) AND created_at > ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(key, cleanDev || "", text, now - 2000);
  if (rapidDup) {
    const err = new Error("Duplicate message already sent. Please wait a moment before sending again.");
    err.statusCode = 429;
    throw err;
  }

  // Multi-window anti-spam guardrails (per sender / device across 10s, 1m, and 30m + repeat spam in 2m)
  const recentRows = db
    .prepare(
      `SELECT message, created_at FROM chat_messages
       WHERE (sender_key = ? OR (? != '' AND device_id = ?)) AND created_at > ?
       ORDER BY created_at ASC`
    )
    .all(key, cleanDev, cleanDev, now - 30 * 60 * 1000);

  const win10s = recentRows.filter((r) => r.created_at > now - 10 * 1000);
  const win1m = recentRows.filter((r) => r.created_at > now - 60 * 1000);
  const win2m = recentRows.filter((r) => r.created_at > now - 2 * 60 * 1000);
  const dupCount = win2m.filter((r) => r.message.toLowerCase() === text.toLowerCase()).length;

  const makeQuotaObj = () => ({
    limits: { ...CHAT_LIMITS },
    used10s: win10s.length,
    used1m: win1m.length,
    used30m: recentRows.length,
    remaining10s: Math.max(0, CHAT_LIMITS.per10s - win10s.length),
    remaining1m: Math.max(0, CHAT_LIMITS.per1m - win1m.length),
    remaining30m: Math.max(0, CHAT_LIMITS.per30m - recentRows.length),
  });

  if (recentRows.length >= CHAT_LIMITS.per30m) {
    const waitSec = Math.max(1, Math.ceil((recentRows[0].created_at + 30 * 60 * 1000 - now) / 1000));
    const waitMin = Math.max(1, Math.ceil(waitSec / 60));
    raiseSuspiciousFlag({
      flagType: "chat_spam",
      severity: "medium",
      subjectName: display,
      subjectKey: key,
      ip: cleanIp,
      deviceId: cleanDev,
      summary: `30-minute chat limit (${CHAT_LIMITS.per30m} msgs) hit by "${display}"`,
      details: `Latest: "${text.slice(0, 100)}"`,
      dedupeKey: `spam:${cleanDev || key}`,
    });
    const err = new Error(`30-minute chat guardrail reached (${CHAT_LIMITS.per30m} messages max). Take a break and try again in ${waitMin}m.`);
    err.statusCode = 429;
    err.retryAfterSec = waitSec;
    err.chatQuota = makeQuotaObj();
    throw err;
  }

  if (win1m.length >= CHAT_LIMITS.per1m) {
    const waitSec = Math.max(1, Math.ceil((win1m[0].created_at + 60 * 1000 - now) / 1000));
    const err = new Error(`Chat guardrail: max ${CHAT_LIMITS.per1m} messages per minute allowed. Try again in ${waitSec}s.`);
    err.statusCode = 429;
    err.retryAfterSec = waitSec;
    err.chatQuota = makeQuotaObj();
    throw err;
  }

  if (win10s.length >= CHAT_LIMITS.per10s) {
    const waitSec = Math.max(1, Math.ceil((win10s[0].created_at + 10 * 1000 - now) / 1000));
    const err = new Error(`Slow down! Max ${CHAT_LIMITS.per10s} messages per 10 seconds. Wait ${waitSec}s.`);
    err.statusCode = 429;
    err.retryAfterSec = waitSec;
    err.chatQuota = makeQuotaObj();
    throw err;
  }

  if (dupCount >= 3) {
    raiseSuspiciousFlag({
      flagType: "chat_spam",
      severity: "medium",
      subjectName: display,
      subjectKey: key,
      ip: cleanIp,
      deviceId: cleanDev,
      summary: `Repeated duplicate spam by "${display}"`,
      details: `${dupCount + 1} identical messages in 2m • Sample: "${text.slice(0, 100)}"`,
      dedupeKey: `spam:${cleanDev || key}`,
    });
    const err = new Error("Spam blocked: please avoid repeating the exact same message multiple times in chat.");
    err.statusCode = 429;
    err.retryAfterSec = 15;
    err.chatQuota = makeQuotaObj();
    throw err;
  }

  const cleanClientId = String(clientId || "").slice(0, 64) || null;
  const info = db
    .prepare(
      `INSERT INTO chat_messages (sender_key, sender_name, is_registered, room, message, ip, device_id, sender_client_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(key, display, isRegistered ? 1 : 0, cleanRoom, text, cleanIp || null, cleanDev || null, cleanClientId, now);

  // Permanent storage: all chat messages remain stored in SQLite permanently.
  return {
    id: Number(info.lastInsertRowid),
    senderKey: key,
    senderName: display,
    isRegistered: Boolean(isRegistered),
    room: cleanRoom,
    message: text,
    createdAt: now,
  };
}

function getRecentChatMessages(room = "all", limit = 60) {
  const lim = Math.max(1, Math.min(120, Number(limit) || 60));
  const rows =
    room && room !== "all"
      ? db
          .prepare(
            `SELECT id, sender_key AS senderKey, sender_name AS senderName, is_registered AS isRegistered, room, message, created_at AS createdAt
             FROM chat_messages WHERE room = ? AND is_deleted = 0 ORDER BY id DESC LIMIT ?`
          )
          .all(room, lim)
      : db
          .prepare(
            `SELECT id, sender_key AS senderKey, sender_name AS senderName, is_registered AS isRegistered, room, message, created_at AS createdAt
             FROM chat_messages WHERE is_deleted = 0 ORDER BY id DESC LIMIT ?`
          )
          .all(lim);
  return rows.reverse().map((r) => ({ ...r, isRegistered: Boolean(r.isRegistered) }));
}

function deleteOwnChatMessage({ id, actingName = "", isAuthenticated = false, clientId = "", ip = "", userAgent = "" }) {
  const msgId = Number(id);
  const row = db.prepare("SELECT * FROM chat_messages WHERE id = ?").get(msgId);
  if (!row) {
    const err = new Error("Message not found.");
    err.statusCode = 404;
    throw err;
  }

  const actorKey = normalizeName(actingName || "").key;
  const cleanCid = String(clientId || "").slice(0, 64);

  if (row.is_registered) {
    if (!isAuthenticated || actorKey !== row.sender_key) {
      const err = new Error("Unauthorized: sign in to the sender's account to delete this message.");
      err.statusCode = 403;
      throw err;
    }
  } else {
    const sameClientSession = Boolean(cleanCid && row.sender_client_id && cleanCid === row.sender_client_id);
    if (!sameClientSession) {
      const err = new Error("Unauthorized: you can only delete messages sent from your own session.");
      err.statusCode = 403;
      throw err;
    }
  }

  if (!row.is_deleted) {
    const now = Date.now();
    const actorLabel = actingName || row.sender_name || "user";
    db.prepare("UPDATE chat_messages SET is_deleted = 1, deleted_by = ?, deleted_at = ? WHERE id = ?").run(
      `user:${String(actorLabel).slice(0, 32)}`,
      now,
      msgId
    );
    recordAuthEvent({
      nameKey: row.sender_key,
      displayName: row.sender_name,
      eventType: "chat_user_deleted",
      ip: String(ip || "").slice(0, 64),
      userAgent: String(userAgent || "").slice(0, 180),
      details: `Msg #${msgId} deleted from chat by sender (archived in DB): ${row.message.slice(0, 120)}`,
    });
  }
  return { ok: true, id: msgId, softDeleted: true };
}

function adminGetChatMessages(limit = 200) {
  return db
    .prepare(
      `SELECT id, sender_key AS senderKey, sender_name AS senderName, is_registered AS isRegistered, room, message, ip, device_id AS deviceId,
              is_deleted AS isDeleted, deleted_by AS deletedBy, deleted_at AS deletedAt, created_at AS createdAt
       FROM chat_messages ORDER BY id DESC LIMIT ?`
    )
    .all(Math.max(1, Math.min(500, Number(limit) || 200)))
    .map((r) => ({ ...r, isRegistered: Boolean(r.isRegistered), isDeleted: Boolean(r.isDeleted) }));
}

function adminDeleteChatMessage(id, adminMeta = {}) {
  const msgId = Number(id);
  const mode = adminMeta.mode || (adminMeta.purge ? "purge" : "hide");
  const row = db.prepare("SELECT * FROM chat_messages WHERE id = ?").get(msgId);
  if (!row) throw new Error("Chat message not found.");

  const adminName = String(adminMeta.admin || "admin").slice(0, 32);
  if (mode === "purge") {
    db.prepare("DELETE FROM chat_messages WHERE id = ?").run(msgId);
    recordAuthEvent({
      nameKey: row.sender_key,
      displayName: row.sender_name,
      eventType: "chat_admin_purged",
      ip: String(adminMeta.ip || "").slice(0, 64),
      userAgent: String(adminMeta.userAgent || "").slice(0, 180),
      details: `Msg #${msgId} permanently purged by admin ${adminName}: ${row.message.slice(0, 100)}`,
    });
    return { ok: true, id: msgId, mode: "purge" };
  }

  if (mode === "restore") {
    db.prepare("UPDATE chat_messages SET is_deleted = 0, deleted_by = NULL, deleted_at = NULL WHERE id = ?").run(msgId);
    recordAuthEvent({
      nameKey: row.sender_key,
      displayName: row.sender_name,
      eventType: "chat_admin_restored",
      ip: String(adminMeta.ip || "").slice(0, 64),
      userAgent: String(adminMeta.userAgent || "").slice(0, 180),
      details: `Msg #${msgId} restored to chat by admin ${adminName}`,
    });
    return {
      ok: true,
      id: msgId,
      mode: "restore",
      message: {
        id: Number(row.id),
        senderKey: row.sender_key,
        senderName: row.sender_name,
        isRegistered: Boolean(row.is_registered),
        room: row.room,
        message: row.message,
        createdAt: row.created_at,
      },
    };
  }

  db.prepare("UPDATE chat_messages SET is_deleted = 1, deleted_by = ?, deleted_at = ? WHERE id = ?").run(
    `admin:${adminName}`,
    Date.now(),
    msgId
  );
  recordAuthEvent({
    nameKey: row.sender_key,
    displayName: row.sender_name,
    eventType: "chat_admin_hidden",
    ip: String(adminMeta.ip || "").slice(0, 64),
    userAgent: String(adminMeta.userAgent || "").slice(0, 180),
    details: `Msg #${msgId} hidden from public chat by admin ${adminName} (kept in archive)`,
  });
  return { ok: true, id: msgId, mode: "hide" };
}

function adminSetChatMuted(nameKey, muted, adminMeta = {}) {
  const { key } = normalizeName(nameKey);
  const u = db.prepare("SELECT display_name FROM users WHERE name_key = ?").get(key);
  if (!u) throw new Error("Only registered accounts can be chat-muted individually.");
  db.prepare("UPDATE users SET is_chat_muted = ? WHERE name_key = ?").run(muted ? 1 : 0, key);
  recordAuthEvent({
    nameKey: key,
    displayName: u.display_name,
    eventType: muted ? "chat_muted" : "chat_unmuted",
    ip: adminMeta.ip || "",
    details: `${muted ? "Chat muted" : "Chat unmuted"} by admin ${adminMeta.admin || "admin"}`,
  });
  return { ok: true, nameKey: key, isChatMuted: Boolean(muted) };
}

function pruneOldData() {
  const now = Date.now();
  db.prepare("DELETE FROM battles WHERE status = 'waiting' AND created_at < ?").run(now - 30 * 60 * 1000);
  db.prepare("DELETE FROM generated_sets WHERE created_at < ?").run(now - 48 * 60 * 60 * 1000);
  db.prepare("DELETE FROM scored_claims WHERE created_at < ?").run(now - 48 * 60 * 60 * 1000);
}

// -------- Public Profiles, Settings & Friends --------
function sanitizeAvatarUrl(val) {
  if (val === undefined || val === null || val === "") return null;
  const s = String(val).trim();
  if (/^preset:[a-z0-9_-]{2,24}$/i.test(s)) return s;
  if (/^\/assets\/[a-zA-Z0-9_./-]{3,100}$/.test(s)) return s;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    if (s.length > 180000) {
      throw new Error("Profile photo is too large (max ~130KB). Try a smaller image.");
    }
    return s;
  }
  throw new Error("Invalid avatar format. Upload an image file or select a preset avatar.");
}

function sanitizeSocialUrl(val, label) {
  const raw = String(val || "").trim().slice(0, 180);
  if (!raw) return null;
  const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(normalized);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error("Invalid protocol");
    }
    return parsed.toString().slice(0, 180);
  } catch {
    throw new Error(`Invalid ${label} URL.`);
  }
}

function pairKeys(a, b) {
  const ka = normalizeName(a).key;
  const kb = normalizeName(b).key;
  return ka < kb ? [ka, kb] : [kb, ka];
}

function updateProfileSettings(username, settings = {}) {
  const { key } = normalizeName(username);
  const u = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!u) throw new Error("Only registered accounts can save profile settings.");

  const updates = [];
  const params = [];

  if (Object.prototype.hasOwnProperty.call(settings, "avatarUrl")) {
    updates.push("avatar_url = ?");
    params.push(sanitizeAvatarUrl(settings.avatarUrl));
  }
  if (Object.prototype.hasOwnProperty.call(settings, "bio")) {
    const bio = String(settings.bio || "").replace(/\s+/g, " ").trim().slice(0, 220);
    const bioCheck = checkCleanText(bio, { kind: "message" });
    if (!bioCheck.ok) throw new Error("Bio contains inappropriate wording.");
    updates.push("bio = ?");
    params.push(bio || null);
  }
  if (Object.prototype.hasOwnProperty.call(settings, "section")) {
    const sec = String(settings.section || "").replace(/\s+/g, " ").trim().slice(0, 36);
    const secCheck = checkCleanText(sec, { kind: "username" });
    if (!secCheck.ok) throw new Error("Section label contains inappropriate wording.");
    updates.push("section = ?");
    params.push(sec || null);
  }
  if (Object.prototype.hasOwnProperty.call(settings, "githubUrl")) {
    updates.push("github_url = ?");
    params.push(sanitizeSocialUrl(settings.githubUrl, "GitHub"));
  }
  if (Object.prototype.hasOwnProperty.call(settings, "linkedinUrl")) {
    updates.push("linkedin_url = ?");
    params.push(sanitizeSocialUrl(settings.linkedinUrl, "LinkedIn"));
  }
  if (Object.prototype.hasOwnProperty.call(settings, "showScoresPublic")) {
    updates.push("show_scores_public = ?");
    params.push(settings.showScoresPublic ? 1 : 0);
  }
  if (Object.prototype.hasOwnProperty.call(settings, "showActivityPublic")) {
    updates.push("show_activity_public = ?");
    params.push(settings.showActivityPublic ? 1 : 0);
  }
  if (Object.prototype.hasOwnProperty.call(settings, "showInLiveFeed")) {
    updates.push("show_in_live_feed = ?");
    params.push(settings.showInLiveFeed ? 1 : 0);
  }
  if (Object.prototype.hasOwnProperty.call(settings, "allowFriendRequests")) {
    updates.push("allow_friend_requests = ?");
    params.push(settings.allowFriendRequests ? 1 : 0);
  }

  if (updates.length > 0) {
    params.push(key);
    db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE name_key = ?`).run(...params);
  }
  return getPlayer(u.display_name);
}

function searchPublicProfiles(query = "", limit = 24) {
  const q = String(query || "").trim().toLowerCase();
  const lim = Math.max(1, Math.min(50, Number(limit) || 24));
  const like = `%${q}%`;
  const regRows = db
    .prepare(
      `SELECT u.name_key, u.display_name, u.elo, u.avatar_url, u.bio, u.section, u.show_scores_public,
              COALESCE(p.total_score, 0) AS total_score
       FROM users u
       LEFT JOIN players p ON p.name_key = u.name_key
       WHERE u.is_banned = 0
         AND (? = '' OR u.name_key LIKE ? OR LOWER(COALESCE(u.section, '')) LIKE ?)
       ORDER BY u.elo DESC, total_score DESC
       LIMIT ?`
    )
    .all(q, like, like, lim);

  const results = regRows.map((r) => {
    const showScores = r.show_scores_public !== 0;
    return {
      name: r.display_name,
      isRegistered: true,
      avatarUrl: r.avatar_url || null,
      bio: r.bio || "",
      section: r.section || "",
      showScoresPublic: showScores,
      elo: showScores ? r.elo : null,
      totalScore: showScores ? r.total_score : null,
      tier: showScores ? computeTier(r.elo) : { level: 0, name: "Private", badge: "🔒" },
    };
  });

  if (q && results.length < lim) {
    const seen = new Set(results.map((r) => r.name.toLowerCase()));
    const guestRows = db
      .prepare(
        `SELECT p.name_key, p.display_name, p.total_score
         FROM players p
         LEFT JOIN users u ON u.name_key = p.name_key
         WHERE u.name_key IS NULL AND p.name_key LIKE ?
         ORDER BY p.total_score DESC, p.last_active_at DESC
         LIMIT ?`
      )
      .all(like, lim - results.length);
    for (const g of guestRows) {
      if (seen.has(g.name_key)) continue;
      results.push({
        name: g.display_name,
        isRegistered: false,
        avatarUrl: null,
        bio: "Guest student profile",
        section: "",
        showScoresPublic: true,
        elo: 1000,
        totalScore: g.total_score || 0,
        tier: computeTier(1000),
      });
    }
  }

  return results;
}

function getFriendshipStatus(viewerKey, targetKey) {
  if (!viewerKey) return "none";
  if (viewerKey === targetKey) return "self";
  const [ua, ub] = pairKeys(viewerKey, targetKey);
  const row = db.prepare("SELECT * FROM friendships WHERE user_a = ? AND user_b = ?").get(ua, ub);
  if (!row) return "none";
  if (row.status === "accepted") return "friends";
  return row.requested_by === viewerKey ? "outgoing_pending" : "incoming_pending";
}

function getFriendsPreviewForUser(nameKey) {
  const rows = db
    .prepare(
      `SELECT CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END AS friend_key,
              u.display_name, u.avatar_url, u.elo, u.show_scores_public, u.section
       FROM friendships f
       JOIN users u ON u.name_key = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE (f.user_a = ? OR f.user_b = ?) AND f.status = 'accepted' AND u.is_banned = 0
       ORDER BY f.updated_at DESC
       LIMIT 24`
    )
    .all(nameKey, nameKey, nameKey, nameKey);
  return rows.map((r) => ({
    name: r.display_name,
    avatarUrl: r.avatar_url || null,
    section: r.section || "",
    tier: r.show_scores_public !== 0 ? computeTier(r.elo) : { level: 0, name: "Private", badge: "🔒" },
  }));
}

function buildHeatmap(displayName, days = 70) {
  const cutoff = Date.now() - days * 86400 * 1000;
  const rows = db
    .prepare("SELECT created_at FROM score_events WHERE LOWER(player_name) = ? AND created_at >= ?")
    .all(displayName.toLowerCase(), cutoff);
  const counts = {};
  for (const r of rows) {
    const iso = new Date(r.created_at).toISOString().slice(0, 10);
    counts[iso] = (counts[iso] || 0) + 1;
  }
  const out = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400 * 1000);
    const key = d.toISOString().slice(0, 10);
    out.push({ date: key, count: counts[key] || 0 });
  }
  return out;
}

function getPublicProfile(targetUsername, viewerUsername = null) {
  const { key } = normalizeName(targetUsername);
  const playerRow = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);
  const userRow = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!playerRow && !userRow) return null;
  if (userRow && userRow.is_banned && (!viewerUsername || normalizeName(viewerUsername).key !== key)) {
    return null;
  }

  const full = formatPlayerRow(playerRow, userRow);
  const viewerKey = viewerUsername ? normalizeName(viewerUsername).key : null;
  const isOwner = Boolean(viewerKey && viewerKey === key);
  const canSeeScores = isOwner || full.showScoresPublic;
  const canSeeActivity = isOwner || (full.showActivityPublic && canSeeScores);

  const friends = userRow ? getFriendsPreviewForUser(key) : [];
  const friendshipStatus = userRow ? getFriendshipStatus(viewerKey, key) : "none";

  const recentEvents = canSeeActivity
    ? db
        .prepare(
          `SELECT id, event_type AS eventType, points, unit_id AS unitId, summary, created_at AS createdAt
           FROM score_events
           WHERE LOWER(player_name) = ?
             AND (event_type IN ('set_completed', 'battle_finished', 'lab_completed') OR (? = 1 AND event_type = 'answer_correct'))
           ORDER BY created_at DESC LIMIT 12`
        )
        .all(full.name.toLowerCase(), isOwner ? 1 : 0)
    : [];

  return {
    name: full.name,
    isRegistered: full.isRegistered,
    isOwner,
    avatarUrl: full.avatarUrl,
    bio: full.bio,
    section: full.section,
    githubUrl: full.githubUrl,
    linkedinUrl: full.linkedinUrl,
    joinedAt: full.joinedAt,
    lastActiveAt: full.lastActiveAt,
    showScoresPublic: full.showScoresPublic,
    showActivityPublic: full.showActivityPublic,
    showInLiveFeed: full.showInLiveFeed,
    allowFriendRequests: full.allowFriendRequests,
    scoresHidden: !canSeeScores,
    activityHidden: !canSeeActivity,
    friendshipStatus,
    friendsCount: friends.length,
    friends,
    stats: canSeeScores
      ? {
          elo: full.elo,
          tier: full.tier,
          totalScore: full.totalScore,
          questionsSolved: full.questionsSolved,
          questionsAttempted: full.questionsAttempted,
          accuracy: full.accuracy,
          currentStreak: full.currentStreak,
          bestStreak: full.bestStreak,
          setsCompleted: full.setsCompleted,
          wins: full.wins,
          losses: full.losses,
          draws: full.draws,
          unitScores: full.unitScores,
          masteredCount: Object.values(full.masteredTopics || {}).filter(Boolean).length,
          labsCount: Object.values(full.completedLabs || {}).filter(Boolean).length,
        }
      : null,
    heatmap: canSeeActivity ? buildHeatmap(full.name, 70) : [],
    recentEvents,
  };
}

function getUserFriendsData(username) {
  const { key } = normalizeName(username);
  const rows = db
    .prepare(
      `SELECT f.*, CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END AS other_key,
              u.display_name, u.avatar_url, u.elo, u.bio, u.section, u.show_scores_public
       FROM friendships f
       JOIN users u ON u.name_key = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE (f.user_a = ? OR f.user_b = ?) AND u.is_banned = 0
       ORDER BY f.updated_at DESC`
    )
    .all(key, key, key, key);

  const friends = [];
  const incomingRequests = [];
  const outgoingRequests = [];

  for (const r of rows) {
    const showScores = r.show_scores_public !== 0;
    const item = {
      name: r.display_name,
      avatarUrl: r.avatar_url || null,
      bio: r.bio || "",
      section: r.section || "",
      elo: showScores ? r.elo : null,
      tier: showScores ? computeTier(r.elo) : { level: 0, name: "Private", badge: "🔒" },
      updatedAt: r.updated_at,
    };
    if (r.status === "accepted") friends.push(item);
    else if (r.requested_by === key) outgoingRequests.push(item);
    else incomingRequests.push(item);
  }
  return { friends, incomingRequests, outgoingRequests };
}

function sendFriendRequest(fromUsername, toUsername) {
  const fromKey = normalizeName(fromUsername).key;
  const toKey = normalizeName(toUsername).key;
  if (!toKey || fromKey === toKey) throw new Error("Cannot send a friend request to yourself.");

  const target = db.prepare("SELECT display_name, is_banned, allow_friend_requests FROM users WHERE name_key = ?").get(toKey);
  if (!target || target.is_banned) throw new Error("Target student account not found.");
  if (target.allow_friend_requests === 0) {
    throw new Error(`${target.display_name} has disabled incoming friend requests in privacy settings.`);
  }

  const [ua, ub] = pairKeys(fromKey, toKey);
  const now = Date.now();
  const existing = db.prepare("SELECT * FROM friendships WHERE user_a = ? AND user_b = ?").get(ua, ub);

  if (existing) {
    if (existing.status === "accepted") {
      return { ok: true, status: "friends", message: `Already friends with ${target.display_name}.` };
    }
    if (existing.requested_by !== fromKey) {
      db.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE user_a = ? AND user_b = ?").run(now, ua, ub);
      return { ok: true, status: "friends", message: `Accepted friend request with ${target.display_name}!` };
    }
    return { ok: true, status: "outgoing_pending", message: "Friend request already sent." };
  }

  db.prepare(
    `INSERT INTO friendships (user_a, user_b, status, requested_by, created_at, updated_at)
     VALUES (?, ?, 'pending', ?, ?, ?)`
  ).run(ua, ub, fromKey, now, now);
  return { ok: true, status: "outgoing_pending", message: `Friend request sent to ${target.display_name}!` };
}

function respondFriendRequest(username, fromUsername, action = "accept") {
  const myKey = normalizeName(username).key;
  const otherKey = normalizeName(fromUsername).key;
  const [ua, ub] = pairKeys(myKey, otherKey);
  const row = db.prepare("SELECT * FROM friendships WHERE user_a = ? AND user_b = ?").get(ua, ub);
  if (!row || row.status !== "pending" || row.requested_by === myKey) {
    throw new Error("No incoming friend request from that user.");
  }
  if (action === "decline") {
    db.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").run(ua, ub);
    return { ok: true, status: "none" };
  }
  db.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE user_a = ? AND user_b = ?").run(Date.now(), ua, ub);
  return { ok: true, status: "friends" };
}

function removeFriend(username, otherUsername) {
  const myKey = normalizeName(username).key;
  const otherKey = normalizeName(otherUsername).key;
  const [ua, ub] = pairKeys(myKey, otherKey);
  db.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").run(ua, ub);
  return { ok: true, status: "none" };
}

function checkpointWal() {
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch {
    // ignore if non-WAL
  }
}

function getDbRowCounts() {
  return {
    users: db.prepare("SELECT COUNT(*) AS c FROM users").get().c,
    players: db.prepare("SELECT COUNT(*) AS c FROM players").get().c,
    chats: db.prepare("SELECT COUNT(*) AS c FROM chat_messages").get().c,
    events: db.prepare("SELECT COUNT(*) AS c FROM score_events").get().c,
  };
}

function exportFullDatabaseJson() {
  checkpointWal();
  return {
    version: 1,
    exportedAt: Date.now(),
    users: db.prepare("SELECT * FROM users").all(),
    players: db.prepare("SELECT * FROM players").all(),
    friendships: db.prepare("SELECT * FROM friendships").all(),
    chat_messages: db.prepare("SELECT * FROM chat_messages").all(),
    score_events: db.prepare("SELECT * FROM score_events").all(),
    feedback_reports: db.prepare("SELECT * FROM feedback_reports").all(),
    auth_logs: db.prepare("SELECT * FROM auth_logs").all(),
    app_metrics: db.prepare("SELECT * FROM app_metrics").all(),
    banned_devices: db.prepare("SELECT * FROM banned_devices").all(),
    banned_ips: db.prepare("SELECT * FROM banned_ips").all(),
    user_reports: db.prepare("SELECT * FROM user_reports").all(),
    suspicious_flags: db.prepare("SELECT * FROM suspicious_flags").all(),
  };
}

function importFullDatabaseJson(snap) {
  if (!snap || typeof snap !== "object" || !Array.isArray(snap.users) || !Array.isArray(snap.players)) {
    throw new Error("Invalid backup JSON format.");
  }
  const tables = ["users", "players", "friendships", "chat_messages", "score_events", "feedback_reports", "auth_logs", "app_metrics", "banned_devices", "banned_ips", "user_reports", "suspicious_flags"];
  db.exec("BEGIN;");
  try {
    for (const tbl of tables) {
      const rows = Array.isArray(snap[tbl]) ? snap[tbl] : [];
      if (!rows.length) continue;
      const validCols = new Set(db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name));
      for (const row of rows) {
        const cols = Object.keys(row).filter((c) => validCols.has(c));
        if (!cols.length) continue;
        const placeholders = cols.map(() => "?").join(", ");
        const sql = `INSERT OR REPLACE INTO ${tbl} (${cols.join(", ")}) VALUES (${placeholders})`;
        db.prepare(sql).run(...cols.map((c) => row[c]));
      }
    }
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
  checkpointWal();
  return {
    ok: true,
    restoredUsers: snap.users.length,
    restoredPlayers: snap.players.length,
    restoredChats: (snap.chat_messages || []).length,
  };
}

module.exports = {
  db,
  normalizeName,
  getPlayer,
  isRegisteredUser,
  isLiveFeedAllowed,
  isUserBanned,
  isChatMuted,
  acceptUserTerms,
  recordAuthEvent,
  updatePlayerTelemetry,
  registerUser,
  loginUser,
  syncUserProgress,
  recordAnswer,
  recordSetCompletion,
  getLeaderboard,
  getRecentEvents,
  getRecentAttemptsForSeed,
  saveGeneratedSet,
  getGeneratedSet,
  getGlobalStats,
  claimOnce,
  submitFeedback,
  getRecentFeedback,
  getChatRateQuotaStatus,
  postChatMessage,
  getRecentChatMessages,
  deleteOwnChatMessage,
  adminGetChatMessages,
  adminDeleteChatMessage,
  adminSetChatMuted,
  setAdminAlertListener,
  raiseSuspiciousFlag,
  checkDeviceIdentityAnomaly,
  submitUserReport,
  adminGetUserReports,
  adminUpdateUserReport,
  adminGetSuspiciousFlags,
  adminUpdateSuspiciousFlag,
  isDeviceOrIpBanned,
  banDevice,
  unbanDevice,
  banIp,
  unbanIp,
  listActiveBans,
  getSecuritySettings,
  setSecuritySettings,
  getSlurStrikeStatus,
  maybeAutoBanSlurOffender,
  updatePeakOnline,
  adminSearchUsers,
  adminGetUserDossier,
  adminResetPassword,
  adminResetUserStats,
  adminSetUserBanned,
  adminDeleteUser,
  adminGetAuthLogs,
  adminGetGroupedAuthTrails,
  adminUpdateFeedbackStatus,
  adminGetAnalytics,
  pruneOldData,
  updateProfileSettings,
  searchPublicProfiles,
  getPublicProfile,
  getUserFriendsData,
  sendFriendRequest,
  respondFriendRequest,
  removeFriend,
  checkpointWal,
  getDbRowCounts,
  exportFullDatabaseJson,
  importFullDatabaseJson,
};
