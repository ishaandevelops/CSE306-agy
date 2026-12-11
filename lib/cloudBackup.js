const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const DATA_DIR = process.env.DB_DIR || path.join(__dirname, "..", "storage");
const DB_PATH = path.join(DATA_DIR, "cse306_arena.sqlite");

function getProviderConfig() {
  const gistId = String(process.env.BACKUP_GIST_ID || "").trim();
  const gistToken = String(process.env.GITHUB_BACKUP_TOKEN || process.env.BACKUP_GIST_TOKEN || "").trim();
  if (gistId && gistToken) {
    return {
      provider: "github-gist",
      label: `GitHub Private Gist (${gistId.slice(0, 8)}…)`,
      gistId,
      gistToken,
    };
  }
  const upstashUrl = String(process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/+$/, "");
  const upstashToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (upstashUrl && upstashToken) {
    return {
      provider: "upstash-redis",
      label: "Upstash Redis Cloud",
      upstashUrl,
      upstashToken,
    };
  }
  return {
    provider: "local-disk",
    label: process.env.DB_DIR ? `Filesystem (${process.env.DB_DIR})` : "Local storage/",
  };
}

function isCloudEnabled() {
  const cfg = getProviderConfig();
  return cfg.provider === "github-gist" || cfg.provider === "upstash-redis";
}

function encodeSnapshotBuffer(dbPath = DB_PATH) {
  const raw = fs.readFileSync(dbPath);
  return zlib.gzipSync(raw, { level: 9 }).toString("base64");
}

