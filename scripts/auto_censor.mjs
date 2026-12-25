import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const MAX_UPLOAD_BYTES = 24 * 1024 * 1024; // Buffer aman di bawah limit 25 MB
const MAX_WORD_DURATION_SEC = 0.85;
const HALLUCINATION_RE =
  /^(terima kasih telah menonton|thank you for watching|subtitles? by|jangan lupa subscribe|like,? comment,? and subscribe)\.?$/i;
const TYPO_FIXES = [
  [/\bjumscare\b/gi, "jumpscare"],
  [/\bjums\s+kare\s+para\b/gi, "jumpscare parah"],
  [/\bjums\s+kare\b/gi, "jumpscare"],
  [/\bhorror\s+bule\b/gi, "horor bule"],
  [/\borang\s+apa\s+ini\b/gi, "ruang apa ini"],
  [/\bmakanan\s+na\s+tumpai-tumpai\b/gi, "makanannya tumpe-tumpe"],
];

// Kamus kata toxic berdasarkan level sensitivitas
const WORDS_LOW = [
  "kontol", "memek", "pepek", "ngentot", "entot", "puki", "pukimak",
  "jancok", "jancuk", "dancok", "jembut", "lonte", "pelacur", "jablay",
  "bajingan", "fuck", "fucking", "motherfucker", "bitch", "cunt", "dick", "pussy",
];

const WORDS_MEDIUM = [
  ...WORDS_LOW,
  "anjing", "anjeng", "anjir", "asu", "bangsat", "bangke", "bangkek",
  "goblok", "tolol", "idiot", "kampret", "keparat", "brengsek", "monyet",
  "tai", "taik", "tae", "shit", "bullshit", "asshole", "wtf", "bastard",
];

const WORDS_HIGH = [
  ...WORDS_MEDIUM,
  "anjay", "anj", "babi", "sialan", "pantek", "kimak", "setan", "iblis",
  "gila", "bejad", "bodoh", "bego", "dongo", "damn", "crap", "hell",
];

// Kata yang aman untuk pencocokan akhiran (-nya, -lah, -mu, -ku)
const SUFFIXABLE_WORDS = new Set([
  "anjing", "anjeng", "anjir", "bangsat", "bangke", "goblok", "tolol",
  "kontol", "memek", "pepek", "jancok", "jancuk", "bajingan", "kampret",
  "keparat", "brengsek", "monyet", "babi", "sialan", "pantek", "kimak",
]);

const SUFFIX_RE = /(nya|lah|mu|ku)$/;

function printHelp() {
  console.log(`
Penggunaan:
  node --env-file=.env scripts/auto_censor.mjs <input.mp4> [opsi]

Opsi:
  --out <file.mp4>       Lokasi output (default: <nama>_final.mp4)
  --mode <tipe>          softbeep | beep | mute (default: softbeep)
  --beep-vol <val>       Volume sensor FFmpeg (default: -21dB untuk softbeep, -14dB untuk beep)
  --beep-file <sfx.wav>  Gunakan file audio pip kustom (loop otomatis)
  --level <lv>           low | medium | high (default: medium)
  --extra-words <a,b>    Tambah kata sensor ekstra (pisah koma)
  --no-censor            Matikan sensor audio & teks (hanya subtitle)
  --no-sub               Jangan burn subtitle ke video (tetap buat .srt & sensor audio)
  --no-srt               Jangan simpan file .srt
  --sub-pos <pos>        lower | split | bottom (default: lower)
  --words <n>            Maksimal kata per grup subtitle (default: 3)
  --font <nama>          Nama font ASS (default: Arial Black)
  --no-upper             Jangan ubah subtitle jadi huruf kapital semua
  --hook <teks>          Teks hook/POV overlay di video
  --hook-sec <detik>     Durasi tampil hook (default: 2 detik)
  --model <id>           Model Groq Whisper (default: whisper-large-v3)
  --lang <kode>          Bahasa audio (default: id)
  --dry-run              Cek hasil transkrip & deteksi toxic tanpa render video
  --keep-temp            Jangan hapus folder temp (.ass & audio) untuk debug
`);
}

