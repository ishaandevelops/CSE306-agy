const API_BASE = String(window.NETLAB_API_BASE || "").replace(/\/+$/, "");

let adminToken = sessionStorage.getItem("cse306_admin_token") || "";
let pollTimer = null;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDate(ts) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString();
}

function shortUa(ua) {
  const s = String(ua || "—");
  if (s.includes("Android")) return "Android / " + (s.includes("Chrome") ? "Chrome" : "Browser");
  if (s.includes("iPhone") || s.includes("iPad")) return "iOS / Safari";
  if (s.includes("Windows")) return "Windows";
  if (s.includes("Mac OS")) return "macOS";
  if (s.includes("Linux")) return "Linux";
  return s.slice(0, 32);
}

async function api(url, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const res = await fetch(`${API_BASE}${url}`, { ...opts, headers });
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(res.ok ? "Unexpected non-JSON response from backend (backend may still be deploying)." : `Backend error (${res.status})`);
  }
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// Theme selector synced with main site
const themeSel = document.getElementById("admin-theme-select");
const curTheme = localStorage.getItem("cse306_theme") || "dark";
themeSel.value = curTheme;
themeSel.addEventListener("change", () => {
  const t = themeSel.value;
  document.documentElement.setAttribute("data-theme", t);
  localStorage.setItem("cse306_theme", t);
});

// Tabs
document.querySelectorAll(".admin-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".admin-tab").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".admin-pane").forEach((p) => p.classList.toggle("active", p.id === `apane-${btn.dataset.apane}`));
  });
});

function setLoggedInUi(loggedIn) {
  document.getElementById("admin-login-view").classList.toggle("hidden", loggedIn);
  document.getElementById("admin-console-view").classList.toggle("hidden", !loggedIn);
  document.getElementById("admin-refresh-btn").classList.toggle("hidden", !loggedIn);
  document.getElementById("admin-logout-btn").classList.toggle("hidden", !loggedIn);
}

document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.getElementById("adm-login-err");
  errEl.classList.add("hidden");
  try {
    const res = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        username: document.getElementById("adm-user").value.trim(),
        password: document.getElementById("adm-pass").value,
      }),
    });
    adminToken = res.token;
    sessionStorage.setItem("cse306_admin_token", adminToken);
    setLoggedInUi(true);
    await refreshAll();
    startAutoRefresh();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  }
});

document.getElementById("admin-logout-btn").addEventListener("click", () => {
  adminToken = "";
  sessionStorage.removeItem("cse306_admin_token");
  if (pollTimer) clearInterval(pollTimer);
  setLoggedInUi(false);
});

document.getElementById("admin-refresh-btn").addEventListener("click", refreshAll);

function startAutoRefresh() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (adminToken) {
      loadOverview();
      loadUsers();
    }
  }, 6000);
}

async function refreshAll() {
  await Promise.all([loadOverview(), loadUsers()]);
}