function applySnapshotBase64(b64, dbPath = DB_PATH) {
  const gz = Buffer.from(String(b64 || "").trim(), "base64");
  const raw = zlib.gunzipSync(gz);
  if (raw.subarray(0, 15).toString("utf8") !== "SQLite format 3") {
    throw new Error("Backup file is not a valid SQLite database.");
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  try { fs.rmSync(`${dbPath}-wal`, { force: true }); } catch {}
  try { fs.rmSync(`${dbPath}-shm`, { force: true }); } catch {}
  fs.writeFileSync(dbPath, raw);
  return raw.length;
}

let restoreAttemptFailed = false;
let dirtyFlag = false;
let firstDirtyAt = 0;
let syncInFlight = null;
let syncTimer = null;
let lastSyncAt = 0;

function isDirty() {
  return dirtyFlag;
}

async function restoreIfConfigured(dbPath = DB_PATH) {
  const cfg = getProviderConfig();
  if (cfg.provider === "local-disk") return { restored: false, provider: cfg.provider };

  try {
    if (cfg.provider === "github-gist") {
      const resp = await fetch(`https://api.github.com/gists/${cfg.gistId}`, {
        headers: {
          Authorization: `Bearer ${cfg.gistToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "cse306-network-lab",
        },
      });
      if (!resp.ok) {
        restoreAttemptFailed = true;
        console.warn(`[BACKUP] GitHub Gist restore failed (HTTP ${resp.status}) — protecting remote snapshot from overwrite.`);
        return { restored: false, provider: cfg.provider };
      }
      const data = await resp.json();
      const secretFile = data?.files?.["cse306_auth_secret.txt"];
      if (!process.env.AUTH_SECRET && secretFile?.content && secretFile.content.trim().length >= 32) {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        fs.writeFileSync(path.join(path.dirname(dbPath), ".auth_secret"), secretFile.content.trim(), "utf8");
      }

      const file = data?.files?.["cse306_arena.sqlite.gz.b64"];
      let content = file?.content || "";
      if (file?.truncated && file?.raw_url) {
        const rawResp = await fetch(file.raw_url, {
          headers: { Authorization: `Bearer ${cfg.gistToken}`, "User-Agent": "cse306-network-lab" },
        });
        if (!rawResp.ok) {
          restoreAttemptFailed = true;
          return { restored: false, provider: cfg.provider };
        }
        content = await rawResp.text();
      }
      if (!content || content.trim() === "{}" || content.length < 32) {
        console.log("[BACKUP] Gist exists with no prior DB snapshot yet; initializing fresh DB.");
        restoreAttemptFailed = false;
        return { restored: false, provider: cfg.provider };
      }
      const bytes = applySnapshotBase64(content, dbPath);
      restoreAttemptFailed = false;
      console.log(`[BACKUP] Restored ${bytes} bytes from GitHub Gist cleanly.`);
      return { restored: true, bytes, provider: cfg.provider };
    }

    if (cfg.provider === "upstash-redis") {
      const resp = await fetch(`${cfg.upstashUrl}/get/cse306:sqlite_backup`, {
        headers: { Authorization: `Bearer ${cfg.upstashToken}` },
      });
      if (!resp.ok) {
        restoreAttemptFailed = true;
        return { restored: false, provider: cfg.provider };
      }
      const data = await resp.json();
      if (!data?.result) {
        restoreAttemptFailed = false;
        return { restored: false, provider: cfg.provider };
      }
      const bytes = applySnapshotBase64(data.result, dbPath);
      restoreAttemptFailed = false;
      console.log(`[BACKUP] Restored ${bytes} bytes from Upstash Redis cleanly.`);
      return { restored: true, bytes, provider: cfg.provider };
    }
  } catch (err) {
    restoreAttemptFailed = true;
    console.error("[BACKUP] Restore error (remote overwrite locked for safety):", err.message);
  }
  return { restored: false, provider: cfg.provider };
}

async function uploadNow(checkpointFn, countsFn = null, opts = {}) {
  const force = Boolean(opts && opts.force);
  const dbPath = (opts && opts.dbPath) || DB_PATH;
  const cfg = getProviderConfig();
  if (cfg.provider === "local-disk") return { ok: false, reason: "no-cloud-config" };
  if (restoreAttemptFailed && !force) {
    return { ok: false, reason: "skipped-after-restore-failure" };
  }
  if (syncInFlight) {
    if (!force) return syncInFlight;
    try { await syncInFlight; } catch {}
  }

  syncInFlight = (async () => {
    try {
      if (typeof checkpointFn === "function") checkpointFn();
      const counts = typeof countsFn === "function" ? countsFn() : null;
      if (counts && force !== true) {
        const total = (counts.users || 0) + (counts.players || 0) + (counts.chats || 0) + (counts.events || 0);
        if (total === 0) {
          console.log("[BACKUP] Skipped upload (empty DB):", { force, counts });
          return { ok: false, reason: "skipped-empty-db", counts };
        }
      }

      const b64 = encodeSnapshotBuffer(dbPath);
      if (cfg.provider === "github-gist") {
        const files = {
          "cse306_arena.sqlite.gz.b64": { content: b64 },
        };
        const secretPath = path.join(path.dirname(dbPath), ".auth_secret");
        if (fs.existsSync(secretPath)) {
          const secVal = fs.readFileSync(secretPath, "utf8").trim();
          if (secVal.length >= 32) files["cse306_auth_secret.txt"] = { content: secVal };
        }
        if (counts) {
          files["cse306_backup_meta.json"] = {
            content: JSON.stringify({ ...counts, updatedAt: new Date().toISOString() }, null, 2),
          };
        }
        const resp = await fetch(`https://api.github.com/gists/${cfg.gistId}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${cfg.gistToken}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "cse306-network-lab",
          },
          body: JSON.stringify({ files }),
        });
        if (!resp.ok) throw new Error(`Gist upload HTTP ${resp.status}`);
      } else if (cfg.provider === "upstash-redis") {
        const resp = await fetch(`${cfg.upstashUrl}/set/cse306:sqlite_backup`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.upstashToken}`,
            "Content-Type": "text/plain",
          },
          body: b64,
        });
        if (!resp.ok) throw new Error(`Upstash upload HTTP ${resp.status}`);
      }
      lastSyncAt = Date.now();
      dirtyFlag = false;
      firstDirtyAt = 0;
      console.log("[BACKUP] Snapshot synced to", cfg.provider, counts || "");
      return { ok: true, lastSyncAt, counts };
    } catch (err) {
      console.error("[BACKUP] Upload error:", err.message);
      return { ok: false, error: err.message };
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

function scheduleUpload(checkpointFn, countsFn = null, delayMs = 1500) {
  if (!isCloudEnabled()) return;
  const now = Date.now();
  if (!dirtyFlag) {
    dirtyFlag = true;
    firstDirtyAt = now;
  }
  clearTimeout(syncTimer);
  // Ensure bursts flush within max 6s even during continuous class traffic
  const elapsed = now - firstDirtyAt;
  const effectiveDelay = elapsed >= 6000 ? 100 : Math.min(delayMs, 6000 - elapsed);
  syncTimer = setTimeout(() => {
    uploadNow(checkpointFn, countsFn);
  }, effectiveDelay);
}

function getBackupStatus() {
  const cfg = getProviderConfig();
  return {
    provider: cfg.provider,
    label: cfg.label,
    cloudEnabled: isCloudEnabled(),
    restoreAttemptFailed,
    lastSyncAt: lastSyncAt || null,
    dbPath: DB_PATH,
  };
}

module.exports = {
  DB_PATH,
  restoreIfConfigured,
  uploadNow,
  scheduleUpload,
  encodeSnapshotBuffer,
  applySnapshotBase64,
  getBackupStatus,
  isCloudEnabled,
  isDirty,
};