function parseArgs(argv) {
  const opts = {
    input: "",
    out: "",
    mode: "softbeep",
    beepVol: "",
    beepFile: "",
    level: "medium",
    extraWords: [],
    noCensor: false,
    noSub: false,
    noSrt: false,
    subPos: "lower",
    wordsPerLine: 3,
    font: "Arial Black",
    upper: true,
    hook: "",
    hookSec: 2,
    model: "whisper-large-v3",
    lang: "id",
    dryRun: false,
    keepTemp: false,
    help: false,
  };

  const takeValue = (args, i, inlineVal) => {
    if (inlineVal !== undefined) return { val: inlineVal, skip: 0 };
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Argumen "${args[i]}" membutuhkan nilai.`);
    }
    return { val: next, skip: 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (raw === "-h" || raw === "--help") {
      opts.help = true;
      return opts;
    }
    if (!raw.startsWith("--")) {
      if (!opts.input) opts.input = raw;
      continue;
    }

    const eqIdx = raw.indexOf("=");
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inlineVal = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;

    switch (flag) {
      case "--out": {
        const r = takeValue(argv, i, inlineVal);
        opts.out = r.val;
        i += r.skip;
        break;
      }
      case "--mode": {
        const r = takeValue(argv, i, inlineVal);
        if (!["softbeep", "beep", "mute"].includes(r.val)) {
          throw new Error(`--mode tidak valid: ${r.val} (pilih: softbeep, beep, mute)`);
        }
        opts.mode = r.val;
        i += r.skip;
        break;
      }
      case "--beep-vol": {
        const r = takeValue(argv, i, inlineVal);
        opts.beepVol = r.val.trim();
        i += r.skip;
        break;
      }
      case "--beep-file": {
        const r = takeValue(argv, i, inlineVal);
        opts.beepFile = r.val;
        i += r.skip;
        break;
      }
      case "--level": {
        const r = takeValue(argv, i, inlineVal);
        if (!["low", "medium", "high"].includes(r.val)) {
          throw new Error(`--level tidak valid: ${r.val} (pilih: low, medium, high)`);
        }
        opts.level = r.val;
        i += r.skip;
        break;
      }
      case "--extra-words": {
        const r = takeValue(argv, i, inlineVal);
        opts.extraWords = r.val.split(",").map((s) => s.trim()).filter(Boolean);
        i += r.skip;
        break;
      }
      case "--sub-pos": {
        const r = takeValue(argv, i, inlineVal);
        if (!["lower", "split", "bottom"].includes(r.val)) {
          throw new Error(`--sub-pos tidak valid: ${r.val} (pilih: lower, split, bottom)`);
        }
        opts.subPos = r.val;
        i += r.skip;
        break;
      }
      case "--words": {
        const r = takeValue(argv, i, inlineVal);
        opts.wordsPerLine = Math.max(1, Math.min(8, parseInt(r.val, 10) || 3));
        i += r.skip;
        break;
      }
      case "--font": {
        const r = takeValue(argv, i, inlineVal);
        opts.font = r.val;
        i += r.skip;
        break;
      }
      case "--hook": {
        const r = takeValue(argv, i, inlineVal);
        opts.hook = r.val.trim();
        i += r.skip;
        break;
      }
      case "--hook-sec": {
        const r = takeValue(argv, i, inlineVal);
        opts.hookSec = Math.max(0, Number(r.val) || 0);
        i += r.skip;
        break;
      }
      case "--model": {
        const r = takeValue(argv, i, inlineVal);
        opts.model = r.val;
        i += r.skip;
        break;
      }
      case "--lang": {
        const r = takeValue(argv, i, inlineVal);
        opts.lang = r.val;
        i += r.skip;
        break;
      }
      case "--no-censor": opts.noCensor = true; break;
      case "--no-sub": opts.noSub = true; break;
      case "--no-srt": opts.noSrt = true; break;
      case "--no-upper": opts.upper = false; break;
      case "--dry-run": opts.dryRun = true; break;
      case "--keep-temp": opts.keepTemp = true; break;
      default:
        throw new Error(`Flag tidak dikenal: ${flag} (jalankan dengan --help)`);
    }
  }

  if (!opts.beepVol) {
    opts.beepVol = opts.mode === "beep" ? "-14dB" : "-21dB";
  }
  return opts;
}

function runCmd(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    shell: false,
    maxBuffer: 20 * 1024 * 1024,
    ...options,
  });
  if (res.error) throw new Error(`Gagal menjalankan ${cmd}: ${res.error.message}`);
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || "").trim().slice(-1500);
    throw new Error(`${cmd} exit code ${res.status}:\n${detail}`);
  }
  return res;
}

function probeMedia(inputAbs) {
  const res = runCmd("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=codec_type,width,height,sample_rate,channels",
    "-show_entries", "format=duration",
    "-of", "json",
    inputAbs,
  ]);
  const info = JSON.parse(res.stdout || "{}");
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const channels = audio ? Number(audio.channels) || 2 : 2;
  return {
    width: video ? Number(video.width) || 1080 : 1080,
    height: video ? Number(video.height) || 1920 : 1920,
    duration: Number(info.format?.duration) || 0,
    hasAudio: Boolean(audio),
    sampleRate: audio ? Number(audio.sample_rate) || 48000 : 48000,
    channels,
    channelLayout: channels === 1 ? "mono" : "stereo",
  };
}

function extractAudio(inputAbs, tempDir) {
  const wavPath = path.join(tempDir, "tmp_stt.wav");
  runCmd("ffmpeg", [
    "-y",
    "-i", inputAbs,
    "-vn",
    "-ac", "1",
    "-ar", "16000",
    "-af", "highpass=f=120,lowpass=f=7500,dynaudnorm=f=150:g=11",
    "-c:a", "pcm_s16le",
    wavPath,
  ]);

  if (fs.statSync(wavPath).size <= MAX_UPLOAD_BYTES) return wavPath;

  console.warn(
    `⚠️  WAV ${(fs.statSync(wavPath).size / 1024 / 1024).toFixed(1)} MB melebihi batas aman Groq 24 MB; beralih ke MP3 mono 64 kbps.`
  );
  const mp3Path = path.join(tempDir, "audio.mp3");
  runCmd("ffmpeg", [
    "-y",
    "-i", wavPath,
    "-vn",
    "-ac", "1",
    "-ar", "16000",
    "-c:a", "libmp3lame",
    "-b:a", "64k",
    mp3Path,
  ]);
  fs.rmSync(wavPath, { force: true });
  return mp3Path;
}

async function transcribeWithGroq(audioPath, opts) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY belum diset. Jalankan dengan: node --env-file=.env scripts/auto_censor.mjs ...");
  }

  const stat = fs.statSync(audioPath);
  if (stat.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `Ukuran audio ${(stat.size / 1024 / 1024).toFixed(1)} MB melebihi batas aman Groq 24 MB. Potong klip lebih pendek dulu.`
    );
  }

  const fileBuf = fs.readFileSync(audioPath);
  const form = new FormData();
  const isFlac = path.extname(audioPath).toLowerCase() === ".flac";
  const audioMimeType = isFlac
    ? "audio/flac"
    : path.extname(audioPath).toLowerCase() === ".wav"
      ? "audio/wav"
      : "audio/mpeg";
  form.append("file", new Blob([fileBuf], { type: audioMimeType }), path.basename(audioPath));
  form.append("model", opts.model);
  form.append("temperature", "0");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
  form.append("timestamp_granularities[]", "segment");
  if (opts.lang) form.append("language", opts.lang);

  const res = await fetch(GROQ_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq API error (${res.status}): ${errText}`);
  }
  const data = await res.json();
  data.segments = cleanTranscriptSegments(data.segments);
  return data;
}

