const crypto = require("node:crypto");
const { db, normalizeName, getPlayer, recordAnswer, isLiveFeedAllowed } = require("./db");
const { computeTier } = require("./auth");
const { generateQuestionSet, sanitizeQuestionForClient, gradeAnswer } = require("./questionEngine");

function genRoomCode() {
  return "BAT-" + crypto.randomBytes(2).toString("hex").toUpperCase();
}

function getBattleParticipants(roomCode) {
  const rows = db
    .prepare(
      `SELECT * FROM battle_participants WHERE room_code = ? ORDER BY score DESC, finished_at ASC, joined_at ASC`
    )
    .all(roomCode);
  return rows.map((r) => ({
    name: r.display_name,
    nameKey: r.name_key,
    eloBefore: r.elo_before,
    eloAfter: r.elo_after,
    tier: computeTier(r.elo_after ?? r.elo_before),
    score: r.score,
    correctCount: r.correct_count,
    answeredCount: r.answered_count,
    finished: Boolean(r.finished_at),
    joinedAt: r.joined_at,
  }));
}

function formatBattle(row, includeQuestions = true) {
  if (!row) return null;
  const participants = getBattleParticipants(row.room_code);
  const params = JSON.parse(row.params_json || "{}");
  const rawQuestions = JSON.parse(row.questions_json || "[]");
  return {
    roomCode: row.room_code,
    hostKey: row.host_key,
    status: row.status,
    isRanked: Boolean(row.is_ranked),
    targetElo: row.target_elo,
    targetTier: computeTier(row.target_elo),
    seed: row.seed,
    params,
    maxPlayers: row.max_players,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    participants,
    questions: includeQuestions ? rawQuestions.map(sanitizeQuestionForClient) : undefined,
    totalQuestions: rawQuestions.length,
  };
}

function getBattle(roomCode) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  return formatBattle(row, true);
}

function listOpenBattles(limit = 12) {
  const rows = db
    .prepare(
      `SELECT * FROM battles
       WHERE status IN ('waiting', 'active') AND created_at > ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(Date.now() - 30 * 60 * 1000, limit);
  return rows.map((r) => formatBattle(r, false));
}

function createBattle({
  playerName,
  units = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
  mode = "lpu-exam",
  difficulty = "mixed",
  count = 8,
  maxPlayers = 2,
  isRanked = true,
}) {
  const { key, display } = normalizeName(playerName);
  // Cancel any prior waiting room hosted by this player to prevent duplicate room spam
  const oldWaiting = db
    .prepare("SELECT room_code FROM battles WHERE host_key = ? AND status = 'waiting'")
    .all(key);
  for (const old of oldWaiting) {
    db.prepare("DELETE FROM battle_participants WHERE room_code = ?").run(old.room_code);
    db.prepare("DELETE FROM battles WHERE room_code = ?").run(old.room_code);
  }

  const player = getPlayer(display);
  const elo = player ? player.elo : 1000;
  const roomCode = genRoomCode();
  const gen = generateQuestionSet({ units, mode, difficulty, count });
  const now = Date.now();

  db.prepare(
    `INSERT INTO battles (
      room_code, host_key, status, is_ranked, target_elo, seed, params_json, questions_json, max_players, created_at
    ) VALUES (?, ?, 'waiting', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    roomCode,
    key,
    isRanked ? 1 : 0,
    elo,
    gen.seed,
    JSON.stringify(gen.params),
    JSON.stringify(gen.questions),
    Math.max(2, Math.min(8, Number(maxPlayers) || 2)),
    now
  );

  db.prepare(
    `INSERT INTO battle_participants (
      room_code, name_key, display_name, elo_before, score, correct_count, answered_count, answers_json, joined_at
    ) VALUES (?, ?, ?, ?, 0, 0, 0, '{}', ?)`
  ).run(roomCode, key, display, elo, now);

  return getBattle(roomCode);
}

function joinBattle({ roomCode, playerName }) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  if (!row) throw new Error("Battle room not found.");
  if (row.status === "finished" || row.status === "cancelled") {
    throw new Error("Battle room has already ended.");
  }

  const { key, display } = normalizeName(playerName);
  const existing = db
    .prepare("SELECT 1 FROM battle_participants WHERE room_code = ? AND name_key = ?")
    .get(code, key);

  if (!existing) {
    const current = getBattleParticipants(code);
    if (current.length >= row.max_players) {
      throw new Error("Battle room is full.");
    }
    const player = getPlayer(display);
    const elo = player ? player.elo : 1000;
    db.prepare(
      `INSERT INTO battle_participants (
        room_code, name_key, display_name, elo_before, score, correct_count, answered_count, answers_json, joined_at
      ) VALUES (?, ?, ?, ?, 0, 0, 0, '{}', ?)`
    ).run(code, key, display, elo, Date.now());

    // Auto-start if it's a 1v1 (max_players === 2) room and second player just joined
    if (row.status === "waiting" && row.max_players === 2 && current.length + 1 >= 2) {
      db.prepare("UPDATE battles SET status = 'active', started_at = ? WHERE room_code = ?").run(
        Date.now(),
        code
      );
    }
  }

  return getBattle(code);
}

