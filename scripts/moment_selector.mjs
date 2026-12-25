/**
 * D:\ai\scripts\moment_selector.mjs (v3 - Universal Multi-Creator & Bilingual)
 *
 * Mendukung semua jenis kreator & konten:
 * - --profile auto | gaming | horror | competitive | talk
 * - --lang auto | id | en
 * - --layout split | square | full | podcast (menyesuaikan posisi default subtitle ASS)
 * - Chunked scan 6 menit (overlap 1 menit) -> bebas blind-spot VOD panjang
 * - Audit visual 5-frame opsional via FFmpeg jika --video VOD penuh tersedia
 * - Anti-filler / anti-spam terpisah (hard filler vs soft filler) + bilingual tension cues
 * - Zero npm dependencies (Node 20+ native fetch + ffmpeg/ffprobe opsional di PATH)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];

const DEFAULT_SUB_Y = {
  split: 860,    // Tepat di bawah garis split 40% (768px)
  square: 1380,  // Area bawah frame square
  podcast: 1360, // Aman di atas UI caption TikTok/Shorts
  full: 1420     // Area aman layar penuh 9:16
};

const STOPWORDS = new Set([
  // Indonesia
  "yang", "yg", "dan", "di", "ke", "dari", "ini", "itu", "aja", "saja",
  "ga", "gak", "ngga", "nggak", "enggak", "engga", "kagak", "tidak", "tak",
  "bukan", "ya", "yah", "iya", "yaudah", "deh", "dong", "nih", "tuh", "lah",
  "kan", "kok", "sih", "gua", "gue", "gw", "aku", "ak", "lu", "lo", "elo",
  "kamu", "dia", "kita", "kami", "mereka", "nya", "buat", "untuk", "sama",
  "dengan", "kalo", "kalau", "tapi", "terus", "trus", "jadi", "uda", "udah",
  "sudah", "belum", "blm", "lagi", "juga", "bisa", "ada", "apa", "apaan",
  "oke", "ok", "men", "bro", "guys", "guy", "bang", "cok", "cuy", "cuk",
  "banget", "cuma", "doang", "kayak", "kaya", "gitu", "gini", "emang", "emg",
  "bener", "beneran", "malah", "masa", "masih", "mau", "harus", "pake",
  "pakai", "dulu", "nanti", "tadi", "sekarang", "habis", "abis", "karena",
  "soalnya", "padahal", "sampe", "sampai", "sini", "situ", "sana", "orang",
  "satu", "dua", "tiga", "liat", "lihat", "coba", "gimana", "kenapa", "mana",
  "siapa", "nah", "eh", "oh", "ah", "uh", "hmm", "wah", "woi", "woy", "hei",
  "hey", "hah", "haha", "wkwk", "anjir", "anjay",
  // English
  "the", "and", "for", "that", "this", "with", "you", "your", "are", "was",
  "were", "have", "has", "had", "not", "but", "what", "all", "can", "just",
  "like", "dont", "cant", "wont", "didnt", "its", "got", "get", "know",
  "yeah", "yep", "nope", "okay", "dude", "man", "out", "here", "there",
  "then", "them", "they", "their", "our", "his", "her", "him", "she", "who",
  "how", "why", "when", "where", "from", "into", "over", "about", "really",
  "very", "gonna", "wanna", "gotta", "kind", "sort", "thing", "things", "lol",
  "uhh", "umm", "hmm"
]);

// Kata reaksi/tegang/konflik alami (ID + EN) -> sinyal positif, BUKAN spam
const TENSION_WORDS = new Set([
  // ID
  "please", "plis", "jangan", "tolong", "tunggu", "bentar", "lari", "lompat",
  "loncat", "jatuh", "mati", "kena", "kabur", "mampus", "setan", "aduh",
  "waduh", "astaga", "parah", "sabar", "aman", "lewat", "dikit", "gas",
  "kejar", "dikejar", "menang", "kalah", "gagal", "lolos", "eliminasi",
  "tereliminasi", "ronde", "final", "juara", "awas", "hati", "cepet", "cepat",
  "curang", "bug", "error", "stuck", "nyangkut", "ketahuan", "sembunyi",
  "serem", "kaget", "hantu", "rata", "ulti", "ult", "mundur", "maju",
  "serang", "bohong", "beneran", "serius", "kocak", "gila",
  // EN
  "wait", "run", "jump", "stop", "help", "dead", "died", "kill", "clutch",
  "ace", "savage", "maniac", "wipe", "defuse", "plant", "behind", "watch",
  "careful", "scary", "ghost", "chase", "chasing", "caught", "hide", "hiding",
  "omg", "holy", "crazy", "insane", "lost", "lose", "throw", "choke",
  "saved", "finally", "secret", "twist", "impossible", "nooo"
]);

// Filler mutlak: donasi, promo, outro, atau layar pasca-match
const HARD_FILLER_REGEX =
  /\b(saweria|sociabuzz|trakteer|super ?chat|donasi|sawer|subscribe|subrek|endorse|sponsor|kode promo|voucher|link in bio|makasih udah nonton|terima kasih telah|thanks for watching|see you next|pamit dulu|round over|has won|your rewards|congratulations|tap to continue|loading screen|waiting for players)\b/gi;

// Soft filler: hanya masalah jika berulang / mendominasi tanpa konflik
const SOFT_FILLER_REGEX =
  /\b(respect|respek|salut|nice try|gg wp|makasih|terima kasih|mantap jiwa|follow|like|comment|top up|diamond|review skin|gacha skin|beli skin|battle pass|lobby|lobi)\b/gi;

const PROFILES = {
  auto: {
    name: "auto",
    isTalk: false,
    maxGapSec: 20,
    minWpm: 16,
    stage1Focus:
      "Deteksi otomatis jenis konten dari transkrip (gaming santai, horror, kompetitif FPS/MOBA, atau ngobrol/podcast/react). Cari satu babak utuh yang punya rumus: KONFLIK/PREMIS JELAS -> ESKALASI EMOSI/TEGANG/LUCU -> PAYOFF/TWIST/PUNCHLINE TUNTAS.",
    stage1Avoid:
      "Selebrasi kosong pasca-match, baca donasi/saweran, intro/outro, promosi/sponsor, obrolan datar tanpa puncak, atau spam 1 kata/nama di lobi.",
    stage2Guide:
      "Nilai sesuai genre yang terdeteksi secara otomatis. Untuk gaming/horror/kompetitif, emosi spontan dan kata panik berulang itu positif; untuk ngobrol/podcast, yang dinilai kekuatan cerita, kontradiksi/hot take, atau punchline. Jangan tolak hanya karena gaya streamer santai atau agak blak-blakan."
  },
  gaming: {
    name: "gaming",
    isTalk: false,
    maxGapSec: 18,
    minWpm: 18,
    stage1Focus:
      "Momen gaming seru lintas game (Roblox, Minecraft, party game, survival, GTA RP, simulasi, sandbox): dikejar musuh/player lain, kena karma, blunder konyol, bug absurd, banter/protes lucu ke lawan, atau comeback tak terduga.",
    stage1Avoid:
      "Layar rewards/XP/lobi, review/gacha skin, baca donasi, pembukaan/penutupan stream, atau repetisi kosong seperti 'respect' dan menyebut nama chat berulang kali.",
    stage2Guide:
      "Prioritaskan eskalasi nyata (setup singkat -> panik/kesal/kejar-kejaran -> hasil akhir/payoff bersih). Jeda caption 6-14s dan kata panik berulang wajar terjadi saat streamer fokus bermain."
  },
  horror: {
    name: "horror",
    isTalk: false,
    maxGapSec: 24,
    minWpm: 12,
    stage1Focus:
      "Momen horror yang kuat: membangun ketegangan/denial ('aman kok', 'nggak ada apa-apa') lalu jumpscare/muncul entitas -> teriakan/panik/kabur -> reaksi kaget atau tawa lega di akhir.",
    stage1Avoid:
      "Mencari kunci/baca note lama tanpa payoff, menu setting/kecerahan, intro/outro, atau baca donasi.",
    stage2Guide:
      "Jeda diam tegang sebelum jumpscare sangat bernilai tinggi—JANGAN hukum jeda panjang selama ada payoff ketakutan/reaksi kuat setelahnya."
  },
  competitive: {
    name: "competitive",
    isTalk: false,
    maxGapSec: 18,
    minWpm: 15,
    stage1Focus:
      "Momen kompetitif (FPS, MOBA, Battle Royale, racing, fighting): clutch 1vX, comeback tipis, blunder/choke tragis, trash-talk lalu langsung kena karma, atau callout panik tim yang berujung menang/kalah dramatis.",
    stage1Avoid:
      "Queue/lobby matchmaking lama, baca statistik/rank rewards, debat teknis datar tanpa momen permainan, atau promo/donasi.",
    stage2Guide:
      "Fokus pada ketegangan ronde, momentum balik (turning point), dan reaksi langsung di detik terakhir ronde selesai."
  },
  talk: {
    name: "talk",
    isTalk: true,
    maxGapSec: 30,
    minWpm: 40,
    stage1Focus:
      "Momen podcast, IRL, storytime, react, atau debat: opini berani/contrarian, cerita pribadi dengan plot twist/punchline lucu, momen salah paham kocak, atau saran tajam yang langsung ngena buat penonton baru.",
    stage1Avoid:
      "Basa-basi pembuka/penutup, iklan/endorse, baca komentar acak tanpa konteks, atau kalimat yang menggantung tanpa kesimpulan.",
    stage2Guide:
      "TIDAK perlu ada gameplay! Penilaian murni dari daya tarik premis di 3 detik pertama, kelengkapan alur cerita/argumen, dan kekuatan punchline/insight penutup."
  }
};

let cachedModel = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(num, min, max) {
  return Math.min(max, Math.max(min, num));
}

function getProfile(profileKey, allowTalk = false) {
  if (allowTalk) return PROFILES.talk;
  const key = String(profileKey || "auto").toLowerCase().trim();
  return PROFILES[key] || PROFILES.auto;
}

export function parseTimeToSec(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value);
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  if (/^\d+(\.\d+)?$/.test(raw)) return parseFloat(raw);
  const parts = raw.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

export function formatTime(sec) {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatAssTime(sec) {
  const totalCs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(totalCs / 360000);
  const m = Math.floor((totalCs % 360000) / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function parseRange(rangeStr) {
  if (!rangeStr) return null;
  const parts = String(rangeStr).split("-");
  if (parts.length !== 2) return null;
  const start = parseTimeToSec(parts[0]);
  const end = parseTimeToSec(parts[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

function extractJson(rawText) {
  const cleaned = String(rawText ?? "")
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // lanjut cari blok JSON pertama
  }

  const firstObj = cleaned.indexOf("{");
  const lastObj = cleaned.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) {
    const slice = cleaned.slice(firstObj, lastObj + 1).replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(slice);
  }
  const firstArr = cleaned.indexOf("[");
  const lastArr = cleaned.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) {
    const slice = cleaned.slice(firstArr, lastArr + 1).replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(slice);
  }
  throw new Error(`Output Gemini bukan JSON valid: ${cleaned.slice(0, 220)}`);
}

export async function resolveGeminiModel(apiKey, preferredModel = "") {
  const explicit = preferredModel || process.env.GEMINI_FAST_MODEL || process.env.GEMINI_MODEL || "";
  if (explicit) return explicit.replace(/^models\//, "");
  if (cachedModel) return cachedModel;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(`${GEMINI_API_BASE}/models?key=${encodeURIComponent(apiKey)}`, {
      signal: ctrl.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const usable = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => String(m.name || "").replace(/^models\//, ""))
        .filter(
          (name) =>
            name.startsWith("gemini-") &&
            !/(tts|live|image|embedding|audio|computer-use|cyber|nano-banana|veo|imagen|2\.0-|2\.5-|1\.5-)/i.test(name)
        );

      const priority = [
        "gemini-3.5-flash-lite",
        "gemini-3.8-flash",
        "gemini-3.6-flash",
        "gemini-3.1-flash-lite",
        "gemini-4-hydrogen"
      ];
      for (const candidate of priority) {
        if (usable.includes(candidate)) {
          cachedModel = candidate;
          return cachedModel;
        }
      }
      if (usable.length > 0) {
        cachedModel = usable[0];
        return cachedModel;
      }
    }
  } catch {
    // fallback diam-diam
  }

  cachedModel = FALLBACK_MODELS[0];
  return cachedModel;
}

export async function callGeminiJson({
  apiKey,
  model,
  systemInstruction,
  parts,
  timeoutMs = 85000,
  retries = 2
}) {
  const modelsToTry = [...new Set([model, ...FALLBACK_MODELS])];
  let lastErr = null;

  for (const currentModel of modelsToTry) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(
          `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: ctrl.signal,
            body: JSON.stringify({
              systemInstruction: systemInstruction
                ? { parts: [{ text: systemInstruction }] }
                : undefined,
              contents: [{ role: "user", parts }],
              generationConfig: {
                responseMimeType: "application/json"
              }
            })
          }
        );
        clearTimeout(timer);

        if (res.status === 429 || res.status === 500 || res.status === 503) {
          lastErr = new Error(`HTTP ${res.status} dari ${currentModel}`);
          if (attempt < retries) {
            await sleep(2200 * Math.pow(2, attempt));
            continue;
          }
          break;
        }
        if (res.status === 404) {
          lastErr = new Error(`Model ${currentModel} tidak ditemukan (404)`);
          break;
        }
        if (!res.ok) {
          const errBody = await res.text();
          throw new Error(`HTTP ${res.status} (${currentModel}): ${errBody.slice(0, 300)}`);
        }

        const data = await res.json();
        const text = (data.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (!text) {
          const reason = data.promptFeedback?.blockReason || data.candidates?.[0]?.finishReason || "kosong";
          throw new Error(`Respons Gemini kosong (${reason})`);
        }
        return { model: currentModel, parsed: extractJson(text) };
      } catch (err) {
        clearTimeout(timer);
        const isAbort = err?.name === "AbortError";
        lastErr = isAbort ? new Error(`Timeout ${Math.round(timeoutMs / 1000)}s pada ${currentModel}`) : err;
        if (attempt < retries && (isAbort || /fetch failed|timeout/i.test(String(err.message)))) {
          await sleep(1800 * Math.pow(2, attempt));
          continue;
        }
        break;
      }
    }
  }
  throw lastErr || new Error("Gagal menghubungi Gemini API.");
}

export function loadWordsFromCaption(captionPath) {
  const raw = fs.readFileSync(captionPath, "utf8");
  if (captionPath.toLowerCase().endsWith(".json3") || raw.trimStart().startsWith("{")) {
    const data = JSON.parse(raw);
    const words = [];
    for (const ev of data.events || []) {
      const evStartMs = Number(ev.tStartMs);
      if (!Number.isFinite(evStartMs)) continue;
      const evDurMs = Number(ev.dDurationMs) || 2500;
      const evEnd = (evStartMs + evDurMs) / 1000;
      for (const seg of ev.segs || []) {
        const piece = String(seg.utf8 || "").replace(/\s+/g, " ").trim();
        if (!piece) continue;
        const offsetMs = Number(seg.tOffsetMs) || 0;
        const tStart = (evStartMs + offsetMs) / 1000;
        const subTokens = piece.split(" ").filter(Boolean);
        const step = Math.min(0.32, Math.max(0.14, (evEnd - tStart) / Math.max(1, subTokens.length)));
        subTokens.forEach((tok, idx) => {
          const wStart = tStart + idx * step;
          words.push({
            text: tok,
            start: wStart,
            end: Math.max(wStart + 0.08, Math.min(evEnd, tStart + (idx + 1) * step))
          });
        });
      }
    }
    words.sort((a, b) => a.start - b.start);
    for (let i = 0; i < words.length; i++) {
      const next = words[i + 1];
      const maxEnd = words[i].start + 0.65;
      const nextCap = next ? Math.max(words[i].start + 0.06, next.start - 0.02) : maxEnd;
      words[i].end = Math.max(words[i].start + 0.06, Math.min(words[i].end, maxEnd, nextCap));
    }
    return words;
  }

  // Fallback SRT sederhana
  const blocks = raw.replace(/\r/g, "").split(/\n\n+/);
  const words = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const timeLine = lines.find((l) => l.includes("-->"));
    if (!timeLine) continue;
    const [sRaw, eRaw] = timeLine.split("-->").map((t) => t.trim().replace(",", "."));
    const s = parseTimeToSec(sRaw);
    const e = parseTimeToSec(eRaw);
    const text = lines.slice(lines.indexOf(timeLine) + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (!Number.isFinite(s) || !Number.isFinite(e) || !text) continue;
    const tokens = text.split(/\s+/).filter(Boolean);
    const step = (e - s) / Math.max(1, tokens.length);
    tokens.forEach((tok, i) => {
      words.push({ text: tok, start: s + i * step, end: s + (i + 1) * step });
    });
  }
  return words;
}

export function formatTranscriptLines(words, rangeStart = 0, rangeEnd = Infinity, bucketSec = 4) {
  const filtered = words.filter((w) => w.end >= rangeStart && w.start <= rangeEnd);
  if (filtered.length === 0) return "";
  const lines = [];
  let curStart = filtered[0].start;
  let curWords = [];
  for (const w of filtered) {
    if (curWords.length > 0 && w.start - curStart >= bucketSec) {
      lines.push(`[${formatTime(curStart)}] (${curStart.toFixed(1)}s) ${curWords.join(" ")}`);
      curStart = w.start;
      curWords = [w.text];
    } else {
      curWords.push(w.text);
    }
  }
  if (curWords.length > 0) {
    lines.push(`[${formatTime(curStart)}] (${curStart.toFixed(1)}s) ${curWords.join(" ")}`);
  }
  return lines.join("\n");
}

export function analyzeLexicalQuality(words, startSec, endSec) {
  const slice = words.filter((w) => w.end >= startSec && w.start <= endSec);
  const tokens = slice
    .map((w) => w.text.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  const wordCount = tokens.length;
  const durSec = Math.max(1, endSec - startSec);
  const wordsPerMin = Math.round((wordCount / durSec) * 60);
  const uniqueSet = new Set(tokens);
  const lexicalDiversity = wordCount > 0 ? uniqueSet.size / wordCount : 0;

  const nonPanicFreq = new Map();
  let panicHits = 0;
  let maxNonPanicRun = 1;
  let curRun = 1;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (TENSION_WORDS.has(t)) panicHits += 1;

    if (i > 0 && t === tokens[i - 1] && !TENSION_WORDS.has(t) && !STOPWORDS.has(t)) {
      curRun += 1;
      if (curRun > maxNonPanicRun) maxNonPanicRun = curRun;
    } else {
      curRun = 1;
    }

    if (!STOPWORDS.has(t) && !TENSION_WORDS.has(t) && t.length >= 3) {
      nonPanicFreq.set(t, (nonPanicFreq.get(t) || 0) + 1);
    }
  }

  let topSpamWord = "";
  let topSpamWordCount = 0;
  for (const [word, count] of nonPanicFreq.entries()) {
    if (count > topSpamWordCount) {
      topSpamWord = word;
      topSpamWordCount = count;
    }
  }
  const topSpamWordRatio = wordCount > 0 ? topSpamWordCount / wordCount : 0;

  const joined = tokens.join(" ");
  const hardMatches = joined.match(HARD_FILLER_REGEX) || [];
  const softMatches = joined.match(SOFT_FILLER_REGEX) || [];
  const hardHits = hardMatches.length;
  const softHits = softMatches.length;
  const postMatchHits = hardHits + softHits;
  const spamExamples = [...new Set([...hardMatches, ...softMatches].map((s) => s.toLowerCase()))].slice(0, 5);

  let maxGapSec = 0;
  for (let i = 1; i < slice.length; i++) {
    const gap = slice[i].start - slice[i - 1].end;
    if (gap > maxGapSec) maxGapSec = gap;
  }

  const isPostMatchSpam =
    hardHits >= 2 ||
    softHits >= 4 ||
    (topSpamWordCount >= 6 && topSpamWordRatio >= 0.14 && postMatchHits >= 1) ||
    (topSpamWordCount >= 8 && topSpamWordRatio >= 0.16) ||
    maxNonPanicRun >= 5;

  return {
    wordCount,
    wordsPerMin,
    lexicalDiversity: Number(lexicalDiversity.toFixed(2)),
    panicHits,
    topSpamWord,
    topSpamWordCount,
    topSpamWordRatio: Number(topSpamWordRatio.toFixed(2)),
    maxNonPanicRun,
    hardHits,
    softHits,
    postMatchHits,
    spamExamples,
    maxGapSec: Number(maxGapSec.toFixed(2)),
    isPostMatchSpam,
    excerpt: slice.map((w) => w.text).join(" ")
  };
}

function getMediaDuration(filePath) {
  try {
    const out = execFileSync(
      "ffprobe",
      [
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        filePath
      ],
      { encoding: "utf8" }
    ).trim();
    const dur = parseFloat(out);
    return Number.isFinite(dur) ? dur : 0;
  } catch {
    console.warn("PERINGATAN: ffprobe gagal membaca durasi video; lanjut tanpa audit visual.");
    return 0;
  }
}

function extractSampleFrames(videoPath, startSec, endSec, mediaDur, count = 5) {
  if (!videoPath || !fs.existsSync(videoPath) || mediaDur <= startSec + 2) return [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clip_audit_"));
  const parts = [];
  const safeEnd = Math.min(endSec, mediaDur - 0.5);
  const dur = Math.max(1, safeEnd - startSec);
  const ratios = count === 5 ? [0.1, 0.3, 0.5, 0.7, 0.9] : Array.from({ length: count }, (_, i) => (i + 0.5) / count);

  try {
    ratios.forEach((ratio, idx) => {
      const ts = Math.min(mediaDur - 0.4, startSec + dur * ratio);
      const outJpg = path.join(tmpDir, `f_${idx}.jpg`);
      execFileSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-ss", ts.toFixed(2),
        "-i", videoPath,
        "-frames:v", "1",
        "-vf", "scale=480:-2",
        "-q:v", "7",
        outJpg
      ]);
      if (fs.existsSync(outJpg)) {
        const buf = fs.readFileSync(outJpg);
        if (buf.length > 0) {
          parts.push({
            text: `Frame ${idx + 1}/${ratios.length} pada detik ${ts.toFixed(1)}s (${formatTime(ts)})`
          });
          parts.push({
            inlineData: { mimeType: "image/jpeg", data: buf.toString("base64") }
          });
        }
      }
    });
  } catch (err) {
    console.warn(`PERINGATAN: Ekstrak frame visual gagal (${err.message}); lanjut mode transkrip.`);
    return [];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return parts;
}

function sanitizeHookTitle(title) {
  let clean = String(title ?? "").replace(/[\u{1F300}-\u{1FAFF}]/gu, "").trim();
  clean = clean.replace(/!{2,}/g, "!").replace(/\?{2,}/g, "?");
  if (/(auto ngakak|gila parah|bikin nangis|pecah banget|auto viral|wajib nonton|noob banget|you won'?t believe|must watch|gone wrong)/i.test(clean)) {
    return "";
  }
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 7) return "";
  return clean;
}

function buildChunks(startSec, endSec, chunkSec = 360) {
  const total = endSec - startSec;
  if (total <= chunkSec + 90) return [{ start: startSec, end: endSec }];
  const safeChunk = clamp(chunkSec, 150, 720);
  const overlap = Math.min(60, Math.floor(safeChunk * 0.18));
  const step = safeChunk - overlap;
  const chunks = [];
  for (let t = startSec; t < endSec - 20; t += step) {
    const cEnd = Math.min(endSec, t + safeChunk);
    chunks.push({ start: t, end: cEnd });
    if (cEnd >= endSec) break;
  }
  return chunks;
}

function dedupeCandidates(candidates) {
  const sorted = [...candidates].sort((a, b) => (b.stage1_score || 0) - (a.stage1_score || 0));
  const kept = [];
  for (const cand of sorted) {
    const lenA = cand.end_sec - cand.start_sec;
    const overlaps = kept.some((k) => {
      const inter = Math.min(cand.end_sec, k.end_sec) - Math.max(cand.start_sec, k.start_sec);
      if (inter <= 0) return false;
      const lenB = k.end_sec - k.start_sec;
      return inter >= 0.42 * Math.min(lenA, lenB);
    });
    if (!overlaps) kept.push(cand);
  }
  return kept;
}

export async function selectBestMoments({
  apiKey,
  words,
  videoPath = null,
  rangeStart = 0,
  rangeEnd = null,
  clips = 5,
  minSec = 20,
  maxSec = 55,
  minScore = 6.2,
  chunkSec = 360,
  maxAudit = 0,
  profile = "auto",
  lang = "auto",
  allowTalk = false,
  preferredModel = ""
}) {
  if (!apiKey) throw new Error("GEMINI_API_KEY wajib diisi.");
  if (!Array.isArray(words) || words.length === 0) throw new Error("Transkrip kata kosong.");

  const profileCfg = getProfile(profile, allowTalk);
  const langRule =
    lang === "en"
      ? "Tulis clean_title dan summary_id dalam bahasa Inggris alami."
      : lang === "id"
        ? "Tulis clean_title dan summary_id dalam bahasa Indonesia alami."
        : "Tulis clean_title dan summary_id mengikuti bahasa dominan transkrip (Indonesia atau Inggris alami, tanpa clickbait alay).";

  const lastWordEnd = words[words.length - 1].end;
  const mediaDur = videoPath && fs.existsSync(videoPath) ? getMediaDuration(videoPath) : 0;
  const effectiveEndLimit = mediaDur > 0 ? Math.min(lastWordEnd + 1, mediaDur) : lastWordEnd + 1;
  const effectiveStart = clamp(rangeStart || 0, 0, Math.max(0, effectiveEndLimit - 5));
  const effectiveEnd = clamp(rangeEnd ?? effectiveEndLimit, effectiveStart + 5, effectiveEndLimit);

  if (videoPath && mediaDur > 0 && mediaDur < effectiveStart + 2) {
    console.warn(`PERINGATAN: Durasi video (${mediaDur.toFixed(1)}s) lebih pendek dari awal range (${effectiveStart.toFixed(1)}s). Audit visual dilewati.`);
  }

  const model = await resolveGeminiModel(apiKey, preferredModel);
  console.log(`   Model seleksi aktif: ${model} | Profile: ${profileCfg.name} | Lang: ${lang}`);
  console.log(`   Rentang scan penuh: ${formatTime(effectiveStart)} - ${formatTime(effectiveEnd)} (${((effectiveEnd - effectiveStart) / 60).toFixed(1)} menit)`);

  // --- TAHAP 1: CHUNKED SCAN SELURUH VOD ---
  const chunks = buildChunks(effectiveStart, effectiveEnd, chunkSec);
  const stage1System = `Kamu adalah senior short-form editor & clipper lintas kreator (tidak terpaku satu streamer, game, atau bahasa tertentu).
Tugasmu menemukan satu babak utuh yang membuat PENONTON BARU (orang asing di FYP) langsung paham konflik, ikut tegang/ketawa, dan puas di penutup.

FOKUS PROFILE (${profileCfg.name.toUpperCase()}):
${profileCfg.stage1Focus}

WAJIB HINDARI:
${profileCfg.stage1Avoid}

ATURAN UMUM:
- Jeda caption 6-${profileCfg.maxGapSec} detik bisa normal (fokus main, membangun ketegangan, SFX, atau teriakan tanpa tertangkap auto-caption).
- ${langRule}`;

  const rawCandidates = [];
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const chWords = words.filter((w) => w.end >= ch.start && w.start <= ch.end);
    if (chWords.length < 15) continue;

    const transcriptBlock = formatTranscriptLines(words, ch.start, ch.end, 4);
    const maxPerChunk = chunks.length === 1 ? Math.max(4, clips * 2) : 2;
    const chPrompt = `Chunk ${i + 1}/${chunks.length}: ${ch.start.toFixed(1)}s - ${ch.end.toFixed(1)}s (${formatTime(ch.start)} - ${formatTime(ch.end)}).
Durasi target tiap klip: ${minSec}-${maxSec} detik.
Pilih maksimal ${maxPerChunk} momen PALING KUAT di chunk ini (kembalikan [] jika seluruh chunk murni intro/outro/sponsor/lobi/baca donasi).

Format JSON wajib:
{
  "candidates": [
    {
      "start_sec": number,
      "end_sec": number,
      "archetype": "conflict_payoff" | "comedy_banter" | "hype_clutch" | "horror_scare" | "twist_fail" | "hot_take" | "story_punchline",
      "detected_genre": "gaming" | "horror" | "competitive" | "talk" | "react",
      "stage1_score": number,
      "reason": "1 kalimat jelas: konflik -> eskalasi -> payoff",
      "clean_title": "maks 7 kata santai & relevan (no clickbait/emoji), atau kosong"
    }
  ]
}

Transkrip (detik ABSOLUT VOD):
${transcriptBlock}`;

    try {
      const res = await callGeminiJson({
        apiKey,
        model,
        systemInstruction: stage1System,
        parts: [{ text: chPrompt }]
      });
      const found = Array.isArray(res.parsed?.candidates) ? res.parsed.candidates : [];
      console.log(`   [Chunk ${i + 1}/${chunks.length}] ${formatTime(ch.start)}-${formatTime(ch.end)} -> ${found.length} kandidat`);
      for (const c of found) {
        const s = clamp(Number(c.start_sec), effectiveStart, effectiveEnd - 6);
        const e = clamp(Number(c.end_sec), s + 6, Math.min(effectiveEnd, s + maxSec + 4));
        if (!Number.isFinite(s) || !Number.isFinite(e) || e - s < 8) continue;
        rawCandidates.push({
          start_sec: s,
          end_sec: e,
          archetype: c.archetype || "conflict_payoff",
          detected_genre: c.detected_genre || profileCfg.name,
          stage1_score: clamp(Number(c.stage1_score) || 5, 0, 10),
          reason: String(c.reason || ""),
          clean_title: sanitizeHookTitle(c.clean_title)
        });
      }
    } catch (err) {
      console.warn(`   [Chunk ${i + 1}/${chunks.length}] gagal: ${err.message}`);
    }
    if (i < chunks.length - 1) await sleep(350);
  }

  const deduped = dedupeCandidates(rawCandidates);
  const auditLimit = maxAudit > 0 ? maxAudit : Math.max(12, clips * 3);
  const auditQueue = deduped.slice(0, auditLimit);
  console.log(`   Total kandidat unik: ${deduped.length} | Masuk audit Tahap 2: ${auditQueue.length}`);

  // --- TAHAP 2: AUDIT KONTEKSTUAL (+ VISUAL JIKA --video ADA) ---
  const accepted = [];
  const rejected = [];

  for (let i = 0; i < auditQueue.length; i++) {
    const cand = auditQueue[i];
    const lex = analyzeLexicalQuality(words, cand.start_sec, cand.end_sec);
    const frameParts =
      videoPath && fs.existsSync(videoPath)
        ? extractSampleFrames(videoPath, cand.start_sec, cand.end_sec, mediaDur, 5)
        : [];
    const hasVisual = frameParts.length > 0;

    const visualRule = hasVisual
      ? profileCfg.isTalk
        ? "FRAME VISUAL DILAMPIRKAN: hanya tandai is_filler_or_menu_only=true jika sebagian besar frame adalah layar sponsor/loading/BRB/AFK kosong."
        : "FRAME VISUAL DILAMPIRKAN: jika sebagian besar frame hanya layar rewards, Round Over, Has won, XP, menu/lobi, atau layar AFK/BRB -> WAJIB set is_filler_or_menu_only=true."
      : "TIDAK ADA frame visual yang dilampirkan! DILARANG menebak visual atau menandai is_filler_or_menu_only=true KECUALI transkripnya JELAS-JELAS sedang sponsor/outro/baca donasi/lobi rewards/spam ucapan tanpa konflik.";

    const stage2System = `Kamu adalah kurator akhir short-form lintas kreator (standar viral Shorts/TikTok, bersih & tidak clickbait alay).
${visualRule}

PANDUAN PROFILE (${profileCfg.name.toUpperCase()}):
${profileCfg.stage2Guide}

ATURAN SKOR JUJUR:
- Skor 8.0-9.5: ada konflik/premis kuat sejak awal, eskalasi jelas, dan payoff/ending memuaskan (bukan terpotong gantung).
- Skor rendah (<5.0): basa-basi, baca donasi/promo, repetisi kosong tanpa konflik, atau topik menggantung.
- refined_end_sec: berhenti rapi 0.4-0.8 detik setelah puncak reaksi/punchline terakhir (tanpa buntut topik baru).
- clean_title: tenang, jujur sesuai isi klip, maks 7 kata, NO ALL-CAPS spam, NO kata norak, NO emoji.
- ${langRule}`;

    const auditPrompt = `Audit kandidat #${i + 1}: ${cand.start_sec.toFixed(1)}s - ${cand.end_sec.toFixed(1)}s (${formatTime(cand.start_sec)} - ${formatTime(cand.end_sec)}), durasi ${(cand.end_sec - cand.start_sec).toFixed(1)}s.
Profile: ${profileCfg.name} | Perkiraan genre Tahap 1: ${cand.detected_genre}.
Visual frame terlampir: ${hasVisual ? "YA (5 frame)" : "TIDAK (audit murni transkrip)"}.

Metrik lokal (bilingual ID-EN):
- kata: ${lex.wordCount} (~${lex.wordsPerMin} kata/menit)
- variasi kata: ${lex.lexicalDiversity}
- sinyal kata tegang/reaksi: ${lex.panicHits}x
- kata non-tegang terbanyak: "${lex.topSpamWord}" (${lex.topSpamWordCount}x)
- hard filler (donasi/promo/outro/menu): ${lex.hardHits}x | soft filler: ${lex.softHits}x [${lex.spamExamples.join(", ") || "tidak ada"}]
- jeda antar caption terpanjang: ${lex.maxGapSec}s

Transkrip kandidat:
${lex.excerpt || "(tidak ada caption)"}

Kembalikan HANYA JSON:
{
  "is_filler_or_menu_only": boolean,
  "detected_genre": "gaming" | "horror" | "competitive" | "talk" | "react",
  "story_arc_score": 0-10,
  "emotion_intensity_score": 0-10,
  "comedy_or_relatability_score": 0-10,
  "clean_pacing_score": 0-10,
  "refined_start_sec": number,
  "refined_end_sec": number,
  "clean_title": string,
  "worth_posting": boolean,
  "reject_reason": string,
  "summary_id": string
}`;

    try {
      const auditRes = await callGeminiJson({
        apiKey,
        model,
        systemInstruction: stage2System,
        parts: [{ text: auditPrompt }, ...frameParts]
      });

      const a = auditRes.parsed || {};
      const rStart = clamp(Number(a.refined_start_sec ?? cand.start_sec), effectiveStart, effectiveEnd - 6);
      const rEnd = clamp(Number(a.refined_end_sec ?? cand.end_sec), rStart + 6, Math.min(effectiveEnd, rStart + maxSec + 3));

      const storyScore = clamp(Number(a.story_arc_score ?? 0), 0, 10);
      const emotionScore = clamp(Number(a.emotion_intensity_score ?? 0), 0, 10);
      const comedyScore = clamp(Number(a.comedy_or_relatability_score ?? 0), 0, 10);
      const pacingScore = clamp(Number(a.clean_pacing_score ?? 0), 0, 10);

      let total = profileCfg.isTalk
        ? storyScore * 0.35 + emotionScore * 0.20 + comedyScore * 0.30 + pacingScore * 0.15
        : storyScore * 0.30 + emotionScore * 0.30 + comedyScore * 0.25 + pacingScore * 0.15;

      const penalties = [];
      if (lex.isPostMatchSpam) {
        total -= 2.8;
        penalties.push(`terdeteksi filler/spam (${lex.spamExamples.join("/") || lex.topSpamWord})`);
      }
      if (!profileCfg.isTalk && lex.maxGapSec > profileCfg.maxGapSec) {
        total -= 0.9;
        penalties.push(`jeda sangat panjang (${lex.maxGapSec}s > ${profileCfg.maxGapSec}s)`);
      }
      if (lex.wordsPerMin < profileCfg.minWpm) {
        total -= 0.9;
        penalties.push(`dialog tipis (${lex.wordsPerMin} kata/menit)`);
      }
      total = Number(clamp(total, 0, 10).toFixed(2));

      const isFiller = Boolean(a.is_filler_or_menu_only ?? a.is_lobby_or_menu_only);
      const reasons = [];
      if (isFiller) reasons.push("filler/menu/sponsor/outro");
      if (a.worth_posting === false) reasons.push(a.reject_reason || "dinilai kurang kuat");
      if (lex.isPostMatchSpam) reasons.push(...penalties);
      if (total < minScore) reasons.push(`skor ${total} < batas ${minScore}`);

      const entry = {
        start_sec: Number(rStart.toFixed(2)),
        end_sec: Number(rEnd.toFixed(2)),
        duration_sec: Number((rEnd - rStart).toFixed(2)),
        archetype: cand.archetype,
        detected_genre: String(a.detected_genre || cand.detected_genre || profileCfg.name),
        clean_title: sanitizeHookTitle(a.clean_title ?? cand.clean_title),
        summary_id: String(a.summary_id || cand.reason || ""),
        scores: {
          story_arc: storyScore,
          emotion: emotionScore,
          comedy_relate: comedyScore,
          pacing: pacingScore
        },
        lexical: {
          wordCount: lex.wordCount,
          wordsPerMin: lex.wordsPerMin,
          panicHits: lex.panicHits,
          postMatchHits: lex.postMatchHits,
          maxGapSec: lex.maxGapSec
        },
        excerpt: lex.excerpt.slice(0, 260),
        total_score: total,
        has_visual_audit: hasVisual,
        reject_reasons: reasons
      };

      if (reasons.length === 0) {
        accepted.push(entry);
      } else {
        rejected.push(entry);
      }
    } catch (err) {
      console.warn(`   [Audit #${i + 1}] gagal: ${err.message}`);
    }
    if (i < auditQueue.length - 1) await sleep(300);
  }

  accepted.sort((a, b) => b.total_score - a.total_score);
  rejected.sort((a, b) => b.total_score - a.total_score);

  return {
    model,
    profile: profileCfg.name,
    selected: accepted.slice(0, clips),
    rejected,
    all_ranked: [...accepted, ...rejected].sort((a, b) => b.total_score - a.total_score)
  };
}

export function buildCleanAssSubtitles(
  words,
  clipStartSec,
  clipEndSec,
  {
    playResX = 1080,
    playResY = 1920,
    layout = "split",
    subY = null,
    fontName = "Segoe UI",
    fontSize = 50,
    maxWordsPerCue = 4
  } = {}
) {
  const targetY = subY ?? (DEFAULT_SUB_Y[layout] ?? 860);
  const sliced = words
    .filter((w) => w.end > clipStartSec && w.start < clipEndSec)
    .map((w) => ({
      text: String(w.text || "").replace(/\s+/g, " ").trim(),
      start: Math.max(0, w.start - clipStartSec),
      end: Math.min(clipEndSec - clipStartSec, w.end - clipStartSec)
    }))
    .filter((w) => w.text && w.end > w.start);

  const cues = [];
  let bucket = [];
  for (let i = 0; i < sliced.length; i++) {
    const w = sliced[i];
    const prev = bucket[bucket.length - 1];
    const pauseTooLong = prev && w.start - prev.end > 0.5;
    const punctBreak = prev && /[.!?]$/.test(prev.text);
    if (bucket.length > 0 && (bucket.length >= maxWordsPerCue || pauseTooLong || punctBreak)) {
      cues.push(bucket);
      bucket = [];
    }
    bucket.push(w);
  }
  if (bucket.length > 0) cues.push(bucket);

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Clean,${fontName},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00121212,&H80000000,-1,0,0,0,100,100,0,0,1,3.0,1.0,5,70,70,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const nextCue = cues[i + 1];
    const cueStart = cue[0].start;
    const naturalEnd = cue[cue.length - 1].end + 0.22;
    const maxAllowedEnd = nextCue ? Math.max(cueStart + 0.15, nextCue[0].start - 0.04) : clipEndSec - clipStartSec;
    const cueEnd = Math.min(naturalEnd, maxAllowedEnd, cueStart + 2.4);
    const text = cue
      .map((w) => w.text)
      .join(" ")
      .replace(/\{|\}/g, "")
      .replace(/\\N/g, " ");
    lines.push(
      `Dialogue: 0,${formatAssTime(cueStart)},${formatAssTime(cueEnd)},Clean,,0,0,0,,{\\an5\\pos(${Math.round(playResX / 2)},${targetY})}${text}`
    );
  }

  return `${header}\n${lines.join("\n")}\n`;
}

export function writeCleanSubtitleFile(outPath, words, clipStartSec, clipEndSec, options = {}) {
  const ass = buildCleanAssSubtitles(words, clipStartSec, clipEndSec, options);
  fs.writeFileSync(outPath, ass, "utf8");
  return outPath;
}

function parseCliArgs(argv) {
  const opts = {
    video: null,
    caption: null,
    range: null,
    clips: 5,
    min: 20,
    max: 55,
    minScore: 6.2,
    chunkSec: 360,
    maxAudit: 0,
    showTop: 5,
    profile: "auto",
    lang: "auto",
    layout: "split",
    allowTalk: false,
    subY: null,
    outAss: null,
    outJson: null,
    model: ""
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--video") opts.video = next();
    else if (arg === "--caption") opts.caption = next();
    else if (arg === "--range") opts.range = next();
    else if (arg === "--clips") opts.clips = Math.max(1, Number(next()) || 5);
    else if (arg === "--min") opts.min = Math.max(6, Number(next()) || 20);
    else if (arg === "--max") opts.max = Math.max(opts.min, Number(next()) || 55);
    else if (arg === "--min-score") opts.minScore = Number(next()) || 6.2;
    else if (arg === "--chunk-sec") opts.chunkSec = Number(next()) || 360;
    else if (arg === "--max-audit") opts.maxAudit = Number(next()) || 0;
    else if (arg === "--show-top") opts.showTop = Math.max(1, Number(next()) || 5);
    else if (arg === "--profile") opts.profile = String(next() || "auto").toLowerCase();
    else if (arg === "--lang") opts.lang = String(next() || "auto").toLowerCase();
    else if (arg === "--layout") opts.layout = String(next() || "split").toLowerCase();
    else if (arg === "--sub-y") opts.subY = Number(next());
    else if (arg === "--out-ass") opts.outAss = next();
    else if (arg === "--out-json") opts.outJson = next();
    else if (arg === "--model") opts.model = next();
    else if (arg === "--allow-talk") opts.allowTalk = true;
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("ERROR: GEMINI_API_KEY kosong. Jalankan: node --env-file=.env scripts/moment_selector.mjs ...");
    process.exit(1);
  }
  if (!opts.caption || !fs.existsSync(opts.caption)) {
    console.error("ERROR: --caption <path-ke-vod.id.json3-atau-srt> wajib ada dan file harus tersedia.");
    process.exit(1);
  }

  const words = loadWordsFromCaption(opts.caption);
  const range = parseRange(opts.range);
  console.log(`Membaca ${words.length} kata dari ${opts.caption}`);
  if (opts.video) console.log(`Audit visual 5-frame AKTIF dari: ${opts.video}`);

  const result = await selectBestMoments({
    apiKey,
    words,
    videoPath: opts.video,
    rangeStart: range?.start ?? 0,
    rangeEnd: range?.end ?? null,
    clips: opts.clips,
    minSec: opts.min,
    maxSec: opts.max,
    minScore: opts.minScore,
    chunkSec: opts.chunkSec,
    maxAudit: opts.maxAudit,
    profile: opts.profile,
    lang: opts.lang,
    allowTalk: opts.allowTalk,
    preferredModel: opts.model
  });

  console.log("\n=== HASIL LOLOS (LAYAK TAYANG) ===");
  if (result.selected.length === 0) {
    console.log("Belum ada yang melewati --min-score. Cek ranking teratas di bawah:");
  } else {
    result.selected.forEach((m, idx) => {
      console.log(
        `#${idx + 1} [${formatTime(m.start_sec)} - ${formatTime(m.end_sec)}] (${m.duration_sec}s) | skor=${m.total_score}/10 | ${m.detected_genre}/${m.archetype}`
      );
      console.log(`    Judul: ${m.clean_title || "(kosong)"}`);
      console.log(`    Alasan: ${m.summary_id}`);
      console.log(
        `    Skor: story=${m.scores.story_arc} emotion=${m.scores.emotion} comedy=${m.scores.comedy_relate} pacing=${m.scores.pacing} | tegang=${m.lexical.panicHits}x gap=${m.lexical.maxGapSec}s`
      );
      console.log(`    Dialog: "${m.excerpt}${m.excerpt.length >= 260 ? "..." : ""}"`);
    });
    if (opts.outAss) {
      const best = result.selected[0];
      writeCleanSubtitleFile(opts.outAss, words, best.start_sec, best.end_sec, {
        layout: opts.layout,
        subY: Number.isFinite(opts.subY) ? opts.subY : null
      });
      console.log(`\nSubtitle ASS bersih ditulis ke: ${opts.outAss}`);
    }
  }

  console.log(`\n=== TOP ${opts.showTop} RANKING KESELURUHAN ===`);
  result.all_ranked.slice(0, opts.showTop).forEach((m, idx) => {
    const tag = m.reject_reasons.length === 0 ? "[LOLOS]" : `[CEK: ${m.reject_reasons.join("; ")}]`;
    console.log(
      `${idx + 1}. [${formatTime(m.start_sec)} - ${formatTime(m.end_sec)}] (${m.duration_sec}s) skor=${m.total_score} (${m.detected_genre}) ${tag}`
    );
    console.log(`   "${m.excerpt.slice(0, 180)}${m.excerpt.length > 180 ? "..." : ""}"`);
  });

  if (opts.outJson) {
    fs.writeFileSync(opts.outJson, JSON.stringify(result, null, 2), "utf8");
    console.log(`\nLaporan JSON ditulis ke: ${opts.outJson}`);
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isDirectRun) {
  runCli().catch((err) => {
    console.error("moment_selector gagal:", err.message);
    process.exit(1);
  });
}
