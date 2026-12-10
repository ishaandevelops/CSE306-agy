const state = {
  clientId: localStorage.getItem("cse306_client_id") || "c-" + Math.random().toString(36).slice(2, 10),
  playerName: localStorage.getItem("cse306_player_name") || "Student-" + Math.floor(100 + Math.random() * 899),
  masteredTopics: JSON.parse(localStorage.getItem("cse306_mastered") || "{}"),
  completedLabs: JSON.parse(localStorage.getItem("cse306_labs_done") || "{}"),
  syllabus: null,
  chapters: [],
  leaderboard: [],
  events: [],
  presence: { onlineCount: 1, users: [] },
  stats: {},
  // Active Quiz
  quiz: null, // { setId, seed, questions, evalMode, idx, answers, feedback, sessionScore, startedAt, qStartedAt, submitted }
  timerInterval: null,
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
  missionProgress: {}, // missionId -> Set of matched commands
};
localStorage.setItem("cse306_client_id", state.clientId);
localStorage.setItem("cse306_player_name", state.playerName);

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function relTime(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 10) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

const API_BASE = String(window.NETLAB_API_BASE || "").replace(/\/+$/, "");

async function api(url, opts = {}) {
  const fullUrl = url.startsWith("http") ? url : `${API_BASE}${url}`;
  const res = await fetch(fullUrl, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// ==================== NAVIGATION & PLAYER ====================
function switchTab(tabId) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabId}`));
  sendPresence(`In ${tabId}`);
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
});

function renderPlayerHeader() {
  const name = state.playerName;
  document.getElementById("player-name-display").textContent = name;
  document.getElementById("player-avatar").textContent = name.charAt(0).toUpperCase();
  const me = state.leaderboard.find((p) => p.name.toLowerCase() === name.toLowerCase());
  const pts = me ? me.totalScore : 0;
  const streak = me ? me.currentStreak : 0;
  document.getElementById("player-score-display").textContent = `${pts} pts • 🔥${streak}`;
}

const nameModal = document.getElementById("name-modal");
const nameInput = document.getElementById("name-modal-input");
document.getElementById("change-name-btn").addEventListener("click", () => {
  nameInput.value = state.playerName;
  nameModal.classList.remove("hidden");
  nameInput.focus();
});
document.getElementById("name-modal-cancel").addEventListener("click", () => nameModal.classList.add("hidden"));
document.getElementById("name-modal-save").addEventListener("click", () => {
  const val = nameInput.value.trim().slice(0, 28);
  if (val) {
    state.playerName = val;
    localStorage.setItem("cse306_player_name", val);
    renderPlayerHeader();
    renderLeaderboard();
    sendPresence("Updated profile");
  }
  nameModal.classList.add("hidden");
});

// ==================== REAL-TIME SSE & PRESENCE ====================
async function sendPresence(activity = "Practicing CSE306") {
  try {
    await api("/api/presence", {
      method: "POST",
      body: JSON.stringify({ clientId: state.clientId, playerName: state.playerName, activity }),
    });
  } catch {
    // ignore background heartbeat errors
  }
}

function connectSSE() {
  const dot = document.getElementById("sse-dot");
  const es = new EventSource(`${API_BASE}/api/stream`);

  es.onopen = () => {
    dot.classList.remove("offline");
  };
  es.onerror = () => {
    dot.classList.add("offline");
  };

  es.addEventListener("init", (e) => {
    const data = JSON.parse(e.data);
    state.leaderboard = data.leaderboard || [];
    state.events = data.events || [];
    state.presence = data.presence || { onlineCount: 1, users: [] };
    state.stats = data.stats || {};
    renderAllLiveViews();
  });

  es.addEventListener("leaderboard", (e) => {
    const data = JSON.parse(e.data);
    if (data.leaderboard) state.leaderboard = data.leaderboard;
    if (data.stats) state.stats = data.stats;
    if (data.event) {
      state.events = [data.event, ...state.events].slice(0, 30);
    }
    renderAllLiveViews();
  });

  es.addEventListener("presence", (e) => {
    state.presence = JSON.parse(e.data);
    renderPresence();
  });
}

function renderPresence() {
  document.getElementById("online-count").textContent = `${state.presence.onlineCount || 1} online`;
  const box = document.getElementById("presence-users");
  if (!box) return;
  const users = state.presence.users || [];
  box.innerHTML = users.length
    ? users.map((u) => `<span class="presence-tag">🟢 ${escHtml(u.name)} — ${escHtml(u.activity)}</span>`).join("")
    : `<span class="muted">You are connected live.</span>`;
}

function renderAllLiveViews() {
  renderPlayerHeader();
  renderPresence();
  renderLeaderboard();
  renderTicker();
}

function renderTicker() {
  const el = document.getElementById("live-ticker");
  if (!state.events.length) {
    el.textContent = "Live scoreboard ready — solve a question or finish a set to appear live!";
    return;
  }
  const latest = state.events[0];
  el.innerHTML = `<strong>${escHtml(latest.playerName)}</strong> ${escHtml(latest.summary)} <span class="muted">(${relTime(latest.createdAt)})</span>`;
}

function renderLeaderboard() {
  // Mini board
  const mini = document.getElementById("mini-leaderboard");
  const top5 = state.leaderboard.slice(0, 6);
  mini.innerHTML = top5.length
    ? top5
        .map((p) => {
          const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
          return `<div class="mini-row ${isMe ? "me" : ""}">
            <span><strong>#${p.rank}</strong> ${escHtml(p.name)}</span>
            <span><strong>${p.totalScore}</strong> pts <small class="muted">(${p.accuracy}%)</small></span>
          </div>`;
        })
        .join("")
    : `<p class="muted">No scores yet. Be the first on the board!</p>`;

  // Full board
  const tbody = document.getElementById("full-leaderboard-body");
  tbody.innerHTML = state.leaderboard.length
    ? state.leaderboard
        .map((p) => {
          const isMe = p.name.toLowerCase() === state.playerName.toLowerCase();
          return `<tr class="${isMe ? "me" : ""}">
            <td>#${p.rank}</td>
            <td><strong>${escHtml(p.name)}</strong> ${isMe ? '<span class="q-tag">YOU</span>' : ""}</td>
            <td><strong>${p.totalScore}</strong></td>
            <td>${p.questionsSolved}/${p.questionsAttempted}</td>
            <td>${p.accuracy}%</td>
            <td>🔥 ${p.bestStreak}</td>
            <td>${p.setsCompleted}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="7" class="muted">No live scores recorded yet.</td></tr>`;

  // Global stats
  const s = state.stats || {};
  document.getElementById("global-stats-row").innerHTML = `
    <span class="stat-badge">Users: <strong>${s.totalPlayers || 0}</strong></span>
    <span class="stat-badge">Solved: <strong>${s.totalSolved || 0}</strong></span>
    <span class="stat-badge">Sets Done: <strong>${s.totalSetsCompleted || 0}</strong></span>
  `;

  // Live Feed
  const feed = document.getElementById("live-feed-list");
  feed.innerHTML = state.events
    .map(
      (ev) => `<div class="feed-item ${ev.eventType === "set_completed" ? "set" : ""}">
      <strong>${escHtml(ev.playerName)}</strong> ${escHtml(ev.summary)}
      <div class="muted" style="font-size:0.75rem">${relTime(ev.createdAt)}</div>
    </div>`
    )
    .join("");
}

// ==================== QUESTION GENERATOR & QUIZ ARENA ====================
function getSelectedGenUnits() {
  return Array.from(document.querySelectorAll("#gen-units input:checked")).map((i) => i.value);
}

async function startGeneratedSet(loadExisting = false) {
  const units = getSelectedGenUnits();
  if (!units.length) {
    alert("Please select at least one CSE306 unit.");
    return;
  }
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
  sendPresence(`Taking Set ${data.seed}`);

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
  if (!seed) return alert("Enter a Set Code (e.g. CN-4F8A12) to join.");
  startGeneratedSet(true);
});

document.getElementById("copy-seed-btn").addEventListener("click", () => {
  if (!state.quiz) return;
  navigator.clipboard?.writeText(state.quiz.seed);
  document.getElementById("copy-seed-btn").textContent = "Copied!";
  setTimeout(() => (document.getElementById("copy-seed-btn").textContent = "Copy Set Code"), 1500);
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
  const q = state.quiz.questions[state.quiz.idx];
  state.quiz.showHint[q.id] = true;
  renderActiveQuestion();
});

async function checkCurrentQuestion() {
  const quiz = state.quiz;
  if (!quiz) return;
  const q = quiz.questions[quiz.idx];
  const ans = quiz.answers[q.id];
  if (!ans || !String(ans).trim()) {
    alert("Select or type an answer first.");
    return;
  }
  const elapsedMs = Date.now() - quiz.qStartedAt;
  const res = await api("/api/sets/check-answer", {
    method: "POST",
    body: JSON.stringify({
      setId: quiz.setId,
      seed: quiz.seed,
      questionId: q.id,
      answer: ans,
      playerName: state.playerName,
      elapsedMs,
      recordScore: true,
    }),
  });
  quiz.feedback[q.id] = res;
  quiz.sessionScore += res.pointsAwarded || 0;
  renderActiveQuestion();
}

document.getElementById("check-q-btn").addEventListener("click", checkCurrentQuestion);

document.getElementById("submit-exam-btn").addEventListener("click", async () => {
  const quiz = state.quiz;
  if (!quiz || quiz.submitted) return;
  const elapsedMs = Date.now() - quiz.startedAt;
  const alreadyChecked = quiz.evalMode === "instant" && Object.keys(quiz.feedback).length === quiz.questions.length;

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
  const sumEl = document.getElementById("quiz-summary");
  sumEl.classList.remove("hidden");
  sumEl.innerHTML = `
    <div class="feedback-box ${pct >= 60 ? "ok" : "bad"}" style="margin-top:16px">
      <h3>Set ${escHtml(res.seed)} Completed! — ${res.correctCount}/${res.totalCount} (${pct}%)</h3>
      <p>Score: <strong>${res.score}/${res.maxScore}</strong> + Completion Bonus <strong>+${res.completionBonus} pts</strong> • Time: ${fmtTime(res.elapsedMs)}</p>
      <p class="muted">Your result has been broadcast live to the leaderboard.</p>
    </div>
  `;
});

// ==================== SYLLABUS & STUDY HUB ====================
async function loadSyllabus() {
  const data = await api("/api/syllabus");
  state.syllabus = data.syllabus;
  state.chapters = data.chapters;

  // Populate textbook chapter dropdown
  const chSel = document.getElementById("tb-chapter");
  data.chapters.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = String(c.chapter);
    opt.textContent = `Ch ${c.chapter}: ${c.title}`;
    chSel.appendChild(opt);
  });

  // COs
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
        (sec) => `
      <h4 style="margin:10px 0 4px;color:var(--accent)">${escHtml(sec.name)}</h4>
      ${sec.topics
        .map((topic, idx) => {
          const key = `${u.id}:${sec.name}:${idx}`;
          totalTopics++;
          const checked = Boolean(state.masteredTopics[key]);
          if (checked) masteredCount++;
          return `<label class="topic-check">
            <input type="checkbox" data-topic-key="${escHtml(key)}" ${checked ? "checked" : ""} />
            <span>${escHtml(topic)}</span>
          </label>`;
        })
        .join("")}`
      )
      .join("");

    const summariesHtml = chSummaries
      .map(
        (c) => `<details class="summary-details">
        <summary>Forouzan Ch ${c.chapter}: ${escHtml(c.title)} — Textbook Summary</summary>
        ${c.summary.map((p) => `<p>${escHtml(p)}</p>`).join("")}
      </details>`
      )
      .join("");

    return `<div class="card unit-card">
      <div class="card-header">
        <div>
          <h3>${escHtml(u.number)}: ${escHtml(u.title)}</h3>
          <span class="q-tag">${escHtml(u.co.join(", "))} • Chapters ${u.chapters.join(", ")}</span>
        </div>
        <button class="btn-secondary practice-unit-btn" data-practice-unit="${escHtml(u.id)}">Practice Unit</button>
      </div>
      ${sectionsHtml}
      ${summariesHtml}
    </div>`;
  });

  // Practicals card
  const labsHtml = state.syllabus.practicals
    .map(
      (lab) => `
    <div style="margin-bottom:10px">
      <strong style="color:var(--accent)">${escHtml(lab.title)}</strong>
      ${lab.topics
        .map((t, i) => {
          const key = `lab:${lab.id}:${i}`;
          totalTopics++;
          const checked = Boolean(state.masteredTopics[key]);
          if (checked) masteredCount++;
          return `<label class="topic-check">
            <input type="checkbox" data-topic-key="${escHtml(key)}" ${checked ? "checked" : ""} />
            <span>${escHtml(t)}</span>
          </label>`;
        })
        .join("")}
    </div>`
    )
    .join("");

  unitCards.push(`<div class="card unit-card">
    <div class="card-header">
      <div>
        <h3>Practicals &amp; Cisco Packet Tracer Experiments</h3>
        <span class="q-tag">Hands-on CLI, Routing, Servers &amp; IPv6</span>
      </div>
      <button class="btn-secondary" id="open-cli-lab-btn">Open CLI Lab</button>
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
    });
  });

  container.querySelectorAll(".practice-unit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetUnit = btn.dataset.practiceUnit;
      document.querySelectorAll("#gen-units input").forEach((cb) => {
        cb.checked = cb.value === targetUnit;
      });
      switchTab("generator");
      startGeneratedSet(false);
    });
  });

  const openCliBtn = document.getElementById("open-cli-lab-btn");
  if (openCliBtn) openCliBtn.addEventListener("click", () => switchTab("labs"));
}

