#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, ".env"));

const API_KEY = process.env.GEMINI_API_KEY || "";
const SCRIPT_MODEL = process.env.SCRIPT_MODEL || "gemini-3.5-flash-lite";
const TTS_MODEL = process.env.TTS_MODEL || "gemini-3.8-flash-tts";
const TTS_VOICE = process.env.TTS_VOICE || "Puck";
const BRAND_NAME = process.env.BRAND_NAME || "BYUCLIP13";

const ANGLES = [
  {
    id: "breakdown_keputusan",
    label: "BREAKDOWN",
    accent: "0x1877F2",
    ttsStyle: "santai, cerdas, gaya kreator gaming Indonesia yang sedang membedah momen menarik",
  },
  {
    id: "sebelum_apes",
    label: "DETIK SEBELUM APES",
    accent: "0xF59E0B",
    ttsStyle: "santai, antusias, sedikit penasaran membangun ketegangan sebelum momen lucu",
  },
  {
    id: "siapa_yang_salah",
    label: "SIAPA YANG SALAH?",
    accent: "0xEF4444",
    ttsStyle: "santai, sedikit heran dan kocak seperti ngobrol bareng teman mabar",
  },
];

// ---------- Helpers ----------

function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function runCmd(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
    ...opts,
  });
  if (res.error) throw new Error(`Gagal menjalankan ${cmd}: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${cmd} gagal (kode ${res.status}):\n${(res.stderr || res.stdout || "").slice(-1200)}`);
  }
  return res;
}

function hasBinary(cmd, checkArgs = ["-version"]) {
  const res = spawnSync(cmd, checkArgs, { encoding: "utf8" });
  return !res.error && res.status === 0;
}

function detectFontFile() {
  const candidates = [
    process.env.FONT_PATH,
    "C:\\Windows\\Fonts\\arialbd.ttf",
    "C:\\Windows\\Fonts\\segoeuib.ttf",
    "C:\\Windows\\Fonts\\calibrib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function probeDuration(filePath) {
  const res = runCmd("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath,
  ]);
  const d = parseFloat(res.stdout.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`Durasi tidak valid untuk ${filePath}`);
  return d;
}

function hasAudioStream(filePath) {
  const res = runCmd("ffprobe", [
    "-v", "error",
    "-select_streams", "a:0",
    "-show_entries", "stream=index",
    "-of", "csv=p=0",
    filePath,
  ]);
  return res.stdout.trim().length > 0;
}

function pickNextAngle(forcedAngleId) {
  if (forcedAngleId) {
    const found = ANGLES.find((a) => a.id === forcedAngleId);
    if (!found) throw new Error(`Angle tidak dikenal: ${forcedAngleId}`);
    return found;
  }
  const statePath = path.join(__dirname, ".fbpro_state.json");
  let idx = 0;
  try {
    if (fs.existsSync(statePath)) {
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      idx = (Number(state.lastAngleIndex) + 1) % ANGLES.length;
    }
  } catch {
    idx = 0;
  }
  fs.writeFileSync(statePath, JSON.stringify({ lastAngleIndex: idx }, null, 2));
  return ANGLES[idx];
}

function parseVttToTimestampedText(vttContent, maxChars = 18000) {
  const blocks = vttContent.split(/\r?\n\r?\n/);
  const lines = [];
  let prev = "";
  for (const block of blocks) {
    const rows = block.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    const timeIdx = rows.findIndex((r) => r.includes("-->"));
    if (timeIdx === -1) continue;
    const match = rows[timeIdx].match(/(\d{2}):(\d{2}):(\d{2})\.\d+|(\d{2}):(\d{2})\.\d+/);
    let sec = 0;
    if (match) {
      if (match[1] !== undefined) {
        sec = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      } else {
        sec = Number(match[4]) * 60 + Number(match[5]);
      }
    }
    const text = rows
      .slice(timeIdx + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || text === prev) continue;
    prev = text;
    lines.push(`[${Math.floor(sec)}s] ${text}`);
  }
  const joined = lines.join("\n");
  return joined.length > maxChars ? joined.slice(0, maxChars) : joined;
}

function wrapText(str, maxChars = 22) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  const words = clean.split(" ");
  const out = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + " " + w).length <= maxChars) {
      current += " " + w;
    } else {
      out.push(current);
      current = w;
    }
  }
  if (current) out.push(current);
  return out.slice(0, 3).join("\n");
}

