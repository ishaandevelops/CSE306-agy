const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function getSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  const dir = process.env.DB_DIR || path.join(__dirname, "..", "storage");
  fs.mkdirSync(dir, { recursive: true });
  const secretPath = path.join(dir, ".auth_secret");
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, "utf8").trim();
  }
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(secretPath, generated, "utf8");
  return generated;
}

const SECRET = getSecret();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || "").split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(payload, ttlMs = 30 * 24 * 60 * 60 * 1000) {
  const data = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const b64 = Buffer.from(JSON.stringify(data)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

function timingSafeStrEq(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Default admin credentials verifier hash (scrypt salted; set ADMIN_PASSWORD in Render Environment to customize)
const DEFAULT_ADMIN_HASH =
  "e8603c0518ff71b6899f4cff67d1e2d6:ff6e8c67b73e9f9f354b0a2c9fa6dcf2fd1f2ac1781cf02cce71a324be707b313bc382fa5c7039e22fad5cee5e0e412b211d593073e97040472e0b7b1db42a33";

let cachedAutoAdmin = null;
function getAdminConfig() {
  const username = String(process.env.ADMIN_USERNAME || "admin").trim() || "admin";
  if (process.env.ADMIN_PASSWORD) {
    return { username, plainPassword: process.env.ADMIN_PASSWORD, source: "env-password" };
  }
  if (process.env.ADMIN_PASSWORD_HASH) {
    return { username, passwordHash: process.env.ADMIN_PASSWORD_HASH, source: "env-hash" };
  }
  if (cachedAutoAdmin) return cachedAutoAdmin;
  const dir = process.env.DB_DIR || path.join(__dirname, "..", "storage");
  fs.mkdirSync(dir, { recursive: true });
  const credPath = path.join(dir, ".admin_credentials.json");
  if (fs.existsSync(credPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(credPath, "utf8"));
      if (parsed && parsed.passwordHash) {
        cachedAutoAdmin = { username: parsed.username || username, passwordHash: parsed.passwordHash, source: "generated-file" };
        return cachedAutoAdmin;
      }
    } catch {
      // fall through and initialize default hash
    }
  }
  const passwordHash = DEFAULT_ADMIN_HASH;
  fs.writeFileSync(credPath, JSON.stringify({ username, passwordHash, createdAt: Date.now() }), { mode: 0o600 });
  console.log(`[ADMIN] Initialized admin account "${username}" (set ADMIN_PASSWORD env var to use a custom password).`);
  cachedAutoAdmin = { username, passwordHash, source: "default-hash" };
  return cachedAutoAdmin;
}

function verifyAdminCredentials(username, password) {
  const cfg = getAdminConfig();
  if (!timingSafeStrEq(String(username || "").trim().toLowerCase(), cfg.username.toLowerCase())) {
    return false;
  }
  if (cfg.passwordHash) {
    return verifyPassword(String(password || ""), cfg.passwordHash);
  }
  if (cfg.plainPassword) {
    return timingSafeStrEq(String(password || ""), cfg.plainPassword);
  }
  return false;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  const expected = crypto.createHmac("sha256", SECRET).update(b64).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function computeTier(elo = 1000) {
  if (elo >= 1600) return { level: 5, name: "Champion", badge: "👑", color: "#d97706" };
  if (elo >= 1400) return { level: 4, name: "Expert", badge: "💎", color: "#2563eb" };
  if (elo >= 1200) return { level: 3, name: "Pro", badge: "⚡", color: "#7c3aed" };
  if (elo >= 1050) return { level: 2, name: "Contender", badge: "🛡️", color: "#059669" };
  return { level: 1, name: "Rookie", badge: "🌱", color: "#64748b" };
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  computeTier,
  getAdminConfig,
  verifyAdminCredentials,
};
