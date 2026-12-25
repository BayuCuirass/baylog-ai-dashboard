import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { GoogleGenerativeAI } from '@google/generative-ai';
import ffmpegStatic from 'ffmpeg-static';
import {
  loadWordsFromCaption,
  selectBestMoments,
  writeCleanSubtitleFile
} from "./moment_selector.mjs";


if (typeof process.loadEnvFile === 'function' && (!process.env.GEMINI_API_KEY || !process.env.GROQ_API_KEY)) {
  try {
    process.loadEnvFile(path.resolve(process.cwd(), '.env'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

const FFMPEG_BIN = ffmpegStatic || 'ffmpeg';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const SHOW_HOOK = (process.env.SHOW_HOOK || 'true').toLowerCase() !== 'false';

const ROOT = process.cwd();
const TMP_ROOT_DIR = path.join(ROOT, '.tmp_clipper');
let TMP_DIR = TMP_ROOT_DIR;
const PRESET_DIR = path.join(ROOT, 'presets');
const OUT_DIR = path.join(ROOT, 'clips');

fs.mkdirSync(TMP_ROOT_DIR, { recursive: true });
fs.mkdirSync(PRESET_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---- Argumen CLI ----
// Contoh:
//   node --env-file=.env scripts/clipper.mjs "https://youtube.com/watch?v=XXXX" --calib
//   node --env-file=.env scripts/clipper.mjs "https://youtube.com/watch?v=XXXX" --sub --clips 2
//   node --env-file=.env scripts/clipper.mjs "https://youtube.com/watch?v=XXXX" --nosub --clips 2 --range 00:20:00-01:20:00
//   node --env-file=.env scripts/clipper.mjs --local footage\\windah.mp4 --preset byuclip13 --preview-frame --at 00:10:00
function parsePositiveInteger(value, flag) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${flag} harus berupa bilangan bulat positif.`);
  }
  return parsed;
}

function parseArgs(argv) {
  const opts = {
    source: '',
    isLocal: false,
    mode: 'sub', // 'sub' | 'nosub' | 'calib'
    modeExplicit: false,
    preset: 'windah',
    presetExplicit: false,
    clips: 3,
    clipsExplicit: false,
    minDur: 24,
    maxDur: 58,
    minExplicit: false,
    maxExplicit: false,
    range: '',
    at: '00:10:00',
    caption: '',
    layout: '',
    camPos: '',
    camPosExplicit: false,
    pip: false,
    hook: false,
    previewFrame: false,
    coldOpen: false,
    facecam: null,
    jumpcut: false,
    bgm: '',
    capStyle: '',
    audio: '',
    full: false,
    crop: null,
    scene: '',
    twist: false,
    clip1: '',
    clip2: '',
    cap1: '',
    cap2: '',
    fade: 0.5,
    harvest: false,
    limit: 5
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--sub') {
      opts.mode = 'sub';
      opts.modeExplicit = true;
    }
    else if (arg === '--nosub') {
      opts.mode = 'nosub';
      opts.modeExplicit = true;
    }
    else if (arg === '--calib') {
      opts.mode = 'calib';
      opts.modeExplicit = true;
    }
    else if (arg === '--preset' && argv[i + 1]) {
      opts.preset = argv[++i];
      opts.presetExplicit = true;
    }
    else if (arg === '--clips' && argv[i + 1]) {
      opts.clips = parsePositiveInteger(argv[++i], '--clips');
      opts.clipsExplicit = true;
    }
    else if (arg === '--min' && argv[i + 1]) {
      opts.minDur = parsePositiveInteger(argv[++i], '--min');
      opts.minExplicit = true;
    }
    else if (arg === '--max' && argv[i + 1]) {
      opts.maxDur = parsePositiveInteger(argv[++i], '--max');
      opts.maxExplicit = true;
    }
    else if (arg === '--range' && argv[i + 1]) opts.range = argv[++i];
    else if (arg === '--at' && argv[i + 1]) opts.at = argv[++i];
    else if (arg === '--caption' && argv[i + 1]) opts.caption = argv[++i].trim();
    else if (arg === '--layout' && argv[i + 1]) opts.layout = argv[++i].trim();
    else if (arg === '--cam-pos' && argv[i + 1]) {
      opts.camPos = argv[++i].trim().toLowerCase();
      opts.camPosExplicit = true;
    }
    else if (arg === '--pip') opts.pip = true;
    else if (arg === '--hook') opts.hook = true;
    else if (arg === '--cold-open') opts.coldOpen = true;
    else if (arg === '--jumpcut') opts.jumpcut = true;
    else if (arg === '--facecam' && argv[i + 1]) opts.facecam = parseFacecamSpec(argv[++i]);
    else if (arg === '--preview-frame') opts.previewFrame = true;
    else if (arg === '--bgm' && argv[i + 1]) opts.bgm = argv[++i];
    else if (arg === '--cap-style' && argv[i + 1]) opts.capStyle = argv[++i].trim();
    else if (arg === '--audio' && argv[i + 1]) opts.audio = argv[++i].trim().toLowerCase();
    else if (arg === '--full') opts.full = true;
    else if (arg === '--crop' && argv[i + 1]) opts.crop = parseCropSpec(argv[++i]);
    else if (arg === '--scene' && argv[i + 1]) opts.scene = argv[++i].trim();
    else if (arg === '--twist') opts.twist = true;
    else if (arg === '--clip1' && argv[i + 1]) opts.clip1 = argv[++i];
    else if (arg === '--clip2' && argv[i + 1]) opts.clip2 = argv[++i];
    else if (arg === '--cap1' && argv[i + 1]) opts.cap1 = argv[++i].trim();
    else if (arg === '--cap2' && argv[i + 1]) opts.cap2 = argv[++i].trim();
    else if (arg === '--fade' && argv[i + 1]) opts.fade = Number(argv[++i]);
    else if (arg === '--harvest') opts.harvest = true;
    else if (arg === '--limit' && argv[i + 1]) opts.limit = parsePositiveInteger(argv[++i], '--limit');
    else if (arg === '--source' && argv[i + 1]) {
      opts.source = argv[++i];
      opts.isLocal = fs.existsSync(opts.source);
    }
    else if (arg === '--local' && argv[i + 1]) {
      opts.source = argv[++i];
      opts.isLocal = true;
    } else if (!arg.startsWith('--') && !opts.source) {
      opts.source = arg;
    }
  }
  return opts;
}

function parseTimeToSec(str) {
  const s = String(str || '0').trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':');
  if (!parts.every((part) => /^\d+(?:\.\d+)?$/.test(part))) return NaN;
  const values = parts.map(Number);
  if (values.length === 3) return values[0] * 3600 + values[1] * 60 + values[2];
  if (values.length === 2) return values[0] * 60 + values[1];
  return NaN;
}

function formatHms(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${ss}`;
}

function cleanTmpDir() {
  for (const name of fs.readdirSync(TMP_DIR)) {
    try {
      fs.rmSync(path.join(TMP_DIR, name), { recursive: true, force: true });
    } catch (_) {}
  }
}

function getYtDlpBin() {
  const localExe = path.join(ROOT, 'yt-dlp.exe');
  if (fs.existsSync(localExe)) return localExe;
  const check = spawnSync('yt-dlp', ['--version'], { encoding: 'utf-8' });
  if (check.status === 0) return 'yt-dlp';
  throw new Error(
    'yt-dlp belum terpasang! Jalankan "winget install yt-dlp.yt-dlp" lalu restart terminal VS Code.'
  );
}

function loadOrCreatePreset(presetName) {
  const filePath = path.join(PRESET_DIR, `${presetName}.json`);
  if (!fs.existsSync(filePath)) {
    // Default koordinat pecahan (0.0 - 1.0) agar aman untuk VOD 720p maupun 1080p.
    // Nilai default: facecam di pojok kiri bawah / kanan bawah bisa diubah setelah cek --calib.
    const defaultPreset = {
      name: presetName,
      streamer: presetName === 'windah' ? 'Windah Basudara' : presetName,
      outWidth: 720,
      outHeight: 1280,
      camHeightRatio: 0.39,
      clipDuration: { minSec: 15, maxSec: 35 },
      game: { x: 0, y: 0, w: 1, h: 1 }
    };
    fs.writeFileSync(filePath, JSON.stringify(defaultPreset, null, 2));
    console.log(`Preset baru dibuat di: ${filePath}`);
    return defaultPreset;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function getMediaDuration(filePath) {
  const probe = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf-8' });
  const out = (probe.stderr || '') + (probe.stdout || '');
  const m = out.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 0;
  return parseFloat(m[1]) * 3600 + parseFloat(m[2]) * 60 + parseFloat(m[3]);
}

function trimDeadAirEdges(filePath, peakSec, minDuration) {
  const duration = getMediaDuration(filePath);
  if (!duration || !hasAudioStream(filePath)) return { start: 0, end: 0 };
  const detection = spawnSync(
    FFMPEG_BIN,
    ['-i', filePath, '-af', 'silencedetect=noise=-48dB:d=0.6', '-f', 'null', 'NUL'],
    { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 }
  );
  const log = `${detection.stderr || ''}\n${detection.stdout || ''}`;
  const events = [...log.matchAll(/silence_(start|end):\s*([0-9.]+)/g)]
    .map((match) => ({ type: match[1], sec: Number(match[2]) }));
  const firstStart = events.find((event) => event.type === 'start');
  const firstEnd = firstStart && events.find((event) => event.type === 'end' && event.sec > firstStart.sec);
  const lastStart = [...events].reverse().find((event) => event.type === 'start');
  const lastEnd = lastStart && events.find((event) => event.type === 'end' && event.sec > lastStart.sec);
  let trimStart = 0;
  let trimEnd = 0;
  if (firstStart?.sec <= 0.05 && firstEnd?.sec > 0.6) {
    trimStart = Math.min(firstEnd.sec, Math.max(0, peakSec - 1));
  }
  if (lastStart && !lastEnd && duration - lastStart.sec > 0.6 && lastStart.sec >= peakSec + 1) {
    trimEnd = duration - lastStart.sec;
  }
  if (duration - trimStart - trimEnd < minDuration) return { start: 0, end: 0 };
  if (trimStart <= 0.01 && trimEnd <= 0.01) return { start: 0, end: 0 };

  const trimmedPath = path.join(TMP_DIR, `edge_trim_${Date.now()}.mp4`);
  const result = spawnSync(
    FFMPEG_BIN,
    [
      '-y', '-ss', trimStart.toFixed(3), '-i', filePath,
      '-t', (duration - trimStart - trimEnd).toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac',
      trimmedPath
    ],
    { encoding: 'utf-8', maxBuffer: 12 * 1024 * 1024 }
  );
  if (result.status !== 0 || !fs.existsSync(trimmedPath)) {
    console.warn(`   Trim dead-air dilewati: ${(result.stderr || result.error?.message || '').trim().slice(-300)}`);
    fs.rmSync(trimmedPath, { force: true });
    return { start: 0, end: 0 };
  }
  fs.copyFileSync(trimmedPath, filePath);
  fs.rmSync(trimmedPath, { force: true });
  console.log(`   Dead-air dipangkas: awal ${trimStart.toFixed(2)}s, akhir ${trimEnd.toFixed(2)}s.`);
  return { start: trimStart, end: trimEnd };
}

function cutInternalSilence(filePath, minDuration) {
  const duration = getMediaDuration(filePath);
  if (!duration || !hasAudioStream(filePath)) {
    console.warn('   --jumpcut dilewati: durasi atau audio klip tidak tersedia.');
    return [];
  }
  const detection = spawnSync(
    FFMPEG_BIN,
    ['-i', filePath, '-af', 'silencedetect=noise=-42dB:d=1.5', '-f', 'null', 'NUL'],
    { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 }
  );
  if (detection.status !== 0) {
    console.warn(`   --jumpcut gagal mendeteksi silence: ${(detection.stderr || detection.error?.message || '').trim().slice(-300)}`);
    return [];
  }
  const events = [...`${detection.stderr || ''}\n${detection.stdout || ''}`.matchAll(/silence_(start|end):\s*([0-9.]+)/g)]
    .map((match) => ({ type: match[1], sec: Number(match[2]) }));
  const silences = [];
  let silenceStart = NaN;
  for (const event of events) {
    if (event.type === 'start') {
      silenceStart = event.sec;
    } else if (Number.isFinite(silenceStart) && event.sec - silenceStart > 1.5) {
      if (silenceStart > 0.05 && event.sec < duration - 0.05) {
        const start = silenceStart + 0.25;
        const end = event.sec - 0.25;
        if (end > start) silences.push({ start, end });
      }
      silenceStart = NaN;
    }
  }
  if (!silences.length) {
    console.log('   --jumpcut: tidak ditemukan jeda internal >1.5s.');
    return [];
  }

  const segments = [];
  let cursor = 0;
  for (const silence of silences) {
    if (silence.start > cursor) segments.push({ start: cursor, end: silence.start });
    cursor = Math.max(cursor, silence.end);
  }
  if (duration > cursor) segments.push({ start: cursor, end: duration });
  const outputDuration = segments.reduce((sum, segment) => sum + segment.end - segment.start, 0);
  if (segments.length < 2 || outputDuration < minDuration) {
    console.warn(`   --jumpcut dilewati: hasil ${outputDuration.toFixed(2)}s tidak memenuhi durasi minimum ${minDuration}s.`);
    return [];
  }

  const filters = [];
  const concatInputs = [];
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    filters.push(
      `[0:v]trim=start=${segment.start.toFixed(3)}:end=${segment.end.toFixed(3)},setpts=PTS-STARTPTS[v${index}]`,
      `[0:a]atrim=start=${segment.start.toFixed(3)}:end=${segment.end.toFixed(3)},asetpts=PTS-STARTPTS[a${index}]`
    );
    concatInputs.push(`[v${index}][a${index}]`);
  }
  filters.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=1[vout][aout]`);
  const outputPath = path.join(TMP_DIR, `jumpcut_${Date.now()}.mp4`);
  const result = spawnSync(
    FFMPEG_BIN,
    [
      '-y', '-i', filePath,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '128k',
      outputPath
    ],
    { encoding: 'utf-8', maxBuffer: 12 * 1024 * 1024 }
  );
  if (result.status !== 0 || !fs.existsSync(outputPath)) {
    console.warn(`   --jumpcut gagal menyambung segmen: ${(result.stderr || result.error?.message || '').trim().slice(-350)}`);
    fs.rmSync(outputPath, { force: true });
    return [];
  }
  const renderedDuration = getMediaDuration(outputPath);
  if (
    !hasVideoStream(outputPath) ||
    !hasAudioStream(outputPath) ||
    !renderedDuration ||
    Math.abs(renderedDuration - outputDuration) > 0.2
  ) {
    console.warn(
      `   --jumpcut gagal memverifikasi trim audio+video serentak (target ${outputDuration.toFixed(2)}s, ` +
      `hasil ${renderedDuration.toFixed(2)}s); klip asli dipertahankan.`
    );
    fs.rmSync(outputPath, { force: true });
    return [];
  }
  fs.copyFileSync(outputPath, filePath);
  fs.rmSync(outputPath, { force: true });
  console.log(`   --jumpcut memotong ${silences.length} jeda panjang pada audio+video serentak; sisa ${renderedDuration.toFixed(2)}s dengan napas 0.25s di tiap sisi.`);
  return silences;
}

function mapTimeThroughCuts(time, cuts) {
  if (!Number.isFinite(time)) return NaN;
  let removed = 0;
  for (const cut of cuts) {
    if (time >= cut.start && time < cut.end) return NaN;
    if (time >= cut.end) removed += cut.end - cut.start;
  }
  return time - removed;
}

function remapWordsThroughCuts(words, cuts, duration) {
  if (!cuts.length) return words;
  const remapped = words.flatMap((word) => {
    if (cuts.some((cut) => word.start < cut.end && word.end > cut.start)) return [];
    const start = mapTimeThroughCuts(word.start, cuts);
    const end = mapTimeThroughCuts(word.end, cuts);
    return Number.isFinite(start) && Number.isFinite(end) && end > start
      ? [{ ...word, start, end }]
      : [];
  });
  return cleanTimestampedWords(remapped, duration);
}

function prependHypeTeaser(filePath, peakInClip, duration) {
  const teaserDuration = 1.2;
  if (duration <= teaserDuration + 1 || peakInClip < 0 || peakInClip > duration) return NaN;
  const teaserStart = Math.max(0, Math.min(duration - teaserDuration, peakInClip - teaserDuration / 2));
  const mainDuration = duration - teaserDuration;
  const outputPath = path.join(TMP_DIR, `cold_open_${Date.now()}.mp4`);
  const includeAudio = hasAudioStream(filePath);
  const filters = [
    `[0:v]trim=start=${teaserStart.toFixed(3)}:duration=${teaserDuration},setpts=PTS-STARTPTS[teaser]`,
    `[0:v]trim=start=0:duration=${mainDuration.toFixed(3)},setpts=PTS-STARTPTS[main]`,
    '[teaser][main]concat=n=2:v=1:a=0[vout]'
  ];
  const args = ['-y', '-i', filePath];
  if (includeAudio) {
    filters.splice(
      2,
      0,
      `[0:a]atrim=start=${teaserStart.toFixed(3)}:duration=${teaserDuration},asetpts=PTS-STARTPTS[ateaser]`,
      `[0:a]atrim=start=0:duration=${mainDuration.toFixed(3)},asetpts=PTS-STARTPTS[amain]`
    );
    filters[4] = '[teaser][ateaser][main][amain]concat=n=2:v=1:a=1[vout][aout]';
  }
  args.push(
    '-filter_complex', filters.join(';'),
    '-map', '[vout]',
    ...(includeAudio ? ['-map', '[aout]', '-c:a', 'aac'] : ['-an']),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    outputPath
  );
  const result = spawnSync(FFMPEG_BIN, args, { encoding: 'utf-8', maxBuffer: 12 * 1024 * 1024 });
  if (result.status !== 0 || !fs.existsSync(outputPath)) {
    console.warn(`   Cold open dilewati: ${(result.stderr || result.error?.message || '').trim().slice(-350)}`);
    fs.rmSync(outputPath, { force: true });
    return NaN;
  }
  fs.copyFileSync(outputPath, filePath);
  fs.rmSync(outputPath, { force: true });
  return teaserDuration;
}

function hasVideoStream(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const probe = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf-8' });
  const out = (probe.stderr || '') + (probe.stdout || '');
  return out
    .split(/\r?\n/)
    .some((line) => /Stream\s+#\d+:\d+.*:\s*Video:/i.test(line) && !/attached pic/i.test(line));
}

function hasAudioStream(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const probe = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf-8' });
  const out = (probe.stderr || '') + (probe.stdout || '');
  return /Stream\s+#\d+:\d+.*:\s*Audio:/i.test(out);
}

function getMemeVideoCropFilter(videoCrop) {
  if (!videoCrop || typeof videoCrop !== 'object') return '';
  if (['full', 'fit'].includes(videoCrop.strategy)) return '';
  const { x, y, w, h } = videoCrop;
  if (
    ![x, y, w, h].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > 1 ||
    y + h > 1
  ) {
    throw new Error('Preset meme memiliki koordinat layout.videoCrop yang tidak valid.');
  }
  return `crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},`;
}

function parseCropSpec(value) {
  const coordinates = String(value || '').split(':').map(Number);
  if (coordinates.length !== 4) {
    throw new Error('--crop harus berbentuk x:y:w:h dalam pecahan 0-1, misalnya 0.02:0.63:0.19:0.21.');
  }
  const [x, y, w, h] = coordinates;
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) {
    throw new Error('--crop memiliki koordinat yang tidak valid; gunakan x:y:w:h dalam rentang 0-1.');
  }
  return { strategy: 'manual', x, y, w, h };
}

function parseFacecamSpec(value) {
  const coordinates = String(value || '').split(',').map(Number);
  if (coordinates.length !== 4) {
    throw new Error('--facecam harus berbentuk x,y,w,h dalam pecahan 0-1.');
  }
  const [x, y, w, h] = coordinates;
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) {
    throw new Error('--facecam memiliki koordinat yang tidak valid; gunakan x,y,w,h dalam rentang 0-1.');
  }
  return { x, y, w, h };
}

function getByuLayoutOptions(opts, preset) {
  const layout = opts.layout || preset.layout?.default || 'split';
  const supportedLayouts = ['split', 'square', 'square-pad', 'fill'];
  if (!supportedLayouts.includes(layout)) {
    throw new Error(`Layout "${layout}" tidak valid untuk byuclip13. Pilihan: ${supportedLayouts.join(', ')}.`);
  }
  const cameraPositions = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
  const camPos = opts.camPos || preset.layout?.defaultCamPos || 'bottom-right';
  if (!cameraPositions.includes(camPos)) {
    throw new Error(`--cam-pos "${camPos}" tidak valid. Pilihan: ${cameraPositions.join(', ')}.`);
  }
  if (opts.pip && !['square', 'square-pad'].includes(layout)) {
    throw new Error('--pip hanya tersedia untuk --layout square atau square-pad.');
  }
  const dimensions = {
    split: { width: 1080, height: 1920 },
    square: { width: 1080, height: 1080 },
    'square-pad': { width: 1080, height: 1920 },
    fill: { width: 1080, height: 1920 }
  }[layout];
  const cameraSize = preset.layout?.cameraCrop || { w: 0.21, h: 0.34 };
  const horizontal = camPos.endsWith('right') ? 1 - cameraSize.w : 0;
  const vertical = camPos.startsWith('bottom') ? 1 - cameraSize.h : 0;
  const usePresetCoordinates = !opts.camPosExplicit &&
    Number.isFinite(cameraSize.x) &&
    Number.isFinite(cameraSize.y);
  const cameraCrop = opts.facecam || opts.crop || {
    x: usePresetCoordinates ? cameraSize.x : horizontal,
    y: usePresetCoordinates ? cameraSize.y : vertical,
    w: cameraSize.w,
    h: cameraSize.h
  };
  return {
    layout,
    camPos,
    cameraCrop,
    expandDefaultCameraCrop: layout === 'split' && !opts.facecam && !opts.crop,
    usePresetCoordinates,
    ...dimensions
  };
}

function getByuLayoutFilterGraph(opts, preset, layoutOptions = getByuLayoutOptions(opts, preset)) {
  const { layout, cameraCrop, width, height, expandDefaultCameraCrop, usePresetCoordinates, camPos } = layoutOptions;
  const { x, y, w, h } = cameraCrop;
  if (layout === 'split') {
    const camHeight = Math.round((height * 0.4) / 2) * 2;
    const gameHeight = height - camHeight;
    const panelAspect = (width / camHeight).toFixed(6);
    const cropCamera = expandDefaultCameraCrop
      ? `crop=w='min(iw,max(iw*${w},ih*${h}*${panelAspect}))':h='min(ih,max(ih*${h},iw*${w}/${panelAspect}))':x='${usePresetCoordinates ? `max(0,min(iw-ow,iw*${x}-(ow-iw*${w})/2))` : camPos.endsWith('right') ? 'iw-ow' : camPos.endsWith('left') ? '0' : '(iw-ow)/2'}':y='${usePresetCoordinates ? `max(0,min(ih-oh,ih*${y}-(oh-ih*${h})/2))` : camPos.startsWith('bottom') ? 'ih-oh' : camPos.startsWith('top') ? '0' : '(ih-oh)/2'}'`
      : `crop=iw*${w}:ih*${h}:iw*${x}:ih*${y}`;
    return [
      '[0:v]split=2[camSource][gameSource]',
      `[camSource]${cropCamera},scale=${width}:${camHeight}:force_original_aspect_ratio=increase,crop=${width}:${camHeight},setsar=1[cam]`,
      `[gameSource]scale=${width}:${gameHeight}:force_original_aspect_ratio=increase,crop=${width}:${gameHeight}:(iw-ow)/2:ih-oh,setsar=1[game]`,
      `[cam][game]vstack=inputs=2,drawbox=x=0:y=${camHeight - 1}:w=${width}:h=2:color=black@0.55:t=fill[base]`
    ];
  }

  const pipFilters = opts.pip
    ? [
        `[0:v]split=2[mainSource][pipSource]`,
      `[mainSource]scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1[main]`,
        `[pipSource]${cropCamera},scale=270:270:force_original_aspect_ratio=increase,crop=270:270,setsar=1[pip]`,
        layout === 'square'
          ? '[main][pip]overlay=W-w-32:H-h-32:format=auto[base]'
          : '[main]pad=1080:1920:0:420:black[pad];[pad][pip]overlay=W-w-32:420+1080-h-32:format=auto[base]'
      ]
    : [
        `[0:v]scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1[square]`,
        layout === 'square'
          ? '[square]null[base]'
          : '[square]pad=1080:1920:0:420:black,setsar=1[base]'
      ];
  if (layout === 'fill') {
    return ['[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[base]'];
  }
  return pipFilters;
}

function getByuSubtitleY(layoutOptions, preset) {
  if (layoutOptions.layout === 'split') {
    return Math.round(layoutOptions.height * 0.45);
  }
  return Math.round(layoutOptions.height * 0.70);
}

function getMemeVideoLayoutFilter(videoCrop, width, height, full = false) {
  const cropFilter = full ? '' : getMemeVideoCropFilter(videoCrop);
  if (!cropFilter) {
    return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
  }
  return `${cropFilter}scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
}

function getEffectiveMemeCrop(opts, preset) {
  const cropProfiles = preset.layout?.cropProfiles;
  let crop = opts.crop;
  if (opts.scene) {
    if (
      !cropProfiles ||
      !Object.prototype.hasOwnProperty.call(cropProfiles, opts.scene)
    ) {
      const availableScenes = cropProfiles ? Object.keys(cropProfiles).join(', ') : '(none)';
      throw new Error(`Scene crop "${opts.scene}" tidak ditemukan. Scene tersedia: ${availableScenes}.`);
    }
    if (!crop) crop = cropProfiles[opts.scene];
  } else if (!crop) {
    const renderLayout = opts.renderLayout || '';
    const defaultScene = preset.layout?.renderLayouts?.[renderLayout]?.defaultScene;
    if (defaultScene === 'full') return null;
    if (defaultScene && cropProfiles?.[defaultScene]) crop = cropProfiles[defaultScene];
  }
  if (opts.full) return null;
  crop = crop || preset.layout?.videoCrop || null;
  return crop && !['full', 'fit'].includes(crop.strategy) ? crop : null;
}

function getMemeHeaderHeight(caption, layout = {}) {
  const lineCount = Math.max(1, Math.min(3, wrapCaptionLines(caption).length));
  const baseHeight = Number(layout.headerHeight) || 250;
  const minHeight = Number(layout.headerMinHeight) || 220;
  const maxHeight = Number(layout.headerMaxHeight) || 280;
  return Math.max(minHeight, Math.min(maxHeight, baseHeight + (lineCount - 2) * 30));
}

function getBaseCookieArgs() {
  const cookieFile = (process.env.YTDLP_COOKIES_FILE || '').trim();
  const cookieBrowser = (process.env.YTDLP_COOKIES_BROWSER || '').trim();
  if (cookieFile) return ['--cookies', cookieFile];
  if (cookieBrowser) return ['--cookies-from-browser', cookieBrowser];
  return [];
}

function normalizeTrackLanguage(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || /[,;/]/.test(raw)) return null;
  const match = raw.match(/^([a-z]{2,3})(?:[-_][a-z0-9]+)*$/);
  if (!match || ['und', 'mul', 'zxx', 'mis'].includes(match[1])) return null;
  return match[1].length === 2 ? match[1] : null;
}

function isMixedTrackLanguage(value) {
  const raw = String(value || '').trim().toLowerCase();
  return /[,;/]/.test(raw) || /^(mul|mixed|multi)(?:[-_\s]|$)/.test(raw);
}

function pickOriginalAudioTrack(ytDlp, sourceUrl) {
  const fallback = { formatId: null, formatIds: [], language: null, note: '' };
  const res = spawnSync(
    ytDlp,
    ['--no-playlist', '-J', ...getBaseCookieArgs(), sourceUrl],
    { encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 }
  );

  if (res.status !== 0 || !res.stdout) {
    console.warn(`   Metadata trek audio tidak tersedia dari yt-dlp${res.stderr ? `: ${res.stderr.trim().slice(-250)}` : '.'}`);
    return fallback;
  }

  let info;
  try {
    info = JSON.parse(res.stdout);
  } catch (err) {
    console.warn(`   Metadata yt-dlp bukan JSON valid (${err.message}).`);
    return fallback;
  }

  const isDubbed = (format) => {
    const text = [format.format_note, format.url, format.manifest_url]
      .filter((value) => value != null)
      .map(String)
      .join(' ')
      .toLowerCase();
    let decoded = text;
    for (let i = 0; i < 2; i++) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        break;
      }
    }
    const withoutNegatedLabel = decoded.replace(/\bnot[-_\s]+dubbed(?:[-_\s]*auto)?\b/g, '');
    return /\bdubbed(?:[-_\s]*auto)?\b|\bauto[-_\s]+dubbed\b/.test(withoutNegatedLabel);
  };

  const isOriginal = (format) => {
    const note = String(format.format_note || '').toLowerCase();
    const urls = [format.url, format.manifest_url]
      .filter((value) => value != null)
      .map(String)
      .join(' ')
      .toLowerCase();
    let decodedUrls = urls;
    for (let i = 0; i < 2; i++) {
      try {
        decodedUrls = decodeURIComponent(decodedUrls);
      } catch {
        break;
      }
    }
    return /\boriginal\b/.test(note) || /(?:[?&]|^)acont=original(?:[&#]|$)/.test(decodedUrls);
  };

  const formats = Array.isArray(info.formats) ? info.formats : [];
  const audioOnly = formats.filter((format) => {
    if (!format || String(format.vcodec || '').toLowerCase() !== 'none') return false;
    if (!format.acodec || String(format.acodec).toLowerCase() === 'none') return false;
    if (!format.format_id) return false;
    const note = String(format.format_note || '').toLowerCase();
    const ext = String(format.ext || '').toLowerCase();
    const formatId = String(format.format_id || '').toLowerCase();
    const protocol = String(format.protocol || '').toLowerCase();
    if (ext === 'mhtml' || protocol.includes('mhtml')) return false;
    if (/storyboard|thumbnails?/.test(`${note} ${formatId}`)) return false;
    return !isDubbed(format);
  });

  const sourceLanguage = normalizeTrackLanguage(info.language);
  const score = (format) => {
    let value = 0;
    if (isOriginal(format)) value += 1000;
    if (String(format.protocol || '').toLowerCase().startsWith('m3u8')) value += 300;
    if (normalizeTrackLanguage(format.language) === sourceLanguage && sourceLanguage) value += 500;
    if (!String(format.format_note || '').toLowerCase().includes('drc')) value += 5;
    if (Number.isFinite(format.language_preference)) value += format.language_preference * 10;
    value += Math.min(Number(format.abr || format.tbr || 0) || 0, 200) / 10;
    value += (parseInt(String(format.format_id), 10) || 0) / 10000;
    return value;
  };

  const explicitOriginal = audioOnly.filter(isOriginal);
  const candidates = explicitOriginal.length ? explicitOriginal : audioOnly;
  candidates.sort((a, b) => score(b) - score(a));
  const formatIds = [...new Set(candidates.map((format) => String(format.format_id)))].slice(0, 8);
  const best = candidates[0];
  if (!best) {
    console.warn('   yt-dlp tidak menemukan format audio yang bisa dipastikan; download memakai fallback non-dubbed/HLS.');
    return { ...fallback, language: sourceLanguage };
  }

  return {
    formatId: String(best.format_id),
    formatIds,
    language: isMixedTrackLanguage(best.language)
      ? null
      : normalizeTrackLanguage(best.language) || sourceLanguage,
    note: String(best.format_note || '')
  };
}

function getAudioFormatSelectors(formatId, formatIds = [], language = null) {
  const ids = [...new Set([formatId, ...formatIds].filter(Boolean).map(String))];
  if (ids.length) return ids;

  const safeAudioFilters = '[format_note!*=dubbed][format_note!*=storyboard][ext!=mhtml]';
  const selectors = [
    `bestaudio[format_note*=original]${safeAudioFilters}[protocol^=m3u8]`,
    `bestaudio${safeAudioFilters}[protocol^=m3u8]`
  ];
  const lang = normalizeTrackLanguage(language);
  if (lang) {
    selectors.push(`bestaudio[language^=${lang}]${safeAudioFilters}[protocol^=m3u8]`);
  }
  selectors.push(`bestaudio${safeAudioFilters}`);
  if (lang) selectors.push(`bestaudio[language^=${lang}]${safeAudioFilters}`);
  return [...new Set(selectors)];
}

function makeVoiceFocusWav(inputAudio, outWav, startSec = 0, durationSec = null) {
  const args = ['-y'];
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-i', inputAudio);
  if (durationSec > 0) args.push('-t', String(durationSec));
  args.push(
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-af', 'highpass=f=100,lowpass=f=4000,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11',
    outWav
  );
  const res = spawnSync(
    FFMPEG_BIN,
    args,
    { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
  );
  return res.status === 0 && fs.existsSync(outWav);
}

function downloadVodAudio(ytDlp, sourceUrl, rangeStartSec, rangeEndSec, formatId, formatIds, language) {
  const outAudio = path.join(TMP_DIR, 'vod_audio.m4a');
  const rawPrefix = 'vod_audio_raw.';
  const cookieArgs = getBaseCookieArgs();
  const cleanup = () => {
    for (const file of fs.readdirSync(TMP_DIR)) {
      if (file.startsWith(rawPrefix) || file === 'vod_audio.m4a') {
        fs.rmSync(path.join(TMP_DIR, file), { force: true });
      }
    }
  };

  const audioSelectors = getAudioFormatSelectors(formatId, formatIds, language);
  const strategies = audioSelectors.map((format, index) => ({
    label: formatId ? `audio track ${format}` : `audio fallback ${index + 1}`,
    format
  }));

  let rawAudio = '';
  const errors = [];

  for (const strategy of strategies) {
    cleanup();
    console.log(`   Mengunduh audio lewat yt-dlp (${strategy.label})...`);
    const res = spawnSync(
      ytDlp,
      [
        '--no-playlist',
        '--no-progress',
        ...cookieArgs,
        '-f', strategy.format,
        '-o', path.join(TMP_DIR, `${rawPrefix}%(ext)s`),
        sourceUrl
      ],
      { encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 }
    );
    const found = fs
      .readdirSync(TMP_DIR)
      .find((file) => file.startsWith(rawPrefix) && !file.endsWith('.part') && !file.endsWith('.ytdl'));

    if (res.status === 0 && found) {
      rawAudio = path.join(TMP_DIR, found);
      break;
    }

    const errTail = (res.error?.message || res.stderr || res.stdout || 'unknown error').trim().slice(-350);
    errors.push(`[${strategy.label}] status=${res.status} ${errTail}`);
    console.warn(`   -> Gagal (${strategy.label}): ${errTail}`);
  }

  if (!rawAudio) {
    throw new Error(`Gagal unduh audio VOD:\n${errors.join('\n')}`);
  }

  if (rangeEndSec > rangeStartSec) {
    console.log(`   Memotong audio lokal ${formatHms(rangeStartSec)} - ${formatHms(rangeEndSec)}...`);
    const cutRes = spawnSync(
      FFMPEG_BIN,
      [
        '-y',
        '-ss', String(rangeStartSec),
        '-i', rawAudio,
        '-t', String(Math.max(1, rangeEndSec - rangeStartSec)),
        '-vn',
        '-c:a', 'aac',
        '-b:a', '64k',
        outAudio
      ],
      { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
    );
    fs.rmSync(rawAudio, { force: true });
    if (cutRes.status !== 0 || !fs.existsSync(outAudio)) {
      throw new Error(`Gagal potong audio lokal: ${(cutRes.stderr || '').slice(-400)}`);
    }
    return outAudio;
  }

  return rawAudio;
}

function downloadYouTubeClip(ytDlp, sourceUrl, realStart, realEnd, rawClip, formatId, formatIds, language) {
  const cookieArgs = getBaseCookieArgs();

  // Prioritaskan HLS/m3u8 agar tidak kena 403 di video & audio
  const audioSelectors = getAudioFormatSelectors(formatId, formatIds, language);
  const videoStrategies = [
    { label: 'HLS/m3u8 H.264 1080p', selector: 'bestvideo[vcodec^=avc1][height<=1080][protocol^=m3u8]' },
    { label: 'HLS/m3u8 1080p', selector: 'bestvideo[height<=1080][protocol^=m3u8]' },
    { label: 'HLS/m3u8 H.264 720p', selector: 'bestvideo[vcodec^=avc1][height<=720][protocol^=m3u8]' },
    { label: 'HLS/m3u8 720p', selector: 'bestvideo[height<=720][protocol^=m3u8]' },
    { label: 'HTTPS H.264 1080p (fallback)', selector: 'bestvideo[vcodec^=avc1][height<=1080][protocol=https]' },
    { label: 'HTTPS 1080p (fallback)', selector: 'bestvideo[height<=1080][protocol=https]' }
  ];
  const attempts = [
    ...videoStrategies
      .filter((strategy) => strategy.selector.includes('protocol^=m3u8'))
      .flatMap((strategy) => audioSelectors.map((audioSelector) => ({ strategy, audioSelector }))),
    ...videoStrategies
      .filter((strategy) => !strategy.selector.includes('protocol^=m3u8'))
      .flatMap((strategy) => audioSelectors.map((audioSelector) => ({ strategy, audioSelector })))
  ].map(({ strategy, audioSelector }) => ({
    label: `${strategy.label} + ${audioSelector}`,
    args: [
      '--no-playlist',
      '--no-progress',
      ...cookieArgs,
      '--ffmpeg-location', FFMPEG_BIN,
      '--download-sections', `*${realStart}-${realEnd}`,
      '--force-keyframes-at-cuts',
      '-f', `${strategy.selector}+${audioSelector}`,
      '--merge-output-format', 'mp4',
      '-o', rawClip,
      sourceUrl
    ]
  }));

  for (const attempt of attempts) {
    fs.rmSync(rawClip, { force: true });
    console.log(`   Mengunduh klip (${attempt.label})...`);
    const res = spawnSync(ytDlp, attempt.args, {
      encoding: 'utf-8',
      maxBuffer: 50 * 1024 * 1024
    });
    if (res.status === 0 && hasVideoStream(rawClip)) return true;
    const errTail = (res.error?.message || res.stderr || res.stdout || '').trim().slice(-300);
    console.warn(`   -> Gagal (${attempt.label}): ${errTail || 'no video stream'}`);
  }

  return false;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout ${label} (${ms}ms)`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function parseJsonSafe(rawText) {
  const noThink = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const cleaned = noThink.replace(/```json|```/gi, '').trim();
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  let jsonStr = '';
  for (let i = 0; i < cleaned.length; i++) {
    const char = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (char === '}' && depth > 0) {
      depth--;
      if (depth === 0) {
        jsonStr = cleaned.slice(start, i + 1);
        break;
      }
    }
  }
  if (!jsonStr) jsonStr = cleaned;
  return JSON.parse(
    jsonStr
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
      .replace(/,\s*([}\]])/g, '$1')
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function resolveGeminiModel() {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!GEMINI_API_KEY) return configured ? [configured] : [];
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': GEMINI_API_KEY },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`ListModels HTTP ${response.status}`);
    const data = await response.json();
    const available = (data.models || [])
      .filter((model) => model.name && model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => model.name.replace(/^models\//, ''));
    const preferred = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    const discovered = [
      ...preferred.filter((name) => available.includes(name)),
      ...available.filter((name) => !preferred.includes(name) && /^gemini-/i.test(name))
    ];
    return [...new Set([configured, ...discovered, ...preferred].filter(Boolean))];
  } catch (err) {
    console.warn(`   ListModels tidak tersedia (${err.message}); memakai fallback Gemini.`);
    return [...new Set([configured, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].filter(Boolean))];
  }
}

function isRetryableApiError(err) {
  return [429, 503].includes(Number(err?.status)) ||
    /timeout|timed out|fetch failed|ECONNRESET/i.test(String(err?.message || ''));
}

async function callAiJson(prompt, validator = (parsed) => Boolean(parsed?.clips?.length)) {
  let lastErr = null;

  if (GEMINI_API_KEY) {
    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const models = await resolveGeminiModel();
    for (const modelName of models) {
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          console.log(`   Memproses dengan ${modelName}${attempt ? ` (retry ${attempt}/2)` : ''}...`);
          const model = genAI.getGenerativeModel({
            model: modelName,
            generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096 }
          });
          const res = await withTimeout(model.generateContent(prompt), 45000, modelName);
          const parsed = parseJsonSafe(res.response.text());
          if (validator(parsed)) {
            console.log(
              parsed?.clips?.length
                ? `   ✅ ${parsed.clips.length} momen terpilih oleh ${modelName}`
                : `   ✅ Respons JSON valid dari ${modelName}`
            );
            return parsed;
          }
          throw new Error(`Respons ${modelName} tidak memenuhi schema.`);
        } catch (err) {
          lastErr = err;
          console.warn(`   ${modelName} dilewati (${err.status || err.message})`);
          if (!isRetryableApiError(err) || attempt === 2) break;
          await sleep(700 * (2 ** attempt));
        }
      }
    }
  }

  if (GROQ_API_KEY) {
    try {
      const mRes = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
        signal: AbortSignal.timeout(10000)
      });
      let groqModels = ['llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
      if (mRes.ok) {
        const md = await mRes.json();
        const ids = (md.data || [])
          .map((m) => m.id)
          .filter((id) => id && !/whisper|guard|tts|embed|safeguard|allam/i.test(id));
        const prio = ids.filter((id) => /llama-4|llama-3\.3|70b|gpt-oss-120b|qwen|llama-3\.1/i.test(id));
        if (prio.length) groqModels = prio.slice(0, 4);
      }

      for (const modelName of groqModels) {
        try {
          console.log(`   Memproses dengan Groq (${modelName})...`);
          const payload = {
            model: modelName,
            messages: [
              {
                role: 'system',
                content: 'Kamu editor clipper Indonesia yang hanya memakai bukti dari input. Jangan mengarang konteks, ucapan, visual, atau detail. Patuhi aturan pemilihan dan schema dari user; balas HANYA dengan JSON valid.'
              },
              { role: 'user', content: prompt }
            ],
            temperature: 0.65,
            max_tokens: 4096
          };
          if (/llama|gpt-oss|qwen/i.test(modelName)) payload.response_format = { type: 'json_object' };
          if (/gpt-oss/i.test(modelName)) payload.reasoning_effort = 'low';
          else if (/qwen/i.test(modelName)) payload.reasoning_effort = 'none';

          let res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${GROQ_API_KEY}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(45000)
          });
          if (!res.ok && res.status === 400) {
            delete payload.reasoning_effort;
            delete payload.response_format;
            res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${GROQ_API_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(45000)
            });
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          const parsed = parseJsonSafe(json?.choices?.[0]?.message?.content || '');
          if (validator(parsed)) {
            console.log(
              parsed?.clips?.length
                ? `   ✅ ${parsed.clips.length} momen terpilih oleh Groq (${modelName})`
                : `   ✅ Respons JSON valid dari Groq (${modelName})`
            );
            return parsed;
          }
        } catch (err) {
          lastErr = err;
          console.warn(`   Groq ${modelName} dilewati (${err.message})`);
        }
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Semua model AI gagal memilih momen highlight.');
}

// ---- Kalibrasi Kotak Facecam & Gameplay ----
async function runCalibration(opts, preset, ytDlp) {
  const isMeme = preset.layout?.mode === 'meme_top_caption';
  const sampleTimes = String(opts.at || '00:10:00').split(',').map((value) => value.trim()).filter(Boolean);
  if (!sampleTimes.length) throw new Error('--at memerlukan setidaknya satu timestamp.');
  const effectiveCrop = isMeme ? getEffectiveMemeCrop(opts, preset) : null;
  if (isMeme) {
    const renderLayout = opts.renderLayout || preset.layout?.defaultRenderLayout || 'pov_bar';
    const usesSlowZoom = preset.layout?.renderLayouts?.[renderLayout]?.slowZoom === true;
    console.log(`   Preset layout.videoCrop: ${JSON.stringify(preset.layout?.videoCrop || null)}`);
    console.log(`   Slow zoom: ${usesSlowZoom ? 'aktif saat render' : 'tidak digunakan'}; crop aktif: ${JSON.stringify(effectiveCrop || 'full-frame fit')}`);
    console.log(`   Filter crop: ${getMemeVideoCropFilter(effectiveCrop) || '(none; fit full frame)'}`);
    if (opts.crop) console.log(`   Override --crop aktif: ${JSON.stringify(opts.crop)}`);
  } else {
    console.log(
      opts.crop
        ? `   Facecam memakai crop manual --crop: ${JSON.stringify(opts.crop)}.`
        : '   Tidak ada crop facecam eksplisit; kalibrasi menampilkan frame penuh.'
    );
  }
  console.log(`1. Membuat ${sampleTimes.length} snapshot kalibrasi dengan kotak crop pada frame sumber penuh...`);

  const c = opts.crop;
  const g = preset.game;
  const box = isMeme ? effectiveCrop || { x: 0, y: 0, w: 1, h: 1 } : c || { x: 0, y: 0, w: 1, h: 1 };
  const cropIsFull = box.x === 0 && box.y === 0 && box.w === 1 && box.h === 1;
  const filters = ['drawgrid=w=iw/10:h=ih/10:t=2:c=yellow@0.55'];
  if (!isMeme && g && [g.x, g.y, g.w, g.h].every(Number.isFinite)) {
    filters.push(`drawbox=x=iw*${g.x}:y=ih*${g.y}:w=iw*${g.w}:h=ih*${g.h}:color=cyan@0.75:t=4`);
  }
  filters.push(`drawbox=x=iw*${box.x}:y=ih*${box.y}:w=iw*${box.w}:h=ih*${box.h}:color=red@0.90:t=6`);
  const videoFilter = filters.join(',');
  const outputs = [];

  for (let index = 0; index < sampleTimes.length; index++) {
    const atText = sampleTimes[index];
    const atSec = parseTimeToSec(atText);
    if (!Number.isFinite(atSec) || atSec < 0) throw new Error(`Timestamp --at tidak valid: ${atText}`);
    const sampleVideo = path.join(TMP_DIR, `calib_sample_${index}.mp4`);
    const safeTime = formatHms(atSec).replace(/:/g, '-');
    const suffix = sampleTimes.length === 1 ? '' : `_${safeTime}`;
    const outImg = path.join(ROOT, `calib_${preset.name}${suffix}.jpg`);

    if (opts.isLocal) {
      const frameResult = spawnSync(
        FFMPEG_BIN,
        ['-y', '-ss', String(atSec), '-i', opts.source, '-frames:v', '1', '-vf', videoFilter, '-q:v', '3', outImg],
        { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 }
      );
      if (frameResult.status !== 0 || !fs.existsSync(outImg)) {
        throw new Error(`Gagal membuat snapshot kalibrasi ${atText}: ${(frameResult.stderr || frameResult.error?.message || '').trim().slice(-500)}`);
      }
    } else {
      const downloadResult = spawnSync(
        ytDlp,
        [
          '--no-playlist',
          '--ffmpeg-location', FFMPEG_BIN,
          '--download-sections', `*${atSec}-${atSec + 3}`,
          '-f', 'best[height<=720][ext=mp4]/best[height<=720]/best',
          '-o', sampleVideo,
          opts.source
        ],
        { encoding: 'utf-8', maxBuffer: 12 * 1024 * 1024 }
      );
      if (downloadResult.status !== 0 || !fs.existsSync(sampleVideo)) {
        throw new Error(`Gagal mengambil frame kalibrasi ${atText}: ${(downloadResult.stderr || downloadResult.stdout || '').trim().slice(-500)}`);
      }
      const frameResult = spawnSync(
        FFMPEG_BIN,
        ['-y', '-i', sampleVideo, '-frames:v', '1', '-vf', videoFilter, '-q:v', '3', outImg],
        { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 }
      );
      if (frameResult.status !== 0 || !fs.existsSync(outImg)) {
        throw new Error(`Gagal membuat snapshot kalibrasi ${atText}: ${(frameResult.stderr || frameResult.error?.message || '').trim().slice(-500)}`);
      }
    }
    fs.rmSync(sampleVideo, { force: true });

    outputs.push(outImg);
    console.log(`✅ ${atText}: ${outImg} | rectangle=${JSON.stringify(box)}${cropIsFull ? ' (full frame)' : ''}`);
  }

  if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
    for (const outImg of outputs) {
      const form = new FormData();
      form.append('chat_id', TELEGRAM_CHAT_ID);
      form.append('caption', `Kalibrasi "${preset.name}" — kotak MERAH adalah crop aktif; frame sumber penuh untuk verifikasi scene.`);
      form.append('photo', new Blob([fs.readFileSync(outImg)], { type: 'image/jpeg' }), path.basename(outImg));
      const response = await telegramFetchWithRetry(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`,
        { method: 'POST', body: form },
        'sendPhoto'
      );
      if (response) console.log(`✅ Snapshot terkirim ke Telegram: ${path.basename(outImg)}`);
    }
  }
}

// ---- Transkrip & Deteksi Lonjakan Audio ----
function normalizeSubtitleWord(word) {
  return String(word || '').toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N}]+/gu, '');
}