function cleanTranscriptSegments(segments) {
  const candidates = (Array.isArray(segments) ? segments : [])
    .map((segment) => ({
      ...segment,
      start: Number(segment.start),
      end: Number(segment.end),
      text: fixTypos(String(segment.text || "").trim()),
    }))
    .filter((segment) => {
      const duration = segment.end - segment.start;
      const noSpeechProb = Number(segment.no_speech_prob);
      const avgLogprob = Number(segment.avg_logprob);
      if (
        !segment.text ||
        HALLUCINATION_RE.test(segment.text) ||
        !Number.isFinite(segment.start) ||
        !Number.isFinite(segment.end) ||
        duration <= 0
      ) {
        return false;
      }
      if (Number.isFinite(noSpeechProb) && noSpeechProb >= 0.6 && duration < 4) return false;
      if (Number.isFinite(avgLogprob) && avgLogprob < -1.0 && segment.text.length < 25) return false;
      return true;
    })
    .sort((a, b) => a.start - b.start);

  const events = [];
  for (const segment of candidates) {
    const previous = events[events.length - 1];
    if (previous) {
      if (
        previous.text.toUpperCase() === segment.text.toUpperCase() &&
        segment.start - previous.end < 0.8
      ) {
        previous.end = Math.max(previous.end, segment.end);
        continue;
      }
      if (segment.start < previous.end) {
        const shortenedEnd = segment.start - 0.02;
        if (shortenedEnd >= previous.start + 0.05) {
          previous.end = shortenedEnd;
        } else {
          segment.start = previous.end;
        }
      }
    }
    if (segment.end - segment.start >= 0.05) events.push(segment);
  }
  return events;
}

