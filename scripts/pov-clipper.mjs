#!/usr/bin/env node
/**
 * scripts/pov-clipper.mjs
 * Generator klip meme/POV reaksi 1:1 (gaya white header bar) untuk Baybo (BAYBO13).
 * Tanpa npm install — cukup Node.js 20+, ffmpeg, ffprobe, dan .env eksisting.
 *
 * Contoh manual (tanpa kuota AI):
 *   node --env-file=.env scripts/pov-clipper.mjs "D:\video\raw.mp4" ^
 *     --start 12 --duration 15 ^
 *     --caption "Ketika seseorang ngasih tau bahwa ada yang suka sama lu" ^
 *     --label "Gw yang takut kege'eran:" ^
 *     --bgm "D:\audio\galau.mp3" --wm "BAYBO13"
 *
 * Contoh otomatis AI (Groq Whisper + Gemini generate hook POV & label):
 *   node --env-file=.env scripts/pov-clipper.mjs "D:\video\raw.mp4" ^
 *     --cam-crop 480:360:1400:680 --bgm "D:\audio\galau.mp3" --send-tg
 *
 * Contoh efek ghost B&W overlay (pakai klip sendiri atau klip lain):
 *   node --env-file=.env scripts/pov-clipper.mjs "D:\video\raw.mp4" ^
 *     --ghost "D:\video\sedih.mp4" --ghost-start 4.5 --ghost-dur 6.5 --ghost-side left
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// ============================================================
// KONFIGURASI UTAMA
// ============================================================
const CONFIG = {
  // Model API (menyesuaikan .env dari fbpro-clipper.mjs)
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  fallbackModels: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
  maxRetriesPerModel: 2,

  whisper: {
    model: "whisper-large-v3",
    language: "id",
    responseFormat: "verbose_json",
    timestampGranularities: ["word", "segment"],
    prompt:
      "Transkrip bahasa Indonesia santai streamer gaming / reaksi: gw, lu, anjir, kocak, mampus, baper, galau, santai.",
    maxNoSpeechProb: 0.6,
    minAvgLogprob: -1.0,
  },

  // Kanvas output (referensi asli 576x576 @ 30fps, di-upscale rapi ke 1080x1080)
  squareSize: 1080,
  verticalWidth: 1080,
  verticalHeight: 1920,
  fps: 30,

  // Branding
  watermark: process.env.BAYBO_WATERMARK || "BAYBO13",
  watermarkFontSize: 26,
  watermarkColor: "white@0.50",
  watermarkMarginX: 34,
  watermarkMarginBottom: 28,

  // Desain header putih polos (proporsi identik referensi 26% - 31%)
  header: {
    bgColor: "0xFFFFFF",
    textColor: "black",
    maxLines: 3,
    targetFontSize: 52, // ~4.8% dari 1080px
    minFontSize: 40,
    charWidthFactor: 0.54, // estimasi lebar rata-rata huruf Arial Bold
    maxTextWidthPx: 920, // margin kiri-kanan >= 80px (~7.4%)
    padTop2Lines: 78,
    padBottom2Lines: 78,
    padTop3Lines: 67,
    padBottom3Lines: 67,
    padTop1Line: 64,
    padBottom1Line: 64,
    lineStepRatio: 1.42, // jarak antar baris ~74px di fontSize 52
    minBarHeightRatio: 0.22,
    maxBarHeightRatio: 0.36,
  },

  // Label POV opsional di kiri atas area video (tanpa pill box)
  subLabel: {
    fontSize: 40,
    color: "white",
    marginX: 54,
    marginTop: 50, // jarak dari batas bawah header putih
    maxCharsPerLine: 16,
    lineStepRatio: 1.24,
    shadowColor: "black@0.78",
    shadowX: 2,
    shadowY: 2,
  },

  // Efek ghost B&W opsional
  ghost: {
    defaultOpacity: 0.38,
    defaultFadeSec: 0.6,
    defaultSide: "left", // "left" | "right"
    widthRatio: 0.56,
  },

  // Audio
  audio: {
    bgmVolume: 0.16,
    bgmFadeInSec: 0.4,
    bgmFadeOutSec: 1.2,
    normalizeLoudness: true,
    targetLufs: -16,
  },

  // Sensor kata kasar ringan (aktif jika --censor-auto atau --censor diisi)
  censorPadBefore: 0.0,
  censorPadAfter: 0.06,
  maxAutoCensorSec: 0.75,
  censorWords: [
    "anjing", "anjir", "anjay", "anj", "babi", "bangsat",
    "goblok", "goblog", "tolol", "kontol", "memek", "jembut",
    "pepek", "ngentot", "pantek", "jancok", "jancuk", "cok",
    "asu", "peler", "bego", "tai", "setan", "kampret",
  ],

  outputDir: path.resolve("output"),
  sampleFrames: 6,
  defaultAspect: "1x1", // "1x1" | "9x16"

  fontCandidates: [
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "C:\\Windows\\Fonts\\segoeuib.ttf",
    "C:\\Windows\\Fonts\\calibrib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
  ],
};

// ============================================================
// PARSER ARGUMEN CLI
// ============================================================
function parseArgs(argv) {
  const args = {
    input: null,
    output: null,
    start: 0,
    duration: null,
    aspect: CONFIG.defaultAspect,
    camCrop: null, // "w:h:x:y"
    caption: null, // override header putih
    label: null, // override sub-label kiri atas (isi "" untuk matikan)
    wm: CONFIG.watermark,
    bgm: null,
    bgmVol: CONFIG.audio.bgmVolume,
    muteSrc: false,
    noNorm: false,
    ghost: null, // path video lain atau "self"
    ghostStart: null, // detik relatif klip
    ghostDur: null, // detik
    ghostOpacity: CONFIG.ghost.defaultOpacity,
    ghostSide: CONFIG.ghost.defaultSide,
    censor: null, // "a-b,c-d"
    censorAuto: false,
    noAi: false,
    noLabel: false,
    autoTrim: false,
    savePreview: false,
    sendTg: false,
    keepTemp: false,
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
    const key = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
    const nextVal = () => (eqIdx !== -1 ? token.slice(eqIdx + 1) : argv[++i]);

    switch (key) {
      case "help":
      case "h":
        args.help = true;
        break;
      case "output":
      case "o":
        args.output = nextVal();
        break;
      case "start":
        args.start = Number(nextVal()) || 0;
        break;
      case "duration":
      case "dur":
        args.duration = Number(nextVal());
        break;
      case "aspect":
        args.aspect = String(nextVal() || "1x1").toLowerCase().replace(":", "x");
        break;
      case "cam-crop":
        args.camCrop = String(nextVal() || "").trim() || null;
        break;
      case "caption":
      case "title":
        args.caption = String(nextVal() ?? "");
        break;
      case "label":
        args.label = String(nextVal() ?? "");
        break;
      case "wm":
        args.wm = String(nextVal() ?? "");
        break;
      case "bgm":
        args.bgm = String(nextVal() || "").trim() || null;
        break;
      case "bgm-vol":
        args.bgmVol = Math.max(0, Math.min(1, Number(nextVal()) || CONFIG.audio.bgmVolume));
        break;
      case "mute-src":
        args.muteSrc = true;
        break;
      case "no-norm":
        args.noNorm = true;
        break;
      case "ghost":
        args.ghost = String(nextVal() || "").trim() || null;
        break;
      case "ghost-start":
        args.ghostStart = Number(nextVal());
        break;
      case "ghost-dur":
        args.ghostDur = Number(nextVal());
        break;
      case "ghost-opacity":
        args.ghostOpacity = Math.max(0.05, Math.min(0.9, Number(nextVal()) || CONFIG.ghost.defaultOpacity));
        break;
      case "ghost-side":
        args.ghostSide = String(nextVal() || "left").toLowerCase() === "right" ? "right" : "left";
        break;
      case "censor":
        args.censor = String(nextVal() || "").trim() || null;
        break;
      case "censor-auto":
        args.censorAuto = true;
        break;
      case "no-ai":
        args.noAi = true;
        break;
      case "no-label":
        args.noLabel = true;
        break;
      case "auto-trim":
        args.autoTrim = true;
        break;
      case "save-preview":
        args.savePreview = true;
        break;
      case "send-tg":
        args.sendTg = true;
        break;
      case "keep-temp":
        args.keepTemp = true;
        break;
      default:
        throw new Error(`Argumen tidak dikenal: --${key}. Jalankan dengan --help untuk bantuan.`);
    }
  }

  if (pos.length > 0) args.input = pos[0];
  if (args.aspect !== "1x1" && args.aspect !== "9x16") {
    throw new Error(`Nilai --aspect harus "1x1" atau "9x16" (bukan "${args.aspect}").`);
  }
  return args;
}

function printUsage() {
  console.log(`
Pemakaian:
  node --env-file=.env scripts/pov-clipper.mjs <input.mp4> [opsi]

Opsi utama:
  --start <detik>         Detik mulai potong (default: 0)
  --duration <detik>      Durasi klip (default: sisa video)
  --aspect 1x1|9x16       Rasio output (default: 1x1 = 1080x1080; 9x16 = letterbox hitam 1080x1920)
  --cam-crop w:h:x:y      Crop area facecam spesifik (opsional; default center-cover)
  --caption "..."         Override teks header putih (pakai "|" untuk pecah baris manual)
  --label "..."           Override label POV putih kiri atas (pakai "|" untuk baris baru)
  --no-label              Paksa tanpa label POV kiri atas
  --wm "..."              Watermark kiri bawah (default: BAYBO13; "" = tanpa watermark)
  --bgm <audio.mp3>       BGM musik tipis di belakang audio reaksi
  --bgm-vol <0-1>         Volume BGM (default: 0.16)
  --mute-src              Bisukan audio asli klip (hanya BGM)
  --no-norm               Matikan loudnorm audio asli
  --ghost <video|self>    Efek bayangan B&W transparan (ala reaksi ganda)
  --ghost-start <detik>   Mulai muncul ghost relatif awal klip
  --ghost-dur <detik>     Durasi tampil ghost
  --ghost-opacity <0-0.9> Opasitas ghost (default: 0.38)
  --ghost-side left|right Posisi ghost (default: left)
  --censor "a-b,c-d"      Mute rentang detik manual
  --censor-auto           Mute kata kasar otomatis lewat Groq Whisper
  --auto-trim             Otomatis pilih segmen 10-18s terbaik dari AI (jika video > 20s)
  --no-ai                 Skip Groq Whisper & Gemini (wajib isi --caption)
  --save-preview          Simpan 1 frame preview untuk cek koordinat --cam-crop lalu berhenti
  --send-tg               Kirim hasil .mp4 + caption ke Telegram (TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID)
  --keep-temp             Simpan folder temp kerja
  --output <path.mp4>     Path file output
`);
}

// ============================================================
// HELPER SHELL, FFPROBE, FFMPEG & ENV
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
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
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
      "-v", "error",
      "-select_streams", "a:0",
      "-show_entries", "stream=codec_type",
      "-of", "default=noprint_wrappers=1:nokey=1",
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

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getGeminiApiKeys() {
  const keys = [];
  if (process.env.GEMINI_API_KEYS) {
    keys.push(...process.env.GEMINI_API_KEYS.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean));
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
// TRANSKRIPSI GROQ WHISPER (OPSIONAL)
// ============================================================
function cleanTranscriptSegments(segments) {
  return (Array.isArray(segments) ? segments : [])
    .map((seg) => ({
      ...seg,
      start: Number(seg.start),
      end: Number(seg.end),
      text: String(seg.text || "").trim(),
      words: Array.isArray(seg.words) ? seg.words : [],
    }))
    .filter((seg) => {
      const dur = seg.end - seg.start;
      const noSpeech = Number(seg.no_speech_prob);
      const avgLogp = Number(seg.avg_logprob);
      if (!seg.text || !Number.isFinite(seg.start) || !Number.isFinite(seg.end) || dur <= 0) {
        return false;
      }
      if (Number.isFinite(noSpeech) && noSpeech >= CONFIG.whisper.maxNoSpeechProb && dur < 4) {
        return false;
      }
      if (Number.isFinite(avgLogp) && avgLogp < CONFIG.whisper.minAvgLogprob && seg.text.length < 25) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

async function transcribeWithGroq(audioWav) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || !audioWav || !fs.existsSync(audioWav)) return null;

  const stat = fs.statSync(audioWav);
  if (stat.size > 24 * 1024 * 1024) {
    console.warn("[WARN] Audio > 24 MB, skip Groq Whisper.");
    return null;
  }

  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob([fs.readFileSync(audioWav)], { type: "audio/wav" }),
      path.basename(audioWav)
    );
    form.append("model", CONFIG.whisper.model);
    form.append("language", CONFIG.whisper.language);
    form.append("response_format", CONFIG.whisper.responseFormat);
    form.append("prompt", CONFIG.whisper.prompt);
    form.append("temperature", "0");
    for (const g of CONFIG.whisper.timestampGranularities) {
      form.append("timestamp_granularities[]", g);
    }

    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = await res.json();
    const rawSegs = Array.isArray(data.segments) ? data.segments : [];
    const words = Array.isArray(data.words) ? data.words : [];
    const cleaned = cleanTranscriptSegments(rawSegs);
    return {
      text: String(data.text || cleaned.map((s) => s.text).join(" ")).trim(),
      segments: cleaned,
      words: words.length > 0 ? words : cleaned.flatMap((s) => s.words || []),
    };
  } catch (err) {
    console.warn(`[WARN] Groq Whisper gagal (${err.message}), lanjut ke Gemini multimodal.`);
    return null;
  }
}

// ============================================================
// ANALISIS & GENERATE HOOK POV DENGAN GEMINI
// ============================================================
function extractAnalysisAssets(clipPath, clipDur, workDir) {
  const hasAudio = hasAudioStream(clipPath);
  const audioWav = path.join(workDir, "audio_16k.wav");
  const audioMp3 = path.join(workDir, "audio_48k.mp3");

  if (hasAudio) {
    runCmd("ffmpeg", [
      "-y", "-i", clipPath,
      "-vn", "-ac", "1", "-ar", "16000",
      "-af", "highpass=f=120,lowpass=f=7500,dynaudnorm=f=150:g=11",
      "-c:a", "pcm_s16le", audioWav,
    ]);
    runCmd("ffmpeg", ["-y", "-i", audioWav, "-b:a", "48k", audioMp3]);
  }

  const frames = [];
  const count = CONFIG.sampleFrames;
  for (let i = 0; i < count; i++) {
    const t = Math.max(0, Math.min(clipDur - 0.1, ((i + 0.5) / count) * clipDur));
    const framePath = path.join(workDir, `frame_${i + 1}.jpg`);
    runCmd("ffmpeg", [
      "-y", "-ss", t.toFixed(2), "-i", clipPath,
      "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "6",
      framePath,
    ]);
    if (fs.existsSync(framePath)) frames.push({ path: framePath, time: t });
  }

  return {
    audioWav: hasAudio && fs.existsSync(audioWav) ? audioWav : null,
    audioMp3: hasAudio && fs.existsSync(audioMp3) ? audioMp3 : null,
    frames,
  };
}

function buildPovPrompt(clipDur, transcriptText, allowAutoTrim) {
  const txBlock = transcriptText
    ? `\nTranskrip ucapan di klip:\n"${transcriptText}"\n`
    : "\n(Tidak ada transkrip terpisah — analisis langsung dari audio & ekspresi frame.)\n";

  const trimRule = allowAutoTrim
    ? `5. Karena klip > 20 detik, pilih 1 segmen reaksi terbaik berdurasi 10-18 detik lewat field "best_start" dan "best_end" (angka detik di antara 0 sampai ${clipDur.toFixed(1)}).`
    : `5. Isi "best_start": 0 dan "best_end": ${clipDur.toFixed(1)}.`;

  return `Kamu editor konten meme/POV relatable Indonesia untuk TikTok & Reels (style clean white header bar).
Analisis audio dan ekspresi wajah pada frame klip berdurasi ${clipDur.toFixed(2)} detik ini.
${txBlock}
Buat hook POV yang NYAMBUNG dengan ekspresi wajah / nada suara / momen di klip!

Gaya referensi (WAJIB TIRU POLA INI):
- "Ketika ngeliat orang yang selama ini lu deketin, tiba-tiba ngepost foto pacarnya" (sub_label: "")
- "Ketika seseorang ngasih tau bahwa ada yang suka sama lu" (sub_label: "Gw yang takut kege'eran:")
- "Ketika lu yang hidupnya gak ngapa-ngapain, ngedenger omongan buruk tentang diri lu" (sub_label: "")

ATURAN KETAT:
1. "header_caption": sentence case natural (BUKAN ALL CAPS), wajib diawali kata "Ketika ", pakai bahasa santai sehari-hari ("lu", "gw", "gak"), 9-14 kata agar pas 2-3 baris di bar putih. TANPA tanda seru (!), TANPA emoji, TANPA klikbait ("VIRAL", "AUTO", "GILA").
2. "sub_label": teks POV pendek di kiri atas area video (3-5 kata diakhiri ":") HANYA jika benar-benar memperjelas sudut pandang (contoh: "Gw yang takut kege'eran:"). Jika header sudah jelas sendiri, WAJIB isi string kosong "".
3. "tiktok_caption": 1 kalimat pendek relatable + maksimal 4 hashtag relevan (#fyp #relate #pov).
4. "profanity": daftarkan kata kasar Indonesia yang terdengar di audio beserta detik start/end akurat.
${trimRule}

Balas HANYA JSON valid:
{
  "header_caption": "Ketika ...",
  "sub_label": "",
  "tiktok_caption": "... #fyp #relate #pov",
  "best_start": 0,
  "best_end": ${clipDur.toFixed(1)},
  "profanity": []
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

async function analyzeWithGemini(assets, clipDur, transcriptText, allowAutoTrim) {
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0) {
    throw new Error("GEMINI_API_KEY / GEMINI_API_KEYS belum diset di .env");
  }

  const parts = [{ text: buildPovPrompt(clipDur, transcriptText, allowAutoTrim) }];
  if (assets.audioMp3) {
    parts.push({
      inlineData: {
        mimeType: "audio/mp3",
        data: fs.readFileSync(assets.audioMp3).toString("base64"),
      },
    });
  }
  for (const frame of assets.frames) {
    parts.push({ text: `Frame detik ${frame.time.toFixed(1)}:` });
    parts.push({
      inlineData: {
        mimeType: "image/jpeg",
        data: fs.readFileSync(frame.path).toString("base64"),
      },
    });
  }

  const models = [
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
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let keyIdx = 0;
    let retries = 0;

    while (keyIdx < apiKeys.length) {
      let res;
      let raw = "";
      try {
        res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKeys[keyIdx],
          },
          body: bodyJson,
        });
        raw = await res.text();
      } catch (err) {
        lastErr = new Error(`${model} network error: ${err.message}`);
        retries++;
        if (retries >= CONFIG.maxRetriesPerModel) break;
        await sleep(2000 * retries);
        continue;
      }

      if (res.ok) {
        const data = JSON.parse(raw);
        const text = (data.candidates?.[0]?.content?.parts || [])
          .map((p) => p.text || "")
          .join("\n")
          .trim();
        if (!text) {
          lastErr = new Error(`${model} tidak mengembalikan teks.`);
          break;
        }
        console.log(`      Analisis Gemini sukses: ${model} (key #${keyIdx + 1})`);
        return extractJson(text);
      }

      lastErr = new Error(`Gemini (${model}) HTTP ${res.status}: ${raw.slice(0, 260)}`);
      if ([401, 403, 429].includes(res.status) || raw.includes("API_KEY_INVALID")) {
        keyIdx++;
        continue;
      }
      if ([500, 502, 503, 504].includes(res.status)) {
        retries++;
        if (retries < CONFIG.maxRetriesPerModel) {
          await sleep(2500 * retries);
          continue;
        }
        break;
      }
      throw lastErr;
    }
  }
  throw lastErr || new Error("Semua model/key Gemini gagal.");
}

// ============================================================
// WRAP TEKS & HITUNG GEOMETRI HEADER PUTIH DINAMIS
// ============================================================
function wrapBalancedLines(text, maxCharsPerLine, maxLines = 4) {
  const raw = String(text || "").trim();
  if (!raw) return [];
  // Hormati pemisah baris manual "|" atau "\n"
  if (raw.includes("|") || raw.includes("\n")) {
    return raw
      .split(/[|\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, maxLines);
  }

  const words = raw.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  if (raw.length <= maxCharsPerLine) return [raw];

  // Pilih jumlah baris minimal yg muat di maxCharsPerLine agar rapi & simetris
  const greedy = greedyWrap(words, maxCharsPerLine);
  const numLines = Math.min(maxLines, Math.max(1, greedy.length));

  // Bagi target panjang karakter per baris secara seimbang (hindari 1 kata yatim di akhir)
  const targetLen = raw.length / numLines;
  const lines = [];
  let cur = [];
  let curLen = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const remainingWords = words.length - i;
    const remainingLines = numLines - lines.length;
    const nextLen = cur.length === 0 ? w.length : curLen + 1 + w.length;

    if (
      cur.length > 0 &&
      remainingLines > 1 &&
      (nextLen > maxCharsPerLine || (nextLen > targetLen + 3 && remainingWords >= remainingLines))
    ) {
      lines.push(cur.join(" "));
      cur = [w];
      curLen = w.length;
    } else {
      cur.push(w);
      curLen = nextLen;
    }
  }
  if (cur.length > 0) lines.push(cur.join(" "));
  return lines;
}

function greedyWrap(words, maxChars) {
  const lines = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && next.length > maxChars) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function computeHeaderLayout(captionText, squareSize) {
  const H = CONFIG.header;
  const maxCharsBase = Math.floor(H.maxTextWidthPx / (H.targetFontSize * H.charWidthFactor));
  let lines = wrapBalancedLines(captionText, maxCharsBase, H.maxLines);

  // Jika masih kepanjangan per baris, kecilkan fontSize agar muat di maxTextWidthPx
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const estWidth = longest * H.targetFontSize * H.charWidthFactor;
  let fontSize = H.targetFontSize;
  if (estWidth > H.maxTextWidthPx) {
    fontSize = Math.max(H.minFontSize, Math.floor(H.maxTextWidthPx / (longest * H.charWidthFactor)));
  }

  // Re-wrap jika pakai fontSize minimum dan masih lebih lebar dari batas
  if (longest * fontSize * H.charWidthFactor > H.maxTextWidthPx && lines.length < H.maxLines) {
    const tighterMax = Math.floor(H.maxTextWidthPx / (fontSize * H.charWidthFactor));
    lines = wrapBalancedLines(captionText, tighterMax, H.maxLines);
  }
  const finalLongest = Math.max(1, ...lines.map((l) => l.length));
  if (finalLongest * fontSize * H.charWidthFactor > H.maxTextWidthPx) {
    fontSize = Math.max(30, Math.floor(H.maxTextWidthPx / (finalLongest * H.charWidthFactor)));
  }

  const lineCount = Math.max(1, lines.length);
  const lineStep = Math.round(fontSize * H.lineStepRatio);
  const padTop =
    lineCount <= 1 ? H.padTop1Line : lineCount === 2 ? H.padTop2Lines : H.padTop3Lines;
  const padBottom =
    lineCount <= 1 ? H.padBottom1Line : lineCount === 2 ? H.padBottom2Lines : H.padBottom3Lines;

  // Tinggi teks blok: baris ke-1..N masing-masing menempati glyph height ~ fontSize
  const textBlockH = (lineCount - 1) * lineStep + fontSize;
  let barH = padTop + textBlockH + padBottom;
  barH = Math.max(Math.round(squareSize * H.minBarHeightRatio), barH);
  barH = Math.min(Math.round(squareSize * H.maxBarHeightRatio), barH);
  barH = even(barH);

  // Pusatkan blok teks secara vertikal di dalam bar putih
  const startY = Math.round((barH - textBlockH) / 2);

  return {
    lines,
    fontSize,
    lineStep,
    barH,
    videoH: even(squareSize - barH),
    startY,
  };
}

// ============================================================
// COLLECT RANGE SENSOR KATA KASAR (OPSIONAL)
// ============================================================
function normalizeWord(word) {
  return String(word || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function collectCensorRanges(manualStr, whisperWords, geminiProfanity, clipDur, autoEnabled) {
  const ranges = [];

  if (manualStr) {
    for (const part of manualStr.split(",").map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
      if (m) {
        const s = Math.max(0, Number(m[1]));
        const e = Math.min(clipDur, Number(m[2]));
        if (e > s) ranges.push({ start: s, end: e });
      }
    }
    return mergeRanges(ranges);
  }

  if (!autoEnabled) return [];
  const dict = new Set(CONFIG.censorWords);

  for (const w of Array.isArray(whisperWords) ? whisperWords : []) {
    const clean = normalizeWord(w.word);
    if (dict.has(clean)) {
      const s = Math.max(0, Number(w.start) - CONFIG.censorPadBefore);
      const e = Math.min(clipDur, s + CONFIG.maxAutoCensorSec, Number(w.end) + CONFIG.censorPadAfter);
      if (e > s) ranges.push({ start: s, end: e });
    }
  }
  for (const p of Array.isArray(geminiProfanity) ? geminiProfanity : []) {
    const clean = normalizeWord(typeof p === "string" ? p : p.word);
    if (dict.has(clean)) {
      const rawStart = typeof p === "object" ? Number(p.start) : NaN;
      const rawEnd = typeof p === "object" ? Number(p.end) : NaN;
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
      const s = Math.max(0, rawStart - CONFIG.censorPadBefore);
      const e = Math.min(clipDur, s + CONFIG.maxAutoCensorSec, rawEnd + CONFIG.censorPadAfter);
      if (e > s) ranges.push({ start: s, end: e });
    }
  }

  return mergeRanges(ranges);
}

function mergeRanges(list) {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const prev = out[out.length - 1];
    if (prev && r.start <= prev.end + 0.08) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      out.push({ start: Number(r.start.toFixed(3)), end: Number(r.end.toFixed(3)) });
    }
  }
  return out;
}

// ============================================================
// BUILD FFMPEG FILTER GRAPH
// ============================================================
function buildFilterGraph({
  aspect,
  squareSize,
  headerLayout,
  labelLines,
  hasFont,
  hasWm,
  camCrop,
  clipDur,
  hasSrcAudio,
  muteSrc,
  normalizeLoudness,
  bgmInputIdx,
  bgmVol,
  ghostInputIdx,
  ghostStart,
  ghostDur,
  ghostOpacity,
  ghostSide,
  censorRanges,
}) {
  const f = (n) => Number(n).toFixed(3);
  const parts = [];
  const W = squareSize;
  const { barH, videoH, fontSize, lineStep, startY, lines } = headerLayout;

  // 1) Base video facecam di area bawah
  const srcSteps = [`setpts=PTS-STARTPTS`, `fps=${CONFIG.fps}`, `setsar=1`];
  if (camCrop) srcSteps.push(`crop=${camCrop}`);
  srcSteps.push(`scale=${W}:${videoH}:force_original_aspect_ratio=increase`);
  srcSteps.push(`crop=${W}:${videoH}:(iw-${W})/2:(ih-${videoH})/2`);
  parts.push(`[0:v]${srcSteps.join(",")}[vbot_raw]`);

  let vBotTag = "[vbot_raw]";

  // 2) Efek ghost B&W opsional (hanya aktif jika --ghost dipakai)
  if (ghostInputIdx !== null && ghostDur > 0.2) {
    const gW = even(W * CONFIG.ghost.widthRatio);
    const gH = videoH;
    const fadeSec = Math.min(CONFIG.ghost.defaultFadeSec, ghostDur / 3);
    const gX = ghostSide === "right" ? W - gW : 0;
    const fadeOutSt = Math.max(0, ghostDur - fadeSec);

    parts.push(
      `[${ghostInputIdx}:v]trim=0:${f(ghostDur)},setpts=PTS-STARTPTS,fps=${CONFIG.fps},setsar=1,` +
        `scale=${gW}:${gH}:force_original_aspect_ratio=increase,crop=${gW}:${gH}:(iw-${gW})/2:(ih-${gH})/2,` +
        `hue=s=0,eq=contrast=1.08:brightness=-0.02,format=yuva420p,` +
        `colorchannelmixer=aa=${f(ghostOpacity)},` +
        `fade=t=in:st=0:d=${f(fadeSec)}:alpha=1,` +
        `fade=t=out:st=${f(fadeOutSt)}:d=${f(fadeSec)}:alpha=1,` +
        `setpts=PTS-STARTPTS+${f(ghostStart)}/TB[vghost]`
    );
    parts.push(
      `${vBotTag}[vghost]overlay=x=${gX}:y=0:eof_action=pass:enable='between(t,${f(ghostStart)},${f(ghostStart + ghostDur)})'[vbot_g]`
    );
    vBotTag = "[vbot_g]";
  }

  // 3) Bar putih polos di atas + vstack
  parts.push(`color=c=${CONFIG.header.bgColor}:s=${W}x${barH}:r=${CONFIG.fps}:d=${f(clipDur)},setsar=1[vtop]`);
  parts.push(`[vtop]${vBotTag}vstack=inputs=2[vbase]`);

  // 4) Drawtext: header hitam rata tengah, label POV kiri atas, watermark kiri bawah
  const drawSteps = [];
  if (hasFont) {
    lines.forEach((_, idx) => {
      const y = startY + idx * lineStep;
      drawSteps.push(
        `drawtext=fontfile=font.ttf:textfile=hdr_${idx + 1}.txt:expansion=none:reload=0:` +
          `fontsize=${fontSize}:fontcolor=${CONFIG.header.textColor}:x=(w-text_w)/2:y=${y}`
      );
    });

    if (labelLines.length > 0) {
      const lblStep = Math.round(CONFIG.subLabel.fontSize * CONFIG.subLabel.lineStepRatio);
      labelLines.forEach((_, idx) => {
        const ly = barH + CONFIG.subLabel.marginTop + idx * lblStep;
        drawSteps.push(
          `drawtext=fontfile=font.ttf:textfile=lbl_${idx + 1}.txt:expansion=none:reload=0:` +
            `fontsize=${CONFIG.subLabel.fontSize}:fontcolor=${CONFIG.subLabel.color}:` +
            `shadowcolor=${CONFIG.subLabel.shadowColor}:shadowx=${CONFIG.subLabel.shadowX}:shadowy=${CONFIG.subLabel.shadowY}:` +
            `x=${CONFIG.subLabel.marginX}:y=${ly}`
        );
      });
    }

    if (hasWm) {
      drawSteps.push(
        `drawtext=fontfile=font.ttf:textfile=wm.txt:expansion=none:reload=0:` +
          `fontsize=${CONFIG.watermarkFontSize}:fontcolor=${CONFIG.watermarkColor}:` +
          `shadowcolor=black@0.45:shadowx=1:shadowy=1:` +
          `x=${CONFIG.watermarkMarginX}:y=h-th-${CONFIG.watermarkMarginBottom}`
      );
    }
  }

  if (drawSteps.length > 0) {
    parts.push(`[vbase]${drawSteps.join(",")}[vsquare]`);
  } else {
    parts.push(`[vbase]null[vsquare]`);
  }

  // 5) Opsional letterbox hitam 9:16 (1080x1920)
  if (aspect === "9x16") {
    const padY = even((CONFIG.verticalHeight - W) / 2);
    parts.push(`[vsquare]pad=${CONFIG.verticalWidth}:${CONFIG.verticalHeight}:0:${padY}:black[vout]`);
  } else {
    parts.push(`[vsquare]null[vout]`);
  }

  // 6) Audio: asli (+ opsional mute/sensor/norm) + opsional BGM bed tipis
  const A_FMT = "aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";
  const mixInputs = [];

  if (hasSrcAudio && !muteSrc) {
    const aSteps = [`atrim=0:${f(clipDur)}`, `asetpts=PTS-STARTPTS`, A_FMT];
    for (const r of censorRanges) {
      aSteps.push(`volume=enable='between(t,${f(r.start)},${f(r.end)})':volume=0`);
    }
    if (normalizeLoudness) {
      aSteps.push(`loudnorm=I=${CONFIG.audio.targetLufs}:TP=-1.5:LRA=11`);
    }
    parts.push(`[0:a]${aSteps.join(",")}[asrc]`);
    mixInputs.push("[asrc]");
  } else if (bgmInputIdx === null) {
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${f(clipDur)}[asilent]`);
    mixInputs.push("[asilent]");
  }

  if (bgmInputIdx !== null) {
    const fi = Math.min(CONFIG.audio.bgmFadeInSec, clipDur / 3);
    const fo = Math.min(CONFIG.audio.bgmFadeOutSec, clipDur / 3);
    const foSt = Math.max(0, clipDur - fo);
    parts.push(
      `[${bgmInputIdx}:a]atrim=0:${f(clipDur)},asetpts=PTS-STARTPTS,${A_FMT},` +
        `volume=${f(bgmVol)},afade=t=in:st=0:d=${f(fi)},afade=t=out:st=${f(foSt)}:d=${f(fo)}[abgm]`
    );
    mixInputs.push("[abgm]");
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
// KIRIM HASIL KE TELEGRAM (OPSIONAL --send-tg)
// ============================================================
async function sendToTelegram(videoPath, captionText) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn("[WARN] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID belum diset di .env, skip kirim Telegram.");
    return;
  }
  const stat = fs.statSync(videoPath);
  if (stat.size > 49 * 1024 * 1024) {
    console.warn("[WARN] File > 49 MB, melebihi batas Bot API Telegram standar.");
    return;
  }

  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("caption", captionText.slice(0, 1024));
  form.append("supports_streaming", "true");
  form.append(
    "video",
    new Blob([fs.readFileSync(videoPath)], { type: "video/mp4" }),
    path.basename(videoPath)
  );

  const res = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    throw new Error(`Telegram sendVideo HTTP ${res.status}: ${(await res.text()).slice(0, 250)}`);
  }
  console.log("[TELEGRAM] Video berhasil dikirim!");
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
  if (args.bgm && !fs.existsSync(path.resolve(args.bgm))) {
    throw new Error(`File BGM tidak ditemukan: ${args.bgm}`);
  }
  if (args.ghost && args.ghost !== "self" && !fs.existsSync(path.resolve(args.ghost))) {
    throw new Error(`File ghost video tidak ditemukan: ${args.ghost}`);
  }

  const srcDur = probeDuration(inputAbs);
  if (srcDur <= 0) throw new Error(`Gagal membaca durasi video: ${inputAbs}`);

  fs.mkdirSync(CONFIG.outputDir, { recursive: true });
  const slug = timestampSlug();
  const baseSlug = sanitizeSlug(path.basename(inputAbs, path.extname(inputAbs)));

  if (args.savePreview) {
    const previewPath = path.join(CONFIG.outputDir, `${slug}_${baseSlug}_preview.jpg`);
    const previewStart = Math.max(0, Math.min(srcDur - 0.1, args.start));
    const previewAvailable = args.duration
      ? Math.min(args.duration, srcDur - previewStart)
      : srcDur - previewStart;
    const t = previewStart + Math.max(0, previewAvailable / 2);
    const previewArgs = ["-y", "-ss", t.toFixed(2), "-i", inputAbs];
    if (args.camCrop) {
      previewArgs.push("-vf", `crop=${args.camCrop},scale=${CONFIG.squareSize}:${CONFIG.squareSize}:force_original_aspect_ratio=increase,crop=${CONFIG.squareSize}:${CONFIG.squareSize}`);
    }
    previewArgs.push("-frames:v", "1", "-q:v", "3", previewPath);
    runCmd("ffmpeg", previewArgs);
    console.log(`[PREVIEW] Tersimpan di: ${previewPath}`);
    console.log("Cek koordinat wajah lalu jalankan ulang dengan --cam-crop w:h:x:y");
    return;
  }

  if (args.noAi && !args.caption) {
    throw new Error("Mode --no-ai mewajibkan --caption \"Ketika ...\"");
  }

  const workDir = path.join(CONFIG.outputDir, `_tmp_pov_${slug}_${baseSlug}`);
  fs.mkdirSync(workDir, { recursive: true });

  const outMp4 = args.output
    ? path.resolve(args.output)
    : path.join(CONFIG.outputDir, `${slug}_${baseSlug}_pov_${args.aspect}.mp4`);
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  const outTxt = outMp4.replace(/\.[^.]+$/, ".txt");

  try {
    // [1/4] Potong awal sesuai --start / --duration
    let startSec = Math.max(0, Math.min(srcDur - 0.5, args.start));
    let reqDur =
      Number.isFinite(args.duration) && args.duration > 0 ? args.duration : srcDur - startSec;
    let cutDur = Math.max(1, Math.min(srcDur - startSec, reqDur));

    const clipPath = path.join(workDir, "clip.mp4");
    console.log(`[1/4] Potong klip mentah (${startSec.toFixed(2)}s, durasi ${cutDur.toFixed(2)}s)...`);
    runCmd("ffmpeg", [
      "-y", "-ss", startSec.toFixed(3), "-i", inputAbs, "-t", cutDur.toFixed(3),
      "-map", "0:v:0", "-map", "0:a?",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-avoid_negative_ts", "make_zero", clipPath,
    ]);

    let clipDur = probeDuration(clipPath) || cutDur;
    let hasSrcAudio = hasAudioStream(clipPath);

    // [2/4] Analisis AI (opsional — skip jika --caption diisi dan tidak perlu sensor otomatis / auto-trim)
    const needAi =
      !args.noAi &&
      (!args.caption || args.censorAuto || (args.autoTrim && clipDur > 20));

    let whisperRes = null;
    let analysis = {
      header_caption: "",
      sub_label: "",
      tiktok_caption: "",
      best_start: 0,
      best_end: clipDur,
      profanity: [],
    };

    if (needAi) {
      console.log("[2/4] Ekstrak audio/frame & buat hook POV dengan AI...");
      const assets = extractAnalysisAssets(clipPath, clipDur, workDir);
      if (hasSrcAudio && assets.audioWav) {
        whisperRes = await transcribeWithGroq(assets.audioWav);
        if (whisperRes?.text) {
          console.log(`      Whisper OK (${whisperRes.text.slice(0, 80)}${whisperRes.text.length > 80 ? "..." : ""})`);
        }
      }
      const needGemini = !args.caption || (args.autoTrim && clipDur > 20);
      if (needGemini) {
        analysis = await analyzeWithGemini(
          assets,
          clipDur,
          whisperRes?.text || "",
          args.autoTrim && clipDur > 20
        );
      }
    } else {
      console.log("[2/4] Pakai caption manual (skip panggilan AI).");
    }

    // Jika AI menyarankan trim segmen reaksi terbaik
    if (args.autoTrim && clipDur > 20) {
      const bStart = Math.max(0, Number(analysis.best_start) || 0);
      const bEnd = Math.min(clipDur, Number(analysis.best_end) || clipDur);
      if (bEnd - bStart >= 8 && bEnd - bStart < clipDur - 1) {
        const trimmedPath = path.join(workDir, "clip_trimmed.mp4");
        console.log(`      Auto-trim AI: ${bStart.toFixed(1)}s - ${bEnd.toFixed(1)}s (${(bEnd - bStart).toFixed(1)}s)`);
        runCmd("ffmpeg", [
          "-y", "-ss", bStart.toFixed(3), "-i", clipPath, "-t", (bEnd - bStart).toFixed(3),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
          "-avoid_negative_ts", "make_zero", trimmedPath,
        ]);
        fs.renameSync(trimmedPath, clipPath);
        clipDur = probeDuration(clipPath) || (bEnd - bStart);
        hasSrcAudio = hasAudioStream(clipPath);
        if (whisperRes) {
          whisperRes.words = (whisperRes.words || [])
            .map((w) => ({
              ...w,
              start: Number(w.start) - bStart,
              end: Number(w.end) - bStart,
            }))
            .filter((w) => w.end > 0 && w.start < clipDur)
            .map((w) => ({
              ...w,
              start: Math.max(0, w.start),
              end: Math.min(clipDur, w.end),
            }));
          whisperRes.segments = (whisperRes.segments || [])
            .map((seg) => ({
              ...seg,
              start: Number(seg.start) - bStart,
              end: Number(seg.end) - bStart,
            }))
            .filter((seg) => seg.end > 0 && seg.start < clipDur)
            .map((seg) => ({
              ...seg,
              start: Math.max(0, seg.start),
              end: Math.min(clipDur, seg.end),
            }));
        }
        if (Array.isArray(analysis.profanity)) {
          analysis.profanity = analysis.profanity
            .map((p) => ({
              ...p,
              start: Number(p.start) - bStart,
              end: Number(p.end) - bStart,
            }))
            .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > 0 && p.start < clipDur)
            .map((p) => ({
              ...p,
              start: Math.max(0, p.start),
              end: Math.min(clipDur, p.end),
            }));
        }
      }
    }

    // [3/4] Susun header, sub-label, watermark, censor, & filter FFmpeg
    const finalCaption = (args.caption !== null ? args.caption : analysis.header_caption || "")
      .replace(/\p{Extended_Pictographic}/gu, "")
      .replace(/[^\S\n]+/g, " ")
      .trim();
    if (!finalCaption) throw new Error("Header caption kosong. Cek output Gemini atau isi --caption.");

    const rawLabel = args.noLabel
      ? ""
      : args.label !== null
        ? args.label.trim()
        : String(analysis.sub_label || "").trim();

    const headerLayout = computeHeaderLayout(finalCaption, CONFIG.squareSize);
    const labelLines = rawLabel
      ? wrapBalancedLines(rawLabel, CONFIG.subLabel.maxCharsPerLine, 3)
      : [];

    console.log(`[3/4] Susun layout (${headerLayout.lines.length} baris, bar ${headerLayout.barH}px, video ${headerLayout.videoH}px)...`);
    headerLayout.lines.forEach((l, i) => console.log(`      H${i + 1}: ${l}`));
    if (labelLines.length) console.log(`      Label: ${labelLines.join(" / ")}`);

    const fontSrc = pickBoldFont();
    const hasFont = Boolean(fontSrc);
    if (!hasFont) console.warn("[WARN] Font bold tidak ditemukan, teks tidak akan dirender.");
    else fs.copyFileSync(fontSrc, path.join(workDir, "font.ttf"));

    headerLayout.lines.forEach((line, idx) => {
      fs.writeFileSync(path.join(workDir, `hdr_${idx + 1}.txt`), line, "utf8");
    });
    labelLines.forEach((line, idx) => {
      fs.writeFileSync(path.join(workDir, `lbl_${idx + 1}.txt`), line, "utf8");
    });
    if (args.wm) fs.writeFileSync(path.join(workDir, "wm.txt"), args.wm, "utf8");

    const censorRanges = collectCensorRanges(
      args.censor,
      whisperRes?.words,
      analysis.profanity,
      clipDur,
      args.censorAuto
    );
    if (censorRanges.length > 0) {
      console.log(`      Mute sensor (${censorRanges.length}): ${censorRanges.map((r) => `${r.start}-${r.end}`).join(", ")}`);
    }

    // Input FFmpeg dinamis
    const ffmpegArgs = ["-y", "-i", "clip.mp4"];
    let nextIdx = 1;

    let bgmInputIdx = null;
    if (args.bgm) {
      const bgmAbs = path.resolve(args.bgm);
      ffmpegArgs.push("-stream_loop", "-1", "-i", bgmAbs);
      bgmInputIdx = nextIdx++;
    }

    let ghostInputIdx = null;
    let ghostStart = 0;
    let ghostDur = 0;
    if (args.ghost) {
      const ghostAbs = args.ghost === "self" ? "clip.mp4" : path.resolve(args.ghost);
      const gSrcDur = args.ghost === "self" ? clipDur : probeDuration(ghostAbs);
      ghostStart =
        Number.isFinite(args.ghostStart) && args.ghostStart >= 0
          ? Math.min(clipDur - 0.5, args.ghostStart)
          : Math.max(0, clipDur * 0.35);
      const maxAvail = Math.max(0, clipDur - ghostStart);
      const reqGhostDur =
        Number.isFinite(args.ghostDur) && args.ghostDur > 0 ? args.ghostDur : maxAvail;
      ghostDur = Math.min(maxAvail, reqGhostDur, gSrcDur || maxAvail);

      if (ghostDur > 0.3) {
        ffmpegArgs.push("-i", ghostAbs);
        ghostInputIdx = nextIdx++;
      }
    }

    const filterGraph = buildFilterGraph({
      aspect: args.aspect,
      squareSize: CONFIG.squareSize,
      headerLayout,
      labelLines,
      hasFont,
      hasWm: Boolean(args.wm),
      camCrop: args.camCrop,
      clipDur,
      hasSrcAudio,
      muteSrc: args.muteSrc,
      normalizeLoudness: !args.noNorm,
      bgmInputIdx,
      bgmVol: args.bgmVol,
      ghostInputIdx,
      ghostStart,
      ghostDur,
      ghostOpacity: args.ghostOpacity,
      ghostSide: args.ghostSide,
      censorRanges,
    });
    fs.writeFileSync(path.join(workDir, "filter.txt"), filterGraph, "utf8");

    // [4/4] Render final
    console.log(`[4/4] Render (${args.aspect}, ${clipDur.toFixed(2)}s) -> ${outMp4}...`);
    const filterFlag = getFfmpegFilterScriptFlag();
    ffmpegArgs.push(
      filterFlag, "filter.txt",
      "-map", "[vout]",
      "-map", "[aout]",
      "-t", clipDur.toFixed(3),
      "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-movflags", "+faststart",
      outMp4
    );

    runCmd("ffmpeg", ffmpegArgs, { cwd: workDir });

    const captionOut = [
      finalCaption,
      analysis.tiktok_caption || `${finalCaption} #fyp #relate #pov`,
    ]
      .filter(Boolean)
      .join("\n\n");
    fs.writeFileSync(outTxt, captionOut + "\n", "utf8");

    console.log("\nSELESAI!");
    console.log(`Video   : ${outMp4}`);
    console.log(`Caption : ${outTxt}`);

    if (args.sendTg) {
      await sendToTelegram(outMp4, analysis.tiktok_caption || finalCaption);
    }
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