function cleanTimestampedWords(inputWords, clipDuration = Infinity) {
  const sortedWords = inputWords
    .map((word, index) => ({
      word: String(word.word || '').trim(),
      start: Number(word.start),
      end: Number(word.end),
      index
    }))
    .filter((word) =>
      word.word &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end) &&
      word.end > word.start &&
      word.start < clipDuration &&
      word.end > 0
    )
    .map((word) => ({
      ...word,
      start: Math.max(0, word.start),
      end: Math.min(clipDuration, word.end)
    }))
    .filter((word) => word.end > word.start)
    .sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);

  const words = [];
  for (const word of sortedWords) {
    const token = normalizeSubtitleWord(word.word);
    if (token) {
      const rollingDuplicate = words.slice(-12).some((previous) => {
        const sameToken = normalizeSubtitleWord(previous.word) === token;
        const closeInTime = word.start - previous.start <= 2.5;
        const overlaps = word.start <= previous.end + 0.12 && word.end > previous.start;
        return sameToken && closeInTime && overlaps;
      });
      if (rollingDuplicate) continue;
    }

    while (words.length && words[words.length - 1].end > word.start) {
      const previous = words[words.length - 1];
      previous.end = word.start;
      if (previous.end > previous.start) break;
      words.pop();
    }
    if (word.end <= word.start) continue;
    words.push({ word: word.word, start: word.start, end: word.end });
  }
  return words;
}

