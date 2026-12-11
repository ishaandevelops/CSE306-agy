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
  "fuck", "fucker", "fucking", "fucked", "motherfucker", "mf", "mfer", "mofo",
  "fck", "fuk", "fvck", "fcuk", "phuck", "phuk", "fawk", "fack",
  "fckn", "fkn", "fckin", "fkin", "fcking", "fcked", "fcker", "fcks",
  "stfu", "gtfo",
  "shit", "bullshit", "shitty", "sht", "shyt",
  "bitch", "bitches", "bitching", "btch", "bch",
  "asshole", "bastard", "dick", "dickhead", "dck", "cock", "pussy", "cunt", "cnt",
  "whore", "slut", "hoe",
  "gay", "gays", "lesbian", "lesbians", "lesbo", "homo",
  "nigger", "nigga", "nigr", "ngga", "nggr",
  "faggot", "fag", "fgt", "fggt", "retard", "retarded", "rtrd",
  "tranny", "kike", "chink", "spic", "wetback",
  "rape", "rapist", "porn", "nude", "nudes", "sex", "horny",
  // Common Indian/Hinglish abusive words & slurs
  "bakchod", "bakchodi", "bkchod", "bkchd",
  "madarchod", "mdrchod", "madrchod", "bhenchod", "behenchod", "bhnchod", "bhenchd",
  "bhosdike", "bhosdi", "bhosda", "bhsdk", "bhosd", "bhsda",
  "chutiya", "chutiye", "chutiyapa", "chuti", "chtya", "chtiya", "chut",
  "lund", "lnd", "lauda", "lawda", "lwda", "lavde", "loda", "lode", "laude",
  "gandu", "gndu", "gaand", "gand", "gnd",
  "harami", "haramkhor", "haramzada",
  "kamina", "kamine", "kaminey", "kutta", "kutti", "kutte",
  "randi", "raand", "saala", "saale", "sala", "suar", "suwar",
  "tatti", "jhatu", "jhaant", "chinal", "bhadwa", "bhadwe", "bhdwa", "hijra",
  "mc", "bc", "mkc", "bkc", "bsdk", "bkl", "tmkc", "pkmb",
  // Punjabi profanity & slurs (transliterated)
  "penchod", "painchod", "phenchod", "panchod", "panchoda", "bhainchod", "bhenchodi", "bhenchoda",
  "fuddu", "fudu", "phuddu", "phudu", "fuddi", "fudi", "fuddiya", "fudiyan", "phuddi", "phudi", "phudiya",
  "bund", "bundmara", "bundmarani", "gasti", "ghasti", "gashti",
  "kanjar", "kanjri", "kanjriyan", "kuttiya", "kutteya", "khoteya", "dalla", "dalle", "dalley",
  "lun", "lunn", "lunnd", "lannd", "tatta", "tatte", "tattey", "chakka", "chakkha", "khusra", "khusre",
  "maachod", "machod", "lora", "loru", "chodu", "choda", "chudai", "haraamzada", "haramzade",
  // South Indian profanity & slurs (Tamil, Telugu, Malayalam, Kannada - transliterated)
  "thevdiya", "thevidiya", "thevadiya", "thevdia", "ommala", "ommalae", "ootha",
  "punda", "pundai", "pundamavane", "pundamavan", "sunni", "koothi", "koothiyan", "poolu",
  "baadu", "badu", "mayiru", "mayir", "mairu", "thayoli", "thaiyoli", "potta", "pottai", "soothu", "sootha", "otha", "okkali", "vesai",
  "lanja", "lanjakodaka", "lanjakoduku", "modda", "gudda", "guddha", "puku", "pooku",
  "dengu", "denga", "dengutha", "denguta", "dengey", "dengai", "erripuka", "erripuku", "eripuka",
  "kodaka", "munja", "sulli", "sulla", "howle", "haule",
  "myru", "myre", "myran", "myrugal", "poori", "poorimone", "poorimol",
  "kundi", "kunna", "thendi", "kazhuveri", "kazhuverda", "nayinte", "nayintemone",
  "polayadi", "pulayadi", "koothichi", "kootichi", "andimone",
  "sule", "sulemaga", "sulemagane", "bolimaga", "bolimagane", "tunne", "thunne",
  "shata", "shatha", "nanmaga", "bewarsi", "bevarsi", "tika", "thika", "dagar", "daggar",
];