async function loadOverview() {
  try {
    const data = await api("/api/admin/overview");
    const s = data.stats || {};
    const a = data.analytics || {};
    const onlineNow = (data.livePresence || []).length;

    document.getElementById("adm-kpis").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Online Right Now</div><div class="kpi-val">${onlineNow}</div><div class="kpi-sub">Peak recorded: <strong>${a.peakOnline || onlineNow}</strong></div></div>
      <div class="kpi-card"><div class="kpi-label">Registered Accounts</div><div class="kpi-val">${s.registeredUsers || 0}</div><div class="kpi-sub">${s.totalPlayers || 0} total incl. guests</div></div>
      <div class="kpi-card"><div class="kpi-label">Questions Solved</div><div class="kpi-val">${s.totalSolved || 0}</div><div class="kpi-sub">${s.totalAttempted || 0} attempted • ${s.totalSetsCompleted || 0} sets</div></div>
      <div class="kpi-card"><div class="kpi-label">Active Battles</div><div class="kpi-val">${s.activeBattles || 0}</div><div class="kpi-sub">Banned accounts: ${a.bannedCount || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Student Reports</div><div class="kpi-val">${a.openFeedback || 0}</div><div class="kpi-sub">${a.totalFeedback || 0} total reports • ${a.failedLogins24h || 0} failed logins/24h</div></div>
    `;

    // Peak hour & recommendations
    document.getElementById("adm-peak-badge").textContent = a.peakHour
      ? `Peak Hour: ${a.peakHour.label} (${a.peakHour.totalActivity} events)`
      : "Peak Hour: Collecting data";

    document.getElementById("adm-recs").innerHTML = (a.recommendations || [])
      .map(
        (r) => `<div class="rec-card ${esc(r.severity)}">
          <div class="rec-title">${esc(r.title)}</div>
          <div class="muted" style="font-size:0.83rem">${esc(r.detail)}</div>
        </div>`
      )
      .join("");

    // Hourly chart
    const hours = a.hourlySummary || [];
    const maxAct = Math.max(1, ...hours.map((h) => h.totalActivity));
    document.getElementById("adm-hourly-chart").innerHTML = hours
      .map((h) => {
        const pct = Math.max(4, Math.round((h.totalActivity / maxAct) * 100));
        const isPeak = a.peakHour && h.hour === a.peakHour.hour && h.totalActivity > 0;
        return `<div class="hour-col" title="${h.label} — ${h.events} events, ${h.logins} logins, ${h.uniqueUsers} users">
          <div class="hour-bar ${isPeak ? "peak" : ""}" style="height:${pct}%"></div>
          <span class="hour-lbl">${h.hour}</span>
        </div>`;
      })
      .join("");
    document.getElementById("adm-hourly-note").textContent = a.peakHour
      ? `Peak window around ${a.peakHour.label} with ${a.peakHour.uniqueUsers} distinct user(s). Peak simultaneous online count: ${a.peakOnline} (${fmtDate(a.peakOnlineAt)}).`
      : `Peak simultaneous online count recorded: ${a.peakOnline} (${fmtDate(a.peakOnlineAt)}).`;

    // Unit accuracy
    document.getElementById("adm-unit-stats").innerHTML = (a.unitAnalytics || [])
      .map((u) => {
        const pct = u.accuracy === null ? 0 : u.accuracy;
        const barCls = u.accuracy === null ? "" : pct >= 70 ? "green" : "";
        return `<div class="unit-bar-row">
          <div class="unit-bar-label"><span>${esc(u.label)}</span><span class="muted">${u.attempted ? `${u.solved}/${u.attempted} (${pct}%)` : "No attempts yet"}</span></div>
          <div class="progress-track" style="height:8px;margin:0"><div class="progress-fill ${barCls}" style="width:${Math.max(3, pct)}%"></div></div>
        </div>`;
      })
      .join("");

    // Live radar table
    document.getElementById("adm-live-count").textContent = `${onlineNow} ONLINE`;
    document.getElementById("adm-live-tbody").innerHTML = onlineNow
      ? data.livePresence
          .map(
            (u) => `<tr>
              <td><strong>${esc(u.name)}</strong></td>
              <td>${u.isRegistered ? `<span class="badge ok">Registered</span>` : `<span class="badge">Guest</span>`}</td>
              <td>${esc(u.activity)}</td>
              <td class="mono-sm">${esc(u.ip || "—")}</td>
              <td class="muted" style="font-size:0.78rem">${esc(shortUa(u.userAgent))}</td>
              <td class="muted" style="font-size:0.78rem">${fmtDate(u.lastSeen)}</td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="6" class="muted">No active users pinging right now.</td></tr>`;

    // Live activity feed
    document.getElementById("adm-events-list").innerHTML = (data.recentEvents || [])
      .map(
        (ev) => `<div class="feed-item ${ev.eventType === "set_completed" || ev.eventType === "battle_finished" ? "set" : ""}">
          <strong>${esc(ev.playerName)}</strong> ${esc(ev.summary)}
          <div class="muted" style="font-size:0.74rem">${fmtDate(ev.createdAt)}</div>
        </div>`
      )
      .join("");

    // Audit logs
    document.getElementById("adm-logs-tbody").innerHTML = (data.recentAuthLogs || [])
      .map((l) => {
        const bCls = l.eventType.includes("fail") || l.eventType.includes("ban") || l.eventType.includes("delete") ? "bad" : l.eventType.includes("reset") ? "warn" : "blue";
        return `<tr>
          <td class="muted" style="font-size:0.76rem;white-space:nowrap">${fmtDate(l.createdAt)}</td>
          <td><span class="badge ${bCls}">${esc(l.eventType)}</span></td>
          <td><strong>${esc(l.displayName)}</strong></td>
          <td class="mono-sm">${esc(l.ip || "—")}</td>
          <td>${esc(l.details || "")}</td>
          <td class="muted" style="font-size:0.75rem">${esc(shortUa(l.userAgent))}</td>
        </tr>`;
      })
      .join("");

    // Feedback list
    document.getElementById("adm-feedback-list").innerHTML = (data.feedback || []).length
      ? data.feedback
          .map(
            (r) => `<div class="mini-row" style="flex-direction:column;align-items:stretch;gap:6px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong>${esc(r.playerName)} • <span class="badge ${r.status === "resolved" ? "ok" : "warn"}">${esc(r.status)}</span> <span class="badge blue">${esc(r.category)}</span></strong>
                <span class="muted" style="font-size:0.75rem">${fmtDate(r.createdAt)}</span>
              </div>
              ${r.questionTopic ? `<div class="muted" style="font-size:0.78rem">Topic: ${esc(r.questionTopic)}</div>` : ""}
              <div>${esc(r.message)}</div>
              <div class="act-btns">
                <button class="act-btn fb-act" data-id="${r.id}" data-act="${r.status === "resolved" ? "open" : "resolved"}">${r.status === "resolved" ? "Reopen" : "Mark Resolved"}</button>
                <button class="act-btn danger fb-act" data-id="${r.id}" data-act="delete">Delete</button>
              </div>
            </div>`
          )
          .join("")
      : `<p class="muted">No student reports yet.</p>`;

    document.querySelectorAll(".fb-act").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api("/api/admin/feedback/status", {
          method: "POST",
          body: JSON.stringify({ id: Number(btn.dataset.id), action: btn.dataset.act }),
        });
        loadOverview();
      });
    });

    // Battles list
    document.getElementById("adm-battles-list").innerHTML = (data.battles || []).length
      ? data.battles
          .map(
            (b) => `<div class="mini-row">
              <div>
                <strong>${esc(b.roomCode)}</strong> <span class="badge blue">${esc(b.status)}</span>
                <div class="muted" style="font-size:0.76rem">${b.participants.map((p) => esc(p.name)).join(", ")}</div>
              </div>
              <button class="act-btn danger close-bat-btn" data-room="${esc(b.roomCode)}">Force Close</button>
            </div>`
          )
          .join("")
      : `<p class="muted">No open or active 1v1 rooms.</p>`;

    document.querySelectorAll(".close-bat-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api("/api/admin/battles/close", {
          method: "POST",
          body: JSON.stringify({ roomCode: btn.dataset.room }),
        });
        loadOverview();
      });
    });

    // Backup & Cloud persistence status
    const bk = data.backupStatus || {};
    const bkBadge = document.getElementById("adm-backup-badge");
    const bkDesc = document.getElementById("adm-backup-desc");
    if (bkBadge) {
      bkBadge.textContent = bk.cloudEnabled ? `Cloud Active (${bk.label})` : `Local Disk (${bk.label || "storage/"})`;
      bkBadge.className = `badge ${bk.cloudEnabled ? "ok" : "warn"}`;
    }
    if (bkDesc) {
      bkDesc.textContent = bk.cloudEnabled
        ? `Auto-restores on cold boot & syncs on writes/SIGTERM. Last cloud sync: ${bk.lastSyncAt ? fmtDate(bk.lastSyncAt) : "Pending / clean"}.`
        : "Using container filesystem only. Export backups or attach BACKUP_GIST_ID + GITHUB_BACKUP_TOKEN on Render Free Tier so data persists across pushes.";
    }

    // Chat Moderation list (permanent archive including deleted messages)
    const chatListEl = document.getElementById("adm-chat-list");
    if (chatListEl) {
      const msgs = data.chatMessages || [];
      chatListEl.innerHTML = msgs.length
        ? msgs
            .map(
              (m) => `<div class="mini-row" style="gap:10px;${m.isDeleted ? "opacity:0.72;" : ""}">
                <div style="flex:1">
                  <strong>${esc(m.senderName)}</strong> <span class="badge blue">${esc(m.room)}</span>
                  ${m.isDeleted ? `<span class="badge warn">Hidden (${esc(m.deletedBy || "deleted")})</span>` : `<span class="badge ok">Visible</span>`}
                  <span class="mono-sm muted">${esc(m.ip || "—")} • ${fmtDate(m.createdAt)}</span>
                  <div style="margin-top:3px">${esc(m.message)}</div>
                </div>
                <div class="act-btns">
                  ${
                    m.isDeleted
                      ? `<button class="act-btn chat-mod-btn" data-id="${m.id}" data-mode="restore">Restore</button>`
                      : `<button class="act-btn warn chat-mod-btn" data-id="${m.id}" data-mode="hide">Hide</button>`
                  }
                  <button class="act-btn danger chat-mod-btn" data-id="${m.id}" data-mode="purge">Purge DB</button>
                </div>
              </div>`
            )
            .join("")
        : `<p class="muted">No chat messages yet.</p>`;
      chatListEl.querySelectorAll(".chat-mod-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const mode = btn.dataset.mode;
          if (mode === "purge" && !confirm("Permanently remove this message from the SQLite database? (Recorded in audit log)")) {
            return;
          }
          await api("/api/admin/chat/delete", {
            method: "POST",
            body: JSON.stringify({ id: Number(btn.dataset.id), mode }),
          });
          loadOverview();
        });
      });
    }
  } catch (err) {
    if (err.message.includes("authentication")) {
      adminToken = "";
      sessionStorage.removeItem("cse306_admin_token");
      setLoggedInUi(false);
    }
  }
}

async function loadUsers() {
  const q = document.getElementById("adm-user-search").value.trim();
  const filter = document.getElementById("adm-user-filter").value;
  const res = await api(`/api/admin/users?q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}&limit=150`);
  const users = res.users || [];
  document.getElementById("adm-users-tbody").innerHTML = users.length
    ? users
        .map(
          (u) => `<tr>
            <td>
              <strong>${esc(u.name)}</strong>
              <div class="muted mono-sm" style="font-size:0.72rem">${esc(u.nameKey)}</div>
            </td>
            <td>
              ${u.isRegistered ? `<span class="badge ok">Registered (Hash)</span>` : `<span class="badge">Guest</span>`}
              ${u.isBanned ? `<div><span class="badge bad" style="margin-top:3px">BANNED</span></div>` : ""}
            </td>
            <td><strong>${u.elo}</strong> ELO • ${u.totalScore} pts</td>
            <td>${u.questionsSolved}/${u.questionsAttempted} (${u.accuracy}%) • ${u.wins}W-${u.losses}L</td>
            <td style="font-size:0.77rem">
              <div>Login: ${fmtDate(u.lastLoginAt)}</div>
              <div class="muted">Active: ${fmtDate(u.lastActiveAt)}</div>
            </td>
            <td class="mono-sm" style="font-size:0.75rem">
              <div>Last: ${esc(u.lastIp)}</div>
              <div class="muted">Reg: ${esc(u.signupIp)}</div>
            </td>
            <td>
              <div class="act-btns">
                <button class="act-btn u-inspect" data-key="${esc(u.nameKey)}">Inspect</button>
                ${u.isRegistered ? `<button class="act-btn u-pw" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Reset Pass</button>` : ""}
                <button class="act-btn u-stats" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Reset Stats</button>
                ${u.isRegistered ? `<button class="act-btn u-mute" data-key="${esc(u.nameKey)}" data-mute="${u.isChatMuted ? "0" : "1"}">${u.isChatMuted ? "Unmute" : "Mute Chat"}</button>` : ""}
                ${u.isRegistered ? `<button class="act-btn u-ban" data-key="${esc(u.nameKey)}" data-ban="${u.isBanned ? "0" : "1"}">${u.isBanned ? "Unban" : "Ban"}</button>` : ""}
                <button class="act-btn danger u-del" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Delete</button>
              </div>
            </td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="7" class="muted">No users matched your search.</td></tr>`;

  document.querySelectorAll(".u-inspect").forEach((b) => b.addEventListener("click", () => openDossier(b.dataset.key)));
  document.querySelectorAll(".u-pw").forEach((b) => b.addEventListener("click", () => resetPasswordPrompt(b.dataset.key, b.dataset.name)));
  document.querySelectorAll(".u-stats").forEach((b) => b.addEventListener("click", () => resetStatsAction(b.dataset.key, b.dataset.name)));
  document.querySelectorAll(".u-ban").forEach((b) => b.addEventListener("click", () => toggleBanAction(b.dataset.key, b.dataset.ban === "1")));
  document.querySelectorAll(".u-mute").forEach((b) => b.addEventListener("click", () => toggleMuteAction(b.dataset.key, b.dataset.mute === "1")));
  document.querySelectorAll(".u-del").forEach((b) => b.addEventListener("click", () => deleteUserAction(b.dataset.key, b.dataset.name)));
}

async function openDossier(nameKey) {
  const modal = document.getElementById("adm-dossier-modal");
  const body = document.getElementById("dos-body");
  modal.classList.remove("hidden");
  body.innerHTML = "Loading user dossier...";
  try {
    const d = await api(`/api/admin/users/${encodeURIComponent(nameKey)}`);
    const u = d.user;
    document.getElementById("dos-title").textContent = `${u.name} (${u.isRegistered ? "Registered" : "Guest"})`;
    document.getElementById("dos-subtitle").textContent = `Key: ${u.nameKey} • Created: ${fmtDate(u.createdAt)} • Status: ${u.isBanned ? "SUSPENDED" : "Active"}`;

    body.innerHTML = `
      <div class="dossier-grid">
        <div class="dossier-stat"><small>Password Status</small><strong>${u.passwordSet ? "Protected (scrypt hash)" : "Guest (No pass)"}</strong></div>
        <div class="dossier-stat"><small>Last Login</small><strong>${fmtDate(u.lastLoginAt)}</strong></div>
        <div class="dossier-stat"><small>Last IP / Signup IP</small><strong class="mono-sm">${esc(u.lastIp)} / ${esc(u.signupIp)}</strong></div>
        <div class="dossier-stat"><small>ELO / Score</small><strong>${u.elo} (${esc(u.tier?.name || "")}) • ${u.totalScore} pts</strong></div>
        <div class="dossier-stat"><small>Solved / Sets</small><strong>${u.questionsSolved}/${u.questionsAttempted} (${u.accuracy}%) • ${u.setsCompleted} sets</strong></div>
        <div class="dossier-stat"><small>Device / Browser</small><strong>${esc(shortUa(u.userAgent))}</strong></div>
      </div>

      <div class="act-btns" style="margin-bottom:14px">
        ${u.isRegistered ? `<button class="btn-outline" id="dos-reset-pw">🔑 Reset Password</button>` : ""}
        <button class="btn-outline" id="dos-reset-stats">↺ Reset Stats &amp; ELO</button>
        ${u.isRegistered ? `<button class="btn-outline" id="dos-ban-btn">${u.isBanned ? "✅ Unban Account" : "⛔ Suspend Account"}</button>` : ""}
        <button class="btn-danger" id="dos-del-btn">🗑️ Delete Account</button>
      </div>

      <h4 style="margin:10px 0 6px">Auth &amp; IP History</h4>
      <div class="mini-list" style="max-height:140px;overflow-y:auto;margin-bottom:12px">
        ${d.authLogs.length ? d.authLogs.map((l) => `<div class="mini-row"><span><strong>${esc(l.eventType)}</strong> (${esc(l.details || "")})</span><span class="mono-sm muted">${esc(l.ip || "—")} • ${fmtDate(l.createdAt)}</span></div>`).join("") : `<div class="muted">No auth logs recorded.</div>`}
      </div>

      <h4 style="margin:10px 0 6px">Recent Quiz &amp; Solve Activity</h4>
      <div class="mini-list" style="max-height:160px;overflow-y:auto">
        ${d.events.length ? d.events.map((e) => `<div class="mini-row"><span>${esc(e.summary)}</span><span class="muted">${fmtDate(e.createdAt)}</span></div>`).join("") : `<div class="muted">No solved events yet.</div>`}
      </div>
    `;

    document.getElementById("dos-reset-pw")?.addEventListener("click", async () => {
      await resetPasswordPrompt(u.nameKey, u.name);
      openDossier(u.nameKey);
    });
    document.getElementById("dos-reset-stats")?.addEventListener("click", async () => {
      await resetStatsAction(u.nameKey, u.name);
      openDossier(u.nameKey);
    });
    document.getElementById("dos-ban-btn")?.addEventListener("click", async () => {
      await toggleBanAction(u.nameKey, !u.isBanned);
      openDossier(u.nameKey);
    });
    document.getElementById("dos-del-btn")?.addEventListener("click", async () => {
      if (await deleteUserAction(u.nameKey, u.name)) modal.classList.add("hidden");
    });
  } catch (err) {
    body.innerHTML = `<div class="auth-error">${esc(err.message)}</div>`;
  }
}

document.getElementById("dos-close-btn").addEventListener("click", () => {
  document.getElementById("adm-dossier-modal").classList.add("hidden");
});
document.getElementById("adm-dossier-modal")?.addEventListener("click", (e) => {
  if (e.target.id === "adm-dossier-modal") e.target.classList.add("hidden");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.getElementById("adm-dossier-modal")?.classList.add("hidden");
});

async function resetPasswordPrompt(key, name) {
  const newPass = window.prompt(`Enter NEW password (6+ chars) for "${name}":`);
  if (!newPass) return;
  try {
    await api("/api/admin/users/reset-password", {
      method: "POST",
      body: JSON.stringify({ nameKey: key, newPassword: newPass }),
    });
    alert(`Password updated for ${name}.`);
    refreshAll();
  } catch (err) {
    alert(err.message);
  }
}

async function resetStatsAction(key, name) {
  if (!window.confirm(`Reset score, streak, solved stats, and ELO (to 1000) for "${name}"?`)) return;
  try {
    await api("/api/admin/users/reset-stats", {
      method: "POST",
      body: JSON.stringify({ nameKey: key }),
    });
    refreshAll();
  } catch (err) {
    alert(err.message);
  }
}

async function toggleMuteAction(key, mute) {
  try {
    await api("/api/admin/users/mute-chat", {
      method: "POST",
      body: JSON.stringify({ nameKey: key, muted: mute }),
    });
    refreshAll();
  } catch (err) {
    alert(err.message);
  }
}

async function toggleBanAction(key, ban) {
  try {
    await api("/api/admin/users/ban", {
      method: "POST",
      body: JSON.stringify({ nameKey: key, banned: ban }),
    });
    refreshAll();
  } catch (err) {
    alert(err.message);
  }
}

async function deleteUserAction(key, name) {
  if (!window.confirm(`PERMANENTLY DELETE user "${name}" and all their scores/battles/attempts? This cannot be undone.`)) return false;
  try {
    await api("/api/admin/users/delete", {
      method: "POST",
      body: JSON.stringify({ nameKey: key }),
    });
    refreshAll();
    return true;
  } catch (err) {
    alert(err.message);
    return false;
  }
}

document.getElementById("adm-backup-download-btn")?.addEventListener("click", async () => {
  const dump = await api("/api/admin/backup/export");
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `cse306-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

document.getElementById("adm-backup-upload-inp")?.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const msgEl = document.getElementById("adm-backup-msg");
    try {
      const snapshot = JSON.parse(String(reader.result || "{}"));
      const r = await api("/api/admin/backup/restore", {
        method: "POST",
        body: JSON.stringify({ snapshot }),
      });
      if (msgEl) msgEl.textContent = `Restored ${r.restoredUsers} users, ${r.restoredPlayers} players, ${r.restoredChats} chats!`;
      refreshAll();
    } catch (err) {
      if (msgEl) msgEl.textContent = `Restore failed: ${err.message}`;
    }
  };
  reader.readAsText(file);
});

document.getElementById("adm-backup-sync-btn")?.addEventListener("click", async () => {
  const msgEl = document.getElementById("adm-backup-msg");
  try {
    const r = await api("/api/admin/backup/sync", { method: "POST", body: "{}" });
    if (msgEl) msgEl.textContent = `Cloud snapshot uploaded cleanly (${fmtDate(r.lastSyncAt)}).`;
    loadOverview();
  } catch (err) {
    if (msgEl) msgEl.textContent = `Cloud sync note: ${err.message || "Configure BACKUP_GIST_ID & GITHUB_BACKUP_TOKEN in Render env."}`;
  }
});

document.getElementById("adm-search-btn").addEventListener("click", loadUsers);
document.getElementById("adm-user-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadUsers();
});
document.getElementById("adm-user-filter").addEventListener("change", loadUsers);

(async function boot() {
  if (adminToken) {
    try {
      setLoggedInUi(true);
      await refreshAll();
      startAutoRefresh();
    } catch {
      setLoggedInUi(false);
    }
  } else {
    setLoggedInUi(false);
  }
})();