// ==================== TEXTBOOK BANK & FLASHCARDS ====================
document.querySelectorAll(".subtab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.getElementById("subtab-tb-questions").classList.toggle("hidden", btn.dataset.subtab !== "tb-questions");
    document.getElementById("subtab-tb-flashcards").classList.toggle("hidden", btn.dataset.subtab !== "tb-flashcards");
  });
});

async function loadTextbookQuestions() {
  const unit = document.getElementById("tb-unit").value;
  const chapter = document.getElementById("tb-chapter").value;
  const kind = document.getElementById("tb-kind").value;
  const q = document.getElementById("tb-search").value.trim();

  const params = new URLSearchParams({
    unit,
    chapter,
    kind,
    q,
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

// Flashcards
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

function flipFlashcard() {
  document.getElementById("fc-def").classList.toggle("hidden");
}
document.getElementById("flashcard-box").addEventListener("click", flipFlashcard);
document.getElementById("fc-flip").addEventListener("click", flipFlashcard);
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

// ==================== CLI LAB SIMULATOR & SANDBOX CALCULATORS ====================
async function loadLabMissions() {
  const data = await api("/api/lab/missions");
  state.missions = data.missions;
  if (state.missions.length) {
    state.activeMissionId = state.missions[0].id;
    renderLabMissions();
  }
}

function renderLabMissions() {
  const list = document.getElementById("lab-missions-list");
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
          return `<code style="color:${hit ? "var(--success)" : "var(--muted)"};margin-right:8px">${hit ? "✓" : "○"} ${escHtml(c)}</code>`;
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
  const res = await api("/api/lab/exec", {
    method: "POST",
    body: JSON.stringify({ command: cmd }),
  });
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
      outEl.textContent += `\n🎉 MISSION COMPLETE! +${active.points} pts added to Live Leaderboard.\n`;
      outEl.scrollTop = outEl.scrollHeight;
    }
    renderLabMissions();
  }
});

// Sandbox Calculators
function runCidrCalc() {
  const raw = document.getElementById("calc-cidr-input").value.trim();
  const out = document.getElementById("calc-cidr-out");
  const m = raw.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
  if (!m) {
    out.textContent = "Format: A.B.C.D/prefix (e.g. 192.168.45.77/26)";
    return;
  }
  const octs = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const prefix = Number(m[5]);
  if (octs.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) {
    out.textContent = "Invalid IPv4 octet or prefix (0..32).";
    return;
  }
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
    out.textContent = "Enter binary strings (0 and 1), generator >= 2 bits.";
    return;
  }
  const r = gen.length - 1;
  const work = (data + "0".repeat(r)).split("").map(Number);
  const g = gen.split("").map(Number);
  for (let i = 0; i <= work.length - g.length; i++) {
    if (work[i] === 1) {
      for (let j = 0; j < g.length; j++) work[i + j] ^= g[j];
    }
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
  connectSSE();
  sendPresence("Joined Arena");
  setInterval(() => sendPresence("Active in CSE306 Arena"), 25000);
  await Promise.all([loadSyllabus(), loadTextbookQuestions(), loadFlashcards(), loadLabMissions()]);
  runCidrCalc();
  runCrcCalc();
})();