// Severe root stems where embedded use (e.g. username "xXx_fuck123_xXx", "fck", "f.c.k") must always fail
const SEVERE_SUBSTRINGS = [
  "fuck", "fck", "fcuk", "fvck", "phuck", "motherfuck", "stfu",
  "lesbian", "bakchod", "bkchod",
  "nigger", "nigga", "faggot", "cunt", "asshole",
  "madarchod", "mdrchod", "madrchod", "bhenchod", "behenchod", "bhnchod", "bhenchd",
  "bhosdi", "bhosda", "bhsdk", "chutiya", "chutiye", "chtya", "chtiya",
  "gandu", "randi", "bhadwa", "bhadwe", "haramkhor", "haramzada", "lauda", "lawda",
  // Severe Punjabi & South Indian stems (5+ chars, safe against CN word collisions)
  "penchod", "painchod", "phenchod", "panchod", "bhainchod",
  "fuddu", "fuddi", "phuddu", "phuddi", "kanjar", "gashti", "ghasti",
  "thevdiya", "thevidiya", "thevadiya", "thayoli", "thaiyoli", "pundamavan",
  "lanjakod", "erripuk", "eripuk", "dengutha", "poorimone", "nayintemone",
  "kazhuveri", "koothichi", "pulayadi", "sulemag", "bolimag", "bewarsi", "bevarsi",
];

// Explicit asterisk/underscore/symbol censored forms like "f*ck", "fu*di", "l*n", "sh*t", "b*tch", "g*y"
const MASKED_PATTERNS = [
  /\bf+[*_.-]{1,4}[uv]?[*_.-]*c?[*_.-]*k+(s|ed|er|ing|in|n)?\b/i,
  /\bs+h?[*_]{1,4}t+(s|y)?\b/i,
  /\bb+[*_]{1,4}t?c+h+(es|ing)?\b/i,
  /\bc+[*_]{1,4}n+t+s?\b/i,
  /\bg+[*_.-]{1,3}y+s?\b/i,
  /\bm+[*_]{1,3}c+\b/i,
  /\bb+[*_]{1,3}c+\b/i,
  // Punjabi/Hindi masked slurs (matches only when obfuscation symbols like *, _, #, ?, !, @, $ appear)
  /\bf+u*[*_#?.!@$-]+d+[diy]*\b/i,
  /\bph+u*[*_#?.!@$-]+d+[diy]*\b/i,
  /\bl+[*_#?.!@$]+n+d*\b/i,
  /\bl+[oua]+[*_#?.!@$]+n*d+[aeiu]*\b/i,
  /\bl+[*_#?.!@$]+d+[aeiuo]+\b/i,
  /\bc+h+[*_#?.!@$]+t+(iy[ae]?)?\b/i,
  /\bg+[*_#?.!@$]+n+d+u*\b/i,
  /\br+[*_#?.!@$]+n+d+i*\b/i,
  /\bb+h+[*_#?.!@$]+s+d+[iaek]*\b/i,
  /\bb+[*_#?.!@$]+s+d+k+\b/i,
  /\bp+[*_#?.!@$]+n+c+h+o+d+[ai]*\b/i,
  /\bk+[*_#?.!@$]+n+j+[ae]r+\b/i,
  /\bp+u*[*_#?.!@$]+n+d+[aei]+\b/i,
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

  // Catch explicit * or _ masked profanity like "f*ck", "f**k", "sh*t", "b*tch"
  const rawNormForMask = squeezeRepeats(normalizeLeet(raw));
  for (const re of MASKED_PATTERNS) {
    if (re.test(rawNormForMask)) {
      return {
        ok: false,
        reason: kind === "username"
          ? "Username contains inappropriate or offensive language. Choose a respectful name."
          : "Message blocked by profanity/slur filter. Keep the chat respectful.",
      };
    }
  }

  // Check whitespace-delimited words with inline mask chars (*, _, -, .) stripped
  // so "bakch*od" -> "bakchod" and "lesb*ian" -> "lesbian" never split across tokens.
  const wsWords = raw.toLowerCase().split(/\s+/).filter(Boolean);
  for (const w of wsWords) {
    const cleanW = squeezeRepeats(normalizeLeet(w)).replace(/[^a-z]/g, "");
    if (!cleanW || SAFE_TECH_WHITELIST.has(cleanW)) continue;
    if (BLOCKED_WORDS.includes(cleanW) || SEVERE_SUBSTRINGS.some((root) => cleanW.includes(root))) {
      return {
        ok: false,
        reason: kind === "username"
          ? "Username contains inappropriate or offensive language. Choose a respectful name."
          : "Message blocked by profanity/slur filter. Keep the chat respectful.",
      };
    }
  }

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
