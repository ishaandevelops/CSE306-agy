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
  // Remove stale WAL/SHM before replacing SQLite file cleanly
  try { fs.rmSync(`${dbPath}-wal`, { force: true }); } catch {}
  try { fs.rmSync(`${dbPath}-shm`, { force: true }); } catch {}
  fs.writeFileSync(dbPath, raw);
  return raw.length;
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
        console.warn(`[BACKUP] GitHub Gist restore skipped (HTTP ${resp.status})`);
        return { restored: false, provider: cfg.provider };
      }
      const data = await resp.json();
      const file = data?.files?.["cse306_arena.sqlite.gz.b64"];
      let content = file?.content || "";
      if (file?.truncated && file?.raw_url) {
        const rawResp = await fetch(file.raw_url, {
          headers: { Authorization: `Bearer ${cfg.gistToken}`, "User-Agent": "cse306-network-lab" },
        });
        if (rawResp.ok) content = await rawResp.text();
      }
      if (!content || content.length < 32) {
        console.log("[BACKUP] Gist exists with no prior DB snapshot yet; initializing fresh DB.");
        return { restored: false, provider: cfg.provider };
      }
      const bytes = applySnapshotBase64(content, dbPath);
      console.log(`[BACKUP] Restored ${bytes} bytes from GitHub Gist cleanly.`);
      return { restored: true, bytes, provider: cfg.provider };
    }

    if (cfg.provider === "upstash-redis") {
      const resp = await fetch(`${cfg.upstashUrl}/get/cse306:sqlite_backup`, {
        headers: { Authorization: `Bearer ${cfg.upstashToken}` },
      });
      if (!resp.ok) return { restored: false, provider: cfg.provider };
      const data = await resp.json();
      if (!data?.result) return { restored: false, provider: cfg.provider };
      const bytes = applySnapshotBase64(data.result, dbPath);
      console.log(`[BACKUP] Restored ${bytes} bytes from Upstash Redis cleanly.`);
      return { restored: true, bytes, provider: cfg.provider };
    }
  } catch (err) {
    console.error("[BACKUP] Restore error:", err.message);
  }
  return { restored: false, provider: cfg.provider };
}

let syncInFlight = null;
let syncTimer = null;
let lastSyncAt = 0;

async function uploadNow(checkpointFn, dbPath = DB_PATH) {
  const cfg = getProviderConfig();
  if (cfg.provider === "local-disk") return { ok: false, reason: "no-cloud-config" };
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      if (typeof checkpointFn === "function") checkpointFn();
      const b64 = encodeSnapshotBuffer(dbPath);
      if (cfg.provider === "github-gist") {
        const resp = await fetch(`https://api.github.com/gists/${cfg.gistId}`, {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${cfg.gistToken}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "cse306-network-lab",
          },
          body: JSON.stringify({
            files: {
              "cse306_arena.sqlite.gz.b64": { content: b64 },
            },
          }),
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
      return { ok: true, lastSyncAt };
    } catch (err) {
      console.error("[BACKUP] Upload error:", err.message);
      return { ok: false, error: err.message };
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

function scheduleUpload(checkpointFn, delayMs = 4000) {
  if (!isCloudEnabled()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    uploadNow(checkpointFn);
  }, delayMs);
}

function getBackupStatus() {
  const cfg = getProviderConfig();
  return {
    provider: cfg.provider,
    label: cfg.label,
    cloudEnabled: isCloudEnabled(),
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
};