function parseJson3Subtitles(filePath) {
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const words = [];

  for (const ev of data.events || []) {
    if (!ev.segs) continue;
    const baseMs = Number(ev.tStartMs) || 0;
    const durationMs = Number(ev.dDurationMs) || 2000;

    for (let s = 0; s < ev.segs.length; s++) {
      const seg = ev.segs[s];
      const rawText = String(seg.utf8 || '').replace(/\n/g, ' ').trim();
      if (!rawText) continue;

      const startSec = (baseMs + (Number(seg.tOffsetMs) || 0)) / 1000;
      const nextSeg = ev.segs[s + 1];
      const endSec = nextSeg
        ? (baseMs + (Number(nextSeg.tOffsetMs) || 0)) / 1000
        : (baseMs + durationMs) / 1000;
      const span = endSec - startSec;
      if (!Number.isFinite(span) || span <= 0) continue;

      const parts = rawText.split(/\s+/).filter(Boolean);
      const totalChars = parts.reduce((sum, part) => sum + part.length, 0) || 1;
      let consumedChars = 0;
      for (const part of parts) {
        const partStart = startSec + (consumedChars / totalChars) * span;
        consumedChars += part.length;
        const partEnd = startSec + (consumedChars / totalChars) * span;
        words.push({ word: part, start: partStart, end: partEnd });
      }
    }
  }

  return cleanTimestampedWords(words);
}

function buildCompactTranscript(words, chunkSec = 10) {
  const buckets = new Map();
  for (const w of words) {
    const key = Math.floor(w.start / chunkSec) * chunkSec;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(w.word);
  }
  const lines = [];
  for (const [sec, list] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    lines.push(`[${formatHms(sec)} | ${sec}s] ${list.join(' ')}`);
  }
  return lines.join('\n');
}

function detectAudioSpikes(audioPath, totalDur) {
  console.log('   Mendeteksi lonjakan volume / teriakan / tawa...');
  spawnSync(
    FFMPEG_BIN,
    [
      '-y', '-i', audioPath,
      '-vn', '-ac', '1', '-ar', '8000',
      '-af', 'asetnsamples=n=8000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=rms.txt',
      '-f', 'null', '-'
    ],
    { cwd: TMP_DIR, stdio: 'ignore' }
  );

  const rmsFile = path.join(TMP_DIR, 'rms.txt');
  if (!fs.existsSync(rmsFile)) return [];

  const content = fs.readFileSync(rmsFile, 'utf-8');
  const samples = [];
  let currentSec = 0;

  for (const line of content.split(/\r?\n/)) {
    const tMatch = line.match(/pts_time:([0-9.]+)/);
    if (tMatch) {
      currentSec = Math.floor(parseFloat(tMatch[1]));
      continue;
    }
    const rMatch = line.match(/RMS_level=([-0-9.inf]+)/i);
    if (rMatch) {
      const val = rMatch[1].includes('inf') ? -60 : Math.max(-60, parseFloat(rMatch[1]));
      samples.push({ sec: currentSec, db: val });
    }
  }

  if (samples.length === 0) return [];
  const sortedDb = samples.map((s) => s.db).sort((a, b) => a - b);
  const medianDb = sortedDb[Math.floor(sortedDb.length / 2)];
  const streamLen = totalDur || samples[samples.length - 1]?.sec || 0;
  const bucketSize = streamLen > 1800 ? 1200 : Math.max(1, streamLen);
  const bucketCount = Math.max(1, Math.ceil(streamLen / bucketSize));
  const perBucket = Math.max(3, Math.floor(40 / bucketCount));
  const picked = [];

  for (let b = 0; b < bucketCount; b++) {
    const start = b * bucketSize;
    const end = start + bucketSize;
    const bucketCands = samples
      .filter((s) => s.sec >= start && s.sec < end && s.db >= medianDb + 3.0)
      .sort((a, b) => b.db - a.db);

    let taken = 0;
    for (const c of bucketCands) {
      if (picked.every((p) => Math.abs(p.sec - c.sec) >= 20)) {
        picked.push({ sec: c.sec, boost: Number((c.db - medianDb).toFixed(1)), db: Number(c.db.toFixed(1)) });
        taken++;
        if (taken >= perBucket) break;
      }
    }
  }
  return picked.sort((a, b) => a.sec - b.sec);
}

function snapClipToNearbyPauses(startSec, endSec, words, totalDur, minDur, maxDur) {
  const sortedWords = cleanTimestampedWords(words, totalDur);
  const pauses = [];
  for (let i = 0; i < sortedWords.length - 1; i++) {
    const before = sortedWords[i];
    const after = sortedWords[i + 1];
    if (after.start - before.end >= 0.18) pauses.push({ before: before.end, after: after.start });
  }

  let snappedStart = startSec;
  const startCandidates = pauses
    .map((pause) => pause.after)
    .filter((point) => Math.abs(point - startSec) <= 0.8 && point < endSec)
    .sort((a, b) => Math.abs(a - startSec) - Math.abs(b - startSec));
  for (const point of startCandidates) {
    const duration = endSec - point;
    if (duration >= minDur && duration <= maxDur) {
      snappedStart = point;
      break;
    }
  }

  let snappedEnd = endSec;
  const endCandidates = pauses
    .map((pause) => pause.before)
    .filter((point) => Math.abs(point - endSec) <= 0.8 && point > snappedStart)
    .sort((a, b) => Math.abs(a - endSec) - Math.abs(b - endSec));
  for (const point of endCandidates) {
    const duration = point - snappedStart;
    if (duration >= minDur && duration <= maxDur) {
      snappedEnd = point;
      break;
    }
  }
  return {
    start_sec: Math.max(0, snappedStart),
    end_sec: Math.min(totalDur, snappedEnd)
  };
}

