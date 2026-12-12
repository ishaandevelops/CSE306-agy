const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const { generateQuestionSet, gradeAnswer, CURATED_QUESTIONS } = require("../lib/questionEngine");
const { evaluateCliCommand, LAB_MISSIONS } = require("../lib/labSimulator");

const { checkCleanText } = require("../lib/moderation");

// Moderation filter unit checks (block slurs/leet/disemvoweled/masked, allow CN technical words)
assert.strictEqual(checkCleanText("ishaan_lpu", { kind: "username" }).ok, true);
assert.strictEqual(checkCleanText("Dijkstra classful subnetting SYN-ACK socket packet", { kind: "message" }).ok, true);
assert.strictEqual(checkCleanText("f.u.c.k this", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("fck", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("what the fck bro", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("f*ck", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("f**k off", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("fcuk this", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("stfu", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("bhenchod_99", { kind: "username" }).ok, false);
assert.strictEqual(checkCleanText("chut1ya", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("bhsdk", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("g*y", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("lesb*ian", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("bakch*od", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("stop this bakchodi", { kind: "message" }).ok, false);
assert.strictEqual(checkCleanText("Dijkstra bundle inbound outbound redundant", { kind: "message" }).ok, true);
for (const sl of ["fuddu", "penchod", "phuddi", "thevdiya", "thayoli", "lanjakodaka", "erripuka", "myran", "poorimone", "sulemaga", "bewarsi"]) {
  assert.strictEqual(checkCleanText(`hey ${sl}`, { kind: "message" }).ok, false, `Should block regional slur: ${sl}`);
  assert.strictEqual(checkCleanText(`${sl}_01`, { kind: "username" }).ok, false, `Should block regional slur username: ${sl}`);
}

console.log("1. Testing Theory-only, Formula-only, LPU-Exam & Hardcore generators...");
const units = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"];
for (const u of units) {
  const s1 = generateQuestionSet({ units: [u], count: 8, mode: "lpu-exam", seed: "TEST-SEED-1" });
  const s2 = generateQuestionSet({ units: [u], count: 8, mode: "lpu-exam", seed: "TEST-SEED-1" });
  assert.ok(s1.questions.length > 0, `Expected questions for ${u}`);
  assert.deepStrictEqual(
    s1.questions.map((q) => q.prompt),
    s2.questions.map((q) => q.prompt),
    `Expected deterministic seed output for ${u}`
  );
  for (const q of s1.questions) {
    assert.ok(q.prompt && q.answer && q.explanation, `Missing fields on ${q.id}`);
    assert.strictEqual(gradeAnswer(q, q.answer), true, `Correct answer failed grading: ${q.topic}`);
    assert.strictEqual(gradeAnswer(q, "definitely-wrong-answer-xyz"), false, `Wrong answer passed: ${q.topic}`);
  }
}

// Verify theory-only mode contains zero formula/math problems
const theorySet = generateQuestionSet({
  units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
  mode: "theory",
  count: 20,
});
assert.ok(theorySet.questions.length >= 15);
assert.ok(theorySet.questions.every((q) => q.category === "theory"), "Theory mode must only emit theory questions");

// Verify formula-only mode contains only formula questions
const formulaSet = generateQuestionSet({
  units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
  mode: "formula",
  count: 15,
});
assert.ok(formulaSet.questions.length >= 10);
assert.ok(formulaSet.questions.every((q) => q.category === "formula"), "Formula mode must only emit formula questions");
// Verify easy LPU question set & lenient formula grading
const easySet = generateQuestionSet({
  units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
  mode: "lpu-exam",
  difficulty: "easy",
  count: 15,
});
assert.strictEqual(easySet.questions.length, 15);
assert.ok(easySet.questions.every((q) => q.difficulty === "easy"), "Easy difficulty must only return easy questions");
const formulaMcq = generateQuestionSet({
  units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5"],
  mode: "formula",
  difficulty: "easy",
  count: 10,
});
assert.ok(formulaMcq.questions.length >= 6);
assert.ok(formulaMcq.questions.every((q) => Array.isArray(q.options) && q.options.length === 4), "Easy formula questions should be 4-option MCQs");
assert.strictEqual(gradeAnswer({ type: "numerical", category: "formula", inputUnit: "kbps", answer: "100 kbps" }, "99 kbps"), true, "Formula grading should allow small numeric tolerance");
assert.strictEqual(gradeAnswer({ type: "numerical", category: "formula", inputUnit: "kbps", answer: "100 kbps" }, "50 kbps"), false, "Formula grading must still reject wrong numbers");

const medLpuSet = generateQuestionSet({
  units: ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"],
  mode: "lpu-exam",
  difficulty: "medium",
  count: 15,
});
assert.strictEqual(medLpuSet.questions.length, 15);
assert.ok(medLpuSet.questions.every((q) => Array.isArray(q.options) && q.options.length === 4), "Medium LPU set should emit 4-option MCQs");
assert.ok(easySet.questions.every((q) => q.meme && q.meme.url && q.meme.title), "Every generated question must include a topic-matched meme");
assert.ok(medLpuSet.questions.every((q) => q.meme && q.meme.url && q.meme.title), "Every medium LPU question must include a topic-matched meme");

// Verify EVERY question in teacher_bank.json, CURATED_QUESTIONS, generated sets, and meme mappings
const teacherBank = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "teacher_bank.json"), "utf8"));
const memesCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "memes_catalog.json"), "utf8"));
const questionMemes = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "question_memes.json"), "utf8"));
assert.strictEqual(teacherBank.length, 300, "Teacher bank should contain 300 LPU questions");
assert.ok(CURATED_QUESTIONS.length >= 100, "Curated question bank should have 100+ questions");
assert.ok(memesCatalog.length >= 160, "Memes catalog should contain 160+ curated memes");

for (const m of memesCatalog) {
  const disk = path.join(__dirname, "..", "public", m.url);
  assert.ok(fs.existsSync(disk), `Meme image missing on disk: ${m.url}`);
}

for (const q of [...teacherBank, ...CURATED_QUESTIONS]) {
  assert.ok(q.prompt && /[?:]$/.test(q.prompt.trim()), `Question ${q.id} prompt must end with '?' or ':'`);
  assert.ok(
    q.explanation && q.explanation.length >= 40 && !q.explanation.includes("matches the stated"),
    `Question ${q.id} must have a detailed, non-generic explanation`
  );
  assert.ok(Array.isArray(q.options) && q.options.includes(q.answer), `Question ${q.id} answer must exist in options`);
  const promptKey = crypto.createHash("sha1").update(String(q.prompt).trim()).digest("hex").slice(0, 16);
  assert.ok(questionMemes[promptKey] && questionMemes[promptKey].url, `Question ${q.id} must have a mapped meme`);
  assert.ok(fs.existsSync(path.join(__dirname, "..", "public", questionMemes[promptKey].url)), `Mapped meme missing on disk for ${q.id}`);
}
for (const q of [...easySet.questions, ...medLpuSet.questions]) {
  assert.ok(
    q.explanation && q.explanation.length >= 30 && !q.explanation.includes("matches the stated"),
    `Generated question "${q.prompt}" must have a concrete explanation`
  );
}
console.log("   All unit generators, modes, memes & graders passed!");

console.log("2. Testing CLI lab evaluator...");
for (const cmd of ["ipconfig", "arp -a", "ping 192.168.10.1", "tracert 8.8.8.8", "nslookup forouzan.edu", "router rip", "version 2", "ipv6 unicast-routing"]) {
  const res = evaluateCliCommand(cmd);
  assert.ok(res.output && !res.output.startsWith("% Unknown"), `Command failed: ${cmd}`);
}
assert.ok(LAB_MISSIONS.length >= 4);
console.log("   CLI lab evaluator passed!");

console.log("3. Testing Auth, Formulas, Battles ELO, SQLite & SSE broadcast...");
const testDbDir = "/tmp/cse306_test_db_" + Date.now();
const port = 3457;
const srv = spawn("node", ["server.js"], {
  cwd: path.join(__dirname, ".."),
  env: { ...process.env, PORT: String(port), DB_DIR: testDbDir, ADMIN_USERNAME: "test_admin", ADMIN_PASSWORD: "admin_test_pw_99" },
  stdio: ["ignore", "pipe", "pipe"],
});

function reqJson(method, urlPath, body, token = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = { ...extraHeaders };
    if (payload) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = http.request({ hostname: "127.0.0.1", port, path: urlPath, method, headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (e) {
          reject(new Error(`Bad JSON (${res.statusCode}): ${data}`));
        }
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runHttpTests() {
  await new Promise((r) => setTimeout(r, 700));
  const health = await reqJson("GET", "/api/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.data.ok, true);

  const fRes = await reqJson("GET", "/api/formulas");
  assert.strictEqual(fRes.status, 200);
  assert.strictEqual(fRes.data.formulas.length, 6);

  const mRes = await reqJson("GET", "/api/memes");
  assert.strictEqual(mRes.status, 200);
  assert.ok(Array.isArray(mRes.data.memes) && mRes.data.memes.length >= 15);
  assert.ok(mRes.data.memes.some((m) => String(m.url).startsWith("/assets/memes/")));

  // Register two users
  const regA = await reqJson("POST", "/api/auth/register", { username: "ishaan_p1", password: "secret123" });
  assert.strictEqual(regA.status, 200);
  assert.ok(regA.data.token && regA.data.user.elo === 1000);

  const regB = await reqJson("POST", "/api/auth/register", { username: "rohit_p2", password: "secret123" });
  assert.strictEqual(regB.status, 200);

  const regC = await reqJson("POST", "/api/auth/register", { username: "neha_p3", password: "secret123" });
  assert.strictEqual(regC.status, 200);

  // 4th registration from same IP must hit rate limit (429)
  const regSpam = await reqJson("POST", "/api/auth/register", { username: "spam_bot4", password: "secret123" });
  assert.strictEqual(regSpam.status, 429, "Registration rate limit must block > 3 accounts/hr per IP");

  // Verify login & anti-spoof protection
  const loginA = await reqJson("POST", "/api/auth/login", { username: "ishaan_p1", password: "secret123" });
  assert.strictEqual(loginA.status, 200);

  const spoofAttempt = await reqJson("POST", "/api/battles/matchmake", { playerName: "ishaan_p1" });
  assert.strictEqual(spoofAttempt.status, 401, "Unauthenticated request must not impersonate registered account");

  // Anti-replay score farming check
  const pSet = await reqJson("POST", "/api/sets/generate", { units: ["unit-1"], count: 2, mode: "theory" });
  assert.strictEqual(pSet.status, 200);
  const sub1 = await reqJson(
    "POST",
    "/api/sets/submit",
    { setId: pSet.data.setId, seed: pSet.data.seed, answers: {}, elapsedMs: 3000 },
    regC.data.token
  );
  assert.strictEqual(sub1.status, 200);
  const sub2 = await reqJson(
    "POST",
    "/api/sets/submit",
    { setId: pSet.data.setId, seed: pSet.data.seed, answers: {}, elapsedMs: 3000 },
    regC.data.token
  );
  assert.strictEqual(sub2.status, 409, "Duplicate set submission must be rejected (409)");

  // Battle cancel & duplicate room prevention
  const tmpRoom = await reqJson("POST", "/api/battles/create", { mode: "theory", count: 5 }, regC.data.token);
  assert.strictEqual(tmpRoom.status, 200);
  const cancelRes = await reqJson(
    "POST",
    "/api/battles/cancel",
    { roomCode: tmpRoom.data.battle.roomCode },
    regC.data.token
  );
  assert.strictEqual(cancelRes.status, 200);
  assert.strictEqual(cancelRes.data.cancelled, true);
  const afterCancel = await reqJson("GET", `/api/battles/${tmpRoom.data.battle.roomCode}`);
  assert.strictEqual(afterCancel.status, 404, "Cancelled room must be removed");

  // Profile sync
  const syncRes = await reqJson("POST", "/api/profile/sync", { masteredTopics: { "unit-1:INTRODUCTION:0": true } }, regA.data.token);
  assert.strictEqual(syncRes.status, 200);
  assert.strictEqual(syncRes.data.user.masteredTopics["unit-1:INTRODUCTION:0"], true);

  // SSE stream verification
  let sseLeaderboard = false;
  let sseBattleUpdate = false;
  const sseReq = http.get(`http://127.0.0.1:${port}/api/stream`, (res) => {
    res.on("data", (chunk) => {
      const s = chunk.toString();
      if (s.includes("event: leaderboard")) sseLeaderboard = true;
      if (s.includes("event: battle_update")) sseBattleUpdate = true;
    });
  });

  // Ranked Matchmaking between ishaan_p1 and rohit_p2 (same ELO tier)
  const mm1 = await reqJson("POST", "/api/battles/matchmake", { mode: "theory", count: 5 }, regA.data.token);
  assert.strictEqual(mm1.status, 200);
  assert.strictEqual(mm1.data.action, "created");

  const mm2 = await reqJson("POST", "/api/battles/matchmake", { mode: "theory", count: 5 }, regB.data.token);
  assert.strictEqual(mm2.status, 200);
  assert.strictEqual(mm2.data.action, "matched");
  assert.strictEqual(mm2.data.battle.roomCode, mm1.data.battle.roomCode);
  assert.strictEqual(mm2.data.battle.status, "active");

  // Answer first question & finalize battle
  const q1 = mm2.data.battle.questions[0];
  const ansA = await reqJson(
    "POST",
    "/api/battles/answer",
    { roomCode: mm2.data.battle.roomCode, questionId: q1.id, answer: q1.options ? q1.options[0] : "test", elapsedMs: 2500 },
    regA.data.token
  );
  assert.strictEqual(ansA.status, 200);

  const fin = await reqJson("POST", "/api/battles/finish", { roomCode: mm2.data.battle.roomCode });
  assert.strictEqual(fin.status, 200);
  assert.strictEqual(fin.data.battle.status, "finished");

  await new Promise((r) => setTimeout(r, 250));
  assert.strictEqual(sseLeaderboard, true, "SSE must broadcast leaderboard");
  assert.strictEqual(sseBattleUpdate, true, "SSE must broadcast battle_update");

  sseReq.destroy();

  // Verify student feedback submission is private (non-admins blocked with 401; enforces word limits & injection guards)
  const fbPost = await reqJson(
    "POST",
    "/api/feedback",
    { category: "question-error", questionId: "q-1", questionTopic: "OSI Layers", message: "Option C wording looks slightly confusing." },
    regA.data.token
  );
  assert.strictEqual(fbPost.status, 200);
  assert.strictEqual(fbPost.data.ok, true);

  // Anonymous & regular logged-in students MUST NOT view feedback reports
  const fbGetAnon = await reqJson("GET", "/api/feedback");
  assert.strictEqual(fbGetAnon.status, 401, "Anonymous users must not access GET /api/feedback");
  const fbGetStudent = await reqJson("GET", "/api/feedback", null, regA.data.token);
  assert.strictEqual(fbGetStudent.status, 401, "Students must not access other students' feedback reports");

  // Feedback word limit (100 words), invalid type / category, and invalid questionId must be rejected cleanly
  const tooManyWords = Array(105).fill("word").join(" ");
  const fbTooLong = await reqJson(
    "POST",
    "/api/feedback",
    { category: "bug", message: tooManyWords },
    regA.data.token
  );
  assert.strictEqual(fbTooLong.status, 400, "Feedback >100 words must be rejected");
  const fbBadType = await reqJson(
    "POST",
    "/api/feedback",
    { category: "bug", message: { $ne: null } },
    regA.data.token
  );
  assert.strictEqual(fbBadType.status, 400, "Non-string JSON injection object must be rejected");
  const fbBadQid = await reqJson(
    "POST",
    "/api/feedback",
    { category: "question-error", questionId: "1; DROP TABLE users;--", message: "Checking question id validation." },
    regA.data.token
  );
  assert.strictEqual(fbBadQid.status, 400, "Malformed SQLi questionId must be rejected");

  // Verify /api/sets/generate -> /api/sets/check-answer -> /api/sets/submit flow
  const genRes = await reqJson(
    "POST",
    "/api/sets/generate",
    { units: ["unit-1", "unit-2"], mode: "lpu-exam", difficulty: "easy", count: 5 },
    regA.data.token
  );
  assert.strictEqual(genRes.status, 200);
  const gq1 = genRes.data.questions[0];
  const gq2 = genRes.data.questions[1];
  const chk1 = await reqJson(
    "POST",
    "/api/sets/check-answer",
    { setId: genRes.data.setId, questionId: gq1.id, answer: gq1.options[0], playerName: "ishaan_p1", elapsedMs: 3000, recordScore: true },
    regA.data.token
  );
  assert.strictEqual(chk1.status, 200);
  assert.strictEqual(typeof chk1.data.correct, "boolean");
  const chk2 = await reqJson(
    "POST",
    "/api/sets/check-answer",
    { setId: genRes.data.setId, questionId: gq2.id, answer: gq2.options[0], playerName: "ishaan_p1", elapsedMs: 3000, recordScore: true },
    regA.data.token
  );
  assert.strictEqual(chk2.status, 200);
  const subRes = await reqJson(
    "POST",
    "/api/sets/submit",
    { setId: genRes.data.setId, answers: { [gq1.id]: gq1.options[0], [gq2.id]: gq2.options[0] }, playerName: "ishaan_p1", elapsedMs: 12000 },
    regA.data.token
  );
  assert.strictEqual(subRes.status, 200);

  // Public live feed must show major milestones (set_completed) and suppress per-question solves/misses
  const lbFeedCheck = await reqJson("GET", "/api/leaderboard");
  assert.strictEqual(lbFeedCheck.status, 200);
  const feedTypes = new Set((lbFeedCheck.data.events || []).map((ev) => ev.eventType));
  assert.ok(!feedTypes.has("answer_correct") && !feedTypes.has("answer_wrong"), "Per-question solves/misses must not spam public live feed");
  assert.ok(
    (lbFeedCheck.data.events || []).some((ev) => ev.eventType === "set_completed" && ev.playerName === "ishaan_p1"),
    "Completed set milestone must appear in public live feed"
  );

  // Verify Admin Auth, Overview Analytics, Peak Hours, Recommendations, Password Reset, Ban & Delete
  const unauthAdm = await reqJson("GET", "/api/admin/overview", null, regA.data.token);
  assert.strictEqual(unauthAdm.status, 401, "Regular student token must not access admin overview");

  const badAdm = await reqJson("POST", "/api/admin/login", { username: "test_admin", password: "wrong" });
  assert.strictEqual(badAdm.status, 401);

  const admLogin = await reqJson("POST", "/api/admin/login", { username: "test_admin", password: "admin_test_pw_99" });
  assert.strictEqual(admLogin.status, 200);
  const fbGetAdmin = await reqJson("GET", "/api/feedback", null, admLogin.data.token);
  assert.strictEqual(fbGetAdmin.status, 200, "Authenticated admin CAN access GET /api/feedback");
  assert.ok(fbGetAdmin.data.reports.some((r) => r.questionTopic === "OSI Layers"));
  const admTok = admLogin.data.token;

  const ovRes = await reqJson("GET", "/api/admin/overview", null, admTok);
  assert.strictEqual(ovRes.status, 200);
  assert.ok(Array.isArray(ovRes.data.analytics.hourlySummary) && ovRes.data.analytics.hourlySummary.length === 24);
  assert.ok(Array.isArray(ovRes.data.analytics.recommendations) && ovRes.data.analytics.recommendations.length >= 1);
  assert.ok(Array.isArray(ovRes.data.recentAuthLogs) && ovRes.data.recentAuthLogs.length >= 1);

  const usrList = await reqJson("GET", "/api/admin/users?q=neha", null, admTok);
  assert.strictEqual(usrList.status, 200);
  assert.ok(usrList.data.users.some((u) => u.nameKey === "neha_p3"));

  const dossier = await reqJson("GET", "/api/admin/users/neha_p3", null, admTok);
  assert.strictEqual(dossier.status, 200);
  assert.ok(dossier.data.user.lastIp && dossier.data.authLogs.length >= 1);

  const resetPw = await reqJson("POST", "/api/admin/users/reset-password", { nameKey: "neha_p3", newPassword: "new_temp_pw_77" }, admTok);
  assert.strictEqual(resetPw.status, 200);
  const loginNew = await reqJson("POST", "/api/auth/login", { username: "neha_p3", password: "new_temp_pw_77" });
  assert.strictEqual(loginNew.status, 200);

  const banRes = await reqJson("POST", "/api/admin/users/ban", { nameKey: "neha_p3", banned: true }, admTok);
  assert.strictEqual(banRes.status, 200);
  const blockedLogin = await reqJson("POST", "/api/auth/login", { username: "neha_p3", password: "new_temp_pw_77" });
  assert.strictEqual(blockedLogin.status, 403);

  const delRes = await reqJson("POST", "/api/admin/users/delete", { nameKey: "neha_p3" }, admTok);
  assert.strictEqual(delRes.status, 200);
  const afterDel = await reqJson("GET", "/api/admin/users/neha_p3", null, admTok);
  assert.strictEqual(afterDel.status, 404);

  // Verify Class Chat, Terms gate, Profanity/Slur filter ("fck", "fu*di", "l*n", etc.), User Self-Delete & Permanent DB History
  const { checkCleanText } = require("../lib/moderation");
  for (const badTerm of ["fu*di", "f*di", "l*n", "l*nd", "lun", "fuddi", "ph*ddi", "ch*tiya", "g*ndu", "bh*sdi"]) {
    assert.strictEqual(checkCleanText(badTerm).ok, false, `Moderation must block masked/slur word "${badTerm}"`);
  }
  for (const safeTerm of [
    "FDDI ring",
    "LAN and VLAN trunking",
    "ln(2) propagation",
    "classless subnet link",
    "find band",
    "Dijkstra",
    "bhai what is the formula for /26 hosts?",
    "yaar this TCP congestion window question is fun",
    "hello sir please explain RIPv2 hop limit",
    "good game bro, rematch in 1v1!",
  ]) {
    assert.strictEqual(checkCleanText(safeTerm).ok, true, `Moderation must NOT false-positive on "${safeTerm}"`);
  }

  const slurChat = await reqJson(
    "POST",
    "/api/chat",
    { room: "general", message: "fck this question", acceptedTerms: true },
    regA.data.token
  );
  assert.strictEqual(slurChat.status, 400, "Slur/profanity filter must reject 'fck' in chat");

  const noTermsChat = await reqJson(
    "POST",
    "/api/chat",
    { room: "general", message: "Anyone up for 1v1?", acceptedTerms: false },
    regA.data.token
  );
  assert.strictEqual(noTermsChat.status, 400, "Chat must enforce Terms acceptance");

  const okChat = await reqJson(
    "POST",
    "/api/chat",
    { room: "doubts", message: "Dijkstra finds shortest path in OSPF cleanly!", acceptedTerms: true, clientId: "cid-a" },
    regA.data.token
  );
  assert.strictEqual(okChat.status, 200);

  // Rapid identical re-send (e.g. holding Enter) within 2s must be blocked cleanly
  const dupChat = await reqJson(
    "POST",
    "/api/chat",
    { room: "doubts", message: "Dijkstra finds shortest path in OSPF cleanly!", acceptedTerms: true, clientId: "cid-a" },
    regA.data.token
  );
  assert.strictEqual(dupChat.status, 429, "Rapid duplicate message within 2s must be deduplicated");

  const chatList = await reqJson("GET", "/api/chat?room=doubts");
  assert.strictEqual(chatList.status, 200);
  assert.ok(chatList.data.messages.some((m) => m.id === okChat.data.message.id));

  // Unauthorized user cannot delete another user's message
  const badDelOther = await reqJson(
    "POST",
    "/api/chat/delete",
    { id: okChat.data.message.id, clientId: "cid-b" },
    regB.data.token
  );
  assert.strictEqual(badDelOther.status, 403, "Other users must not delete someone else's message");

  const badDelSpoof = await reqJson(
    "POST",
    "/api/chat/delete",
    { id: okChat.data.message.id, playerName: "ishaan_p1", clientId: "cid-a" }
  );
  assert.strictEqual(badDelSpoof.status, 403, "Unauthenticated caller must not delete a registered user's message");

  // Authorized owner CAN delete their message from chat view, while DB preserves history permanently
  const selfDel = await reqJson(
    "POST",
    "/api/chat/delete",
    { id: okChat.data.message.id, clientId: "cid-a" },
    regA.data.token
  );
  assert.strictEqual(selfDel.status, 200);
  assert.strictEqual(selfDel.data.softDeleted, true);

  const chatAfterSelfDel = await reqJson("GET", "/api/chat?room=doubts");
  assert.strictEqual(chatAfterSelfDel.status, 200);
  assert.strictEqual(chatAfterSelfDel.data.messages.some((m) => m.id === okChat.data.message.id), false);

  // Admin archive STILL holds the original message permanently
  const ovAfterDel = await reqJson("GET", "/api/admin/overview", null, admTok);
  const archivedMsg = ovAfterDel.data.chatMessages.find((m) => m.id === okChat.data.message.id);
  assert.ok(archivedMsg, "User-deleted message must remain stored permanently in DB archive");
  assert.strictEqual(archivedMsg.isDeleted, true);
  assert.strictEqual(archivedMsg.message, "Dijkstra finds shortest path in OSPF cleanly!");

  // Guest session self-delete check
  const guestChat = await reqJson("POST", "/api/chat", {
    room: "general",
    playerName: "GuestStu12",
    clientId: "guest-sess-1",
    message: "What is RIP max hop count?",
    acceptedTerms: true,
  });
  assert.strictEqual(guestChat.status, 200);
  const badGuestDel = await reqJson("POST", "/api/chat/delete", {
    id: guestChat.data.message.id,
    playerName: "GuestStu12",
    clientId: "wrong-sess-2",
  });
  assert.strictEqual(badGuestDel.status, 403, "Wrong session must not delete guest message");
  const okGuestDel = await reqJson("POST", "/api/chat/delete", {
    id: guestChat.data.message.id,
    playerName: "GuestStu12",
    clientId: "guest-sess-1",
  });
  assert.strictEqual(okGuestDel.status, 200);

  // Regular student cannot hit admin chat purge/hide endpoint
  const unauthPurge = await reqJson("POST", "/api/admin/chat/delete", { id: okChat.data.message.id, mode: "purge" }, regA.data.token);
  assert.strictEqual(unauthPurge.status, 401);

  const muteRes = await reqJson("POST", "/api/admin/users/mute-chat", { nameKey: "ishaan_p1", muted: true }, admTok);
  assert.strictEqual(muteRes.status, 200);
  const mutedPost = await reqJson(
    "POST",
    "/api/chat",
    { room: "general", message: "hello", acceptedTerms: true },
    regA.data.token
  );
  assert.strictEqual(mutedPost.status, 400);

  // Admin can explicitly hide or purge with proper authorization
  const delChat = await reqJson("POST", "/api/admin/chat/delete", { id: okChat.data.message.id, mode: "purge" }, admTok);
  assert.strictEqual(delChat.status, 200);

  // Verify GitHub/LeetCode Public Profiles, Avatar, Privacy toggles & Friends workflow
  const setRes = await reqJson(
    "POST",
    "/api/profile/settings",
    {
      avatarUrl: "preset:rocket",
      section: "K23PD",
      bio: "OSPF & Subnetting nerd",
      githubUrl: "github.com/ishaandevelops",
      linkedinUrl: "https://linkedin.com/in/ishaan",
      showScoresPublic: false,
      showActivityPublic: true,
      allowFriendRequests: true,
    },
    regA.data.token
  );
  assert.strictEqual(setRes.status, 200);
  assert.strictEqual(setRes.data.user.avatarUrl, "preset:rocket");
  assert.strictEqual(setRes.data.user.showScoresPublic, false);
  assert.strictEqual(setRes.data.user.githubUrl, "https://github.com/ishaandevelops");

  // Owner sees own stats; other users see scoresHidden = true on profile & leaderboard
  const ownProf = await reqJson("GET", "/api/profile/ishaan_p1", null, regA.data.token);
  assert.strictEqual(ownProf.status, 200);
  assert.strictEqual(ownProf.data.profile.scoresHidden, false);
  assert.ok(ownProf.data.profile.stats && ownProf.data.profile.heatmap.length === 70);

  const pubProf = await reqJson("GET", "/api/profile/ishaan_p1", null, regB.data.token);
  assert.strictEqual(pubProf.status, 200);
  assert.strictEqual(pubProf.data.profile.scoresHidden, true);
  assert.strictEqual(pubProf.data.profile.stats, null);

  const lbCheck = await reqJson("GET", "/api/leaderboard");
  const ishaanLb = lbCheck.data.leaderboard.find((p) => p.name === "ishaan_p1");
  assert.ok(ishaanLb && ishaanLb.scoresHidden === true && ishaanLb.totalScore === null);

  // Owner /api/auth/me must keep real score & ELO even when public scores are hidden
  const meCheck = await reqJson("GET", "/api/auth/me", null, regA.data.token);
  assert.strictEqual(meCheck.status, 200);
  assert.strictEqual(typeof meCheck.data.user.elo, "number");
  assert.strictEqual(typeof meCheck.data.user.totalScore, "number");

  // Re-enable public scores
  const showAgain = await reqJson("POST", "/api/profile/settings", { showScoresPublic: true }, regA.data.token);
  assert.strictEqual(showAgain.status, 200);
  const pubVisible = await reqJson("GET", "/api/profile/ishaan_p1", null, regB.data.token);
  assert.strictEqual(pubVisible.data.profile.scoresHidden, false);
  assert.ok(pubVisible.data.profile.stats.elo >= 800);

  // Live Feed opt-out hides user's new milestones from public feed while still recording their own stats
  const optOutRes = await reqJson("POST", "/api/profile/settings", { showInLiveFeed: false }, regB.data.token);
  assert.strictEqual(optOutRes.status, 200);
  assert.strictEqual(optOutRes.data.user.showInLiveFeed, false);
  const genB = await reqJson(
    "POST",
    "/api/sets/generate",
    { units: ["unit-1"], mode: "lpu-exam", difficulty: "easy", count: 3 },
    regB.data.token
  );
  const subHiddenRes = await reqJson(
    "POST",
    "/api/sets/submit",
    {
      setId: genB.data.setId,
      answers: { [genB.data.questions[0].id]: genB.data.questions[0].options[0] },
      playerName: "rohit_p2",
      elapsedMs: 9000,
      showInLiveFeed: false,
    },
    regB.data.token
  );
  assert.strictEqual(subHiddenRes.status, 200);
  const lbAfterOptOut = await reqJson("GET", "/api/leaderboard");
  assert.ok(
    !(lbAfterOptOut.data.events || []).some((ev) => ev.playerName === "rohit_p2" && ev.eventType === "set_completed"),
    "Opting out of live feed must keep submitted set out of public live feed"
  );
  await reqJson("POST", "/api/profile/settings", { showInLiveFeed: true }, regB.data.token);

  // Live online guest who has not scored yet still resolves cleanly on GET /api/profile/:username
  const liveGuestPres = await reqJson(
    "POST",
    "/api/presence",
    { clientId: "c-live-guest-prof", playerName: "LiveOnlyGuest", activity: "Reading Syllabus" },
    null,
    { "X-Device-Id": "fp-liveguest01" }
  );
  assert.strictEqual(liveGuestPres.status, 200);
  const liveGuestProf = await reqJson("GET", "/api/profile/LiveOnlyGuest");
  assert.strictEqual(liveGuestProf.status, 200);
  assert.strictEqual(liveGuestProf.data.profile.name, "LiveOnlyGuest");
  assert.strictEqual(liveGuestProf.data.profile.bio, "Currently active: Reading Syllabus");
  assert.strictEqual(liveGuestProf.data.profile.isRegistered, false);

  // Student search & Friend requests flow
  const dirRes = await reqJson("GET", "/api/profiles/search?q=ishaan");
  assert.strictEqual(dirRes.status, 200);
  assert.ok(dirRes.data.profiles.some((p) => p.name === "ishaan_p1"));

  const frReq = await reqJson("POST", "/api/friends/request", { targetUsername: "rohit_p2" }, regA.data.token);
  assert.strictEqual(frReq.status, 200);
  assert.strictEqual(frReq.data.status, "outgoing_pending");

  const frListB = await reqJson("GET", "/api/friends", null, regB.data.token);
  assert.strictEqual(frListB.status, 200);
  assert.ok(frListB.data.incomingRequests.some((r) => r.name === "ishaan_p1"));

  const frAcc = await reqJson("POST", "/api/friends/respond", { targetUsername: "ishaan_p1", action: "accept" }, regB.data.token);
  assert.strictEqual(frAcc.status, 200);
  assert.strictEqual(frAcc.data.status, "friends");

  const viewFr = await reqJson("GET", "/api/profile/rohit_p2", null, regA.data.token);
  assert.strictEqual(viewFr.data.profile.friendshipStatus, "friends");

  const frRem = await reqJson("POST", "/api/friends/remove", { targetUsername: "rohit_p2" }, regA.data.token);
  assert.strictEqual(frRem.status, 200);
  assert.strictEqual(frRem.data.status, "none");

  // Admin Backup Export & Restore + Cloud Snapshot Codec
  const bkExp = await reqJson("GET", "/api/admin/backup/export", null, admTok);
  assert.strictEqual(bkExp.status, 200);
  assert.ok(Array.isArray(bkExp.data.users) && bkExp.data.users.some((u) => u.name_key === "ishaan_p1"));
  const bkImp = await reqJson("POST", "/api/admin/backup/restore", { snapshot: bkExp.data }, admTok);
  assert.strictEqual(bkImp.status, 200);
  assert.strictEqual(bkImp.data.ok, true);

  const cloudBackup = require("../lib/cloudBackup");
  const testSqlPath = path.join(testDbDir, "cse306_arena.sqlite");
  const snapB64 = cloudBackup.encodeSnapshotBuffer(testSqlPath);
  const copyPath = path.join(testDbDir, "restored.sqlite");
  const restoredBytes = cloudBackup.applySnapshotBase64(snapB64, copyPath);
  assert.ok(restoredBytes > 10000);

  // Device Fingerprint, Device/IP Banning, Guest-Lock & Auto-Ban Slurs tests
  const devPresence = await reqJson(
    "POST",
    "/api/presence",
    { clientId: "c-dev1", playerName: "NuisanceGuest", activity: "Testing FP" },
    null,
    { "X-Device-Id": "fp-nuisance0001" }
  );
  assert.strictEqual(devPresence.status, 200);

  const guestChatOk = await reqJson(
    "POST",
    "/api/chat",
    { playerName: "NuisanceGuest", room: "general", message: "hello class!", acceptedTerms: true },
    null,
    { "X-Device-Id": "fp-nuisance0001" }
  );
  assert.strictEqual(guestChatOk.status, 200);

  // Ban device fp-nuisance0001
  const devBanRes = await reqJson(
    "POST",
    "/api/admin/bans/device",
    { deviceId: "fp-nuisance0001", banned: true, reason: "Test nuisance ban", targetName: "NuisanceGuest" },
    admTok
  );
  assert.strictEqual(devBanRes.status, 200);
  assert.ok(devBanRes.data.bans.devices.some((d) => d.deviceId === "fp-nuisance0001"));

  // Banned device cannot post guest chat, login, or ping presence
  const blockedGuestChat = await reqJson(
    "POST",
    "/api/chat",
    { playerName: "FreshAlias", room: "general", message: "evading ban?", acceptedTerms: true },
    null,
    { "X-Device-Id": "fp-nuisance0001" }
  );
  assert.strictEqual(blockedGuestChat.status, 403, "Banned device must be blocked even with a fresh guest alias");

  const devBlockedLogin = await reqJson(
    "POST",
    "/api/auth/login",
    { username: "ishaan_p1", password: "secret123" },
    null,
    { "X-Device-Id": "fp-nuisance0001" }
  );
  assert.strictEqual(devBlockedLogin.status, 403, "Banned device must be blocked from signing in");

  const cleanDeviceLogin = await reqJson(
    "POST",
    "/api/auth/login",
    { username: "ishaan_p1", password: "secret123" },
    null,
    { "X-Device-Id": "fp-cleandev9999" }
  );
  assert.strictEqual(cleanDeviceLogin.status, 200, "Clean device must still be able to sign in");

  // Unban device & restore access
  const devUnbanRes = await reqJson("POST", "/api/admin/bans/device", { deviceId: "fp-nuisance0001", banned: false }, admTok);
  assert.strictEqual(devUnbanRes.status, 200);
  assert.ok(!devUnbanRes.data.bans.devices.some((d) => d.deviceId === "fp-nuisance0001"));

  // Admin IP ban/unban endpoint check
  const ipBanRes = await reqJson("POST", "/api/admin/bans/ip", { ip: "203.0.113.55", banned: true, reason: "Test IP ban" }, admTok);
  assert.strictEqual(ipBanRes.status, 200);
  assert.ok(ipBanRes.data.bans.ips.some((x) => x.ip === "203.0.113.55"));
  const ipUnbanRes = await reqJson("POST", "/api/admin/bans/ip", { ip: "203.0.113.55", banned: false }, admTok);
  assert.strictEqual(ipUnbanRes.status, 200);
  assert.ok(!ipUnbanRes.data.bans.ips.some((x) => x.ip === "203.0.113.55"));

  // Security Settings: Guest-Lock on Chat & 1v1 Battles
  const lockOn = await reqJson(
    "POST",
    "/api/admin/security-settings",
    { requireAuthChat: true, requireAuthBattles: true, autoBanSlurs: true },
    admTok
  );
  assert.strictEqual(lockOn.status, 200);
  assert.strictEqual(lockOn.data.securitySettings.requireAuthChat, true);
  assert.strictEqual(lockOn.data.securitySettings.requireAuthBattles, true);

  const guestLockedChat = await reqJson(
    "POST",
    "/api/chat",
    { playerName: "UnregStudent", room: "general", message: "guest msg", acceptedTerms: true },
    null,
    { "X-Device-Id": "fp-cleandev9999" }
  );
  assert.strictEqual(guestLockedChat.status, 403, "Guest chat must be rejected when requireAuthChat is enabled");

  const guestLockedBattle = await reqJson(
    "POST",
    "/api/battles/create",
    { playerName: "UnregStudent", mode: "theory", count: 4 },
    null,
    { "X-Device-Id": "fp-cleandev9999" }
  );
  assert.strictEqual(guestLockedBattle.status, 403, "Guest 1v1 creation must be rejected when requireAuthBattles is enabled");

  const regChatOk = await reqJson(
    "POST",
    "/api/chat",
    { room: "general", message: "registered message while guest-locked", acceptedTerms: true },
    regB.data.token,
    { "X-Device-Id": "fp-cleandev9999" }
  );
  assert.strictEqual(regChatOk.status, 200, "Signed-in student must still post when requireAuthChat is enabled");

  // Auto-ban repeat slur offenders after 3 hits, warning with remaining chances on strikes 1 & 2, AND preserving every attempt in admin flag details
  await reqJson("POST", "/api/admin/security-settings", { requireAuthChat: false, requireAuthBattles: false, autoBanSlurs: true }, admTok);
  const slurPhrases = ["slur attempt fu*di 1", "slur attempt l*n 2", "slur attempt bc 3"];
  for (let i = 0; i < 3; i++) {
    const slurTry = await reqJson(
      "POST",
      "/api/chat",
      { playerName: "SlurTester", room: "general", message: slurPhrases[i], acceptedTerms: true },
      null,
      { "X-Device-Id": "fp-slurbot999" }
    );
    if (i < 2) {
      assert.strictEqual(slurTry.status, 400);
      assert.strictEqual(slurTry.data.strikesUsed, i + 1);
      assert.strictEqual(slurTry.data.chancesRemaining, 2 - i);
      assert.ok(slurTry.data.error.includes(`${2 - i} more chance`), `Strike ${i + 1} error must mention remaining chances`);
    } else {
      assert.strictEqual(slurTry.status, 403);
      assert.strictEqual(slurTry.data.autoBanned, true);
      assert.strictEqual(slurTry.data.chancesRemaining, 0);
    }
  }
  const ovSlurHistory = await reqJson("GET", "/api/admin/overview", null, admTok);
  const slurBotFlag = (ovSlurHistory.data.suspiciousFlags || []).find((f) => f.deviceId === "fp-slurbot999" && f.flagType === "slur_abuse");
  assert.ok(slurBotFlag && slurBotFlag.hitCount >= 3, "Slur abuse flag must track hit count");
  assert.ok(slurBotFlag.details.includes("fu*di 1") && slurBotFlag.details.includes("l*n 2"), "Suspicious flag must keep earlier slur attempts instead of overwriting with only the last message");
  const chatStrikeCheck = await reqJson("GET", "/api/chat?room=general&limit=5", null, null, { "X-Device-Id": "fp-slurbot999" });
  assert.strictEqual(chatStrikeCheck.status, 200);
  assert.strictEqual(chatStrikeCheck.data.strikeStatus.strikesUsed, 3);
  assert.strictEqual(chatStrikeCheck.data.strikeStatus.chancesRemaining, 0);
  const afterAutoBan = await reqJson(
    "POST",
    "/api/chat",
    { playerName: "SlurTester", room: "general", message: "clean message now", acceptedTerms: true },
    null,
    { "X-Device-Id": "fp-slurbot999" }
  );
  assert.strictEqual(afterAutoBan.status, 403, "Auto-ban must block device after 3 slur blocks");

  const ovAfter = await reqJson("GET", "/api/admin/overview", null, admTok);
  assert.ok(ovAfter.data.bans.devices.some((d) => d.deviceId === "fp-slurbot999"));
  assert.ok(ovAfter.data.securitySettings.autoBanSlurs === true);

  // Verify Chat Anti-Spam Guardrails (4/10s, 10/1m, 50/30m quotas + harmless students uninterrupted)
  for (let m = 0; m < 4; m++) {
    const okMsg = await reqJson(
      "POST",
      "/api/chat",
      { playerName: "SpamGuardGuest", room: "general", message: `Study question #${m + 1} on OSPF timers`, acceptedTerms: true },
      null,
      { "X-Device-Id": "fp-spamguard01" }
    );
    assert.strictEqual(okMsg.status, 200);
    assert.strictEqual(okMsg.data.chatQuota.used1m, m + 1);
    assert.strictEqual(okMsg.data.chatQuota.remaining30m, 50 - (m + 1));
  }
  const burstBlocked = await reqJson(
    "POST",
    "/api/chat",
    { playerName: "SpamGuardGuest", room: "general", message: "Study question #5 too fast", acceptedTerms: true },
    null,
    { "X-Device-Id": "fp-spamguard01" }
  );
  assert.strictEqual(burstBlocked.status, 429, "5th message in 10s must trigger chat spam guardrail");
  assert.ok(burstBlocked.data.chatQuota && burstBlocked.data.chatQuota.limits.per1m === 10 && burstBlocked.data.chatQuota.limits.per30m === 50);

  // Admin real-time SSE alert stream check
  const sseChunks = [];
  const adminSseReq = http.get({
    hostname: "127.0.0.1",
    port,
    path: `/api/admin/stream?token=${encodeURIComponent(admTok)}`,
  });
  await new Promise((resolve, reject) => {
    adminSseReq.on("response", (res) => {
      assert.strictEqual(res.statusCode, 200);
      res.on("data", (buf) => sseChunks.push(buf.toString("utf8")));
      resolve();
    });
    adminSseReq.on("error", reject);
  });

  // User-to-User Reporting (Guest -> Guest from Chat, and Registered -> Guest) + spike escalation
  const selfRep = await reqJson(
    "POST",
    "/api/report-user",
    { reporterName: "ReporterOne", targetName: "ReporterOne", reason: "other" },
    null,
    { "X-Device-Id": "fp-reporter01" }
  );
  assert.strictEqual(selfRep.status, 400, "Must not allow self-reporting");

  const repGuest1 = await reqJson(
    "POST",
    "/api/report-user",
    {
      reporterName: "ReporterOne",
      targetName: "NuisanceGuest",
      reason: "slurs-harassment",
      source: "chat",
      chatMessageId: guestChatOk.data.message.id,
      details: "Harassing classmates in chat",
    },
    null,
    { "X-Device-Id": "fp-reporter01" }
  );
  assert.strictEqual(repGuest1.status, 200);
  assert.strictEqual(repGuest1.data.report.targetDeviceId, "fp-nuisance0001");
  assert.strictEqual(repGuest1.data.report.evidenceSnippet, "hello class!");

  const repReg2 = await reqJson(
    "POST",
    "/api/report-user",
    {
      targetName: "NuisanceGuest",
      reason: "spam-flood",
      source: "profile",
      details: "Flooding chat and lobby",
    },
    regB.data.token,
    { "X-Device-Id": "fp-reporter02" }
  );
  assert.strictEqual(repReg2.status, 200);

  // Multi-account device hopping detection across 3 identities sharing one device
  for (const uname of ["ishaan_p1", "rohit_p2"]) {
    const lRes = await reqJson(
      "POST",
      "/api/auth/login",
      { username: uname, password: "secret123" },
      null,
      { "X-Device-Id": "fp-shareddev7" }
    );
    assert.strictEqual(lRes.status, 200);
  }
  const hopperPres = await reqJson(
    "POST",
    "/api/presence",
    { clientId: "c-hopper1", playerName: "HopperGuest", activity: "Testing Hop" },
    null,
    { "X-Device-Id": "fp-shareddev7" }
  );
  assert.strictEqual(hopperPres.status, 200);

  // Bot-like solve speed detection (5 rapid <1500ms correct solves)
  const botSet = await reqJson("POST", "/api/sets/generate", { units: ["unit-1"], count: 5, mode: "theory" });
  for (const q of botSet.data.questions) {
    const peek = await reqJson(
      "POST",
      "/api/sets/check-answer",
      {
        setId: botSet.data.setId,
        seed: botSet.data.seed,
        questionId: q.id,
        answer: "",
        elapsedMs: 320,
        recordScore: false,
      },
      null,
      { "X-Device-Id": "fp-speedbot1" }
    );
    await reqJson(
      "POST",
      "/api/sets/check-answer",
      {
        setId: botSet.data.setId,
        seed: botSet.data.seed,
        questionId: q.id,
        answer: peek.data.correctAnswer,
        playerName: "SpeedBotGuest",
        elapsedMs: 320,
        recordScore: true,
      },
      null,
      { "X-Device-Id": "fp-speedbot1" }
    );
  }

  await new Promise((r) => setTimeout(r, 120));
  adminSseReq.destroy();
  const joinedSse = sseChunks.join("");
  assert.ok(joinedSse.includes("event: admin_alert"), "Admin SSE stream must deliver real-time admin_alert events");

  const ovAlerts = await reqJson("GET", "/api/admin/overview", null, admTok);
  assert.ok(ovAlerts.data.userReports.some((r) => r.targetName === "NuisanceGuest"));
  const flagTypes = new Set(ovAlerts.data.suspiciousFlags.map((f) => f.flagType));
  assert.ok(flagTypes.has("ban_evasion"), "Ban evasion attempt must be flagged");
  assert.ok(flagTypes.has("slur_abuse"), "Slur abuse attempt must be flagged");
  assert.ok(flagTypes.has("community_report_spike"), "Multiple reports against same target must trigger community_report_spike flag");
  assert.ok(flagTypes.has("multi_account_device"), "3+ accounts on one device must trigger multi_account_device flag");
  assert.ok(flagTypes.has("bot_speed_solve"), "5+ rapid <1.5s answers must trigger bot_speed_solve flag");

  const firstRep = ovAlerts.data.userReports[0];
  const repStatusRes = await reqJson("POST", "/api/admin/user-reports/status", { id: firstRep.id, action: "resolved" }, admTok);
  assert.strictEqual(repStatusRes.status, 200);
  assert.strictEqual(repStatusRes.data.status, "resolved");

  const firstFlag = ovAlerts.data.suspiciousFlags[0];
  const flagStatusRes = await reqJson("POST", "/api/admin/suspicious-flags/status", { id: firstFlag.id, action: "reviewed" }, admTok);
  assert.strictEqual(flagStatusRes.status, 200);
  assert.strictEqual(flagStatusRes.data.status, "reviewed");

  const bkWithAlerts = await reqJson("GET", "/api/admin/backup/export", null, admTok);
  assert.ok(Array.isArray(bkWithAlerts.data.user_reports) && bkWithAlerts.data.user_reports.length >= 2);
  assert.ok(Array.isArray(bkWithAlerts.data.suspicious_flags) && bkWithAlerts.data.suspicious_flags.length >= 4);

  // Verify grouped audit trails, IP change tracking, linked aliases & admin export endpoints
  assert.ok(Array.isArray(ovAlerts.data.groupedAuthLogs) && ovAlerts.data.groupedAuthLogs.length > 0, "Admin overview must provide groupedAuthLogs");

  // Simulate multi-IP logins for ishaan_p1 via X-Forwarded-For to verify IP change detection in dossier
  const loginIp1 = await reqJson("POST", "/api/auth/login", { username: "ishaan_p1", password: "secret123" }, null, {
    "X-Forwarded-For": "198.51.100.10",
    "X-Device-Id": "fp-ishaan-ipcheck",
  });
  assert.strictEqual(loginIp1.status, 200);
  const loginIp2 = await reqJson("POST", "/api/auth/login", { username: "ishaan_p1", password: "secret123" }, null, {
    "X-Forwarded-For": "203.0.113.42",
    "X-Device-Id": "fp-ishaan-ipcheck",
  });
  assert.strictEqual(loginIp2.status, 200);

  const extDossier = await reqJson("GET", "/api/admin/users/ishaan_p1", null, admTok);
  assert.strictEqual(extDossier.status, 200);
  assert.ok(Array.isArray(extDossier.data.ipHistory) && extDossier.data.ipHistory.length >= 2, "Extensive dossier must track distinct IPs");
  assert.ok(Array.isArray(extDossier.data.ipChanges) && extDossier.data.ipChanges.length >= 1, "Extensive dossier must detect IP changes");
  assert.ok(
    extDossier.data.ipChanges.some((c) => c.fromIp === "198.51.100.10" && c.toIp === "203.0.113.42"),
    "IP change transition must record fromIp -> toIp"
  );
  assert.ok(Array.isArray(extDossier.data.timeline) && extDossier.data.timeline.length >= 4, "Dossier timeline must merge user activity");

  const hopperDossier = await reqJson("GET", "/api/admin/users/rohit_p2", null, admTok);
  assert.strictEqual(hopperDossier.status, 200);
  assert.ok(
    (hopperDossier.data.linkedAccounts || []).some((la) => la.nameKey === "ishaan_p1" || la.nameKey === "hopperguest"),
    "Dossier must surface linked aliases sharing the same device ID"
  );

  // Verify Export endpoints (require admin token & emit valid JSON/CSV)
  const unauthExp = await reqJson("GET", "/api/admin/users/ishaan_p1/export?format=json");
  assert.strictEqual(unauthExp.status, 401);
  const jsonExp = await reqJson("GET", "/api/admin/users/ishaan_p1/export?format=json", null, admTok);
  assert.strictEqual(jsonExp.status, 200);
  assert.strictEqual(jsonExp.data.user.nameKey, "ishaan_p1");

  const csvStatusAndBody = await new Promise((resolve, reject) => {
    http.get(
      { hostname: "127.0.0.1", port, path: "/api/admin/users/ishaan_p1/export?format=csv", headers: { Authorization: `Bearer ${admTok}` } },
      (res) => {
        let out = "";
        res.on("data", (c) => (out += c));
        res.on("end", () => resolve({ status: res.statusCode, body: out }));
      }
    ).on("error", reject);
  });
  assert.strictEqual(csvStatusAndBody.status, 200);
  assert.ok(csvStatusAndBody.body.includes("TimestampISO") && csvStatusAndBody.body.includes("203.0.113.42"));

  const allCsv = await new Promise((resolve, reject) => {
    http.get(
      { hostname: "127.0.0.1", port, path: "/api/admin/users/export?format=csv", headers: { Authorization: `Bearer ${admTok}` } },
      (res) => {
        let out = "";
        res.on("data", (c) => (out += c));
        res.on("end", () => resolve({ status: res.statusCode, body: out }));
      }
    ).on("error", reject);
  });
  assert.strictEqual(allCsv.status, 200);
  assert.ok(allCsv.body.includes("Username") && allCsv.body.includes("ishaan_p1"));

  // Verify Multi-IP & Flagged admin directory filters + feedback export
  const multiIpUsers = await reqJson("GET", "/api/admin/users?filter=multi_ip", null, admTok);
  assert.strictEqual(multiIpUsers.status, 200);
  assert.ok(multiIpUsers.data.users.some((u) => u.nameKey === "ishaan_p1"));

  const flaggedUsers = await reqJson("GET", "/api/admin/users?filter=flagged", null, admTok);
  assert.strictEqual(flaggedUsers.status, 200);
  assert.ok(Array.isArray(flaggedUsers.data.users));

  const fbCsv = await new Promise((resolve, reject) => {
    http.get(
      { hostname: "127.0.0.1", port, path: "/api/admin/feedback/export?format=csv", headers: { Authorization: `Bearer ${admTok}` } },
      (res) => {
        let out = "";
        res.on("data", (c) => (out += c));
        res.on("end", () => resolve({ status: res.statusCode, body: out }));
      }
    ).on("error", reject);
  });
  assert.strictEqual(fbCsv.status, 200);
  assert.ok(fbCsv.body.includes("SubmittedBy") && fbCsv.body.includes("OSI Layers"));

  // Verify comprehensive question quality, full syllabus coverage, stratified unit balancing, and keyword meme mapping
  const teacherBank = require("../data/teacher_bank.json");
  const syllabus = require("../data/syllabus.json");
  const memesCatalog = require("../data/memes_catalog.json");
  const allStatic = [...CURATED_QUESTIONS, ...teacherBank];
  assert.ok(CURATED_QUESTIONS.length >= 210, `Expected 210+ curated questions, got ${CURATED_QUESTIONS.length}`);
  assert.strictEqual(teacherBank.length, 300, "Teacher 300 bank preserved");
  const badExplanations = allStatic.filter(
    (q) => !q.explanation || q.explanation.length < 30 || /matches the stated networking function/i.test(q.explanation)
  );
  assert.strictEqual(badExplanations.length, 0, "Zero generic or short explanations allowed");

  // Every syllabus subtopic across Units 1-6 and Practicals must have >=2 questions
  const allSearchable = allStatic.map((q) => `${q.unit} ${q.topic} ${q.prompt} ${q.answer} ${q.explanation}`.toLowerCase());
  const stopWords = new Set(["with","from","into","over","based","type","types","using","and","the","for","lab","layer","layers","network","networks","protocol","protocols","packet","packets","method","methods","concept","concepts","introduction","overview","basics","uses","their","model","control","data","services"]);
  for (const u of syllabus.units || []) {
    for (const sec of u.sections || []) {
      for (const topic of sec.topics || []) {
        const words = String(topic).toLowerCase().replace(/[()\/,-:]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !stopWords.has(w));
        const hits = allSearchable.filter((txt) => words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}`, "i").test(txt))).length;
        assert.ok(hits >= 2, `Syllabus topic "${topic}" in ${u.id} needs >=2 questions, got ${hits}`);
      }
    }
  }

  // Memes catalog integrity & keyword coverage
  assert.ok(memesCatalog.length >= 250, `Expected 250+ memes in catalog, got ${memesCatalog.length}`);
  for (const m of memesCatalog) {
    assert.ok(Array.isArray(m.keywords) && m.keywords.length >= 4, `Meme ${m.url} must define keywords array`);
    const fileOnDisk = path.join(__dirname, "../public", m.url.replace(/^\/+/, ""));
    assert.ok(fs.existsSync(fileOnDisk), `Meme asset missing on disk: ${fileOnDisk}`);
  }

  // Stratified unit balancing via HTTP /api/sets/generate
  const sixUnits = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6"];
  const bal12Res = await reqJson("POST", "/api/sets/generate", {
    units: sixUnits,
    difficulty: "mixed",
    count: 12,
    mode: "lpu-exam",
    seed: "STRATA12",
  });
  assert.strictEqual(bal12Res.status, 200);
  const c12 = {};
  for (const q of bal12Res.data.questions) c12[q.unit] = (c12[q.unit] || 0) + 1;
  for (const u of sixUnits) {
    assert.strictEqual(c12[u], 2, `12 questions across 6 units must give 2 for ${u}, got ${c12[u]}`);
  }

  const bal10Res = await reqJson("POST", "/api/sets/generate", {
    units: sixUnits,
    difficulty: "mixed",
    count: 10,
    mode: "lpu-exam",
    seed: "STRATA10",
  });
  assert.strictEqual(bal10Res.status, 200);
  const c10 = {};
  const m10 = new Set();
  for (const q of bal10Res.data.questions) {
    c10[q.unit] = (c10[q.unit] || 0) + 1;
    if (q.meme && q.meme.url) m10.add(q.meme.url);
  }
  for (const u of sixUnits) {
    assert.ok(c10[u] >= 1 && c10[u] <= 2, `10 questions across 6 units must give 1-2 for ${u}, got ${c10[u]}`);
  }
  assert.strictEqual(m10.size, 10, "All 10 questions in a generated set must get distinct keyword-matched memes");

  // Proportional topic spread inside a single unit (never clustered on 1 subtopic)
  const u2Set = await reqJson("POST", "/api/sets/generate", {
    units: ["unit-2"],
    difficulty: "mixed",
    count: 10,
    mode: "lpu-exam",
    seed: "TOPICU2",
  });
  assert.strictEqual(u2Set.status, 200);
  const u2Topics = new Set(u2Set.data.questions.map((q) => String(q.topic || "").toLowerCase().slice(0, 14)));
  assert.ok(u2Topics.size >= 7, `Single-unit 10-question quiz must spread proportionally across >=7 topics, got ${u2Topics.size}`);

  // All 7 units with count=14 gives exact 2 questions per unit (including practicals)
  const sevenUnits = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"];
  const bal14Res = await reqJson("POST", "/api/sets/generate", {
    units: sevenUnits,
    difficulty: "mixed",
    count: 14,
    mode: "lpu-exam",
    seed: "STRATA14",
  });
  assert.strictEqual(bal14Res.status, 200);
  const c14 = {};
  for (const q of bal14Res.data.questions) c14[q.unit] = (c14[q.unit] || 0) + 1;
  for (const u of sevenUnits) {
    assert.strictEqual(c14[u], 2, `14 questions across 7 units must give exact 2 for ${u}, got ${c14[u]}`);
  }

  console.log("   Auth, Formulas, Ranked Matchmaking, ELO, Feedback, Admin Console, Device/IP Bans, Guest-Lock, User Reports, Suspicious Flags, Balanced Unit/Topic Distribution & Keyword Meme Matching tests passed!");
}

runHttpTests()
  .then(() => {
    srv.kill();
    fs.rmSync(testDbDir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    srv.kill();
    fs.rmSync(testDbDir, { recursive: true, force: true });
    process.exit(1);
  });