function findOrCreateRankedMatch({ playerName, mode = "lpu-exam", difficulty = "easy", units, count = 8 }) {
  const { key, display } = normalizeName(playerName);
  // Cancel any prior waiting room hosted by this player to prevent duplicate room spam
  const oldWaiting = db
    .prepare("SELECT room_code FROM battles WHERE host_key = ? AND status = 'waiting'")
    .all(key);
  for (const old of oldWaiting) {
    db.prepare("DELETE FROM battle_participants WHERE room_code = ?").run(old.room_code);
    db.prepare("DELETE FROM battles WHERE room_code = ?").run(old.room_code);
  }

  const player = getPlayer(display);
  const myElo = player ? player.elo : 1000;
  const now = Date.now();

  // Check if player is already waiting in a recent room
  const waitingRows = db
    .prepare(
      `SELECT * FROM battles WHERE status = 'waiting' AND is_ranked = 1 AND created_at > ? ORDER BY created_at ASC`
    )
    .all(now - 5 * 60 * 1000);

  for (const r of waitingRows) {
    const parts = getBattleParticipants(r.room_code);
    if (parts.some((p) => p.nameKey === key)) {
      return { action: "waiting", battle: formatBattle(r, true) };
    }
    if (parts.length >= r.max_players) continue;
    let roomDiff = "mixed";
    try {
      roomDiff = JSON.parse(r.params_json || "{}").difficulty || "mixed";
    } catch {
      roomDiff = "mixed";
    }
    if (roomDiff !== difficulty) continue;
    const ageSec = (now - r.created_at) / 1000;
    const eloDiff = Math.abs(r.target_elo - myElo);
    const tolerance = ageSec > 18 ? 400 : 180;
    if (eloDiff <= tolerance) {
      const joined = joinBattle({ roomCode: r.room_code, playerName: display });
      return { action: "matched", battle: joined };
    }
  }

  const created = createBattle({
    playerName: display,
    units,
    mode,
    difficulty,
    count,
    maxPlayers: 2,
    isRanked: true,
  });
  return { action: "created", battle: created };
}

function startBattle({ roomCode, playerName }) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  if (!row) throw new Error("Battle room not found.");
  if (row.status === "active") return getBattle(code);
  const parts = getBattleParticipants(code);
  if (parts.length < 2) throw new Error("Need at least 2 players to start a battle.");
  const { key } = normalizeName(playerName);
  if (row.host_key !== key) throw new Error("Only the room host can start early.");
  db.prepare("UPDATE battles SET status = 'active', started_at = ? WHERE room_code = ?").run(
    Date.now(),
    code
  );
  return getBattle(code);
}

function submitBattleAnswer({ roomCode, playerName, questionId, answer, elapsedMs = 5000 }) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  if (!row) throw new Error("Battle room not found.");
  if (row.status !== "active") throw new Error("Battle is not active.");

  const { key, display } = normalizeName(playerName);
  const part = db
    .prepare("SELECT * FROM battle_participants WHERE room_code = ? AND name_key = ?")
    .get(code, key);
  if (!part) throw new Error("You are not a participant in this battle.");

  const questions = JSON.parse(row.questions_json || "[]");
  const q = questions.find((item) => item.id === questionId);
  if (!q) throw new Error("Question not found in battle.");

  const answers = JSON.parse(part.answers_json || "{}");
  if (answers[questionId]) {
    return {
      alreadyAnswered: true,
      ...answers[questionId],
      battle: getBattle(code),
    };
  }

  const correct = gradeAnswer(q, answer);
  const speedBonus = correct ? Math.max(0, Math.round(50 - Math.min(45, elapsedMs / 400))) : 0;
  const battlePts = correct ? 100 + speedBonus : 0;

  answers[questionId] = {
    answer,
    correct,
    correctAnswer: q.answer,
    explanation: q.explanation,
    pointsEarned: battlePts,
  };

  const newScore = part.score + battlePts;
  const newCorrect = part.correct_count + (correct ? 1 : 0);
  const newAnswered = part.answered_count + 1;
  const finishedAt = newAnswered >= questions.length ? Date.now() : null;

  db.prepare(
    `UPDATE battle_participants
     SET score = ?, correct_count = ?, answered_count = ?, answers_json = ?, finished_at = COALESCE(finished_at, ?)
     WHERE room_code = ? AND name_key = ?`
  ).run(newScore, newCorrect, newAnswered, JSON.stringify(answers), finishedAt, code, key);

  // Also credit global practice score (per-question answers stay private to stats/heatmap)
  const lbUpdate = recordAnswer({
    playerName: display,
    points: correct ? q.points || 15 : 0,
    isCorrect: correct,
    unitId: q.unit,
    elapsedMs,
    summary: correct ? `scored +${battlePts} in Battle ${code}` : `missed a question in Battle ${code}`,
  });

  // Check if all participants have finished
  const allParts = getBattleParticipants(code);
  let finalized = false;
  let finalBattle = null;
  if (allParts.length >= 2 && allParts.every((p) => p.finished)) {
    finalBattle = finalizeBattle(code);
    finalized = true;
  }

  return {
    questionId,
    correct,
    correctAnswer: q.answer,
    explanation: q.explanation,
    pointsEarned: battlePts,
    finalized,
    player: lbUpdate.player,
    battle: finalBattle || getBattle(code),
  };
}