function sanitizeCardText(str) {
  return String(str || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\p{L}\p{N}\s.,?!:;\-'"/+]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isUrl(input) {
  return /^https?:\/\//i.test(input);
}

// ---------- Gemini API Calls ----------

async function generateClipScript({ transcript, audioMp3Path, totalDuration, angle }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${SCRIPT_MODEL}:generateContent?key=${API_KEY}`;

  const prompt = `Kamu adalah penulis naskah video ulasan gaming pendek khusus Facebook Reels (Bahasa Indonesia santai, mengalir, bukan bahasa berita baku).
Tujuan: Mengubah satu momen dari video sumber (durasi total ${Math.round(totalDuration)} detik) menjadi konten KOMENTAR/ANALISIS BARU yang bernilai tambah agar lolos pedoman orisinalitas Meta (bukan play-by-play atau rangkuman mentah).

Sudut cerita wajib untuk video ini: "${angle.id}" (${angle.label}).

Aturan ketat:
- DILARANG hanya mendeskripsikan ulang kejadian visual ("di sini dia lari lalu jatuh").
- WAJIB tambahkan perspektif baru: konteks risiko, salah timing, ekspektasi vs realita, kebiasaan/keputusan yang memicu kejadian, atau opini tajam.
- Hindari klise pembuka: "Halo guys", "Pada video kali ini", "Jangan lupa follow".
- Semua angka detik HARUS di antara 0 dan ${Math.floor(totalDuration - 1)}.
- Pastikan urutan waktu: context_start_sec < freeze_at_sec <= peak_start_sec < peak_end_sec.
- Panjang momen puncak (peak_end_sec - peak_start_sec): idealnya 15 sampai 28 detik (minimal 10 detik).
- hook_tts: 1 kalimat pembuka tajam (maks 15 kata).
- context_tts: 2 kalimat konteks/analisis SEBELUM puncak (maks 30 kata).
- outro_tts: 1 kalimat opini/kesimpulan + 1 pertanyaan ringan pancingan komentar (maks 24 kata).
- headline_card: 3-5 kata huruf kapital.
- point_card: 3-5 kata poin analisis saat freeze-frame.
- cta_card: 3-5 kata pertanyaan singkat untuk layar akhir.
- fb_caption: 1-2 kalimat deskripsi natural tanpa link keluar, huruf kapital normal, maks 4 hashtag relevan di akhir.`;

  const parts = [{ text: prompt }];
  if (transcript) {
    parts.push({ text: `\nTranskrip bertimestamp (detik):\n${transcript}` });
  } else if (audioMp3Path) {
    const audioB64 = fs.readFileSync(audioMp3Path).toString("base64");
    parts.push({
      inlineData: {
        mimeType: "audio/mp3",
        data: audioB64,
      },
    });
    parts.push({
      text: "\nDengarkan audio di atas (maks 15 menit pertama) dan pilih satu momen paling kuat untuk diulas.",
    });
  } else {
    throw new Error("Tidak ada transkrip maupun audio untuk dianalisis.");
  }

  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          context_start_sec: { type: "NUMBER" },
          freeze_at_sec: { type: "NUMBER" },
          peak_start_sec: { type: "NUMBER" },
          peak_end_sec: { type: "NUMBER" },
          hook_tts: { type: "STRING" },
          context_tts: { type: "STRING" },
          outro_tts: { type: "STRING" },
          headline_card: { type: "STRING" },
          point_card: { type: "STRING" },
          cta_card: { type: "STRING" },
          fb_caption: { type: "STRING" },
        },
        required: [
          "context_start_sec",
          "freeze_at_sec",
          "peak_start_sec",
          "peak_end_sec",
          "hook_tts",
          "context_tts",
          "outro_tts",
          "headline_card",
          "point_card",
          "cta_card",
          "fb_caption",
        ],
      },
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini script error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error(`Respons Gemini kosong: ${JSON.stringify(json).slice(0, 500)}`);

  const data = JSON.parse(rawText);
  return normalizeTimestamps(data, totalDuration);
}

function normalizeTimestamps(data, totalDuration) {
  const maxT = Math.max(12, totalDuration - 0.5);
  let peakStart = Math.max(2, Math.min(Number(data.peak_start_sec) || 10, maxT - 10));
  let peakEnd = Number(data.peak_end_sec) || peakStart + 20;
  if (peakEnd - peakStart < 10) peakEnd = peakStart + 16;
  if (peakEnd - peakStart > 32) peakEnd = peakStart + 28;
  peakEnd = Math.min(peakEnd, maxT);
  if (peakEnd - peakStart < 10) {
    peakStart = Math.max(0, peakEnd - 12);
  }

  let contextStart = Number(data.context_start_sec);
  if (!Number.isFinite(contextStart) || contextStart < 0 || contextStart >= peakStart - 1) {
    contextStart = Math.max(0, peakStart - 8);
  }

  let freezeAt = Number(data.freeze_at_sec);
  if (!Number.isFinite(freezeAt) || freezeAt <= contextStart + 0.5 || freezeAt > peakStart) {
    freezeAt = contextStart + Math.min(4, (peakStart - contextStart) * 0.6);
  }

  return {
    ...data,
    context_start_sec: Number(contextStart.toFixed(2)),
    freeze_at_sec: Number(freezeAt.toFixed(2)),
    peak_start_sec: Number(peakStart.toFixed(2)),
    peak_end_sec: Number(peakEnd.toFixed(2)),
  };
}

async function synthesizeTts(text, style, outWavPath, tmpDir) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent?key=${API_KEY}`;

  const body = {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: String(text).trim(),
            speechMetadata: { style },
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: TTS_VOICE,
          },
        },
      },
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini TTS error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const part = json?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
  if (!part) {
    throw new Error(`Respons TTS tidak berisi audio: ${JSON.stringify(json).slice(0, 500)}`);
  }

  const buf = Buffer.from(part.inlineData.data, "base64");
  const isWav = buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "RIFF";
  const rawFile = path.join(tmpDir, `${path.basename(outWavPath, ".wav")}_raw.${isWav ? "wav" : "pcm"}`);
  fs.writeFileSync(rawFile, buf);

  // Normalisasi ke 48kHz stereo PCM agar aman disambung semua segmen
  const inputArgs = isWav
    ? ["-i", rawFile]
    : ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", rawFile];

  runCmd("ffmpeg", [
    "-y",
    ...inputArgs,
    "-ar", "48000",
    "-ac", "2",
    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
    "-c:a", "pcm_s16le",
    outWavPath,
  ]);
  return probeDuration(outWavPath);
}

