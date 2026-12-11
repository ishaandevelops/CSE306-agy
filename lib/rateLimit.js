// In-memory sliding-window rate limiter & SSE connection guard (DDoS / spam protection)

const buckets = new Map(); // key -> { count, resetAt }
const sseCounts = new Map(); // ip -> count
const MAX_BUCKETS = 15000;

function getClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || "unknown").slice(0, 64);
}

function pruneBuckets(now) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [k, v] of buckets.entries()) {
    if (v.resetAt <= now) buckets.delete(k);
  }
  if (buckets.size > MAX_BUCKETS) {
    // Drop oldest entries to prevent unbounded memory growth under DDoS
    let toDrop = buckets.size - MAX_BUCKETS;
    for (const k of buckets.keys()) {
      buckets.delete(k);
      if (--toDrop <= 0) break;
    }
  }
}

function checkRateLimit(bucketName, ip, maxHits, windowMs) {
  const now = Date.now();
  pruneBuckets(now);
  const key = `${bucketName}:${ip}`;
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 1, resetAt: now + windowMs };
    buckets.set(key, entry);
    return { allowed: true, remaining: maxHits - 1, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  return { allowed: true, remaining: Math.max(0, maxHits - entry.count), retryAfterSec: 0 };
}

function acquireSseSlot(ip, maxPerIp = 6, maxTotal = 500, currentTotal = 0) {
  if (currentTotal >= maxTotal) {
    return { ok: false, reason: "Server live-stream capacity reached. Try again shortly." };
  }
  const cur = sseCounts.get(ip) || 0;
  if (cur >= maxPerIp) {
    return { ok: false, reason: "Too many open live tabs from your network." };
  }
  sseCounts.set(ip, cur + 1);
  return { ok: true };
}

function releaseSseSlot(ip) {
  const cur = sseCounts.get(ip) || 0;
  if (cur <= 1) sseCounts.delete(ip);
  else sseCounts.set(ip, cur - 1);
}

// Periodic cleanup of expired rate-limit entries
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets.entries()) {
    if (v.resetAt <= now) buckets.delete(k);
  }
}, 60 * 1000).unref();

module.exports = {
  getClientIp,
  checkRateLimit,
  acquireSseSlot,
  releaseSseSlot,
};
