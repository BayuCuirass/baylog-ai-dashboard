#!/usr/bin/env node
/**
 * scripts/fbpro-clipper.mjs
 * Standalone 9:16 FB Pro clipper untuk channel BYUCLIP13 (v3 - energetic VO + full sync).
 *
 * Contoh pakai (default Gemini TTS "ngegas" + Whisper lokal jika ada):
 *   node --env-file=.env scripts/fbpro-clipper.mjs "D:\ai\tmp_bocil\howtofish_bocil_clean.mp4" --title "DENGERIN SARAN BOCIL|MALAH GOSONG" --opening-text "Gara-gara ikutin saran bocil, ikannya malah gosong!" --trim-end --keep-temp
 *
 * Contoh pakai Edge TTS booster (tanpa kuota Gemini TTS):
 *   node --env-file=.env scripts/fbpro-clipper.mjs "D:\video\mentah.mp4" --tts edge --voice id-ID-ArdiNeural --trim-end
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// ============================================================
// KONFIGURASI UTAMA
// ============================================================
const CONFIG = {
  // Model API Gemini
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  fallbackModels: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
  ttsModel: process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts",
  ttsFallbackModels: ["gemini-3.8-flash-lite-tts"],
  maxRetriesPerModel: 2,
  ttsVoice: process.env.GEMINI_TTS_VOICE || "Puck", // Prebuilt: Puck, Kore, Charon, Aoede, Zephyr
  ttsLanguage: process.env.GEMINI_TTS_LANGUAGE || "", // Kosongkan = deteksi otomatis
  ttsStyle:
    "energetic, punchy, expressive Indonesian gaming clip narrator, slightly amused and exasperated tone like roasting a friend, brisk pacing, NOT flat or robotic",
  edgeVoice: process.env.EDGE_TTS_VOICE || "id-ID-ArdiNeural",
  edgeRate: "+14%",
  edgePitch: "+4Hz",

  whisper: {
    model: "whisper-large-v3",
    localModel: process.env.WHISPER_MODEL || "small",
    language: "id",
    responseFormat: "verbose_json",
    timestampGranularities: ["word", "segment"],
    prompt: "",
    maxNoSpeechProb: 0.6,
    minAvgLogprob: -1.0,
    maxWordDurationSec: 0.85,
  },

  // Branding & layout 9:16 FB Pro (1080x1920)
  width: 1080,
  height: 1920,
  topHeight: 672,
  bottomHeight: 1248,
  seamY: 672,
  watermark: "BYUCLIP13",
  watermarkFontSize: 26,
  watermarkX: "w-tw-28",
  watermarkY: 24,
  watermarkColor: "white@0.58",
  layout: "split-9x16",
  facecam: "460:388:0:691", // Pojok kiri bawah 1920x1080 (x=0.00, y=0.64, w=0.24, h=0.36).
  fps: 30,

  // Timing opening / outro / ujung klip
  requireVo: true,
  freezeIntro: true,
  freezeOutro: true,
  ducking: true,
  tts: {
    primary: "gemini",
    fallback: "edge",
    failIfMissing: true,
  },
  openingTailPadSec: 0.15, // Jeda tipis setelah VO opening selesai
  openingMaxFreezeSec: 3.8, // Batas maksimal freeze frame opening
  liveTitleSec: 2.6, // Durasi banner judul jika mode live (tanpa freeze)
  hookPill: {
    boxColor: "0x000000@0.80",
    fontSize: 40,
    fontColor: "white",
    boxBorderW: 16,
    minDuration: 2.2,
    voTailPadSec: 0.25,
  },
  outroTailPadSec: 0.3,
  endTrimPadSec: 1.15, // Jeda aman setelah kalimat terakhir untuk --trim-end
  voVolume: 1.35,
  duckVolume: 0.18,

  // Subtitle ASS (1080x1920)
  enableSubtitles: true,
  subFont: "Arial",
  subFontSize: 46,
  subMarginVSplit: 480,
  subMarginVFull: 480,
  subChunkWords: 3, // Maksimal kata tampil bersamaan
  subMaxCharsPerLine: 20,
  // Format warna ASS: &HAABBGGRR
  subColorBase: "&H00FFFFFF&", // Putih
  subColorActive: "&H0018E6FF&",
  subOutlineWidth: 3.5,
  subShadow: 1.5,
  censorStyle: "first_letter_stars",

  // Sensor kata kasar (mute bersih + beep halus opsional)
  enableCensor: true,
  enableBeep: true,
  beepFreq: 800,
  beepVolume: 0.06,
  censorPadBefore: 0.0,
  censorPadAfter: 0.06,
  maxAutoCensorSec: 0.75,
  censorWords: [
    "anjing",
    "anjir",
    "anjay",
    "anj",
    "babi",
    "bangsat",
    "goblok",
    "goblog",
    "tolol",
    "kontol",
    "memek",
    "jembut",
    "pepek",
    "ngentot",
    "pantek",
    "jancok",
    "jancuk",
    "cok",
    "asu",
    "peler",
    "bego",
    "tai",
    "setan",
    "kampret",
  ],

  outputDir: path.resolve("output"),
  sampleFrames: 6,

  fontCandidates: [
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "C:\\Windows\\Fonts\\segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
  ],
};

const VALID_ANGLES = {
  siapa_yang_salah:
    "Fokus ke sebab-akibat nyata dari kejadian di klip: siapa yang memberi saran/aksi dan apa hasil nyatanya. Jangan menuduh atau membalikkan subjek.",
  breakdown_keputusan:
    "Fokus ke keputusan yang diambil pemain di klip dan akibat langsung yang benar-benar terjadi di layar.",
  sebelum_apes:
    "Fokus ke momen singkat tepat sebelum kejadian gagal/apes yang benar-benar terlihat di klip.",
};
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

// ============================================================
// PARSER ARGUMEN CLI
// ============================================================
function parseArgs(argv) {
  const args = {
    input: null,
    output: null,
    start: 0,
    duration: null,
    angle: "siapa_yang_salah",
    layout: CONFIG.layout === "split-9x16" ? "split" : CONFIG.layout,
    camCrop: CONFIG.facecam,
    wm: CONFIG.watermark,
    tts: CONFIG.tts.primary, // "gemini" | "edge" | "none"
    voice: null,
    subEngine: "auto", // "auto" | "whisper" | "gemini"
    whisperModel: CONFIG.whisper.localModel,
    openingMode: CONFIG.freezeIntro ? "freeze" : "live", // "auto" | "freeze" | "live"
    noVo: false,
    noSub: false,
    skipCensor: false,
    autoCensorToo: false,
    noBeep: false,
    trimEnd: false,
    keepTemp: false,
    fallbackEdge: CONFIG.tts.fallback === "edge",
    title: null,
    openingText: null,
    outroText: null,
    outroTitle: null,
    censor: null,
    help: false,
  };

  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      pos.push(token);
      continue;
    }

    const eqIdx = token.indexOf("=");
    const key = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
    const hasInlineVal = eqIdx >= 0;
    const nextVal = () => (hasInlineVal ? token.slice(eqIdx + 1) : argv[++i] ?? "");
    const nextOptionalStr = () => {
      if (hasInlineVal) return token.slice(eqIdx + 1);
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) return "";
      return argv[++i];
    };

    switch (key) {
      case "help":
        args.help = true;
        break;
      case "output":
      case "out":
        args.output = nextVal();
        break;
      case "start":
        args.start = Number(nextVal()) || 0;
        break;
      case "duration":
        args.duration = Number(nextVal());
        break;
      case "angle":
        args.angle = nextVal();
        break;
      case "layout":
        args.layout = nextVal().toLowerCase();
        if (args.layout === "split-9x16") args.layout = "split";
        break;
      case "cam-crop":
        args.camCrop = nextVal();
        break;
      case "wm":
        args.wm = nextOptionalStr();
        break;
      case "tts":
        args.tts = nextVal().toLowerCase();
        break;
      case "voice":
        args.voice = nextVal();
        break;
      case "sub-engine":
        args.subEngine = nextVal().toLowerCase();
        break;
      case "whisper-model":
        args.whisperModel = nextVal();
        break;
      case "opening-mode":
        args.openingMode = nextVal().toLowerCase();
        break;
      case "no-vo":
        args.noVo = true;
        break;
      case "no-sub":
        args.noSub = true;
        break;
      case "skip-censor":
        args.skipCensor = true;
        break;
      case "auto-censor-too":
        args.autoCensorToo = true;
        break;
      case "no-beep":
        args.noBeep = true;
        break;
      case "trim-end":
        args.trimEnd = true;
        break;
      case "keep-temp":
        args.keepTemp = true;
        break;
      case "no-fallback-edge":
        args.fallbackEdge = false;
        break;
      case "title":
        args.title = nextOptionalStr();
        break;
      case "opening-text":
        args.openingText = nextOptionalStr();
        break;
      case "outro-text":
        args.outroText = nextOptionalStr();
        break;
      case "no-outro":
        args.outroText = "";
        args.outroTitle = "";
        break;
      case "outro-title":
        args.outroTitle = nextOptionalStr();
        break;
      case "censor":
        args.censor = nextOptionalStr();
        break;
      default:
        throw new Error(`Flag tidak dikenal: --${key}`);
    }
  }

  if (pos.length > 0) args.input = pos[0];
  return args;
}

function printUsage() {
  console.log(`
Pemakaian:
  node --env-file=.env scripts/fbpro-clipper.mjs <input.mp4> [opsi]

Opsi utama:
  --start <detik>           Mulai potong (default: 0)
  --duration <detik>        Durasi potong (default: sampai akhir video)
  --angle <nama>            siapa_yang_salah | breakdown_keputusan | sebelum_apes
  --layout <mode>           split-9x16 | split | full (default: split-9x16)
  --cam-crop <w:h:x:y>      Override crop facecam (default: 460:388:0:691)
  --wm <teks>               Watermark pojok kanan atas (default: BYUCLIP13)
  --tts <engine>            gemini | edge | none (default: gemini)
  --voice <nama>            Nama voice Gemini atau Edge TTS
  --sub-engine <engine>     auto | whisper | gemini (default: auto)
  --whisper-model <nama>    Model faster-whisper lokal fallback (default: small)
  --opening-mode <mode>     auto | freeze | live (default: freeze)
  --title "BARIS 1|BARIS 2" Override judul opening
  --opening-text "..."      Override teks VO opening
  --outro-text "..."        Override teks VO outro
  --no-outro                Ditolak preset FB Pro karena VO outro wajib
  --outro-title "..."       Override teks layar outro
  --censor "a-b,c-d"        Range sensor manual (otomatis matikan auto-censor AI)
  --auto-censor-too         Tetap gabungkan auto-censor walau --censor diisi
  --skip-censor             Matikan sensor otomatis
  --no-beep                 Mute bersih tanpa bunyi beep
  --trim-end                Potong detik diam di akhir setelah kalimat terakhir
  --no-vo                   Tanpa VO sama sekali
  --no-sub                  Tanpa subtitle ASS
  --no-fallback-edge        Jangan fallback ke edge-tts jika Gemini TTS gagal
  --keep-temp               Simpan folder kerja sementara
  --output <path.mp4>       Path file hasil
`);
}

// ============================================================
// HELPER SHELL, FFPROBE & FFMPEG
// ============================================================
function runCmd(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 50 * 1024 * 1024,
    ...opts,
  });
}

function probeDuration(filePath) {
  try {
    const out = runCmd("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]).trim();
    const val = Number(out);
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function hasAudioStream(filePath) {
  try {
    const out = runCmd("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=codec_type",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]).trim();
    return out === "audio";
  } catch {
    return false;
  }
}

function getFfmpegFilterScriptFlag() {
  try {
    const ver = runCmd("ffmpeg", ["-version"]);
    const m = ver.match(/ffmpeg version\s+n?(\d+)\.(\d+)/i);
    if (m && (Number(m[1]) > 7 || (Number(m[1]) === 7 && Number(m[2]) >= 1))) {
      return "-/filter_complex";
    }
  } catch {
    // Fallback
  }
  return "-filter_complex_script";
}

function pickBoldFont() {
  for (const p of CONFIG.fontCandidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function sanitizeSlug(name) {
  return String(name || "clip")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getGeminiApiKeys() {
  const keys = [];
  if (process.env.GEMINI_API_KEYS) {
    keys.push(
      ...process.env.GEMINI_API_KEYS.split(/[\s,;]+/)
        .map((k) => k.trim())
        .filter(Boolean)
    );
  }
  if (process.env.GEMINI_API_KEY) keys.push(process.env.GEMINI_API_KEY.trim());
  const numbered = Object.keys(process.env)
    .filter((k) => /^GEMINI_API_KEY_\d+$/.test(k))
    .sort((a, b) => Number(a.split("_").pop()) - Number(b.split("_").pop()));
  for (const k of numbered) {
    if (process.env[k]?.trim()) keys.push(process.env[k].trim());
  }
  return [...new Set(keys)];
}

// ============================================================
// TRANSKRIPSI WHISPER (GROQ API DENGAN FALLBACK LOKAL)
// ============================================================
function fixTypos(text) {
  let out = String(text || "");
  for (const [pattern, replacement] of TYPO_FIXES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function clampAndDedupeWords(rawWords, minStart, maxEnd) {
  const maxDur = CONFIG.whisper.maxWordDurationSec || 0.85;
  const sorted = (Array.isArray(rawWords) ? rawWords : [])
    .map((word) => {
      const text = fixTypos(String(word.word || "").trim());
      let start = Math.max(minStart, Number(word.start));
      const end = Math.min(maxEnd, Number(word.end));
      if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
      if (end - start > maxDur) start = Math.max(minStart, end - 0.5);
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
      if (
        Number.isFinite(noSpeechProb) &&
        noSpeechProb >= CONFIG.whisper.maxNoSpeechProb &&
        duration < 4
      ) {
        return false;
      }
      if (
        Number.isFinite(avgLogprob) &&
        avgLogprob < CONFIG.whisper.minAvgLogprob &&
        segment.text.length < 25
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.start - b.start);

  const events = [];
  for (const segment of candidates) {
    const text = segment.text;
    const previous = events[events.length - 1];
    if (previous) {
      if (
        previous.text.toUpperCase() === text.toUpperCase() &&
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
    if (segment.end - segment.start < 0.05) continue;
    events.push({ ...segment, text });
  }

  return events.map((segment) => ({
    ...segment,
    words: clampAndDedupeWords(segment.words, segment.start, segment.end),
  }));
}

async function transcribeWithGroqWhisper(audioPath) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY belum diset.");

  const stat = fs.statSync(audioPath);
  if (stat.size > 24 * 1024 * 1024) {
    throw new Error("Audio melebihi batas upload Groq 24 MB.");
  }

  const form = new FormData();
  form.append(
    "file",
    new Blob([fs.readFileSync(audioPath)], { type: "audio/wav" }),
    path.basename(audioPath)
  );
  form.append("model", CONFIG.whisper.model);
  form.append("language", CONFIG.whisper.language);
  form.append("response_format", CONFIG.whisper.responseFormat);
  if (CONFIG.whisper.prompt) form.append("prompt", CONFIG.whisper.prompt);
  form.append("temperature", "0");
  for (const granularity of CONFIG.whisper.timestampGranularities) {
    form.append("timestamp_granularities[]", granularity);
  }

  const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) {
    throw new Error(`Groq Whisper HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }

  const result = await response.json();
  const words = Array.isArray(result.words) ? result.words : [];
  const segments = (Array.isArray(result.segments) ? result.segments : [])
    .filter((segment) => {
      const text = String(segment.text || "").trim();
      const duration = Number(segment.end) - Number(segment.start);
      const noSpeechProb = Number(segment.no_speech_prob);
      const avgLogprob = Number(segment.avg_logprob);
      if (!text) return false;
      if (
        Number.isFinite(noSpeechProb) &&
        noSpeechProb >= CONFIG.whisper.maxNoSpeechProb &&
        duration < 4
      ) {
        return false;
      }
      if (
        Number.isFinite(avgLogprob) &&
        avgLogprob < CONFIG.whisper.minAvgLogprob &&
        text.length < 25
      ) {
        return false;
      }
      return true;
    })
    .map((segment) => {
      const start = Number(segment.start);
      const end = Number(segment.end);
      const segmentWords = Array.isArray(segment.words)
        ? segment.words
        : words.filter((word) => {
            const midpoint = (Number(word.start) + Number(word.end)) / 2;
            return midpoint >= start && midpoint <= end;
          });
      return {
        start,
        end,
        text: String(segment.text || "").trim(),
        no_speech_prob: segment.no_speech_prob,
        avg_logprob: segment.avg_logprob,
        words: segmentWords
          .map((word) => ({
            word: String(word.word || "").trim(),
            start: Number(word.start),
            end: Number(word.end),
          }))
          .filter(
            (word) =>
              word.word &&
              Number.isFinite(word.start) &&
              Number.isFinite(word.end) &&
              word.end > word.start
          ),
      };
    });

  return cleanTranscriptSegments(segments);
}

async function transcribeWithWhisper(audioWav, workDir, modelName) {
  if (!audioWav || !fs.existsSync(audioWav)) return null;

  if (process.env.GROQ_API_KEY) {
    try {
      const captions = await transcribeWithGroqWhisper(audioWav);
      return captions;
    } catch (err) {
      console.warn(`[INFO] Groq Whisper gagal (${err.message}), fallback ke faster-whisper lokal.`);
    }
  }

  const pyPath = path.join(workDir, "run_whisper.py");
  const outJson = path.join(workDir, "whisper.json");

  const pyCode = `import json, sys
from faster_whisper import WhisperModel

audio_path, out_json, model_name = sys.argv[1], sys.argv[2], sys.argv[3]
model = WhisperModel(model_name, device="cpu", compute_type="int8")
segments, _ = model.transcribe(
    audio_path,
    language=${JSON.stringify(CONFIG.whisper.language)},
    word_timestamps=True,
    vad_filter=True,
    vad_parameters={"min_silence_duration_ms": 250},
    no_speech_threshold=${CONFIG.whisper.maxNoSpeechProb},
    log_prob_threshold=${CONFIG.whisper.minAvgLogprob},
)
out = []
for seg in segments:
    words = []
    if seg.words:
        for w in seg.words:
            txt = (w.word or "").strip()
            if txt:
                words.append({
                    "word": txt,
                    "start": round(float(w.start), 3),
                    "end": round(float(w.end), 3),
                })
    text = (seg.text or "").strip()
    if text:
        out.append({
            "start": round(float(seg.start), 3),
            "end": round(float(seg.end), 3),
            "text": text,
            "no_speech_prob": float(seg.no_speech_prob),
            "avg_logprob": float(seg.avg_logprob),
            "words": words,
        })
with open(out_json, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
`;
  fs.writeFileSync(pyPath, pyCode, "utf8");

  const pyBin = [
    process.env.WHISPER_PYTHON,
    path.resolve(".venv", "Scripts", "python.exe"),
    path.resolve(".venv", "bin", "python"),
    "python",
  ].find((p) => p && (p === "python" || fs.existsSync(p)));

  try {
    runCmd(pyBin, [pyPath, audioWav, outJson, modelName]);
    if (!fs.existsSync(outJson)) return null;
    const captions = JSON.parse(fs.readFileSync(outJson, "utf8"));
    return Array.isArray(captions) && captions.length > 0
      ? cleanTranscriptSegments(captions)
      : null;
  } catch (err) {
    const msg = String(err.stderr || err.message || "").split("\n")[0];
    console.warn(
      `[INFO] faster-whisper tidak tersedia/gagal via ${pyBin} (${msg.slice(0, 120)}), fallback ke Gemini.`
    );
    return null;
  }
}

// ============================================================
// ANALISIS KLIP DENGAN GEMINI (AUDIO + KEYFRAME)
// ============================================================
function extractAnalysisAssets(clipPath, clipDur, workDir) {
  const hasAudio = hasAudioStream(clipPath);
  const audioMp3 = path.join(workDir, "analysis_audio.mp3");
  const audioWav = path.join(workDir, "whisper_input.wav");

  if (hasAudio) {
    runCmd("ffmpeg", [
      "-y",
      "-i",
      clipPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-af",
      "highpass=f=120,lowpass=f=7500,dynaudnorm=f=150:g=11",
      "-c:a",
      "pcm_s16le",
      audioWav,
    ]);
    runCmd("ffmpeg", ["-y", "-i", audioWav, "-b:a", "48k", audioMp3]);
  }

  const frames = [];
  const count = CONFIG.sampleFrames;
  for (let i = 0; i < count; i++) {
    const t = Math.max(0, Math.min(clipDur - 0.1, ((i + 0.5) / count) * clipDur));
    const framePath = path.join(workDir, `frame_${i + 1}.jpg`);
    runCmd("ffmpeg", [
      "-y",
      "-ss",
      t.toFixed(2),
      "-i",
      clipPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=640:-2",
      "-q:v",
      "6",
      framePath,
    ]);
    if (fs.existsSync(framePath)) frames.push({ path: framePath, time: t });
  }

  return {
    audioMp3: hasAudio && fs.existsSync(audioMp3) ? audioMp3 : null,
    audioWav: hasAudio && fs.existsSync(audioWav) ? audioWav : null,
    frames,
  };
}

function buildAnalysisPrompt(clipDur, angle, transcriptText) {
  const angleRule = VALID_ANGLES[angle] || VALID_ANGLES.siapa_yang_salah;
  const transcriptBlock = transcriptText
    ? `\nTranskrip akurat (gunakan ini untuk memahami fakta klip):\n${transcriptText}\n`
    : "";

  return `Kamu editor klip gaming Indonesia (BYUCLIP13) untuk FB Pro.
Analisis audio dan gambar frame dari klip berdurasi ${clipDur.toFixed(2)} detik ini secara KETAT dan FAKTUAL.

Angle pilihan: ${angle}
Panduan angle: ${angleRule}
${transcriptBlock}
ATURAN KETAT JUDUL, VO, DAN OUTRO:
1. DILARANG mengarang aksi, opsi, atau mekanik game yang TIDAK ada di audio/gambar.
2. DILARANG melebih-lebihkan kejadian atau membalikkan siapa pelaku/penyebab kesalahan.
3. Bahasa Indonesia santai, pendek, langsung ke fakta apa adanya.
4. Judul opening maksimal 2 baris pendek (2-4 kata per baris, kapital, tanpa kata "BREAKDOWN").
5. opening_vo maksimal 1 kalimat faktual, punchy, nada geregetan/santai ala klip gaming (8-12 kata).
6. outro_vo WAJIB 1 pertanyaan pendek yang 100% dari kejadian nyata di klip.
7. outro_title maksimal 3-5 kata pendek.
8. Transkrip captions akurat sesuai ucapan asli (0 sampai ${clipDur.toFixed(2)} detik), pecah per frasa pendek (3-6 kata).
9. profanity: daftarkan kata kasar Indonesia yang benar-benar terdengar beserta start/end akurat (durasi wajar 0.25-0.65 detik).

Balas HANYA dalam JSON valid:
{
  "title_line1": "BARIS SATU",
  "title_line2": "BARIS DUA",
  "opening_vo": "Satu kalimat faktual singkat sesuai klip!",
  "outro_vo": "Satu pertanyaan pendek faktual sesuai klip?",
  "outro_title": "JUDUL OUTRO",
  "captions": [
    { "start": 0.5, "end": 2.4, "text": "contoh ucapan asli streamer" }
  ],
  "profanity": [
    { "word": "anjing", "start": 12.9, "end": 13.4 }
  ]
}`;
}

function extractJson(text) {
  const cleaned = String(text || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first === -1 || last === -1 || last < first) {
    throw new Error(`Respon Gemini bukan JSON valid:\n${cleaned.slice(0, 400)}`);
  }
  return JSON.parse(cleaned.slice(first, last + 1));
}

async function analyzeWithGemini(assets, clipDur, angle, transcriptText = "") {
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0) {
    throw new Error("GEMINI_API_KEY / GEMINI_API_KEYS belum diset di .env");
  }

  const parts = [{ text: buildAnalysisPrompt(clipDur, angle, transcriptText) }];
  if (assets.audioMp3) {
    parts.push({
      inlineData: {
        mimeType: "audio/mp3",
        data: fs.readFileSync(assets.audioMp3).toString("base64"),
      },
    });
  }
  for (const frame of assets.frames) {
    parts.push({ text: `Frame sekitar detik ${frame.time.toFixed(1)}:` });
    parts.push({
      inlineData: {
        mimeType: "image/jpeg",
        data: fs.readFileSync(frame.path).toString("base64"),
      },
    });
  }

  const uniqueModels = [
    ...new Set(
      process.env.GEMINI_MODELS
        ? process.env.GEMINI_MODELS.split(",").map((m) => m.trim()).filter(Boolean)
        : [CONFIG.geminiModel, ...CONFIG.fallbackModels]
    ),
  ];

  const bodyJson = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: { responseMimeType: "application/json" },
  });

  let lastErr = null;
  for (const model of uniqueModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;
    let keyIdx = 0;
    let retries = 0;

    while (keyIdx < apiKeys.length) {
      let res;
      let rawBody = "";
      try {
        res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKeys[keyIdx],
          },
          body: bodyJson,
        });
        rawBody = await res.text();
      } catch (netErr) {
        lastErr = new Error(`${model} network error: ${netErr.message}`);
        retries++;
        if (retries >= CONFIG.maxRetriesPerModel) {
          console.warn(`[WARN] ${lastErr.message}, pindah model...`);
          break;
        }
        await sleep(2000 * retries);
        continue;
      }

      if (res.ok) {
        const data = JSON.parse(rawBody);
        const replyText = (data.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || "")
          .join("\n")
          .trim();
        if (!replyText) {
          lastErr = new Error(`${model} tidak mengembalikan teks analisis.`);
          break;
        }
        console.log(`      Analisis berhasil pakai model: ${model} (key #${keyIdx + 1})`);
        return extractJson(replyText);
      }

      lastErr = new Error(`Gemini API (${model}) HTTP ${res.status}: ${rawBody.slice(0, 300)}`);
      if (
        res.status === 429 ||
        res.status === 401 ||
        res.status === 403 ||
        rawBody.includes("API_KEY_INVALID")
      ) {
        console.warn(`[WARN] ${model} key #${keyIdx + 1} (${res.status}), coba key berikutnya...`);
        keyIdx++;
        continue;
      }
      if ([500, 502, 503, 504].includes(res.status)) {
        retries++;
        if (retries < CONFIG.maxRetriesPerModel) {
          await sleep(2500 * retries);
          continue;
        }
        console.warn(`[WARN] ${model} masih HTTP ${res.status}, pindah model fallback...`);
        break;
      }
      if (res.status === 404) {
        console.warn(`[WARN] Model ${model} tidak tersedia (404), pindah model...`);
        break;
      }
      throw lastErr;
    }
  }
  throw lastErr || new Error("Semua model & API key Gemini gagal.");
}

// ============================================================
// TTS (GEMINI TTS "NGEGAS" + EDGE TTS BOOSTER FALLBACK)
// ============================================================
async function synthesizeGeminiTts(text, outWavPath, voice) {
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0) throw new Error("GEMINI_API_KEY / GEMINI_API_KEYS belum diset.");

  const speechConfig = {
    voiceConfig: {
      prebuiltVoiceConfig: { voiceName: voice || CONFIG.ttsVoice },
    },
  };
  if (CONFIG.ttsLanguage) {
    speechConfig.languageCode = CONFIG.ttsLanguage;
  }

  const uniqueModels = [...new Set([CONFIG.ttsModel, ...CONFIG.ttsFallbackModels])];
  const bodyJson = JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [{ text: text.trim(), speechMetadata: { style: CONFIG.ttsStyle } }],
      },
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig,
    },
  });

  let lastErr = null;
  for (const model of uniqueModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;
    let keyIdx = 0;
    let retries = 0;

    while (keyIdx < apiKeys.length) {
      let res;
      let rawBody = "";
      try {
        res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKeys[keyIdx],
          },
          body: bodyJson,
        });
        rawBody = await res.text();
      } catch (netErr) {
        lastErr = new Error(`Gemini TTS (${model}) network error: ${netErr.message}`);
        retries++;
        if (retries >= CONFIG.maxRetriesPerModel) {
          console.warn(`[WARN] ${lastErr.message}, pindah model TTS...`);
          break;
        }
        await sleep(2000 * retries);
        continue;
      }

      if (res.ok) {
        const data = JSON.parse(rawBody);
        const audioPart = (data.candidates?.[0]?.content?.parts || []).find(
          (p) => p.inlineData?.data
        );
        if (!audioPart) throw new Error(`Respons ${model} tidak berisi inlineData audio.`);
        const mime = String(audioPart.inlineData.mimeType || "audio/wav").toLowerCase();
        const buf = Buffer.from(audioPart.inlineData.data, "base64");

        if (mime.includes("pcm") || mime.includes("l16")) {
          const rawTmp = `${outWavPath}.pcm`;
          fs.writeFileSync(rawTmp, buf);
          runCmd("ffmpeg", [
            "-y",
            "-f",
            "s16le",
            "-ar",
            "24000",
            "-ac",
            "1",
            "-i",
            rawTmp,
            outWavPath,
          ]);
          fs.rmSync(rawTmp, { force: true });
        } else {
          fs.writeFileSync(outWavPath, buf);
        }
        console.log(`      VO berhasil pakai Gemini TTS: ${model} (key #${keyIdx + 1}, voice=${voice || CONFIG.ttsVoice})`);
        return;
      }

      lastErr = new Error(`Gemini TTS (${model}) HTTP ${res.status}: ${rawBody.slice(0, 300)}`);
      if ([401, 403, 429].includes(res.status) || rawBody.includes("API_KEY_INVALID")) {
        console.warn(`[WARN] Kuota/key TTS ${model} #${keyIdx + 1} (${res.status}), coba key berikutnya...`);
        keyIdx++;
        continue;
      }
      if ([500, 502, 503, 504].includes(res.status)) {
        retries++;
        if (retries < CONFIG.maxRetriesPerModel) {
          await sleep(2000 * retries);
          continue;
        }
        console.warn(`[WARN] TTS ${model} masih HTTP ${res.status}, pindah model TTS fallback...`);
        break;
      }
      if (res.status === 404) {
        console.warn(`[WARN] Model TTS ${model} tidak tersedia (404), pindah model...`);
        break;
      }
      break;
    }
  }
  throw lastErr || new Error("Semua model & API key Gemini TTS gagal.");
}

function synthesizeEdgeTts(text, outMp3Path, voice) {
  const chosenVoice = voice || CONFIG.edgeVoice;
  const txtPath = `${outMp3Path}.txt`;
  fs.writeFileSync(txtPath, text.trim(), "utf8");
  const baseArgs = [
    "--voice",
    chosenVoice,
    `--rate=${CONFIG.edgeRate}`,
    `--pitch=${CONFIG.edgePitch}`,
    "-f",
    txtPath,
    "--write-media",
    outMp3Path,
  ];
  try {
    try {
      runCmd("edge-tts", baseArgs);
    } catch {
      runCmd("python", ["-m", "edge_tts", ...baseArgs]);
    }
    console.log(
      `      VO berhasil pakai Edge TTS: ${chosenVoice} (rate=${CONFIG.edgeRate}, pitch=${CONFIG.edgePitch})`
    );
  } finally {
    fs.rmSync(txtPath, { force: true });
  }
}

async function generateVoiceFile(text, outBaseNoExt, args) {
  if (!text || !text.trim() || args.noVo || args.tts === "none") return null;

  const isValidAudio = (p) => fs.existsSync(p) && fs.statSync(p).size > 500 && probeDuration(p) > 0.1;

  if (args.tts === "edge") {
    const mp3 = `${outBaseNoExt}.mp3`;
    synthesizeEdgeTts(text, mp3, args.voice || CONFIG.edgeVoice);
    return isValidAudio(mp3) ? mp3 : null;
  }

  const wav = `${outBaseNoExt}.wav`;
  try {
    await synthesizeGeminiTts(text, wav, args.voice || CONFIG.ttsVoice);
    if (isValidAudio(wav)) return wav;
  } catch (err) {
    console.warn(`[WARN] Gemini TTS gagal: ${err.message}`);
  }

  if (args.fallbackEdge) {
    try {
      console.warn("[INFO] Mencoba fallback ke edge-tts lokal...");
      const mp3 = `${outBaseNoExt}.mp3`;
      synthesizeEdgeTts(text, mp3, CONFIG.edgeVoice);
      if (isValidAudio(mp3)) return mp3;
    } catch (edgeErr) {
      console.warn(`[WARN] Fallback edge-tts juga gagal: ${edgeErr.message}`);
    }
  }
  return null;
}

// ============================================================
// DETEKSI & MERGE RANGE SENSOR
// ============================================================
function parseManualCensor(str) {
  if (!str) return [];
  const ranges = [];
  for (const part of str.split(",")) {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
    if (!m) continue;
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (end > start) ranges.push({ start, end });
  }
  return ranges;
}

function normalizeWord(w) {
  return String(w || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function collectCensorRanges(analysis, clipDur, manualStr, skipCensor, autoCensorToo) {
  const manualRanges = parseManualCensor(manualStr);
  const raw = [...manualRanges];

  // Jika user isi --censor manual, auto-censor dimatikan kecuali --auto-censor-too
  const runAuto = !skipCensor && CONFIG.enableCensor && (manualRanges.length === 0 || autoCensorToo);

  if (runAuto) {
    const wordSet = new Set(CONFIG.censorWords.map((w) => w.toLowerCase()));

    // 1. Dari exact word timestamps (Whisper) jika tersedia
    let usedExactWords = false;
    for (const seg of analysis.captions || []) {
      if (Array.isArray(seg.words) && seg.words.length > 0) {
        usedExactWords = true;
        for (const wObj of seg.words) {
          if (wordSet.has(normalizeWord(wObj.word))) {
            const s = Number(wObj.start);
            const e = Math.min(Number(wObj.end), s + CONFIG.maxAutoCensorSec);
            if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
              raw.push({
                start: s - CONFIG.censorPadBefore,
                end: e + CONFIG.censorPadAfter,
              });
            }
          }
        }
      }
    }

    // 2. Fallback dari profanity/captions Gemini hanya jika Whisper word timestamps tidak ada
    if (!usedExactWords) {
      for (const item of analysis.profanity || []) {
        const s = Number(item.start);
        const eRaw = Number(item.end);
        const e = Math.min(eRaw, s + CONFIG.maxAutoCensorSec);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          raw.push({
            start: s - CONFIG.censorPadBefore,
            end: e + CONFIG.censorPadAfter,
          });
        }
      }

      for (const seg of analysis.captions || []) {
        const s = Number(seg.start);
        const e = Number(seg.end);
        const words = String(seg.text || "").trim().split(/\s+/).filter(Boolean);
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s || words.length === 0) continue;
        const totalChars = words.reduce((acc, w) => acc + Math.max(1, w.length), 0);
        let cursor = s;
        for (const w of words) {
          const wDur = ((e - s) * Math.max(1, w.length)) / totalChars;
          if (wordSet.has(normalizeWord(w))) {
            const cappedDur = Math.min(wDur, CONFIG.maxAutoCensorSec);
            raw.push({
              start: cursor - CONFIG.censorPadBefore,
              end: cursor + cappedDur + CONFIG.censorPadAfter,
            });
          }
          cursor += wDur;
        }
      }
    }
  }

  const clamped = raw
    .map((r) => ({
      start: Math.max(0, Math.min(clipDur, r.start)),
      end: Math.max(0, Math.min(clipDur, r.end)),
    }))
    .filter((r) => r.end - r.start >= 0.05)
    .sort((a, b) => a.start - b.start);

  const merged = [];
  for (const r of clamped) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + 0.06) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

// ============================================================
// GENERATOR SUBTITLE ASS (EXACT WORD TIMING + ANTI-SPASI STRIP)
// ============================================================
function formatAssTime(sec) {
  const safe = Math.max(0, sec);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`;
}

function escapeAssText(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")");
}

function maskProfanityWord(w) {
  const m = String(w || "").match(/^([^a-zA-Z0-9]*)([a-zA-Z0-9]+)([^a-zA-Z0-9]*)$/);
  if (!m) return w;
  const [, lead, core, trail] = m;
  const clean = core.toLowerCase();
  if (!CONFIG.censorWords.includes(clean) || clean.length <= 2) return w;
  if (CONFIG.censorStyle === "first_letter_stars") {
    return `${lead}${core[0]}${"*".repeat(core.length - 1)}${trail}`;
  }
  return `${lead}${core[0]}${"*".repeat(Math.max(2, core.length - 2))}${core[core.length - 1]}${trail}`;
}

function mergeHyphenatedWords(items) {
  const out = [];
  for (const item of items) {
    const t = String(item.text || "").trim();
    if (!t) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      if (t.startsWith("-") || /^[,.;!?)]+$/.test(t) || prev.text.endsWith("-")) {
        prev.text += t;
        prev.end = Math.max(prev.end, item.end);
        continue;
      }
    }
    out.push({ ...item, text: t });
  }
  return out;
}

function buildAssSubtitles(captions, openingOffsetSec, clipDur, skipCensor, layout) {
  const marginV = layout === "split" ? CONFIG.subMarginVSplit : CONFIG.subMarginVFull;
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${CONFIG.subFont},${CONFIG.subFontSize},${CONFIG.subColorBase},${CONFIG.subColorActive},&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,${CONFIG.subOutlineWidth},${CONFIG.subShadow},2,50,50,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const wordSet = new Set(CONFIG.censorWords.map((w) => w.toLowerCase()));
  const sortedSegs = cleanTranscriptSegments(captions);

  const dialogueEvents = [];

  for (const seg of sortedSegs) {
    const segStart = Math.max(0, Math.min(clipDur, Number(seg.start)));
    const segEnd = Math.max(0, Math.min(clipDur, Number(seg.end)));
    if (segEnd - segStart < 0.08) continue;

    let wordTimings = [];
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      wordTimings = seg.words
        .map((wObj) => {
          const wRaw = String(wObj.word || "").trim();
          if (!wRaw) return null;
          const ws = Math.max(0, Math.min(clipDur, Number(wObj.start)));
          const we = Math.max(ws + 0.04, Math.min(clipDur, Number(wObj.end)));
          const masked = !skipCensor && wordSet.has(normalizeWord(wRaw)) ? maskProfanityWord(wRaw) : wRaw;
          return { text: escapeAssText(masked.toUpperCase()), start: ws, end: we };
        })
        .filter(Boolean);
    } else {
      const rawWords = String(seg.text || "").trim().split(/\s+/).filter(Boolean);
      if (rawWords.length === 0) continue;
      const weights = rawWords.map((w) => Math.max(1, w.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let cursor = segStart;
      for (let i = 0; i < rawWords.length; i++) {
        const wRaw = rawWords[i];
        const masked = !skipCensor && wordSet.has(normalizeWord(wRaw)) ? maskProfanityWord(wRaw) : wRaw;
        const dur = ((segEnd - segStart) * weights[i]) / totalWeight;
        wordTimings.push({
          text: escapeAssText(masked.toUpperCase()),
          start: cursor,
          end: Math.min(clipDur, Math.max(cursor + 0.05, cursor + dur)),
        });
        cursor += dur;
      }
    }

    wordTimings = mergeHyphenatedWords(wordTimings);

    const chunks = [];
    let chunk = [];
    let chunkChars = 0;
    for (const word of wordTimings) {
      if (
        chunk.length > 0 &&
        (chunk.length >= CONFIG.subChunkWords ||
          chunkChars + 1 + word.text.length > CONFIG.subMaxCharsPerLine)
      ) {
        chunks.push(chunk);
        chunk = [];
        chunkChars = 0;
      }
      chunk.push(word);
      chunkChars += word.text.length + (chunk.length > 1 ? 1 : 0);
    }
    if (chunk.length > 0) chunks.push(chunk);

    for (const chunk of chunks) {
      for (let activeIdx = 0; activeIdx < chunk.length; activeIdx++) {
        const cur = chunk[activeIdx];
        const text = chunk
          .map((w, idx) =>
            idx === activeIdx
              ? `{\\c${CONFIG.subColorActive}}${w.text}{\\c${CONFIG.subColorBase}}`
              : w.text
          )
          .join(" ");
        dialogueEvents.push({
          start: openingOffsetSec + cur.start,
          end: openingOffsetSec + cur.end,
          text,
        });
      }
    }
  }

  dialogueEvents.sort((a, b) => a.start - b.start);
  const lines = [];
  for (let i = 0; i < dialogueEvents.length; i++) {
    const cur = dialogueEvents[i];
    const next = dialogueEvents[i + 1];
    const safeEnd = next ? Math.min(cur.end, next.start) : cur.end;
    if (safeEnd - cur.start < 0.03) continue;
    lines.push(
      `Dialogue: 0,${formatAssTime(cur.start)},${formatAssTime(safeEnd)},Default,,0,0,0,,${cur.text}`
    );
  }

  return header + lines.join("\n") + "\n";
}

// ============================================================
// BUILDER JUDUL & FILTERGRAPH FFMPEG (100% RELATIF DI WORKDIR)
// ============================================================
function splitTitleIntoTwoLines(rawTitle) {
  const clean = String(rawTitle || "").trim();
  if (!clean) return ["", ""];
  if (clean.includes("|")) {
    const [a, b] = clean.split("|");
    return [(a || "").trim().toUpperCase(), (b || "").trim().toUpperCase()];
  }
  const words = clean.toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length <= 3) return [words.join(" "), ""];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
}

function calcTitleFontSize(text, maxSize = 56) {
  const len = Math.max(1, String(text || "").length);
  return Math.max(36, Math.min(maxSize, Math.floor(880 / (len * 0.56))));
}

function buildFilterGraph({
  layout,
  camCrop,
  clipDur,
  openingDur,
  outroDur,
  totalDur,
  openingMode,
  openingVoDur,
  hasSourceAudio,
  openingInputIdx,
  outroInputIdx,
  censorRanges,
  enableBeep,
  hasFont,
  title1Text,
  title2Text,
  hasOutroTitle,
  hasWm,
  hasAss,
  hasHook,
  hookDuration,
}) {
  const f = (n) => Number(n).toFixed(3);
  const clipEnd = openingDur + clipDur;
  const A_FMT = "aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";
  const parts = [];

  // ---------------- VIDEO ----------------
  if (layout === "split") {
    parts.push(`[0:v]setpts=PTS-STARTPTS,fps=${CONFIG.fps},setsar=1,split=2[vc][vg]`);
    parts.push(
      `[vc]crop=${camCrop},scale=${CONFIG.width}:${CONFIG.topHeight}:force_original_aspect_ratio=increase,crop=${CONFIG.width}:${CONFIG.topHeight}[top]`
    );
    parts.push(
      `[vg]crop=min(iw\\,ih*0.9):ih:(iw-min(iw\\,ih*0.9))/2:0,scale=${CONFIG.width}:${CONFIG.bottomHeight}:force_original_aspect_ratio=increase,crop=${CONFIG.width}:${CONFIG.bottomHeight}[bot]`
    );
    parts.push(`[top][bot]vstack=inputs=2[vbase]`);
  } else {
    parts.push(
      `[0:v]setpts=PTS-STARTPTS,fps=${CONFIG.fps},setsar=1,scale=${CONFIG.width}:${CONFIG.height}:force_original_aspect_ratio=increase,crop=${CONFIG.width}:${CONFIG.height}[vbase]`
    );
  }

  const vChain = [];
  if (openingDur > 0 || outroDur > 0) {
    const tpadArgs = [];
    if (openingDur > 0) tpadArgs.push(`start_duration=${f(openingDur)}:start_mode=clone`);
    if (outroDur > 0) tpadArgs.push(`stop_duration=${f(outroDur)}:stop_mode=clone`);
    vChain.push(`tpad=${tpadArgs.join(":")}`);
  }

  // Kartu judul opening
  const titleShowDur =
    openingDur > 0 ? openingDur : title1Text || title2Text ? Math.min(CONFIG.liveTitleSec, clipDur) : 0;

  if (layout === "split" && hasHook && hasFont && hookDuration > 0) {
    vChain.push(
      `drawtext=fontfile=font.ttf:textfile=hook.txt:expansion=none:reload=0:fontsize=${CONFIG.hookPill.fontSize}:fontcolor=${CONFIG.hookPill.fontColor}:box=1:boxcolor=${CONFIG.hookPill.boxColor}:boxborderw=${CONFIG.hookPill.boxBorderW}:x=(w-text_w)/2:y=${CONFIG.seamY}-(th/2):enable='between(t,0,${f(hookDuration)})'`
    );
  } else if (titleShowDur > 0 && hasFont && (title1Text || title2Text)) {
    if (openingDur > 0) {
      vChain.push(
        `drawbox=enable='between(t,0,${f(titleShowDur)})':x=0:y=0:w=iw:h=ih:color=0x000000@0.20:t=fill`
      );
    }
    const boxH = title2Text ? 214 : 132;
    const boxY =
      layout === "split"
        ? openingMode === "live" && openingDur === 0
          ? 860
          : title2Text
            ? 610
            : 654
        : 760;

    vChain.push(
      `drawbox=enable='between(t,0,${f(titleShowDur)})':x=60:y=${boxY}:w=960:h=${boxH}:color=0x000000@0.82:t=fill`
    );
    vChain.push(
      `drawbox=enable='between(t,0,${f(titleShowDur)})':x=60:y=${boxY}:w=960:h=8:color=0xFFD400@1:t=fill`
    );
    if (title1Text) {
      const sz1 = calcTitleFontSize(title1Text, 54);
      const y1 = title2Text ? boxY + 42 : boxY + Math.floor((boxH - sz1) / 2);
      vChain.push(
        `drawtext=fontfile=font.ttf:textfile=title1.txt:expansion=none:reload=0:fontsize=${sz1}:fontcolor=white:x=(w-text_w)/2:y=${y1}:enable='between(t,0,${f(titleShowDur)})'`
      );
    }
    if (title2Text) {
      const sz2 = calcTitleFontSize(title2Text, 56);
      vChain.push(
        `drawtext=fontfile=font.ttf:textfile=title2.txt:expansion=none:reload=0:fontsize=${sz2}:fontcolor=0xFFD400:x=(w-text_w)/2:y=${boxY + 122}:enable='between(t,0,${f(titleShowDur)})'`
      );
    }
  }

  // Kartu penutup (hanya jika ada outro)
  if (outroDur > 0 && hasFont && hasOutroTitle) {
    vChain.push(
      `drawbox=enable='between(t,${f(clipEnd)},${f(totalDur)})':x=0:y=0:w=iw:h=ih:color=0x000000@0.38:t=fill`
    );
    vChain.push(
      `drawbox=enable='between(t,${f(clipEnd)},${f(totalDur)})':x=80:y=860:w=920:h=160:color=0x000000@0.85:t=fill`
    );
    vChain.push(
      `drawbox=enable='between(t,${f(clipEnd)},${f(totalDur)})':x=80:y=860:w=920:h=8:color=0xFFD400@1:t=fill`
    );
    vChain.push(
      `drawtext=fontfile=font.ttf:textfile=outro_title.txt:expansion=none:reload=0:fontsize=46:fontcolor=0xFFD400:x=(w-text_w)/2:y=916:enable='between(t,${f(clipEnd)},${f(totalDur)})'`
    );
  }

  // Watermark BYUCLIP13 (tetap di pojok kanan atas area facecam)
  if (hasWm && hasFont) {
    vChain.push(
      `drawtext=fontfile=font.ttf:textfile=wm.txt:expansion=none:reload=0:fontsize=${CONFIG.watermarkFontSize}:fontcolor=${CONFIG.watermarkColor}:shadowcolor=0x000000@0.7:shadowx=2:shadowy=2:x=${CONFIG.watermarkX}:y=${CONFIG.watermarkY}`
    );
  }

  if (hasAss) {
    vChain.push(`ass=subs.ass`);
  }

  vChain.push(`format=yuv420p`);
  parts.push(`[vbase]${vChain.join(",")}[vout]`);

  // ---------------- AUDIO (TERKUNCI KE totalDur) ----------------
  if (hasSourceAudio) {
    const srcSteps = [`asetpts=PTS-STARTPTS`, A_FMT];

    if (censorRanges.length > 0) {
      const muteExpr = censorRanges.map((r) => `between(t,${f(r.start)},${f(r.end)})`).join("+");
      srcSteps.push(`volume=0:enable='${muteExpr}'`);
    }

    if (CONFIG.ducking && openingMode === "live" && openingDur === 0 && openingVoDur > 0) {
      srcSteps.push(`volume=${f(CONFIG.duckVolume)}:enable='between(t,0,${f(openingVoDur)})'`);
    }

    srcSteps.push(`atrim=0:${f(clipDur)}`, `asetpts=PTS-STARTPTS`);
    parts.push(`[0:a]${srcSteps.join(",")}[asrc]`);

    const concatInputs = [];
    if (openingDur > 0) {
      parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f(openingDur)},asetpts=PTS-STARTPTS,${A_FMT}[apre]`);
      concatInputs.push("[apre]");
    }
    concatInputs.push("[asrc]");
    if (outroDur > 0) {
      parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f(outroDur)},asetpts=PTS-STARTPTS,${A_FMT}[apost]`);
      concatInputs.push("[apost]");
    }

    if (concatInputs.length === 1) {
      parts.push(`[asrc]anull[agame]`);
    } else {
      parts.push(`${concatInputs.join("")}concat=n=${concatInputs.length}:v=0:a=1[agame]`);
    }
  } else {
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f(totalDur)},asetpts=PTS-STARTPTS,${A_FMT}[agame]`);
  }

  const mixInputs = ["[agame]"];

  if (openingInputIdx !== null) {
    parts.push(
      `[${openingInputIdx}:a]asetpts=PTS-STARTPTS,${A_FMT},highpass=f=80,volume=${f(
        CONFIG.voVolume
      )},apad=pad_dur=${f(totalDur)},atrim=0:${f(totalDur)}[avo_open]`
    );
    mixInputs.push("[avo_open]");
  }

  if (outroInputIdx !== null) {
    parts.push(
      `anullsrc=r=48000:cl=stereo,atrim=0:${f(clipEnd)},asetpts=PTS-STARTPTS,${A_FMT}[avo_out_pre]`
    );
    parts.push(
      `[${outroInputIdx}:a]asetpts=PTS-STARTPTS,${A_FMT},highpass=f=80,volume=${f(
        CONFIG.voVolume
      )}[avo_out_raw]`
    );
    parts.push(
      `[avo_out_pre][avo_out_raw]concat=n=2:v=0:a=1,apad=pad_dur=${f(totalDur)},atrim=0:${f(
        totalDur
      )}[avo_out]`
    );
    mixInputs.push("[avo_out]");
  }

  if (enableBeep && censorRanges.length > 0) {
    const beepExpr = censorRanges
      .map((r) => `between(t,${f(r.start + openingDur)},${f(r.end + openingDur)})`)
      .join("+");
    parts.push(
      `sine=frequency=${CONFIG.beepFreq}:sample_rate=48000:duration=${f(
        totalDur
      )},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0:enable='not(${beepExpr})',volume=${f(
        CONFIG.beepVolume
      )}[abeep]`
    );
    mixInputs.push("[abeep]");
  }

  if (mixInputs.length === 1) {
    parts.push(`${mixInputs[0]}alimiter=limit=0.95[aout]`);
  } else {
    parts.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
    );
  }

  return parts.join(";\n");
}

// ============================================================
// MAIN PIPELINE
// ============================================================
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const inputAbs = path.resolve(args.input);
  if (!fs.existsSync(inputAbs)) throw new Error(`File input tidak ditemukan: ${inputAbs}`);

  const srcDur = probeDuration(inputAbs);
  if (srcDur <= 0) throw new Error(`Gagal membaca durasi video: ${inputAbs}`);

  if (args.layout === "split") {
    fs.mkdirSync(CONFIG.outputDir, { recursive: true });
    const previewPath = path.join(
      CONFIG.outputDir,
      `${timestampSlug()}_${sanitizeSlug(path.basename(inputAbs, path.extname(inputAbs)))}_facecam_preview.jpg`
    );
    const previewTime = srcDur > 15 ? 15 : srcDur / 2;
    runCmd("ffmpeg", [
      "-y",
      "-ss",
      previewTime.toFixed(3),
      "-i",
      inputAbs,
      "-frames:v",
      "1",
      previewPath,
    ]);
    console.log(`[FACECAM] Frame sumber untuk verifikasi crop: ${previewPath}`);
    if (!args.camCrop) {
      throw new Error(
        `[LOCK FBPRO] facecam belum diverifikasi. Periksa frame di atas, lalu isi facecam crop di CONFIG atau gunakan --cam-crop sebelum render.`
      );
    }
  }

  const startSec = Math.max(0, Math.min(srcDur - 0.1, args.start));
  const reqDur =
    Number.isFinite(args.duration) && args.duration > 0 ? args.duration : srcDur - startSec;
  const cutDur = Math.max(0.5, Math.min(srcDur - startSec, reqDur));

  fs.mkdirSync(CONFIG.outputDir, { recursive: true });
  const slug = timestampSlug();
  const baseSlug = sanitizeSlug(path.basename(inputAbs, path.extname(inputAbs)));
  const workDir = path.join(CONFIG.outputDir, `_tmp_${slug}_${baseSlug}`);
  fs.mkdirSync(workDir, { recursive: true });

  const outMp4 = args.output
    ? path.resolve(args.output)
    : path.join(CONFIG.outputDir, `${slug}_${args.angle}_fbpro.mp4`);
  const outTxt = outMp4.replace(/\.[^.]+$/, ".txt");

  try {
    // [1/5] Potong mentahan dengan re-encode supaya PTS tepat mulai di 0.000
    console.log(`[1/5] Potong mentahan klip (${startSec.toFixed(2)}s, durasi ${cutDur.toFixed(2)}s)...`);
    const clipPath = path.join(workDir, "clip.mp4");
    runCmd("ffmpeg", [
      "-y",
      "-ss",
      startSec.toFixed(3),
      "-i",
      inputAbs,
      "-t",
      cutDur.toFixed(3),
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-avoid_negative_ts",
      "make_zero",
      clipPath,
    ]);

    let clipDur = probeDuration(clipPath) || cutDur;
    const hasSrcAudio = hasAudioStream(clipPath);

    // [2/5] Transkripsi Whisper (jika ada) & analisis Gemini
    console.log(`[2/5] Ekstrak audio/frame & analisis klip...`);
    const assets = extractAnalysisAssets(clipPath, clipDur, workDir);

    let whisperCaptions = null;
    if (!args.noSub && (args.subEngine === "auto" || args.subEngine === "whisper")) {
      whisperCaptions = await transcribeWithWhisper(assets.audioWav, workDir, args.whisperModel);
      if (whisperCaptions?.length > 0) {
        const model = process.env.GROQ_API_KEY ? CONFIG.whisper.model : args.whisperModel;
        console.log(`      Subtitle memakai Whisper (${model}): ${whisperCaptions.length} segmen.`);
      }
    }
    const hasWhisperCaptions = Array.isArray(whisperCaptions) && whisperCaptions.length > 0;

    const manualTitleSet = args.title !== null;
    const manualOpeningSet = args.openingText !== null;
    const manualOutroSet = args.outroText !== null;
    const needGemini =
      !manualTitleSet ||
      (!args.noVo && (!manualOpeningSet || !manualOutroSet)) ||
      (!args.noSub && !hasWhisperCaptions);

    let analysis = {
      title_line1: "",
      title_line2: "",
      opening_vo: "",
      outro_vo: "",
      outro_title: "",
      captions: [],
      profanity: [],
    };

    if (needGemini) {
      const txText = hasWhisperCaptions ? whisperCaptions.map((s) => s.text).join(" ") : "";
      analysis = await analyzeWithGemini(assets, clipDur, args.angle, txText);
    }

    if (hasWhisperCaptions) {
      analysis.captions = whisperCaptions;
    }
    analysis.captions = cleanTranscriptSegments(analysis.captions);

    let [title1, title2] = manualTitleSet
      ? splitTitleIntoTwoLines(args.title)
      : [
          String(analysis.title_line1 || "").trim().toUpperCase(),
          String(analysis.title_line2 || "").trim().toUpperCase(),
        ];
    const openingText = manualOpeningSet ? args.openingText.trim() : String(analysis.opening_vo || "").trim();
    const outroText = manualOutroSet ? args.outroText.trim() : String(analysis.outro_vo || "").trim();
    const outroTitle =
      args.outroTitle !== null
        ? args.outroTitle.trim().toUpperCase()
        : outroText
          ? String(analysis.outro_title || "").trim().toUpperCase()
          : "";

    if (args.trimEnd && Array.isArray(analysis.captions) && analysis.captions.length > 0) {
      const lastEnd = Math.max(...analysis.captions.map((c) => Number(c.end) || 0));
      if (lastEnd > 3 && lastEnd + CONFIG.endTrimPadSec < clipDur - 0.35) {
        console.log(
          `      Auto trim ujung diam: ${clipDur.toFixed(2)}s -> ${(lastEnd + CONFIG.endTrimPadSec).toFixed(2)}s`
        );
        clipDur = Number((lastEnd + CONFIG.endTrimPadSec).toFixed(3));
      }
    }

    fs.writeFileSync(
      path.join(workDir, "analysis.json"),
      JSON.stringify({ ...analysis, title1, title2, openingText, outroText, clipDur }, null, 2),
      "utf8"
    );

    // [3/5] Generate VO opening & outro
    console.log(`[3/5] Generate voiceover opening & outro...`);
    const openingVoFile =
      !args.noVo && openingText
        ? await generateVoiceFile(openingText, path.join(workDir, "opening"), args)
        : null;
    const outroVoFile =
      !args.noVo && outroText
        ? await generateVoiceFile(outroText, path.join(workDir, "outro"), args)
        : null;

    const hasRequiredVo = (voPath) =>
      Boolean(voPath && fs.existsSync(voPath) && fs.statSync(voPath).size >= 2000);
    if (
      CONFIG.requireVo &&
      (!hasRequiredVo(openingVoFile) || !hasRequiredVo(outroVoFile))
    ) {
      throw new Error("[LOCK FBPRO] VO intro/outro gagal dibuat. Render dibatalkan!");
    }
    if (
      CONFIG.tts.failIfMissing &&
      (!openingVoFile || (outroText && !outroVoFile))
    ) {
      throw new Error("VO wajib tersedia, tetapi Gemini TTS dan fallback Edge TTS gagal.");
    }

    const openingVoDur = openingVoFile ? probeDuration(openingVoFile) : 0;
    const outroVoDur = outroVoFile ? probeDuration(outroVoFile) : 0;

    const openingMode =
      args.openingMode === "live"
        ? "live"
        : args.openingMode === "freeze"
          ? "freeze"
          : openingVoDur > 0
            ? "freeze"
            : "live";

    const openingDur =
      openingMode === "freeze" && openingVoDur > 0
        ? Math.min(CONFIG.openingMaxFreezeSec, openingVoDur + CONFIG.openingTailPadSec)
        : 0;
    const hookText = [title1, title2].filter(Boolean).join(" ");
    const hookDuration = hookText
      ? Math.min(
          clipDur,
          Math.max(CONFIG.hookPill.minDuration, openingVoDur + CONFIG.hookPill.voTailPadSec)
        )
      : 0;
    const outroDur =
      CONFIG.freezeOutro && outroVoDur > 0 ? outroVoDur + CONFIG.outroTailPadSec : 0;
    const totalDur = openingDur + clipDur + outroDur;

    // [4/5] Sensor & subtitle ASS
    console.log(`[4/5] Susun sensor & subtitle ASS...`);
    const censorRanges = collectCensorRanges(
      analysis,
      clipDur,
      args.censor,
      args.skipCensor,
      args.autoCensorToo
    );
    console.log(
      `      Opening: mode=${openingMode}, vo=${openingVoDur.toFixed(2)}s, pad=${openingDur.toFixed(2)}s | Outro: ${outroDur.toFixed(2)}s`
    );
    console.log(
      `      Sensor (${censorRanges.length} segmen): ${
        censorRanges.map((r) => `${r.start.toFixed(2)}-${r.end.toFixed(2)}`).join(", ") || "tidak ada"
      }`
    );

    const hasAss = !args.noSub && CONFIG.enableSubtitles && (analysis.captions || []).length > 0;
    if (hasAss) {
      const assText = buildAssSubtitles(
        analysis.captions,
        openingDur,
        clipDur,
        args.skipCensor,
        args.layout
      );
      fs.writeFileSync(path.join(workDir, "subs.ass"), assText, "utf8");
    }

    const fontSrc = pickBoldFont();
    const hasFont = Boolean(fontSrc);
    if (hasFont) fs.copyFileSync(fontSrc, path.join(workDir, "font.ttf"));
    if (title1) fs.writeFileSync(path.join(workDir, "title1.txt"), title1, "utf8");
    if (title2) fs.writeFileSync(path.join(workDir, "title2.txt"), title2, "utf8");
    if (hookText) fs.writeFileSync(path.join(workDir, "hook.txt"), hookText, "utf8");
    if (outroTitle) fs.writeFileSync(path.join(workDir, "outro_title.txt"), outroTitle, "utf8");
    if (args.wm) fs.writeFileSync(path.join(workDir, "wm.txt"), args.wm, "utf8");

    const ffmpegArgs = ["-y", "-i", "clip.mp4"];
    let nextIdx = 1;
    let openingInputIdx = null;
    let outroInputIdx = null;
    if (openingVoFile) {
      ffmpegArgs.push("-i", path.basename(openingVoFile));
      openingInputIdx = nextIdx++;
    }
    if (outroVoFile) {
      ffmpegArgs.push("-i", path.basename(outroVoFile));
      outroInputIdx = nextIdx++;
    }

    const filterGraph = buildFilterGraph({
      layout: args.layout,
      camCrop: args.camCrop,
      clipDur,
      openingDur,
      outroDur,
      totalDur,
      openingMode,
      openingVoDur,
      hasSourceAudio: hasSrcAudio,
      openingInputIdx,
      outroInputIdx,
      censorRanges,
      enableBeep: CONFIG.enableBeep && !args.noBeep,
      hasFont,
      title1Text: title1,
      title2Text: title2,
      hasOutroTitle: Boolean(outroTitle),
      hasWm: Boolean(args.wm),
      hasAss,
      hasHook: Boolean(hookText),
      hookDuration,
    });
    fs.writeFileSync(path.join(workDir, "filter.txt"), filterGraph, "utf8");

    // [5/5] Render final 9:16
    console.log(`[5/5] Render video 9:16 (${totalDur.toFixed(2)}s) ke ${outMp4}...`);
    const filterFlag = getFfmpegFilterScriptFlag();
    ffmpegArgs.push(
      filterFlag,
      "filter.txt",
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-t",
      totalDur.toFixed(3),
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      outMp4
    );

    runCmd("ffmpeg", ffmpegArgs, { cwd: workDir });

    const captionBody = [[title1, title2].filter(Boolean).join(" "), openingText, outroText]
      .filter(Boolean)
      .join("\n\n");
    fs.writeFileSync(outTxt, captionBody + "\n", "utf8");

    console.log(`\nSELESAI!`);
    console.log(`Video   : ${outMp4}`);
    console.log(`Caption : ${outTxt}`);
  } finally {
    if (args.keepTemp) {
      console.log(`Temp disimpan di: ${workDir}`);
    } else {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(`[ERROR] ${err.message || err}`);
  if (err.stderr) console.error(String(err.stderr).slice(-1200));
  process.exit(1);
});