// ---------- FFmpeg Builders ----------

function writeTextFile(tmpDir, name, text, wrapChars = 22) {
  fs.writeFileSync(path.join(tmpDir, name), wrapText(sanitizeCardText(text), wrapChars), "utf8");
  return name;
}

function drawTextFilter({ hasFont, textFile, fontSize, y, color = "white", boxColor = null }) {
  if (!hasFont) return "";
  const boxPart = boxColor ? `:box=1:boxcolor=${boxColor}:boxborderw=22` : "";
  return `,drawtext=fontfile=font.ttf:textfile=${textFile}:reload=0:fontsize=${fontSize}:fontcolor=${color}:line_spacing=12:x=(w-text_w)/2:y=${y}${boxPart}`;
}

function buildVerticalFrame(srcVideo, tsSec, outImg, blurDark = false) {
  const dim = blurDark ? ",eq=brightness=-0.22:saturation=0.75" : "";
  const vf = [
    "[0:v]split=2[bg][fg]",
    "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=28:12,eq=brightness=-0.16[bgb]",
    "[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs]",
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1${dim}`,
  ].join(";");
  runCmd("ffmpeg", [
    "-y",
    "-ss", String(Math.max(0, tsSec)),
    "-i", srcVideo,
    "-frames:v", "1",
    "-filter_complex", vf,
    "-q:v", "2",
    outImg,
  ]);
}

function renderCardSegment({
  tmpDir,
  bgImage,
  ttsWav,
  srcVideo,
  srcAudioStart,
  srcHasAudio,
  duckVolume,
  duration,
  outMp4,
  hasFont,
  accent,
  topBadgeFile,
  mainTextFile,
  mainFontSize = 60,
  mainY = "250",
  subFooterFile = null,
}) {
  const zoomExpr = "zoompan=z='min(zoom+0.0009,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30";
  const badgeFilter = drawTextFilter({
    hasFont,
    textFile: topBadgeFile,
    fontSize: 34,
    y: "140",
    color: "white",
    boxColor: `${accent}@0.92`,
  });
  const mainFilter = drawTextFilter({
    hasFont,
    textFile: mainTextFile,
    fontSize: mainFontSize,
    y: mainY,
    color: "white",
    boxColor: "0x0B0F1A@0.82",
  });
  const footerFilter = subFooterFile
    ? drawTextFilter({
        hasFont,
        textFile: subFooterFile,
        fontSize: 30,
        y: "1720",
        color: "0xE5E7EB@0.88",
      })
    : "";

  const vf = `[0:v]${zoomExpr}${badgeFilter}${mainFilter}${footerFilter},setsar=1,format=yuv420p[vout]`;

  if (srcHasAudio && duckVolume > 0) {
    runCmd(
      "ffmpeg",
      [
        "-y",
        "-loop", "1", "-framerate", "30", "-t", String(duration), "-i", bgImage,
        "-i", ttsWav,
        "-ss", String(Math.max(0, srcAudioStart)), "-t", String(duration), "-i", srcVideo,
        "-filter_complex",
        `${vf};[2:a]volume=${duckVolume},aresample=48000,aformat=channel_layouts=stereo[bg];[1:a]aresample=48000,aformat=channel_layouts=stereo[vo];[bg][vo]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]`,
        "-map", "[vout]",
        "-map", "[aout]",
        "-t", String(duration),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        outMp4,
      ],
      { cwd: tmpDir }
    );
  } else {
    runCmd(
      "ffmpeg",
      [
        "-y",
        "-loop", "1", "-framerate", "30", "-t", String(duration), "-i", bgImage,
        "-i", ttsWav,
        "-filter_complex",
        `${vf};[1:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${duration}[aout]`,
        "-map", "[vout]",
        "-map", "[aout]",
        "-t", String(duration),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        outMp4,
      ],
      { cwd: tmpDir }
    );
  }
}

function renderContextSegment({
  tmpDir,
  srcVideo,
  srcHasAudio,
  contextStart,
  freezeAt,
  contextWav,
  contextDur,
  outMp4,
  hasFont,
  accent,
  pointFile,
  badgeFile,
}) {
  const totalDur = Number((contextDur + 0.3).toFixed(2));
  const rawMoveDur = Math.max(0, freezeAt - contextStart);
  const moveDur = Number(Math.min(rawMoveDur, Math.max(1.2, totalDur * 0.5)).toFixed(2));
  const freezeDur = Number(Math.max(1.0, totalDur - moveDur).toFixed(2));
  const segTotal = Number((moveDur + freezeDur).toFixed(2));

  // Potongan gerak singkat sebelum freeze
  const seg2a = path.join(tmpDir, "seg2a_v.mp4");
  runCmd(
    "ffmpeg",
    [
      "-y",
      "-ss", String(contextStart),
      "-t", String(moveDur),
      "-i", srcVideo,
      "-filter_complex",
      "[0:v]split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:10,eq=brightness=-0.12[bgb];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2,fps=30,setsar=1,format=yuv420p[vout]",
      "-map", "[vout]",
      "-an",
      "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
      seg2a,
    ],
    { cwd: tmpDir }
  );

  // Frame beku + zoom pelan + point_card saat AI menjelaskan konteks
  const freezeImg = path.join(tmpDir, "freeze.jpg");
  buildVerticalFrame(srcVideo, freezeAt, freezeImg, false);
  const seg2b = path.join(tmpDir, "seg2b_v.mp4");
  const zoomExpr = "zoompan=z='min(zoom+0.0012,1.10)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30";
  const badgeFilter = drawTextFilter({
    hasFont,
    textFile: badgeFile,
    fontSize: 34,
    y: "140",
    color: "white",
    boxColor: `${accent}@0.92`,
  });
  const pointFilter = drawTextFilter({
    hasFont,
    textFile: pointFile,
    fontSize: 52,
    y: "250",
    color: "white",
    boxColor: "0x0B0F1A@0.86",
  });
  runCmd(
    "ffmpeg",
    [
      "-y",
      "-loop", "1", "-framerate", "30", "-t", String(freezeDur), "-i", freezeImg,
      "-filter_complex", `[0:v]${zoomExpr}${badgeFilter}${pointFilter},setsar=1,format=yuv420p[vout]`,
      "-map", "[vout]",
      "-an",
      "-t", String(freezeDur),
      "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
      seg2b,
    ],
    { cwd: tmpDir }
  );

  // Gabung visual seg2a + seg2b & mix dengan suara narator AI utuh + ducking audio asli
  const audioInputs = srcHasAudio
    ? ["-i", contextWav, "-ss", String(contextStart), "-t", String(moveDur), "-i", srcVideo]
    : ["-i", contextWav];
  const audioFilter = srcHasAudio
    ? `[2:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${segTotal}[bg];[3:a]volume=0.12,aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${segTotal}[orig];[bg][orig]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]`
    : `[2:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${segTotal}[aout]`;

  runCmd(
    "ffmpeg",
    [
      "-y",
      "-i", seg2a,
      "-i", seg2b,
      ...audioInputs,
      "-filter_complex",
      `[0:v][1:v]concat=n=2:v=1:a=0,setsar=1,format=yuv420p[vout];${audioFilter}`,
      "-map", "[vout]",
      "-map", "[aout]",
      "-t", String(segTotal),
      "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
      outMp4,
    ],
    { cwd: tmpDir }
  );
}

function renderPeakSegment({ tmpDir, srcVideo, srcHasAudio, peakStart, peakEnd, outMp4, hasFont, accent, badgeFile }) {
  const dur = Number((peakEnd - peakStart).toFixed(2));
  const badgeFilter = drawTextFilter({
    hasFont,
    textFile: badgeFile,
    fontSize: 30,
    y: "120",
    color: "white",
    boxColor: `${accent}@0.80`,
  });
  const vf = [
    "[0:v]split=2[bg][fg]",
    "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:10,eq=brightness=-0.10[bgb]",
    "[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs]",
    `[bgb][fgs]overlay=(W-w)/2:(H-h)/2${badgeFilter},fps=30,setsar=1,format=yuv420p[vout]`,
  ].join(";");

  if (srcHasAudio) {
    runCmd(
      "ffmpeg",
      [
        "-y",
        "-ss", String(peakStart),
        "-t", String(dur),
        "-i", srcVideo,
        "-filter_complex", `${vf};[0:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
        "-map", "[vout]",
        "-map", "[aout]",
        "-t", String(dur),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        outMp4,
      ],
      { cwd: tmpDir }
    );
  } else {
    runCmd(
      "ffmpeg",
      [
        "-y",
        "-ss", String(peakStart),
        "-t", String(dur),
        "-i", srcVideo,
        "-f", "lavfi", "-t", String(dur), "-i", "anullsrc=r=48000:cl=stereo",
        "-filter_complex", vf,
        "-map", "[vout]",
        "-map", "1:a",
        "-t", String(dur),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        outMp4,
      ],
      { cwd: tmpDir }
    );
  }
}

