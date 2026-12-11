const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword, verifyPassword, computeTier } = require("./auth");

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

  CREATE INDEX IF NOT EXISTS idx_players_score ON players(total_score DESC, best_streak DESC);
  CREATE INDEX IF NOT EXISTS idx_events_created ON score_events(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_battles_status ON battles(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback_reports(created_at DESC);
`);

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

function registerUser(username, password) {
  const clean = String(username || "").trim();
  if (clean.length < 2 || clean.length > 24 || !/^[a-zA-Z0-9_.\- ]+$/.test(clean)) {
    throw new Error("Username must be 2–24 characters (letters, numbers, _, -, .).");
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
    `INSERT INTO users (name_key, display_name, password_hash, elo, wins, losses, draws, mastered_json, labs_json, created_at)
     VALUES (?, ?, ?, 1000, 0, 0, 0, '{}', '{}', ?)`
  ).run(key, display, pwHash, now);

  const pExisting = db.prepare("SELECT 1 FROM players WHERE name_key = ?").get(key);
  if (!pExisting) {
    db.prepare(
      `INSERT INTO players (
        name_key, display_name, total_score, questions_solved, questions_attempted,
        current_streak, best_streak, sets_completed, avg_time_ms, unit_scores_json, last_active_at
      ) VALUES (?, ?, 0, 0, 0, 0, 0, 0, 0, '{}', ?)`
    ).run(key, display, now);
  }
  return getPlayer(display);
}

function loginUser(username, password) {
  const { key } = normalizeName(username);
  const userRow = db.prepare("SELECT * FROM users WHERE name_key = ?").get(key);
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    throw new Error("Invalid username or password.");
  }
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

function recordAnswer({ playerName, points, isCorrect, unitId, elapsedMs = 0, summary }) {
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

  const evInfo = db
    .prepare(
      `INSERT INTO score_events (player_name, event_type, points, unit_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(display, isCorrect ? "answer_correct" : "answer_wrong", Math.max(0, points), unitId || null, eventSummary, now);

  return {
    player: getPlayer(display),
    event: {
      id: Number(evInfo.lastInsertRowid),
      playerName: display,
      eventType: isCorrect ? "answer_correct" : "answer_wrong",
      points: Math.max(0, points),
      unitId: unitId || null,
      summary: eventSummary,
      createdAt: now,
    },
  };
}

function recordSetCompletion({ setId, seed, playerName, bonusPoints, score, maxScore, correctCount, totalCount, elapsedMs }) {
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
  const summary = `completed Question Set ${seed} (${correctCount}/${totalCount}, ${pct}%)`;
  const evInfo = db
    .prepare(
      `INSERT INTO score_events (player_name, event_type, points, unit_id, summary, created_at)
       VALUES (?, 'set_completed', ?, NULL, ?, ?)`
    )
    .run(display, Math.max(0, bonusPoints), summary, now);

  return {
    player: getPlayer(display),
    event: {
      id: Number(evInfo.lastInsertRowid),
      playerName: display,
      eventType: "set_completed",
      points: Math.max(0, bonusPoints),
      unitId: null,
      summary,
      createdAt: now,
    },
  };
}

function getLeaderboard(limit = 50) {
  const rows = db
    .prepare(
      `SELECT p.*, u.elo AS u_elo, u.wins AS u_wins, u.losses AS u_losses, u.draws AS u_draws,
              u.display_name AS u_display, u.mastered_json AS u_mastered, u.labs_json AS u_labs,
              u.created_at AS u_created
       FROM players p
       LEFT JOIN users u ON p.name_key = u.name_key
       ORDER BY COALESCE(u.elo, 1000) DESC, p.total_score DESC, p.best_streak DESC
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
          created_at: row.u_created,
        }
      : null;
    return {
      rank: idx + 1,
      ...formatPlayerRow(row, userRow),
    };
  });
}

function getRecentEvents(limit = 30) {
  const rows = db
    .prepare(
      `SELECT id, player_name, event_type, points, unit_id, summary, created_at
       FROM score_events
       ORDER BY created_at DESC, id DESC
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
  const { display } = normalizeName(playerName || "Anonymous");
  const allowedCats = ["question-error", "difficulty", "bug", "suggestion"];
  const cleanCat = allowedCats.includes(String(category)) ? String(category) : "suggestion";
  const cleanMsg = String(message || "").trim().slice(0, 800);
  if (cleanMsg.length < 5) {
    throw new Error("Please enter at least 5 characters describing the issue or feedback.");
  }
  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO feedback_reports (
        player_name, category, question_id, question_topic, question_prompt, message, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(
      display,
      cleanCat,
      questionId ? String(questionId).slice(0, 64) : null,
      questionTopic ? String(questionTopic).slice(0, 120) : null,
      questionPrompt ? String(questionPrompt).slice(0, 240) : null,
      cleanMsg,
      now
    );
  return {
    id: Number(info.lastInsertRowid),
    playerName: display,
    category: cleanCat,
    questionId: questionId || null,
    questionTopic: questionTopic || null,
    message: cleanMsg,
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

function pruneOldData() {
  const now = Date.now();
  db.prepare("DELETE FROM battles WHERE status = 'waiting' AND created_at < ?").run(now - 30 * 60 * 1000);
  db.prepare("DELETE FROM generated_sets WHERE created_at < ?").run(now - 48 * 60 * 60 * 1000);
  db.prepare("DELETE FROM scored_claims WHERE created_at < ?").run(now - 48 * 60 * 60 * 1000);
}

module.exports = {
  db,
  normalizeName,
  getPlayer,
  isRegisteredUser,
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
  pruneOldData,
};