function finalizeBattle(roomCode) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  if (!row || row.status === "finished") return getBattle(code);

  const parts = getBattleParticipants(code);
  const now = Date.now();
  db.prepare("UPDATE battles SET status = 'finished', ended_at = ? WHERE room_code = ?").run(now, code);

  if (parts.length < 2) return getBattle(code);

  // Pairwise ELO calculation for registered users
  const K = 32;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    let deltaSum = 0;
    let wins = 0;
    let losses = 0;
    let draws = 0;

    for (let j = 0; j < parts.length; j++) {
      if (i === j) continue;
      const opp = parts[j];
      const expected = 1 / (1 + Math.pow(10, (opp.eloBefore - p.eloBefore) / 400));
      let actual = 0.5;
      if (p.score > opp.score) {
        actual = 1;
        wins++;
      } else if (p.score < opp.score) {
        actual = 0;
        losses++;
      } else {
        draws++;
      }
      deltaSum += K * (actual - expected);
    }

    const avgDelta = Math.round(deltaSum / (parts.length - 1));
    const newElo = Math.max(400, p.eloBefore + avgDelta);

    db.prepare("UPDATE battle_participants SET elo_after = ? WHERE room_code = ? AND name_key = ?").run(
      newElo,
      code,
      p.nameKey
    );

    const userRow = db.prepare("SELECT 1 FROM users WHERE name_key = ?").get(p.nameKey);
    if (userRow) {
      const winInc = p.score === parts[0].score && parts[0].score > (parts[1]?.score ?? -1) ? 1 : 0;
      const drawInc = parts[0].score === parts[1]?.score && p.score === parts[0].score ? 1 : 0;
      const lossInc = !winInc && !drawInc ? 1 : 0;
      db.prepare(
        `UPDATE users SET elo = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE name_key = ?`
      ).run(newElo, winInc, lossInc, drawInc, p.nameKey);
    }
  }

  // Log battle result event (only public if winner allows showing in live feed)
  const winner = parts[0];
  const isTie = parts.length > 1 && parts[0].score === parts[1].score;
  const summary = isTie
    ? `tied 1v1 Battle ${code} (${winner.score} pts)`
    : `won 1v1 Battle ${code} (${winner.score} pts vs ${parts[1]?.score ?? 0} pts)`;
  const isPublic = isLiveFeedAllowed(winner.name) ? 1 : 0;
  db.prepare(
    `INSERT INTO score_events (player_name, event_type, points, unit_id, summary, is_public, created_at)
     VALUES (?, 'battle_finished', ?, NULL, ?, ?, ?)`
  ).run(winner.name, winner.score, summary, isPublic, now);

  return getBattle(code);
}

function cancelOrLeaveBattle({ roomCode, playerName }) {
  const code = String(roomCode || "").trim().toUpperCase();
  const row = db.prepare("SELECT * FROM battles WHERE room_code = ?").get(code);
  if (!row) return { cancelled: true, roomCode: code, battle: null };
  const { key } = normalizeName(playerName);

  if (row.status === "waiting" && row.host_key === key) {
    db.prepare("DELETE FROM battle_participants WHERE room_code = ?").run(code);
    db.prepare("DELETE FROM battles WHERE room_code = ?").run(code);
    return { cancelled: true, roomCode: code, battle: null };
  }

  if (row.status === "waiting") {
    db.prepare("DELETE FROM battle_participants WHERE room_code = ? AND name_key = ?").run(code, key);
    const remaining = getBattleParticipants(code);
    if (remaining.length === 0) {
      db.prepare("DELETE FROM battles WHERE room_code = ?").run(code);
      return { cancelled: true, roomCode: code, battle: null };
    }
    return { cancelled: false, left: true, roomCode: code, battle: getBattle(code) };
  }

  throw new Error("Battle is already in progress. Use End & Score Match to finish.");
}

module.exports = {
  createBattle,
  joinBattle,
  findOrCreateRankedMatch,
  startBattle,
  cancelOrLeaveBattle,
  submitBattleAnswer,
  finalizeBattle,
  getBattle,
  listOpenBattles,
};
