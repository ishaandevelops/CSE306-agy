const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { generateQuestionSet, gradeAnswer } = require("../lib/questionEngine");
const { evaluateCliCommand, LAB_MISSIONS } = require("../lib/labSimulator");

console.log("1. Testing deterministic question generation across all units...");
const units = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"];
for (const u of units) {
  const s1 = generateQuestionSet({ units: [u], count: 8, seed: "TEST-SEED-1" });
  const s2 = generateQuestionSet({ units: [u], count: 8, seed: "TEST-SEED-1" });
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
console.log("   All unit generators & graders passed!");

console.log("2. Testing CLI lab evaluator...");
for (const cmd of ["ipconfig", "arp -a", "ping 192.168.10.1", "tracert 8.8.8.8", "nslookup forouzan.edu", "router rip", "version 2", "ipv6 unicast-routing"]) {
  const res = evaluateCliCommand(cmd);
  assert.ok(res.output && !res.output.startsWith("% Unknown"), `Command failed: ${cmd}`);
}
assert.ok(LAB_MISSIONS.length >= 4);
console.log("   CLI lab evaluator passed!");

console.log("3. Testing live HTTP API, SQLite persistence & SSE broadcast...");
const testDbDir = "/tmp/cse306_test_db_" + Date.now();
const port = 3456;
const srv = spawn("node", ["server.js"], {
  cwd: path.join(__dirname, ".."),
  env: { ...process.env, PORT: String(port), DB_DIR: testDbDir },
  stdio: ["ignore", "pipe", "pipe"],
});

function reqJson(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers: payload
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(data) });
          } catch (e) {
            reject(new Error(`Bad JSON (${res.statusCode}): ${data}`));
          }
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runHttpTests() {
  await new Promise((r) => setTimeout(r, 600));
  const health = await reqJson("GET", "/api/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.data.ok, true);

  const syl = await reqJson("GET", "/api/syllabus");
  assert.strictEqual(syl.data.syllabus.units.length, 6);
  assert.strictEqual(syl.data.chapters.length, 13);

  const tb = await reqJson("GET", "/api/textbook-questions?unit=unit-3&limit=10");
  assert.ok(tb.data.total > 50);

  const glo = await reqJson("GET", "/api/glossary?q=hamming");
  assert.ok(glo.data.total >= 1);

  // Listen to SSE for live leaderboard event
  let sseReceivedLeaderboard = false;
  const sseReq = http.get(`http://127.0.0.1:${port}/api/stream`, (res) => {
    res.on("data", (chunk) => {
      const s = chunk.toString();
      if (s.includes("event: leaderboard")) sseReceivedLeaderboard = true;
    });
  });

  const gen = await reqJson("POST", "/api/sets/generate", {
    units: ["unit-2", "unit-3"],
    count: 5,
    difficulty: "mixed",
    seed: "LIVE-TEST",
  });
  assert.strictEqual(gen.status, 200);
  assert.strictEqual(gen.data.questions.length, 5);
  assert.strictEqual(gen.data.questions[0].answer, undefined, "Client payload must not leak answers!");

  // Submit set
  const sub = await reqJson("POST", "/api/sets/submit", {
    setId: gen.data.setId,
    seed: gen.data.seed,
    playerName: "AliceTest",
    answers: { [gen.data.questions[0].id]: "wrong" },
    elapsedMs: 12000,
  });
  assert.strictEqual(sub.status, 200);
  assert.strictEqual(sub.data.totalCount, 5);

  await new Promise((r) => setTimeout(r, 200));
  assert.strictEqual(sseReceivedLeaderboard, true, "SSE must broadcast leaderboard update on submit!");

  const lb = await reqJson("GET", "/api/leaderboard");
  assert.ok(lb.data.leaderboard.some((p) => p.name === "AliceTest"));

  sseReq.destroy();
  console.log("   Live HTTP + SQLite + SSE tests passed!");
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
