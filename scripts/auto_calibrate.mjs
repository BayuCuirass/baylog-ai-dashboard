/**
 * D:\ai\scripts\auto_calibrate.mjs
 * Deteksi otomatis posisi facecam & layout pakai Gemini Vision + cache per channel/segmen.
 * Zero npm deps (Node 20+ + ffmpeg/ffprobe di PATH).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function parseTimeToSec(v) {
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const p = s.split(":").map(Number);
  if (p.some((x) => !Number.isFinite(x))) return NaN;
  return p.length === 2 ? p[0] * 60 + p[1] : p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : NaN;
}

function getDuration(filePath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
    { encoding: "utf8" }
  ).trim();
  return Number(out) || 0;
}

function extractFrames(videoPath, startSec, endSec) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "autocal_"));
  const parts = [];
  const dur = Math.max(1, endSec - startSec);
  const ratios = [0.2, 0.5, 0.8];

  try {
    ratios.forEach((r, idx) => {
      const ts = startSec + dur * r;
      const out = path.join(tmpDir, `s_${idx}.jpg`);
      execFileSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-ss", ts.toFixed(2),
        "-i", videoPath,
        "-frames:v", "1",
        "-vf", "scale=1280:-2",
        "-q:v", "5",
        out
      ]);
      if (fs.existsSync(out)) {
        const buf = fs.readFileSync(out);
        if (buf.length > 0) {
          parts.push({ text: `Frame ${idx + 1} pada ${ts.toFixed(1)}s` });
          parts.push({ inlineData: { mimeType: "image/jpeg", data: buf.toString("base64") } });
        }
      }
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return parts;
}

async function detectWithGemini(apiKey, frameParts) {
  const prompt = `Analisis 3 frame livestream ini untuk menentukan layout klip vertikal (9:16).
Cari HANYA kotak overlay webcam wajah streamer sungguhan (BUKAN karakter game, potret/lukisan di dalam game, atau kotak chat).

Kembalikan HANYA JSON:
{
  "layout_mode": "split_facecam" | "full_cam" | "dual_cam" | "no_cam_gameplay",
  "has_facecam": boolean,
  "facecam_box_1000": [ymin, xmin, ymax, xmax],
  "facecam_position": "top-left" | "top-right" | "bottom-left" | "bottom-right" | "center" | "none",
  "confidence": number,
  "reason": "1 kalimat singkat"
}
Catatan koordinat: skala 0-1000 relatif ke frame penuh. Jika tidak ada overlay webcam kecil yang jelas (mis. full-cam ngobrol, dual-cam OmeTV, atau gameplay tanpa kamera), isi has_facecam=false dan facecam_box_1000=[0,0,0,0].`;

  let lastErr = null;
  for (const model of MODELS) {
    try {
      const res = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }, ...frameParts] }],
            generationConfig: { responseMimeType: "application/json" }
          })
        }
      );
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} (${model}): ${(await res.text()).slice(0, 200)}`);
        continue;
      }
      const data = await res.json();
      const raw = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
      return { model, parsed: JSON.parse(cleaned) };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gagal deteksi facecam.");
}

function normalizeBox(box1000) {
  if (!Array.isArray(box1000) || box1000.length !== 4) return null;
  const [ymin, xmin, ymax, xmax] = box1000.map(Number);
  if ([ymin, xmin, ymax, xmax].some((v) => !Number.isFinite(v))) return null;
  const x = clamp(xmin / 1000, 0, 1);
  const y = clamp(ymin / 1000, 0, 1);
  const w = clamp((xmax - xmin) / 1000, 0, 1 - x);
  const h = clamp((ymax - ymin) / 1000, 0, 1 - y);
  // Validasi ukuran overlay webcam masuk akal (bukan kotak chat tipis atau layar penuh)
  if (w < 0.08 || h < 0.10 || w > 0.55 || h > 0.65) return null;
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4))
  };
}

function parseArgs(argv) {
  const o = { video: null, range: null, cacheKey: null, refresh: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--video") o.video = argv[++i];
    else if (a === "--range") o.range = argv[++i];
    else if (a === "--cache-key") o.cacheKey = argv[++i];
    else if (a === "--refresh") o.refresh = true;
  }
  return o;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY kosong. Jalankan dengan --env-file=.env");
  if (!opts.video || !fs.existsSync(opts.video)) throw new Error("--video wajib menunjuk ke file lokal yang ada.");

  const cacheDir = path.join(process.cwd(), "presets", "auto");
  const cachePath = opts.cacheKey ? path.join(cacheDir, `${opts.cacheKey.replace(/[^a-z0-9_-]/gi, "_")}.json`) : null;

  if (cachePath && !opts.refresh && fs.existsSync(cachePath)) {
    const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    console.log("[CACHE HIT]", cachePath);
    console.log(JSON.stringify(cached, null, 2));
    return;
  }

  const dur = getDuration(opts.video);
  let start = 0;
  let end = dur;
  if (opts.range && opts.range.includes("-")) {
    const [s, e] = opts.range.split("-").map(parseTimeToSec);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
      start = clamp(s, 0, Math.max(0, dur - 2));
      end = clamp(e, start + 1, dur);
    }
  }

  const frameParts = extractFrames(opts.video, start, end);
  if (frameParts.length === 0) throw new Error("Gagal mengambil frame sampel.");

  const { model, parsed } = await detectWithGemini(apiKey, frameParts);
  const box = parsed.has_facecam ? normalizeBox(parsed.facecam_box_1000) : null;
  const recommendedLayout = box && parsed.layout_mode === "split_facecam" ? "split" : "full";

  const result = {
    model,
    layout_mode: parsed.layout_mode,
    recommended_layout: recommendedLayout,
    has_facecam: Boolean(box),
    facecam_position: box ? parsed.facecam_position : "none",
    facecam: box,
    confidence: Number(parsed.confidence) || 0,
    reason: parsed.reason || "",
    sample_range: `${start.toFixed(1)}s-${end.toFixed(1)}s`
  };

  if (cachePath) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(result, null, 2), "utf8");
  }

  console.log(JSON.stringify(result, null, 2));
  if (recommendedLayout === "split" && box) {
    console.log(`\nRekomendasi flag: --layout split --facecam ${box.x},${box.y},${box.w},${box.h}`);
  } else {
    console.log("\nRekomendasi flag: --layout full (tidak terdeteksi kotak webcam overlay untuk split)");
  }
}

main().catch((err) => {
  console.error("auto_calibrate gagal:", err.message);
  process.exit(1);
});
