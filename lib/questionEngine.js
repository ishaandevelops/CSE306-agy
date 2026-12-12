const crypto = require("node:crypto");
const { CURATED_QUESTIONS } = require("./curatedQuestions");
const TEACHER_BANK = require("../data/teacher_bank.json");
const QUESTION_MEMES = require("../data/question_memes.json");
const MEMES_CATALOG = require("../data/memes_catalog.json");
const ALL_CURATED = [...CURATED_QUESTIONS, ...TEACHER_BANK];

// Precompile keyword/tag matchers once at startup for fast max-keyword meme scoring
const MEME_INDEX = MEMES_CATALOG.map((m) => {
  const kwRaw = Array.isArray(m.keywords) ? m.keywords : [];
  const tagRaw = Array.isArray(m.tags) ? m.tags : [];
  const titleWords = String(m.title || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9./:_-]+/)
    .filter((w) => w.length >= 3);
  const terms = new Set([...kwRaw, ...tagRaw, ...titleWords].map((x) => String(x).toLowerCase()).filter(Boolean));
  const compiled = [];
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = term.length <= 4 ? new RegExp(`\\b${escaped}\\b`, "i") : new RegExp(escaped, "i");
    const weight = tagRaw.includes(term) ? 7 : term.includes(" ") || term.length >= 6 ? 8 : 5;
    compiled.push({ rx, weight });
  }
  return { meme: m, compiled };
});

