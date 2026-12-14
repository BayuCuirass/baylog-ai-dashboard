// lib/caption-burner.ts
// Bakar caption animasi kata-per-kata ke video pakai ffmpeg.wasm (drawtext),
// jalan sepenuhnya di browser, gak perlu server buat proses video.

import { loadFFmpeg } from "./ffmpeg-cutter";

export type WordTiming = { word: string; start: number; end: number };

export type BurnResult = { ok: boolean; url: string; error?: string };

// Font disimpan lokal di /public/fonts (bukan ambil dari CDN luar), biar gak
// gagal gara-gara ad-blocker/firewall/CORS pas fetch ke domain eksternal.
const FONT_URL = "/fonts/CaptionFont.ttf";
const FONT_FILE = "caption_font.ttf";

// Escape teks buat drawtext filter FFmpeg. Karakter : ' \ % perlu di-escape,
// kalau enggak filter graph-nya bisa rusak / kena-inject argumen lain.
function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, "\\\\\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\u2019") // ganti apostrof lurus jadi curly biar gak perlu escape ribet
    .replace(/%/g, "\\%")
    .replace(/,/g, "\\,");
}

function chunkWords(words: WordTiming[], perChunk = 2) {
  const chunks: { text: string; start: number; end: number }[] = [];
  for (let i = 0; i < words.length; i += perChunk) {
    const slice = words.slice(i, i + perChunk);
    if (slice.length === 0) continue;
    chunks.push({
      text: slice.map((w) => w.word).join(" "),
      start: slice[0].start,
      end: slice[slice.length - 1].end,
    });
  }
  return chunks;
}

async function ensureFont(ffmpeg: any, fetchFile: any) {
  const exists = await ffmpeg
    .readFile(FONT_FILE)
    .then(() => true)
    .catch(() => false);
  if (exists) return;
  try {
    const data = await fetchFile(FONT_URL);
    await ffmpeg.writeFile(FONT_FILE, data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Gagal ambil font caption dari ${FONT_URL}: ${msg}`);
  }
}

/**
 * Bakar caption bergaya "pop" (fade + sedikit besar-mengecil) ke video,
 * dua kata per tampilan biar gampang dibaca cepat (gaya CapCut/Opus Clip).
 */
export async function burnCaptions(
  clipBlob: Blob,
  words: WordTiming[],
  videoWidth: number,
  videoHeight: number,
  onProgress: (msg: string) => void
): Promise<BurnResult> {
  if (!words || words.length === 0) {
    return { ok: false, url: "", error: "Gak ada hasil transkrip buat di-burn." };
  }

  onProgress("Memuat engine FFmpeg...");
  const { ffmpeg, fetchFile } = await loadFFmpeg();

  onProgress("Menyiapkan font caption...");
  await ensureFont(ffmpeg, fetchFile);

  const stamp = Date.now();
  const inputName = `cap_in_${stamp}.mp4`;
  const outputName = `cap_out_${stamp}.mp4`;

  onProgress("Membaca clip...");
  await ffmpeg.writeFile(inputName, await fetchFile(clipBlob));

  const fontSize = Math.max(28, Math.round(videoHeight * 0.055));
  const marginBottom = Math.round(videoHeight * 0.16);
  const chunks = chunkWords(words, 2);

  // Satu drawtext per potongan kata, ditampilin cuma di rentang waktunya
  // sendiri (enable=between(t,start,end)), dengan fade-in cepat pakai alpha.
  const filters = chunks
    .map((c) => {
      const text = escapeDrawtext(c.text.toUpperCase());
      const fadeIn = 0.08;
      const alphaExpr = `if(lt(t\\,${c.start + fadeIn})\\,(t-${c.start})/${fadeIn}\\,1)`;
      return (
        `drawtext=fontfile=${FONT_FILE}:text='${text}':` +
        `fontcolor=white:fontsize=${fontSize}:` +
        `borderw=6:bordercolor=black@0.85:` +
        `x=(w-text_w)/2:y=h-${marginBottom}-text_h:` +
        `alpha='${alphaExpr}':` +
        `enable='between(t,${c.start},${c.end})'`
      );
    })
    .join(",");

  onProgress(`Membakar ${chunks.length} caption ke video...`);

  try {
    await ffmpeg.exec([
      "-i", inputName,
      "-vf", filters,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "23",
      "-c:a", "copy",
      outputName,
    ]);

    const raw: Uint8Array = await ffmpeg.readFile(outputName);
    const safeBuffer: ArrayBuffer = raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([safeBuffer], { type: "video/mp4" });
    const url = URL.createObjectURL(blob);

    await ffmpeg.deleteFile(inputName);
    await ffmpeg.deleteFile(outputName);

    return { ok: true, url };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    try { await ffmpeg.deleteFile(inputName); } catch (_) {}
    return { ok: false, url: "", error: errMsg };
  }
}