const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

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

  CREATE INDEX IF NOT EXISTS idx_players_score ON players(total_score DESC, best_streak DESC);
  CREATE INDEX IF NOT EXISTS idx_events_created ON score_events(created_at DESC);
`);

function normalizeName(name) {
  const cleaned = String(name || "Anonymous").trim().slice(0, 28) || "Anonymous";
  return { key: cleaned.toLowerCase(), display: cleaned };
}

function getPlayer(name) {
  const { key } = normalizeName(name);
  const row = db.prepare("SELECT * FROM players WHERE name_key = ?").get(key);
  if (!row) return null;
  return formatPlayerRow(row);
}

function formatPlayerRow(row) {
  let unitScores = {};
  try {
    unitScores = JSON.parse(row.unit_scores_json || "{}");
  } catch {
    unitScores = {};
  }
  const accuracy =
    row.questions_attempted > 0
      ? Math.round((row.questions_solved / row.questions_attempted) * 100)
      : 0;
  return {
    name: row.display_name,
    totalScore: row.total_score,
    questionsSolved: row.questions_solved,
    questionsAttempted: row.questions_attempted,
    accuracy,
    currentStreak: row.current_streak,
    bestStreak: row.best_streak,
    setsCompleted: row.sets_completed,
    avgTimeMs: row.avg_time_ms,
    unitScores,
    lastActiveAt: row.last_active_at,
  };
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
      `SELECT * FROM players
       ORDER BY total_score DESC, best_streak DESC, questions_solved DESC, last_active_at DESC
       LIMIT ?`
    )
    .all(limit);
  return rows.map((row, idx) => ({
    rank: idx + 1,
    ...formatPlayerRow(row),
  }));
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
  return totals;
}

module.exports = {
  db,
  getPlayer,
  recordAnswer,
  recordSetCompletion,
  getLeaderboard,
  getRecentEvents,
  getRecentAttemptsForSeed,
  saveGeneratedSet,
  getGeneratedSet,
  getGlobalStats,
};