// ---------- Main Flow ----------

async function main() {
  const args = process.argv.slice(2);
  const inputTarget = args.find((a) => !a.startsWith("--"));
  const angleFlagIdx = args.indexOf("--angle");
  const forcedAngle = angleFlagIdx !== -1 ? args[angleFlagIdx + 1] : null;
  const keepTemp = args.includes("--keep-temp");

  if (!inputTarget) {
    console.log("Pemakaian:\n  node fbpro-clipper.mjs <link_youtube | path_video.mp4> [--angle breakdown_keputusan|sebelum_apes|siapa_yang_salah] [--keep-temp]");
    process.exit(1);
  }
  if (!API_KEY) throw new Error("GEMINI_API_KEY belum diisi di file .env");
  if (!hasBinary("ffmpeg") || !hasBinary("ffprobe")) throw new Error("ffmpeg dan ffprobe wajib terpasang di PATH.");
  if (isUrl(inputTarget) && !hasBinary("yt-dlp", ["--version"])) throw new Error("yt-dlp wajib terpasang untuk input link YouTube.");

  const angle = pickNextAngle(forcedAngle);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = path.join(__dirname, "output");
  const tmpDir = path.join(__dirname, `.tmp_fbpro_${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  console.log(`[1/6] Angle terpilih: ${angle.id} (${angle.label})`);

  try {
    let sourceVideo = "";
    let transcript = "";
    let audioMp3 = "";

    if (isUrl(inputTarget)) {
      console.log("[2/6] Mengunduh video & subtitle via yt-dlp...");
      const subBase = path.join(tmpDir, "source");
      // Coba ambil subtitle dulu (opsional)
      try {
        runCmd("yt-dlp", [
          "--skip-download",
          "--write-subs", "--write-auto-subs",
          "--sub-langs", "id,id-orig,en",
          "--sub-format", "vtt",
          "-o", subBase,
          inputTarget,
        ]);
        const vttFile = fs.readdirSync(tmpDir).find((f) => f.endsWith(".vtt"));
        if (vttFile) {
          transcript = parseVttToTimestampedText(fs.readFileSync(path.join(tmpDir, vttFile), "utf8"));
          console.log(`      Subtitle ditemukan (${vttFile}).`);
        }
      } catch {
        console.log("      Subtitle tidak tersedia, lanjut pakai analisis audio...");
      }

      sourceVideo = path.join(tmpDir, "source.mp4");
      runCmd("yt-dlp", [
        "-f", "bv*[height<=1080]+ba/b[height<=1080]",
        "--merge-output-format", "mp4",
        "-o", sourceVideo,
        inputTarget,
      ]);
    } else {
      sourceVideo = path.resolve(inputTarget);
      if (!fs.existsSync(sourceVideo)) throw new Error(`File video tidak ditemukan: ${sourceVideo}`);
      console.log(`[2/6] Menggunakan video lokal: ${sourceVideo}`);
      const maybeVtt = sourceVideo.replace(/\.[^.]+$/, ".vtt");
      if (fs.existsSync(maybeVtt)) {
        transcript = parseVttToTimestampedText(fs.readFileSync(maybeVtt, "utf8"));
        console.log("      Subtitle lokal ditemukan.");
      }
    }

    const totalDuration = probeDuration(sourceVideo);
    const srcHasAudio = hasAudioStream(sourceVideo);

    if (!transcript && srcHasAudio) {
      console.log("      Mengekstrak audio ringan untuk analisis Gemini...");
      audioMp3 = path.join(tmpDir, "analyze.mp3");
      runCmd("ffmpeg", [
        "-y", "-i", sourceVideo,
        "-t", "900",
        "-vn", "-ar", "16000", "-ac", "1", "-b:a", "32k",
        audioMp3,
      ]);
    }

    console.log(`[3/6] Membuat naskah komentar orisinal (${SCRIPT_MODEL})...`);
    const script = await generateClipScript({ transcript, audioMp3Path: audioMp3, totalDuration, angle });
    console.log(`      Momen: context=${script.context_start_sec}s -> freeze=${script.freeze_at_sec}s -> peak=${script.peak_start_sec}s-${script.peak_end_sec}s`);

    console.log(`[4/6] Membuat suara narator AI (${TTS_MODEL} / ${TTS_VOICE})...`);
    const hookWav = path.join(tmpDir, "hook.wav");
    const contextWav = path.join(tmpDir, "context.wav");
    const outroWav = path.join(tmpDir, "outro.wav");

    const hookDur = await synthesizeTts(script.hook_tts, angle.ttsStyle, hookWav, tmpDir);
    const contextDur = await synthesizeTts(script.context_tts, angle.ttsStyle, contextWav, tmpDir);
    const outroDur = await synthesizeTts(script.outro_tts, angle.ttsStyle, outroWav, tmpDir);

    // Siapkan font lokal di tmpDir supaya path FFmpeg selalu aman di Windows/Linux/macOS
    const detectedFont = detectFontFile();
    const hasFont = Boolean(detectedFont);
    if (hasFont) {
      fs.copyFileSync(detectedFont, path.join(tmpDir, "font.ttf"));
    } else {
      console.log("      Peringatan: font .ttf tidak ditemukan; teks overlay dilewati (set FONT_PATH di .env).");
    }

    const badgeFile = writeTextFile(tmpDir, "badge.txt", angle.label, 24);
    const headlineFile = writeTextFile(tmpDir, "headline.txt", script.headline_card, 18);
    const pointFile = writeTextFile(tmpDir, "point.txt", script.point_card, 20);
    const ctaFile = writeTextFile(tmpDir, "cta.txt", script.cta_card, 18);
    const brandFile = writeTextFile(tmpDir, "brand.txt", BRAND_NAME, 20);

    console.log("[5/6] Merakit 4 babak vertikal 9:16 (1080x1920)...");
    const hookBg = path.join(tmpDir, "hook_bg.jpg");
    const outroBg = path.join(tmpDir, "outro_bg.jpg");
    buildVerticalFrame(sourceVideo, script.context_start_sec, hookBg, true);
    buildVerticalFrame(sourceVideo, Math.max(0, script.peak_end_sec - 0.4), outroBg, true);

    const seg1 = path.join(tmpDir, "seg1_hook.mp4");
    const seg2 = path.join(tmpDir, "seg2_context.mp4");
    const seg3 = path.join(tmpDir, "seg3_peak.mp4");
    const seg4 = path.join(tmpDir, "seg4_outro.mp4");

    renderCardSegment({
      tmpDir,
      bgImage: hookBg,
      ttsWav: hookWav,
      srcVideo: sourceVideo,
      srcAudioStart: script.context_start_sec,
      srcHasAudio,
      duckVolume: 0.12,
      duration: Number((hookDur + 0.25).toFixed(2)),
      outMp4: seg1,
      hasFont,
      accent: angle.accent,
      topBadgeFile: badgeFile,
      mainTextFile: headlineFile,
      mainFontSize: 64,
      mainY: "(h-text_h)/2",
    });

    renderContextSegment({
      tmpDir,
      srcVideo: sourceVideo,
      srcHasAudio,
      contextStart: script.context_start_sec,
      freezeAt: script.freeze_at_sec,
      contextWav,
      contextDur,
      outMp4: seg2,
      hasFont,
      accent: angle.accent,
      pointFile,
      badgeFile,
    });

    renderPeakSegment({
      tmpDir,
      srcVideo: sourceVideo,
      srcHasAudio,
      peakStart: script.peak_start_sec,
      peakEnd: script.peak_end_sec,
      outMp4: seg3,
      hasFont,
      accent: angle.accent,
      badgeFile,
    });

    renderCardSegment({
      tmpDir,
      bgImage: outroBg,
      ttsWav: outroWav,
      srcVideo: sourceVideo,
      srcAudioStart: script.peak_end_sec,
      srcHasAudio: false,
      duckVolume: 0,
      duration: Number((outroDur + 0.45).toFixed(2)),
      outMp4: seg4,
      hasFont,
      accent: angle.accent,
      topBadgeFile: badgeFile,
      mainTextFile: ctaFile,
      mainFontSize: 58,
      mainY: "(h-text_h)/2",
      subFooterFile: brandFile,
    });

    console.log("[6/6] Menggabungkan video final...");
    const finalMp4 = path.join(outDir, `${stamp}_${angle.id}_fbpro.mp4`);
    runCmd("ffmpeg", [
      "-y",
      "-i", seg1,
      "-i", seg2,
      "-i", seg3,
      "-i", seg4,
      "-filter_complex",
      "[0:v][0:a][1:v][1:a][2:v][2:a][3:v][3:a]concat=n=4:v=1:a=1[v][a]",
      "-map", "[v]",
      "-map", "[a]",
      "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
      finalMp4,
    ]);

    const finalDur = probeDuration(finalMp4);
    const captionPath = path.join(outDir, `${stamp}_${angle.id}_caption.txt`);
    fs.writeFileSync(
      captionPath,
      [
        script.fb_caption,
        "",
        "---",
        `Durasi final: ${finalDur.toFixed(1)} detik (minimal FB Pro Reels: 10 detik)`,
        `Angle: ${angle.id}`,
        `Naskah TTS: ${script.hook_tts} | ${script.context_tts} | ${script.outro_tts}`,
        "",
        "Checklist upload FB Pro:",
        "- Aktifkan toggle Label AI karena memakai narasi suara AI realistis.",
        "- Cek ulang bahwa tidak ada watermark platform lain.",
        "- Pastikan kamu punya izin / paham risiko klaim hak cipta streamer sumber.",
      ].join("\n"),
      "utf8"
    );

    console.log(`\nSelesai! (${finalDur.toFixed(1)} detik)`);
    console.log(`Video   : ${finalMp4}`);
    console.log(`Caption : ${captionPath}`);
  } finally {
    if (!keepTemp && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error("\n[ERROR]", err.message);
  process.exit(1);
});