function assignMemeForQuestion(q, usedUrls) {
  if (!MEMES_CATALOG.length) return null;
  const promptKey = crypto.createHash("sha1").update(String(q.prompt || "").trim()).digest("hex").slice(0, 16);
  const direct = QUESTION_MEMES[promptKey];
  const coreText = `${q.topic || ""} ${q.prompt || ""} ${q.answer || ""}`.toLowerCase();
  const fullText = `${coreText} ${q.explanation || ""} ${q.hint || ""}`.toLowerCase();

  let bestFresh = null;
  let bestFreshScore = -1;
  let bestAny = null;
  let bestAnyScore = -1;

  for (const entry of MEME_INDEX) {
    let score = 0;
    for (const { rx, weight } of entry.compiled) {
      if (rx.test(coreText)) score += weight;
      else if (rx.test(fullText)) score += 2;
    }
    if (direct && direct.url === entry.meme.url) score += 3;
    if (entry.meme.source === "curated-refresh" && score > 0) score += 1.5;

    if (score > bestAnyScore) {
      bestAnyScore = score;
      bestAny = entry.meme;
    }
    if (!usedUrls.has(entry.meme.url) && score > bestFreshScore) {
      bestFreshScore = score;
      bestFresh = entry.meme;
    }
  }

  let chosen = null;
  if (bestFresh && bestFreshScore > 0) {
    chosen = bestFresh;
  } else {
    chosen = MEMES_CATALOG.find((m) => !usedUrls.has(m.url)) || bestAny || MEMES_CATALOG[0];
  }
  if (!chosen) return null;
  usedUrls.add(chosen.url);
  return {
    url: chosen.url,
    title: chosen.title,
    subreddit: chosen.subreddit || "Niche CN",
  };
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seedStr) {
  let a = hashSeed(String(seedStr));
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function shuffle(rng, arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeUniqueOptions(rng, correctStr, distractors) {
  const set = new Set([String(correctStr)]);
  for (const d of distractors) {
    if (set.size >= 4) break;
    set.add(String(d));
  }
  // Pad cleanly if numeric distractors collided
  const numMatch = String(correctStr).match(/^(-?\d+(?:\.\d+)?)\s*(.*)$/);
  if (numMatch) {
    const base = Number(numMatch[1]);
    const suffix = numMatch[2] ? ` ${numMatch[2]}` : "";
    for (const delta of [1, -1, 2, 4, 8, -2]) {
      if (set.size >= 4) break;
      const candidate = base + delta;
      if (candidate > 0) set.add(`${candidate}${suffix}`);
    }
  }
  return shuffle(rng, Array.from(set));
}

// Helper IPv4 math
function ipToInt(octets) {
  return (((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3]) >>> 0;
}

function intToIp(num) {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join(".");
}

function prefixToMaskInt(prefix) {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

// ==================== UNIT 1 GENERATORS ====================
function genTopologyLinks(rng) {
  const n = randInt(rng, 5, 14);
  const topo = pick(rng, ["mesh", "star", "ring"]);
  let ans, formula, distractors;
  if (topo === "mesh") {
    ans = (n * (n - 1)) / 2;
    formula = `n(n - 1)/2 = ${n}(${n - 1})/2 = ${ans} full-duplex cable links (and each device needs ${n - 1} I/O ports)`;
    distractors = [n * (n - 1), n, n - 1, (n * (n + 1)) / 2];
  } else if (topo === "star") {
    ans = n;
    formula = `In a star topology, each of the ${n} devices needs 1 link to the central hub/switch, totaling ${n} links`;
    distractors = [n - 1, (n * (n - 1)) / 2, n + 1, 2 * n];
  } else {
    ans = n;
    formula = `In a ring topology, ${n} devices are connected in a closed loop with ${n} point-to-point links`;
    distractors = [n - 1, (n * (n - 1)) / 2, n + 1, n * 2];
  }
  return {
    unit: "unit-1",
    topic: "Topology Link Calculation",
    difficulty: "easy",
    type: "mcq",
    prompt: `A ${topo} topology connects ${n} devices using full-duplex point-to-point links. How many total cable links are required?`,
    options: makeUniqueOptions(rng, ans, distractors),
    answer: String(ans),
    hint: topo === "mesh" ? "Formula: n(n - 1) / 2." : "Count 1 link per connected node.",
    explanation: formula,
    points: 10,
  };
}

function genLayerPduMatch(rng) {
  const cases = [
    { layer: "Data-Link Layer", pdu: "Frame", device: "Link-Layer Switch", addr: "48-bit MAC address" },
    { layer: "Network Layer", pdu: "Datagram / Packet", device: "Router", addr: "IPv4/IPv6 Logical address" },
    { layer: "Transport Layer", pdu: "Segment (TCP) / User Datagram (UDP)", device: "End Host OS Kernel", addr: "16-bit Port number" },
    { layer: "Physical Layer", pdu: "Bits", device: "Hub / Repeater", addr: "No address (electrical/optical signals)" },
  ];
  const item = pick(rng, cases);
  const others = cases.filter((c) => c.layer !== item.layer).map((c) => c.pdu);
  return {
    unit: "unit-1",
    category: "theory",
    topic: "TCP/IP Encapsulation & PDUs",
    difficulty: "easy",
    type: "mcq",
    prompt: `In the TCP/IP protocol suite, what is the Protocol Data Unit (PDU) name at the ${item.layer} (associated with ${item.device})?`,
    options: makeUniqueOptions(rng, item.pdu, others),
    answer: item.pdu,
    hint: `Addressing used here: ${item.addr}.`,
    explanation: `At the ${item.layer}, the PDU is called a ${item.pdu}, handled by ${item.device} using ${item.addr}.`,
    points: 10,
  };
}

function genOsiLayerTheory(rng) {
  const duties = [
    { layer: "Physical Layer (Layer 1)", duty: "Transmitting raw bit streams over electrical, optical, or radio media, defining line coding and topology" },
    { layer: "Data-Link Layer (Layer 2)", duty: "Framing, physical (MAC) addressing, hop-to-hop error/flow control, and media access control" },
    { layer: "Network Layer (Layer 3)", duty: "Logical (IP) addressing, host-to-host packet delivery, and routing across internetworks" },
    { layer: "Transport Layer (Layer 4)", duty: "Process-to-process delivery via port numbers, segmentation, flow control, and congestion control" },
    { layer: "Session Layer (Layer 5)", duty: "Dialog control (half/full-duplex turns) and synchronization checkpoints in long transfers" },
    { layer: "Presentation Layer (Layer 6)", duty: "Syntax/semantics translation, encryption/decryption, and data compression" },
    { layer: "Application Layer (Layer 7)", duty: "Providing direct network services and interfaces to user applications (HTTP, DNS, SMTP, FTP)" },
  ];
  const item = pick(rng, duties);
  const distractors = shuffle(rng, duties.filter((d) => d.layer !== item.layer)).slice(0, 3).map((d) => d.layer);
  return {
    unit: "unit-1",
    category: "theory",
    topic: "OSI Layer Responsibilities",
    difficulty: "easy",
    type: "mcq",
    prompt: `Which OSI Reference Model layer is primarily responsible for: ${item.duty}?`,
    options: makeUniqueOptions(rng, item.layer, distractors),
    answer: item.layer,
    hint: "Recall the 7 OSI layers from Physical (1) up to Application (7).",
    explanation: `${item.layer} handles: ${item.duty}.`,
    points: 10,
  };
}

// ==================== UNIT 2 GENERATORS ====================
function genNyquistShannon(rng) {
  const mode = pick(rng, ["nyquist", "shannon"]);
  if (mode === "nyquist") {
    const B = pick(rng, [2, 3, 4, 5, 10, 20]); // kHz
    const exp = pick(rng, [1, 2, 3, 4]); // log2 L
    const L = 1 << exp;
    const ans = 2 * B * exp; // kbps
    return {
      unit: "unit-2",
      topic: "Nyquist Bit Rate",
      difficulty: "easy",
      type: "mcq",
      inputUnit: "kbps",
      prompt: `Consider a noiseless channel with a bandwidth of ${B} kHz transmitting a digital signal with ${L} discrete signal levels. Using Nyquist's theorem, calculate the maximum bit rate.`,
      options: makeUniqueOptions(rng, `${ans} kbps`, [`${B * exp} kbps`, `${ans * 2} kbps`, `${ans + B} kbps`, `${Math.max(1, ans - B)} kbps`, `${2 * B * L} kbps`]),
      answer: `${ans} kbps`,
      acceptedAnswers: [String(ans), `${ans} kbps`, `${ans}kbps`],
      hint: "Nyquist BitRate = 2 * Bandwidth * log2(L).",
      explanation: `BitRate = 2 × B × log₂(L) = 2 × ${B} kHz × log₂(${L}) = 2 × ${B} × ${exp} = ${ans} kbps.`,
      points: 15,
    };
  }
  const B = pick(rng, [3, 4, 5, 10, 20]); // kHz
  const k = pick(rng, [3, 4, 5, 6, 8, 10]);
  const snr = (1 << k) - 1;
  const ans = B * k; // kbps
  return {
    unit: "unit-2",
    topic: "Shannon Channel Capacity",
    difficulty: "medium",
    type: "mcq",
    inputUnit: "kbps",
    prompt: `A noisy channel has a bandwidth of ${B} kHz and a Signal-to-Noise Ratio (SNR) of ${snr}. According to the Shannon capacity formula, what is the maximum data rate?`,
    options: makeUniqueOptions(rng, `${ans} kbps`, [`${2 * ans} kbps`, `${B * (k + 1)} kbps`, `${Math.round(B * Math.log2(snr))} kbps`, `${ans + B} kbps`]),
    answer: `${ans} kbps`,
    acceptedAnswers: [String(ans), `${ans} kbps`, `${ans}kbps`],
    acceptedAnswers: [String(ans), `${ans} kbps`, `${ans}kbps`],
    hint: "Shannon Capacity C = B * log2(1 + SNR).",
    explanation: `C = B × log₂(1 + SNR) = ${B} kHz × log₂(1 + ${snr}) = ${B} × log₂(${1 + snr}) = ${B} × ${k} = ${ans} kbps.`,
    points: 15,
  };
}

function genDelayCalc(rng) {
  const distKm = pick(rng, [1000, 2000, 4000, 5000]); // km
  const speed = 2e8; // m/s
  const tPropMs = (distKm * 1000) / speed * 1000; // ms: 5, 10, 20, 25
  const bwMbps = pick(rng, [1, 2, 4, 5, 10]);
  const pktKB = pick(rng, [1, 2, 5, 10]); // 1000 bytes = 8000 bits (decimal KB for clean math)
  const pktBits = pktKB * 8000;
  const tTransMs = (pktBits / (bwMbps * 1e6)) * 1000;
  const totalMs = Number((tPropMs + tTransMs).toFixed(2));
  return {
    unit: "unit-2",
    topic: "Propagation & Transmission Delay",
    difficulty: "medium",
    type: "mcq",
    prompt: `A ${pktKB},000-byte packet is sent over a ${distKm} km link with bandwidth ${bwMbps} Mbps and propagation speed 2 × 10⁸ m/s. What is the total (propagation + transmission) latency?`,
    options: makeUniqueOptions(
      rng,
      `${totalMs} ms`,
      [
        `${tPropMs} ms`,
        `${tTransMs} ms`,
        `${Number((tPropMs + tTransMs * 2).toFixed(2))} ms`,
        `${Number((totalMs * 10).toFixed(2))} ms`,
      ]
    ),
    answer: `${totalMs} ms`,
    hint: "T_prop = distance / speed; T_trans = packet_bits / bandwidth.",
    explanation: `T_prop = (${distKm}×10³ m) / (2×10⁸ m/s) = ${tPropMs} ms. T_trans = (${pktBits} bits) / (${bwMbps}×10⁶ bps) = ${tTransMs} ms. Total = ${tPropMs} + ${tTransMs} = ${totalMs} ms.`,
    points: 15,
  };
}

function genHamming(rng) {
  const d = [randInt(rng, 0, 1), randInt(rng, 0, 1), randInt(rng, 0, 1), randInt(rng, 0, 1)];
  // Avoid all-zeros for interest
  if (d.every((x) => x === 0)) d[2] = 1;
  // positions 1..7: p1=1, p2=2, d1=3, p4=4, d2=5, d3=6, d4=7 (even parity)
  const p1 = d[0] ^ d[1] ^ d[3];
  const p2 = d[0] ^ d[2] ^ d[3];
  const p4 = d[1] ^ d[2] ^ d[3];
  const code = [p1, p2, d[0], p4, d[1], d[2], d[3]];

  const mode = pick(rng, ["encode", "correct"]);
  if (mode === "encode") {
    const codeStr = code.join("");
    const dataStr = d.join("");
    return {
      unit: "unit-2",
      topic: "Hamming (7,4) Code Generation",
      difficulty: "hard",
      type: "input",
      prompt: `Encode the 4-bit dataword ${dataStr} (d₃d₅d₆d₇) into a 7-bit Hamming codeword (positions 1..7 = p₁ p₂ d₃ p₄ d₅ d₆ d₇) using EVEN parity.`,
      answer: codeStr,
      acceptedAnswers: [codeStr],
      hint: "p1 checks positions {1,3,5,7}, p2 checks {2,3,6,7}, p4 checks {4,5,6,7}.",
      explanation: `Data bits: d3=${d[0]}, d5=${d[1]}, d6=${d[2]}, d7=${d[3]}. p1 = d3⊕d5⊕d7 = ${p1}; p2 = d3⊕d6⊕d7 = ${p2}; p4 = d5⊕d6⊕d7 = ${p4}. Codeword (1..7) = ${codeStr}.`,
      points: 20,
    };
  }
  const errPos = randInt(rng, 1, 7);
  const corrupted = [...code];
  corrupted[errPos - 1] ^= 1;
  const rxStr = corrupted.join("");
  const c1 = corrupted[0] ^ corrupted[2] ^ corrupted[4] ^ corrupted[6];
  const c2 = corrupted[1] ^ corrupted[2] ^ corrupted[5] ^ corrupted[6];
  const c4 = corrupted[3] ^ corrupted[4] ^ corrupted[5] ^ corrupted[6];
  return {
    unit: "unit-2",
    topic: "Hamming (7,4) Error Detection & Correction",
    difficulty: "hard",
    type: "mcq",
    prompt: `A 7-bit even-parity Hamming codeword (positions 1 to 7 left-to-right: p₁ p₂ d₃ p₄ d₅ d₆ d₇) is received as ${rxStr}. Which bit position (1–7) contains the single-bit error?`,
    options: makeUniqueOptions(
      rng,
      `Position ${errPos}`,
      [1, 2, 3, 4, 5, 6, 7].filter((p) => p !== errPos).slice(0, 3).map((p) => `Position ${p}`)
    ),
    answer: `Position ${errPos}`,
    hint: "Compute syndrome bits c4 c2 c1 using even parity checks over {4,5,6,7}, {2,3,6,7}, {1,3,5,7}.",
    explanation: `Syndrome: c1 = pos(1,3,5,7) = ${c1}, c2 = pos(2,3,6,7) = ${c2}, c4 = pos(4,5,6,7) = ${c4}. Binary (c4 c2 c1) = ${c4}${c2}${c1} = Position ${errPos}. Flipping bit ${errPos} recovers ${code.join("")}.`,
    points: 20,
  };
}

function genCrc(rng) {
  const gen = pick(rng, ["1011", "1101", "1001"]);
  const r = gen.length - 1;
  let data = "1";
  for (let i = 0; i < 5; i++) data += String(randInt(rng, 0, 1));
  const padded = (data + "0".repeat(r)).split("").map(Number);
  const gBits = gen.split("").map(Number);
  const work = [...padded];
  for (let i = 0; i <= work.length - gBits.length; i++) {
    if (work[i] === 1) {
      for (let j = 0; j < gBits.length; j++) {
        work[i + j] ^= gBits[j];
      }
    }
  }
  const rem = work.slice(work.length - r).join("");
  const codeword = data + rem;
  return {
    unit: "unit-2",
    topic: "Cyclic Redundancy Check (CRC)",
    difficulty: "hard",
    type: "input",
    prompt: `Compute the ${r}-bit CRC remainder for dataword ${data} using generator divisor ${gen} (append ${r} zeros and perform modulo-2 XOR division). Enter the ${r}-bit remainder:`,
    answer: rem,
    acceptedAnswers: [rem, codeword],
    hint: `Append ${r} zeros to ${data} -> ${data}${"0".repeat(r)}, then divide by ${gen} using XOR.`,
    explanation: `Dividing ${data}${"0".repeat(r)} by ${gen} in modulo-2 arithmetic leaves remainder ${rem} (full transmitted codeword: ${codeword}).`,
    points: 20,
  };
}

function genChecksum(rng) {
  const words = [
    randInt(rng, 20, 240),
    randInt(rng, 20, 240),
    randInt(rng, 20, 240),
  ];
  let sum = words.reduce((a, b) => a + b, 0);
  while (sum > 255) {
    sum = (sum & 0xff) + (sum >> 8);
  }
  const checksum = (~sum) & 0xff;
  const binWords = words.map((w) => w.toString(2).padStart(8, "0"));
  const ansBin = checksum.toString(2).padStart(8, "0");
  const ansHex = "0x" + checksum.toString(16).toUpperCase().padStart(2, "0");
  return {
    unit: "unit-2",
    topic: "Internet Checksum (1's Complement)",
    difficulty: "medium",
    type: "mcq",
    prompt: `Calculate the 8-bit 1's complement checksum for the three 8-bit words: ${binWords.join(", ")}.`,
    options: makeUniqueOptions(
      rng,
      `${ansBin} (${ansHex})`,
      [
        `${sum.toString(2).padStart(8, "0")} (0x${sum.toString(16).toUpperCase().padStart(2, "0")})`,
        `${((checksum ^ 0x0f) & 0xff).toString(2).padStart(8, "0")} (0x${((checksum ^ 0x0f) & 0xff).toString(16).toUpperCase().padStart(2, "0")})`,
        `${((checksum + 1) & 0xff).toString(2).padStart(8, "0")} (0x${((checksum + 1) & 0xff).toString(16).toUpperCase().padStart(2, "0")})`,
      ]
    ),
    answer: `${ansBin} (${ansHex})`,
    hint: "Add all 8-bit words, wrap any carry back into the LSB, then invert every bit.",
    explanation: `Raw sum = ${words.reduce((a, b) => a + b, 0)}. Wrapping carries gives ${sum.toString(2).padStart(8, "0")} (${sum}). Complementing all bits gives checksum ${ansBin} (${ansHex}).`,
    points: 15,
  };
}

// ==================== UNIT 3 GENERATORS ====================
function genAloha(rng) {
  const kind = pick(rng, ["Pure ALOHA", "Slotted ALOHA"]);
  const G = pick(rng, [0.5, 1.0, 1.5, 2.0]);
  const s = kind === "Pure ALOHA" ? G * Math.exp(-2 * G) : G * Math.exp(-G);
  const pct = (s * 100).toFixed(1) + "%";
  const wrong1 = ((kind === "Pure ALOHA" ? G * Math.exp(-G) : G * Math.exp(-2 * G)) * 100).toFixed(1) + "%";
  const wrong2 = (Math.exp(-G) * 100).toFixed(1) + "%";
  const wrong3 = Math.min(99, Number((s * 200).toFixed(1))) + "%";
  return {
    unit: "unit-3",
    topic: "ALOHA Throughput",
    difficulty: "medium",
    type: "mcq",
    prompt: `In a ${kind} network, the offered load is G = ${G} frames per frame-time. What is the normalized channel throughput S (as a percentage)?`,
    options: makeUniqueOptions(rng, pct, [wrong1, wrong2, wrong3, "50.0%"]),
    answer: pct,
    hint: kind === "Pure ALOHA" ? "Pure ALOHA: S = G * e^(-2G)." : "Slotted ALOHA: S = G * e^(-G).",
    explanation: `${kind} throughput S = ${kind === "Pure ALOHA" ? `G·e⁻²ᴳ = ${G}·e⁻${2 * G}` : `G·e⁻ᴳ = ${G}·e⁻${G}`} ≈ ${s.toFixed(4)} = ${pct}.`,
    points: 15,
  };
}

function genCsmaCdMinFrame(rng) {
  const bwMbps = pick(rng, [10, 20, 100]);
  const distM = pick(rng, [1000, 2000, 2500, 5000]);
  const v = 2e8;
  const tPropUs = (distM / v) * 1e6; // microseconds
  const minBits = Math.round(2 * (distM / v) * (bwMbps * 1e6));
  const minBytes = minBits / 8;
  return {
    unit: "unit-3",
    topic: "CSMA/CD Minimum Frame Size",
    difficulty: "medium",
    type: "mcq",
    inputUnit: "bytes",
    prompt: `A CSMA/CD LAN runs at ${bwMbps} Mbps over a maximum distance of ${distM} meters (propagation speed 2 × 10⁸ m/s). What is the minimum frame size in BYTES?`,
    options: makeUniqueOptions(rng, `${minBytes} bytes`, [`${minBytes / 2} bytes`, `${minBytes * 2} bytes`, `${minBits} bytes`]),
    answer: `${minBytes} bytes`,
    acceptedAnswers: [String(minBytes), `${minBytes} bytes`, `${minBytes} B`, `${minBytes}B`],
    hint: "T_trans >= 2 * T_prop -> L_min(bits) = 2 * (distance / speed) * Bandwidth; divide by 8 for bytes.",
    explanation: `T_prop = ${distM} / (2×10⁸) = ${tPropUs} µs. Round-trip 2·T_prop = ${2 * tPropUs} µs. Min frame = ${2 * tPropUs}×10⁻⁶ × ${bwMbps}×10⁶ = ${minBits} bits = ${minBytes} bytes.`,
    points: 15,
  };
}

function genClassfulIp(rng) {
  const classes = [
    { cls: "Class A", min: 1, max: 126, mask: "255.0.0.0", netBytes: 1 },
    { cls: "Class B", min: 128, max: 191, mask: "255.255.0.0", netBytes: 2 },
    { cls: "Class C", min: 192, max: 223, mask: "255.255.255.0", netBytes: 3 },
    { cls: "Class D (Multicast)", min: 224, max: 239, mask: "N/A (Multicast)", netBytes: 0 },
  ];
  const chosen = pick(rng, classes.slice(0, 3));
  const o1 = randInt(rng, chosen.min, chosen.max);
  const o2 = randInt(rng, 1, 254);
  const o3 = randInt(rng, 1, 254);
  const o4 = randInt(rng, 1, 254);
  const ip = `${o1}.${o2}.${o3}.${o4}`;
  const netId =
    chosen.netBytes === 1
      ? `${o1}.0.0.0`
      : chosen.netBytes === 2
      ? `${o1}.${o2}.0.0`
      : `${o1}.${o2}.${o3}.0`;

  return {
    unit: "unit-3",
    topic: "Classful IPv4 Addressing",
    difficulty: "easy",
    type: "mcq",
    prompt: `For the classful IPv4 address ${ip}, identify its Class, Default Mask, and Network ID.`,
    options: makeUniqueOptions(
      rng,
      `${chosen.cls}, ${chosen.mask}, NetID ${netId}`,
      [
        `Class A, 255.0.0.0, NetID ${o1}.0.0.0`,
        `Class B, 255.255.0.0, NetID ${o1}.${o2}.0.0`,
        `Class C, 255.255.255.0, NetID ${o1}.${o2}.${o3}.0`,
        `Class D, 255.255.255.255, NetID ${ip}`,
      ]
    ),
    answer: `${chosen.cls}, ${chosen.mask}, NetID ${netId}`,
    hint: "A: 0–127, B: 128–191, C: 192–223, D: 224–239.",
    explanation: `First octet ${o1} falls in ${chosen.min}–${chosen.max}, which is ${chosen.cls} with default subnet mask ${chosen.mask}, yielding Network ID ${netId}.`,
    points: 10,
  };
}

function genCidrSubnetting(rng) {
  const prefix = randInt(rng, 21, 29);
  const baseFirst = pick(rng, [10, 172, 192]);
  const o2 = baseFirst === 192 ? 168 : baseFirst === 172 ? randInt(rng, 16, 31) : randInt(rng, 1, 120);
  const o3 = randInt(rng, 1, 240);
  const o4 = randInt(rng, 1, 254);

  const ipInt = ipToInt([baseFirst, o2, o3, o4]);
  const maskInt = prefixToMaskInt(prefix);
  const netInt = (ipInt & maskInt) >>> 0;
  const bcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
  // ensure host IP is not network or broadcast
  const hostInt = ipInt === netInt ? netInt + 1 : ipInt === bcastInt ? bcastInt - 1 : ipInt;
  const ipStr = `${intToIp(hostInt)}/${prefix}`;

  const netStr = intToIp(netInt);
  const bcastStr = intToIp(bcastInt);
  const firstStr = intToIp(netInt + 1);
  const lastStr = intToIp(bcastInt - 1);
  const maskStr = intToIp(maskInt);
  const usable = Math.pow(2, 32 - prefix) - 2;

  const task = pick(rng, ["network", "broadcast", "usable_range", "host_count"]);
  const blockSize = Math.pow(2, 32 - prefix);
  if (task === "network") {
    const wrongNet1 = intToIp((netInt + blockSize) >>> 0);
    const wrongNet2 = intToIp(Math.max(0, netInt - blockSize) >>> 0);
    return {
      unit: "unit-3",
      topic: "CIDR Subnetting — Network Address",
      difficulty: "medium",
      type: "mcq",
      prompt: `Given the IPv4 host address ${ipStr}, what is its Network Address?`,
      options: makeUniqueOptions(rng, netStr, [bcastStr, firstStr, wrongNet1, wrongNet2]),
      answer: netStr,
      acceptedAnswers: [netStr, `${netStr}/${prefix}`],
      hint: `Mask is ${maskStr} (/${prefix}). Apply bitwise AND between the IP and the mask.`,
      explanation: `Prefix /${prefix} corresponds to mask ${maskStr}. Applying bitwise AND to ${intToIp(hostInt)} & ${maskStr} gives Network Address ${netStr} (Broadcast: ${bcastStr}).`,
      points: 15,
    };
  }
  if (task === "broadcast") {
    const wrongB1 = intToIp((bcastInt + blockSize) >>> 0);
    return {
      unit: "unit-3",
      topic: "CIDR Subnetting — Broadcast Address",
      difficulty: "medium",
      type: "mcq",
      prompt: `Given the IPv4 host address ${ipStr}, what is the Broadcast Address of its subnet?`,
      options: makeUniqueOptions(rng, bcastStr, [netStr, lastStr, wrongB1, firstStr]),
      answer: bcastStr,
      acceptedAnswers: [bcastStr],
      hint: `Find Network Address first (${netStr}), then set all ${32 - prefix} host bits to 1.`,
      explanation: `Mask is ${maskStr}. Network = ${netStr}; setting all ${32 - prefix} host bits to 1 gives Broadcast = ${bcastStr}.`,
      points: 15,
    };
  }
  if (task === "host_count") {
    return {
      unit: "unit-3",
      topic: "CIDR Subnetting — Usable Hosts",
      difficulty: "easy",
      type: "mcq",
      inputUnit: "hosts",
      prompt: `How many usable host IP addresses are available in the subnet ${ipStr}?`,
      options: makeUniqueOptions(rng, `${usable} hosts`, [`${usable + 2} hosts`, `${usable / 2} hosts`, `${(usable + 2) * 2 - 2} hosts`, `${Math.max(2, usable - 4)} hosts`]),
      answer: `${usable} hosts`,
      acceptedAnswers: [String(usable), `${usable} hosts`],
      hint: "Usable hosts = 2^(32 - prefix) - 2.",
      explanation: `With /${prefix}, there are 32 - ${prefix} = ${32 - prefix} host bits. Total addresses = 2^${32 - prefix} = ${usable + 2}; subtracting network and broadcast yields ${usable} usable hosts.`,
      points: 10,
    };
  }
  return {
    unit: "unit-3",
    topic: "CIDR Subnetting — First & Last Usable Host",
    difficulty: "hard",
    type: "mcq",
    prompt: `For the subnet containing ${ipStr}, what is the valid usable host IP range (First Host – Last Host)?`,
    options: makeUniqueOptions(
      rng,
      `${firstStr} – ${lastStr}`,
      [
        `${netStr} – ${bcastStr}`,
        `${firstStr} – ${bcastStr}`,
        `${netStr} – ${lastStr}`,
        `${intToIp(netInt + 2)} – ${intToIp(bcastInt - 2)}`,
      ]
    ),
    answer: `${firstStr} – ${lastStr}`,
    hint: "First usable = Network + 1; Last usable = Broadcast - 1.",
    explanation: `Subnet mask: ${maskStr}. Network = ${netStr}, Broadcast = ${bcastStr}. Therefore usable hosts run from ${firstStr} to ${lastStr} (${usable} hosts).`,
    points: 20,
  };
}

function genVlsmDesign(rng) {
  const req = pick(rng, [
    { hosts: 12, p: 28, mask: "255.255.255.240", total: 16 },
    { hosts: 28, p: 27, mask: "255.255.255.224", total: 32 },
    { hosts: 55, p: 26, mask: "255.255.255.192", total: 64 },
    { hosts: 110, p: 25, mask: "255.255.255.128", total: 128 },
    { hosts: 200, p: 24, mask: "255.255.255.0", total: 256 },
    { hosts: 400, p: 23, mask: "255.255.254.0", total: 512 },
  ]);
  return {
    unit: "unit-3",
    topic: "VLSM Subnet Mask Selection",
    difficulty: "medium",
    type: "mcq",
    prompt: `Using VLSM, a department needs at least ${req.hosts} usable host IP addresses with minimal wasted addresses. Which CIDR prefix and subnet mask should be assigned?`,
    options: makeUniqueOptions(
      rng,
      `/${req.p} (${req.mask})`,
      [
        `/${req.p - 1} (${intToIp(prefixToMaskInt(req.p - 1))})`,
        `/${req.p + 1} (${intToIp(prefixToMaskInt(req.p + 1))})`,
        `/${req.p - 2} (${intToIp(prefixToMaskInt(req.p - 2))})`,
      ]
    ),
    answer: `/${req.p} (${req.mask})`,
    hint: `Find smallest h such that (2^h - 2) >= ${req.hosts}, then prefix = 32 - h.`,
    explanation: `We need 2^h - 2 >= ${req.hosts}. With h = ${32 - req.p} host bits, 2^${32 - req.p} - 2 = ${req.total - 2} >= ${req.hosts}, giving prefix /${req.p} (${req.mask}).`,
    points: 15,
  };
}

// ==================== UNIT 4 GENERATORS ====================
function genIpv4Fragmentation(rng) {
  const payload = pick(rng, [2400, 3000, 3600, 4000]);
  const mtu = pick(rng, [600, 800, 1000, 1400]);
  const maxPayloadPerFrag = Math.floor((mtu - 20) / 8) * 8;
  const numFrags = Math.ceil(payload / maxPayloadPerFrag);
  const frag2Offset = maxPayloadPerFrag / 8;
  const frag3Offset = (2 * maxPayloadPerFrag) / 8;

  const ask = pick(rng, ["count", "offset2"]);
  if (ask === "count") {
    return {
      unit: "unit-4",
      topic: "IPv4 Fragmentation",
      difficulty: "hard",
      type: "numerical",
      inputUnit: "fragments",
      prompt: `An IPv4 datagram carrying ${payload} bytes of payload (plus a standard 20-byte IPv4 header) arrives at a link with MTU = ${mtu} bytes. How many fragments will be produced?`,
      options: makeUniqueOptions(rng, numFrags, [numFrags + 1, numFrags - 1, Math.ceil((payload + 20) / mtu) + 2]),
      answer: String(numFrags),
      acceptedAnswers: [String(numFrags)],
      hint: "Max data per fragment must be a multiple of 8 bytes: floor((MTU - 20) / 8) * 8.",
      explanation: `Max data per fragment = floor((${mtu} - 20)/8)*8 = ${maxPayloadPerFrag} bytes. Dividing ${payload} bytes across ${maxPayloadPerFrag}-byte chunks yields ceil(${payload}/${maxPayloadPerFrag}) = ${numFrags} fragments.`,
      points: 20,
    };
  }
  return {
    unit: "unit-4",
    topic: "IPv4 Fragmentation Offset",
    difficulty: "hard",
    type: "numerical",
    prompt: `An IPv4 packet with ${payload} bytes of data (20-byte header) is fragmented for an MTU of ${mtu} bytes. What is the Fragment Offset value (in 8-byte units) in the header of the 2nd fragment (and 3rd if present: enter 2nd fragment's offset)?`,
    options: makeUniqueOptions(rng, frag2Offset, [maxPayloadPerFrag, frag3Offset, frag2Offset + 20]),
    answer: String(frag2Offset),
    acceptedAnswers: [String(frag2Offset)],
    hint: "Fragment Offset = (starting payload byte index) / 8.",
    explanation: `Max payload in Fragment 1 = floor((${mtu}-20)/8)*8 = ${maxPayloadPerFrag} bytes (bytes 0..${maxPayloadPerFrag - 1}). Fragment 2 starts at byte ${maxPayloadPerFrag}, so Fragment Offset = ${maxPayloadPerFrag} / 8 = ${frag2Offset}.`,
    points: 20,
  };
}

function genIpv4Hlen(rng) {
  const hlen = randInt(rng, 5, 10);
  const headerBytes = hlen * 4;
  const optBytes = headerBytes - 20;
  const totalLen = randInt(rng, 100, 1400);
  const payload = totalLen - headerBytes;
  return {
    unit: "unit-4",
    topic: "IPv4 Header Inspection",
    difficulty: "medium",
    type: "mcq",
    prompt: `An IPv4 packet begins with hexadecimal byte 0x4${hlen.toString(16).toUpperCase()} and its Total Length field is ${totalLen} bytes. How many bytes of IP Options and upper-layer Payload does it carry?`,
    options: makeUniqueOptions(
      rng,
      `${optBytes} B options, ${payload} B payload`,
      [
        `${hlen} B options, ${totalLen - hlen} B payload`,
        `20 B options, ${totalLen - 20} B payload`,
        `${optBytes + 4} B options, ${payload - 4} B payload`,
      ]
    ),
    answer: `${optBytes} B options, ${payload} B payload`,
    hint: "First nibble 4 = IPv4; second nibble = HLEN in 32-bit (4-byte) words.",
    explanation: `HLEN = ${hlen} means header size = ${hlen} × 4 = ${headerBytes} bytes. Options = ${headerBytes} - 20 = ${optBytes} bytes. Payload = ${totalLen} - ${headerBytes} = ${payload} bytes.`,
    points: 15,
  };
}

function genIpv6Notation(rng) {
  const hextets = [
    pick(rng, ["2001", "fe80", "2606", "fc00"]),
    pick(rng, ["0db8", "0042", "0000"]),
    "0000",
    "0000",
    pick(rng, ["0000", "000a"]),
    pick(rng, ["0000", "0100"]),
    pick(rng, ["000f", "0010", "1a2b"]),
    pick(rng, ["0001", "00ff", "abcd"]),
  ];
  const full = hextets.join(":");
  // Strip leading zeros
  const stripped = hextets.map((h) => h.replace(/^0+/, "") || "0");
  // Find longest run of "0"
  let bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (stripped[i] === "0") {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  let compressed;
  if (bestLen >= 2) {
    const left = stripped.slice(0, bestStart).join(":");
    const right = stripped.slice(bestStart + bestLen).join(":");
    compressed = `${left}::${right}`;
  } else {
    compressed = stripped.join(":");
  }
  return {
    unit: "unit-4",
    topic: "IPv6 Zero Compression",
    difficulty: "medium",
    type: "mcq",
    prompt: `Which is the shortest canonical compressed IPv6 notation (RFC 5952) for:\n${full}`,
    options: makeUniqueOptions(rng, compressed, [
      stripped.join(":"),
      compressed.replace("::", ":0:"),
      `${stripped.slice(0, 2).join(":")}::${stripped.slice(-1)[0]}`,
    ]),
    answer: compressed,
    acceptedAnswers: [compressed.toLowerCase()],
    hint: "Remove leading zeros inside each 16-bit group and replace the longest consecutive zero sequence with '::' once.",
    explanation: `Removing leading zeros gives ${stripped.join(":")}. Compressing the longest run of zeros (${bestLen} groups) yields ${compressed}.`,
    points: 15,
  };
}

function genDijkstraShortestPath(rng) {
  // 5-node topology A, B, C, D, E with guaranteed connected paths
  const wAB = randInt(rng, 2, 7);
  const wAC = randInt(rng, 3, 9);
  const wBC = randInt(rng, 1, 5);
  const wBD = randInt(rng, 4, 10);
  const wCD = randInt(rng, 2, 6);
  const wCE = randInt(rng, 3, 8);
  const wDE = randInt(rng, 1, 5);

  const nodes = ["A", "B", "C", "D", "E"];
  const adj = {
    A: { B: wAB, C: wAC },
    B: { A: wAB, C: wBC, D: wBD },
    C: { A: wAC, B: wBC, D: wCD, E: wCE },
    D: { B: wBD, C: wCD, E: wDE },
    E: { C: wCE, D: wDE },
  };
  const dist = { A: 0, B: Infinity, C: Infinity, D: Infinity, E: Infinity };
  const prev = {};
  const visited = new Set();
  while (visited.size < nodes.length) {
    let u = null;
    for (const n of nodes) {
      if (!visited.has(n) && (u === null || dist[n] < dist[u])) u = n;
    }
    visited.add(u);
    for (const [v, w] of Object.entries(adj[u])) {
      if (dist[u] + w < dist[v]) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
    }
  }
  const target = pick(rng, ["D", "E"]);
  let path = [target];
  let cur = target;
  while (prev[cur]) {
    cur = prev[cur];
    path.unshift(cur);
  }
  const ans = dist[target];
  return {
    unit: "unit-4",
    topic: "Link-State Routing (Dijkstra Shortest Path)",
    difficulty: "hard",
    type: "numerical",
    prompt: `In a weighted network with routers {A, B, C, D, E} and bidirectional link costs: A-B=${wAB}, A-C=${wAC}, B-C=${wBC}, B-D=${wBD}, C-D=${wCD}, C-E=${wCE}, D-E=${wDE}. Using Dijkstra's Shortest Path algorithm, what is the minimum total path cost from A to ${target}?`,
    options: makeUniqueOptions(rng, ans, [ans + 1, ans + 3, Math.max(2, ans - 2), ans + 5]),
    answer: String(ans),
    acceptedAnswers: [String(ans)],
    hint: "Relax edges greedily starting from A (dist[A]=0): pick the unvisited node with smallest distance at each step.",
    explanation: `Dijkstra from A computes distances: B=${dist.B}, C=${dist.C}, D=${dist.D}, E=${dist.E}. Shortest path A → ${target} is ${path.join(" → ")} with total cost ${ans}.`,
    points: 20,
  };
}

// ==================== UNIT 5 GENERATORS ====================
function genTcpSeqAck(rng) {
  const clientIsn = randInt(rng, 1000, 9000);
  const serverIsn = randInt(rng, 5000, 15000);
  const dataLen1 = pick(rng, [120, 250, 500, 1024]);
  const dataLen2 = pick(rng, [200, 400, 512]);
  const mode = pick(rng, ["handshake", "data"]);
  if (mode === "handshake") {
    const ackNum = clientIsn + 1;
    return {
      unit: "unit-5",
      topic: "TCP 3-Way Handshake Sequence Numbers",
      difficulty: "medium",
      type: "numerical",
      prompt: `A client initiates a TCP 3-way handshake by sending a SYN segment with Seq = ${clientIsn}. The server responds with SYN+ACK using its own ISN Seq = ${serverIsn}. What Acknowledgment number (ACK) does the server place in this SYN+ACK segment?`,
      options: makeUniqueOptions(rng, ackNum, [clientIsn, serverIsn + 1, clientIsn + 20]),
      answer: String(ackNum),
      acceptedAnswers: [String(ackNum)],
      hint: "SYN consumes 1 sequence number.",
      explanation: `Because the SYN flag consumes 1 sequence number, the server expects byte ${clientIsn} + 1 next, so it sets ACK = ${ackNum}.`,
      points: 15,
    };
  }
  const seq1 = clientIsn + 1;
  const ackAfter1 = seq1 + dataLen1;
  const ackAfter2 = ackAfter1 + dataLen2;
  return {
    unit: "unit-5",
    topic: "TCP Data Transfer Seq/Ack",
    difficulty: "medium",
    type: "numerical",
    prompt: `After a TCP handshake completes, the client sends two consecutive data segments: Segment 1 has Seq = ${seq1} with ${dataLen1} bytes of payload; Segment 2 immediately follows with ${dataLen2} bytes of payload. Assuming both arrive cleanly, what cumulative ACK number does the server send back?`,
    options: makeUniqueOptions(rng, ackAfter2, [ackAfter1, seq1 + dataLen2, ackAfter2 + 1]),
    answer: String(ackAfter2),
    acceptedAnswers: [String(ackAfter2)],
    hint: "Next expected byte = starting Seq + total payload bytes received.",
    explanation: `Segment 1 covers bytes ${seq1}..${ackAfter1 - 1}; Segment 2 starts at Seq = ${ackAfter1} and covers ${dataLen2} bytes (${ackAfter1}..${ackAfter2 - 1}). Server cumulatively ACKs ${ackAfter2}.`,
    points: 15,
  };
}

function genTcpCongestion(rng) {
  const mss = pick(rng, [1000, 1460]);
  const cwndMult = pick(rng, [8, 12, 16, 20, 24]);
  const cwnd = cwndMult * mss;
  const event = pick(rng, ["timeout", "3dup", "slowstart"]);
  if (event === "timeout") {
    const newSsthresh = (cwndMult / 2) * mss;
    const newCwnd = mss;
    return {
      unit: "unit-5",
      topic: "TCP Congestion Control (Timeout)",
      difficulty: "medium",
      type: "mcq",
      prompt: `A TCP Reno sender currently has cwnd = ${cwnd} bytes (${cwndMult} MSS, with MSS = ${mss} bytes) and ssthresh = ${32 * mss} bytes. A Retransmission Timeout (RTO) occurs. What are the updated values of ssthresh and cwnd?`,
      options: makeUniqueOptions(
        rng,
        `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${newCwnd} B (1 MSS)`,
        [
          `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${newSsthresh} B (${cwndMult / 2} MSS)`,
          `ssthresh = ${cwnd} B, cwnd = ${newSsthresh} B`,
          `ssthresh = ${newCwnd} B, cwnd = ${newSsthresh} B`,
        ]
      ),
      answer: `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${newCwnd} B (1 MSS)`,
      hint: "On Timeout: ssthresh = cwnd/2, cwnd resets to 1 MSS (Slow Start).",
      explanation: `On a Timeout, TCP sets ssthresh = cwnd / 2 = ${newSsthresh} B (${cwndMult / 2} MSS) and resets cwnd = 1 MSS = ${mss} B to re-enter Slow Start.`,
      points: 15,
    };
  }
  if (event === "3dup") {
    const newSsthresh = (cwndMult / 2) * mss;
    return {
      unit: "unit-5",
      topic: "TCP Congestion Control (Fast Retransmit / Fast Recovery)",
      difficulty: "hard",
      type: "mcq",
      prompt: `A TCP Reno sender has cwnd = ${cwnd} bytes (${cwndMult} MSS, MSS = ${mss} B) when it receives 3 Duplicate ACKs. What do ssthresh and cwnd become after Fast Retransmit / Fast Recovery (once the lost segment is ACKed)?`,
      options: makeUniqueOptions(
        rng,
        `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${newSsthresh} B (${cwndMult / 2} MSS)`,
        [
          `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${mss} B (1 MSS)`,
          `ssthresh = ${cwnd} B, cwnd = ${cwnd} B`,
          `ssthresh = ${mss} B, cwnd = ${newSsthresh} B`,
        ]
      ),
      answer: `ssthresh = ${newSsthresh} B (${cwndMult / 2} MSS), cwnd = ${newSsthresh} B (${cwndMult / 2} MSS)`,
      hint: "3 Duplicate ACKs halve cwnd without dropping to 1 MSS.",
      explanation: `Upon 3 Duplicate ACKs, TCP Reno halves cwnd: ssthresh = cwnd/2 = ${newSsthresh} B and sets cwnd = ssthresh = ${newSsthresh} B (entering Congestion Avoidance, AIMD).`,
      points: 20,
    };
  }
  const rtts = pick(rng, [2, 3, 4]);
  const startMss = 1;
  const endMss = Math.pow(2, rtts);
  return {
    unit: "unit-5",
    topic: "TCP Slow Start Growth",
    difficulty: "easy",
    type: "mcq",
    inputUnit: "MSS",
    prompt: `A TCP connection starts with cwnd = ${startMss} MSS and ssthresh = 32 MSS. Assuming no packet loss and every segment is ACKed, what will cwnd be after ${rtts} full Round-Trip Times (RTTs)?`,
    options: makeUniqueOptions(rng, `${endMss} MSS`, [`${rtts + 1} MSS`, `${endMss * 2} MSS`, `${endMss + 2} MSS`, `${Math.max(2, endMss - 2)} MSS`, `${endMss * 4} MSS`]),
    answer: `${endMss} MSS`,
    acceptedAnswers: [String(endMss), `${endMss} MSS`, `${endMss}MSS`],
    hint: "In Slow Start (while cwnd < ssthresh), cwnd doubles every RTT.",
    explanation: `During Slow Start (cwnd < 32 MSS), cwnd doubles each RTT: 1 → ${endMss} MSS after ${rtts} RTTs (2^${rtts} = ${endMss} MSS).`,
    points: 10,
  };
}

// ==================== UNIT 6 & PRACTICAL GENERATORS ====================
function genPortAndProtocol(rng) {
  const items = [
    { proto: "DNS", port: "53", transport: "UDP / TCP", role: "Translates domain names to IP addresses" },
    { proto: "HTTP", port: "80", transport: "TCP", role: "Transfers web pages in plaintext" },
    { proto: "HTTPS", port: "443", transport: "TCP", role: "Encrypted web traffic via TLS/SSL" },
    { proto: "FTP Control", port: "21", transport: "TCP", role: "Out-of-band command channel for FTP" },
    { proto: "FTP Data (Active)", port: "20", transport: "TCP", role: "Data transfer channel initiated by FTP server in active mode" },
    { proto: "SMTP", port: "25", transport: "TCP", role: "Pushes email messages between mail servers" },
    { proto: "POP3", port: "110", transport: "TCP", role: "Retrieves/downloads email from mailbox server" },
    { proto: "IMAP4", port: "143", transport: "TCP", role: "Manages & syncs email folders on server" },
    { proto: "DHCP Server", port: "67", transport: "UDP", role: "Listens for client DHCPDISCOVER broadcasts" },
    { proto: "SSH", port: "22", transport: "TCP", role: "Encrypted remote terminal login" },
  ];
  const item = pick(rng, items);
  const wrongPorts = shuffle(rng, items.filter((i) => i.proto !== item.proto)).slice(0, 3).map((i) => `${i.port} (${i.transport})`);
  const ans = `${item.port} (${item.transport})`;
  return {
    unit: "unit-6",
    topic: "Application Layer Ports & Protocols",
    difficulty: "easy",
    type: "mcq",
    prompt: `Which well-known port and transport protocol does ${item.proto} use (${item.role})?`,
    options: makeUniqueOptions(rng, ans, wrongPorts),
    answer: ans,
    hint: `Well-known port range is 0–1023; ${item.proto} uses ${item.transport}.`,
    explanation: `${item.proto} runs on port ${item.port} over ${item.transport} to ${item.role.toLowerCase()}.`,
    points: 10,
  };
}

function genPracticalCli(rng) {
  const tasks = [
    {
      topic: "Cisco IOS Static Routing",
      prompt: "On a Cisco router in global config mode (`Router(config)#`), which command configures a static route to network `192.168.50.0/24` via next-hop `10.0.0.2`?",
      answer: "ip route 192.168.50.0 255.255.255.0 10.0.0.2",
      distractors: [
        "route add 192.168.50.0/24 10.0.0.2",
        "ip route 192.168.50.0 10.0.0.2 255.255.255.0",
        "router static 192.168.50.0 255.255.255.0",
      ],
      explanation: "Cisco IOS syntax: `ip route <destination-network> <subnet-mask> <next-hop-ip-or-exit-intf>`.",
    },
    {
      topic: "Cisco IOS IPv6 Static Route",
      prompt: "Which Cisco IOS global configuration command adds an IPv6 static route for `2001:DB8:2::/64` via next-hop `2001:DB8:1::2`?",
      answer: "ipv6 route 2001:DB8:2::/64 2001:DB8:1::2",
      distractors: [
        "ip route 2001:DB8:2::/64 2001:DB8:1::2",
        "ipv6 static 2001:DB8:2:: 64 2001:DB8:1::2",
        "ipv6 rip 2001:DB8:2::/64",
      ],
      explanation: "In Cisco IOS, IPv6 static routes use prefix-length slash notation: `ipv6 route <prefix>/<len> <next-hop>`.",
    },
    {
      topic: "Network Troubleshooting CLI",
      prompt: "You can ping `8.8.8.8` successfully, but `ping google.com` fails. Which diagnostic command directly tests whether your DNS server is resolving hostnames?",
      answer: "nslookup google.com",
      distractors: ["arp -a", "ipconfig /release", "netstat -an"],
      explanation: "`nslookup <domain>` queries the configured DNS server directly to verify hostname-to-IP resolution.",
    },
    {
      topic: "Cisco IOS Interface Config",
      prompt: "On a Cisco router, after assigning an IP address to `GigabitEthernet0/0`, interfaces remain `administratively down` by default. Which command activates the interface?",
      answer: "no shutdown",
      distractors: ["enable interface", "interface up", "ip active"],
      explanation: "Cisco router interfaces start shut down by default; `no shutdown` in `Router(config-if)#` brings the link up.",
    },
    {
      topic: "Path Tracing CLI",
      prompt: "Which Windows / DOS CLI command traces every Layer 3 router hop between your PC and a destination server using incrementing IPv4 TTL values?",
      answer: "tracert <destination>",
      distractors: ["arp -d *", "ipconfig /all", "ping -l 64"],
      explanation: "`tracert` (or `traceroute` on Linux/Cisco) sends probes with TTL=1, 2, 3... collecting ICMP Time Exceeded replies from each intermediate router.",
    },
  ];
  const t = pick(rng, tasks);
  return {
    unit: "practicals",
    topic: t.topic,
    difficulty: "medium",
    type: "mcq",
    prompt: t.prompt,
    options: makeUniqueOptions(rng, t.answer, t.distractors),
    answer: t.answer,
    hint: "Recall exact Cisco IOS / Windows DOS lab command syntax from CSE306 Practicals.",
    explanation: t.explanation,
    points: 15,
  };
}

function genStopAndWaitBdp(rng) {
  const scenarios = [
    { bwMbps: 10, rttMs: 20, frameBits: 10000 },
    { bwMbps: 4, rttMs: 10, frameBits: 8000 },
    { bwMbps: 20, rttMs: 15, frameBits: 10000 },
    { bwMbps: 10, rttMs: 40, frameBits: 20000 },
  ];
  const sc = pick(rng, scenarios);
  const bdpBits = sc.bwMbps * 1000 * sc.rttMs;
  const bdpBytes = bdpBits / 8;
  const askBytes = rng() < 0.5;
  if (askBytes) {
    return {
      unit: "unit-5",
      topic: "Bandwidth-Delay Product (BDP)",
      difficulty: "medium",
      type: "mcq",
      prompt: `A link operates at ${sc.bwMbps} Mbps with a Round-Trip Time (RTT) of ${sc.rttMs} ms. What is the Bandwidth-Delay Product (maximum unacknowledged data in flight in bytes)?`,
      options: makeUniqueOptions(rng, `${bdpBytes} bytes`, [
        `${bdpBits} bytes`,
        `${Math.round(bdpBytes / 2)} bytes`,
        `${bdpBytes * 2} bytes`,
        `${Math.round(bdpBytes / 4)} bytes`,
      ]),
      answer: `${bdpBytes} bytes`,
      hint: "BDP (bits) = Bandwidth (bps) × RTT (s); divide by 8 for bytes.",
      explanation: `BDP = (${sc.bwMbps} × 10⁶ bps) × (${sc.rttMs} × 10⁻³ s) = ${bdpBits} bits. Dividing by 8 bits/byte gives ${bdpBytes} bytes.`,
      points: 15,
    };
  }
  const tTransMs = (sc.frameBits / (sc.bwMbps * 1e6)) * 1000;
  const utilPct = Math.round((tTransMs / (tTransMs + sc.rttMs)) * 100);
  return {
    unit: "unit-2",
    topic: "Stop-and-Wait Utilization",
    difficulty: "medium",
    type: "mcq",
    prompt: `A Stop-and-Wait link transmits ${sc.frameBits}-bit frames at ${sc.bwMbps} Mbps with RTT = ${sc.rttMs} ms. Approximately what is the link efficiency U = T_trans / (T_trans + RTT)?`,
    options: makeUniqueOptions(rng, `${utilPct}%`, [
      `${Math.min(99, utilPct + 22)}%`,
      `${Math.max(2, Math.round(utilPct / 2))}%`,
      `${Math.min(98, utilPct * 2)}%`,
    ]),
    answer: `${utilPct}%`,
    hint: "Compute T_trans = L / R in milliseconds, then T_trans / (T_trans + RTT).",
    explanation: `T_trans = ${sc.frameBits} / (${sc.bwMbps}×10⁶) = ${tTransMs} ms. Utilization U = ${tTransMs} / (${tTransMs} + ${sc.rttMs}) ≈ ${utilPct}%.`,
    points: 15,
  };
}

function genLongestPrefixMatch(rng) {
  const bank = [
    {
      destIp: "192.168.10.68",
      routes: [
        "192.168.10.0/24 → eth0",
        "192.168.10.64/26 → eth1",
        "192.168.10.64/28 → eth2",
        "0.0.0.0/0 → eth3 (default)",
      ],
      winner: "eth2 (192.168.10.64/28)",
      why: "192.168.10.68 falls inside 192.168.10.0/24, 192.168.10.64/26 (.64–.127), AND 192.168.10.64/28 (.64–.79). Longest Prefix Match picks /28 on eth2 because 28 > 26 > 24 > 0.",
    },
    {
      destIp: "10.20.4.130",
      routes: [
        "10.20.0.0/16 → eth0",
        "10.20.4.0/24 → eth1",
        "10.20.4.128/25 → eth2",
        "10.20.4.0/26 → eth3",
      ],
      winner: "eth2 (10.20.4.128/25)",
      why: "10.20.4.130 does NOT match /26 (.0–.63). It matches /16, /24, and /25 (.128–.255). By Longest Prefix Match, /25 (eth2) wins.",
    },
    {
      destIp: "172.16.8.18",
      routes: [
        "172.16.0.0/16 → eth0",
        "172.16.8.0/24 → eth1",
        "172.16.8.16/29 → eth2",
        "172.16.8.16/30 → eth3",
      ],
      winner: "eth3 (172.16.8.16/30)",
      why: "172.16.8.18 is a usable host inside 172.16.8.16/30 (.17–.18). Because /30 is longer than /29, /24, and /16, Longest Prefix Match forwards via eth3.",
    },
  ];
  const sc = pick(rng, bank);
  const wrongOpts = sc.routes
    .map((r) => {
      const [pfx, , intf] = r.split(/\s+/);
      return `${intf} (${pfx})`;
    })
    .filter((label) => label !== sc.winner);
  return {
    unit: "unit-4",
    topic: "Longest Prefix Match Forwarding",
    difficulty: "medium",
    type: "mcq",
    prompt: `A router has table entries: ${sc.routes.join(" | ")}. Which next-hop matches ${sc.destIp} by Longest Prefix Match?`,
    options: makeUniqueOptions(rng, sc.winner, wrongOpts),
    answer: sc.winner,
    hint: "Find all routes matching the destination IP, then pick the one with the largest /prefix length.",
    explanation: sc.why,
    points: 15,
  };
}

function genBaudVsBitRate(rng) {
  const cases = [
    { mod: "QPSK (4-PSK)", r: 2, baud: 3000 },
    { mod: "8-PSK", r: 3, baud: 4000 },
    { mod: "16-QAM", r: 4, baud: 2500 },
    { mod: "64-QAM", r: 6, baud: 2000 },
  ];
  const c = pick(rng, cases);
  const bitRate = c.r * c.baud;
  const wrong = [
    `${c.baud} bps`,
    `${Math.round(c.baud / c.r)} bps`,
    `${bitRate * 2} bps`,
    `${c.baud * (c.r + 1)} bps`,
  ];
  return {
    unit: "unit-1",
    topic: "Bit Rate vs Baud Rate (N = r × S)",
    difficulty: "medium",
    type: "mcq",
    prompt: `A modulation scheme uses ${c.mod} (carrying r = ${c.r} bits per signal element) at a baud rate of ${c.baud.toLocaleString()} baud. What is the bit rate N = r × S?`,
    options: makeUniqueOptions(rng, `${bitRate.toLocaleString()} bps`, wrong),
    answer: `${bitRate.toLocaleString()} bps`,
    hint: "Multiply bits per symbol (r) by the baud rate (S).",
    explanation: `In ${c.mod}, each symbol encodes r = ${c.r} bits. Therefore bit rate N = ${c.r} × ${c.baud.toLocaleString()} = ${bitRate.toLocaleString()} bps.`,
    points: 12,
  };
}

function genIpv4SubnetHosts(rng) {
  const prefixes = [
    { prefix: 25, mask: "255.255.255.128", usable: 126, block: 128 },
    { prefix: 26, mask: "255.255.255.192", usable: 62, block: 64 },
    { prefix: 27, mask: "255.255.255.224", usable: 30, block: 32 },
    { prefix: 28, mask: "255.255.255.240", usable: 14, block: 16 },
    { prefix: 29, mask: "255.255.255.248", usable: 6, block: 8 },
    { prefix: 30, mask: "255.255.255.252", usable: 2, block: 4 },
  ];
  const p = pick(rng, prefixes);
  const hostBits = 32 - p.prefix;
  return {
    unit: "unit-3",
    topic: "CIDR Usable Host Capacity",
    difficulty: "easy",
    type: "mcq",
    prompt: `How many usable host IPv4 addresses exist in a single /${p.prefix} subnet (mask ${p.mask})?`,
    options: makeUniqueOptions(rng, `${p.usable} hosts`, [
      `${p.block} hosts`,
      `${Math.max(1, p.usable - 2)} hosts`,
      `${p.block * 2 - 2} hosts`,
      `${Math.max(2, Math.floor(p.block / 2) - 2)} hosts`,
    ]),
    answer: `${p.usable} hosts`,
    hint: "Usable hosts = 2^(32 - prefix) - 2 (subtracting network & broadcast addresses).",
    explanation: `A /${p.prefix} leaves h = 32 − ${p.prefix} = ${hostBits} host bits, giving 2^${hostBits} = ${p.block} total addresses. Subtracting network ID and broadcast leaves ${p.usable} usable hosts.`,
    points: 10,
  };
}

function genTcpWindowAndRtt(rng) {
  const cwnd = pick(rng, [12, 16, 20, 24, 32]);
  const rwnd = pick(rng, [10, 18, 28, 40]);
  const askEff = rng() < 0.5;
  if (askEff) {
    const eff = Math.min(cwnd, rwnd);
    const other = Math.max(cwnd, rwnd);
    return {
      unit: "unit-5",
      topic: "TCP Effective Send Window (rwnd vs cwnd)",
      difficulty: "medium",
      type: "mcq",
      prompt: `A TCP receiver advertises rwnd = ${rwnd} KB while the sender's congestion window is cwnd = ${cwnd} KB. What is the maximum unacknowledged data in flight?`,
      options: makeUniqueOptions(rng, `${eff} KB`, [
        `${other} KB`,
        `${cwnd + rwnd} KB`,
        `${Math.abs(cwnd - rwnd) || 4} KB`,
        `${Math.round((cwnd + rwnd) / 2)} KB`,
      ]),
      answer: `${eff} KB`,
      hint: "Effective TCP window = min(rwnd, cwnd).",
      explanation: `TCP respects both receiver buffer capacity (rwnd = ${rwnd} KB) and network congestion limit (cwnd = ${cwnd} KB), so send window = min(${rwnd}, ${cwnd}) = ${eff} KB.`,
      points: 12,
    };
  }
  const newSsthresh = Math.floor(cwnd / 2);
  return {
    unit: "unit-5",
    topic: "TCP Fast Retransmit vs Timeout",
    difficulty: "medium",
    type: "mcq",
    prompt: `A TCP Reno sender has cwnd = ${cwnd} MSS when a full RTO timeout fires (no ACKs received). What do ssthresh and cwnd immediately become?`,
    options: makeUniqueOptions(rng, `ssthresh = ${newSsthresh} MSS, cwnd = 1 MSS`, [
      `ssthresh = ${newSsthresh} MSS, cwnd = ${newSsthresh} MSS`,
      `ssthresh = ${cwnd} MSS, cwnd = 1 MSS`,
      `ssthresh = 2 MSS, cwnd = ${cwnd} MSS`,
    ]),
    answer: `ssthresh = ${newSsthresh} MSS, cwnd = 1 MSS`,
    hint: "On full timeout, ssthresh = cwnd/2 and cwnd resets to 1 MSS (unlike 3 Duplicate ACKs).",
    explanation: `An RTO timeout indicates severe loss: TCP halves ssthresh to ${cwnd}/2 = ${newSsthresh} MSS and drops cwnd to 1 MSS to restart Slow Start.`,
    points: 12,
  };
}

const GENERATOR_REGISTRY = [
  { fn: genTopologyLinks, unit: "unit-1", category: "formula", lpuFriendly: true },
  { fn: genBaudVsBitRate, unit: "unit-1", category: "formula", lpuFriendly: true },
  { fn: genLayerPduMatch, unit: "unit-1", category: "theory", lpuFriendly: true },
  { fn: genOsiLayerTheory, unit: "unit-1", category: "theory", lpuFriendly: true },
  { fn: genNyquistShannon, unit: "unit-2", category: "formula", lpuFriendly: true },
  { fn: genDelayCalc, unit: "unit-2", category: "formula", lpuFriendly: true },
  { fn: genStopAndWaitBdp, unit: "unit-2", category: "formula", lpuFriendly: true },
  { fn: genHamming, unit: "unit-2", category: "formula", lpuFriendly: false },
  { fn: genCrc, unit: "unit-2", category: "formula", lpuFriendly: false },
  { fn: genChecksum, unit: "unit-2", category: "formula", lpuFriendly: false },
  { fn: genAloha, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genCsmaCdMinFrame, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genClassfulIp, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genIpv4SubnetHosts, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genCidrSubnetting, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genVlsmDesign, unit: "unit-3", category: "formula", lpuFriendly: true },
  { fn: genIpv4Fragmentation, unit: "unit-4", category: "formula", lpuFriendly: false },
  { fn: genIpv4Hlen, unit: "unit-4", category: "formula", lpuFriendly: true },
  { fn: genLongestPrefixMatch, unit: "unit-4", category: "formula", lpuFriendly: true },
  { fn: genIpv6Notation, unit: "unit-4", category: "formula", lpuFriendly: true },
  { fn: genDijkstraShortestPath, unit: "unit-4", category: "formula", lpuFriendly: false },
  { fn: genTcpSeqAck, unit: "unit-5", category: "formula", lpuFriendly: true },
  { fn: genTcpWindowAndRtt, unit: "unit-5", category: "formula", lpuFriendly: true },
  { fn: genTcpCongestion, unit: "unit-5", category: "formula", lpuFriendly: true },
  { fn: genPortAndProtocol, unit: "unit-6", category: "theory", lpuFriendly: true },
  { fn: genPracticalCli, unit: "practicals", category: "cli", lpuFriendly: true },
];

function filterCuratedPool(items, mode, difficulty, rng) {
  let pool = [...items];
  if (mode === "theory" || mode === "conceptual") {
    pool = pool.filter((q) => q.category === "theory");
  } else if (mode === "formula") {
    pool = pool.filter((q) => q.category === "formula");
  } else if (mode === "numerical") {
    pool = [];
  } else if (mode === "cli") {
    pool = pool.filter((q) => q.category === "cli" || q.unit === "practicals");
  }

  if (difficulty === "easy") {
    const diffFiltered = pool.filter((q) => q.difficulty === "easy");
    if (diffFiltered.length > 0) pool = diffFiltered;
  } else if (difficulty === "medium") {
    const medFirst = shuffle(rng, pool.filter((q) => q.difficulty === "medium"));
    const easyFallback = shuffle(rng, pool.filter((q) => q.difficulty === "easy"));
    const combined = [...medFirst, ...easyFallback];
    if (combined.length > 0) pool = combined;
  } else if (difficulty === "hard") {
    const hardFiltered = pool.filter((q) => q.difficulty === "hard" || q.difficulty === "medium");
    if (hardFiltered.length > 0) pool = shuffle(rng, hardFiltered);
  }
  if (difficulty !== "medium") pool = shuffle(rng, pool);
  return pool;
}

function filterGenPool(items, mode, difficulty) {
  let genPool = [...items];
  if (mode === "theory" || mode === "conceptual") {
    genPool = genPool.filter((g) => g.category === "theory");
  } else if (mode === "formula" || mode === "numerical") {
    genPool = genPool.filter((g) => g.category === "formula");
    if (difficulty === "easy" || difficulty === "medium") {
      const easyGens = genPool.filter((g) => g.lpuFriendly);
      if (easyGens.length > 0) genPool = easyGens;
    }
  } else if (mode === "lpu-exam") {
    if (difficulty !== "hard") {
      const lpuGens = genPool.filter((g) => g.lpuFriendly);
      if (lpuGens.length > 0) genPool = lpuGens;
    }
  } else if (mode === "cli") {
    genPool = genPool.filter((g) => g.category === "cli");
  }
  return genPool;
}

function generateQuestionSet({
  units = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"],
  difficulty = "mixed",
  count = 10,
  mode = "lpu-exam",
  seed = null,
}) {
  const defaultUnits = ["unit-1", "unit-2", "unit-3", "unit-4", "unit-5", "unit-6", "practicals"];
  const rawUnits = Array.isArray(units) && units.length > 0 ? units : defaultUnits;
  const cleanUnits = Array.from(new Set(rawUnits));
  const clampedCount = Math.max(1, Math.min(50, Number(count) || 10));
  const finalSeed =
    (seed && String(seed).trim().toUpperCase()) ||
    "CN-" + crypto.randomBytes(3).toString("hex").toUpperCase();
  const rng = createRng(finalSeed + "|" + cleanUnits.join(",") + "|" + difficulty + "|" + mode);
  const setId = "set-" + crypto.createHash("sha256").update(finalSeed + "-" + Date.now() + "-" + rng()).digest("hex").slice(0, 10);

  // Build per-unit curated & procedural pools for stratified even coverage across EVERY selected unit
  // Build per-unit & per-topic buckets so generation is balanced proportionally across BOTH every unit AND every topic
  const canonicalTopic = (t) =>
    String(t || "General")
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .slice(0, 3)
      .join(" ") || "general";

  const unitState = {};
  for (const u of cleanUnits) {
    const curatedItems = filterCuratedPool(ALL_CURATED.filter((q) => q.unit === u), mode, difficulty, rng);
    const gens = filterGenPool(GENERATOR_REGISTRY.filter((g) => g.unit === u), mode, difficulty);
    const topicBuckets = new Map();
    const ensureBucket = (key) => {
      if (!topicBuckets.has(key)) topicBuckets.set(key, { curated: [], gens: [], picked: 0 });
      return topicBuckets.get(key);
    };
    for (const c of curatedItems) {
      ensureBucket(canonicalTopic(c.topic)).curated.push(c);
    }
    for (const g of gens) {
      const probe = g.fn(rng);
      const gk = canonicalTopic(probe.topic);
      ensureBucket(gk).gens.push(g);
    }
    const orderedBuckets = shuffle(rng, Array.from(topicBuckets.entries()));
    unitState[u] = {
      buckets: orderedBuckets,
      gens,
      exhausted: orderedBuckets.length === 0,
    };
  }

  const seenPrompts = new Set();
  const tryPickFromBucket = (bucket, hasGen, isLpuTrack) => {
    for (let tries = 0; tries < 8; tries++) {
      const bucketHasGen = bucket.gens.length > 0;
      const preferCurated =
        mode === "theory" ||
        mode === "conceptual" ||
        (isLpuTrack && mode !== "formula" && mode !== "numerical" && mode !== "hardcore" && rng() < 0.80) ||
        (mode === "lpu-exam" && rng() < 0.72) ||
        !bucketHasGen ||
        rng() < 0.48;

      let candidate = null;
      if (preferCurated && bucket.curated.length > 0) {
        const idx = bucket.curated.findIndex((c) => !seenPrompts.has(c.prompt));
        if (idx !== -1) {
          const [c] = bucket.curated.splice(idx, 1);
          candidate = { ...c, options: c.options ? shuffle(rng, c.options) : undefined };
        }
      }

      if (!candidate && bucketHasGen) {
        const meta = pick(rng, bucket.gens);
        const gen = meta.fn(rng);
        if (difficulty === "easy" && gen.difficulty !== "easy") continue;
        if (difficulty === "hard" && gen.difficulty !== "hard" && tries < 6) continue;
        if (!seenPrompts.has(gen.prompt)) {
          candidate = { ...gen, category: gen.category || meta.category };
        }
      }

      if (!candidate && bucket.curated.length > 0) {
        const idx = bucket.curated.findIndex((c) => !seenPrompts.has(c.prompt));
        if (idx !== -1) {
          const [c] = bucket.curated.splice(idx, 1);
          candidate = { ...c, options: c.options ? shuffle(rng, c.options) : undefined };
        }
      }

      if (candidate && !seenPrompts.has(candidate.prompt)) {
        return candidate;
      }
    }
    return null;
  };

  const pickNextForUnit = (u) => {
    const st = unitState[u];
    const hasGen = st.gens.length > 0;
    const isLpuTrack = difficulty === "easy" || difficulty === "medium";

    // Sort topic buckets in this unit by fewest picks so every syllabus topic receives proportional coverage
    const sorted = [...st.buckets].sort((a, b) => a[1].picked - b[1].picked);
    for (const [, bucket] of sorted) {
      if (bucket.curated.length === 0 && bucket.gens.length === 0) continue;
      const cand = tryPickFromBucket(bucket, hasGen, isLpuTrack);
      if (cand) {
        bucket.picked++;
        return cand;
      }
    }
    return null;
  };

  // Round-robin through a shuffled unit order so every unit and every topic gets proportional coverage
  const unitOrder = shuffle(rng, cleanUnits);
  const rawQuestions = [];
  let roundCursor = 0;
  let guard = 0;
  const maxGuard = clampedCount * Math.max(4, cleanUnits.length * 3);

  while (rawQuestions.length < clampedCount && guard < maxGuard) {
    guard++;
    const activeUnits = unitOrder.filter((u) => !unitState[u].exhausted);
    if (activeUnits.length === 0) break;
    const u = activeUnits[roundCursor % activeUnits.length];
    roundCursor++;

    const q = pickNextForUnit(u);
    if (!q) {
      unitState[u].exhausted = true;
      continue;
    }

    seenPrompts.add(q.prompt);
    rawQuestions.push(q);
  }

  // Fallback ONLY if strict mode left some selected units completely empty and target count isn't met yet
  if (rawQuestions.length < clampedCount) {
    const fallbackPool = shuffle(
      rng,
      ALL_CURATED.filter((q) => cleanUnits.includes(q.unit) && !seenPrompts.has(q.prompt))
    );
    for (const c of fallbackPool) {
      if (rawQuestions.length >= clampedCount) break;
      seenPrompts.add(c.prompt);
      rawQuestions.push({ ...c, options: c.options ? shuffle(rng, c.options) : undefined });
    }
  }

  const ordered = shuffle(rng, rawQuestions);
  const usedMemeUrls = new Set();
  const questions = ordered.map((q, idx) => ({
    id: `q-${idx + 1}`,
    unit: q.unit,
    category: q.category || "mixed",
    topic: q.topic,
    difficulty: q.difficulty,
    type: q.type,
    inputUnit: q.inputUnit || null,
    prompt: q.prompt,
    options: q.options || null,
    answer: q.answer,
    acceptedAnswers: q.acceptedAnswers || [q.answer],
    hint: q.hint,
    explanation: q.explanation,
    points: q.points || 15,
    meme: assignMemeForQuestion(q, usedMemeUrls),
  }));

  return {
    setId,
    seed: finalSeed,
    params: {
      units: cleanUnits,
      difficulty,
      count: questions.length,
      mode,
    },
    questions,
  };
}

function sanitizeQuestionForClient(q) {
  return {
    id: q.id,
    unit: q.unit,
    category: q.category || "mixed",
    topic: q.topic,
    difficulty: q.difficulty,
    type: q.type,
    inputUnit: q.inputUnit,
    prompt: q.prompt,
    options: q.options,
    hint: q.hint,
    points: q.points,
    meme: q.meme || null,
  };
}

function normalizeAnswer(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function gradeAnswer(question, userAnswer) {
  const normUser = normalizeAnswer(userAnswer);
  if (!normUser) return false;
  const accepted = (question.acceptedAnswers || [question.answer]).map(normalizeAnswer);
  if (accepted.includes(normUser)) return true;

  // Numeric equivalence check with 5% rounding tolerance for formula leniency
  const normExpected = normalizeAnswer(question.answer);
  const numPattern = /^-?\d+(\.\d+)?(\s*[a-zA-Z%]+)?$/;
  const numUser = Number(normUser.replace(/[^0-9.\-]/g, ""));
  const numExpected = Number(normExpected.replace(/[^0-9.\-]/g, ""));
  if (
    (question.type === "numerical" || question.category === "formula" || question.inputUnit) &&
    !Number.isNaN(numUser) &&
    !Number.isNaN(numExpected) &&
    normUser.match(numPattern) &&
    normExpected.match(numPattern)
  ) {
    const tol = Math.max(0.05, Math.abs(numExpected) * 0.05);
    return Math.abs(numUser - numExpected) <= tol;
  }
  return false;
}

module.exports = {
  generateQuestionSet,
  sanitizeQuestionForClient,
  gradeAnswer,
  CURATED_QUESTIONS,
};