function fixTypos(text) {
  let out = String(text || "");
  for (const [pattern, replacement] of TYPO_FIXES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function clampAndDedupeWords(rawWords, minStart, maxEnd) {
  const sorted = (Array.isArray(rawWords) ? rawWords : [])
    .map((word) => {
      const text = fixTypos(String(word.word || "").trim());
      let start = Math.max(minStart, Number(word.start));
      const end = Math.min(maxEnd, Number(word.end));
      if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
      if (end - start > MAX_WORD_DURATION_SEC) start = Math.max(minStart, end - 0.5);
      return { word: text, start, end };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const events = [];
  for (const word of sorted) {
    const previous = events[events.length - 1];
    if (previous) {
      if (
        previous.word.toLowerCase() === word.word.toLowerCase() &&
        word.start - previous.start < 0.5
      ) {
        continue;
      }
      if (word.start < previous.end) {
        const cut = word.start - 0.02;
        if (cut >= previous.start + 0.04) previous.end = cut;
        else word.start = previous.end;
      }
    }
    if (word.end - word.start >= 0.04) events.push(word);
  }
  return events;
}

function normalizeTranscriptWords(words, segments) {
  const candidates = (Array.isArray(words) ? words : [])
    .map((word) => {
      const text = String(word.word || "").trim();
      const start = Number(word.start);
      const end = Number(word.end);
      if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
      const midpoint = (start + end) / 2;
      const segment = segments.find((item) => midpoint >= item.start && midpoint <= item.end);
      if (segments.length > 0 && !segment) return null;
      return {
        word: text,
        start: segment ? Math.max(segment.start, start) : Math.max(0, start),
        end: segment ? Math.min(segment.end, end) : end,
      };
    })
    .filter((word) => word && word.end - word.start >= 0.04);

  return clampAndDedupeWords(candidates, 0, Infinity);
}

function normalizeWords(data) {
  const segments = cleanTranscriptSegments(data.segments);
  if (Array.isArray(data.segments) && data.segments.length > 0 && segments.length === 0) {
    return [];
  }
  if (Array.isArray(data.words) && data.words.length > 0) {
    return normalizeTranscriptWords(data.words, segments);
  }

  if (segments.length > 0) {
    console.warn("⚠️  Word-level timestamp tidak tersedia, memakai estimasi dari segments.");
    const out = [];
    for (const seg of segments) {
      const tokens = String(seg.text || "").trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      const segStart = Math.max(0, Number(seg.start) || 0);
      const segEnd = Math.max(segStart + 0.1, Number(seg.end) || segStart + tokens.length * 0.3);
      const step = (segEnd - segStart) / tokens.length;
      tokens.forEach((tok, idx) => {
        out.push({ word: tok, start: segStart + idx * step, end: segStart + (idx + 1) * step });
      });
    }
    return normalizeTranscriptWords(out, segments);
  }

  return normalizeTranscriptWords(data.words, []);
}

function normalizeToken(raw) {
  const leet = raw
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/@/g, "a")
    .replace(/\$/g, "s");
  return leet.replace(/[^a-z0-9]/g, "");
}

function collapseRepeats(str) {
  return str.replace(/(.)\1+/g, "$1");
}

function buildDictionary(level, extraWords) {
  const base = level === "low" ? WORDS_LOW : level === "high" ? WORDS_HIGH : WORDS_MEDIUM;
  const dict = new Set();
  for (const w of [...base, ...extraWords]) {
    const n = normalizeToken(w);
    if (!n) continue;
    dict.add(n);
    dict.add(collapseRepeats(n));
  }
  return dict;
}

function isToxicWord(rawWord, dict) {
  const norm = normalizeToken(rawWord);
  if (!norm) return false;
  const collapsed = collapseRepeats(norm);

  if (dict.has(norm) || dict.has(collapsed)) return true;

  for (const candidate of [norm, collapsed]) {
    if (candidate.length >= 6 && SUFFIX_RE.test(candidate)) {
      const stem = candidate.replace(SUFFIX_RE, "");
      if (SUFFIXABLE_WORDS.has(stem) && dict.has(stem)) return true;
    }
  }
  return false;
}

function maskWordKeepPunct(rawWord) {
  const m = rawWord.match(/^([^a-zA-Z0-9]*)([a-zA-Z0-9]+)([^a-zA-Z0-9]*)$/);
  if (!m) return "*".repeat(Math.max(1, rawWord.length));
  const [, pre, core, post] = m;
  const maskedCore = core.length <= 2 ? "*".repeat(core.length) : core[0] + "*".repeat(core.length - 1);
  return `${pre}${maskedCore}${post}`;
}

function processWords(words, dict, duration, enabled) {
  const rawRanges = [];
  const cleanWords = words.map((item) => {
    const toxic = enabled && isToxicWord(item.word, dict);
    if (toxic) {
      const start = Math.max(0, item.start - 0.04);
      const end = duration > 0 ? Math.min(duration, item.end + 0.05) : item.end + 0.05;
      rawRanges.push({ start, end, word: item.word });
      return { ...item, display: maskWordKeepPunct(item.word), isToxic: true };
    }
    return { ...item, display: item.word, isToxic: false };
  });

  // Gabungkan rentang yang berdekatan (< 0.15s) agar beep tidak patah-patah
  rawRanges.sort((a, b) => a.start - b.start);
  const censorRanges = [];
  for (const r of rawRanges) {
    const prev = censorRanges[censorRanges.length - 1];
    if (prev && r.start <= prev.end + 0.15) {
      prev.end = Math.max(prev.end, r.end);
      prev.words.push(r.word);
    } else {
      censorRanges.push({ start: r.start, end: r.end, words: [r.word] });
    }
  }

  return { cleanWords, censorRanges };
}

function chunkWords(cleanWords, maxWords = 3) {
  const chunks = [];
  let cur = [];
  let curLen = 0;

  for (let i = 0; i < cleanWords.length; i++) {
    const w = cleanWords[i];
    const prev = cur[cur.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const prevEndsSentence = prev && /[.?!,]$/.test(prev.word);

    if (cur.length > 0 && (cur.length >= maxWords || gap > 0.45 || prevEndsSentence || curLen + w.display.length > 22)) {
      chunks.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(w);
    curLen += w.display.length + 1;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

function srtTime(sec) {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function assTime(sec) {
  const totalCs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(totalCs / 360000);
  const m = Math.floor((totalCs % 360000) / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(str) {
  return str.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
}

function buildSrt(cleanWords, opts) {
  const chunks = chunkWords(cleanWords, Math.max(opts.wordsPerLine, 4));
  return chunks
    .map((group, idx) => {
      const start = srtTime(group[0].start);
      const end = srtTime(group[group.length - 1].end);
      const line = group.map((w) => (opts.upper ? w.display.toUpperCase() : w.display)).join(" ");
      return `${idx + 1}\n${start} --> ${end}\n${line}\n`;
    })
    .join("\n");
}

function buildAss(cleanWords, media, opts) {
  const { width, height, duration } = media;
  const isVertical = height > width;
  const scaleRef = isVertical ? Math.min(width, height) : height;

  const subFontSize = Math.round(scaleRef * (isVertical ? 0.050 : 0.046));
  const subOutline = Math.max(3, Math.round(subFontSize * 0.09));
  const subShadow = 2;
  const marginSide = Math.round(width * (60 / 1080));
  const marginBottom =
    opts.subPos === "bottom"
      ? Math.round(height * 0.09)
      : Math.round(height * (isVertical ? 420 / 1920 : 0.11));

  const hookFontSize = Math.round(scaleRef * (isVertical ? 0.048 : 0.046));
  const hookPad = Math.max(10, Math.round(hookFontSize * 0.3));

  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // Warna ASS pakai format &HAABBGGRR& (kuning = &H0000FFFF&, merah = &H003838FF&, putih = &H00FFFFFF&)
    `Style: BayLogSub,${opts.font},${subFontSize},&H00FFFFFF&,&H0000E0FF&,&H00000000&,&H80000000&,-1,0,0,0,100,100,0,0,1,${subOutline},${subShadow},2,${marginSide},${marginSide},${marginBottom},1`,
    // Box gelap semi-transparan untuk hook POV
    `Style: Hook,${opts.font},${hookFontSize},&H00FFFFFF&,&H00FFFFFF&,&H40000000&,&H00000000&,-1,0,0,0,100,100,0,0,3,${hookPad},0,5,${marginSide},${marginSide},0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  // Tambahkan Hook banner jika diisi
  const hookText = String(opts.hook ?? "").trim();
  if (hookText.length > 0) {
    const hookEnd = Math.min(opts.hookSec || 2, duration || opts.hookSec || 2);
    const hookY =
      opts.subPos === "split"
        ? Math.round(height * 0.08)
        : isVertical
          ? Math.round(height * 0.35)
          : Math.round(height * 0.12);
    const text = escapeAssText(hookText);
    lines.push(
      `Dialogue: 2,0:00:00.00,${assTime(hookEnd)},Hook,,0,0,0,,{\\fad(0,400)\\an5\\pos(${Math.round(width / 2)},${hookY})}${text}`
    );
  }

  // Tambahkan Subtitle per kata dengan highlight aktif
  if (!opts.noSub && cleanWords.length > 0) {
    const chunks = chunkWords(cleanWords, opts.wordsPerLine);
    const splitPosTag =
      opts.subPos === "split"
        ? `{\\an5\\pos(${Math.round(width / 2)},${Math.round(height * (isVertical ? 0.35 : 0.5))})}`
        : "";

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const group = chunks[cIdx];
      const nextChunkStart = cIdx + 1 < chunks.length ? chunks[cIdx + 1][0].start : Infinity;
      const chunkHoldEnd = Math.min(group[group.length - 1].end + 0.15, nextChunkStart);

      for (let wIdx = 0; wIdx < group.length; wIdx++) {
        const w = group[wIdx];
        const evStart = w.start;
        const evEnd =
          wIdx + 1 < group.length
            ? Math.max(evStart + 0.04, Math.min(group[wIdx + 1].start, chunkHoldEnd))
            : Math.max(evStart + 0.08, chunkHoldEnd);

        const rendered = group
          .map((item, j) => {
            const label = escapeAssText(opts.upper ? item.display.toUpperCase() : item.display);
            if (item.isToxic) return `{\\c&H003838FF&}${label}`;
            if (j === wIdx) return `{\\c&H00E0FF&}${label}`;
            return `{\\c&H00FFFFFF&}${label}`;
          })
          .join(" ");

        lines.push(`Dialogue: 0,${assTime(evStart)},${assTime(evEnd)},BayLogSub,,0,0,0,,${splitPosTag}${rendered}`);
      }
    }
  }

  return lines.join("\n") + "\n";
}

function renderVideo(inputAbs, outputAbs, media, censorRanges, assFilename, hasVideoFilter, customBeepAbs, opts, tempDir) {
  const hasCensor = media.hasAudio && censorRanges.length > 0;

  // Jika tidak ada subtitle, tidak ada hook, dan tidak ada kata toxic -> salin langsung
  if (!hasVideoFilter && !hasCensor) {
    if (inputAbs !== outputAbs) fs.copyFileSync(inputAbs, outputAbs);
    return;
  }

  const args = ["-y", "-i", inputAbs];
  if (customBeepAbs && hasCensor && opts.mode !== "mute") {
    args.push("-stream_loop", "-1", "-i", customBeepAbs);
  }

  const filterParts = [];
  if (hasVideoFilter) {
    filterParts.push(`[0:v]ass=${assFilename}[vout]`);
  }

  if (hasCensor) {
    const expr = censorRanges
      .map((r) => `between(t,${r.start.toFixed(3)},${r.end.toFixed(3)})`)
      .join("+");

    if (opts.mode === "mute") {
      filterParts.push(`[0:a]volume=0:enable='${expr}'[aout]`);
    } else if (customBeepAbs) {
      filterParts.push(`[0:a]volume=0:enable='${expr}'[clean]`);
      filterParts.push(
        `[1:a]aformat=sample_rates=${media.sampleRate}:channel_layouts=${media.channelLayout},` +
          `volume=0:enable='not(${expr})',volume=${opts.beepVol}[beep]`
      );
      filterParts.push(
        `[clean][beep]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`
      );
    } else {
      const beepFreq = opts.mode === "beep" ? 1000 : 900;
      const sineDur = Math.max(1, Math.ceil(media.duration + 1));
      // Amplitudo bawaan filter sine FFmpeg = 1/8 (-18.06 dBFS); kalikan 8 agar 0 dBFS dulu sebelum --beep-vol
      filterParts.push(`[0:a]volume=0:enable='${expr}'[clean]`);
      filterParts.push(
        `sine=frequency=${beepFreq}:sample_rate=${media.sampleRate}:duration=${sineDur},` +
          `aformat=channel_layouts=${media.channelLayout},volume=8,volume=0:enable='not(${expr})',volume=${opts.beepVol}[beep]`
      );
      filterParts.push(
        `[clean][beep]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`
      );
    }
  }

  args.push("-filter_complex", filterParts.join(";"));

  if (hasVideoFilter) {
    args.push("-map", "[vout]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p");
  } else {
    args.push("-map", "0:v", "-c:v", "copy");
  }

  if (hasCensor) {
    args.push("-map", "[aout]", "-c:a", "aac", "-b:a", "192k");
  } else {
    args.push("-map", "0:a?", "-c:a", "copy");
  }

  args.push("-movflags", "+faststart", outputAbs);

  // Jalankan di cwd tempDir agar path subs.ass bebas bug colon/spasi Windows
  runCmd("ffmpeg", args, { cwd: tempDir });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.input) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  const inputAbs = path.resolve(opts.input);
  if (!fs.existsSync(inputAbs)) {
    throw new Error(`File input tidak ditemukan: ${inputAbs}`);
  }

  const parsedIn = path.parse(inputAbs);
  const outputAbs = opts.out
    ? path.resolve(opts.out)
    : path.join(parsedIn.dir, `${parsedIn.name}_final.mp4`);

  let customBeepAbs = "";
  if (opts.beepFile) {
    customBeepAbs = path.resolve(opts.beepFile);
    if (!fs.existsSync(customBeepAbs)) {
      throw new Error(`File beep kustom tidak ditemukan: ${customBeepAbs}`);
    }
  }

  const media = probeMedia(inputAbs);
  console.log(`Video: ${path.basename(inputAbs)} (${media.width}x${media.height}, ${media.duration.toFixed(1)}s)`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-censor-"));
  try {
    let words = [];
    if (media.hasAudio && (!opts.noSub || !opts.noCensor || !opts.noSrt)) {
      console.log("1. Mengekstrak audio...");
      const audioPath = extractAudio(inputAbs, tempDir);

      console.log(`2. Transkripsi via Groq (${opts.model})...`);
      const data = await transcribeWithGroq(audioPath, opts);
      words = normalizeWords(data);
      console.log(`   Total kata terdeteksi: ${words.length}`);
    } else if (!media.hasAudio) {
      console.warn("⚠️  Video tidak memiliki trek audio.");
    }

    const dict = buildDictionary(opts.level, opts.extraWords);
    const { cleanWords, censorRanges } = processWords(words, dict, media.duration, !opts.noCensor);

    console.log(
      `3. Deteksi sensor (${opts.level}): ${censorRanges.length} titik` +
        (censorRanges.length > 0 ? "" : " (bersih, tidak ada kata toxic)")
    );
    for (const r of censorRanges) {
      console.log(`   - ${r.start.toFixed(2)}s – ${r.end.toFixed(2)}s : ${r.words.join(", ")}`);
    }

    if (opts.dryRun) {
      console.log("\n--- Transkrip Masked (Dry Run) ---");
      console.log(cleanWords.map((w) => w.display).join(" "));
      return;
    }

    if (!opts.noSrt && cleanWords.length > 0) {
      const outParsed = path.parse(outputAbs);
      const srtPath = path.join(outParsed.dir, `${outParsed.name}.srt`);
      fs.writeFileSync(srtPath, buildSrt(cleanWords, opts), "utf8");
      console.log(`   SRT tersimpan: ${srtPath}`);
    }

    const hasVideoFilter = (!opts.noSub && cleanWords.length > 0) || Boolean(opts.hook);
    const assFilename = "subs.ass";
    if (hasVideoFilter) {
      fs.writeFileSync(path.join(tempDir, assFilename), buildAss(cleanWords, media, opts), "utf8");
    }

    console.log(
      `4. Rendering final (${opts.noSub ? "no-sub" : "auto-sub"} | ${censorRanges.length > 0 ? opts.mode : "audio-clean"})...`
    );
    fs.mkdirSync(path.dirname(outputAbs), { recursive: true });
    renderVideo(inputAbs, outputAbs, media, censorRanges, assFilename, hasVideoFilter, customBeepAbs, opts, tempDir);

    console.log(`✅ Selesai: ${outputAbs}`);
  } finally {
    if (opts.keepTemp) {
      console.log(`   Temp disimpan di: ${tempDir}`);
    } else {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(`❌ Gagal: ${err.message}`);
  process.exit(1);
});
