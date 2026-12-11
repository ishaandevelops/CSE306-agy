// Profanity, slur & offensive username/chat moderation filter (English + Hinglish)
// Normalizes leetspeak and separator tricks while protecting valid Computer Networks vocabulary.

const SAFE_TECH_WHITELIST = new Set([
  "class",
  "classful",
  "classless",
  "subnet",
  "password",
  "bypass",
  "assign",
  "assignment",
  "analysis",
  "assume",
  "assist",
  "packet",
  "push",
  "bit",
  "bits",
  "byte",
  "dijkstra",
  "hello",
  "shell",
  "host",
  "cisco",
  "switch",
  "duplex",
  "simplex",
  "document",
  "cumulative",
  "fragment",
  "titration",
  "cocktail",
  "scunthorpe",
]);

// Whole-word (normalized) blocked terms — English profanity, slurs, & common Hindi/Hinglish slurs
const BLOCKED_WORDS = [
  "fuck", "fucker", "fucking", "fucked", "motherfucker", "mf",
  "shit", "bullshit", "shitty",
  "bitch", "bitches", "bitching",
  "asshole", "bastard", "dick", "dickhead", "cock", "pussy", "cunt", "whore", "slut", "hoe",
  "nigger", "nigga", "faggot", "fag", "retard", "retarded", "tranny", "kike", "chink", "spic", "wetback",
  "rape", "rapist", "porn", "nude", "nudes", "sex", "horny",
  // Common Indian/Hinglish abusive words & slurs
  "madarchod", "bhenchod", "behenchod", "bhosdike", "bhosdi", "bhosda",
  "chutiya", "chutiye", "chutiyapa", "chut", "lund", "lauda", "lawda", "lavde",
  "gandu", "gaand", "gand", "harami", "haramkhor", "haramzada",
  "kamina", "kamine", "kaminey", "kutta", "kutti", "kutte",
  "randi", "raand", "saala", "saale", "sala", "suar", "suwar",
  "tatti", "jhatu", "jhaant", "chinal", "bhadwa", "bhadwe", "hijra",
  "mc", "bc", "mkc", "bkc", "bsdk", "bkl", "tmkc", "pkmb",
];

// Severe root stems where embedded use (e.g. username "xXx_fuck123_xXx") must always fail
const SEVERE_SUBSTRINGS = [
  "fuck", "motherfuck", "nigger", "nigga", "faggot", "cunt", "asshole",
  "madarchod", "bhenchod", "behenchod", "bhosdi", "bhosda", "chutiya", "chutiye",
  "gandu", "randi", "bhadwa", "bhadwe", "haramkhor", "haramzada", "lauda", "lawda",
];

function normalizeLeet(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/@/g, "a")
    .replace(/4/g, "a")
    .replace(/3/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/0/g, "o")
    .replace(/[$5]/g, "s")
    .replace(/7/g, "t")
    .replace(/8/g, "b");
}

function squeezeRepeats(word) {
  // Collapse 3+ repeated characters (e.g. "fuuuuck" -> "fuck", keeping valid doubles like "gg")
  return word.replace(/(.)\1{2,}/g, "$1");
}

function checkCleanText(input, { kind = "message" } = {}) {
  const raw = String(input || "").trim();
  if (!raw) return { ok: true };

  // Split into rough tokens preserving original words for whitelist check
  const rawTokens = raw.toLowerCase().split(/[^a-z0-9@!$]+/).filter(Boolean);
  for (const tok of rawTokens) {
    if (SAFE_TECH_WHITELIST.has(tok)) continue;
    const leet = squeezeRepeats(normalizeLeet(tok));
    const alphaOnly = leet.replace(/[^a-z]/g, "");
    if (!alphaOnly) continue;
    if (SAFE_TECH_WHITELIST.has(alphaOnly)) continue;

    if (BLOCKED_WORDS.includes(alphaOnly)) {
      return {
        ok: false,
        reason: kind === "username"
          ? "Username contains inappropriate or offensive language. Choose a respectful name."
          : "Message blocked by profanity/slur filter. Keep the chat respectful.",
      };
    }
    for (const root of SEVERE_SUBSTRINGS) {
      if (alphaOnly.includes(root)) {
        return {
          ok: false,
          reason: kind === "username"
            ? "Username contains inappropriate or offensive language. Choose a respectful name."
            : "Message blocked by profanity/slur filter. Keep the chat respectful.",
        };
      }
    }
  }

  // Catch separator-stuffed slurs like "f u c k", "b.h.o.s.d.i", "c-h-u-t-i-y-a"
  const collapsed = squeezeRepeats(normalizeLeet(raw).replace(/[^a-z]/g, ""));
  // Only test collapsed string against severe roots that cannot accidentally appear across safe word boundaries
  for (const root of SEVERE_SUBSTRINGS) {
    if (collapsed.includes(root)) {
      // Guard if the exact raw word was purely whitelisted tokens joined
      const allSafe = rawTokens.length > 0 && rawTokens.every((t) => SAFE_TECH_WHITELIST.has(t));
      if (!allSafe) {
        return {
          ok: false,
          reason: kind === "username"
            ? "Username violates community naming guidelines."
            : "Message blocked by profanity/slur filter. Keep the chat respectful.",
        };
      }
    }
  }

  return { ok: true };
}

module.exports = {
  checkCleanText,
};
