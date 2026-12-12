const API_BASE = String(window.NETLAB_API_BASE || "").replace(/\/+$/, "");

let adminToken = sessionStorage.getItem("cse306_admin_token") || "";
let pollTimer = null;
let adminStream = null;
let lastOverviewData = null;
let adminLogViewMode = "grouped";
const adminHtmlCache = new WeakMap();

async function downloadAdminExport(urlPath, fallbackName) {
  const res = await fetch(`${API_BASE}${urlPath}`, {
    headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(txt || `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fallbackName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function setHtmlIfChanged(targetOrId, nextHtml) {
  const el = typeof targetOrId === "string" ? document.getElementById(targetOrId) : targetOrId;
  if (!el) return false;
  if (adminHtmlCache.get(el) === nextHtml) return false;
  const prevScroll = el.scrollTop;
  el.innerHTML = nextHtml;
  el.scrollTop = prevScroll;
  adminHtmlCache.set(el, nextHtml);
  return true;
}

function playAdminPing() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(680, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(920, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
  } catch {
    // ignore audio block before interaction
  }
}

function connectAdminStream() {
  if (adminStream) {
    try { adminStream.close(); } catch {}
    adminStream = null;
  }
  if (!adminToken || typeof EventSource === "undefined") return;
  try {
    adminStream = new EventSource(`${API_BASE}/api/admin/stream?token=${encodeURIComponent(adminToken)}`);
    adminStream.addEventListener("admin_alert", (e) => {
      try {
        const alertPayload = JSON.parse(e.data || "{}");
        const banner = document.getElementById("adm-live-alert-banner");
        const title = document.getElementById("adm-live-alert-title");
        const desc = document.getElementById("adm-live-alert-desc");
        if (alertPayload.kind === "user_report" && alertPayload.report) {
          const r = alertPayload.report;
          if (title) title.textContent = `🚩 New User Report: ${r.targetName} (${r.reason})`;
          if (desc) desc.textContent = `Reported by ${r.reporterName} • IP: ${r.targetIp || "—"} • Device: ${r.targetDeviceId || "—"}`;
        } else if (alertPayload.kind === "suspicious_flag" && alertPayload.flag) {
          const f = alertPayload.flag;
          if (title) title.textContent = `🚨 [${String(f.severity || "medium").toUpperCase()}] ${f.flagType}: ${f.subjectName}`;
          if (desc) desc.textContent = f.summary;
        }
        banner?.classList.remove("is-collapsed");
        playAdminPing();
        loadOverview();
      } catch {
        loadOverview();
      }
    });
  } catch {
    // ignore SSE connection failure; polling remains active
  }
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function switchAdminTab(pane) {
  document.querySelectorAll(".admin-tab").forEach((b) => b.classList.toggle("active", b.dataset.apane === pane));
  document.querySelectorAll(".admin-pane").forEach((p) => p.classList.toggle("active", p.id === `apane-${pane}`));
}

// Tabs
document.querySelectorAll(".admin-tab").forEach((btn) => {
  btn.addEventListener("click", () => switchAdminTab(btn.dataset.apane));
});
document.getElementById("adm-jump-alerts-btn")?.addEventListener("click", () => switchAdminTab("alerts"));
document.getElementById("adm-goto-sec-btn")?.addEventListener("click", () => switchAdminTab("logs"));

let secSettingsDirty = false;
["cfg-auth-chat", "cfg-auth-battles", "cfg-autoban-slurs"].forEach((id) => {
  document.getElementById(id)?.addEventListener("change", () => {
    secSettingsDirty = true;
    const msgEl = document.getElementById("adm-sec-save-msg");
    if (msgEl) {
      msgEl.style.color = "var(--amber)";
      msgEl.textContent = "Unsaved changes — click Save Security Rules to apply.";
    }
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
    connectAdminStream();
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
  if (adminStream) {
    try { adminStream.close(); } catch {}
    adminStream = null;
  }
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
    lastOverviewData = data;
    const s = data.stats || {};
    const a = data.analytics || {};
    const onlineNow = (data.livePresence || []).length;

    setHtmlIfChanged("adm-kpis", `
      <div class="kpi-card"><div class="kpi-label">Online Right Now</div><div class="kpi-val">${onlineNow}</div><div class="kpi-sub">Peak recorded: <strong>${a.peakOnline || onlineNow}</strong></div></div>
      <div class="kpi-card"><div class="kpi-label">Registered Accounts</div><div class="kpi-val">${s.registeredUsers || 0}</div><div class="kpi-sub">${s.totalPlayers || 0} total incl. guests</div></div>
      <div class="kpi-card"><div class="kpi-label">Questions Solved</div><div class="kpi-val">${s.totalSolved || 0}</div><div class="kpi-sub">${s.totalAttempted || 0} attempted • ${s.totalSetsCompleted || 0} sets</div></div>
      <div class="kpi-card"><div class="kpi-label">Active Battles</div><div class="kpi-val">${s.activeBattles || 0}</div><div class="kpi-sub">Banned accounts: ${a.bannedCount || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Reports &amp; Flags</div><div class="kpi-val">${(a.openUserReports || 0) + (a.openFlags || 0)}</div><div class="kpi-sub">${a.openUserReports || 0} user reports • ${a.openFlags || 0} flags (${a.highFlags || 0} high)</div></div>
    `);

    // Peak hour & recommendations
    const peakEl = document.getElementById("adm-peak-badge");
    const nextPeakTxt = a.peakHour ? `Peak Hour: ${a.peakHour.label} (${a.peakHour.totalActivity} events)` : "Peak Hour: Collecting data";
    if (peakEl && peakEl.textContent !== nextPeakTxt) peakEl.textContent = nextPeakTxt;

    setHtmlIfChanged("adm-recs", (a.recommendations || [])
      .map(
        (r) => `<div class="rec-card ${esc(r.severity)}">
          <div class="rec-title">${esc(r.title)}</div>
          <div class="muted" style="font-size:0.83rem">${esc(r.detail)}</div>
        </div>`
      )
      .join(""));

    // Hourly chart
    const hours = a.hourlySummary || [];
    const maxAct = Math.max(1, ...hours.map((h) => h.totalActivity));
    setHtmlIfChanged("adm-hourly-chart", hours
      .map((h) => {
        const pct = Math.max(4, Math.round((h.totalActivity / maxAct) * 100));
        const isPeak = a.peakHour && h.hour === a.peakHour.hour && h.totalActivity > 0;
        return `<div class="hour-col" title="${h.label} — ${h.events} events, ${h.logins} logins, ${h.uniqueUsers} users">
          <div class="hour-bar ${isPeak ? "peak" : ""}" style="height:${pct}%"></div>
          <span class="hour-lbl">${h.hour}</span>
        </div>`;
      })
      .join(""));
    const hourlyNoteEl = document.getElementById("adm-hourly-note");
    const nextHourlyNote = a.peakHour
      ? `Peak window around ${a.peakHour.label} with ${a.peakHour.uniqueUsers} distinct user(s). Peak simultaneous online count: ${a.peakOnline} (${fmtDate(a.peakOnlineAt)}).`
      : `Peak simultaneous online count recorded: ${a.peakOnline} (${fmtDate(a.peakOnlineAt)}).`;
    if (hourlyNoteEl && hourlyNoteEl.textContent !== nextHourlyNote) hourlyNoteEl.textContent = nextHourlyNote;

    // Unit accuracy
    setHtmlIfChanged("adm-unit-stats", (a.unitAnalytics || [])
      .map((u) => {
        const pct = u.accuracy === null ? 0 : u.accuracy;
        const barCls = u.accuracy === null ? "" : pct >= 70 ? "green" : "";
        return `<div class="unit-bar-row">
          <div class="unit-bar-label"><span>${esc(u.label)}</span><span class="muted">${u.attempted ? `${u.solved}/${u.attempted} (${pct}%)` : "No attempts yet"}</span></div>
          <div class="progress-track" style="height:8px;margin:0"><div class="progress-fill ${barCls}" style="width:${Math.max(3, pct)}%"></div></div>
        </div>`;
      })
      .join(""));

    // Top Attention Users (Multi-IP, Flagged, Reported)
    const attEl = document.getElementById("adm-attention-users");
    if (attEl) {
      const att = data.attentionUsers || [];
      const attHtml = att.length
        ? att
            .map(
              (u) => `<div class="mini-row">
                <div>
                  <strong>${esc(u.name)}</strong>
                  ${u.isRegistered ? `<span class="badge ok">Registered</span>` : `<span class="badge">Guest</span>`}
                  ${u.distinctIpCount > 1 ? `<span class="badge warn">🌐 ${u.distinctIpCount} IPs</span>` : ""}
                  ${u.openFlagsCount > 0 ? `<span class="badge bad">🚨 ${u.openFlagsCount} flags</span>` : ""}
                  ${u.openReportsCount > 0 ? `<span class="badge warn">🚩 ${u.openReportsCount} reports</span>` : ""}
                  <span class="mono-sm muted">${esc(u.lastIp)} • ${fmtDate(u.lastActiveAt)}</span>
                </div>
                <button type="button" class="act-btn att-inspect-btn" data-key="${esc(u.nameKey)}">📊 Full Report →</button>
              </div>`
            )
            .join("")
        : `<p class="muted">Zero multi-IP anomalies, open flags, or suspended users right now.</p>`;
      if (setHtmlIfChanged(attEl, attHtml)) {
        attEl.querySelectorAll(".att-inspect-btn").forEach((b) => {
          b.addEventListener("click", () => openDossier(b.dataset.key));
        });
      }
    }

    // Live radar table
    const liveCntEl = document.getElementById("adm-live-count");
    if (liveCntEl && liveCntEl.textContent !== `${onlineNow} ONLINE`) liveCntEl.textContent = `${onlineNow} ONLINE`;
    if (setHtmlIfChanged("adm-live-tbody", onlineNow
      ? data.livePresence
          .map(
            (u) => `<tr>
              <td><button type="button" class="act-btn live-inspect-btn" data-key="${esc(String(u.name || "").toLowerCase())}"><strong>${esc(u.name)}</strong> 📊</button></td>
              <td>${u.isRegistered ? `<span class="badge ok">Registered</span>` : `<span class="badge">Guest</span>`}</td>
              <td>${esc(u.activity)}</td>
              <td class="mono-sm">${esc(u.ip || "—")}</td>
              <td class="mono-sm" style="font-size:0.75rem">${esc(u.deviceId || "—")}</td>
              <td class="muted" style="font-size:0.78rem">${esc(shortUa(u.userAgent))}</td>
              <td class="muted" style="font-size:0.78rem">${fmtDate(u.lastSeen)}</td>
              <td>
                <div class="act-btns">
                  ${u.deviceId ? `<button class="act-btn danger q-ban-dev" data-dev="${esc(u.deviceId)}" data-name="${esc(u.name)}" data-ip="${esc(u.ip || "")}">Ban Device</button>` : ""}
                  ${u.ip && u.ip !== "—" ? `<button class="act-btn warn q-ban-ip" data-ip="${esc(u.ip)}" data-name="${esc(u.name)}">Ban IP</button>` : ""}
                </div>
              </td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="8" class="muted">No active users pinging right now.</td></tr>`)) {
      document.querySelectorAll(".live-inspect-btn").forEach((b) => {
        b.addEventListener("click", () => openDossier(b.dataset.key));
      });
    }

    // Security settings & active bans
    const openFlagsList = (data.suspiciousFlags || []).filter((f) => f.status === "open");
    const openReportsList = (data.userReports || []).filter((r) => r.status === "open");
    const totalAlerts = openFlagsList.length + openReportsList.length;
    const alertPill = document.getElementById("adm-alert-pill");
    if (alertPill) {
      alertPill.textContent = String(totalAlerts);
      alertPill.classList.toggle("hidden", totalAlerts === 0);
    }
    const alertBanner = document.getElementById("adm-live-alert-banner");
    if (alertBanner) {
      if (totalAlerts > 0) {
        document.getElementById("adm-live-alert-title").textContent = `🚨 ${openReportsList.length} Open User Report(s) • ${openFlagsList.length} Suspicious Activity Flag(s)`;
        const topItem = openFlagsList[0]?.summary || (openReportsList[0] ? `${openReportsList[0].targetName} reported for ${openReportsList[0].reason}` : "");
        document.getElementById("adm-live-alert-desc").textContent = topItem;
        alertBanner.classList.remove("is-collapsed");
      } else {
        alertBanner.classList.add("is-collapsed");
      }
    }

    const flagsBadge = document.getElementById("adm-flags-badge");
    if (flagsBadge) flagsBadge.textContent = `${openFlagsList.length} OPEN`;
    const flagsEl = document.getElementById("adm-flags-list");
    if (flagsEl) {
      const flags = data.suspiciousFlags || [];
      const flagsHtml = flags.length
        ? flags
            .map((f) => {
              const sevCls = f.severity === "high" ? "bad" : f.severity === "medium" ? "warn" : "blue";
              return `<div class="mini-row" style="flex-direction:column;align-items:stretch;gap:6px;${f.status !== "open" ? "opacity:0.62;" : ""}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                  <span>
                    <span class="badge ${sevCls}">${esc(String(f.severity).toUpperCase())}</span>
                    <span class="badge blue">${esc(f.flagType)}</span>
                    <strong>${esc(f.subjectName)}</strong>
                    ${f.hitCount > 1 ? `<span class="badge warn">${f.hitCount}x</span>` : ""}
                    ${f.status !== "open" ? `<span class="badge ok">${esc(f.status)}</span>` : ""}
                  </span>
                  <span class="muted" style="font-size:0.74rem">${fmtDate(f.updatedAt)}</span>
                </div>
                <div>${esc(f.summary)}</div>
                ${f.details ? `<div class="muted" style="font-size:0.78rem;white-space:pre-line">${esc(f.details)}</div>` : ""}
                <div class="mono-sm muted" style="font-size:0.74rem">IP: ${esc(f.ip || "—")} • Device: ${esc(f.deviceId || "—")}</div>
                <div class="act-btns">
                  ${f.deviceId ? `<button class="act-btn danger q-ban-dev" data-dev="${esc(f.deviceId)}" data-name="${esc(f.subjectName)}" data-ip="${esc(f.ip || "")}">Ban Device</button>` : ""}
                  ${f.ip && f.ip !== "—" ? `<button class="act-btn warn q-ban-ip" data-ip="${esc(f.ip)}" data-name="${esc(f.subjectName)}">Ban IP</button>` : ""}
                  ${f.status === "open" ? `<button class="act-btn flag-act" data-id="${f.id}" data-act="reviewed">Mark Reviewed</button>` : `<button class="act-btn flag-act" data-id="${f.id}" data-act="open">Reopen</button>`}
                  <button class="act-btn flag-act" data-id="${f.id}" data-act="dismissed">Dismiss</button>
                  <button class="act-btn danger flag-act" data-id="${f.id}" data-act="delete">Delete</button>
                </div>
              </div>`;
            })
            .join("")
        : `<p class="muted">Zero suspicious activity flags right now.</p>`;
      if (setHtmlIfChanged(flagsEl, flagsHtml)) {
        flagsEl.querySelectorAll(".flag-act").forEach((btn) => {
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            try {
              await api("/api/admin/suspicious-flags/status", {
                method: "POST",
                body: JSON.stringify({ id: Number(btn.dataset.id), action: btn.dataset.act }),
              });
              await loadOverview();
            } finally {
              btn.disabled = false;
            }
          });
        });
      }
    }

    const urepBadge = document.getElementById("adm-urep-badge");
    if (urepBadge) urepBadge.textContent = `${openReportsList.length} OPEN`;
    const urepEl = document.getElementById("adm-user-reports-list");
    if (urepEl) {
      const reps = data.userReports || [];
      const urepHtml = reps.length
        ? reps
            .map((r) => `<div class="mini-row" style="flex-direction:column;align-items:stretch;gap:6px;${r.status !== "open" ? "opacity:0.62;" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <span>
                  <span class="badge ${r.status === "open" ? "bad" : "ok"}">${esc(r.status.toUpperCase())}</span>
                  <strong>${esc(r.targetName)}</strong>
                  <span class="badge">${r.targetIsRegistered ? "Registered" : "Guest"}</span>
                  <span class="badge warn">${esc(r.reason)}</span>
                </span>
                <span class="muted" style="font-size:0.74rem">${fmtDate(r.createdAt)}</span>
              </div>
              <div class="muted" style="font-size:0.78rem">Reported by <strong>${esc(r.reporterName)}</strong> (${r.reporterIsRegistered ? "Registered" : "Guest"}) from ${esc(r.source)}</div>
              ${r.evidenceSnippet ? `<div style="font-size:0.82rem;padding:6px 8px;border-radius:8px;background:var(--surface)">“${esc(r.evidenceSnippet)}”</div>` : ""}
              ${r.details ? `<div style="font-size:0.82rem">${esc(r.details)}</div>` : ""}
              <div class="mono-sm muted" style="font-size:0.74rem">Target IP: ${esc(r.targetIp || "—")} • Device: ${esc(r.targetDeviceId || "—")}</div>
              <div class="act-btns">
                ${r.targetDeviceId ? `<button class="act-btn danger q-ban-dev" data-dev="${esc(r.targetDeviceId)}" data-name="${esc(r.targetName)}" data-ip="${esc(r.targetIp || "")}">Ban Device</button>` : ""}
                ${r.targetIp ? `<button class="act-btn warn q-ban-ip" data-ip="${esc(r.targetIp)}" data-name="${esc(r.targetName)}">Ban IP</button>` : ""}
                ${r.status === "open" ? `<button class="act-btn urep-act" data-id="${r.id}" data-act="resolved">Mark Resolved</button>` : `<button class="act-btn urep-act" data-id="${r.id}" data-act="open">Reopen</button>`}
                <button class="act-btn urep-act" data-id="${r.id}" data-act="dismissed">Dismiss</button>
                <button class="act-btn danger urep-act" data-id="${r.id}" data-act="delete">Delete</button>
              </div>
            </div>`)
            .join("")
        : `<p class="muted">No user-to-user reports submitted yet.</p>`;
      if (setHtmlIfChanged(urepEl, urepHtml)) {
        urepEl.querySelectorAll(".urep-act").forEach((btn) => {
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            try {
              await api("/api/admin/user-reports/status", {
                method: "POST",
                body: JSON.stringify({ id: Number(btn.dataset.id), action: btn.dataset.act }),
              });
              await loadOverview();
            } finally {
              btn.disabled = false;
            }
          });
        });
      }
    }

    // Security settings & active bans
    const sec = data.securitySettings || {};
    const cfgChat = document.getElementById("cfg-auth-chat");
    const cfgBat = document.getElementById("cfg-auth-battles");
    const cfgAuto = document.getElementById("cfg-autoban-slurs");
    if (!secSettingsDirty) {
      if (cfgChat) cfgChat.checked = Boolean(sec.requireAuthChat);
      if (cfgBat) cfgBat.checked = Boolean(sec.requireAuthBattles);
      if (cfgAuto) cfgAuto.checked = Boolean(sec.autoBanSlurs);
    }
    const secStatus = document.getElementById("adm-sec-status");
    if (secStatus) {
      const locks = [sec.requireAuthChat ? "Chat Auth" : "", sec.requireAuthBattles ? "1v1 Auth" : "", sec.autoBanSlurs ? "AutoBan Slurs" : ""].filter(Boolean);
      secStatus.textContent = locks.length ? locks.join(" • ") : "Open Defaults";
    }

    const bans = data.bans || { devices: [], ips: [] };
    const totalBans = (bans.devices || []).length + (bans.ips || []).length;
    const banCountEl = document.getElementById("adm-ban-count");
    if (banCountEl) banCountEl.textContent = `${totalBans} BANNED`;
    const bansListEl = document.getElementById("adm-bans-list");
    if (bansListEl) {
      const devRows = (bans.devices || []).map(
        (d) => `<div class="mini-row">
          <div>
            <span class="badge bad">DEVICE</span> <strong class="mono-sm">${esc(d.deviceId)}</strong>
            ${d.targetName ? `<span class="muted">(${esc(d.targetName)})</span>` : ""}
            <div class="muted" style="font-size:0.74rem">${esc(d.reason || "")} • ${fmtDate(d.bannedAt)}</div>
          </div>
          <button class="act-btn q-unban-dev" data-dev="${esc(d.deviceId)}">Unban</button>
        </div>`
      );
      const ipRows = (bans.ips || []).map(
        (ipRow) => `<div class="mini-row">
          <div>
            <span class="badge warn">IP</span> <strong class="mono-sm">${esc(ipRow.ip)}</strong>
            ${ipRow.targetName ? `<span class="muted">(${esc(ipRow.targetName)})</span>` : ""}
            <div class="muted" style="font-size:0.74rem">${esc(ipRow.reason || "")} • ${fmtDate(ipRow.bannedAt)}</div>
          </div>
          <button class="act-btn q-unban-ip" data-ip="${esc(ipRow.ip)}">Unban</button>
        </div>`
      );
      const allBanHtml = [...devRows, ...ipRows].join("");
      setHtmlIfChanged(bansListEl, allBanHtml || `<p class="muted">No devices or IPs currently banned.</p>`);
    }

    // Live activity feed
    setHtmlIfChanged("adm-events-list", (data.recentEvents || [])
      .map(
        (ev) => `<div class="feed-item ${ev.eventType === "set_completed" || ev.eventType === "battle_finished" ? "set" : ""}">
          <strong>${esc(ev.playerName)}</strong> ${esc(ev.summary)}
          <div class="muted" style="font-size:0.74rem">${fmtDate(ev.createdAt)}</div>
        </div>`
      )
      .join(""));

    // Grouped & Raw Audit logs
    renderAdminAuditLogs(data);

    // Feedback list
    const fbHtml = (data.feedback || []).length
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
    if (setHtmlIfChanged("adm-feedback-list", fbHtml)) {
      document.querySelectorAll(".fb-act").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await api("/api/admin/feedback/status", {
            method: "POST",
            body: JSON.stringify({ id: Number(btn.dataset.id), action: btn.dataset.act }),
          });
          loadOverview();
        });
      });
    }

    // Battles list
    const batHtml = (data.battles || []).length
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
    if (setHtmlIfChanged("adm-battles-list", batHtml)) {
      document.querySelectorAll(".close-bat-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await api("/api/admin/battles/close", {
            method: "POST",
            body: JSON.stringify({ roomCode: btn.dataset.room }),
          });
          loadOverview();
        });
      });
    }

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
      const chatHtml = msgs.length
        ? msgs
            .map(
              (m) => `<div class="mini-row" style="gap:10px;${m.isDeleted ? "opacity:0.72;" : ""}">
                <div style="flex:1">
                  <strong>${esc(m.senderName)}</strong> <span class="badge blue">${esc(m.room)}</span>
                  ${m.isDeleted ? `<span class="badge warn">Hidden (${esc(m.deletedBy || "deleted")})</span>` : `<span class="badge ok">Visible</span>`}
                  <span class="mono-sm muted">${esc(m.ip || "—")} ${m.deviceId ? `• ${esc(m.deviceId)}` : ""} • ${fmtDate(m.createdAt)}</span>
                  <div style="margin-top:3px">${esc(m.message)}</div>
                </div>
                <div class="act-btns">
                  ${m.deviceId ? `<button class="act-btn danger q-ban-dev" data-dev="${esc(m.deviceId)}" data-name="${esc(m.senderName)}" data-ip="${esc(m.ip || "")}">Ban Dev</button>` : ""}
                  ${m.ip ? `<button class="act-btn warn q-ban-ip" data-ip="${esc(m.ip)}" data-name="${esc(m.senderName)}">Ban IP</button>` : ""}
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
      if (setHtmlIfChanged(chatListEl, chatHtml)) {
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
  const usersHtml = users.length
    ? users
        .map(
          (u) => `<tr>
            <td>
              <strong>${esc(u.name)}</strong>
              <div class="muted mono-sm" style="font-size:0.72rem">${esc(u.nameKey)}</div>
            </td>
            <td>
              ${u.isRegistered ? `<span class="badge ok">Registered (Hash)</span>` : `<span class="badge">Guest</span>`}
              ${u.distinctIpCount > 1 ? `<span class="badge warn" title="Distinct IPs observed">🌐 ${u.distinctIpCount} IPs</span>` : ""}
              ${u.openFlagsCount > 0 ? `<span class="badge bad">🚨 ${u.openFlagsCount} flags</span>` : ""}
              ${u.openReportsCount > 0 ? `<span class="badge warn">🚩 ${u.openReportsCount} rep</span>` : ""}
              ${u.chatCount > 0 ? `<span class="badge blue">💬 ${u.chatCount}</span>` : ""}
              ${u.isBanned ? `<div><span class="badge bad" style="margin-top:3px">ACCT BANNED</span></div>` : ""}
              ${u.isDeviceBanned ? `<div><span class="badge bad" style="margin-top:3px">DEV BANNED</span></div>` : ""}
              ${u.isIpBanned ? `<div><span class="badge warn" style="margin-top:3px">IP BANNED</span></div>` : ""}
            </td>
            <td><strong>${u.elo}</strong> ELO • ${u.totalScore} pts</td>
            <td>${u.questionsSolved}/${u.questionsAttempted} (${u.accuracy}%) • ${u.wins}W-${u.losses}L</td>
            <td style="font-size:0.77rem">
              <div>Login: ${fmtDate(u.lastLoginAt)}</div>
              <div class="muted">Active: ${fmtDate(u.lastActiveAt)}</div>
            </td>
            <td class="mono-sm" style="font-size:0.75rem">
              <div>IP: ${esc(u.lastIp)}</div>
              <div class="muted">Dev: ${esc(u.lastDeviceId || "—")}</div>
            </td>
            <td>
              <div class="act-btns">
                <button class="act-btn u-inspect" data-key="${esc(u.nameKey)}">Full Report</button>
                ${u.isRegistered ? `<button class="act-btn u-pw" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Reset Pass</button>` : ""}
                <button class="act-btn u-stats" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Reset Stats</button>
                ${u.isRegistered ? `<button class="act-btn u-mute" data-key="${esc(u.nameKey)}" data-mute="${u.isChatMuted ? "0" : "1"}">${u.isChatMuted ? "Unmute" : "Mute Chat"}</button>` : ""}
                ${u.isRegistered ? `<button class="act-btn u-ban" data-key="${esc(u.nameKey)}" data-ban="${u.isBanned ? "0" : "1"}">${u.isBanned ? "Unban" : "Ban"}</button>` : ""}
                ${u.lastDeviceId && u.lastDeviceId !== "—" ? `<button class="act-btn ${u.isDeviceBanned ? "" : "danger"} ${u.isDeviceBanned ? "q-unban-dev" : "q-ban-dev"}" data-dev="${esc(u.lastDeviceId)}" data-name="${esc(u.name)}" data-ip="${esc(u.lastIp || "")}">${u.isDeviceBanned ? "Unban Dev" : "Ban Dev"}</button>` : ""}
                <button class="act-btn danger u-del" data-key="${esc(u.nameKey)}" data-name="${esc(u.name)}">Delete</button>
              </div>
            </td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="7" class="muted">No users matched your search.</td></tr>`;

  if (setHtmlIfChanged("adm-users-tbody", usersHtml)) {
    document.querySelectorAll(".u-inspect").forEach((b) => b.addEventListener("click", () => openDossier(b.dataset.key)));
    document.querySelectorAll(".u-pw").forEach((b) => b.addEventListener("click", () => resetPasswordPrompt(b.dataset.key, b.dataset.name)));
    document.querySelectorAll(".u-stats").forEach((b) => b.addEventListener("click", () => resetStatsAction(b.dataset.key, b.dataset.name)));
    document.querySelectorAll(".u-ban").forEach((b) => b.addEventListener("click", () => toggleBanAction(b.dataset.key, b.dataset.ban === "1")));
    document.querySelectorAll(".u-mute").forEach((b) => b.addEventListener("click", () => toggleMuteAction(b.dataset.key, b.dataset.mute === "1")));
    document.querySelectorAll(".u-del").forEach((b) => b.addEventListener("click", () => deleteUserAction(b.dataset.key, b.dataset.name)));
  }
}

function renderAdminAuditLogs(data = lastOverviewData) {
  if (!data) return;
  const term = (document.getElementById("adm-log-filter")?.value || "").trim().toLowerCase();
  const groupedList = document.getElementById("adm-grouped-logs-list");
  const rawWrap = document.getElementById("adm-raw-logs-wrap");
  const btnGrp = document.getElementById("adm-log-mode-grouped");
  const btnRaw = document.getElementById("adm-log-mode-raw");

  if (btnGrp) {
    btnGrp.style.background = adminLogViewMode === "grouped" ? "var(--primary)" : "";
    btnGrp.style.color = adminLogViewMode === "grouped" ? "#fff" : "";
  }
  if (btnRaw) {
    btnRaw.style.background = adminLogViewMode === "raw" ? "var(--primary)" : "";
    btnRaw.style.color = adminLogViewMode === "raw" ? "#fff" : "";
  }
  if (groupedList) groupedList.classList.toggle("hidden", adminLogViewMode !== "grouped");
  if (rawWrap) rawWrap.classList.toggle("hidden", adminLogViewMode !== "raw");

  const groups = (data.groupedAuthLogs || []).filter((g) => {
    if (!term) return true;
    return (
      String(g.displayName || "").toLowerCase().includes(term) ||
      String(g.nameKey || "").includes(term) ||
      (g.distinctIps || []).some((ip) => ip.toLowerCase().includes(term)) ||
      (g.deviceIds || []).some((d) => d.toLowerCase().includes(term))
    );
  });

  if (groupedList) {
    const grpHtml = groups.length
      ? groups
          .map(
            (g) => `<div class="grouped-user-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                <div>
                  <strong style="font-size:0.96rem">${esc(g.displayName)}</strong>
                  <span class="badge blue">${g.totalEvents} events</span>
                  <span class="badge ${g.distinctIps.length > 1 ? "warn" : ""}">🌐 ${g.distinctIps.length} IP${g.distinctIps.length === 1 ? "" : "s"}</span>
                  ${g.ipChangesCount > 0 ? `<span class="badge bad">⚠️ ${g.ipChangesCount} IP change${g.ipChangesCount === 1 ? "" : "s"}</span>` : ""}
                  <span class="badge">Last: ${esc(g.latestEvent)}</span>
                </div>
                <div class="act-btns">
                  <button type="button" class="act-btn grp-inspect" data-key="${esc(g.nameKey)}">📊 Extensive Report →</button>
                </div>
              </div>
              <div style="margin-bottom:6px">
                ${(g.distinctIps || []).map((ip) => `<span class="ip-chip">IP: ${esc(ip)}</span>`).join("")}
                ${(g.deviceIds || []).map((d) => `<span class="ip-chip">Dev: ${esc(d)}</span>`).join("")}
              </div>
              <div class="mini-list" style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:6px 8px">
                ${(g.events || [])
                  .slice(0, 4)
                  .map(
                    (ev) => `<div class="trail-row" style="padding:4px 2px">
                      <span><strong>${esc(ev.eventType)}</strong> <span class="muted">${esc(ev.details || "")}</span></span>
                      <span class="mono-sm muted" style="white-space:nowrap">${esc(ev.ip)} • ${fmtDate(ev.createdAt)}</span>
                    </div>`
                  )
                  .join("")}
              </div>
            </div>`
          )
          .join("")
      : `<p class="muted">No user activity trails matched your filter.</p>`;

    if (setHtmlIfChanged(groupedList, grpHtml)) {
      groupedList.querySelectorAll(".grp-inspect").forEach((b) => {
        b.addEventListener("click", () => openDossier(b.dataset.key));
      });
    }
  }

  const rawRows = (data.recentAuthLogs || []).filter((l) => {
    if (!term) return true;
    return (
      String(l.displayName || "").toLowerCase().includes(term) ||
      String(l.ip || "").toLowerCase().includes(term) ||
      String(l.eventType || "").toLowerCase().includes(term)
    );
  });
  setHtmlIfChanged(
    "adm-logs-tbody",
    rawRows.length
      ? rawRows
          .map((l) => {
            const bCls = l.eventType.includes("fail") || l.eventType.includes("ban") || l.eventType.includes("delete") || l.eventType.includes("blocked") ? "bad" : l.eventType.includes("reset") ? "warn" : "blue";
            return `<tr>
              <td class="muted" style="font-size:0.76rem;white-space:nowrap">${fmtDate(l.createdAt)}</td>
              <td><span class="badge ${bCls}">${esc(l.eventType)}</span></td>
              <td><strong>${esc(l.displayName)}</strong></td>
              <td class="mono-sm">${esc(l.ip || "—")}</td>
              <td class="mono-sm" style="font-size:0.74rem">${esc(l.deviceId || "—")}</td>
              <td>${esc(l.details || "")}</td>
              <td class="muted" style="font-size:0.75rem">${esc(shortUa(l.userAgent))}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="muted">No raw auth logs match.</td></tr>`
  );
}

document.getElementById("adm-log-mode-grouped")?.addEventListener("click", () => {
  adminLogViewMode = "grouped";
  renderAdminAuditLogs();
});
document.getElementById("adm-log-mode-raw")?.addEventListener("click", () => {
  adminLogViewMode = "raw";
  renderAdminAuditLogs();
});
document.getElementById("adm-log-filter")?.addEventListener("input", () => renderAdminAuditLogs());

document.getElementById("adm-export-users-csv")?.addEventListener("click", () => {
  const q = document.getElementById("adm-user-search").value.trim();
  const filter = document.getElementById("adm-user-filter").value;
  downloadAdminExport(`/api/admin/users/export?format=csv&q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}`, `cse306-users-report-${new Date().toISOString().slice(0, 10)}.csv`).catch((err) => alert(err.message));
});
document.getElementById("adm-export-users-json")?.addEventListener("click", () => {
  const q = document.getElementById("adm-user-search").value.trim();
  const filter = document.getElementById("adm-user-filter").value;
  downloadAdminExport(`/api/admin/users/export?format=json&q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}`, `cse306-users-report-${new Date().toISOString().slice(0, 10)}.json`).catch((err) => alert(err.message));
});
document.getElementById("adm-export-feedback-csv")?.addEventListener("click", () => {
  downloadAdminExport(`/api/admin/feedback/export?format=csv`, `cse306-feedback-${new Date().toISOString().slice(0, 10)}.csv`).catch((err) => alert(err.message));
});
document.getElementById("adm-export-overview-json")?.addEventListener("click", () => {
  if (!lastOverviewData) return;
  const blob = new Blob([JSON.stringify(lastOverviewData, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `cse306-admin-overview-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

async function openDossier(nameKey) {
  const modal = document.getElementById("adm-dossier-modal");
  const body = document.getElementById("dos-body");
  modal.classList.remove("hidden");
  body.innerHTML = "Loading extensive user dossier...";
  try {
    const d = await api(`/api/admin/users/${encodeURIComponent(nameKey)}`);
    const u = d.user;
    const m = d.summaryMetrics || {};
    document.getElementById("dos-title").textContent = `${u.name} (${u.isRegistered ? "Registered" : "Guest"})`;
    document.getElementById("dos-subtitle").textContent = `Key: ${u.nameKey} • Joined: ${fmtDate(u.createdAt)} • Status: ${u.isBanned ? "SUSPENDED" : "Active"} • ${m.distinctIps || 0} IP(s), ${m.ipChangesCount || 0} IP change(s)`;

    const renderTimelineRows = (catFilter = "all") => {
      const rows = (d.timeline || []).filter((t) => catFilter === "all" || t.category === catFilter);
      if (!rows.length) return `<p class="muted" style="padding:10px">No matching trail entries recorded.</p>`;
      return rows
        .map((t) => {
          const bCls = t.severity === "bad" ? "bad" : t.severity === "warn" ? "warn" : t.severity === "ok" ? "ok" : "blue";
          return `<div class="trail-row">
            <div style="flex:1;min-width:0">
              <span class="badge ${bCls}">${esc(t.kind)}</span> <strong>${esc(t.title)}</strong>
              ${t.details ? `<div class="muted" style="font-size:0.78rem;margin-top:2px;white-space:pre-line">${esc(t.details)}</div>` : ""}
            </div>
            <div class="mono-sm muted" style="text-align:right;white-space:nowrap;font-size:0.74rem">
              ${t.ip ? `<div>${esc(t.ip)}</div>` : ""}
              ${t.deviceId ? `<div>${esc(t.deviceId)}</div>` : ""}
              <div>${fmtDate(t.at)}</div>
            </div>
          </div>`;
        })
        .join("");
    };

    body.innerHTML = `
      <div class="dossier-grid">
        <div class="dossier-stat"><small>Distinct IPs / Changes</small><strong>${m.distinctIps || 0} IPs • ${m.ipChangesCount || 0} hops</strong></div>
        <div class="dossier-stat"><small>Last IP / Signup IP</small><strong class="mono-sm">${esc(u.lastIp)} / ${esc(u.signupIp)}</strong></div>
        <div class="dossier-stat"><small>Devices / Linked Aliases</small><strong>${m.distinctDevices || 0} dev • ${m.linkedAccountsCount || 0} alts</strong></div>
        <div class="dossier-stat"><small>ELO / Score</small><strong>${u.elo} (${esc(u.tier?.name || "")}) • ${u.totalScore} pts</strong></div>
        <div class="dossier-stat"><small>Solved / Sets</small><strong>${u.questionsSolved}/${u.questionsAttempted} (${u.accuracy}%) • ${u.setsCompleted} sets</strong></div>
        <div class="dossier-stat"><small>Chats / Flags / Reports</small><strong>${m.chatsCount || 0} / ${m.flagsCount || 0} / ${m.reportsAgainstCount || 0}</strong></div>
      </div>

      <div class="act-btns" style="margin-bottom:10px">
        <button type="button" class="btn-primary" id="dos-export-json">📥 Export Full Report (JSON)</button>
        <button type="button" class="btn-outline" id="dos-export-csv">📊 Export Trail (CSV)</button>
        ${u.isRegistered ? `<button class="btn-outline" id="dos-reset-pw">🔑 Reset Password</button>` : ""}
        <button class="btn-outline" id="dos-reset-stats">↺ Reset Stats &amp; ELO</button>
        ${u.isRegistered ? `<button class="btn-outline" id="dos-ban-btn">${u.isBanned ? "✅ Unban Account" : "⛔ Suspend Account"}</button>` : ""}
        ${(u.lastDeviceId && u.lastDeviceId !== "—") ? `<button class="btn-danger q-${u.isDeviceBanned ? "unban" : "ban"}-dev" data-dev="${esc(u.lastDeviceId)}" data-name="${esc(u.name)}" data-ip="${esc(u.lastIp || "")}">${u.isDeviceBanned ? "✅ Unban Device" : "📵 Ban Device"}</button>` : ""}
        ${(u.lastIp && u.lastIp !== "—") ? `<button class="btn-outline q-${u.isIpBanned ? "unban" : "ban"}-ip" data-ip="${esc(u.lastIp)}" data-name="${esc(u.name)}">${u.isIpBanned ? "✅ Unban IP" : "🌐 Ban IP"}</button>` : ""}
        <button class="btn-danger" id="dos-del-btn">🗑️ Delete Account</button>
      </div>

      <div class="dossier-tabs">
        <button type="button" class="dossier-tab active" data-dtab="overview">🌐 IPs, Changes &amp; Devices</button>
        <button type="button" class="dossier-tab" data-dtab="trail">🕒 Full Activity Trail (${(d.timeline || []).length})</button>
        <button type="button" class="dossier-tab" data-dtab="chats">💬 Chats &amp; Moderation (${(d.chatMessages || []).length + (d.suspiciousFlags || []).length})</button>
        <button type="button" class="dossier-tab" data-dtab="quizzes">🎯 Quizzes &amp; 1v1s (${(d.attempts || []).length + (d.battles || []).length})</button>
      </div>

      <div id="dos-pane-overview" class="dos-pane">
        <h4 style="margin:6px 0">Detected IP Changes (${(d.ipChanges || []).length})</h4>
        <div class="mini-list" style="max-height:130px;overflow-y:auto;margin-bottom:10px">
          ${(d.ipChanges || []).length
            ? d.ipChanges.map((c) => `<div class="mini-row"><span><strong>${esc(c.fromIp)} → ${esc(c.toIp)}</strong> <span class="muted">(${esc(c.source)})</span></span><span class="muted">${fmtDate(c.at)}</span></div>`).join("")
            : `<div class="muted">No IP address changes detected for this user yet.</div>`}
        </div>

        <h4 style="margin:8px 0 6px">All Observed IP Addresses (${(d.ipHistory || []).length})</h4>
        <div class="mini-list" style="max-height:140px;overflow-y:auto;margin-bottom:10px">
          ${(d.ipHistory || []).length
            ? d.ipHistory.map((ipr) => `<div class="mini-row"><span><strong class="mono-sm">${esc(ipr.ip)}</strong> <span class="badge">${ipr.hits} hits</span> <span class="muted" style="font-size:0.75rem">${esc((ipr.sources || []).join(", "))}</span></span><span class="muted" style="font-size:0.75rem">${fmtDate(ipr.firstSeen)} → ${fmtDate(ipr.lastSeen)}</span></div>`).join("")
            : `<div class="muted">No IP telemetry recorded.</div>`}
        </div>

        <h4 style="margin:8px 0 6px">Device Fingerprints (${(d.deviceHistory || []).length}) &amp; Linked Aliases (${(d.linkedAccounts || []).length})</h4>
        <div class="mini-list" style="max-height:140px;overflow-y:auto">
          ${(d.deviceHistory || []).map((dv) => `<div class="mini-row"><span><strong class="mono-sm">${esc(dv.deviceId)}</strong> <span class="badge">${dv.hits} hits</span></span><span class="muted" style="font-size:0.75rem">${esc((dv.userAgents || []).map(shortUa).join(", ") || "—")}</span></div>`).join("")}
          ${(d.linkedAccounts || []).length
            ? d.linkedAccounts.map((la) => `<div class="mini-row"><span>⚠️ Same device alias: <strong>${esc(la.name)}</strong> ${la.isRegistered ? `<span class="badge ok">Registered</span>` : `<span class="badge">Guest</span>`}</span><button type="button" class="act-btn dos-jump-user" data-key="${esc(la.nameKey)}">Inspect Alias →</button></div>`).join("")
            : `<div class="muted">No other usernames seen on this user's devices.</div>`}
        </div>
      </div>

      <div id="dos-pane-trail" class="dos-pane hidden">
        <div class="act-btns" style="margin-bottom:8px">
          <button type="button" class="act-btn dos-trail-filter" data-cat="all">All (${(d.timeline || []).length})</button>
          <button type="button" class="act-btn dos-trail-filter" data-cat="auth">IP &amp; Auth</button>
          <button type="button" class="act-btn dos-trail-filter" data-cat="quiz">Quiz &amp; 1v1</button>
          <button type="button" class="act-btn dos-trail-filter" data-cat="chat">Chat</button>
          <button type="button" class="act-btn dos-trail-filter" data-cat="moderation">Flags &amp; Reports</button>
        </div>
        <div id="dos-trail-list" style="max-height:330px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;background:var(--surface-2)">
          ${renderTimelineRows("all")}
        </div>
      </div>

      <div id="dos-pane-chats" class="dos-pane hidden">
        <h4 style="margin:6px 0">Permanent Chat History (${(d.chatMessages || []).length})</h4>
        <div class="mini-list" style="max-height:180px;overflow-y:auto;margin-bottom:10px">
          ${(d.chatMessages || []).length
            ? d.chatMessages.map((m) => `<div class="mini-row"><span><span class="badge blue">${esc(m.room)}</span> ${m.isDeleted ? `<span class="badge warn">Hidden</span>` : ""} ${esc(m.message)}</span><span class="mono-sm muted">${esc(m.ip || "—")} • ${fmtDate(m.createdAt)}</span></div>`).join("")
            : `<div class="muted">No chat messages from this user.</div>`}
        </div>
        <h4 style="margin:8px 0 6px">Auto-Flags &amp; User Reports</h4>
        <div class="mini-list" style="max-height:150px;overflow-y:auto">
          ${(d.suspiciousFlags || []).map((f) => `<div class="mini-row" style="flex-direction:column;align-items:flex-start"><span><span class="badge bad">${esc(f.flagType)}</span> <strong>${esc(f.summary)}</strong> (${f.hitCount}x)</span>${f.details ? `<span class="muted" style="font-size:0.76rem;white-space:pre-line">${esc(f.details)}</span>` : ""}</div>`).join("")}
          ${(d.reportsAgainst || []).map((r) => `<div class="mini-row"><span><span class="badge warn">Reported: ${esc(r.reason)}</span> by <strong>${esc(r.reporterName)}</strong> ${esc(r.details || "")}</span><span class="muted">${fmtDate(r.createdAt)}</span></div>`).join("")}
          ${!(d.suspiciousFlags || []).length && !(d.reportsAgainst || []).length ? `<div class="muted">Clean record — no flags or user reports.</div>` : ""}
        </div>
      </div>

      <div id="dos-pane-quizzes" class="dos-pane hidden">
        <h4 style="margin:6px 0">Recent Quiz Set Attempts (${(d.attempts || []).length})</h4>
        <div class="mini-list" style="max-height:170px;overflow-y:auto;margin-bottom:10px">
          ${(d.attempts || []).length
            ? d.attempts.map((a) => `<div class="mini-row"><span>Seed <strong>${esc(a.seed)}</strong> • ${a.correctCount}/${a.totalCount} correct • <strong>${a.score}/${a.maxScore} pts</strong></span><span class="muted">${Math.round((a.elapsedMs || 0) / 1000)}s • ${fmtDate(a.createdAt)}</span></div>`).join("")
            : `<div class="muted">No full set submissions recorded yet.</div>`}
        </div>
        <h4 style="margin:8px 0 6px">1v1 Battle Matches (${(d.battles || []).length})</h4>
        <div class="mini-list" style="max-height:150px;overflow-y:auto">
          ${(d.battles || []).length
            ? d.battles.map((b) => `<div class="mini-row"><span>Room <strong>${esc(b.roomCode)}</strong> (${esc(b.status)}) • ${b.score} pts • ELO ${b.eloBefore} → ${b.eloAfter ?? b.eloBefore}</span><span class="muted">${fmtDate(b.createdAt)}</span></div>`).join("")
            : `<div class="muted">No 1v1 matches played yet.</div>`}
        </div>
      </div>
    `;

    body.querySelectorAll(".dossier-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        body.querySelectorAll(".dossier-tab").forEach((b) => b.classList.toggle("active", b === btn));
        body.querySelectorAll(".dos-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `dos-pane-${btn.dataset.dtab}`));
      });
    });
    body.querySelectorAll(".dos-trail-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        const listEl = document.getElementById("dos-trail-list");
        if (listEl) listEl.innerHTML = renderTimelineRows(btn.dataset.cat);
      });
    });
    body.querySelectorAll(".dos-jump-user").forEach((btn) => {
      btn.addEventListener("click", () => openDossier(btn.dataset.key));
    });
    document.getElementById("dos-export-json")?.addEventListener("click", () => {
      downloadAdminExport(`/api/admin/users/${encodeURIComponent(u.nameKey)}/export?format=json`, `cse306-dossier-${u.nameKey}.json`).catch((err) => alert(err.message));
    });
    document.getElementById("dos-export-csv")?.addEventListener("click", () => {
      downloadAdminExport(`/api/admin/users/${encodeURIComponent(u.nameKey)}/export?format=csv`, `cse306-dossier-${u.nameKey}.csv`).catch((err) => alert(err.message));
    });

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

document.getElementById("adm-sec-save-btn")?.addEventListener("click", async () => {
  const btn = document.getElementById("adm-sec-save-btn");
  const msgEl = document.getElementById("adm-sec-save-msg");
  const payload = {
    requireAuthChat: Boolean(document.getElementById("cfg-auth-chat")?.checked),
    requireAuthBattles: Boolean(document.getElementById("cfg-auth-battles")?.checked),
    autoBanSlurs: Boolean(document.getElementById("cfg-autoban-slurs")?.checked),
  };
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Saving...";
  }
  if (msgEl) {
    msgEl.style.color = "var(--muted)";
    msgEl.textContent = "Saving security rules to backend...";
  }
  try {
    const res = await api("/api/admin/security-settings", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const saved = res.securitySettings || payload;
    secSettingsDirty = false;
    const cfgChat = document.getElementById("cfg-auth-chat");
    const cfgBat = document.getElementById("cfg-auth-battles");
    const cfgAuto = document.getElementById("cfg-autoban-slurs");
    if (cfgChat) cfgChat.checked = Boolean(saved.requireAuthChat);
    if (cfgBat) cfgBat.checked = Boolean(saved.requireAuthBattles);
    if (cfgAuto) cfgAuto.checked = Boolean(saved.autoBanSlurs);
    const secStatus = document.getElementById("adm-sec-status");
    if (secStatus) {
      const locks = [saved.requireAuthChat ? "Chat Auth" : "", saved.requireAuthBattles ? "1v1 Auth" : "", saved.autoBanSlurs ? "AutoBan Slurs" : ""].filter(Boolean);
      secStatus.textContent = locks.length ? locks.join(" • ") : "Open Defaults";
    }
    if (msgEl) {
      msgEl.style.color = "var(--green)";
      msgEl.textContent = `✓ Saved to backend (Chat Sign-In: ${saved.requireAuthChat ? "ON" : "OFF"}, 1v1 Sign-In: ${saved.requireAuthBattles ? "ON" : "OFF"}, Auto-Ban Slurs: ${saved.autoBanSlurs ? "ON" : "OFF"})`;
    }
    refreshAll();
  } catch (err) {
    if (msgEl) {
      msgEl.style.color = "var(--red)";
      msgEl.textContent = `Failed to save: ${err.message}`;
    } else {
      alert(err.message);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Save Security Rules";
    }
  }
});

document.getElementById("adm-manual-ban-dev")?.addEventListener("click", async () => {
  const deviceId = document.getElementById("adm-manual-ban-val")?.value.trim();
  const reason = document.getElementById("adm-manual-ban-reason")?.value.trim() || "Banned manually by admin";
  const msgEl = document.getElementById("adm-manual-ban-msg");
  if (!deviceId) {
    if (msgEl) {
      msgEl.style.color = "var(--amber)";
      msgEl.textContent = "Enter a fp-... Device ID first.";
    }
    return;
  }
  try {
    await api("/api/admin/bans/device", { method: "POST", body: JSON.stringify({ deviceId, banned: true, reason }) });
    document.getElementById("adm-manual-ban-val").value = "";
    if (msgEl) {
      msgEl.style.color = "var(--green)";
      msgEl.textContent = `✓ Banned device ${deviceId}`;
    }
    refreshAll();
  } catch (err) {
    if (msgEl) {
      msgEl.style.color = "var(--red)";
      msgEl.textContent = err.message;
    } else {
      alert(err.message);
    }
  }
});

document.getElementById("adm-manual-ban-ip")?.addEventListener("click", async () => {
  const ip = document.getElementById("adm-manual-ban-val")?.value.trim();
  const reason = document.getElementById("adm-manual-ban-reason")?.value.trim() || "Banned manually by admin";
  const msgEl = document.getElementById("adm-manual-ban-msg");
  if (!ip) {
    if (msgEl) {
      msgEl.style.color = "var(--amber)";
      msgEl.textContent = "Enter an IP address first.";
    }
    return;
  }
  try {
    await api("/api/admin/bans/ip", { method: "POST", body: JSON.stringify({ ip, banned: true, reason }) });
    document.getElementById("adm-manual-ban-val").value = "";
    if (msgEl) {
      msgEl.style.color = "var(--green)";
      msgEl.textContent = `✓ Banned IP ${ip}`;
    }
    refreshAll();
  } catch (err) {
    if (msgEl) {
      msgEl.style.color = "var(--red)";
      msgEl.textContent = err.message;
    } else {
      alert(err.message);
    }
  }
});

document.addEventListener("click", async (e) => {
  const banDev = e.target.closest(".q-ban-dev");
  if (banDev) {
    const dev = banDev.dataset.dev;
    const name = banDev.dataset.name || "";
    const reason = window.prompt(`Ban device "${dev}" (${name || "user"})? Enter reason:`, "Abuse / spam / slur violation");
    if (reason === null) return;
    try {
      await api("/api/admin/bans/device", { method: "POST", body: JSON.stringify({ deviceId: dev, targetName: name, ip: banDev.dataset.ip || "", banned: true, reason }) });
      refreshAll();
    } catch (err) {
      alert(err.message);
    }
    return;
  }
  const unbanDev = e.target.closest(".q-unban-dev");
  if (unbanDev) {
    try {
      await api("/api/admin/bans/device", { method: "POST", body: JSON.stringify({ deviceId: unbanDev.dataset.dev, banned: false }) });
      refreshAll();
    } catch (err) {
      alert(err.message);
    }
    return;
  }
  const banIp = e.target.closest(".q-ban-ip");
  if (banIp) {
    const ip = banIp.dataset.ip;
    const name = banIp.dataset.name || "";
    if (!window.confirm(`Ban IP "${ip}" (${name || "user"})? Warning: shared campus Wi-Fi NAT may share one IP across multiple students.`)) return;
    try {
      await api("/api/admin/bans/ip", { method: "POST", body: JSON.stringify({ ip, targetName: name, banned: true, reason: "Network IP banned by admin" }) });
      refreshAll();
    } catch (err) {
      alert(err.message);
    }
    return;
  }
  const unbanIp = e.target.closest(".q-unban-ip");
  if (unbanIp) {
    try {
      await api("/api/admin/bans/ip", { method: "POST", body: JSON.stringify({ ip: unbanIp.dataset.ip, banned: false }) });
      refreshAll();
    } catch (err) {
      alert(err.message);
    }
  }
});

(async function boot() {
  if (adminToken) {
    try {
      setLoggedInUi(true);
      await refreshAll();
      connectAdminStream();
      startAutoRefresh();
    } catch {
      setLoggedInUi(false);
    }
  } else {
    setLoggedInUi(false);
  }
})();
