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

function signToken(payload) {
  const data = {
    ...payload,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const b64 = Buffer.from(JSON.stringify(data)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(b64).digest("base64url");
  return `${b64}.${sig}`;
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
  if (elo >= 1600) return { level: 5, name: "Cyber Architect", badge: "👑", color: "#f59e0b" };
  if (elo >= 1400) return { level: 4, name: "Platinum BGP", badge: "💎", color: "#38bdf8" };
  if (elo >= 1200) return { level: 3, name: "Gold Router", badge: "⚡", color: "#fbbf24" };
  if (elo >= 1050) return { level: 2, name: "Silver Switch", badge: "🛡️", color: "#cbd5e1" };
  return { level: 1, name: "Bronze Node", badge: "🔰", color: "#d97706" };
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  computeTier,
};