function parseFiniteSeconds(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return NaN;
  if (typeof value !== 'number' && typeof value !== 'string') return NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function hookMatchesPunchline(hookLine, transcriptWords, startSec, punchlineEnd) {
  const hookTokens = String(hookLine || '').toLocaleLowerCase('id-ID').match(/[\p{L}\p{N}]+/gu) || [];
  if (!hookTokens.length) return false;
  const endingWords = transcriptWords
    .filter((word) => Number(word.end) <= punchlineEnd && Number(word.end) >= Math.max(startSec, punchlineEnd - 8))
    .sort((a, b) => Number(a.start) - Number(b.start));
  if (!endingWords.length) return false;
  let sentenceStart = 0;
  for (let i = endingWords.length - 2; i >= 0; i--) {
    if (/[.!?…]["')\]]?$/.test(String(endingWords[i].word || '').trim())) {
      sentenceStart = i + 1;
      break;
    }
  }
  const punchlineTokens = endingWords
    .slice(sentenceStart)
    .flatMap((word) => String(word.word || '').toLocaleLowerCase('id-ID').match(/[\p{L}\p{N}]+/gu) || []);
  return punchlineTokens.some((_, index) =>
    hookTokens.every((token, tokenIndex) => punchlineTokens[index + tokenIndex] === token)
  );
}

function normalizePeakClip(
  clip,
  totalDur,
  minDur,
  maxDur,
  manualShortRange = false,
  audioSpikes = [],
  transcriptWords = [],
  validatePunchlineEnd = false
) {
  const archetypes = ['comedy_banter', 'hype_clutch', 'hot_take', 'micro_loop'];
  const archetype = archetypes.includes(clip?.archetype) ? clip.archetype : 'comedy_banter';
  const scores = clip?.scores || {};
  const scoreWeights = {
    self_contained: 0.20,
    hook_0_2s: 0.25,
    causality: 0.15,
    arousal_or_bv: 0.20,
    peak_end_fit: 0.20
  };
  const computedScore = Object.entries(scoreWeights).reduce(
    (total, [key, weight]) => total + Math.max(0, Math.min(10, parseFiniteSeconds(scores[key]) || 0)) * weight,
    0
  );
  const totalScore = computedScore;
  const rawStart = parseFiniteSeconds(clip?.start_sec);
  const rawEnd = parseFiniteSeconds(clip?.end_sec);
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawEnd <= rawStart) {
    console.warn(`   Kandidat ditolak: end_sec <= start_sec atau timestamp tidak valid (archetype=${archetype}).`);
    return null;
  }

  let startSec = Math.max(0, Math.min(totalDur, rawStart));
  let endSec = Math.max(0, Math.min(totalDur, rawEnd));
  let repairReason = startSec !== rawStart || endSec !== rawEnd ? 'timestamp di-clamp ke durasi audio' : '';
  if (endSec <= startSec) {
    console.warn(`   Kandidat ditolak: end_sec <= start_sec setelah clamp (${startSec.toFixed(2)}-${endSec.toFixed(2)}).`);
    return null;
  }

  const rawPeak = parseFiniteSeconds(clip?.peak_sec);
  let peakSec = Number.isFinite(rawPeak) && rawPeak >= startSec && rawPeak <= endSec ? rawPeak : NaN;
  if (!Number.isFinite(peakSec)) {
    const nearbySpike = audioSpikes
      .map((spike) => parseFiniteSeconds(spike?.sec))
      .filter((sec) => Number.isFinite(sec) && sec >= startSec && sec <= endSec)
      .sort((a, b) => Math.abs(a - (startSec + endSec) / 2) - Math.abs(b - (startSec + endSec) / 2))[0];
    const archetypePeakRatio = {
      comedy_banter: 0.80,
      hype_clutch: 0.75,
      hot_take: 0.60,
      micro_loop: 0.50
    }[archetype];
    peakSec = Number.isFinite(nearbySpike)
      ? nearbySpike
      : startSec + (endSec - startSec) * archetypePeakRatio;
    repairReason = [
      repairReason,
      Number.isFinite(nearbySpike) ? 'peak diganti spike audio terdekat' : `peak diestimasi untuk ${archetype}`
    ].filter(Boolean).join('; ');
  }

  const hookWords = String(clip?.hook_line || '').trim().split(/\s+/).filter(Boolean);
  let hookLine = hookWords.slice(0, 8).join(' ');
  let validatedPunchlineEnd = NaN;
  if (hookWords.length > 8) {
    repairReason = [repairReason, 'hook_line dipangkas menjadi maksimal 8 kata'].filter(Boolean).join('; ');
  }
  const originalStart = startSec;
  const originalEnd = endSec;
  const availableDuration = endSec - startSec;
  const effectiveMaxDur = archetype === 'micro_loop' && minDur <= 15 && !validatePunchlineEnd
    ? Math.min(maxDur, 15)
    : maxDur;
  const targetDuration = Math.min(totalDur, effectiveMaxDur, Math.max(minDur, availableDuration));
  if (targetDuration < availableDuration - 0.01 || targetDuration > availableDuration + 0.01) {
    const peakRatio = (peakSec - startSec) / availableDuration;
    startSec = Math.max(0, Math.min(totalDur - targetDuration, peakSec - targetDuration * peakRatio));
    endSec = startSec + targetDuration;
    peakSec = Math.max(startSec, Math.min(endSec, peakSec));
    repairReason = [repairReason, 'durasi di-trim/clamp ke batas --min/--max'].filter(Boolean).join('; ');
  }
  if (totalDur < minDur && manualShortRange) {
    startSec = 0;
    endSec = totalDur;
    peakSec = Math.max(startSec, Math.min(endSec, peakSec));
    repairReason = [repairReason, 'rentang manual pendek dipertahankan'].filter(Boolean).join('; ');
  }

  if (validatePunchlineEnd) {
    let punchlineEnd = parseFiniteSeconds(clip?.punchline_end_sec);
    if (!Number.isFinite(punchlineEnd)) {
      const sentenceEnds = transcriptWords
        .filter((word) => /[.!?…]["')\]]?$/.test(String(word.word || '').trim()))
        .map((word) => Number(word.end))
        .filter((sec) => Number.isFinite(sec) && sec >= Math.max(startSec, peakSec - 3) && sec <= Math.min(totalDur, peakSec + 4));
      punchlineEnd = sentenceEnds.sort((a, b) => Math.abs(a - peakSec) - Math.abs(b - peakSec))[0];
    }
    if (Number.isFinite(punchlineEnd) && punchlineEnd >= startSec && punchlineEnd <= totalDur) {
      validatedPunchlineEnd = punchlineEnd;
      const maximumEnd = Math.min(totalDur, startSec + effectiveMaxDur);
      const repairedEnd = Math.min(maximumEnd, punchlineEnd + 0.8);
      if (punchlineEnd > maximumEnd || repairedEnd - startSec < minDur) {
        console.warn(
          `   Kandidat split ditolak agar ending tidak memotong/menjauh dari punchline: punchline_end_sec=${punchlineEnd.toFixed(2)}, ` +
          `batas_end=${maximumEnd.toFixed(2)}, durasi_akhir=${(repairedEnd - startSec).toFixed(2)}s.`
        );
        return null;
      }
      if (Math.abs(endSec - repairedEnd) > 0.05) {
        endSec = repairedEnd;
        repairReason = [repairReason, 'akhir klip disetel maksimal 0.8s setelah punchline'].filter(Boolean).join('; ');
      }
    } else {
      console.warn('   Kandidat split ditolak: punchline_end_sec tidak tersedia dan tidak ada batas kalimat transkrip yang dekat peak.');
      return null;
    }
  }
  if (
    validatePunchlineEnd &&
    hookLine &&
    !hookMatchesPunchline(hookLine, transcriptWords, startSec, validatedPunchlineEnd)
  ) {
    hookLine = '';
    repairReason = [repairReason, 'hook_line dihapus karena tidak cocok persis dengan frasa punchline'].filter(Boolean).join('; ');
  }

  peakSec = Math.min(peakSec, endSec);
  const ratio = endSec > startSec ? (peakSec - startSec) / (endSec - startSec) : NaN;
  const rejectedForScore = totalScore < 5.5 && !manualShortRange;
  console.log(
    `   Kandidat ${rejectedForScore ? 'ditolak' : repairReason ? 'disesuaikan' : 'valid'}: ` +
    `start_sec=${startSec.toFixed(2)}, end_sec=${endSec.toFixed(2)}, peak_sec=${peakSec.toFixed(2)}, ` +
    `rasio=${Number.isFinite(ratio) ? ratio.toFixed(3) : 'n/a'}, archetype=${archetype}, ` +
    `total_score=${totalScore.toFixed(2)}${repairReason ? `; alasan=${repairReason}` : ''}` +
    `${rejectedForScore ? '; alasan=total_score < 5.5' : ''}.`
  );
  if (rejectedForScore) return null;
  return {
    ...clip,
    start_sec: startSec,
    end_sec: endSec,
    peak_sec: peakSec,
    archetype,
    hook_line: hookLine,
    total_score: totalScore,
    manualShortRange,
    adjusted: Math.abs(startSec - originalStart) > 0.01 || Math.abs(endSec - originalEnd) > 0.01
  };
}

function normalizeMemeClip(clip, totalDur, words, minDur, maxDur) {
  const toFiniteNumber = (value) => value == null || value === '' ? NaN : Number(value);
  const startSec = toFiniteNumber(clip.start_sec);
  const endSec = toFiniteNumber(clip.end_sec);
  const duration = endSec - startSec;
  const isShortWholeRange = startSec === 0 && endSec === totalDur && totalDur < minDur;
  if (
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    startSec < 0 ||
    endSec > totalDur ||
    (duration < minDur && !isShortWholeRange) ||
    duration > maxDur
  ) {
    return null;
  }
  const snapped = snapClipToNearbyPauses(startSec, endSec, words, totalDur, minDur, maxDur);
  return { ...clip, ...snapped };
}

function buildMemeSpikeFallback(spikes, totalDur, count, words, minDur, maxDur, existingClips = []) {
  const captions = ['Reaksi spontan'];
  const clips = [...existingClips];
  for (const spike of [...spikes].sort((a, b) => b.boost - a.boost)) {
    let startSec = Math.max(0, spike.sec - 3.5);
    let endSec = Math.min(totalDur, spike.sec + 15);
    if (endSec - startSec < minDur) startSec = Math.max(0, endSec - minDur);
    if (endSec - startSec < minDur) endSec = Math.min(totalDur, startSec + minDur);
    const candidate = normalizeMemeClip({
      start_sec: startSec,
      end_sec: endSec,
      spike_sec: spike.sec
    }, totalDur, words, minDur, maxDur);
    if (!candidate) continue;
    if (clips.some((clip) => candidate.start_sec < clip.end_sec + 2 && candidate.end_sec > clip.start_sec - 2)) continue;
    clips.push({
      ...candidate,
      title: 'Reaksi spontan',
      caption: captions[clips.length % captions.length],
      audioMode: 'mute',
      reason: `Lonjakan audio ${spike.boost} dB terdeteksi; verifikasi konteks sebelum publikasi.`,
      tags: '#meme #gaming'
    });
    if (clips.length >= count) break;
  }
  return clips;
}

function getYouTubeHeatmap(ytDlp, sourceUrl) {
  try {
    console.log('   Mengecek grafik Most Replayed (heatmap) YouTube...');
    const res = spawnSync(ytDlp, ['--no-playlist', '-J', '--skip-download', sourceUrl], {
      encoding: 'utf-8',
      maxBuffer: 30 * 1024 * 1024
    });
    if (res.status !== 0 || !res.stdout) {
      const error = (res.stderr || res.error?.message || '').trim().slice(-300);
      console.warn(`   Heatmap YouTube tidak tersedia${error ? `: ${error}` : '.'}`);
      return [];
    }

    const data = JSON.parse(res.stdout);
    const heatmap = Array.isArray(data.heatmap) ? data.heatmap : [];
    const ranked = heatmap
      .filter((item) => (item.value || 0) >= 0.35)
      .sort((a, b) => (b.value || 0) - (a.value || 0));
    const picked = [];

    for (const item of ranked) {
      const mid = Math.floor(((item.start_time || 0) + (item.end_time || 0)) / 2);
      if (picked.every((peak) => Math.abs(peak.sec - mid) >= 25)) {
        picked.push({ sec: mid, score: Number((item.value || 0).toFixed(2)) });
        if (picked.length >= 15) break;
      }
    }
    return picked.sort((a, b) => a.sec - b.sec);
  } catch (err) {
    console.warn(`   Heatmap YouTube dilewati (${err.message}).`);
    return [];
  }
}

function hasRepetitiveWhisperLoop(text) {
  const tokens = String(text || '').toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  if (tokens.length < 3) return false;
  for (let phraseLength = 1; phraseLength <= Math.min(4, Math.floor(tokens.length / 3)); phraseLength++) {
    for (let start = 0; start + phraseLength * 3 <= tokens.length; start++) {
      const phrase = tokens.slice(start, start + phraseLength).join(' ');
      if (
        tokens.slice(start + phraseLength, start + phraseLength * 2).join(' ') === phrase &&
        tokens.slice(start + phraseLength * 2, start + phraseLength * 3).join(' ') === phrase
      ) {
        return true;
      }
    }
  }
  return false;
}

async function transcribeWithGroqWhisper(audioFilePath, whisperPrompt = '', language = null, onRawTimestamps = null) {
  if (!GROQ_API_KEY) return null;
  const sourceDuration = getMediaDuration(audioFilePath);
  if (sourceDuration < 20 || sourceDuration > 60) {
    console.warn(`   Whisper dilewati: durasi kandidat ${sourceDuration.toFixed(2)}s di luar guard 20-60s.`);
    return null;
  }
  const maxBytes = 24 * 1024 * 1024;
  let uploadPath = audioFilePath;
  if (fs.statSync(uploadPath).size > maxBytes) {
    const compressedPath = path.join(TMP_DIR, `whisper_upload_${Date.now()}.mp3`);
    const compressRes = spawnSync(
      FFMPEG_BIN,
      ['-y', '-i', audioFilePath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', compressedPath],
      { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
    );
    if (compressRes.status !== 0 || !fs.existsSync(compressedPath)) {
      console.warn(`   Kompresi audio untuk Whisper gagal${compressRes.stderr ? `: ${compressRes.stderr.trim().slice(-250)}` : '.'}`);
      return null;
    }
    if (fs.statSync(compressedPath).size > maxBytes) {
      fs.rmSync(compressedPath, { force: true });
      console.warn('   File audio tetap > 24 MB setelah kompresi; Whisper dilewati.');
      return null;
    }
    uploadPath = compressedPath;
  }

  let audioBuffer;
  try {
    audioBuffer = fs.readFileSync(uploadPath);
  } finally {
    if (uploadPath !== audioFilePath) fs.rmSync(uploadPath, { force: true });
  }
  const extension = path.extname(uploadPath).toLowerCase();
  const mimeTypeByExtension = {
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.webm': 'audio/webm'
  };
  const mimeType = mimeTypeByExtension[extension] || 'application/octet-stream';
  const fileName = `audio${extension || '.bin'}`;
  const whisperLanguage = normalizeTrackLanguage(language);
  let data = null;
  for (let attempt = 0; attempt <= 2; attempt++) {
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: mimeType }), fileName);
    form.append('model', 'whisper-large-v3-turbo');
    if (whisperLanguage) form.append('language', whisperLanguage);
    form.append('temperature', '0');
    if (whisperPrompt) form.append('prompt', whisperPrompt.slice(0, 500));
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    try {
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(45000)
      });
      if (!res.ok) {
        const err = new Error(`Groq Whisper HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
        err.status = res.status;
        throw err;
      }
      data = await res.json();
      break;
    } catch (err) {
      console.warn(`   Groq Whisper gagal${attempt ? ` (retry ${attempt}/2)` : ''}: ${err.message}`);
      if (!isRetryableApiError(err) || attempt === 2) return null;
      await sleep(700 * (2 ** attempt));
    }
  }
  if (!data) return null;
  const isArtifact = (text) => /\b(amara\.org|subtitles by|terjemahan oleh|transcribed by)\b/i.test(text);
  const segments = Array.isArray(data.segments) ? data.segments : [];
  const acceptedSegments = new Set();
  const seenPhrases = new Map();
  for (const segment of [...segments].sort((a, b) => Number(a.start) - Number(b.start))) {
    const text = String(segment.text || '').trim();
    const noSpeechProbability = Number(segment.no_speech_prob);
    const compressionRatio = Number(segment.compression_ratio);
    const start = Number(segment.start);
    const end = Number(segment.end);
    const phrase = text.toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const phraseWordCount = phrase ? phrase.split(/\s+/).length : 0;
    const previousPhrase = seenPhrases.get(phrase);
    const silentGapDuplicate = previousPhrase &&
      phraseWordCount >= 3 &&
      start - previousPhrase.end > 0.45 &&
      start - previousPhrase.end <= 12 &&
      ((Number.isFinite(noSpeechProbability) && noSpeechProbability >= 0.25) ||
        (Number.isFinite(compressionRatio) && compressionRatio >= 1.8));
    if (
      !text ||
      isArtifact(text) ||
      (Number.isFinite(noSpeechProbability) && noSpeechProbability > 0.6) ||
      (Number.isFinite(compressionRatio) && compressionRatio > 2.4) ||
      hasRepetitiveWhisperLoop(text) ||
      silentGapDuplicate
    ) {
      continue;
    }
    acceptedSegments.add(segment);
    if (phrase && Number.isFinite(end)) seenPhrases.set(phrase, { end });
  }
  const rawTimestampWords = [];
  if (Array.isArray(data.words) && data.words.length > 0) {
    for (const word of data.words) {
      rawTimestampWords.push({
        word: String(word.word || '').trim(),
        start: word.start,
        end: word.end
      });
    }
  } else {
    for (const segment of segments) {
      const text = String(segment.text || '').trim();
      const parts = text.split(/\s+/).filter(Boolean);
      const start = Number(segment.start);
      const end = Number(segment.end);
      if (!parts.length || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const duration = (end - start) / parts.length;
      parts.forEach((word, index) => {
        rawTimestampWords.push({ word, start: start + index * duration, end: start + (index + 1) * duration });
      });
    }
  }
  if (onRawTimestamps) onRawTimestamps(rawTimestampWords);

  const words = [];

  if (Array.isArray(data.words) && data.words.length > 0) {
    for (const w of data.words) {
      const txt = String(w.word || '').trim();
      const start = Number(w.start);
      const end = Number(w.end);
      if (!txt || isArtifact(txt) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const midpoint = (start + end) / 2;
      const segment = segments.find((item) =>
        midpoint >= Number(item.start) - 0.05 && midpoint <= Number(item.end) + 0.05
      );
      if (segment && !acceptedSegments.has(segment)) continue;
      if (/^[\p{P}\p{S}]+$/u.test(txt)) continue;
      if (
        /^\d+[.)]?$/.test(txt) &&
        segment &&
        String(segment.text || '').trim().split(/\s+/).filter(Boolean).length <= 1
      ) {
        continue;
      }
      words.push({ word: txt, start, end });
    }
  } else {
    for (const seg of acceptedSegments) {
      const raw = String(seg.text || '').trim();
      if (!raw) continue;
      const parts = raw.split(/\s+/).filter(Boolean);
      if (!parts.length) continue;
      const start = Number(seg.start);
      const end = Number(seg.end);
      const span = end - start;
      if (!Number.isFinite(start) || !Number.isFinite(end) || span <= 0) continue;
      let cur = start;
      for (const p of parts) {
        const d = span / parts.length;
        if (
          !/^[\p{P}\p{S}]+$/u.test(p) &&
          !(parts.length === 1 && /^\d+[.)]?$/.test(p))
        ) {
          words.push({ word: p, start: cur, end: cur + d });
        }
        cur += d;
      }
    }
  }

  const cleanedWords = cleanTimestampedWords(words);
  return cleanedWords.filter((word, index, list) => {
    if (!/^\d+[.)]?$/.test(word.word)) return true;
    const previous = list[index - 1];
    const next = list[index + 1];
    const hasNearbySpeech =
      (previous && word.start - previous.end <= 0.75) ||
      (next && next.start - word.end <= 0.75);
    return Boolean(hasNearbySpeech);
  });
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round((Number.isFinite(sec) ? sec : 0) * 1000));
  const h = String(Math.floor(totalMs / 3600000)).padStart(2, '0');
  const m = String(Math.floor((totalMs % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((totalMs % 60000) / 1000)).padStart(2, '0');
  const ms = String(totalMs % 1000).padStart(3, '0');
  return `${h}:${m}:${s},${ms}`;
}

function buildSrtContent(words) {
  const lines = [];
  let index = 1;
  for (let i = 0; i < words.length; i += 3) {
    const group = words.slice(i, i + 3);
    const start = group[0].start;
    const spokenEnd = group[group.length - 1].end;
    const end = Math.min(spokenEnd + 0.3, Math.max(start + 0.18, spokenEnd));
    lines.push(`${index++}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${group.map((word) => word.word).join(' ')}\n`);
  }
  return lines.join('\n');
}

// ---- Subtitle ASS Bergaya Snappy Clipper (Tepat di Garis Tengah) ----
function formatAssTime(sec) {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(safe % 60)).padStart(2, '0');
  const cs = String(Math.min(99, Math.round((safe % 1) * 100))).padStart(2, '0');
  return `${h}:${m}:${s}.${cs}`;
}

function escapeAssText(str) {
  return String(str || '').replace(/[\\{}]/g, '');
}

function wrapHookText(str, maxChars = 24) {
  const words = String(str || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 2).join('\\N');
}

function wrapCaptionLines(caption, maxWords = 12, maxLines = 3) {
  const sourceLines = String(caption || '').trim().split(/\r?\n|\s+\/\s+/).filter(Boolean);
  const lines = [];
  let wordCount = 0;
  for (const sourceLine of sourceLines) {
    let current = '';
    let wordsOnLine = 0;
    for (const word of sourceLine.trim().split(/\s+/).filter(Boolean)) {
      if (wordCount >= maxWords) break;
      const candidate = current ? `${current} ${word}` : word;
      if (current && (candidate.length > 32 || wordsOnLine >= 6)) {
        lines.push(current);
        current = word;
        wordsOnLine = 1;
      } else {
        current = candidate;
        wordsOnLine++;
      }
      wordCount++;
    }
    if (current) lines.push(current);
    if (wordCount >= maxWords) break;
  }
  if (lines.length <= maxLines) return lines;
  return [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(' ')];
}

function isBayboCaptionLengthValid(caption) {
  const wordCount = String(caption || '')
    .trim()
    .split(/\r?\n|\s+\/\s+/)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return wordCount >= 4 && wordCount <= 12;
}

function isBayboCaptionValid(caption, renderLayout) {
  if (!isBayboCaptionLengthValid(caption)) return false;
  if (renderLayout !== 'stream_topleft') return true;
  const lines = String(caption || '').trim().split(/\r?\n|\s+\/\s+/).filter(Boolean);
  return lines.length === 2;
}

function formatBayboCaption(caption, renderLayout) {
  if (renderLayout === 'stream_topleft') {
    return String(caption || '')
      .trim()
      .split(/\r?\n|\s+\/\s+/)
      .map((line) => line.trim())
      .join('\n');
  }
  return wrapCaptionLines(caption, 12, 2).join('\n');
}

function containsGamingJargon(words, startSec, endSec) {
  const transcript = words
    .filter((word) => word.start >= startSec && word.start <= endSec)
    .map((word) => word.word)
    .join(' ');
  return /\b(?:f3|clean|impon|opang|ht|opj|bdf|gacha|server|roleplay|rp|npc|quest|guild|lobby|spawn|rank|admin|inventory|loot|respawn|loadout|pelantikan|perang geng|gta rp)\b/i.test(transcript);
}

function getDrawtextFontOption() {
  const fontsDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts');
  const candidates = ['segoeuib.ttf', 'arialbd.ttf', 'arial.ttf'];
  const fontPath = candidates.map((font) => path.join(fontsDir, font)).find((candidate) => fs.existsSync(candidate));
  if (!fontPath) {
    throw new Error(`Font bold tidak ditemukan. Pasang Segoe UI Bold atau Arial Bold di ${fontsDir}.`);
  }
  const escapedPath = fontPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `fontfile='${escapedPath}'`;
}

function writeTextfile(name, text) {
  const fileName = `${name}.txt`;
  fs.writeFileSync(path.join(TMP_DIR, fileName), String(text || '').replace(/\r?\n/g, ' '), 'utf8');
  return fileName;
}

function makeCaptionDrawtext(
  caption,
  style,
  prefix,
  enable = '',
  headerHeight = 250,
  placement = 'header_center',
  maxLines = 3
) {
  const lines = wrapCaptionLines(caption, 12, maxLines).slice(0, maxLines);
  if (!lines.length) return [];
  const fontOption = getDrawtextFontOption();
  const longestLine = Math.max(...lines.map((line) => line.length));
  const fontSize = Math.max(38, Math.min(56, Math.floor(1000 / Math.max(1, longestLine * 0.53))));
  const colors = style === 'black_solid'
    ? 'fontcolor=#000000:borderw=0'
    : 'fontcolor=white:borderw=3:bordercolor=black';

  return lines.map((line, index) => {
    const textfile = writeTextfile(`${prefix}_line_${index + 1}`, line);
    const y = placement === 'top_left'
      ? `40+${index}*(text_h+12)`
      : placement === 'frame_center'
        ? `(h-text_h*${lines.length}-12*${lines.length - 1})/2+${index}*(text_h+12)`
        : lines.length === 1
          ? `(${headerHeight}-text_h)/2`
          : `(${headerHeight}-text_h*${lines.length}-12*${lines.length - 1})/2+${index}*(text_h+12)`;
    const x = placement === 'top_left' ? '40' : '(w-text_w)/2';
    const enableOption = enable ? `:enable='${enable}'` : '';
    return `drawtext=${fontOption}:textfile=${textfile}:expansion=none:fontsize=${fontSize}:${colors}:x=${x}:y=${y}:fix_bounds=1${enableOption}`;
  });
}

function makeWatermarkDrawtext(preset, prefix, enable = '') {
  if (!preset.watermark?.enabled || preset.watermark.position !== 'bottom-left') return [];
  const text = String(preset.watermark.text || '').trim();
  if (!text) return [];
  const textfile = writeTextfile(`${prefix}_watermark`, text);
  const enableOption = enable ? `:enable='${enable}'` : '';
  return [
    `drawtext=${getDrawtextFontOption()}:textfile=${textfile}:expansion=none:fontsize=24:fontcolor=white:borderw=2:bordercolor=black:x=24:y=h-text_h-24:fix_bounds=1${enableOption}`
  ];
}

function getCaptionStyle(opts, preset, renderLayout = 'pov_bar') {
  const layoutStyle = preset.layout?.renderLayouts?.[renderLayout]?.captionStyle;
  const style = opts.capStyle || layoutStyle || preset.caption?.style || 'white_outline';
  if (!['white_outline', 'black_solid'].includes(style)) {
    throw new Error('--cap-style harus white_outline atau black_solid.');
  }
  return style;
}

function detectTrailingBlackDuration(videoPath, safeMinimum = 8) {
  const duration = getMediaDuration(videoPath);
  if (!duration) return 0;
  const result = spawnSync(
    FFMPEG_BIN,
    ['-hide_banner', '-i', videoPath, '-vf', 'blackdetect=d=0.25:pix_th=0.10', '-an', '-f', 'null', '-'],
    { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 }
  );
  if (result.status !== 0) {
    console.warn(`   Black-tail scan failed; keeping full duration for ${path.basename(videoPath)}.`);
    return duration;
  }
  const output = `${result.stderr || ''}\n${result.stdout || ''}`;
  const detections = [...output.matchAll(/black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/g)];
  const last = detections[detections.length - 1];
  if (!last) return duration;

  const blackStart = Number(last[1]);
  const blackEnd = Number(last[2]);
  const proposedEnd = Math.max(0, blackStart - 0.04);
  const reachesEnd = blackEnd >= duration - 0.5;
  if (!reachesEnd || proposedEnd < safeMinimum || proposedEnd < duration * 0.5) return duration;
  return proposedEnd;
}

function buildClipperAss(words, clipDur, hookBanner, outW, outH, subtitleY, byuSplit = false, showHook = SHOW_HOOK) {
  const subtitleFontSize = byuSplit ? 40 : 44;
  const hookFontSize = byuSplit ? 40 : 28;
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${outW}
PlayResY: ${outH}
WrapStyle: 1

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubMain,Arial Black,${subtitleFontSize},&H00FFFFFF,&H0015CCFA,&H00000000,&H96000000,-1,0,0,0,100,100,0.5,0,1,4.5,1.8,5,24,24,24,1
Style: HookTop,Arial Black,${hookFontSize},&H0015CCFA,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0.4,0,1,3.5,1.5,8,28,28,48,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = [];
  const subtitleCues = [];
  const centerX = Math.round(outW / 2);

  if (showHook && hookBanner) {
    const cleanHook = wrapHookText(escapeAssText(hookBanner).toUpperCase(), 24);
    const hookEnd = Math.min(byuSplit ? 2.5 : 3.6, clipDur);
    const hookY = byuSplit ? Math.round(outH * 0.09) : 58;
    const hookFade = byuSplit ? '' : '\\fad(100,260)';
    if (hookEnd > 0) {
      events.push({
        layer: 2,
        start: 0,
        end: hookEnd,
        text: `Dialogue: 2,0:00:00.00,${formatAssTime(hookEnd)},HookTop,,0,0,0,,{\\an8\\pos(${centerX},${hookY})${hookFade}}${cleanHook}`
      });
    }
  }

  // Kelompokkan 1-3 kata per tampilan (maks ~16 huruf biar snappy & enak dibaca)
  const chunks = [];
  let bucket = [];
  const sortedWords = cleanTimestampedWords(words, clipDur);
  for (let i = 0; i < sortedWords.length; i++) {
    const w = sortedWords[i];
    const prev = bucket[bucket.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const lenAfter = bucket.reduce((s, x) => s + x.word.length + 1, 0) + w.word.length;

    if (bucket.length >= 3 || (bucket.length > 0 && (gap > 0.45 || lenAfter > 17))) {
      chunks.push(bucket);
      bucket = [];
    }
    bucket.push(w);
    if (/[.!?]$/.test(w.word)) {
      chunks.push(bucket);
      bucket = [];
    }
  }
  if (bucket.length) chunks.push(bucket);

  // Active-word highlight (kata yang sedang diucapkan menyala kuning & membesar tipis)
  for (const chunk of chunks) {
    for (let idx = 0; idx < chunk.length; idx++) {
      const active = chunk[idx];
      const nextWord = chunk[idx + 1];
      const start = Math.round(Math.max(0, active.start) * 100) / 100;
      const end = Math.min(
        clipDur,
        active.end + 0.3,
        nextWord ? nextWord.start : Math.max(start + 0.18, active.end + 0.06)
      );
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

      const styledWords = chunk
        .map((item, j) => {
          const t = escapeAssText(item.word).toUpperCase();
          if (j === idx) {
            return `{\\c&H0015CCFA&\\fscx109\\fscy109}${t}{\\c&H00FFFFFF&\\fscx100\\fscy100}`;
          }
          return t;
        })
        .join(' ');

      const pop = idx === 0 ? '{\\fscx90\\fscy90\\t(0,65,\\fscx100\\fscy100)}' : '';
      subtitleCues.push({
        layer: 1,
        start,
        end,
        content: `{\\an5\\pos(${centerX},${subtitleY})}${pop}${styledWords}`
      });
    }
  }

  subtitleCues.sort((a, b) => a.start - b.start || a.end - b.end);
  const uniqueCues = subtitleCues.filter((cue, index) =>
    index === 0 || cue.content !== subtitleCues[index - 1].content
  );
  const safeCues = [];
  for (let i = 0; i < uniqueCues.length; i++) {
    const cue = uniqueCues[i];
    const nextStart = uniqueCues[i + 1]?.start;
    const maxEnd = Math.min(
      clipDur,
      nextStart == null ? clipDur : nextStart - 0.01
    );
    const end = Math.floor(Math.min(cue.end, maxEnd) * 100) / 100;
    if (end <= cue.start) continue;
    const startText = formatAssTime(cue.start);
    const endText = formatAssTime(end);
    safeCues.push({
      layer: cue.layer,
      start: cue.start,
      end,
      text: `Dialogue: 1,${startText},${endText},SubMain,,0,0,0,,${cue.content}`
    });
  }

  events.push(...safeCues);
  const orderedEvents = events
    .filter((event) => event.end > event.start)
    .sort((a, b) => a.start - b.start || a.layer - b.layer);
  const nonOverlappingEvents = [];
  for (let i = 0; i < orderedEvents.length; i++) {
    const event = orderedEvents[i];
    const nextStart = orderedEvents[i + 1]?.start;
    const end = Math.floor(Math.min(
      event.end,
      clipDur,
      event.layer === 2 || nextStart == null ? clipDur : nextStart - 0.01
    ) * 100) / 100;
    if (end <= event.start) continue;
    nonOverlappingEvents.push({
      ...event,
      text: event.text.replace(
        /^Dialogue: (\d+),[^,]+,[^,]+,/,
        `Dialogue: ${event.layer},${formatAssTime(event.start)},${formatAssTime(end)},`
      )
    });
  }
  return header + nonOverlappingEvents.map((event) => event.text).join('\n') + '\n';
}

function recordSubtitleDebug(clipIndex, source, rawWords, clipWords) {
  const debugPath = path.join(TMP_DIR, 'subtitle_debug.json');
  const debug = fs.existsSync(debugPath)
    ? JSON.parse(fs.readFileSync(debugPath, 'utf-8'))
    : { clips: [] };
  debug.clips.push({
    clip: clipIndex + 1,
    source,
    raw_timestamp_basis: source === 'Groq Whisper verbose_json'
      ? 'clip-local Whisper audio'
      : source === 'YouTube JSON3'
        ? 'source video timeline'
        : 'none',
    raw_word_timestamps: rawWords.slice(0, 15).map((word) => ({
      word: String(word.word || '').trim(),
      start: word.start,
      end: word.end
    })),
    clip_relative_word_timestamps: clipWords.slice(0, 15).map((word) => ({
      word: word.word,
      start: word.start,
      end: word.end
    }))
  });
  fs.writeFileSync(debugPath, `${JSON.stringify(debug, null, 2)}\n`, 'utf-8');
  console.log(`   Sumber subtitle klip ${clipIndex + 1}: ${source}; debug: ${debugPath}`);
}

function ensureTelegramSizeLimit(videoPath) {
  const maxBytes = 46 * 1024 * 1024;
  if (fs.statSync(videoPath).size <= maxBytes) return videoPath;

  console.log('   Ukuran > 46 MB, mengompresi otomatis agar lolos batas Telegram...');
  const compactPath = videoPath.replace(/\.mp4$/i, '_tg.mp4');
  spawnSync(
    FFMPEG_BIN,
    [
      '-y', '-i', videoPath,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '28',
      '-maxrate', '2000k', '-bufsize', '4000k',
      '-movflags', '+faststart', '-c:a', 'copy',
      compactPath
    ],
    { stdio: 'ignore' }
  );
  return fs.existsSync(compactPath) ? compactPath : videoPath;
}

async function telegramFetchWithRetry(url, options, action) {
  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;

      let responseText = '';
      try {
        responseText = await response.text();
      } catch (err) {
        responseText = err.cause?.message || err.message || 'response body unavailable';
      }
      if (attempt === maxRetries) {
        console.warn(`   Telegram ${action} gagal (HTTP ${response.status}): ${responseText.slice(0, 500)}`);
        return null;
      }
      console.warn(`   Telegram ${action} HTTP ${response.status}; retry ${attempt + 1}/${maxRetries}.`);
    } catch (err) {
      const reason = err.cause?.message || err.message || String(err);
      if (attempt === maxRetries) {
        console.warn(`   Telegram ${action} gagal setelah ${attempt + 1} percobaan: ${reason}`);
        return null;
      }
      console.warn(`   Telegram ${action} gagal (${reason}); retry ${attempt + 1}/${maxRetries}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
  }
  return null;
}

async function sendClipToTelegram(videoPath, clipMeta, opts, fullTranscript, realRangeStr) {
  try {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
      console.log(`   Video tersimpan di: ${videoPath}`);
      return;
    }

    const readyPath = ensureTelegramSizeLimit(videoPath);
    const modeTag =
      opts.outputMode === 'meme_top_caption'
        ? 'MEME TOP CAPTION'
        : opts.mode === 'sub'
          ? 'PERCOBAAN 1 (AUTO-SUBTITLE)'
          : 'PERCOBAAN 2 (NO SUBTITLE - BERSIH)';

    const caption = [
      `[${modeTag}]`,
      `Judul: ${clipMeta.title}`,
      `Timestamp VOD: ${realRangeStr}`,
      `Tags: ${clipMeta.tags || '#gaming #shorts #streamer'}`
    ]
      .join('\n')
      .slice(0, 980);

    const form = new FormData();
    form.append('chat_id', TELEGRAM_CHAT_ID);
    form.append('caption', caption);
    form.append('video', new Blob([fs.readFileSync(readyPath)], { type: 'video/mp4' }), path.basename(videoPath));

    const res = await telegramFetchWithRetry(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendVideo`, {
      method: 'POST',
      body: form
    }, 'sendVideo');
    if (!res) return;
    console.log(`   ✅ Terkirim ke Telegram (${path.basename(videoPath)})`);

    const detailText = [
      `Detail Klip: ${clipMeta.title}`,
      `Mode: ${modeTag}`,
      `VOD Timestamp: ${realRangeStr}`,
      `Hook: ${clipMeta.hook_banner || '-'}`,
      `Alasan dipilih: ${clipMeta.reason || '-'}`,
      '',
      `Transkrip (buat cek ejaan CapCut / subtitle):`,
      fullTranscript || '(tidak ada transkrip)'
    ]
      .join('\n')
      .slice(0, 3900);

    await telegramFetchWithRetry(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: detailText })
    }, 'sendMessage');
  } catch (err) {
    console.warn(`   Telegram dispatch gagal untuk ${path.basename(videoPath)}; klip berikutnya tetap diproses: ${err.cause?.message || err.message || String(err)}`);
  }
}

function requireFfmpegFilters(filters) {
  const result = spawnSync(FFMPEG_BIN, ['-hide_banner', '-filters'], { encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`Tidak dapat memeriksa filter FFmpeg: ${result.stderr || result.error?.message || 'unknown error'}`);
  }
  const listing = `${result.stdout || ''}\n${result.stderr || ''}`;
  const missing = filters.filter((filter) => !new RegExp(`\\b${filter}\\b`).test(listing));
  if (missing.length) {
    throw new Error(`FFmpeg tidak memiliki filter yang dibutuhkan: ${missing.join(', ')}.`);
  }
}

function runFfmpeg(args, label) {
  const result = spawnSync(FFMPEG_BIN, args, {
    cwd: TMP_DIR,
    encoding: 'utf-8',
    maxBuffer: 30 * 1024 * 1024
  });
  if (result.status !== 0) {
    const tail = (result.stderr || result.stdout || result.error?.message || 'unknown error').trim().slice(-1800);
    throw new Error(`${label} gagal: ${tail}`);
  }
  return result;
}

function getYouTubeDuration(ytDlp, sourceUrl) {
  const result = spawnSync(ytDlp, ['--no-playlist', '-J', ...getBaseCookieArgs(), sourceUrl], {
    encoding: 'utf-8',
    maxBuffer: 50 * 1024 * 1024
  });
  if (result.status !== 0 || !result.stdout) {
    throw new Error(`Gagal membaca metadata durasi YouTube: ${(result.stderr || result.error?.message || '').trim().slice(-500)}`);
  }
  const info = JSON.parse(result.stdout);
  const duration = Number(info.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Durasi video YouTube tidak tersedia.');
  return duration;
}

function downloadYouTubeScanRange(ytDlp, sourceUrl, startSec, endSec, outVideo, origTrack) {
  const cookies = getBaseCookieArgs();
  const audioSelectors = getAudioFormatSelectors(origTrack?.formatId, origTrack?.formatIds, origTrack?.language);
  const videoStrategies = [
    { label: 'HLS 720p', selector: 'bestvideo[height<=720][protocol^=m3u8]' },
    { label: 'HLS 480p', selector: 'bestvideo[height<=480][protocol^=m3u8]' },
    { label: 'HTTPS 720p fallback', selector: 'bestvideo[height<=720][protocol=https]' },
    { label: 'HTTPS 480p fallback', selector: 'bestvideo[height<=480][protocol=https]' }
  ];
  const attempts = videoStrategies.flatMap((video) =>
    audioSelectors.map((audio) => ({ video, audio }))
  );
  const errors = [];

  for (const { video, audio } of attempts) {
    fs.rmSync(outVideo, { force: true });
    const result = spawnSync(
      ytDlp,
      [
        '--no-playlist', '--no-progress', ...cookies,
        '--ffmpeg-location', FFMPEG_BIN,
        '--download-sections', `*${startSec}-${endSec}`,
        '--force-keyframes-at-cuts',
        '-f', `${video.selector}+${audio}`,
        '--merge-output-format', 'mp4',
        '-o', outVideo,
        sourceUrl
      ],
      { encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 }
    );
    if (result.status === 0 && hasVideoStream(outVideo)) return true;
    const tail = (result.error?.message || result.stderr || result.stdout || 'no video stream').trim().slice(-260);
    errors.push(`${video.label}+${audio}: ${tail}`);
  }
  throw new Error(`Gagal mengunduh sumber pemindaian HLS/yt-dlp:\n${errors.join('\n')}`);
}

function parseMetadataValues(filePath, valuePattern) {
  if (!fs.existsSync(filePath)) return [];
  const samples = [];
  let timeSec = 0;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const timeMatch = line.match(/pts_time:([0-9.]+)/);
    if (timeMatch) timeSec = Number(timeMatch[1]);
    const valueMatch = line.match(valuePattern);
    if (valueMatch) {
      const value = /inf/i.test(valueMatch[1]) ? -60 : Number(valueMatch[1]);
      if (Number.isFinite(value)) samples.push({ sec: timeSec, value });
    }
  }
  return samples;
}

function analyzeHarvestMotion(videoPath, cropFilter) {
  const metricsFile = path.join(TMP_DIR, 'harvest_motion.txt');
  fs.rmSync(metricsFile, { force: true });
  const filters = `${cropFilter}scale=640:-1,fps=2,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=harvest_motion.txt`;
  const result = spawnSync(
    FFMPEG_BIN,
    ['-hide_banner', '-i', videoPath, '-vf', filters, '-an', '-f', 'null', '-'],
    { cwd: TMP_DIR, encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
  );
  if (result.status !== 0 || !fs.existsSync(metricsFile)) {
    throw new Error(`Analisis gerakan FFmpeg gagal: ${(result.stderr || result.error?.message || '').trim().slice(-500)}`);
  }
  const samples = parseMetadataValues(metricsFile, /lavfi\.signalstats\.YAVG=([-0-9.]+)/);
  if (!samples.length) throw new Error('FFmpeg tidak menghasilkan skor gerakan untuk region crop.');
  return samples;
}

function analyzeHarvestAudio(videoPath, duration) {
  if (!hasAudioStream(videoPath)) {
    return Array.from({ length: Math.ceil(duration) }, (_, sec) => ({ sec, value: -60 }));
  }
  const metricsFile = path.join(TMP_DIR, 'harvest_rms.txt');
  fs.rmSync(metricsFile, { force: true });
  const result = spawnSync(
    FFMPEG_BIN,
    [
      '-hide_banner', '-i', videoPath, '-vn', '-ac', '1', '-ar', '8000',
      '-af', 'asetnsamples=n=8000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=harvest_rms.txt',
      '-f', 'null', '-'
    ],
    { cwd: TMP_DIR, encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
  );
  if (result.status !== 0 || !fs.existsSync(metricsFile)) {
    throw new Error(`Analisis audio FFmpeg gagal: ${(result.stderr || result.error?.message || '').trim().slice(-500)}`);
  }
  return parseMetadataValues(metricsFile, /lavfi\.astats\.Overall\.RMS_level=([-0-9.inf]+)/i)
    .map((sample) => ({ ...sample, value: Number.isFinite(sample.value) ? sample.value : -60 }));
}

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function chooseHarvestWindows(duration, motionSamples, audioSamples, limit) {
  if (duration < 8) return { hype: [], pasrah: [] };
  const secondCount = Math.ceil(duration);
  const motionBuckets = Array.from({ length: secondCount }, () => []);
  const audioBuckets = Array.from({ length: secondCount }, () => []);
  for (const sample of motionSamples) {
    const second = Math.floor(sample.sec);
    if (second >= 0 && second < secondCount) motionBuckets[second].push(sample.value);
  }
  for (const sample of audioSamples) {
    const second = Math.floor(sample.sec);
    if (second >= 0 && second < secondCount) audioBuckets[second].push(sample.value);
  }
  const maxStart = Math.floor(duration - 8);
  const windows = [];
  for (let start = 0; start <= maxStart; start++) {
    let motionTotal = 0;
    let motionCount = 0;
    let loudestDb = -60;
    let audioCount = 0;
    for (let second = start; second < start + 8; second++) {
      for (const value of motionBuckets[second] || []) {
        motionTotal += value;
        motionCount++;
      }
      for (const value of audioBuckets[second] || []) {
        loudestDb = Math.max(loudestDb, value);
        audioCount++;
      }
    }
    if (!motionCount || !audioCount) continue;
    windows.push({
      start,
      motion: motionTotal / motionCount,
      audio: loudestDb
    });
  }
  const motionHigh = percentile(windows.map((item) => item.motion), 0.9);
  const audioHigh = percentile(windows.map((item) => item.audio), 0.9);
  const motionLow = percentile(windows.map((item) => item.motion), 0.2);
  const audioLow = percentile(windows.map((item) => item.audio), 0.2);
  const pickSeparated = (candidates, scoreKey) => {
    const picked = [];
    for (const candidate of candidates.sort((a, b) => b[scoreKey] - a[scoreKey])) {
      if (picked.every((item) => Math.abs(item.start - candidate.start) >= 12)) picked.push(candidate);
      if (picked.length >= limit) break;
    }
    return picked.sort((a, b) => a.start - b.start);
  };
  const hasMotionPeaks = motionHigh > motionLow + 0.001;
  const hasAudioPeaks = audioHigh > audioLow + 1;
  const hypeCandidates = windows
    .filter((item) =>
      (hasMotionPeaks && item.motion >= motionHigh) ||
      (hasAudioPeaks && item.audio >= audioHigh)
    )
    .map((item) => ({ ...item, score: (item.motion / Math.max(motionHigh, 0.001)) + (item.audio - audioLow) / Math.max(audioHigh - audioLow, 1) }));
  const pasrahCandidates = windows
    .filter((item) => item.motion <= motionLow && item.audio <= audioLow)
    .map((item) => ({ ...item, score: -item.motion - item.audio / 1000 }));
  return {
    hype: pickSeparated(hypeCandidates, 'score'),
    pasrah: pickSeparated(pasrahCandidates, 'score')
  };
}

async function runHarvest(opts, preset, ytDlp) {
  requireFfmpegFilters(['signalstats', 'metadata', 'tblend', 'astats', 'ametadata']);
  const sourceIsLocal = opts.isLocal || fs.existsSync(opts.source);
  if (sourceIsLocal && !hasVideoStream(opts.source)) throw new Error('Sumber lokal tidak memiliki video stream.');
  const sourceDuration = sourceIsLocal ? getMediaDuration(opts.source) : getYouTubeDuration(ytDlp, opts.source);
  if (!sourceDuration) throw new Error('Durasi sumber tidak dapat dibaca.');
  let rangeStart = 0;
  let rangeEnd = sourceDuration;
  if (opts.range) {
    const match = opts.range.match(/^(.+)-(.+)$/);
    if (!match) throw new Error('--range harus berbentuk start-end, misalnya 00:01:00-00:05:00.');
    rangeStart = parseTimeToSec(match[1]);
    rangeEnd = parseTimeToSec(match[2]);
    if (!Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeStart < 0 || rangeEnd <= rangeStart || rangeStart >= sourceDuration) {
      throw new Error('--range tidak berada di dalam durasi sumber.');
    }
    rangeEnd = Math.min(rangeEnd, sourceDuration);
  }
  if (rangeEnd - rangeStart < 8) {
    console.log('Rentang sumber kurang dari 8 detik; tidak ada klip harvest yang dibuat.');
    return;
  }

  const origTrack = sourceIsLocal ? null : pickOriginalAudioTrack(ytDlp, opts.source);
  if (origTrack) {
    console.log(`   Trek audio scan: ${origTrack.formatId || 'auto'} (bahasa: ${origTrack.language || 'auto'})`);
  }
  const scanPath = path.join(TMP_DIR, 'harvest_scan.mp4');
  if (sourceIsLocal) {
    runFfmpeg([
      '-y', '-ss', String(rangeStart), '-i', opts.source, '-t', String(rangeEnd - rangeStart),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25',
      '-c:a', 'aac', '-b:a', '64k', scanPath
    ], 'Persiapan sumber lokal');
  } else if (!downloadYouTubeScanRange(ytDlp, opts.source, rangeStart, rangeEnd, scanPath, origTrack)) {
    throw new Error('Sumber YouTube tidak berhasil diunduh untuk pemindaian.');
  }

  const effectiveCrop = getEffectiveMemeCrop(opts, preset);
  const cropFilter = getMemeVideoCropFilter(effectiveCrop);
  console.log('   Harvest framing: jalankan --calib untuk memverifikasi crop; gunakan --full untuk full-frame fit atau --crop x:y:w:h untuk crop manual.');
  console.log(`   Crop harvest: ${JSON.stringify(effectiveCrop || 'full-frame fit')}`);
  const motion = analyzeHarvestMotion(scanPath, cropFilter);
  const scanDuration = Math.min(rangeEnd - rangeStart, getMediaDuration(scanPath) || rangeEnd - rangeStart);
  const audio = analyzeHarvestAudio(scanPath, scanDuration);
  const selected = chooseHarvestWindows(scanDuration, motion, audio, opts.limit);
  const root = path.join(ROOT, 'bank_ekspresi');
  const outputConfigs = [
    { key: 'hype', folder: path.join(root, 'hype'), windows: selected.hype },
    { key: 'pasrah', folder: path.join(root, 'pasrah'), windows: selected.pasrah }
  ];
  for (const config of outputConfigs) fs.mkdirSync(config.folder, { recursive: true });

  for (const config of outputConfigs) {
    for (let index = 0; index < config.windows.length; index++) {
      const item = config.windows[index];
      const outFile = path.join(config.folder, `${config.key}_${Date.now()}_${String(index + 1).padStart(2, '0')}.mp4`);
      const vf = getMemeVideoLayoutFilter(effectiveCrop, 1080, 780, opts.full);
      runFfmpeg([
        '-y', '-ss', String(item.start), '-i', scanPath, '-t', '8',
        '-vf', vf, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile
      ], `Ekspor harvest ${config.key}`);
      console.log(`   ${config.key}: ${formatHms(rangeStart + item.start)} -> ${outFile}`);
    }
  }
  console.log(`Harvest selesai: ${selected.hype.length} hype, ${selected.pasrah.length} pasrah.`);
}

async function runTwist(opts, preset) {
  if (!opts.clip1 || !opts.clip2 || !opts.cap1 || !opts.cap2) {
    throw new Error('--twist memerlukan --clip1, --clip2, --cap1, dan --cap2.');
  }
  if (!Number.isFinite(opts.fade) || opts.fade <= 0) throw new Error('--fade harus berupa angka lebih besar dari 0.');
  if (opts.audio && !['keep', 'mute'].includes(opts.audio)) throw new Error('--audio harus keep atau mute.');
  const clip1Path = path.resolve(opts.clip1);
  const clip2Path = path.resolve(opts.clip2);
  if (!hasVideoStream(clip1Path) || !hasVideoStream(clip2Path)) {
    throw new Error('File --clip1 dan --clip2 wajib ada dan memiliki video.');
  }
  if (opts.bgm && !hasAudioStream(path.resolve(opts.bgm))) {
    throw new Error(`File BGM tidak ditemukan atau tidak memiliki audio: ${opts.bgm}`);
  }
  requireFfmpegFilters(['drawtext', 'xfade', 'blackdetect']);
  const style = getCaptionStyle(opts, preset);
  const duration1 = detectTrailingBlackDuration(clip1Path, opts.fade + 0.1) || getMediaDuration(clip1Path);
  const duration2 = detectTrailingBlackDuration(clip2Path, opts.fade + 0.1) || getMediaDuration(clip2Path);
  if (duration1 <= opts.fade || duration2 <= opts.fade) {
    throw new Error(`Durasi clip setelah trim harus lebih besar dari fade (${opts.fade}s); terdeteksi ${duration1.toFixed(2)}s dan ${duration2.toFixed(2)}s.`);
  }

  const offset = duration1 - opts.fade;
  const totalDuration = duration1 + duration2 - opts.fade;
  const captionSwitch = offset + opts.fade / 2;
  const headerHeight = Math.max(
    getMemeHeaderHeight(opts.cap1, preset.layout),
    getMemeHeaderHeight(opts.cap2, preset.layout)
  );
  const videoHeight = 1080 - headerHeight;
  const videoLayoutFilter = getMemeVideoLayoutFilter(getEffectiveMemeCrop(opts, preset), 1080, videoHeight, opts.full);
  const filters = [
    `[0:v]trim=duration=${duration1},setpts=PTS-STARTPTS,${videoLayoutFilter},fps=30,settb=AVTB,format=yuv420p,setsar=1[v1]`,
    `[1:v]trim=duration=${duration2},setpts=PTS-STARTPTS,${videoLayoutFilter},fps=30,settb=AVTB,format=yuv420p,setsar=1[v2]`,
    `[v1][v2]xfade=transition=fade:duration=${opts.fade}:offset=${offset},setsar=1,pad=1080:1080:0:${headerHeight}:color=white[canvas]`
  ];
  const captionFilters = [
    ...makeCaptionDrawtext(opts.cap1, style, 'twist_cap1', `lt(t,${captionSwitch})`, headerHeight),
    ...makeCaptionDrawtext(opts.cap2, style, 'twist_cap2', `gte(t,${captionSwitch})`, headerHeight),
    ...makeWatermarkDrawtext(preset, 'twist', '')
  ];
  filters.push(`[canvas]${captionFilters.join(',')}[outv]`);

  const args = ['-y', '-i', clip1Path, '-i', clip2Path];
  if (opts.bgm) args.push('-stream_loop', '-1', '-i', path.resolve(opts.bgm));
  const audioMode = opts.audio || 'mute';
  const firstHasAudio = hasAudioStream(clip1Path);
  const secondHasAudio = hasAudioStream(clip2Path);
  let originalAudioLabel = '';
  if (audioMode === 'keep' && (firstHasAudio || secondHasAudio)) {
    if (firstHasAudio && secondHasAudio) {
      filters.push(
        `[0:a]atrim=duration=${duration1},asetpts=PTS-STARTPTS,afade=t=out:st=${offset}:d=${opts.fade}[twist_a1]`,
        `[1:a]atrim=duration=${duration2},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${opts.fade},adelay=${Math.round(offset * 1000)}|${Math.round(offset * 1000)}[twist_a2]`,
        `[twist_a1][twist_a2]amix=inputs=2:duration=longest:normalize=0,atrim=duration=${totalDuration}[twist_original]`
      );
    } else if (firstHasAudio) {
      filters.push(
        `[0:a]atrim=duration=${duration1},asetpts=PTS-STARTPTS,afade=t=out:st=${offset}:d=${opts.fade},apad,atrim=duration=${totalDuration}[twist_original]`
      );
    } else {
      filters.push(
        `[1:a]atrim=duration=${duration2},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${opts.fade},adelay=${Math.round(offset * 1000)}|${Math.round(offset * 1000)},atrim=duration=${totalDuration}[twist_original]`
      );
    }
    originalAudioLabel = '[twist_original]';
  }
  if (opts.bgm) {
    const bgmIndex = 2;
    const bgmVolume = originalAudioLabel ? 0.1 : 1;
    filters.push(`[${bgmIndex}:a]atrim=duration=${totalDuration},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, totalDuration - 1)}:d=${Math.min(1, totalDuration)},volume=${bgmVolume}[twist_bgm]`);
    if (originalAudioLabel) {
      filters.push(`${originalAudioLabel}[twist_bgm]amix=inputs=2:duration=longest:normalize=0[twist_audio]`);
    } else {
      filters.push('[twist_bgm]anull[twist_audio]');
    }
    args.push('-filter_complex', filters.join(';'), '-map', '[outv]', '-map', '[twist_audio]', '-c:a', 'aac', '-b:a', '192k');
  } else if (originalAudioLabel) {
    args.push('-filter_complex', filters.join(';'), '-map', '[outv]', '-map', originalAudioLabel, '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-filter_complex', filters.join(';'), '-map', '[outv]', '-an');
  }
  const outFile = path.join(OUT_DIR, `twist_${Date.now()}.mp4`);
  args.push(
    '-t', String(totalDuration),
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '22',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile
  );
  runFfmpeg(args, 'Render --twist');
  console.log(`Twist selesai (${totalDuration.toFixed(2)}s; caption berpindah pada ${captionSwitch.toFixed(2)}s): ${outFile}`);
}

function runPreviewFrame(opts, preset, ytDlp, layoutOptions) {
  const atSec = parseTimeToSec(opts.at);
  if (!Number.isFinite(atSec) || atSec < 0) {
    throw new Error(`Timestamp --at tidak valid: ${opts.at}`);
  }

  let inputPath = opts.source;
  let inputAt = atSec;
  if (!opts.isLocal) {
    const outputTemplate = path.join(TMP_DIR, 'preview_source.%(ext)s');
    const download = spawnSync(
      ytDlp,
      [
        '--no-playlist',
        '--no-progress',
        ...getBaseCookieArgs(),
        '--ffmpeg-location', FFMPEG_BIN,
        '--download-sections', `*${atSec}-${atSec + 2}`,
        '--force-keyframes-at-cuts',
        '-f', 'bestvideo[height<=1080]/best[height<=1080]/best',
        '--merge-output-format', 'mp4',
        '-o', outputTemplate,
        opts.source
      ],
      { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 }
    );
    const downloaded = fs.readdirSync(TMP_DIR).find((name) => name.startsWith('preview_source.'));
    if (download.status !== 0 || !downloaded) {
      throw new Error(`Gagal mengunduh frame preview: ${(download.stderr || download.error?.message || '').trim().slice(-600)}`);
    }
    inputPath = path.join(TMP_DIR, downloaded);
    inputAt = 0;
  }

  const timestamp = formatHms(atSec).replace(/:/g, '-');
  const outputPath = path.join(OUT_DIR, `preview_${preset.name}_${layoutOptions.layout}_${timestamp}.jpg`);
  const args = ['-y'];
  if (inputAt > 0) args.push('-ss', String(inputAt));
  args.push(
    '-i', inputPath,
    '-frames:v', '1',
    '-filter_complex', getByuLayoutFilterGraph(opts, preset, layoutOptions).join(';'),
    '-map', '[base]',
    '-q:v', '2',
    outputPath
  );
  const result = spawnSync(FFMPEG_BIN, args, { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 });
  if (result.status !== 0 || !fs.existsSync(outputPath)) {
    throw new Error(`Gagal membuat frame preview: ${(result.stderr || result.error?.message || '').trim().slice(-800)}`);
  }
  console.log(`Preview ${layoutOptions.layout} pada ${formatHms(atSec)}: ${outputPath}`);
}

// ---- Pipeline Utama ----
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.range && opts.caption && !opts.clipsExplicit) opts.clips = 1;
  if ((opts.twist || opts.harvest) && !opts.presetExplicit) opts.preset = 'meme_baybo';
  if (opts.twist && opts.harvest) throw new Error('--twist dan --harvest adalah mode terpisah.');
  if (opts.harvest && opts.source && !opts.isLocal && fs.existsSync(opts.source)) opts.isLocal = true;

  if (opts.twist || opts.harvest) {
    if (opts.layout || opts.camPos || opts.facecam || opts.pip || opts.previewFrame || opts.coldOpen || opts.jumpcut || opts.hook) {
      throw new Error('--layout, --cam-pos, --facecam, --pip, --preview-frame, --cold-open, --jumpcut, dan --hook hanya berlaku untuk render klip utama.');
    }
    if (opts.harvest && !opts.source) throw new Error('--harvest memerlukan --source <url_atau_file>.');
    TMP_DIR = path.join(TMP_ROOT_DIR, `special_${process.pid}_${Date.now()}`);
    fs.mkdirSync(TMP_DIR, { recursive: true });
    try {
      const preset = loadOrCreatePreset(opts.preset);
      if (preset.layout?.mode !== 'meme_top_caption') {
        throw new Error(`Mode --${opts.twist ? 'twist' : 'harvest'} memerlukan preset meme_top_caption.`);
      }
      if (opts.twist) await runTwist(opts, preset);
      else await runHarvest(opts, preset, opts.isLocal ? '' : getYtDlpBin());
    } finally {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
      TMP_DIR = TMP_ROOT_DIR;
    }
    return;
  }

  if (!opts.source) {
    console.log(
      'Cara pakai:\n' +
        '  1. Kalibrasi: node --env-file=.env scripts/clipper.mjs "LINK_YT" --preset meme_baybo --calib --at 00:05:50,01:02:33\n' +
        '  2. Percobaan 1 (Sub): node --env-file=.env scripts/clipper.mjs "LINK_YT" --sub --clips 2\n' +
        '  3. Percobaan 2 (Raw): node --env-file=.env scripts/clipper.mjs "LINK_YT" --nosub --clips 2\n' +
        '  4. Meme top-caption: node --env-file=.env scripts/clipper.mjs "LINK_YT" --preset meme_baybo\n' +
        '  5. Dua scene: node scripts/clipper.mjs --twist --clip1 a.mp4 --clip2 b.mp4 --cap1 "Setup" --cap2 "Twist"\n' +
        '  6. Harvest: node scripts/clipper.mjs --harvest --source video.mp4 [--range start-end] [--limit 5]\n' +
        '  Opsional umum: --range 00:20:00-01:20:00 | --min 15 --max 35 --clips 2 | --preset windah | --local video.mp4 | --crop x:y:w:h | --cold-open\n' +
        '  byuclip13: --layout split|square|square-pad|fill [--max 55] | --cam-pos top-left|top-right|bottom-left|bottom-right | --facecam x,y,w,h | --preview-frame [--at 00:10:00] | --pip (square) | --sub (split; default off) | --hook (split; default off) | --jumpcut (split)\n' +
        '  Meme saja: --layout pov_bar|stream_topleft|mood_center | --caption "Caption meme" | --bgm musik.mp3 | --cap-style white_outline|black_solid | --audio keep|mute | --scene pip|pip_tight|chat | --full'
    );
    process.exit(1);
  }

  cleanTmpDir();
  const preset = loadOrCreatePreset(opts.preset);
  const isMemeLayout = preset.layout?.mode === 'meme_top_caption';
  const isByuclip13 = preset.name === 'byuclip13';
  if (opts.layout && !isMemeLayout && !isByuclip13) {
    throw new Error('--layout hanya tersedia untuk preset meme_top_caption atau byuclip13.');
  }
  if ((opts.camPos || opts.facecam || opts.pip || opts.previewFrame) && !isByuclip13) {
    throw new Error('--cam-pos, --facecam, --pip, dan --preview-frame hanya tersedia untuk preset byuclip13.');
  }
  const supportedLayouts = Object.keys(preset.layout?.renderLayouts || {});
  opts.renderLayout = opts.layout || preset.layout?.defaultRenderLayout || 'pov_bar';
  if (isMemeLayout && !supportedLayouts.includes(opts.renderLayout)) {
    throw new Error(`Layout "${opts.renderLayout}" tidak valid. Pilihan: ${supportedLayouts.join(', ')}.`);
  }
  const byuLayoutOptions = isByuclip13 ? getByuLayoutOptions(opts, preset) : null;
  const isByuSplit = isByuclip13 && byuLayoutOptions.layout === 'split';
  if (isByuSplit && !opts.modeExplicit) opts.mode = 'nosub';
  if (opts.hook && !isByuSplit) {
    throw new Error('--hook hanya tersedia untuk --preset byuclip13 --layout split.');
  }
  if (opts.jumpcut && !isByuSplit) {
    throw new Error('--jumpcut hanya tersedia untuk --preset byuclip13 --layout split.');
  }
  const renderLayoutConfig = preset.layout?.renderLayouts?.[opts.renderLayout] || {};
  const defaultMemeAudioMode = opts.audio || renderLayoutConfig.audioMode ||
    (preset.audio?.keepOriginal === true ? 'keep' : 'mute');
  const isBayboPreset = preset.name === 'meme_baybo';
  if (
    isBayboPreset &&
    opts.renderLayout === 'stream_topleft' &&
    opts.caption &&
    !isBayboCaptionValid(opts.caption, opts.renderLayout)
  ) {
    throw new Error('--layout stream_topleft memerlukan caption 4-12 kata dalam dua bagian, pisahkan dengan " / ".');
  }
  const effectiveMemeCrop = isMemeLayout ? getEffectiveMemeCrop(opts, preset) : null;
  if (isMemeLayout) {
    console.log(`   Layout meme: ${opts.renderLayout}; crop aktif: ${JSON.stringify(effectiveMemeCrop || 'full-frame fit')}`);
    if (opts.crop) console.log('   Crop berasal dari --crop.');
    else if (opts.scene) console.log(`   Crop berasal dari scene "${opts.scene}".`);
    else console.log('   Crop berasal dari default layout/preset.');
  } else if (isByuclip13) {
    console.log(`   Layout byuclip13: ${byuLayoutOptions.layout}; facecam ${byuLayoutOptions.camPos}: ${JSON.stringify(byuLayoutOptions.cameraCrop)}`);
  } else if (opts.crop) {
    console.log(`   Split-screen aktif hanya karena crop facecam manual diberikan: ${JSON.stringify(opts.crop)}.`);
  } else {
    console.log('   Tanpa crop facecam manual, render memakai gameplay 9:16 aman dengan background blur.');
  }
  if (opts.scene && !isMemeLayout) {
    throw new Error('--scene hanya tersedia untuk preset meme_top_caption, termasuk --twist dan --harvest.');
  }
  if (opts.mode === 'sub' && !isMemeLayout) {
    fs.writeFileSync(path.join(TMP_DIR, 'subtitle_debug.json'), `${JSON.stringify({ clips: [] }, null, 2)}\n`, 'utf-8');
  }
  if (!isMemeLayout && !isByuclip13 && (opts.caption || opts.bgm || opts.capStyle || opts.audio || opts.full || opts.layout)) {
    throw new Error('--caption, --bgm, --cap-style, --audio, --full, dan --layout hanya tersedia untuk preset meme_top_caption.');
  }
  if (opts.audio && !['keep', 'mute'].includes(opts.audio)) throw new Error('--audio harus keep atau mute.');
  if (isMemeLayout) {
    const presetMin = Number(preset.clipDuration?.minSec);
    const presetMax = Number(preset.clipDuration?.maxSec);
    opts.minDur = opts.minExplicit ? opts.minDur : Number.isFinite(presetMin) && presetMin > 0 ? presetMin : 15;
    opts.maxDur = opts.maxExplicit ? opts.maxDur : Number.isFinite(presetMax) && presetMax > 0 ? presetMax : 120;
    if (opts.maxDur < opts.minDur) throw new Error('--max tidak boleh lebih kecil dari --min.');
    getCaptionStyle(opts, preset, opts.renderLayout);
    requireFfmpegFilters([
      'drawtext',
      'blackdetect',
      ...(renderLayoutConfig.slowZoom ? ['zoompan'] : []),
      ...(renderLayoutConfig.fullFrameBackdrop && !effectiveMemeCrop ? ['boxblur', 'overlay'] : [])
    ]);
  } else {
    const presetMin = Number(preset.clipDuration?.minSec);
    const presetMax = Number(preset.clipDuration?.maxSec);
    opts.minDur = opts.minExplicit ? opts.minDur : Number.isFinite(presetMin) && presetMin > 0 ? presetMin : 15;
    opts.maxDur = opts.maxExplicit
      ? opts.maxDur
      : isByuSplit
        ? 55
        : Number.isFinite(presetMax) && presetMax > 0
          ? presetMax
          : 35;
  }
  if (opts.maxDur < opts.minDur) throw new Error('--max tidak boleh lebih kecil dari --min.');
  if (opts.bgm && !fs.existsSync(path.resolve(opts.bgm))) {
    throw new Error(`File BGM tidak ditemukan: ${opts.bgm}`);
  }
  if (
    isBayboPreset &&
    opts.renderLayout === 'mood_center' &&
    opts.mode !== 'calib' &&
    defaultMemeAudioMode === 'mute' &&
    !opts.bgm
  ) {
    throw new Error('--layout mood_center memakai audio mute; sertakan --bgm <file_musik> agar hasil tidak hening.');
  }
  if (
    isBayboPreset &&
    opts.bgm &&
    defaultMemeAudioMode !== 'mute' &&
    ['pov_bar', 'stream_topleft'].includes(opts.renderLayout)
  ) {
    throw new Error(`Layout ${opts.renderLayout} harus memakai audio asli tanpa BGM; gunakan --audio mute untuk mengganti audio dengan --bgm.`);
  }
  const ytDlp = opts.isLocal ? '' : getYtDlpBin();

  if (opts.previewFrame) {
    runPreviewFrame(opts, preset, ytDlp, byuLayoutOptions);
    return;
  }
  if (opts.mode === 'calib') {
    await runCalibration(opts, preset, ytDlp);
    return;
  }
  if (!isMemeLayout && !GEMINI_API_KEY && !GROQ_API_KEY) {
    throw new Error('GEMINI_API_KEY atau GROQ_API_KEY wajib diisi; jalankan node --env-file=.env scripts/clipper.mjs.');
  }

  const origTrack = opts.isLocal ? null : pickOriginalAudioTrack(ytDlp, opts.source);
  if (origTrack) {
    console.log(
      `   Trek audio asli terpilih: ${origTrack.formatId || 'auto'} ` +
        `(bahasa: ${origTrack.language || 'auto'})${origTrack.note ? ` [${origTrack.note}]` : ''}`
    );
  }

  // Hitung offset jika user memakai --range (misal 00:20:00-01:20:00)
  let rangeStartSec = 0;
  let rangeEndSec = 0;
  if (opts.range) {
    const separator = opts.range.indexOf('-');
    if (separator <= 0 || separator === opts.range.length - 1) {
      throw new Error('--range harus berbentuk start-end, misalnya 00:01:00-00:05:00.');
    }
    rangeStartSec = parseTimeToSec(opts.range.slice(0, separator));
    rangeEndSec = parseTimeToSec(opts.range.slice(separator + 1));
    if (!Number.isFinite(rangeStartSec) || !Number.isFinite(rangeEndSec) || rangeStartSec < 0 || rangeEndSec <= rangeStartSec) {
      throw new Error('--range memiliki waktu yang tidak valid atau end tidak setelah start.');
    }
    const sourceDuration = opts.isLocal ? getMediaDuration(opts.source) : getYouTubeDuration(ytDlp, opts.source);
    if (!sourceDuration || rangeStartSec >= sourceDuration) {
      throw new Error('--range dimulai setelah atau pada akhir sumber.');
    }
    rangeEndSec = Math.min(rangeEndSec, sourceDuration);
  }
  if (
    isBayboPreset &&
    opts.renderLayout === 'mood_center' &&
    opts.mode !== 'calib' &&
    (!(rangeEndSec > rangeStartSec) || !opts.caption || (opts.clipsExplicit && opts.clips !== 1))
  ) {
    throw new Error('--layout mood_center memerlukan satu --range dan --caption manual; pipeline tidak menerima frame untuk memverifikasi ekspresi.');
  }

  console.log(
    `1. Mode: ${isMemeLayout ? 'MEME TOP CAPTION' : opts.mode === 'sub' ? 'PERCOBAAN 1 (AUTO-SUBTITLE)' : 'PERCOBAAN 2 (NO SUBTITLE)'} | Streamer: ${preset.streamer || preset.name}`
  );

  // Captions are only a fallback for existing layouts; meme mode uses Whisper internally.
  let words = [];
  if (!opts.isLocal) {
    console.log('   Mengambil auto-caption YouTube (cepat tanpa unduh video)...');
    for (const file of fs.readdirSync(TMP_DIR).filter((name) => name.endsWith('.json3'))) {
      fs.rmSync(path.join(TMP_DIR, file), { force: true });
    }
    spawnSync(
      ytDlp,
      [
        '--no-playlist',
        '--skip-download',
        '--write-auto-sub',
        '--write-sub',
        '--sub-lang', 'id,en',
        '--sub-format', 'json3',
        '-o', path.join(TMP_DIR, 'vod'),
        opts.source
      ],
      { stdio: 'ignore' }
    );
    const subFiles = fs.readdirSync(TMP_DIR).filter((f) => f.endsWith('.json3'));
    const chosenSub = subFiles.find((f) => /\.id\./i.test(f)) || subFiles[0];
    if (chosenSub) {
      words = parseJson3Subtitles(path.join(TMP_DIR, chosenSub));
      if (rangeEndSec > rangeStartSec) {
        words = words
          .filter((word) => word.end > rangeStartSec && word.start < rangeEndSec)
          .map((word) => ({
            ...word,
            start: Math.max(0, word.start - rangeStartSec),
            end: Math.min(rangeEndSec, word.end) - rangeStartSec
          }));
        words = cleanTimestampedWords(words);
      }
      console.log(
        `   Caption YouTube JSON3 terbaca: ${words.length} kata (${chosenSub}); ` +
          'dipakai untuk seleksi dan fallback subtitle jika Whisper tidak tersedia.'
      );
    } else {
      console.log('   Auto-caption YouTube tidak tersedia, akan mengandalkan lonjakan audio + Whisper.');
    }
  }

  // Ambil audio untuk deteksi lonjakan volume (teriakan, ketawa, kaget)
  let audioPath = path.join(TMP_DIR, 'vod_audio.m4a');
  if (opts.isLocal) {
    console.log('   Mengekstrak audio dari file lokal...');
    const audioArgs = ['-y'];
    if (rangeEndSec > rangeStartSec) audioArgs.push('-ss', String(rangeStartSec));
    audioArgs.push('-i', opts.source);
    if (rangeEndSec > rangeStartSec) {
      audioArgs.push('-t', String(rangeEndSec - rangeStartSec));
    }
    audioArgs.push('-vn', '-c:a', 'aac', '-b:a', '64k', audioPath);
    const audioRes = spawnSync(FFMPEG_BIN, audioArgs, { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 });
    if (audioRes.status !== 0 || !fs.existsSync(audioPath)) {
      throw new Error(`Gagal mengekstrak audio lokal: ${(audioRes.stderr || audioRes.error?.message || '').trim().slice(-500)}`);
    }
  } else {
    audioPath = downloadVodAudio(
      ytDlp,
      opts.source,
      rangeStartSec,
      rangeEndSec,
      origTrack?.formatId,
      origTrack?.formatIds,
      origTrack?.language
    );
  }

  const totalDur = getMediaDuration(audioPath);
  if (!Number.isFinite(totalDur) || totalDur <= 0) throw new Error('Durasi audio yang dianalisis tidak valid atau kosong.');
  console.log(`   Durasi audio yang dianalisis: ${formatHms(totalDur)} (${totalDur} detik)`);
  const explicitMemeRange = isMemeLayout && rangeEndSec > rangeStartSec;
  const manualWholeRange = Boolean(
    explicitMemeRange &&
    opts.caption &&
    (!opts.clipsExplicit || opts.clips === 1)
  );
  if (manualWholeRange && totalDur > opts.maxDur) {
    throw new Error(`Rentang manual berdurasi ${totalDur.toFixed(2)}s, melebihi --max ${opts.maxDur}s; pendekkan --range atau naikkan --max.`);
  }

  const heatmapPeaks = opts.isLocal
    ? []
    : getYouTubeHeatmap(ytDlp, opts.source)
        .filter((heatmap) => !rangeEndSec || (heatmap.sec >= rangeStartSec && heatmap.sec <= rangeEndSec))
        .map((heatmap) => ({ ...heatmap, sec: heatmap.sec - rangeStartSec }));
  if (heatmapPeaks.length) {
    console.log(`   Ditemukan ${heatmapPeaks.length} titik Most Replayed dari YouTube!`);
  }

  const spikes = detectAudioSpikes(audioPath, totalDur);
  console.log(`   Ditemukan ${spikes.length} lonjakan suara (teriakan/tawa/reaksi keras).`);

  if (!words.length && GROQ_API_KEY) {
    console.log('   Whisper VOD penuh dilewati; seleksi memakai heatmap/spike dan caption JSON3 bila tersedia.');
  }

  // Batasi ukuran transkrip yang dikirim ke AI tanpa membuang paruh akhir VOD panjang.
  let transcriptText = '';
  if (words.length > 0) {
    const fullCompact = buildCompactTranscript(words, 10);
    if (fullCompact.length <= 26000) {
      transcriptText = fullCompact;
    } else {
      const anchors = [...heatmapPeaks.map((heatmap) => heatmap.sec), ...spikes.map((spike) => spike.sec)];
      const selectedMap = new Map();
      let charCount = 0;
      for (const sec of anchors) {
        const winWords = words.filter((word) => word.start >= sec - 30 && word.start <= sec + 20);
        const lines = buildCompactTranscript(winWords, 10).split('\n').filter(Boolean);
        for (const line of lines) {
          const tsKey = line.slice(0, 10);
          if (selectedMap.has(tsKey)) continue;
          if (charCount + line.length + 1 > 26000) break;
          selectedMap.set(tsKey, line);
          charCount += line.length + 1;
        }
      }
      transcriptText = [...selectedMap.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map((entry) => entry[1])
        .join('\n');
    }
  }

  const spikeSummary = spikes.length
    ? spikes.map((s) => `- ${formatHms(s.sec)} (${s.sec}s): +${s.boost} dB di atas rata-rata`).join('\n')
    : '(Tidak terdeteksi lonjakan menonjol)';
  const heatmapSummary = heatmapPeaks.length
    ? heatmapPeaks.map((heatmap) => `- ${formatHms(heatmap.sec)} (${heatmap.sec}s): skor replay ${heatmap.score}`).join('\n')
    : '(Heatmap belum tersedia pada VOD ini)';
  const memeCaptionExamples = (preset.caption?.styleExamples || [
    'Ketika lu...',
    'POV: ...',
    'Gue pas...',
    'Definisi...',
    'Tipe orang yang...'
  ]).join(', ');
  const isBayboMeme = preset.name === 'meme_baybo';
  const exampleClipDuration = Math.min(opts.maxDur, Math.max(opts.minDur, Math.min(30, totalDur)));
  const exampleClipStart = Math.max(0, (totalDur - exampleClipDuration) / 2);
  const exampleSpikeSec = exampleClipStart + exampleClipDuration * 0.8;
  const bayboLayoutInstructions = {
    pov_bar: '- Visual: video 1:1, bar putih polos di atas setinggi 20%; caption hitam sans-serif, maksimal 2 baris, rata tengah.',
    stream_topleft: '- Visual: 1:1 full-frame tanpa zoom/jump cut; pertahankan setup dan konteks selebar mungkin. Caption putih outline hitam tipis di kiri atas, tepat 2 baris ekspektasi vs realitas yang dipisahkan " / ".',
    mood_center: '- Visual: full-bleed 1:1, slow zoom halus ke ekspresi. Caption Inggris lowercase singkat di tengah, putih dengan outline hitam tipis. Mood hanya boleh ditentukan dari bukti frame; transkrip/audio spike bukan bukti ekspresi.'
  };

  const prompt = isMemeLayout ? `
Kamu editor meme Indonesia untuk ${preset.name}. Pilih TEPAT ${opts.clips} momen paling kuat dari video ${totalDur} detik.

OUTSIDER TEST DAN MODE AUDIO:
${isBayboMeme ? `- Default audioMode adalah "${defaultMemeAudioMode}". "keep" untuk dialog, reaksi, atau tawa yang jelas; "mute" hanya untuk mood/ekspresi yang didukung bukti visual.
- Jika --audio ditentukan pengguna, gunakan mode itu; jangan menyimpulkan audioMode berbeda.
- Untuk keep, pertahankan audio asli mentah tanpa BGM/SFX tambahan. Jangan pilih klip yang butuh lore GTA RP atau jargon komunitas (HT, OPJ, BDF, perang geng, pelantikan, alur server, nama karakter). Penonton awam harus langsung paham dalam <2 detik.
- Jangan merangkum transkrip secara literal. Wajib re-frame pemicu emosi/dialog menjadi situasi tongkrongan sehari-hari yang masuk akal dan jauh lebih relate; contoh: donasi "uang terakhir" + reaksi sewot menjadi "Reaksi lu pas temen minjem duit pake alasan uang terakhir".
- Pilih momen dengan arc mikro (opening -> eskalasi -> punchline/tawa) bila dialog; potong tepat di puncak tawa/punchline.
- Jangan mengarang ucapan, kejadian, ekspresi, atau maksud. Data yang tersedia hanya transkrip, heatmap, dan audio spikes; tidak ada frame untuk dinilai. Jangan pilih mood/galau dari kata-kata/transkrip saja.
- ${bayboLayoutInstructions[opts.renderLayout] || bayboLayoutInstructions.pov_bar}
- Untuk layout mood_center, klip harus diberikan manual melalui --range dan --caption; jangan meminta model menebak momen visual dari transkrip.` : `- Untuk audioMode "keep", momen harus dipahami orang asing dalam 2 detik tanpa pengetahuan game/RP: banter mandiri, ceramah mini, curhat/omelan relatable, nasihat hidup, atau interaksi IRL lucu.
- Jangan pilih "keep" jika ada jargon game/RP (mis. F3, clean, impon, opang, HT, gacha, server, istilah game, atau nama karakter acak). Jika tidak yakin, jangan gunakan "keep".
- Gunakan "mute" hanya untuk ekspresi/reaksi visual kuat (hype, joget, kaget, deadpan) yang tetap lucu tanpa ucapan.
- Caption "keep" WAJIB sesuai ucapan/kejadian dalam transkrip; jangan mengarang skenario yang bertentangan dengan audio.
- Jika transkrip kosong, jangan klaim ada kalimat/ceramah dan klasifikasikan kandidat sebagai "mute".`}

ATURAN KLIP:
- Durasi ${opts.minDur}-${opts.maxDur} detik, tanpa tumpang tindih; akhiri setelah kalimat atau reaksi selesai.
- Semua timestamp start_sec, end_sec, dan spike_sec memakai detik relatif terhadap audio yang dianalisis (0-${totalDur}), termasuk saat --range; jangan kirim waktu absolut VOD. start_sec/end_sec wajib angka JSON; spike_sec angka JSON atau null jika tidak bisa dipastikan.
- Jika spike tidak bisa dipastikan, gunakan null; pipeline akan mencocokkan lonjakan audio atau memakai titik tengah klip.
- Utamakan percakapan yang jelas. Jika ucapan minim, gunakan audio spike untuk momen reaksi; untuk spike mulai 3-4 detik sebelumnya dan ambil 8-15 detik sesudahnya bila durasi minimum mengizinkan.
${isBayboMeme ? `ATURAN CAPTION MEME BAYBO — WAJIB:
- Caption 4-12 kata, kasual Indonesia (lu/gw/ga/pas/ketika), sentence case; bukan ringkasan isi transkrip dan bukan clickbait AI.
- Untuk pov_bar: caption POV/reaksi sehari-hari di bar putih, maksimal 2 baris.
- Untuk stream_topleft: isi caption dengan tepat dua bagian format ekspektasi vs realitas, pisahkan literal dengan " / " agar dirender sebagai dua baris. Contoh: "🗣️: Malem ini harus tidur cepet / aku jam 3 pagi:"; putih outline hitam, kiri atas.
- Untuk mood_center, teks manual lowercase Inggris singkat; jangan menyusun caption berdasarkan transkrip saja.
- Hindari ALL CAPS, spam emoji, stiker, SFX meme, dan jargon fandom tertutup.` : `- Caption bahasa Indonesia yang natural, maksimal 12 kata dan maksimal 2 baris. Pembuka bebas, misalnya ${memeCaptionExamples}; jangan paksa "POV:" atau "MK:".`}
- Jangan masukkan kata-kata ke whisperPrompt; transkrip berikut hanya bukti untuk seleksi dan caption.
${manualWholeRange ? `- Caption ditentukan pengguna untuk satu klip dalam --range; ambil seluruh rentang ${totalDur} detik (start_sec 0 sampai end_sec ${totalDur}) dan klasifikasikan audioMode untuk rentang penuh.` : ''}

MOMEN MOST REPLAYED:
${heatmapSummary}

AUDIO SPIKES:
${spikeSummary}

TRANSKRIP WHISPER (untuk seleksi dan caption saja):
${transcriptText || '(Tidak ada transkrip. Pilih reaksi visual/audio spike dan gunakan audioMode mute.)'}

Balas JSON murni:
{
  "clips": [
    {
      "start_sec": 120,
      "end_sec": 145,
      "spike_sec": 124,
      "audioMode": "${defaultMemeAudioMode}",
      "caption": "Reaksi lu pas obrolan serius malah jadi debat",
      "title": "Banter relatable",
      "reason": "Percakapan mandiri yang mudah dipahami tanpa konteks game.",
      "tags": "#meme #relatable"
    }
  ]
}` : `
Kamu adalah editor clipper gaming/streaming Indonesia terbaik untuk kanal Shorts, TikTok, dan Reels milik ${preset.streamer}.
Tugasmu memilih TEPAT ${opts.clips} momen paling lucu, tegang, ikonik, atau bikin penasaran dari sesi live berdurasi ${totalDur} detik.

ATURAN SELEKSI RETENTION:
- Analisis audio/transkrip untuk konteks dan kausalitas. Heatmap dan audio spike hanya sinyal bantu, bukan penentu tunggal; jangan mengarang dialog/peristiwa.
- Pilih satu archetype paling cocok per kandidat:
  * comedy_banter: peak pada 70-93% durasi, sisakan tawa/reaksi 1-3s lalu cut tajam.
  * hype_clutch: setup singkat atau silence-to-explosion, peak 65-88%, aftermath 2-4s; boleh isi teaser_sec untuk cold open opsional.
  * hot_take: klaim/konflik muncul pada 0-2s sebagai information gap, argumen "But/Therefore" berkembang di tengah, penutup tegas pada 85-100%.
${isByuSplit ? '' : '  * micro_loop: 7-15s, satu ide utuh, akhir langsung menyambung secara alami ke detik 0.'}
- ${isByuSplit ? `Durasi story arc ${opts.minDur}-${opts.maxDur}s; gunakan durasi panjang jika perlu untuk menyelesaikan ronde.` : `Durasi umum ${opts.minDur}-${opts.maxDur}s dan tanpa tumpang tindih; micro_loop boleh 7-15s bila batas CLI mengizinkan.`}
- ${isByuSplit ? 'KHUSUS byuclip13 split: sertakan punchline_end_sec (detik relatif), akhiri maksimal 0.8s sesudah punchline, jangan masukkan kalimat/topik berikutnya dan jangan memotong kalimat.' : 'Pilih penutup yang utuh, tidak hambar atau terpotong di tengah kalimat.'}
  ${isByuSplit ? `STORY ARC SATU BABAK — WAJIB:
  - Prioritaskan satu ronde/momen gaming kompetitif yang utuh dalam 15-${opts.maxDur}s: minimal 2 beat yang jelas dan perubahan emosi, idealnya banter/setup -> blunder/teriak/panik -> tegang -> twist/fail/menang -> reaksi akhir lalu cut.
  - Pilih eskalasi gameplay dan emosi yang didukung oleh transkrip, timing audio spike, atau heatmap; jangan mengklaim melihat ekspresi/frame yang tidak tersedia.
  - Tolak monolog satu nada atau klip yang hanya memperlihatkan karakter berlari tanpa konflik, perubahan keadaan, payoff, atau reaksi.
  - Gunakan durasi lebih panjang bila dibutuhkan untuk memuat alur penuh; jangan mengisi durasi dengan bagian datar. Set punchline_end_sec ke akhir payoff/reaksi terakhir.
  - hook_line harus kosong bila tidak ada frasa punchline yang tepat. Bila diisi, gunakan frasa kata yang berurutan dari kalimat punchline terakhir; jangan mengambil topik pembuka yang tidak mewakili payoff.
  ` : ''}
- Timestamp SELALU detik relatif 0..${totalDur} dari audio yang dianalisis, termasuk saat --range; jangan kirim waktu absolut VOD.
- Peak tidak wajib berada di tengah. Jangan mulai dari intro/perjalanan/menu tanpa eskalasi; gunakan cut tajam dan hindari dead-air >0.6s di awal/akhir.
  - ${isByuSplit ? 'hook_line maksimal 8 kata dan hanya boleh mengutip frasa punchline yang cocok dengan transkrip; jangan memaksakan hook.' : 'Hook harus terasa langsung dalam 0-2s. hook_line maksimal 8 kata untuk top caption/meme.'}
- why_it_works wajib satu kalimat sebab-akibat dengan BUT/THEREFORE ("tetapi/namun" dan "karena itu/sehingga"), bukan daftar kejadian.
- Skor 0-10 berdasarkan FYP orang asing: mandiri tanpa konteks, hook 0-2s, kausalitas, arousal/benign violation, dan kepuasan peak-end.
- total_score wajib dihitung: hook_0_2s*0.25 + self_contained*0.20 + arousal_or_bv*0.20 + peak_end_fit*0.20 + causality*0.15.
- Tolak hanya bila end_sec <= start_sec atau total_score < 5.5; jangan menolak karena posisi peak.

MOMEN MOST REPLAYED (HEATMAP YOUTUBE):
${heatmapSummary}

DAFTAR LONJAKAN SUARA (HYPE SPIKES):
${spikeSummary}

TRANSKRIP (format [HH:MM:SS | detik]):
${transcriptText || '(Transkrip kosong — pilih puncak dari daftar lonjakan suara di atas; wajib sediakan pre-hook singkat dan aftermath, bukan setup 25 detik.)'}

Output JSON murni dengan shape wajib:
{
  "clips": [
    {
      "start_sec": ${exampleClipStart.toFixed(2)},
      "end_sec": ${(exampleClipStart + exampleClipDuration).toFixed(2)},
      "peak_sec": ${exampleSpikeSec.toFixed(2)},
      "punchline_end_sec": ${(exampleClipStart + exampleClipDuration * 0.88).toFixed(2)},
      "archetype": "comedy_banter",
      "hook_line": ${isByuSplit ? '""' : '"Reaksi yang langsung bikin penasaran"'},
      "why_it_works": "Ia menahan konteks, tetapi punchline memberi payoff yang jelas.",
      "needs_cold_open": false,
      "teaser_sec": null,
      "scores": {
        "self_contained": 8,
        "hook_0_2s": 8,
        "causality": 8,
        "arousal_or_bv": 8,
        "peak_end_fit": 8
      },
      "total_score": 8,
      "title": "Reaksi spontan yang menarik",
      "tags": "#windahbasudara #gamingindonesia #shorts #funny"
    }
  ]
}`;

  console.log('2. Menganalisis momen terbaik...');
  let selection = { clips: [] };
  if (manualWholeRange) {
    console.log('   Caption manual + --range: memakai seluruh rentang tanpa meminta Gemini membuat judul/potongan.');
  } else {
    try {
      selection = isMemeLayout
        ? await callAiJson(
            prompt,
            (parsed) => Array.isArray(parsed?.clips) &&
              parsed.clips.length > 0 &&
              parsed.clips.every((clip) => ['keep', 'mute'].includes(clip?.audioMode))
          )
        : await callAiJson(
            prompt,
            (parsed) => Array.isArray(parsed?.clips) &&
              parsed.clips.length > 0 &&
              parsed.clips.every((clip) => {
                const scoreKeys = ['self_contained', 'hook_0_2s', 'causality', 'arousal_or_bv', 'peak_end_fit'];
                return Number.isFinite(parseFiniteSeconds(clip?.start_sec)) &&
                  Number.isFinite(parseFiniteSeconds(clip?.end_sec)) &&
                  (!isByuSplit || Number.isFinite(parseFiniteSeconds(clip?.punchline_end_sec))) &&
                  ['comedy_banter', 'hype_clutch', 'hot_take', 'micro_loop'].includes(clip?.archetype) &&
                  typeof clip?.hook_line === 'string' &&
                  typeof clip?.why_it_works === 'string' &&
                  typeof clip?.needs_cold_open === 'boolean' &&
                  (clip?.peak_sec === null || Number.isFinite(parseFiniteSeconds(clip?.peak_sec))) &&
                  scoreKeys.every((key) => {
                    const score = parseFiniteSeconds(clip?.scores?.[key]);
                    return Number.isFinite(score) && score >= 0 && score <= 10;
                  }) &&
                  Number.isFinite(parseFiniteSeconds(clip?.total_score));
              })
          );
    } catch (err) {
      if (!isMemeLayout) throw err;
      console.warn(
        isBayboMeme
          ? `   Pemilihan AI gagal (${err.message}); kandidat Baybo tidak dibuat dari audio spike saja.`
          : `   Pemilihan AI gagal (${err.message}); memakai fallback audio spike.`
      );
    }
  }
  const manualShortRange = Boolean(opts.range && totalDur <= opts.maxDur + 25);
  const orderedCandidates = [...(selection.clips || [])].sort(
    (a, b) => parseFiniteSeconds(b?.total_score) - parseFiniteSeconds(a?.total_score)
  );
  let selectedClips = (!isMemeLayout && manualShortRange
    ? orderedCandidates.slice(0, 1)
    : orderedCandidates.slice(0, opts.clips));
  if (isMemeLayout) {
    if (manualWholeRange) {
      const audioMode = defaultMemeAudioMode;
      selectedClips = [{
        start_sec: 0,
        end_sec: totalDur,
        wholeRange: true,
        audioMode,
        caption: isBayboMeme ? formatBayboCaption(opts.caption, opts.renderLayout) : opts.caption,
        title: 'Rentang pilihan',
        reason: 'Menggunakan seluruh rentang yang diberikan pengguna.'
      }];
    } else {
      selectedClips = selectedClips
        .filter((clip) => clip && typeof clip === 'object')
        .map((clip) => {
          const normalized = normalizeMemeClip(clip, totalDur, words, opts.minDur, opts.maxDur);
          if (!normalized) {
            console.warn(`   Kandidat ditolak: durasi/timestamp di luar batas ${opts.minDur}-${opts.maxDur}s atau di luar sumber.`);
          }
          return normalized;
        })
        .filter(Boolean)
        .map((clip) => ({
          ...clip,
          audioMode: opts.audio || (isBayboMeme ? defaultMemeAudioMode : clip.audioMode || defaultMemeAudioMode)
        }))
        .filter((clip) => {
          if (!words.length && clip.audioMode === 'keep') {
            console.warn('   Kandidat keep ditolak karena Whisper kosong; memakai hanya momen mute yang tidak mengklaim isi ucapan.');
            return false;
          }
          return !(isBayboMeme && clip.audioMode === 'keep' && containsGamingJargon(words, clip.start_sec, clip.end_sec));
        })
        .filter((clip, index, clips) =>
          clips.slice(0, index).every((prev) => clip.start_sec >= prev.end_sec || clip.end_sec <= prev.start_sec)
        );
      if (selectedClips.length < opts.clips && opts.audio !== 'keep' && !isBayboMeme) {
        selectedClips = buildMemeSpikeFallback(
          spikes,
          totalDur,
          opts.clips,
          words,
          opts.minDur,
          opts.maxDur,
          selectedClips
        ).slice(0, opts.clips);
      }
      selectedClips = selectedClips.map((clip) => ({
        ...clip,
        title: !words.length && clip.audioMode === 'mute' ? 'Reaksi visual' : clip.title || 'Momen meme',
        caption: isBayboMeme
          ? formatBayboCaption(opts.caption || clip.caption || 'Reaksi lu pas suasana mendadak berubah', opts.renderLayout)
          : wrapCaptionLines(opts.caption || clip.caption || 'Pas refleks kaget duluan').join(' '),
        audioMode: opts.audio || (isBayboMeme ? defaultMemeAudioMode : clip.audioMode || defaultMemeAudioMode)
      }));
      if (opts.caption) {
        selectedClips = selectedClips.map((clip) => ({
          ...clip,
          caption: isBayboMeme
            ? formatBayboCaption(opts.caption, opts.renderLayout)
            : wrapCaptionLines(opts.caption).join(' ')
        }));
      }
    }
    selectedClips = selectedClips.filter((clip) => {
      if (isBayboMeme && clip.audioMode === 'keep' && containsGamingJargon(words, clip.start_sec, clip.end_sec)) {
        console.warn('   Kandidat keep ditolak karena transkrip memuat jargon game/RP.');
        return false;
      }
      return true;
    });
    if (isBayboMeme) {
      selectedClips = selectedClips.filter((clip) => {
        if (isBayboCaptionValid(clip.caption, opts.renderLayout)) return true;
        console.warn(
          opts.renderLayout === 'stream_topleft'
            ? '   Kandidat Baybo ditolak: caption harus 4-12 kata dalam dua bagian dipisah " / ".'
            : '   Kandidat Baybo ditolak: caption harus berisi 4-12 kata.'
        );
        return false;
      });
    }
    if (!selectedClips.length) {
      throw new Error(
        isBayboMeme
          ? 'Tidak ada kandidat meme Baybo yang lolos durasi, konteks outsider, jargon, dan validasi caption.'
          : 'Tidak ada kandidat meme valid. Whisper kosong/jargon game dapat membuat audio keep tidak aman; gunakan transkrip atau --audio mute.'
      );
    }
  } else {
    selectedClips = selectedClips.flatMap((clip) => {
      const normalized = normalizePeakClip(
        clip,
        totalDur,
        opts.minDur,
        opts.maxDur,
        manualShortRange,
        spikes,
        words,
        isByuSplit
      );
      if (!normalized) {
        return [];
      }
      return [normalized];
    });
    if (!selectedClips.length) {
      throw new Error('Tidak ada kandidat klip valid setelah perbaikan timestamp dan skor retention.');
    }
  }

  const outW = isMemeLayout ? 1080 : byuLayoutOptions?.width || preset.outWidth || 720;
  const outH = isMemeLayout ? 1080 : byuLayoutOptions?.height || preset.outHeight || 1280;
  const camH = Math.round((outH * (preset.camHeightRatio || 0.39)) / 2) * 2;
  const gameH = outH - camH;
  const c = opts.crop;
  const g = preset.game || { x: 0, y: 0, w: 1, h: 1 };
  const subtitleY = byuLayoutOptions
    ? getByuSubtitleY(byuLayoutOptions, preset)
    : Math.round(outH * 0.70);
  const outputMode = isMemeLayout ? 'meme_top_caption' : opts.mode;
  opts.outputMode = outputMode;
  const memeWatermark = isMemeLayout && preset.watermark?.enabled && preset.watermark.position === 'bottom-left'
    ? String(preset.watermark.text || '')
    : '';
  const captionStyle = isMemeLayout ? getCaptionStyle(opts, preset, opts.renderLayout) : '';

  for (let i = 0; i < selectedClips.length; i++) {
    const clip = selectedClips[i];
    let startSec = Number(clip.start_sec);
    let endSec = Number(clip.end_sec);
    const shortWholeRange = Boolean(
      rangeEndSec > rangeStartSec &&
      startSec === 0 &&
      endSec === totalDur &&
      totalDur < opts.minDur
    );
    if (
      !Number.isFinite(startSec) ||
      !Number.isFinite(endSec) ||
      startSec < 0 ||
      endSec > totalDur ||
      endSec <= startSec ||
      (endSec - startSec < opts.minDur && !shortWholeRange && !clip.manualShortRange) ||
      endSec - startSec > opts.maxDur
    ) {
      console.warn(`   Kandidat klip ${i + 1} ditolak: timestamp harus valid dan durasi wajib ${opts.minDur}-${opts.maxDur}s.`);
      continue;
    }
    if (!clip.wholeRange && isMemeLayout) {
      const snapped = snapClipToNearbyPauses(startSec, endSec, words, totalDur, opts.minDur, opts.maxDur);
      if (snapped.start_sec !== startSec || snapped.end_sec !== endSec) {
        console.log(
          `   Snap ke jeda: start_sec=${snapped.start_sec.toFixed(2)}, end_sec=${snapped.end_sec.toFixed(2)}.`
        );
      }
      startSec = snapped.start_sec;
      endSec = snapped.end_sec;
    }

    let realStart = rangeStartSec + startSec;
    let realEnd = rangeStartSec + endSec;
    let realRangeStr = `${formatHms(realStart)} - ${formatHms(realEnd)}`;
    console.log(`\n3.${i + 1} Memproses Klip ${i + 1}/${selectedClips.length}: "${clip.title}" [${realRangeStr}]`);

    const rawClip = path.join(TMP_DIR, `raw_clip_${i}.mp4`);
    if (opts.isLocal) {
      const localStart = rangeEndSec > rangeStartSec ? realStart : startSec;
      spawnSync(
        FFMPEG_BIN,
        ['-y', '-ss', String(localStart), '-i', opts.source, '-t', String(endSec - startSec), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', rawClip],
        { stdio: 'ignore' }
      );
    } else {
      const ok = downloadYouTubeClip(
        ytDlp,
        opts.source,
        realStart,
        realEnd,
        rawClip,
        origTrack?.formatId,
        origTrack?.formatIds,
        origTrack?.language
      );
      if (!ok) {
        console.warn(`   ⚠️ Gagal mengunduh klip ${i + 1} dengan track video yang valid, dilewati.`);
        continue;
      }
    }

    const trim = isMemeLayout
      ? { start: 0, end: 0 }
      : trimDeadAirEdges(rawClip, Number(clip.peak_sec) - startSec, opts.minDur);
    if (trim.start || trim.end) {
      startSec += trim.start;
      endSec -= trim.end;
      realStart = rangeStartSec + startSec;
      realEnd = rangeStartSec + endSec;
      realRangeStr = `${formatHms(realStart)} - ${formatHms(realEnd)}`;
      console.log(`   Rentang setelah trim: ${realRangeStr}.`);
    }
    const jumpcutCuts = opts.jumpcut && isByuSplit
      ? cutInternalSilence(rawClip, opts.minDur)
      : [];
    const clipDur = getMediaDuration(rawClip) || endSec - startSec;
    if (
      clipDur > opts.maxDur ||
      (clipDur < opts.minDur && !shortWholeRange && !clip.manualShortRange)
    ) {
      console.warn(`   Klip hasil unduhan ${i + 1} berdurasi ${clipDur.toFixed(2)}s; melewati karena batas ${opts.minDur}-${opts.maxDur}s.`);
      continue;
    }
    const renderDur = isMemeLayout
      ? detectTrailingBlackDuration(rawClip, opts.minDur) || clipDur
      : clipDur;
    if (renderDur > opts.maxDur || (renderDur < opts.minDur && !shortWholeRange && !clip.manualShortRange)) {
      console.warn(`   Durasi render ${renderDur.toFixed(2)}s di luar batas; klip ${i + 1} dilewati.`);
      continue;
    }

    let clipWords = [];
    let subtitleSource = 'none';
    let rawSubtitleTimestamps = [];
    if (GROQ_API_KEY && clipDur >= 20 && clipDur <= 60) {
      console.log('   Mentranskripsi kandidat terpilih dengan Groq Whisper...');
      const voiceFocusWav = path.join(TMP_DIR, `clip_voice_focus_${i}.wav`);
      const transcriptionInput = makeVoiceFocusWav(rawClip, voiceFocusWav) ? voiceFocusWav : rawClip;
      if (transcriptionInput === rawClip) {
        console.warn('   Voice-focus gagal; Whisper memakai audio kandidat terpilih tanpa mengubah video.');
      }
      try {
        const wWords = await transcribeWithGroqWhisper(
          transcriptionInput,
          preset.whisperPrompt || '',
          origTrack?.language,
          (rawWords) => {
            rawSubtitleTimestamps = rawWords;
          }
        );
        if (wWords?.length) {
          clipWords = cleanTimestampedWords(wWords, clipDur);
          if (clipWords.length) subtitleSource = 'Groq Whisper verbose_json';
        }
      } catch (err) {
        console.warn(`   Groq Whisper gagal; memakai caption JSON3 bila tersedia (${err.message}).`);
      }
    }
    if (clipWords.length === 0 && words.length > 0) {
      const sourceWords = words.filter((word) => word.end > startSec && word.start < endSec);
      const sourceTimeOffset = rangeEndSec > rangeStartSec ? rangeStartSec : 0;
      rawSubtitleTimestamps = sourceWords.slice(0, 15).map((word) => ({
        word: word.word,
        start: word.start + sourceTimeOffset,
        end: word.end + sourceTimeOffset
      }));
      clipWords = cleanTimestampedWords(
        sourceWords.map((word) => ({
          word: word.word,
          start: Math.max(0, word.start - startSec),
          end: Math.min(endSec, word.end) - startSec
        })),
        clipDur
      );
      if (jumpcutCuts.length) clipWords = remapWordsThroughCuts(clipWords, jumpcutCuts, clipDur);
      if (clipWords.length) subtitleSource = 'YouTube JSON3';
    }
    if (opts.mode === 'sub' && !isMemeLayout) {
      recordSubtitleDebug(i, subtitleSource, rawSubtitleTimestamps, clipWords);
    }

    if (
      opts.coldOpen &&
      !isMemeLayout &&
      clip.archetype === 'hype_clutch' &&
      Number.isFinite(Number(clip.peak_sec)) &&
      Number(clip.peak_sec) >= startSec &&
      Number(clip.peak_sec) <= endSec
    ) {
      const peakInSourceClip = Number(clip.peak_sec) - startSec;
      const peakInClip = jumpcutCuts.length
        ? mapTimeThroughCuts(peakInSourceClip, jumpcutCuts)
        : peakInSourceClip;
      const teaserStart = Math.max(0, Math.min(clipDur - 1.2, peakInClip - 0.6));
      const coldOpenDuration = Number.isFinite(peakInClip)
        ? prependHypeTeaser(rawClip, peakInClip, clipDur)
        : NaN;
      if (Number.isFinite(coldOpenDuration)) {
        const teaserWords = clipWords
          .filter((word) => word.end > teaserStart && word.start < teaserStart + coldOpenDuration)
          .map((word) => ({
            ...word,
            start: Math.max(0, word.start - teaserStart),
            end: Math.min(coldOpenDuration, word.end - teaserStart)
          }));
        const mainWords = clipWords
          .filter((word) => word.start < clipDur - coldOpenDuration)
          .map((word) => ({
            ...word,
            start: word.start + coldOpenDuration,
            end: Math.min(clipDur, word.end + coldOpenDuration)
          }));
        clipWords = cleanTimestampedWords([...teaserWords, ...mainWords], clipDur);
        console.log(`   Cold open hype_clutch aktif: teaser 1.20s dari peak_sec=${Number(clip.peak_sec).toFixed(2)}.`);
      }
    }

    const fullTranscript = clipWords.map((w) => w.word).join(' ').trim();
    const outFile = path.join(OUT_DIR, `clip_${preset.name}_${outputMode}_${i + 1}_${Date.now()}.mp4`);
    const clipAudioMode = opts.audio || clip.audioMode || defaultMemeAudioMode;

    const filterParts = [];
    let finalVideoPad;
    if (isMemeLayout) {
      const rawMemeCaption = opts.caption || clip.caption || 'Reaksi lu pas suasana mendadak berubah';
      const memeCaption = opts.renderLayout === 'mood_center'
        ? rawMemeCaption.toLocaleLowerCase('en-US')
        : rawMemeCaption;
      const headerHeight = opts.renderLayout === 'pov_bar'
        ? getMemeHeaderHeight(memeCaption, preset.layout)
        : 0;
      const videoHeight = 1080 - headerHeight;
      const videoLayoutFilter = getMemeVideoLayoutFilter(effectiveMemeCrop, 1080, videoHeight, opts.full);
      const videoEffects = renderLayoutConfig.slowZoom
        ? ",fps=30,zoompan=z='min(zoom+0.00012\\,1.04)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1080:fps=30"
        : '';
      const captionPlacement = renderLayoutConfig.captionPlacement || 'header_center';
      const captionLines = renderLayoutConfig.maxCaptionLines || 2;
      const overlays = [
        ...makeCaptionDrawtext(
          memeCaption,
          captionStyle,
          `meme_${i}`,
          '',
          headerHeight,
          captionPlacement,
          captionLines
        ),
        ...makeWatermarkDrawtext(preset, `meme_${i}`)
      ];
      if (renderLayoutConfig.fullFrameBackdrop && !effectiveMemeCrop) {
        filterParts.push(
          '[0:v]split=2[bgsrc][fgsrc]',
          `[bgsrc]scale=1080:${videoHeight}:force_original_aspect_ratio=increase,crop=1080:${videoHeight},boxblur=20:10[bg]`,
          `[fgsrc]scale=1080:${videoHeight}:force_original_aspect_ratio=decrease[fg]`,
          `[bg][fg]overlay=(W-w)/2:(H-h)/2${opts.renderLayout === 'pov_bar' ? `,pad=1080:1080:0:${headerHeight}:white` : ''},setsar=1[base]`
        );
      } else {
        const layoutPad = opts.renderLayout === 'pov_bar'
          ? `,pad=1080:1080:0:${headerHeight}:white`
          : '';
        filterParts.push(`[0:v]${videoLayoutFilter}${videoEffects}${layoutPad},setsar=1[base]`);
      }
      filterParts.push(`[base]${overlays.join(',')}[meme]`);
      finalVideoPad = '[meme]';
    } else if (isByuclip13) {
      filterParts.push(...getByuLayoutFilterGraph(opts, preset, byuLayoutOptions));
      finalVideoPad = '[base]';
    } else if (c) {
      filterParts.push(
        `[0:v]split=2[vc][vg]`,
        `[vc]crop=iw*${c.w}:ih*${c.h}:iw*${c.x}:ih*${c.y},scale=${outW}:${camH}:force_original_aspect_ratio=increase,crop=${outW}:${camH},setsar=1[cam]`,
        `[vg]crop=iw*${g.w}:ih*${g.h}:iw*${g.x}:ih*${g.y},scale=${outW}:${gameH}:force_original_aspect_ratio=increase,crop=${outW}:${gameH},setsar=1[game]`,
        `[cam][game]vstack=inputs=2,drawbox=x=0:y=${camH - 2}:w=${outW}:h=4:color=black@0.85:t=fill[base]`
      );
      finalVideoPad = '[base]';
    } else {
      filterParts.push(
        '[0:v]split=2[bgsrc][fgsrc]',
        `[bgsrc]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=20:10[bg]`,
        `[fgsrc]scale=${outW}:${outH}:force_original_aspect_ratio=decrease[fg]`,
        '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[base]'
      );
      finalVideoPad = '[base]';
    }

    const renderSubtitles = opts.mode === 'sub' && clipWords.length > 0;
    const hookBanner = isByuSplit ? clip.hook_line : clip.hook_line || clip.hook_banner;
    const renderHook = isByuSplit && opts.hook && Boolean(hookBanner);
    if (!isMemeLayout && (renderSubtitles || renderHook)) {
      const assFile = path.join(TMP_DIR, `clip_${i}.ass`);
      fs.writeFileSync(
        assFile,
        buildClipperAss(
          renderSubtitles ? clipWords : [],
          clipDur,
          hookBanner,
          outW,
          outH,
          subtitleY,
          isByuSplit,
          isByuSplit ? opts.hook : SHOW_HOOK
        ),
        'utf-8'
      );
      // Jalankan FFmpeg dengan cwd TMP_DIR agar nama file ASS relatif (bebas masalah escape drive Windows)
      filterParts.push(`[base]ass=clip_${i}.ass[vsub]`);
      finalVideoPad = '[vsub]';
    }

    const audioFilter =
      'highpass=f=80,acompressor=threshold=-16dB:ratio=4:attack=5:release=80,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=9';
    const ffmpegArgs = ['-y', '-i', rawClip];
    if (isMemeLayout && opts.bgm) {
      ffmpegArgs.push('-stream_loop', '-1', '-i', path.resolve(opts.bgm));
      if (clipAudioMode !== 'mute' && hasAudioStream(rawClip)) {
        filterParts.push('[0:a]volume=1[original];[1:a]volume=0.1[bgm];[original][bgm]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[mixed]');
      } else if (clipAudioMode === 'mute') {
        filterParts.push('[1:a]volume=1[mixed]');
      } else {
        filterParts.push('[1:a]volume=0.1[mixed]');
      }
    }
    ffmpegArgs.push('-filter_complex', filterParts.join(';'), '-map', finalVideoPad);
    if (isMemeLayout && opts.bgm) {
      ffmpegArgs.push('-map', '[mixed]', '-c:a', 'aac', '-b:a', '192k');
    } else if (isMemeLayout) {
      if (clipAudioMode === 'mute') ffmpegArgs.push('-an');
      else ffmpegArgs.push('-map', '0:a?', '-c:a', 'copy');
    } else {
      ffmpegArgs.push('-map', '0:a?', '-af', audioFilter, '-c:a', 'aac', '-b:a', '128k');
    }
    ffmpegArgs.push(
      ...(isMemeLayout ? ['-t', String(renderDur)] : []),
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '24',
      '-maxrate', '3000k',
      '-bufsize', '6000k',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outFile
    );
    console.log(
      isMemeLayout
        ? `   Merender meme 1:1 (${opts.renderLayout}, caption ${captionStyle}, audio ${clipAudioMode}${opts.bgm ? ' + BGM' : ''}${memeWatermark ? ', watermark' : ''})...`
        : `Merender video ${outW}x${outH} ${isByuclip13 ? `layout ${byuLayoutOptions.layout}` : opts.crop ? 'split-screen dengan crop facecam manual' : 'gameplay aman dengan background blur'} (${opts.mode === 'sub' ? 'dengan subtitle' : 'bersih tanpa subtitle'})...`
    );
    const ffRes = spawnSync(FFMPEG_BIN, ffmpegArgs, { cwd: TMP_DIR, encoding: 'utf-8' });

    if (ffRes.status !== 0 || !fs.existsSync(outFile)) {
      console.error(`   ⚠️ Render klip ${i + 1} gagal:`, (ffRes.stderr || '').slice(-1200));
      continue;
    }

    let deliveryPath = outFile;
    if (isByuclip13 && outputMode === 'nosub') {
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, 'scripts', 'auto_censor.mjs'),
          outFile,
          '--mode', 'softbeep',
          '--beep-vol', '-21dB',
          '--level', 'medium',
          '--sub-pos', 'lower'
        ],
        { stdio: 'inherit', env: process.env }
      );
      deliveryPath = outFile.replace(/\.mp4$/i, '_final.mp4');
      if (!fs.existsSync(deliveryPath)) {
        throw new Error(`Auto-censor selesai tanpa membuat file output: ${deliveryPath}`);
      }
    }

    if (!isMemeLayout && clipWords.length > 0) {
      fs.writeFileSync(outFile.replace(/\.mp4$/i, '.srt'), buildSrtContent(clipWords), 'utf-8');
    }

    const mb = (fs.statSync(deliveryPath).size / (1024 * 1024)).toFixed(2);
    console.log(`   Selesai render (${mb} MB) -> ${deliveryPath}`);
    await sendClipToTelegram(deliveryPath, clip, opts, fullTranscript, realRangeStr);
  }

  console.log('\n✅ Semua proses clipper selesai!');
}

main().catch((err) => {
  console.error(
    'Clipper gagal:',
    `cause.code=${err?.cause?.code || '(none)'}`,
    `cause.message=${err?.cause?.message || '(none)'}`,
    `message=${err?.message || String(err)}`
  );
  process.exit(1);
});
